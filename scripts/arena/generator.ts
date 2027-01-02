import fs from "node:fs"
import path from "node:path"
import { createRequire } from "node:module"
import { fileURLToPath } from "node:url"
import { Chess } from "chess.js"
import type { PieceSymbol } from "chess.js"
import { BOTS, botSearchProfile, chooseBotMove, shouldAgreeDraw, shouldResign } from "@/engine/botPersonas"
import type { BotMove, BotPersona } from "@/engine/botPersonas"
import { diagnosticResultFromLines } from "@/engine/diagnosticBot"
import { hasInsufficientMatingMaterial, isInsufficientMaterialDraw } from "@/engine/drawRules"
import type { DiagnosticLine, DiagnosticSearchResult } from "@/engine/diagnosticBot"
import { fideKFactor } from "@/engine/fideElo"
import { expectedScoreFor } from "@/engine/ratingStats"
import {
    ARENA_DURATION_MS,
    ARENA_INCREMENT_MS,
    ARENA_INITIAL_MS,
    ARENA_KEEP_TOURNAMENTS,
    ARENA_PERIOD_MS,
    ARENA_TIME_CONTROL,
    ARENA_VERSION,
    arenaSlotStart,
    arenaTournamentFile,
    arenaTournamentId,
    emptyArenaRatingState,
} from "@/engine/arenaCore"
import type {
    ArenaGame,
    ArenaRatingState,
    ArenaResult,
    ArenaState,
    ArenaTournament,
    ArenaTournamentMeta,
} from "@/engine/arenaCore"

// ---------------------------------------------------------------------------
// Bot arena generator
// ---------------------------------------------------------------------------
// Runs in Node (locally or in GitHub Actions). It plays a full 5 + 1 arena
// with the same bot personas and Stockfish build as the browser, records the
// virtual clock times of every move, and updates the classical Elo ratings.
// The site only replays the saved games, so every visitor sees the same games.

type RatingMap = Record<string, ArenaRatingState>

// Games stop starting this late, leaving time for them to finish by the end of
// the half hour.
const START_CUTOFF_MS = 20 * 60 * 1000
const THINK_MIN_MS = 1500
const THINK_SPREAD_MS = 8000
const THINK_EXPONENT = 1.3

interface RawEngine {
    listener?: (line: string) => void
    processCommand: (command: string) => void
    terminate?: () => void
}

export interface UciEngine {
    search(fen: string, options: { nodes: number, multipv: number }): Promise<DiagnosticSearchResult>
    dispose: () => void
}

function clamp(value: number, min: number, max: number) {
    return Math.min(Math.max(value, min), max)
}

function seedFor(startsAt: number, index: number, salt: number) {
    let hash = 2166136261
    const text = `${startsAt}:${index}:${salt}`
    for (let i = 0; i < text.length; i++) {
        hash ^= text.charCodeAt(i)
        hash = Math.imul(hash, 16777619)
    }
    return hash >>> 0
}

function seededRandom(seed: number) {
    let state = seed >>> 0
    return () => {
        state = (state + 0x6D2B79F5) >>> 0
        let t = state
        t = Math.imul(t ^ (t >>> 15), t | 1)
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296
    }
}

function shuffle<T>(items: T[], random: () => number) {
    for (let i = items.length - 1; i > 0; i--) {
        const j = Math.floor(random() * (i + 1))
        const item = items[i]
        items[i] = items[j]
        items[j] = item
    }
}

function cloneRatings(ratings: RatingMap): RatingMap {
    const copy: RatingMap = {}
    for (const [botId, state] of Object.entries(ratings)) copy[botId] = { ...state }
    return copy
}

function normalizeRatings(input?: RatingMap): RatingMap {
    const ratings: RatingMap = {}
    for (const bot of BOTS) {
        const previous = input?.[bot.id]
        ratings[bot.id] = previous ? { ...emptyArenaRatingState(bot.rating), ...previous } : emptyArenaRatingState(bot.rating)
    }
    return ratings
}

// ---------------------------------------------------------------------------
// Stockfish in Node
// ---------------------------------------------------------------------------

export async function createUciEngine(): Promise<UciEngine> {
    const require = createRequire(import.meta.url)
    const enginePath = fileURLToPath(new URL("../../public/engine/stockfish-19-lite-single.js", import.meta.url))
    const createEngine = require(enginePath) as () => RawEngine
    const raw = createEngine()
    let handler: (line: string) => void = () => {}

    raw.listener = (chunk: string) => {
        for (const rawLine of String(chunk).split("\n")) {
            const line = rawLine.trim()
            if (line) handler(line)
        }
    }

    await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error("The engine did not start.")), 30_000)
        handler = line => {
            if (line === "uciok") {
                // Do not send commands from inside the engine's own output
                // callback; the Node build drops them when it is re-entered.
                setTimeout(() => {
                    raw.processCommand("setoption name Threads value 1")
                    raw.processCommand("setoption name Hash value 32")
                    raw.processCommand("isready")
                }, 0)
            } else if (line === "readyok") {
                clearTimeout(timer)
                resolve()
            }
        }
        raw.processCommand("uci")
    })

    let queue: Promise<unknown> = Promise.resolve()

    function search(fen: string, options: { nodes: number, multipv: number }) {
        const run = () => new Promise<DiagnosticSearchResult>((resolve, reject) => {
            try {
                new Chess(fen)
            } catch (error) {
                reject(error)
                return
            }

            const lines = new Map<number, DiagnosticLine>()
            const multipv = Math.round(clamp(options.multipv, 1, 8))
            const nodes = Math.max(1000, Math.round(options.nodes))
            let finished = false

            const finish = (bestUci: string | null) => {
                if (finished) return
                finished = true
                handler = () => {}
                try {
                    resolve(diagnosticResultFromLines(fen, lines, bestUci))
                } catch (error) {
                    reject(error)
                }
            }

            handler = line => {
                if (line.startsWith("info ")) {
                    if (line.includes(" upperbound") || line.includes(" lowerbound")) return
                    const scoreMatch = /(?:^|\s)score (cp|mate) (-?\d+)/.exec(line)
                    const pvMatch = /(?:^|\s)pv (.+)$/.exec(line)
                    if (!scoreMatch || !pvMatch) return
                    const multipvMatch = /(?:^|\s)multipv (\d+)/.exec(line)
                    const index = multipvMatch ? Number(multipvMatch[1]) : 1
                    lines.set(index, {
                        score: { kind: scoreMatch[1] as "cp" | "mate", value: Number(scoreMatch[2]) },
                        pv: pvMatch[1].trim().split(/\s+/),
                    })
                    return
                }

                if (line.startsWith("bestmove")) {
                    finish(line.split(/\s+/)[1] ?? null)
                }
            }

            raw.processCommand(`setoption name MultiPV value ${multipv}`)
            raw.processCommand(`position fen ${fen}`)
            raw.processCommand(`go nodes ${nodes}`)
        })

        const result = queue.then(run, run)
        queue = result.catch(() => {})
        return result
    }

    return {
        search,
        dispose: () => {
            // The engine owns no worker or timers in Node, so clearing the
            // listener is enough. Sending "quit" would call process.exit() and
            // skip saving the tournament; terminate() can block after a long run.
            handler = () => {}
        },
    }
}

// ---------------------------------------------------------------------------
// Games
// ---------------------------------------------------------------------------

interface PlayGameInput {
    engine: UciEngine
    startsAt: number
    index: number
    white: BotPersona
    black: BotPersona
    whiteRating: number
    blackRating: number
    startMs: number
}

function ratedBot(bot: BotPersona, rating: number): BotPersona {
    return { ...bot, rating: Math.round(clamp(rating, 250, 2900)) }
}

function tryMove(chess: Chess, move: BotMove | null) {
    if (!move) return null
    try {
        return chess.move({ from: move.from, to: move.to, promotion: move.promotion })
    } catch {
        return null
    }
}

async function playGame(input: PlayGameInput): Promise<ArenaGame> {
    const { engine, startsAt, index, startMs } = input
    const whiteBot = ratedBot(input.white, input.whiteRating)
    const blackBot = ratedBot(input.black, input.blackRating)
    const chess = new Chess()
    const rng = seededRandom(seedFor(startsAt, index, 1))
    const thinkRng = seededRandom(seedFor(startsAt, index, 2))

    const moves: ArenaGame["moves"] = []
    let whiteMs = ARENA_INITIAL_MS
    let blackMs = ARENA_INITIAL_MS
    let t = startMs
    let result: ArenaResult | null = null
    let reason = ""
    let endMs = startMs

    while (!result) {
        const side = chess.turn()
        const clock = side === "w" ? whiteMs : blackMs
        const think = Math.round(THINK_MIN_MS + Math.pow(thinkRng(), THINK_EXPONENT) * THINK_SPREAD_MS)

        if (think >= clock) {
            const flagAt = t + clock
            if (flagAt >= ARENA_DURATION_MS) {
                const elapsedThink = Math.max(0, ARENA_DURATION_MS - t)
                if (side === "w") whiteMs = Math.max(0, whiteMs - elapsedThink)
                else blackMs = Math.max(0, blackMs - elapsedThink)
                t = ARENA_DURATION_MS
                endMs = t
                result = "1/2-1/2"
                reason = "tournament ended"
            } else {
                t = flagAt
                endMs = t
                if (side === "w") whiteMs = 0
                else blackMs = 0
                const winner = side === "w" ? "b" : "w"
                if (hasInsufficientMatingMaterial(chess, winner)) {
                    result = "1/2-1/2"
                    reason = "insufficient material"
                } else {
                    result = side === "w" ? "0-1" : "1-0"
                    reason = "timeout"
                }
            }
            break
        }

        if (t + think >= ARENA_DURATION_MS) {
            const elapsedThink = Math.max(0, ARENA_DURATION_MS - t)
            if (side === "w") whiteMs = Math.max(0, whiteMs - elapsedThink)
            else blackMs = Math.max(0, blackMs - elapsedThink)
            t = ARENA_DURATION_MS
            endMs = t
            result = "1/2-1/2"
            reason = "tournament ended"
            break
        }

        t += think
        if (side === "w") whiteMs -= think
        else blackMs -= think

        const bot = side === "w" ? whiteBot : blackBot
        const profile = botSearchProfile(bot)
        const search = await engine.search(chess.fen(), { nodes: profile.nodes, multipv: profile.multipv })
        const best = search.best
        if (best && shouldResign(best.winChance, moves.length, rng)) {
            endMs = t
            result = side === "w" ? "0-1" : "1-0"
            reason = "resignation"
            break
        }
        if (best && shouldAgreeDraw(best.winChance, moves.length, rng)) {
            endMs = t
            result = "1/2-1/2"
            reason = "agreement"
            break
        }
        const chosen = chooseBotMove(chess, search.candidates, bot, rng)
        let moved = tryMove(chess, chosen)

        if (!moved) {
            const legal = chess.moves({ verbose: true })
            if (!legal.length) {
                endMs = t
                result = "1/2-1/2"
                reason = "draw"
                break
            }
            const fallback = legal[Math.min(legal.length - 1, Math.floor(rng() * legal.length))]
            try {
                moved = chess.move({ from: fallback.from, to: fallback.to, promotion: fallback.promotion as PieceSymbol | undefined })
            } catch {
                moved = null
            }
        }

        if (!moved) {
            endMs = t
            result = "1/2-1/2"
            reason = "draw"
            break
        }

        if (side === "w") whiteMs += ARENA_INCREMENT_MS
        else blackMs += ARENA_INCREMENT_MS
        moves.push({ san: moved.san, t, whiteMs, blackMs })

        if (chess.isGameOver() || isInsufficientMaterialDraw(chess)) {
            endMs = t
            if (chess.isCheckmate()) {
                result = side === "w" ? "1-0" : "0-1"
                reason = "checkmate"
            } else if (chess.isStalemate()) {
                result = "1/2-1/2"
                reason = "stalemate"
            } else if (isInsufficientMaterialDraw(chess)) {
                result = "1/2-1/2"
                reason = "insufficient material"
            } else if (chess.isThreefoldRepetition()) {
                result = "1/2-1/2"
                reason = "threefold repetition"
            } else if (chess.isDrawByFiftyMoves()) {
                result = "1/2-1/2"
                reason = "fifty-move rule"
            } else {
                result = "1/2-1/2"
                reason = "draw"
            }
        }
    }

    return {
        id: `g${index + 1}`,
        white: input.white.id,
        black: input.black.id,
        startMs,
        endMs,
        moves,
        result: result ?? "1/2-1/2",
        reason,
        finalWhiteMs: Math.max(0, whiteMs),
        finalBlackMs: Math.max(0, blackMs),
        elo: { whiteBefore: 0, whiteAfter: 0, blackBefore: 0, blackAfter: 0, whiteK: 0, blackK: 0 },
    }
}

// ---------------------------------------------------------------------------
// Arena
// ---------------------------------------------------------------------------

interface FreeBot {
    id: string
    order: number
    since: number
}

export async function generateArenaTournament(startsAt: number, ratings: RatingMap): Promise<{ tournament: ArenaTournament, ratingsAfter: RatingMap }> {
    const engine = await createUciEngine()

    try {
        const ratingsBefore = cloneRatings(ratings)
        const working = cloneRatings(ratings)
        const rng = seededRandom(seedFor(startsAt, 0, 3))
        const botIds = BOTS.map(bot => bot.id)
        shuffle(botIds, rng)

        const orderIndex = new Map(botIds.map((id, index) => [id, index]))
        const botById = new Map(BOTS.map(bot => [bot.id, bot]))
        const gamesStarted = new Map(botIds.map(id => [id, 0]))
        const lastOpponent = new Map<string, string>()
        const free: FreeBot[] = botIds.map((id, order) => ({ id, order, since: 0 }))
        const active: ArenaGame[] = []
        const games: ArenaGame[] = []
        let now = 0
        let gameIndex = 0

        async function startGame(firstId: string, secondId: string, startMs: number) {
            const whiteId = rng() < 0.5 ? firstId : secondId
            const blackId = whiteId === firstId ? secondId : firstId
            const white = botById.get(whiteId)
            const black = botById.get(blackId)
            if (!white || !black) throw new Error("A bot is missing from the arena roster.")

            const index = gameIndex++
            const game = await playGame({
                engine,
                startsAt,
                index,
                white,
                black,
                whiteRating: working[whiteId]?.rating ?? white.rating,
                blackRating: working[blackId]?.rating ?? black.rating,
                startMs,
            })

            games.push(game)
            active.push(game)
            gamesStarted.set(whiteId, (gamesStarted.get(whiteId) ?? 0) + 1)
            gamesStarted.set(blackId, (gamesStarted.get(blackId) ?? 0) + 1)
            lastOpponent.set(whiteId, blackId)
            lastOpponent.set(blackId, whiteId)

            if ((index + 1) % 10 === 0) console.log(`  ${index + 1} games played`)
        }

        while (true) {
            while (now < START_CUTOFF_MS && free.length >= 2) {
                free.sort((a, b) => (gamesStarted.get(a.id)! - gamesStarted.get(b.id)!)
                    || (a.since - b.since)
                    || (a.order - b.order))

                const first = free.shift()!
                let opponentIndex = free.findIndex(item => item.id !== lastOpponent.get(first.id))
                if (opponentIndex < 0) opponentIndex = 0
                const second = free.splice(opponentIndex, 1)[0]

                await startGame(first.id, second.id, now)
            }

            if (now >= START_CUTOFF_MS || active.length === 0) break

            const nextEnd = Math.min(...active.map(game => game.endMs))
            if (nextEnd >= START_CUTOFF_MS) break

            now = nextEnd
            for (let i = active.length - 1; i >= 0; i--) {
                const game = active[i]
                if (game.endMs > now) continue
                active.splice(i, 1)
                free.push({ id: game.white, order: orderIndex.get(game.white)!, since: now })
                free.push({ id: game.black, order: orderIndex.get(game.black)!, since: now })
            }
        }

        console.log(`All ${games.length} games generated. Updating Elo ratings...`)

        // Elo changes follow the order in which the games finished.
        const ordered = [...games].sort((a, b) => a.endMs - b.endMs || a.id.localeCompare(b.id))

        for (const game of ordered) {
            const white = working[game.white]
            const black = working[game.black]
            if (!white || !black) throw new Error("An arena game has an unknown bot.")

            const whiteBefore = white.rating
            const blackBefore = black.rating
            const whiteK = fideKFactor(white.games, whiteBefore)
            const blackK = fideKFactor(black.games, blackBefore)
            const expectedWhite = expectedScoreFor(whiteBefore, blackBefore)
            const whiteScore = game.result === "1-0" ? 1 : game.result === "1/2-1/2" ? 0.5 : 0
            const whiteAfter = Math.max(100, Math.round(whiteBefore + whiteK * (whiteScore - expectedWhite)))
            const blackAfter = Math.max(100, Math.round(blackBefore + blackK * ((1 - whiteScore) - (1 - expectedWhite))))

            game.elo = { whiteBefore, whiteAfter, blackBefore, blackAfter, whiteK, blackK }

            white.rating = whiteAfter
            white.peak = Math.max(white.peak, whiteAfter)
            black.rating = blackAfter
            black.peak = Math.max(black.peak, blackAfter)

            if (whiteScore === 1) {
                white.wins += 1
                black.losses += 1
            } else if (whiteScore === 0) {
                white.losses += 1
                black.wins += 1
            } else {
                white.draws += 1
                black.draws += 1
            }

            white.games += 1
            black.games += 1
        }

        const tournament: ArenaTournament = {
            version: ARENA_VERSION,
            id: arenaTournamentId(startsAt),
            startsAt,
            endsAt: startsAt + ARENA_DURATION_MS,
            generatedAt: Date.now(),
            timeControl: ARENA_TIME_CONTROL,
            ratingsBefore,
            ratingsAfter: cloneRatings(working),
            games,
        }

        return { tournament, ratingsAfter: cloneRatings(working) }
    } finally {
        engine.dispose()
    }
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

function parseArg(argv: string[], name: string) {
    const index = argv.indexOf(name)
    if (index < 0) return undefined
    const value = argv[index + 1]
    return value && !value.startsWith("--") ? value : undefined
}

function readJson<T>(file: string): T | null {
    try {
        return JSON.parse(fs.readFileSync(file, "utf8")) as T
    } catch {
        return null
    }
}

// Generate the next tournament ahead of time. The workflow passes the previous
// data folder and receives the complete next data snapshot in --out. When the
// next slot is already saved, nothing is written and the workflow skips its
// update.
export async function runArenaCli(argv: string[]) {
    const prevDir = parseArg(argv, "--prev")
    const outDir = parseArg(argv, "--out")
    if (!outDir) throw new Error("Missing --out.")

    const nowArg = Number(parseArg(argv, "--now"))
    const now = Number.isFinite(nowArg) && nowArg > 0 ? nowArg : Date.now()
    const slotArg = parseArg(argv, "--slot")
    const slotValue = slotArg ? Number(slotArg) : NaN
    const targetSlot = Number.isFinite(slotValue) && slotValue > 0
        ? arenaSlotStart(slotValue)
        : arenaSlotStart(now) + ARENA_PERIOD_MS

    const previousState = prevDir ? readJson<ArenaState>(path.join(prevDir, "state.json")) : null
    const existing = previousState?.tournaments?.find(meta => meta.startsAt === targetSlot)
    if (existing) {
        console.log(`Arena tournament for ${new Date(targetSlot).toISOString()} is already saved.`)
        return
    }

    const ratings = normalizeRatings(previousState?.ratings)
    console.log(`Generating bot arena for ${new Date(targetSlot).toISOString()}...`)

    const { tournament, ratingsAfter } = await generateArenaTournament(targetSlot, ratings)

    const previousMetas: ArenaTournamentMeta[] = (previousState?.tournaments ?? [])
        .filter(meta => meta.startsAt !== targetSlot)
        .map(meta => ({ id: meta.id, startsAt: meta.startsAt, endsAt: meta.endsAt }))
    const allMetas: ArenaTournamentMeta[] = [
        ...previousMetas,
        { id: tournament.id, startsAt: tournament.startsAt, endsAt: tournament.endsAt },
    ].sort((a, b) => a.startsAt - b.startsAt)

    fs.mkdirSync(outDir, { recursive: true })

    const kept: ArenaTournamentMeta[] = []
    for (const meta of allMetas.slice(-ARENA_KEEP_TOURNAMENTS)) {
        const file = arenaTournamentFile(meta.id)
        if (meta.id === tournament.id) {
            fs.writeFileSync(path.join(outDir, file), JSON.stringify(tournament))
            kept.push(meta)
            continue
        }

        const previousFile = prevDir ? path.join(prevDir, file) : ""
        if (previousFile && fs.existsSync(previousFile)) {
            fs.copyFileSync(previousFile, path.join(outDir, file))
            kept.push(meta)
        }
    }

    const nextState: ArenaState = {
        version: ARENA_VERSION,
        updatedAt: now,
        ratings: ratingsAfter,
        tournaments: kept,
    }
    fs.writeFileSync(path.join(outDir, "state.json"), JSON.stringify(nextState))

    const whiteWins = tournament.games.filter(game => game.result === "1-0").length
    const blackWins = tournament.games.filter(game => game.result === "0-1").length
    const draws = tournament.games.length - whiteWins - blackWins
    console.log(`Saved ${tournament.games.length} games (${whiteWins} White wins, ${blackWins} Black wins, ${draws} draws).`)
    console.log(`Kept ${kept.length} tournament(s) in the archive.`)
}
