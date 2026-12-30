import { Chess } from "chess.js"
import { performanceRatingFromScore, scoreConfidenceInterval } from "./ratingStats"
import type { openings } from "./stockfish"
import type { ReportGamePreview } from "./playerReport"

export const OPENING_SAMPLE_SIZES = [50, 100, 200]
export const MIN_CONFIDENT_GAMES = 3

export interface OpeningRange {
    id: string,
    label: string,
    days: number | null,
}

// Time ranges for the opening explorer, from one day up to all time.
export const OPENING_RANGES: OpeningRange[] = [
    { id: "day", label: "Past day", days: 1 },
    { id: "week", label: "7 days", days: 7 },
    { id: "fortnight", label: "14 days", days: 14 },
    { id: "month", label: "Month", days: 30 },
    { id: "quarter", label: "3 months", days: 90 },
    { id: "half", label: "6 months", days: 180 },
    { id: "year", label: "Year", days: 365 },
    { id: "all", label: "All time", days: null },
]

const KEEP_SCORE = 0.55
const RETRY_SCORE = 0.75
const REVIEW_SCORE = 0.4

export type OpeningColor = "w" | "b"

export interface PlayedOpening {
    name: string,
    color: OpeningColor,
    result: "win" | "loss" | "draw",
    opponent: string,
    opponentRating: number,
    endTime: number,
    url: string,
}

export interface OpeningStat {
    name: string,
    color: OpeningColor,
    games: number,
    wins: number,
    draws: number,
    losses: number,
    score: number,
    opponentRating: number | null,
    lastPlayed: number,
    lastGameUrl: string,
    performance: number | null,
    confidence: { low: number, high: number } | null,
    recentGames: number,
    recentScore: number | null,
}

export interface OpeningFilters {
    timeClass?: string,
    ratedOnly?: boolean,
}

export interface OpeningRecord {
    games: number,
    wins: number,
    draws: number,
    losses: number,
    score: number | null,
}

export type OpeningRecommendationKind = "keep" | "new" | "retry" | "review"

export interface OpeningRecommendation {
    kind: OpeningRecommendationKind,
    name: string,
    color: OpeningColor,
    // Games in the recommended line. A new idea has 0 because it has not been played.
    games: number,
    score: number,
    reason: string,
}

export interface OpeningBookIndex {
    byPosition: Map<string, string>,
    positionsByName: Map<string, Set<string>>,
    allNames: string[],
}

// Words that name the shape of a line but not the opening itself. They are
// left out when two lines are compared for a suggestion.
const GENERIC_OPENING_WORDS = new Set([
    "game", "games", "defense", "defence", "opening", "openings", "variation", "variations",
    "attack", "attacks", "system", "systems", "main", "line", "lines", "pawn", "pawns",
    "queen's", "king's", "the", "with", "and", "classical", "normal", "standard", "gambit",
    "accepted", "declined", "variant",
])

export interface OpeningExplorerResult {
    sampled: number,
    recognized: number,
    unmatched: number,
    games: PlayedOpening[],
    stats: OpeningStat[],
    families: OpeningStat[],
    records: { w: OpeningRecord, b: OpeningRecord },
    recommendations: OpeningRecommendation[],
}

interface MutableOpeningStat {
    name: string,
    color: OpeningColor,
    games: number,
    wins: number,
    draws: number,
    losses: number,
    opponentRatingTotal: number,
    lastPlayed: number,
    lastGameUrl: string,
}

// Chess.com uses both spellings, and a few book names miss the space after
// the colon. One form of each name keeps the stats together.
export function canonicalOpeningName(name: string) {
    return name
        .replace(/\s*:\s*/g, ": ")
        .replace(/\bDefence\b/g, "Defense")
        .replace(/\s+/g, " ")
        .trim()
}

// The book stores full FENs, so the move counters differ after a transposition.
// The first four fields describe the position, which is what a book lookup needs.
function positionKey(fen: string) {
    return fen.split(" ").slice(0, 4).join(" ")
}

export function createOpeningBookIndex(book: openings): OpeningBookIndex {
    const byPosition = new Map<string, string>()
    const positionsByName = new Map<string, Set<string>>()

    for (const [fen, rawName] of Object.entries(book)) {
        if (!fen || !rawName) continue

        const name = canonicalOpeningName(rawName)
        if (!name) continue

        const position = positionKey(fen)
        byPosition.set(position, name)

        const positions = positionsByName.get(name)

        if (positions) positions.add(position)
        else positionsByName.set(name, new Set([position]))
    }

    return { byPosition, positionsByName, allNames: Array.from(positionsByName.keys()) }
}

const indexCache = new WeakMap<openings, OpeningBookIndex>()

// The book is large and does not change while the page is open, so build its
// lookup index once and reuse it across games and analyses.
export function getOpeningBookIndex(book: openings): OpeningBookIndex {
    const cached = indexCache.get(book)
    if (cached) return cached

    const index = createOpeningBookIndex(book)
    indexCache.set(book, index)
    return index
}

export function openingFamily(name: string) {
    const colon = name.indexOf(":")
    return colon > 0 ? name.slice(0, colon).trim() : name
}

function openingTheme(name: string) {
    const words = name.toLowerCase().split(/[^a-z\u00c0-\u024f']+/)

    return Array.from(new Set(words.filter(word => word.length >= 3 && !GENERIC_OPENING_WORDS.has(word))))
}

// Replay the game and keep the deepest book position. That gives the most
// specific name for the line that was actually played. The positions are kept
// so a suggestion can skip a line that the player already reached.
// The name of the last book position in a list of FENs, for callers that have
// already read the game.
export function findOpeningInPositions(fens: string[], index: OpeningBookIndex): string | null {
    for (let i = fens.length - 1; i >= 0; i--) {
        const name = index.byPosition.get(positionKey(fens[i]))
        if (name) return name
    }

    return null
}

export function findOpening(pgn: string, index: OpeningBookIndex): { name: string, positions: string[] } | null {
    const chess = new Chess()

    try {
        chess.loadPgn(pgn)
    } catch {
        return null
    }

    let name: string | null = null
    const positions: string[] = []

    for (const entry of chess.history({ verbose: true })) {
        const position = positionKey(entry.after)
        positions.push(position)

        const found = index.byPosition.get(position)
        if (found) name = found
    }

    return name ? { name, positions } : null
}

function playerResult(game: ReportGamePreview, color: OpeningColor): "win" | "loss" | "draw" {
    const own = color === "w" ? game.white : game.black
    const other = color === "w" ? game.black : game.white

    if (own.result === "win") return "win"
    if (other.result === "win") return "loss"
    return "draw"
}

function scoreOf(wins: number, draws: number, games: number) {
    return games ? (wins + draws * 0.5) / games : 0
}

function compareStats(a: OpeningStat, b: OpeningStat) {
    const aConfident = a.games >= MIN_CONFIDENT_GAMES
    const bConfident = b.games >= MIN_CONFIDENT_GAMES

    if (aConfident !== bConfident) return aConfident ? -1 : 1

    return b.score - a.score
        || b.games - a.games
        || b.lastPlayed - a.lastPlayed
        || a.name.localeCompare(b.name)
}

function summarizeRecord(games: PlayedOpening[], color: OpeningColor): OpeningRecord {
    let wins = 0, draws = 0, losses = 0

    for (const game of games) {
        if (game.color !== color) continue
        if (game.result === "win") wins++
        else if (game.result === "draw") draws++
        else losses++
    }

    const total = wins + draws + losses

    return { games: total, wins, draws, losses, score: total ? scoreOf(wins, draws, total) : null }
}

function colorLabel(color: OpeningColor) {
    return color === "w" ? "White" : "Black"
}

function scoreLabel(score: number) {
    return `${Math.round(score * 100)}%`
}

export function buildOpeningRecommendations(stats: OpeningStat[], index: OpeningBookIndex, seenPositions: { w: Set<string>, b: Set<string> }): OpeningRecommendation[] {
    const keeps: OpeningRecommendation[] = []
    const ideas: OpeningRecommendation[] = []
    const retries: OpeningRecommendation[] = []
    const reviews: OpeningRecommendation[] = []
    const used = new Set<string>()
    const keyOf = (name: string, color: OpeningColor) => `${color}:${name}`

    for (const color of ["w", "b"] as const) {
        const best = stats
            .filter(entry => entry.color === color && entry.games >= MIN_CONFIDENT_GAMES && entry.score >= KEEP_SCORE)
            .sort(compareStats)[0]

        if (!best) continue

        keeps.push({
            kind: "keep",
            name: best.name,
            color,
            games: best.games,
            score: best.score,
            reason: `You score ${scoreLabel(best.score)} as ${colorLabel(color)} in ${best.games} games with this line. Keep it in your repertoire.`,
        })
        used.add(keyOf(best.name, color))

        const playedByColor = new Set(stats.filter(entry => entry.color === color).map(entry => entry.name))
        const theme = new Set(openingTheme(best.name))
        const bestPositions = index.positionsByName.get(best.name) ?? new Set<string>()

        // Prefer a line that continues from the book positions of the best
        // line, then lines that share its opening words. It must add at least
        // one book position and one position the player has not reached yet.
        const candidate = index.allNames
            .filter(name => name !== best.name && !playedByColor.has(name))
            .map(name => {
                const words = openingTheme(name)
                const positions = index.positionsByName.get(name) ?? new Set<string>()
                return {
                    name,
                    words,
                    sharedPositions: Array.from(positions).filter(position => bestPositions.has(position)).length,
                    addsPosition: Array.from(positions).some(position => !bestPositions.has(position)),
                }
            })
            .map(entry => ({
                ...entry,
                hits: entry.words.filter(word => theme.has(word)).length,
            }))
            .filter(entry => entry.sharedPositions > 0 && entry.addsPosition && entry.hits > 0)
            .filter(entry => {
                const positions = index.positionsByName.get(entry.name)
                return !positions || Array.from(positions).some(position => !seenPositions[color].has(position))
            })
            .sort((a, b) => b.sharedPositions - a.sharedPositions || b.hits - a.hits || a.name.length - b.name.length || a.name.localeCompare(b.name))[0]?.name

        if (candidate) {
            ideas.push({
                kind: "new",
                name: candidate,
                color,
                games: 0,
                score: best.score,
                reason: `You score ${scoreLabel(best.score)} in ${best.games} ${best.games === 1 ? "game" : "games"} as ${colorLabel(color)} with ${best.name}. Here is another line from the same opening that you have not tried.`,
            })
            used.add(keyOf(candidate, color))
        }
    }

    const retry = stats
        .filter(entry => entry.games < MIN_CONFIDENT_GAMES && entry.wins > 0 && entry.score >= RETRY_SCORE && !used.has(keyOf(entry.name, entry.color)))
        .sort((a, b) => b.score - a.score || b.games - a.games || b.lastPlayed - a.lastPlayed)[0]

    if (retry) {
        retries.push({
            kind: "retry",
            name: retry.name,
            color: retry.color,
            games: retry.games,
            score: retry.score,
            reason: `You score ${scoreLabel(retry.score)} in ${retry.games} ${retry.games === 1 ? "game" : "games"} as ${colorLabel(retry.color)}. Play it again to see if the result holds.`,
        })
    }

    const review = stats
        .filter(entry => entry.games >= MIN_CONFIDENT_GAMES && entry.score < REVIEW_SCORE)
        .sort((a, b) => a.score - b.score || b.games - a.games)[0]

    if (review) {
        reviews.push({
            kind: "review",
            name: review.name,
            color: review.color,
            games: review.games,
            score: review.score,
            reason: `You score ${scoreLabel(review.score)} in ${review.games} games as ${colorLabel(review.color)}. Review this line or try a different one from the same family.`,
        })
    }

    return [...keeps, ...ideas, ...retries, ...reviews]
}

function enrichStats(stats: OpeningStat[], played: PlayedOpening[], familyMode: boolean): OpeningStat[] {
    return stats.map(stat => {
        const matching = played
            .filter(game => game.color === stat.color && (familyMode ? openingFamily(game.name) === stat.name : game.name === stat.name))
            .sort((a, b) => b.endTime - a.endTime)
        const recent = matching.slice(0, 10)
        const recentWins = recent.filter(game => game.result === "win").length
        const recentDraws = recent.filter(game => game.result === "draw").length

        return {
            ...stat,
            performance: stat.opponentRating !== null ? performanceRatingFromScore(stat.opponentRating, stat.score) : null,
            confidence: scoreConfidenceInterval(stat.score, stat.games),
            recentGames: recent.length,
            recentScore: recent.length ? scoreOf(recentWins, recentDraws, recent.length) : null,
        }
    })
}

function buildFamilyStats(played: PlayedOpening[]): OpeningStat[] {
    const seen = new Map<string, MutableOpeningStat>()

    for (const game of played) {
        const name = openingFamily(game.name)
        const key = `${game.color}:${name}`
        let stat = seen.get(key)

        if (!stat) {
            stat = { name, color: game.color, games: 0, wins: 0, draws: 0, losses: 0, opponentRatingTotal: 0, lastPlayed: 0, lastGameUrl: game.url }
            seen.set(key, stat)
        }

        stat.games++
        if (game.result === "win") stat.wins++
        else if (game.result === "draw") stat.draws++
        else stat.losses++
        stat.opponentRatingTotal += game.opponentRating

        if (game.endTime >= stat.lastPlayed) {
            stat.lastPlayed = game.endTime
            stat.lastGameUrl = game.url
        }
    }

    return Array.from(seen.values())
        .map(stat => ({
            name: stat.name,
            color: stat.color,
            games: stat.games,
            wins: stat.wins,
            draws: stat.draws,
            losses: stat.losses,
            score: scoreOf(stat.wins, stat.draws, stat.games),
            opponentRating: stat.games ? Math.round(stat.opponentRatingTotal / stat.games) : null,
            lastPlayed: stat.lastPlayed,
            lastGameUrl: stat.lastGameUrl,
            performance: null,
            confidence: null,
            recentGames: 0,
            recentScore: null,
        }))
        .sort(compareStats)
}

export interface OpeningAnalyzeOptions {
    signal?: AbortSignal,
    onProgress?: (done: number, total: number) => void,
}

// Large time ranges hold many games. Stop often enough for the page to paint
// progress and to let Cancel stop the local reading.
const OPENING_YIELD_EVERY = 40

export async function analyzeOpenings(games: ReportGamePreview[], book: openings, username: string, filters?: OpeningFilters, options?: OpeningAnalyzeOptions): Promise<OpeningExplorerResult> {
    const index = getOpeningBookIndex(book)
    const player = username.trim().toLowerCase()
    const seen = new Map<string, MutableOpeningStat>()
    const played: PlayedOpening[] = []
    const seenPositions = { w: new Set<string>(), b: new Set<string>() }

    const filteredGames = games.filter(game => {
        if (filters?.ratedOnly && !game.rated) return false
        if (filters?.timeClass && filters.timeClass !== "all" && game.timeClass !== filters.timeClass) return false
        return true
    })

    const total = filteredGames.length
    let processed = 0
    for (const game of filteredGames) {
        processed++
        if (options?.signal?.aborted) throw new Error("Opening reading cancelled.")
        if (processed % OPENING_YIELD_EVERY === 0) {
            options?.onProgress?.(processed, total)
            await new Promise(resolve => setTimeout(resolve, 0))
        }

        const isWhite = game.white.name.toLowerCase() === player
        const isBlack = game.black.name.toLowerCase() === player

        if (!isWhite && !isBlack) continue

        const color: OpeningColor = isWhite ? "w" : "b"
        const found = findOpening(game.pgn, index)

        if (!found) continue

        const opponent = isWhite ? game.black : game.white
        const entry: PlayedOpening = {
            name: found.name,
            color,
            result: playerResult(game, color),
            opponent: opponent.name,
            opponentRating: opponent.rating,
            endTime: game.endTime,
            url: game.url,
        }

        played.push(entry)
        for (const position of found.positions) seenPositions[color].add(position)

        const key = `${color}:${found.name}`
        let stat = seen.get(key)

        if (!stat) {
            stat = {
                name: found.name,
                color,
                games: 0,
                wins: 0,
                draws: 0,
                losses: 0,
                opponentRatingTotal: 0,
                lastPlayed: 0,
                lastGameUrl: game.url,
            }
            seen.set(key, stat)
        }

        stat.games++
        if (entry.result === "win") stat.wins++
        else if (entry.result === "draw") stat.draws++
        else stat.losses++
        stat.opponentRatingTotal += opponent.rating

        if (entry.endTime >= stat.lastPlayed) {
            stat.lastPlayed = entry.endTime
            stat.lastGameUrl = entry.url
        }
    }

    options?.onProgress?.(total, total)

    const stats: OpeningStat[] = enrichStats(
        Array.from(seen.values())
            .map(stat => ({
                name: stat.name,
                color: stat.color,
                games: stat.games,
                wins: stat.wins,
                draws: stat.draws,
                losses: stat.losses,
                score: scoreOf(stat.wins, stat.draws, stat.games),
                opponentRating: stat.games ? Math.round(stat.opponentRatingTotal / stat.games) : null,
                lastPlayed: stat.lastPlayed,
                lastGameUrl: stat.lastGameUrl,
                performance: null,
                confidence: null,
                recentGames: 0,
                recentScore: null,
            }))
            .sort(compareStats),
        played,
        false
    )
    const families = enrichStats(buildFamilyStats(played), played, true)

    return {
        sampled: filteredGames.length,
        recognized: played.length,
        unmatched: filteredGames.length - played.length,
        games: played,
        stats,
        families,
        records: { w: summarizeRecord(played, "w"), b: summarizeRecord(played, "b") },
        recommendations: buildOpeningRecommendations(stats, index, seenPositions),
    }
}
