import { accuracyToElo, accuracyToPhaseElo, avg, getAccuracyModel, MIN_RATED_MOVES, ratingEventCounts } from "./accuracy"
import { openings, parsePGN } from "./stockfish"
import type { move } from "./stockfish"
import type { moveRating } from "./ratings"

export type ReportRange = "day" | "week" | "fortnight" | "month" | "all"

export interface ReportRangeOption {
    id: ReportRange,
    label: string,
    title: string,
    days: number | null,
}

export const REPORT_RANGES: ReportRangeOption[] = [
    { id: "day", label: "Past day", title: "Games finished in the last 24 hours", days: 1 },
    { id: "week", label: "7 days", title: "Games finished in the last 7 days", days: 7 },
    { id: "fortnight", label: "14 days", title: "Games finished in the last 14 days", days: 14 },
    { id: "month", label: "Month", title: "Games finished in the last 30 days", days: 30 },
    { id: "all", label: "All time", title: "Newest games on the account, back to the first archived month", days: null },
]

// A report is a quick scan, not a full game review. Depth 8 keeps a batch of
// games fast while still seeing the tactics that create blunders and brilliants.
export const REPORT_DEPTH = 8
export const MAX_REPORT_GAMES = 100

const CHESS_COM_API = "https://api.chess.com/pub"

export class ReportError extends Error { }

interface ChessComPlayerSide {
    username: string,
    rating: number,
    result: string,
}

interface ChessComGame {
    url: string,
    pgn: string,
    end_time: number,
    rated: boolean,
    time_class: string,
    rules: string,
    white: ChessComPlayerSide,
    black: ChessComPlayerSide,
}

export interface ReportDay {
    key: string,
    start: number,
    end: number,
}

export interface ReportArchive {
    month: string,
    url: string,
}

export interface FetchedReportGames {
    games: ChessComGame[],
    capped: boolean,
    archives: ReportArchive[],
}

export interface ReportBrilliants {
    genius: number,
    tactical: number,
    terminal: number,
    total: number,
}

export type ReportPhaseId = "opening" | "middlegame" | "endgame"

export const REPORT_PHASES: { id: ReportPhaseId, label: string }[] = [
    { id: "opening", label: "Opening" },
    { id: "middlegame", label: "Middlegame" },
    { id: "endgame", label: "Endgame" },
]

export interface ReportPhase {
    accuracy: number | null,
    elo: number | null,
    moves: number,
    mistakes: number,
    blunders: number,
    games: number,
}

export type ReportPhases = Record<ReportPhaseId, ReportPhase>

export interface ReportTimeClass {
    timeClass: string,
    games: number,
    accuracy: number | null,
    elo: number | null,
}

export type ReportMoveCounts = Partial<Record<moveRating, number>>

export interface ReportGame {
    url: string,
    endTime: number,
    timeClass: string,
    rated: boolean,
    color: "w" | "b",
    opponent: string,
    opponentRating: number,
    playerRating: number,
    result: "win" | "loss" | "draw",
    accuracy: number | null,
    elo: number | null,
    ratedMoves: number,
    moveCounts: ReportMoveCounts,
    brilliants: ReportBrilliants,
    phases: ReportPhases,
    mistakes: number,
    blunders: number,
    criticals: number,
}

export interface ReportSummary {
    games: ReportGame[],
    trend: ReportGame[],
    ratedGames: number,
    averageAccuracy: number | null,
    totalRatedMoves: number,
    estimatedElo: number | null,
    totalBrilliants: number,
    gamesWithBrilliants: number,
    brilliantBreakdown: Omit<ReportBrilliants, "total">,
    phases: ReportPhases,
    timeClasses: ReportTimeClass[],
    bestGame: ReportGame | null,
    moveCounts: ReportMoveCounts,
    record: { wins: number, draws: number, losses: number },
}

export interface ReportGamePreview {
    url: string,
    pgn: string,
    endTime: number,
    timeClass: string,
    rated: boolean,
    white: { name: string, rating: number, result: string },
    black: { name: string, rating: number, result: string },
}

function abortError() {
    return new ReportError("Report cancelled.")
}

function throwIfAborted(signal: AbortSignal) {
    if (signal.aborted) throw abortError()
}

async function fetchJson<T>(url: string, signal: AbortSignal): Promise<T> {
    let response: Response

    try {
        response = await fetch(url, { signal })
    } catch {
        if (signal.aborted) throw abortError()
        throw new ReportError("Could not reach Chess.com. Check your internet connection and try again.")
    }

    if (response.status === 404) throw new ReportError("That Chess.com player could not be found. Check the username and try again.")
    if (response.status === 429) throw new ReportError("Chess.com is rate limiting requests. Wait a moment, then try again.")
    if (!response.ok) throw new ReportError(`Chess.com returned an error (${response.status}). Try again in a moment.`)

    try {
        return await response.json() as T
    } catch {
        if (signal.aborted) throw abortError()
        throw new ReportError("Chess.com returned an unexpected response. Try again in a moment.")
    }
}

function getCutoff(range: ReportRange, now: number) {
    const days = REPORT_RANGES.find(option => option.id === range)?.days
    if (days === null || days === undefined) return 0
    return now - days * 24 * 60 * 60 * 1000
}

export function reportDayKey(timestamp: number) {
    const date = new Date(timestamp)
    const month = `${date.getMonth() + 1}`.padStart(2, "0")
    const day = `${date.getDate()}`.padStart(2, "0")

    return `${date.getFullYear()}-${month}-${day}`
}

export function reportDayFromKey(key: string): ReportDay {
    const [year, month, day] = key.split("-").map(Number)
    const start = new Date(year, month - 1, day).getTime()

    return { key, start, end: new Date(year, month - 1, day + 1).getTime() }
}

function getMonthBounds(archiveUrl: string) {
    const parts = archiveUrl.split("/")
    const month = Number(parts[parts.length - 1])
    const year = Number(parts[parts.length - 2])

    if (!month || !year) return null

    return { start: Date.UTC(year, month - 1, 1), end: Date.UTC(year, month, 1) }
}

function archiveMonthKey(archiveUrl: string) {
    const parts = archiveUrl.split("/")
    const month = Number(parts[parts.length - 1])
    const year = Number(parts[parts.length - 2])

    if (!month || !year) return null

    return `${year}-${`${month}`.padStart(2, "0")}`
}

async function fetchReportArchives(player: string, signal: AbortSignal): Promise<ReportArchive[]> {
    const response = await fetchJson<{ archives: string[] }>(`${CHESS_COM_API}/player/${encodeURIComponent(player)}/games/archives`, signal)
    const urls = Array.isArray(response.archives) ? response.archives : []
    const archives: ReportArchive[] = []

    for (const url of urls) {
        const month = archiveMonthKey(url)
        if (month) archives.push({ month, url })
    }

    return archives.sort((a, b) => a.month.localeCompare(b.month))
}

export async function fetchReportMonthDayCounts(archive: ReportArchive, signal: AbortSignal): Promise<Record<string, number>> {
    const response = await fetchJson<{ games: ChessComGame[] }>(archive.url, signal)
    const games = Array.isArray(response.games) ? response.games : []
    const counts: Record<string, number> = {}

    for (const game of games) {
        if (!isStandardGame(game)) continue

        const key = reportDayKey(game.end_time * 1000)
        counts[key] = (counts[key] ?? 0) + 1
    }

    return counts
}

function isStandardGame(game: ChessComGame) {
    return game.rules === "chess" && Boolean(game.pgn) && Boolean(game.white?.username) && Boolean(game.black?.username)
}

function getResult(game: ChessComGame, color: "w" | "b"): "win" | "loss" | "draw" {
    const player = color === "w" ? game.white : game.black
    const opponent = color === "w" ? game.black : game.white

    if (player.result === "win") return "win"
    if (opponent.result === "win") return "loss"
    return "draw"
}

export async function fetchReportGames(username: string, range: ReportRange, signal: AbortSignal, onProgress?: (message: string) => void, day?: ReportDay): Promise<FetchedReportGames> {
    const player = username.trim()
    if (!player) throw new ReportError("Enter a Chess.com username.")

    onProgress?.("Fetching game archives…")

    const archives = await fetchReportArchives(player, signal)

    const cutoff = getCutoff(range, Date.now())
    const windowStart = day ? day.start : cutoff
    const windowEnd = day ? day.end : Infinity

    const relevant = archives.filter(archive => {
        const bounds = getMonthBounds(archive.url)
        if (bounds === null) return true
        return bounds.end > windowStart && bounds.start < windowEnd
    })

    if (!relevant.length) return { games: [], capped: false, archives }

    const games: ChessComGame[] = []
    let monthsChecked = 0

    // Newest months first, stopping as soon as the report has enough games.
    // This keeps "all time" practical for accounts with years of archives.
    for (let i = relevant.length - 1; i >= 0; i--) {
        throwIfAborted(signal)

        const archive = await fetchJson<{ games: ChessComGame[] }>(relevant[i].url, signal)
        const monthGames = Array.isArray(archive.games) ? archive.games : []

        for (const game of monthGames) {
            if (!isStandardGame(game)) continue

            const ended = game.end_time * 1000
            if (ended < windowStart || ended >= windowEnd) continue

            games.push(game)
        }

        monthsChecked++
        onProgress?.(`Checked ${monthsChecked} ${monthsChecked === 1 ? "month" : "months"} · ${games.length} games found`)

        if (games.length >= MAX_REPORT_GAMES) break
    }

    const sorted = games.sort((a, b) => b.end_time - a.end_time)
    const selected = sorted.slice(0, MAX_REPORT_GAMES)

    return {
        games: selected,
        capped: sorted.length > MAX_REPORT_GAMES || monthsChecked < relevant.length,
        archives,
    }
}

export async function fetchRecentReportGames(username: string, limit: number, signal: AbortSignal): Promise<ReportGamePreview[]> {
    const player = username.trim()
    if (!player) throw new ReportError("Enter a Chess.com username.")

    const archives = await fetchReportArchives(player, signal)
    const previews: ReportGamePreview[] = []
    let monthsRead = 0

    // Newest archive first. One month is usually enough for the picker, and the
    // loop stops as soon as it has the requested number of standard games. The
    // month cap keeps an account full of variant games from walking years back.
    for (let i = archives.length - 1; i >= 0 && previews.length < limit && monthsRead < 12; i--) {
        throwIfAborted(signal)
        monthsRead++

        const archive = await fetchJson<{ games: ChessComGame[] }>(archives[i].url, signal)
        const games = (Array.isArray(archive.games) ? archive.games : [])
            .filter(isStandardGame)
            .sort((a, b) => b.end_time - a.end_time)

        for (const game of games) {
            if (previews.length >= limit) break

            previews.push({
                url: game.url,
                pgn: game.pgn,
                endTime: game.end_time * 1000,
                timeClass: game.time_class,
                rated: game.rated,
                white: { name: game.white.username, rating: game.white.rating, result: game.white.result },
                black: { name: game.black.username, rating: game.black.rating, result: game.black.result },
            })
        }
    }

    return previews
}

export function createReportEngine() {
    const basePath = process.env.NEXT_PUBLIC_BASE_PATH ?? ""
    const wasm = typeof WebAssembly === "object" && typeof WebAssembly.validate === "function"
    const file = wasm ? "stockfish-single.js" : "stockfish-asm.js"

    return new Worker(`${basePath}/engine/${file}`)
}

export async function fetchReportOpenings(signal: AbortSignal): Promise<openings> {
    const basePath = process.env.NEXT_PUBLIC_BASE_PATH ?? ""

    try {
        const response = await fetch(`${basePath}/openings/openings.json`, { signal })
        if (!response.ok) return {}
        return await response.json() as openings
    } catch {
        if (signal.aborted) throw abortError()
        return {}
    }
}

function countMoveRatings(moves: move[], color: "w" | "b") {
    const counts: ReportMoveCounts = {}

    for (const entry of moves) {
        if (!entry.san || !entry.moveRating) continue
        // A parsed move's color is the side to move after it, so the mover is
        // the other side. Counting here keeps book and forced moves, which the
        // accuracy model leaves out because they have no accuracy value.
        if (entry.color === color) continue

        counts[entry.moveRating] = (counts[entry.moveRating] ?? 0) + 1
    }

    return counts
}

export async function analyzeReportGame(worker: Worker, game: ChessComGame, username: string, depth: number, openings: openings, signal: AbortSignal, onProgress?: (progress: number) => void): Promise<ReportGame> {
    const player = username.trim().toLowerCase()
    const isWhite = game.white.username.toLowerCase() === player
    const isBlack = game.black.username.toLowerCase() === player

    if (!isWhite && !isBlack) throw new ReportError("This game does not belong to the requested player.")

    const color = isWhite ? "w" : "b"
    const opponent = isWhite ? game.black : game.white
    const playerSide = isWhite ? game.white : game.black

    const { moves } = await parsePGN(worker, game.pgn, depth, openings, progress => onProgress?.(progress), signal)
    const model = getAccuracyModel(moves)

    const ratedMoves = model.rated[color]
    const events = model.events[color] as ratingEventCounts
    const hasRating = ratedMoves >= MIN_RATED_MOVES
    const accuracy = hasRating ? model.total[color] : null

    const genius = events.genius ?? 0
    const tactical = events.tacticalBrilliant ?? 0
    const terminal = events.terminalBrilliant ?? 0

    const summarizePhase = (phase: ReportPhaseId): ReportPhase => {
        const values = model.phases[phase][color]
        const phaseEvents = model.phaseEvents[phase][color]
        const moves = values.length
        const phaseAccuracy = moves >= MIN_RATED_MOVES ? avg(values) : null

        return {
            accuracy: phaseAccuracy,
            elo: phaseAccuracy === null ? null : accuracyToPhaseElo(phaseAccuracy, moves, ratedMoves, phaseEvents, phase),
            moves,
            mistakes: phaseEvents.mistake ?? 0,
            blunders: phaseEvents.blunder ?? 0,
            games: phaseAccuracy === null ? 0 : 1,
        }
    }

    return {
        url: game.url,
        endTime: game.end_time * 1000,
        timeClass: game.time_class,
        rated: game.rated,
        color,
        opponent: opponent.username,
        opponentRating: opponent.rating,
        playerRating: playerSide.rating,
        result: getResult(game, color),
        accuracy,
        elo: accuracy === null ? null : accuracyToElo(accuracy, ratedMoves, events),
        ratedMoves,
        moveCounts: countMoveRatings(moves, color),
        brilliants: { genius, tactical, terminal, total: genius + tactical + terminal },
        phases: {
            opening: summarizePhase("opening"),
            middlegame: summarizePhase("middlegame"),
            endgame: summarizePhase("endgame"),
        },
        mistakes: events.mistake ?? 0,
        blunders: events.blunder ?? 0,
        criticals: events.critical ?? 0,
    }
}

function medianElo(values: number[]) {
    if (!values.length) return null

    const sorted = values.slice().sort((a, b) => a - b)
    const middle = Math.floor(sorted.length / 2)
    const median = sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2

    return Math.round(median / 25) * 25
}

function summarizePhase(games: ReportGame[], phase: ReportPhaseId): ReportPhase {
    let moves = 0
    let weightedAccuracy = 0
    let mistakes = 0
    let blunders = 0
    let counted = 0
    const elos: number[] = []

    for (const game of games) {
        const entry = game.phases[phase]
        if (entry.accuracy === null) continue

        moves += entry.moves
        weightedAccuracy += entry.accuracy * entry.moves
        mistakes += entry.mistakes
        blunders += entry.blunders
        counted++
        if (entry.elo !== null) elos.push(entry.elo)
    }

    return {
        accuracy: moves ? weightedAccuracy / moves : null,
        elo: medianElo(elos),
        moves,
        mistakes,
        blunders,
        games: counted,
    }
}

function summarizeTimeClasses(games: ReportGame[]): ReportTimeClass[] {
    const groups = new Map<string, ReportGame[]>()

    for (const game of games) {
        if (game.accuracy === null || game.elo === null) continue

        const group = groups.get(game.timeClass)
        if (group) group.push(game)
        else groups.set(game.timeClass, [game])
    }

    return Array.from(groups, ([timeClass, group]) => {
        const moves = group.reduce((total, game) => total + game.ratedMoves, 0)
        const weighted = group.reduce((total, game) => total + (game.accuracy ?? 0) * game.ratedMoves, 0)

        return {
            timeClass,
            games: group.length,
            accuracy: moves ? weighted / moves : null,
            elo: medianElo(group.map(game => game.elo as number)),
        }
    }).sort((a, b) => b.games - a.games || a.timeClass.localeCompare(b.timeClass))
}

export function summarizeReport(games: ReportGame[]): ReportSummary {
    const ratedGames = games.filter(game => game.accuracy !== null && game.elo !== null)
    const totalRatedMoves = ratedGames.reduce((total, game) => total + game.ratedMoves, 0)
    const weightedAccuracy = ratedGames.reduce((total, game) => total + (game.accuracy ?? 0) * game.ratedMoves, 0)

    const elos = ratedGames
        .map(game => game.elo as number)
        .filter(elo => elo > 0)

    const estimatedElo = medianElo(elos)

    const bestGame = ratedGames.reduce<ReportGame | null>((best, game) => {
        if (!best) return game
        if ((game.elo ?? 0) > (best.elo ?? 0)) return game
        if ((game.elo ?? 0) === (best.elo ?? 0) && (game.accuracy ?? 0) > (best.accuracy ?? 0)) return game
        return best
    }, null)

    const brilliantBreakdown = ratedGames.reduce((breakdown, game) => ({
        genius: breakdown.genius + game.brilliants.genius,
        tactical: breakdown.tactical + game.brilliants.tactical,
        terminal: breakdown.terminal + game.brilliants.terminal,
    }), { genius: 0, tactical: 0, terminal: 0 })

    const totalBrilliants = brilliantBreakdown.genius + brilliantBreakdown.tactical + brilliantBreakdown.terminal
    const gamesWithBrilliants = games.filter(game => game.brilliants.total > 0).length

    const moveCounts = games.reduce<ReportMoveCounts>((counts, game) => {
        for (const [rating, count] of Object.entries(game.moveCounts)) {
            if (!count) continue
            const key = rating as moveRating
            counts[key] = (counts[key] ?? 0) + count
        }

        return counts
    }, {})

    const record = games.reduce((record, game) => {
        if (game.result === "win") record.wins++
        else if (game.result === "loss") record.losses++
        else record.draws++
        return record
    }, { wins: 0, draws: 0, losses: 0 })

    return {
        games,
        trend: ratedGames.slice().sort((a, b) => a.endTime - b.endTime),
        ratedGames: ratedGames.length,
        averageAccuracy: totalRatedMoves ? weightedAccuracy / totalRatedMoves : null,
        totalRatedMoves,
        estimatedElo,
        totalBrilliants,
        gamesWithBrilliants,
        brilliantBreakdown,
        phases: {
            opening: summarizePhase(games, "opening"),
            middlegame: summarizePhase(games, "middlegame"),
            endgame: summarizePhase(games, "endgame"),
        },
        timeClasses: summarizeTimeClasses(games),
        bestGame,
        moveCounts,
        record,
    }
}
