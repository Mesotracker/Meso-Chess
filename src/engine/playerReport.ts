import { accuracyToElo, accuracyToPhaseElo, groupAccuracy, getAccuracyModel, MIN_RATED_MOVES, ratingEventCounts } from "./accuracy"
import type { accuracyStateSummary } from "./accuracy"
import { buildEstimatedSkillSummary, buildSkillSummary } from "./skillIndex"
import type { ReportSkillSummary, SkillLookbackGame } from "./skillIndex"
import { cacheGet, cacheGetMany, cacheSet } from "./cache"
import { findOpeningInPositions, getOpeningBookIndex } from "./openings"
import { expectedScoreFor, performanceRatingFromScore, standardDeviation } from "./ratingStats"
import { winChance } from "./expectedPoints"
import { createEngineWorker, openings, parsePGNWithPool } from "./stockfish"
import type { ParsePGNOptions } from "./stockfish"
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

const CHESS_COM_API = "https://api.chess.com/pub"
const CHESS_COM_READER = "https://r.jina.ai/"

export class ReportError extends Error { }

interface ChessComPlayerSide {
    username: string,
    rating: number,
    result: string,
}

export interface ChessComGame {
    url: string,
    pgn: string,
    end_time: number,
    rated: boolean,
    time_class: string,
    time_control?: string,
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

export interface ReportWindow {
    start: number,
    end: number,
}

export interface FetchedReportGames {
    games: ChessComGame[],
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

export type ReportConfidence = "low" | "medium" | "high"

export type ReportTermination = "checkmate" | "time" | "resign" | "other"

export interface ReportEndReasons {
    wins: Record<ReportTermination, number>,
    losses: Record<ReportTermination, number>,
}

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
    termination: ReportTermination,
    accuracy: number | null,
    elo: number | null,
    ratedMoves: number,
    moveCounts: ReportMoveCounts,
    brilliants: ReportBrilliants,
    phases: ReportPhases,
    mistakes: number,
    blunders: number,
    criticals: number,
    acpl: number | null,
    state: accuracyStateSummary,
    openingName: string | null,
    reachedWinning: boolean,
    reachedLosing: boolean,
    confidence: ReportConfidence,
    verifiedMoves: number,
}

export interface ReportColorStats {
    games: number,
    wins: number,
    draws: number,
    losses: number,
    score: number | null,
    accuracy: number | null,
    elo: number | null,
}

export interface ReportOpponentBand {
    id: "below" | "near" | "above",
    label: string,
    games: number,
    score: number,
    accuracy: number | null,
    elo: number | null,
}

export interface ReportResultsSummary {
    games: number,
    score: number | null,
    averageOpponent: number | null,
    performance: number | null,
    expectationGames: number,
    actualPoints: number | null,
    expectedPoints: number | null,
    diff: number | null,
}

export interface ReportOpeningResult {
    name: string,
    games: number,
    wins: number,
    draws: number,
    losses: number,
    score: number,
    accuracy: number | null,
    openingMistakes: number,
    openingBlunders: number,
}

export interface ReportActivity {
    activeDays: number,
    gamesPerWeek: number | null,
    currentWinStreak: number,
    longestWinStreak: number,
}

export interface ReportSummary {
    games: ReportGame[],
    trend: ReportGame[],
    ratedGames: number,
    averageAccuracy: number | null,
    totalRatedMoves: number,
    estimatedElo: number | null,
    eloInterval: { low: number, high: number } | null,
    confidence: ReportConfidence | null,
    skill: ReportSkillSummary,
    totalBrilliants: number,
    gamesWithBrilliants: number,
    brilliantBreakdown: Omit<ReportBrilliants, "total">,
    phases: ReportPhases,
    timeClasses: ReportTimeClass[],
    bestGame: ReportGame | null,
    worstGame: ReportGame | null,
    moveCounts: ReportMoveCounts,
    record: { wins: number, draws: number, losses: number },
    endReasons: ReportEndReasons,
    results: ReportResultsSummary,
    acpl: number | null,
    errorRate: number | null,
    state: accuracyStateSummary,
    conversion: { opportunities: number, converted: number, rate: number | null },
    comeback: { opportunities: number, points: number, rate: number | null },
    colorSplit: { w: ReportColorStats, b: ReportColorStats },
    opponentBands: ReportOpponentBand[],
    consistency: { eloStdDev: number | null, accuracyStdDev: number | null },
    openings: ReportOpeningResult[],
    activity: ReportActivity,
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

function reachError() {
    return new ReportError("Could not reach Chess.com. Check your internet connection and try again.")
}

function throwForStatus(status: number): never {
    if (status === 404) throw new ReportError("That Chess.com player could not be found. Check the username and try again.")
    if (status === 429) throw new ReportError("Chess.com is rate limiting requests. Wait a moment, then try again.")
    throw new ReportError(`Chess.com returned an error (${status}). Try again in a moment.`)
}

function parseReaderJson<T>(text: string): T | null {
    const marker = "Markdown Content:"
    const index = text.indexOf(marker)
    let body = (index >= 0 ? text.slice(index + marker.length) : text).trim()
    if (body[0] !== "{" && body[0] !== "[") {
        const start = body.search(/[{[]/)
        if (start < 0) return null
        body = body.slice(start)
    }

    try {
        return JSON.parse(body) as T
    } catch {
        return null
    }
}

// Some networks and browser privacy settings block direct requests to the
// Chess.com API (a CORS or connection failure). A public text reader returns
// the same JSON, so the report still loads when the direct request fails.
async function fetchJsonThroughReader<T>(url: string, signal: AbortSignal): Promise<T> {
    let response: Response
    let text: string

    try {
        response = await fetch(`${CHESS_COM_READER}${url}`, { signal })
        text = await response.text()
    } catch {
        if (signal.aborted) throw abortError()
        throw reachError()
    }

    if (signal.aborted) throw abortError()

    const status = text.match(/Target URL returned error (\d{3})/)
    if (status) throwForStatus(Number(status[1]))
    if (!response.ok) throw reachError()

    const parsed = parseReaderJson<T>(text)
    if (parsed === null) throw reachError()
    return parsed
}

async function fetchJson<T>(url: string, signal: AbortSignal): Promise<T> {
    let response: Response

    try {
        response = await fetch(url, { signal })
    } catch {
        if (signal.aborted) throw abortError()
        return fetchJsonThroughReader<T>(url, signal)
    }

    if (!response.ok) throwForStatus(response.status)

    try {
        return await response.json() as T
    } catch {
        if (signal.aborted) throw abortError()
        throw new ReportError("Chess.com returned an unexpected response. Try again in a moment.")
    }
}

const JSON_CACHE_MS = 10 * 60 * 1000
const jsonMemory = new Map<string, { value: unknown, at: number }>()

// Chess.com month archives do not change after the month ends, and a report and
// its calendar often ask for the same month. Keep a short cached copy so the
// second read is free and the API is not called twice.
async function fetchJsonCached<T>(url: string, signal: AbortSignal): Promise<T> {
    if (signal.aborted) throw abortError()

    const memory = jsonMemory.get(url)
    if (memory && Date.now() - memory.at <= JSON_CACHE_MS) return memory.value as T

    const key = `chesscom:${url}`
    const stored = await cacheGet<T>(key, JSON_CACHE_MS)
    if (signal.aborted) throw abortError()
    if (stored !== null) {
        jsonMemory.set(url, { value: stored, at: Date.now() })
        return stored
    }

    const value = await fetchJson<T>(url, signal)
    jsonMemory.set(url, { value, at: Date.now() })
    void cacheSet(key, value)
    return value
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

export async function fetchReportArchives(player: string, signal: AbortSignal): Promise<ReportArchive[]> {
    const response = await fetchJsonCached<{ archives: string[] }>(`${CHESS_COM_API}/player/${encodeURIComponent(player)}/games/archives`, signal)
    const urls = Array.isArray(response.archives) ? response.archives : []
    const archives: ReportArchive[] = []

    for (const url of urls) {
        const month = archiveMonthKey(url)
        if (month) archives.push({ month, url })
    }

    return archives.sort((a, b) => a.month.localeCompare(b.month))
}

export async function fetchReportArchiveGames(archive: ReportArchive, signal: AbortSignal): Promise<ChessComGame[]> {
    const response = await fetchJsonCached<{ games: ChessComGame[] }>(archive.url, signal)
    return Array.isArray(response.games) ? response.games : []
}

export interface ReportDayCountOptions {
    // Use the same filters as the report scan, so each day count matches the
    // games that a day or week report will scan.
    username?: string,
    timeClass?: string,
}

export interface ReportDayStats {
    games: number,
    wins: number,
    draws: number,
    losses: number,
    ratedGames: number,
    // Estimated seconds of live play. Daily games have no playable clock.
    timeSeconds: number,
    // Net rating change across the rated games of the day.
    eloChange: number | null,
    opponentRatingTotal: number,
    opponentRatingGames: number,
    // Rating after the last game of the day.
    rating: number | null,
}

const CLOCK_PATTERN = /\[%clk (\d+):(\d{2}):(\d{2}(?:\.\d+)?)\]/g

function parseClock(match: RegExpExecArray) {
    return Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3])
}

// "600" or "180+2". Daily controls such as "1/86400" return null.
function parseLiveTimeControl(value: string | undefined) {
    if (!value || value.includes("/")) return null
    const [basePart, incrementPart] = value.split("+")
    const base = Number(basePart)
    if (!Number.isFinite(base) || base <= 0) return null
    const increment = incrementPart === undefined ? 0 : Number(incrementPart)
    return { base, increment: Number.isFinite(increment) && increment > 0 ? increment : 0 }
}

// Wall-clock time of a live game. Chess.com PGNs store each side's clock after
// every move. Each side used its base time plus its increments minus its last
// clock, so the game lasted about the sum of both used times. Without clocks,
// use the base time plus 40 moves of increment.
function estimateGameSeconds(game: ChessComGame) {
    if (game.time_class === "daily") return 0
    const control = parseLiveTimeControl(game.time_control)
    if (!control) return 0

    const clocks: number[] = []
    CLOCK_PATTERN.lastIndex = 0
    let match = CLOCK_PATTERN.exec(game.pgn)
    while (match) {
        clocks.push(parseClock(match))
        match = CLOCK_PATTERN.exec(game.pgn)
    }

    if (clocks.length >= 2) {
        const finalSum = clocks[clocks.length - 1] + clocks[clocks.length - 2]
        const seconds = 2 * control.base + control.increment * clocks.length - finalSum
        if (seconds > 0) return seconds
    }

    return control.base + control.increment * 40
}

export async function fetchReportMonthDayStats(archive: ReportArchive, signal: AbortSignal, options: ReportDayCountOptions = {}): Promise<Record<string, ReportDayStats>> {
    const response = await fetchJsonCached<{ games: ChessComGame[] }>(archive.url, signal)
    const games = Array.isArray(response.games) ? response.games : []
    const stats: Record<string, ReportDayStats> = {}
    const player = options.username?.trim()
    const playerKey = player?.toLowerCase()
    const timeClass = options.timeClass && options.timeClass !== "all" ? options.timeClass : null
    const filtered = games.filter(game => {
        if (!isStandardGame(game)) return false
        if (player && !isPlayerGame(game, player)) return false
        if (timeClass && game.time_class !== timeClass) return false
        return true
    }).sort((a, b) => a.end_time - b.end_time)
    // Ratings are separate for each time class, so each class keeps its own
    // last rating after a rated game.
    const lastRatingByClass = new Map<string, number>()

    for (const game of filtered) {
        const isWhite = !playerKey || game.white.username.trim().toLowerCase() === playerKey
        const own = isWhite ? game.white : game.black
        const opponent = isWhite ? game.black : game.white
        const result = getResult(game, isWhite ? "w" : "b")
        const key = reportDayKey(game.end_time * 1000)
        const day = stats[key] ?? {
            games: 0,
            wins: 0,
            draws: 0,
            losses: 0,
            ratedGames: 0,
            timeSeconds: 0,
            eloChange: null,
            opponentRatingTotal: 0,
            opponentRatingGames: 0,
            rating: null,
        }
        stats[key] = day

        day.games++
        if (result === "win") day.wins++
        else if (result === "draw") day.draws++
        else day.losses++
        day.timeSeconds += estimateGameSeconds(game)

        if (opponent.rating > 0) {
            day.opponentRatingTotal += opponent.rating
            day.opponentRatingGames++
        }
        if (own.rating > 0) day.rating = own.rating

        if (game.rated) {
            day.ratedGames++
            const rating = own.rating
            const previous = lastRatingByClass.get(game.time_class)
            let delta = 0

            if (rating > 0 && opponent.rating > 0) {
                if (previous !== undefined) {
                    delta = rating - previous
                } else {
                    // The month has no earlier rated game of this time class.
                    // Estimate the first change with the Elo formula.
                    const score = result === "win" ? 1 : result === "draw" ? 0.5 : 0
                    delta = 20 * (score - expectedScoreFor(rating, opponent.rating))
                }
            }

            day.eloChange = (day.eloChange ?? 0) + delta
            if (rating > 0) lastRatingByClass.set(game.time_class, rating)
        }
    }

    for (const day of Object.values(stats)) {
        if (day.eloChange !== null) day.eloChange = Math.round(day.eloChange)
    }

    return stats
}

function isStandardGame(game: ChessComGame) {
    return game.rules === "chess" && Boolean(game.pgn) && Boolean(game.white?.username) && Boolean(game.black?.username)
}

// Exactly one side must be the requested player. This drops self-games and
// stray archive entries that would otherwise show the player as their own
// opponent.
function isPlayerGame(game: ChessComGame, username: string) {
    const player = username.trim().toLowerCase()
    const white = game.white.username.trim().toLowerCase() === player
    const black = game.black.username.trim().toLowerCase() === player
    return white !== black
}

function getResult(game: ChessComGame, color: "w" | "b"): "win" | "loss" | "draw" {
    const player = color === "w" ? game.white : game.black
    const opponent = color === "w" ? game.black : game.white

    if (player.result === "win") return "win"
    if (opponent.result === "win") return "loss"
    return "draw"
}

function terminationFromResult(result: string): ReportTermination {
    const value = result.trim().toLowerCase()
    if (value === "checkmated" || value === "checkmate") return "checkmate"
    if (value === "timeout") return "time"
    if (value === "resigned" || value === "resign") return "resign"
    return "other"
}

// How the game ended for the player. The losing side's result gives the
// reason, so a win uses the opponent's result and a loss uses the player's.
export function reportTerminationForPlayer(game: ChessComGame, username: string): ReportTermination {
    const player = username.trim().toLowerCase()
    const isWhite = game.white.username.trim().toLowerCase() === player
    const own = isWhite ? game.white : game.black
    const opponent = isWhite ? game.black : game.white
    return terminationFromResult(own.result === "win" ? opponent.result : own.result)
}

export async function fetchReportGames(username: string, range: ReportRange, signal: AbortSignal, onProgress?: (message: string) => void, window?: ReportWindow): Promise<FetchedReportGames> {
    const player = username.trim()
    if (!player) throw new ReportError("Enter a Chess.com username.")

    onProgress?.("Fetching game archives…")

    const archives = await fetchReportArchives(player, signal)

    const cutoff = getCutoff(range, Date.now())
    const windowStart = window ? window.start : cutoff
    const windowEnd = window ? window.end : Infinity

    const relevant = archives.filter(archive => {
        const bounds = getMonthBounds(archive.url)
        if (bounds === null) return true
        return bounds.end > windowStart && bounds.start < windowEnd
    })

    if (!relevant.length) return { games: [], archives }

    const games: ChessComGame[] = []
    let monthsChecked = 0

    // Fetch a few months at once to hide network delay, newest first. Every
    // game in the window is kept: there is no per-report game cap, so the
    // whole selected range is reviewed.
    let nextMonth = relevant.length - 1
    const fetchMonths = async () => {
        while (true) {
            throwIfAborted(signal)
            const monthIndex = nextMonth--
            if (monthIndex < 0) return

            const archive = await fetchJsonCached<{ games: ChessComGame[] }>(relevant[monthIndex].url, signal)
            const monthGames = Array.isArray(archive.games) ? archive.games : []

            for (const game of monthGames) {
                if (!isStandardGame(game) || !isPlayerGame(game, player)) continue

                const ended = game.end_time * 1000
                if (ended < windowStart || ended >= windowEnd) continue

                games.push(game)
            }

            monthsChecked++
            onProgress?.(`Checked ${monthsChecked} ${monthsChecked === 1 ? "month" : "months"} · ${games.length} games found`)
        }
    }

    await Promise.all(Array.from({ length: Math.min(3, relevant.length) }, fetchMonths))

    const sorted = games.sort((a, b) => b.end_time - a.end_time)

    return { games: sorted, archives }
}

// Newest standard games on the account, up to the requested limit. Newest
// archive first, and the month cap keeps an account full of variant games from
// walking years back.
export async function fetchRecentFullReportGames(username: string, limit: number, signal: AbortSignal): Promise<ChessComGame[]> {
    const player = username.trim()
    if (!player) throw new ReportError("Enter a Chess.com username.")

    const archives = await fetchReportArchives(player, signal)
    const games: ChessComGame[] = []
    let monthsRead = 0

    for (let i = archives.length - 1; i >= 0 && games.length < limit && monthsRead < 12; i--) {
        throwIfAborted(signal)
        monthsRead++

        const archive = await fetchJsonCached<{ games: ChessComGame[] }>(archives[i].url, signal)
        const monthGames = (Array.isArray(archive.games) ? archive.games : [])
            .filter(game => isStandardGame(game) && isPlayerGame(game, player))
            .sort((a, b) => b.end_time - a.end_time)

        for (const game of monthGames) {
            if (games.length >= limit) break
            games.push(game)
        }
    }

    return games
}

// Newest rated standard games on the account, up to the requested limit, with
// an optional time class filter. Used by the friends leaderboard for a short,
// consistent sample. Newest archive first, and the month cap keeps an account
// with no recent games from walking years back.
export async function fetchRecentRatedReportGames(username: string, limit: number, timeClass: string | null, signal: AbortSignal): Promise<ChessComGame[]> {
    const player = username.trim()
    if (!player) throw new ReportError("Enter a Chess.com username.")

    const playerKey = player.toLowerCase()
    const archives = await fetchReportArchives(player, signal)
    const games: ChessComGame[] = []
    let monthsRead = 0

    for (let i = archives.length - 1; i >= 0 && games.length < limit && monthsRead < 12; i--) {
        throwIfAborted(signal)
        monthsRead++

        const monthGames = (await fetchReportArchiveGames(archives[i], signal))
            .filter(game => isStandardGame(game) && isPlayerGame(game, playerKey) && game.rated && (!timeClass || game.time_class === timeClass))
            .sort((a, b) => b.end_time - a.end_time)

        for (const game of monthGames) {
            if (games.length >= limit) break
            games.push(game)
        }
    }

    return games
}

export function toReportGamePreview(game: ChessComGame): ReportGamePreview {
    return {
        url: game.url,
        pgn: game.pgn,
        endTime: game.end_time * 1000,
        timeClass: game.time_class,
        rated: game.rated,
        white: { name: game.white.username, rating: game.white.rating, result: game.white.result },
        black: { name: game.black.username, rating: game.black.rating, result: game.black.result },
    }
}

export async function fetchRecentReportGames(username: string, limit: number, signal: AbortSignal): Promise<ReportGamePreview[]> {
    const games = await fetchRecentFullReportGames(username, limit, signal)

    return games.map(toReportGamePreview)
}

export function createReportEngine() {
    // Use the multi-threaded engine when the browser allows shared memory,
    // the same engine the single-game review uses.
    return createEngineWorker(true)
}

const openingsMemory = new Map<string, openings>()
const openingsInflight = new Map<string, Promise<openings>>()

export async function fetchReportOpenings(signal: AbortSignal): Promise<openings> {
    const basePath = process.env.NEXT_PUBLIC_BASE_PATH ?? ""
    if (signal.aborted) throw abortError()

    const cached = openingsMemory.get(basePath)
    if (cached) return cached

    const key = `openings:${basePath || "root"}`
    const stored = await cacheGet<openings>(key)
    if (signal.aborted) throw abortError()

    if (stored && Object.keys(stored).length) {
        openingsMemory.set(basePath, stored)
        return stored
    }

    let pending = openingsInflight.get(basePath)
    if (!pending) {
        pending = (async () => {
            const response = await fetch(`${basePath}/openings/openings.json`, { signal })
            if (!response.ok) return {}
            const data = await response.json() as openings
            if (Object.keys(data).length) {
                openingsMemory.set(basePath, data)
                void cacheSet(key, data)
            }
            return data
        })().finally(() => openingsInflight.delete(basePath))
        openingsInflight.set(basePath, pending)
    }

    try {
        return await pending
    } catch {
        if (signal.aborted) throw abortError()
        return {}
    }
}

const PRIOR_GAMES_KEYS = ["chess_bullet", "chess_blitz", "chess_rapid", "chess_daily"]

// Total standard games on the Chess.com account across the four normal time
// classes. Used only to seed the new-player K-factor, so the same game keeps
// the same K when the report range changes.
export async function fetchReportPriorRatedGames(username: string, signal: AbortSignal): Promise<number | null> {
    const player = username.trim()
    if (!player) return null

    try {
        const stats = await fetchJsonCached<Record<string, { record?: { win?: number, loss?: number, draw?: number } } | undefined>>(
            `${CHESS_COM_API}/player/${encodeURIComponent(player)}/stats`,
            signal
        )
        let total = 0

        for (const key of PRIOR_GAMES_KEYS) {
            const record = stats[key]?.record
            if (!record) continue
            total += (record.win ?? 0) + (record.loss ?? 0) + (record.draw ?? 0)
        }

        return total > 0 ? total : null
    } catch (error) {
        if (signal.aborted) throw error
        return null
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

export const REPORT_ANALYSIS_VERSION = 19

// How much to trust one game's accuracy. Short games and light scans are
// noisy, and a move that was checked again with a larger search is a stronger
// fact. The points give low, medium or high confidence.
export function accuracyConfidence(ratedMoves: number, depth: number, verifiedMoves: number): ReportConfidence {
    // A short game is always a rough estimate, even when moves were re-checked.
    if (ratedMoves < 8) return "low"

    const movePoints = ratedMoves >= 20 ? 2 : 1
    const depthPoints = depth >= 12 ? 2 : depth >= 8 ? 1 : 0
    const verifyPoints = verifiedMoves >= 2 ? 2 : verifiedMoves >= 1 ? 1 : 0
    const score = movePoints + depthPoints + verifyPoints

    return score >= 5 ? "high" : score >= 3 ? "medium" : "low"
}

// Saved analysis is from one player's point of view, so the key includes the
// player. Two players who played each other must not share one saved result,
// or the second player sees the game from the first player's side.
function reportGameCacheKey(url: string, depth: number, username: string) {
    const player = username.trim().toLowerCase()
    return `report-game:v${REPORT_ANALYSIS_VERSION}:${depth}:${player}:${url}`
}

export async function getCachedReportGame(url: string, depth: number, username: string): Promise<ReportGame | null> {
    const cached = await cacheGet<ReportGame>(reportGameCacheKey(url, depth, username))
    return cached && isSavedGameFor(cached, url, username) ? cached : null
}

function isSavedGameFor(cached: ReportGame, url: string, username: string) {
    return cached.url === url && cached.opponent.trim().toLowerCase() !== username.trim().toLowerCase()
}

// Saved analysis for a whole scan in one read, keyed by game URL. Reading the
// games one by one costs a database round trip each.
export async function getCachedReportGames(urls: string[], depth: number, username: string): Promise<Map<string, ReportGame>> {
    const saved = await cacheGetMany<ReportGame>(urls.map(url => reportGameCacheKey(url, depth, username)))
    const games = new Map<string, ReportGame>()

    for (const url of urls) {
        const cached = saved.get(reportGameCacheKey(url, depth, username))
        if (cached && isSavedGameFor(cached, url, username)) games.set(url, cached)
    }

    return games
}

function playerWinChance(entry: move, color: "w" | "b"): number | null {
    if (entry.mateInWhite !== undefined && entry.mateInWhite !== null) {
        if (entry.mateInWhite === 0) return null
        const winningForWhite = entry.mateInWhite > 0
        return winningForWhite === (color === "w") ? 1 : 0
    }

    if (entry.whiteEval === undefined || entry.whiteEval === null) return null

    const pawns = color === "w" ? entry.whiteEval : -entry.whiteEval
    if (pawns >= 10) return 1
    if (pawns <= -10) return 0

    return winChance(pawns)
}

export async function analyzeReportGame(worker: Worker | Worker[], game: ChessComGame, username: string, depth: number, openings: openings, signal: AbortSignal, onProgress?: (progress: number) => void, options?: ParsePGNOptions): Promise<ReportGame> {
    const player = username.trim().toLowerCase()
    const isWhite = game.white.username.toLowerCase() === player
    const isBlack = game.black.username.toLowerCase() === player

    if (isWhite === isBlack) throw new ReportError("This game does not belong to the requested player.")

    const color = isWhite ? "w" : "b"
    const opponent = isWhite ? game.black : game.white
    const playerSide = isWhite ? game.white : game.black

    const workers = Array.isArray(worker) ? worker : [worker]
    const { moves } = await parsePGNWithPool(workers, game.pgn, depth, openings, progress => onProgress?.(progress), signal, undefined, options?.lite ? { ...options, onlyColor: color } : options)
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
        const phaseAccuracy = moves >= MIN_RATED_MOVES ? groupAccuracy(values) : null

        return {
            accuracy: phaseAccuracy,
            elo: phaseAccuracy === null ? null : accuracyToPhaseElo(phaseAccuracy, moves, ratedMoves, phaseEvents, phase, opponent.rating, playerSide.rating, accuracy),
            moves,
            mistakes: (phaseEvents.mistake ?? 0) + (phaseEvents.miss ?? 0),
            blunders: phaseEvents.blunder ?? 0,
            games: phaseAccuracy === null ? 0 : 1,
        }
    }

    let reachedWinning = false
    let reachedLosing = false
    for (const entry of moves) {
        const chance = playerWinChance(entry, color)
        if (chance === null) continue
        if (chance >= 0.75) reachedWinning = true
        if (chance <= 0.25) reachedLosing = true
    }

    const openingName = findOpeningInPositions(moves.slice(1).map(entry => entry.fen), getOpeningBookIndex(openings))
    // A parsed move's color is the side to move after it, so the player made
    // the moves where the stored color is the other side.
    const verifiedMoves = moves.filter(entry => entry.verified && entry.color !== color).length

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
        termination: reportTerminationForPlayer(game, player),
        accuracy,
        elo: accuracy === null ? null : accuracyToElo(accuracy, ratedMoves, events, opponent.rating, playerSide.rating),
        ratedMoves,
        moveCounts: countMoveRatings(moves, color),
        brilliants: { genius, tactical, terminal, total: genius + tactical + terminal },
        phases: {
            opening: summarizePhase("opening"),
            middlegame: summarizePhase("middlegame"),
            endgame: summarizePhase("endgame"),
        },
        // A miss is a mistake that let the opponent off, so it counts here too.
        mistakes: (events.mistake ?? 0) + (events.miss ?? 0),
        blunders: events.blunder ?? 0,
        criticals: events.critical ?? 0,
        acpl: model.acpl[color],
        state: model.state[color],
        openingName,
        reachedWinning,
        reachedLosing,
        confidence: accuracyConfidence(ratedMoves, depth, verifiedMoves),
        verifiedMoves,
    }
}


export async function analyzeReportGameCached(worker: Worker | Worker[], game: ChessComGame, username: string, depth: number, openings: openings, signal: AbortSignal, onProgress?: (progress: number) => void, options?: ParsePGNOptions): Promise<{ game: ReportGame, cached: boolean }> {
    const cached = await getCachedReportGame(game.url, depth, username)
    if (signal.aborted) throw abortError()

    if (cached) {
        onProgress?.(100)
        return { game: cached, cached: true }
    }

    const analyzed = await analyzeReportGame(worker, game, username, depth, openings, signal, onProgress, options)
    void cacheSet(reportGameCacheKey(game.url, depth, username), analyzed)
    return { game: analyzed, cached: false }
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

function summarizeColor(games: ReportGame[], color: "w" | "b"): ReportColorStats {
    const list = games.filter(game => game.color === color)
    let wins = 0, draws = 0, losses = 0

    for (const game of list) {
        if (game.result === "win") wins++
        else if (game.result === "loss") losses++
        else draws++
    }

    const rated = list.filter(game => game.accuracy !== null && game.elo !== null && game.elo > 0)
    const moves = rated.reduce((total, game) => total + game.ratedMoves, 0)
    const weightedAccuracy = rated.reduce((total, game) => total + (game.accuracy ?? 0) * game.ratedMoves, 0)

    return {
        games: list.length,
        wins,
        draws,
        losses,
        score: list.length ? (wins + draws * 0.5) / list.length : null,
        accuracy: moves ? weightedAccuracy / moves : null,
        elo: medianElo(rated.map(game => game.elo as number)),
    }
}

function summarizeOpponentBands(games: ReportGame[]): ReportOpponentBand[] {
    const eligible = games.filter(game => game.opponentRating > 0 && game.playerRating > 0)
    const bands: { id: "below" | "near" | "above", label: string, match: (diff: number) => boolean }[] = [
        { id: "below", label: "Lower rated (100+ below)", match: diff => diff <= -100 },
        { id: "near", label: "Similar (under 100 apart)", match: diff => diff > -100 && diff < 100 },
        { id: "above", label: "Higher rated (100+ above)", match: diff => diff >= 100 },
    ]

    return bands.map(band => {
        const list = eligible.filter(game => band.match(game.opponentRating - game.playerRating))
        const rated = list.filter(game => game.accuracy !== null && game.elo !== null)
        const moves = rated.reduce((total, game) => total + game.ratedMoves, 0)
        const weightedAccuracy = rated.reduce((total, game) => total + (game.accuracy ?? 0) * game.ratedMoves, 0)
        const points = list.reduce((total, game) => total + (game.result === "win" ? 1 : game.result === "draw" ? 0.5 : 0), 0)

        return {
            id: band.id,
            label: band.label,
            games: list.length,
            score: list.length ? points / list.length : 0,
            accuracy: moves ? weightedAccuracy / moves : null,
            elo: medianElo(rated.map(game => game.elo as number).filter(elo => elo > 0)),
        }
    }).filter(band => band.games > 0)
}

function summarizeResults(games: ReportGame[]): ReportResultsSummary {
    const sample = games.filter(game => game.rated && game.opponentRating > 0)
    if (!sample.length) {
        return { games: 0, score: null, averageOpponent: null, performance: null, expectationGames: 0, actualPoints: null, expectedPoints: null, diff: null }
    }

    let points = 0
    let opponentTotal = 0
    for (const game of sample) {
        points += game.result === "win" ? 1 : game.result === "draw" ? 0.5 : 0
        opponentTotal += game.opponentRating
    }

    const score = points / sample.length
    const averageOpponent = Math.round(opponentTotal / sample.length)
    const performance = sample.length >= 5 ? performanceRatingFromScore(averageOpponent, score) : null

    let actualPoints = 0
    let expectedPoints = 0
    let expectationGames = 0
    for (const game of sample) {
        if (game.playerRating <= 0) continue
        expectationGames++
        actualPoints += game.result === "win" ? 1 : game.result === "draw" ? 0.5 : 0
        expectedPoints += expectedScoreFor(game.playerRating, game.opponentRating)
    }

    return {
        games: sample.length,
        score,
        averageOpponent,
        performance,
        expectationGames,
        actualPoints: expectationGames ? actualPoints : null,
        expectedPoints: expectationGames ? expectedPoints : null,
        diff: expectationGames ? actualPoints - expectedPoints : null,
    }
}

function summarizeState(games: ReportGame[]): accuracyStateSummary {
    const totals: Record<"ahead" | "equal" | "behind", { sum: number, moves: number }> = {
        ahead: { sum: 0, moves: 0 },
        equal: { sum: 0, moves: 0 },
        behind: { sum: 0, moves: 0 },
    }

    for (const game of games) {
        for (const id of ["ahead", "equal", "behind"] as const) {
            const bucket = game.state[id]
            if (!bucket || bucket.accuracy === null || bucket.moves <= 0) continue
            totals[id].sum += bucket.accuracy * bucket.moves
            totals[id].moves += bucket.moves
        }
    }

    const result = { ahead: { accuracy: null, moves: 0 }, equal: { accuracy: null, moves: 0 }, behind: { accuracy: null, moves: 0 } } as accuracyStateSummary
    for (const id of ["ahead", "equal", "behind"] as const) {
        result[id] = {
            accuracy: totals[id].moves ? totals[id].sum / totals[id].moves : null,
            moves: totals[id].moves,
        }
    }

    return result
}

function summarizeOpenings(games: ReportGame[]): ReportOpeningResult[] {
    const map = new Map<string, { name: string, games: number, wins: number, draws: number, losses: number, accSum: number, accMoves: number, openingMistakes: number, openingBlunders: number }>()

    for (const game of games) {
        if (!game.openingName) continue

        let entry = map.get(game.openingName)
        if (!entry) {
            entry = { name: game.openingName, games: 0, wins: 0, draws: 0, losses: 0, accSum: 0, accMoves: 0, openingMistakes: 0, openingBlunders: 0 }
            map.set(game.openingName, entry)
        }

        entry.games++
        if (game.result === "win") entry.wins++
        else if (game.result === "loss") entry.losses++
        else entry.draws++

        const opening = game.phases.opening
        if (opening.accuracy !== null && opening.moves > 0) {
            entry.accSum += opening.accuracy * opening.moves
            entry.accMoves += opening.moves
        }
        entry.openingMistakes += opening.mistakes
        entry.openingBlunders += opening.blunders
    }

    return Array.from(map.values())
        .map(entry => ({
            name: entry.name,
            games: entry.games,
            wins: entry.wins,
            draws: entry.draws,
            losses: entry.losses,
            score: (entry.wins + entry.draws * 0.5) / entry.games,
            accuracy: entry.accMoves ? entry.accSum / entry.accMoves : null,
            openingMistakes: entry.openingMistakes,
            openingBlunders: entry.openingBlunders,
        }))
        .sort((a, b) => b.games - a.games || b.score - a.score || a.name.localeCompare(b.name))
        .slice(0, 20)
}

const ACTIVITY_DAY_MS = 24 * 60 * 60 * 1000

function summarizeActivity(games: ReportGame[]): ReportActivity {
    if (!games.length) return { activeDays: 0, gamesPerWeek: null, currentWinStreak: 0, longestWinStreak: 0 }

    const times = games.map(game => game.endTime)
    const span = Math.max(...times) - Math.min(...times)
    const activeDays = new Set(games.map(game => reportDayKey(game.endTime))).size
    const spanDays = Math.max(1, span / ACTIVITY_DAY_MS)
    const gamesPerWeek = span > 0 ? games.length / (spanDays / 7) : null

    const chronological = games.slice().sort((a, b) => a.endTime - b.endTime)
    let longestWinStreak = 0
    let running = 0
    for (const game of chronological) {
        if (game.result === "win") {
            running++
            if (running > longestWinStreak) longestWinStreak = running
        } else running = 0
    }

    let currentWinStreak = 0
    for (let i = chronological.length - 1; i >= 0; i--) {
        if (chronological[i].result !== "win") break
        currentWinStreak++
    }

    return { activeDays, gamesPerWeek, currentWinStreak, longestWinStreak }
}

function summarizeEndReasons(games: ReportGame[]): ReportEndReasons {
    const wins: Record<ReportTermination, number> = { checkmate: 0, time: 0, resign: 0, other: 0 }
    const losses: Record<ReportTermination, number> = { checkmate: 0, time: 0, resign: 0, other: 0 }

    for (const game of games) {
        const reason = game.termination ?? "other"
        if (game.result === "win") wins[reason]++
        else if (game.result === "loss") losses[reason]++
    }

    return { wins, losses }
}

export function summarizeReport(games: ReportGame[], skillGames?: ReportGame[], skillLookback?: SkillLookbackGame[]): ReportSummary {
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

    const worstGame = ratedGames.reduce<ReportGame | null>((worst, game) => {
        if (!worst) return game
        if ((game.elo ?? 0) < (worst.elo ?? 0)) return game
        if ((game.elo ?? 0) === (worst.elo ?? 0) && (game.accuracy ?? 0) < (worst.accuracy ?? 0)) return game
        return worst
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

    let acplSum = 0
    let acplMoves = 0
    for (const game of ratedGames) {
        if (game.acpl === null || game.ratedMoves <= 0) continue
        acplSum += game.acpl * game.ratedMoves
        acplMoves += game.ratedMoves
    }

    const errorCount = games.reduce((total, game) => {
        return total + (game.moveCounts.mistake ?? 0) + (game.moveCounts.miss ?? 0) + (game.moveCounts.blunder ?? 0) + (game.moveCounts.critical ?? 0)
    }, 0)

    const winOpportunities = games.filter(game => game.reachedWinning)
    const conversions = winOpportunities.filter(game => game.result === "win").length
    const loseOpportunities = games.filter(game => game.reachedLosing)
    const comebackPoints = loseOpportunities.reduce((total, game) => total + (game.result === "win" ? 1 : game.result === "draw" ? 0.5 : 0), 0)

    // Report confidence follows the games, weighted by rated moves.
    let confidenceValue = 0
    let confidenceMoves = 0
    for (const game of ratedGames) {
        if (game.ratedMoves <= 0) continue
        const value = game.confidence === "high" ? 2 : game.confidence === "medium" ? 1 : 0
        confidenceValue += value * game.ratedMoves
        confidenceMoves += game.ratedMoves
    }
    const confidenceAverage = confidenceMoves ? confidenceValue / confidenceMoves : null
    const confidence: ReportConfidence | null = confidenceAverage === null
        ? null
        : confidenceAverage >= 1.5 ? "high" : confidenceAverage >= 0.75 ? "medium" : "low"

    const eloStdDev = standardDeviation(elos)
    const accuracyStdDev = standardDeviation(ratedGames.map(game => game.accuracy as number))
    let eloInterval: { low: number, high: number } | null = null
    if (estimatedElo !== null && elos.length >= 3 && eloStdDev !== null) {
        const margin = Math.max(25, Math.round((1.96 * eloStdDev) / Math.sqrt(elos.length)))
        eloInterval = { low: Math.max(100, estimatedElo - margin), high: Math.min(3000, estimatedElo + margin) }
    }

    // The skill index always uses the full rolling window up to the newest
    // game, so every report range shows the same index. Only the history graph
    // is limited to the days in this report.
    // A one-day report estimates the rolling skill window from its own games
    // and the win/loss results of earlier games, so those games are not analyzed.
    const skill = skillLookback
        ? buildEstimatedSkillSummary(skillGames ?? games, skillLookback)
        : buildSkillSummary(skillGames ?? games)
    if (games.length) {
        let earliest = games[0].endTime
        for (const game of games) {
            if (game.endTime < earliest) earliest = game.endTime
        }
        const firstDate = new Date(earliest)
        const reportStart = new Date(firstDate.getFullYear(), firstDate.getMonth(), firstDate.getDate()).getTime()
        skill.history = skill.history.filter(point => point.dayStart >= reportStart)
    }

    return {
        games,
        trend: ratedGames.slice().sort((a, b) => a.endTime - b.endTime),
        ratedGames: ratedGames.length,
        averageAccuracy: totalRatedMoves ? weightedAccuracy / totalRatedMoves : null,
        totalRatedMoves,
        estimatedElo,
        eloInterval,
        confidence,
        skill,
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
        worstGame,
        moveCounts,
        record,
        endReasons: summarizeEndReasons(games),
        results: summarizeResults(games),
        acpl: acplMoves ? acplSum / acplMoves : null,
        errorRate: totalRatedMoves ? (errorCount / totalRatedMoves) * 100 : null,
        state: summarizeState(games),
        conversion: { opportunities: winOpportunities.length, converted: conversions, rate: winOpportunities.length ? conversions / winOpportunities.length : null },
        comeback: { opportunities: loseOpportunities.length, points: comebackPoints, rate: loseOpportunities.length ? comebackPoints / loseOpportunities.length : null },
        colorSplit: { w: summarizeColor(games, "w"), b: summarizeColor(games, "b") },
        opponentBands: summarizeOpponentBands(games),
        consistency: { eloStdDev, accuracyStdDev },
        openings: summarizeOpenings(games),
        activity: summarizeActivity(games),
    }
}
