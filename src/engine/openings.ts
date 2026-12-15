import { Chess } from "chess.js"
import type { openings } from "./stockfish"
import type { ReportGamePreview } from "./playerReport"

export const OPENING_SAMPLE_SIZES = [50, 100, 200]
export const MIN_CONFIDENT_GAMES = 3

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

function openingTheme(name: string) {
    const words = name.toLowerCase().split(/[^a-z\u00c0-\u024f']+/)

    return Array.from(new Set(words.filter(word => word.length >= 3 && !GENERIC_OPENING_WORDS.has(word))))
}

// Replay the game and keep the deepest book position. That gives the most
// specific name for the line that was actually played. The positions are kept
// so a suggestion can skip a line that the player already reached.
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

        // A suggestion must share a real opening word with the best line and
        // add one word of its own, so a rewritten name for the same line is
        // not offered as something new. The family alone is too broad:
        // "Queen's Pawn" also holds the London, so it cannot pick the line.
        const candidate = index.allNames
            .map(name => {
                const words = openingTheme(name)
                return {
                    name,
                    hits: words.filter(word => theme.has(word)).length,
                    addsWord: words.some(word => !theme.has(word)),
                }
            })
            .filter(entry => entry.hits > 0 && entry.addsWord && !playedByColor.has(entry.name))
            .filter(entry => {
                const positions = index.positionsByName.get(entry.name)
                return !positions || !Array.from(positions).some(position => seenPositions[color].has(position))
            })
            .sort((a, b) => b.hits - a.hits || a.name.length - b.name.length || a.name.localeCompare(b.name))[0]?.name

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

export function analyzeOpenings(games: ReportGamePreview[], book: openings, username: string): OpeningExplorerResult {
    const index = createOpeningBookIndex(book)
    const player = username.trim().toLowerCase()
    const seen = new Map<string, MutableOpeningStat>()
    const played: PlayedOpening[] = []
    const seenPositions = { w: new Set<string>(), b: new Set<string>() }

    for (const game of games) {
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

    const stats: OpeningStat[] = Array.from(seen.values())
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
        }))
        .sort(compareStats)

    return {
        sampled: games.length,
        recognized: played.length,
        unmatched: games.length - played.length,
        games: played,
        stats,
        records: { w: summarizeRecord(played, "w"), b: summarizeRecord(played, "b") },
        recommendations: buildOpeningRecommendations(stats, index, seenPositions),
    }
}
