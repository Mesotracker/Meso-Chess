import { Chess } from "chess.js"
import type { ArenaGame, ArenaRatingState, ArenaStanding, ArenaState, ArenaTournament } from "./arenaTypes"

// ---------------------------------------------------------------------------
// Bot arena schedule, shared by the browser and the tournament generator.
// ---------------------------------------------------------------------------

export const ARENA_VERSION = 1
export const ARENA_INITIAL_MS = 5 * 60 * 1000
export const ARENA_INCREMENT_MS = 1000
export const ARENA_TIME_CONTROL = { initialMs: ARENA_INITIAL_MS, incrementMs: ARENA_INCREMENT_MS }
export const ARENA_DURATION_MS = 30 * 60 * 1000
export const ARENA_PERIOD_MS = 60 * 60 * 1000
export const ARENA_KEEP_TOURNAMENTS = 3
export const ARENA_DEFAULT_DATA_URL = "https://raw.githubusercontent.com/Mesotracker/Meso-Chess/arena-data"

export type { ArenaGame, ArenaGameElo, ArenaMove, ArenaRatingState, ArenaResult, ArenaStanding, ArenaState, ArenaTournament, ArenaTournamentMeta } from "./arenaTypes"

export function arenaSlotStart(timeMs: number) {
    return Math.floor(timeMs / ARENA_PERIOD_MS) * ARENA_PERIOD_MS
}

export function arenaTournamentId(startsAt: number) {
    return String(startsAt)
}

export function arenaTournamentFile(id: string) {
    return `arena-${id}.json`
}

// The arena data lives in a small branch of the repository. Set
// NEXT_PUBLIC_ARENA_DATA_URL to point the page at another folder or host.
export function arenaDataBaseUrl() {
    const configured = process.env.NEXT_PUBLIC_ARENA_DATA_URL
    const base = configured && configured.trim() ? configured.trim() : ARENA_DEFAULT_DATA_URL
    return base.replace(/\/+$/, "")
}

export function emptyArenaRatingState(rating: number): ArenaRatingState {
    return { rating, games: 0, peak: rating, wins: 0, draws: 0, losses: 0 }
}

export function formatArenaClock(ms: number) {
    const safe = Math.max(0, ms)
    if (safe < 10_000) {
        const totalSeconds = Math.floor(safe / 1000)
        const minutes = Math.floor(totalSeconds / 60)
        const seconds = totalSeconds % 60
        const tenths = Math.floor((safe % 1000) / 100)
        return `${minutes}:${String(seconds).padStart(2, "0")}.${tenths}`
    }

    const totalSeconds = Math.ceil(safe / 1000)
    const minutes = Math.floor(totalSeconds / 60)
    const seconds = totalSeconds % 60
    return `${minutes}:${String(seconds).padStart(2, "0")}`
}

// Live standings: start from the ratings before the tournament and apply every
// finished game in the same order the generator used for the Elo changes.
export function arenaStandings(tournament: ArenaTournament, elapsedMs: number): ArenaStanding[] {
    const rows = new Map<string, ArenaStanding>()

    for (const [botId, before] of Object.entries(tournament.ratingsBefore)) {
        rows.set(botId, {
            botId,
            ratingBefore: before.rating,
            rating: before.rating,
            change: 0,
            games: 0,
            wins: 0,
            draws: 0,
            losses: 0,
            score: 0,
        })
    }

    const finished = tournament.games
        .filter(game => game.endMs <= elapsedMs)
        .sort((a, b) => a.endMs - b.endMs || a.id.localeCompare(b.id))

    for (const game of finished) {
        const white = rows.get(game.white)
        const black = rows.get(game.black)
        if (!white || !black) continue

        const whiteScore = game.result === "1-0" ? 1 : game.result === "1/2-1/2" ? 0.5 : 0
        const blackScore = 1 - whiteScore

        applyStandingGame(white, whiteScore, game.elo.whiteAfter)
        applyStandingGame(black, blackScore, game.elo.blackAfter)
    }

    return Array.from(rows.values()).sort((a, b) => b.score - a.score || b.rating - a.rating || a.botId.localeCompare(b.botId))
}

function applyStandingGame(row: ArenaStanding, score: number, rating: number) {
    row.games += 1
    row.score += score
    if (score === 1) row.wins += 1
    else if (score === 0.5) row.draws += 1
    else row.losses += 1
    row.rating = rating
    row.change = Math.round(row.rating - row.ratingBefore)
}

// A PGN for the analyzer. A live game can be sent up to its current move.
export function arenaGamePgn(
    game: ArenaGame,
    whiteName: string,
    blackName: string,
    whiteElo: number,
    blackElo: number,
    startsAt: number,
    moveLimit = game.moves.length,
) {
    const chess = new Chess()
    const limit = Math.max(0, Math.min(moveLimit, game.moves.length))

    for (let i = 0; i < limit; i++) {
        try {
            chess.move(game.moves[i].san)
        } catch {
            break
        }
    }

    const complete = limit >= game.moves.length
    const date = new Date(startsAt).toISOString().slice(0, 10).replace(/-/g, ".")

    chess.header("Event", "Meso Chess Bot Arena")
    chess.header("Site", "Meso Chess")
    chess.header("Date", date)
    chess.header("White", whiteName)
    chess.header("Black", blackName)
    chess.header("WhiteElo", String(Math.round(whiteElo)))
    chess.header("BlackElo", String(Math.round(blackElo)))
    chess.header("TimeControl", "300+1")
    chess.header("Result", complete ? game.result : "*")

    return chess.pgn()
}

export async function fetchArenaState(signal?: AbortSignal): Promise<ArenaState> {
    const url = `${arenaDataBaseUrl()}/state.json?t=${Math.floor(Date.now() / 15_000)}`
    const response = await fetch(url, { signal, cache: "no-store" })
    if (!response.ok) throw new Error(`Arena state is not available (${response.status}).`)
    return await response.json() as ArenaState
}

export async function fetchArenaTournament(id: string, version: number, signal?: AbortSignal): Promise<ArenaTournament> {
    const url = `${arenaDataBaseUrl()}/${arenaTournamentFile(id)}?v=${version}`
    const response = await fetch(url, { signal, cache: "no-store" })
    if (!response.ok) throw new Error(`Arena tournament is not available (${response.status}).`)
    return await response.json() as ArenaTournament
}
