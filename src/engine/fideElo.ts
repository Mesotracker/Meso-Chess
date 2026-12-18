import type { ReportGame } from "./playerReport"

export const FIDE_K_NEW = 40
export const FIDE_K_STANDARD = 20
export const FIDE_K_TOP = 10
export const FIDE_NEW_GAME_LIMIT = 30
export const FIDE_TOP_RATING = 2400
export const FIDE_MAX_GAP = 400
export const FIDE_START_FALLBACK = 1500
export const FIDE_MIN_RATING = 100
export const FIDE_MAX_RATING = 4000

export const FIDE_PROJECTION_DAYS = 90
export const FIDE_PROJECTION_MIN_GAMES = 4
export const FIDE_PROJECTION_MIN_SPAN_DAYS = 7
export const FIDE_PROJECTION_RECENT_DAYS = 7
export const FIDE_PROJECTION_RECENT_WEIGHT = 0.65
export const FIDE_PROJECTION_MAX_RECENT_SLOPE = 5
export const FIDE_PROJECTION_DAMPING_DAYS = 30
export const FIDE_PROJECTION_MIN_RANGE = 50
export const FIDE_PROJECTION_MAX_RANGE = 800

const DAY_MS = 24 * 60 * 60 * 1000

export interface FideEloGame {
    url: string,
    endTime: number,
    opponent: string,
    opponentRating: number,
    result: "win" | "loss" | "draw",
    ratingBefore: number,
    ratingAfter: number,
    expected: number,
    kFactor: number,
    gameNumber: number,
}

export interface FideEloHistory {
    startRating: number,
    startTime: number | null,
    games: FideEloGame[],
    rating: number | null,
}

export interface FideEloProjection {
    fromTime: number,
    toTime: number,
    currentRating: number,
    projectedRating: number,
    low: number,
    high: number,
    change: number,
    games: number,
    spanDays: number,
}

// FIDE expected score from the rating gap, capped at 400 points.
export function fideExpectedScore(rating: number, opponentRating: number) {
    const gap = Math.min(FIDE_MAX_GAP, Math.max(-FIDE_MAX_GAP, opponentRating - rating))
    return 1 / (1 + Math.pow(10, gap / 400))
}

// FIDE K-factor: 40 for a new player's first 30 games, then 20 below 2400 and
// 10 once the rating has reached 2400.
export function fideKFactor(gamesPlayed: number, rating: number) {
    if (gamesPlayed < FIDE_NEW_GAME_LIMIT) return FIDE_K_NEW
    return rating >= FIDE_TOP_RATING ? FIDE_K_TOP : FIDE_K_STANDARD
}

// Replays the player's rated games from oldest to newest as a FIDE-style
// rating list. The first rated game's Chess.com rating is the starting point,
// and every win, draw and loss moves the rating against the opponent's rating.
// priorGamesPlayed is the number of rated games before this range, so the
// K-factor stays the same when the report range changes.
export function buildFideEloHistory(games: ReportGame[], priorGamesPlayed = 0): FideEloHistory {
    const rated = games
        .filter(game => game.rated && game.opponentRating > 0)
        .sort((a, b) => a.endTime - b.endTime || a.url.localeCompare(b.url))

    if (!rated.length) return { startRating: 0, startTime: null, games: [], rating: null }

    const seed = rated.find(game => game.playerRating > 0)
    let rating = seed ? seed.playerRating : FIDE_START_FALLBACK
    const startRating = rating
    const history: FideEloGame[] = []

    for (const game of rated) {
        const ratingBefore = rating
        const expected = fideExpectedScore(ratingBefore, game.opponentRating)
        const score = game.result === "win" ? 1 : game.result === "draw" ? 0.5 : 0
        const kFactor = fideKFactor(Math.max(0, priorGamesPlayed) + history.length, ratingBefore)
        rating = Math.max(FIDE_MIN_RATING, ratingBefore + kFactor * (score - expected))

        history.push({
            url: game.url,
            endTime: game.endTime,
            opponent: game.opponent,
            opponentRating: game.opponentRating,
            result: game.result,
            ratingBefore,
            ratingAfter: rating,
            expected,
            kFactor,
            gameNumber: history.length + 1,
        })
    }

    return {
        startRating,
        startTime: rated[0].endTime,
        games: history,
        rating,
    }
}

function clamp(value: number, min: number, max: number) {
    return Math.min(Math.max(value, min), max)
}

// Projects the FIDE-style rating 3 months past the newest rated game. The trend
// leans toward the last week's overall change and blends it with the
// full-history straight-line fit. A short history is pulled toward the current
// rating. The range covers the line-fit error, last week's overall change and
// the straight-line forecast, so it widens when recent form and the long trend
// disagree. Returns null until there is enough history.
export function projectFideElo(history: FideEloHistory): FideEloProjection | null {
    const games = history.games
    if (games.length < FIDE_PROJECTION_MIN_GAMES) return null

    const firstTime = games[0].endTime
    const lastTime = games[games.length - 1].endTime
    const spanDays = (lastTime - firstTime) / DAY_MS
    if (spanDays < FIDE_PROJECTION_MIN_SPAN_DAYS) return null

    const xs = games.map(game => (game.endTime - firstTime) / DAY_MS)
    const ys = games.map(game => game.ratingAfter)
    const count = games.length
    const meanX = xs.reduce((total, value) => total + value, 0) / count
    const meanY = ys.reduce((total, value) => total + value, 0) / count

    let sxx = 0
    let sxy = 0
    for (let i = 0; i < count; i++) {
        const dx = xs[i] - meanX
        sxx += dx * dx
        sxy += dx * (ys[i] - meanY)
    }
    if (sxx <= 0) return null

    const slope = sxy / sxx
    const intercept = meanY - slope * meanX

    let sse = 0
    for (let i = 0; i < count; i++) {
        const fitted = intercept + slope * xs[i]
        sse += Math.pow(ys[i] - fitted, 2)
    }
    const residualError = Math.sqrt(sse / Math.max(1, count - 2))

    const lastX = xs[count - 1]
    const targetX = lastX + FIDE_PROJECTION_DAYS
    const currentRating = ys[count - 1]

    // Overall rating change over the last week, starting from the rating before
    // the first game in that window.
    const weekStartTime = lastTime - FIDE_PROJECTION_RECENT_DAYS * DAY_MS
    const firstRecentIndex = games.findIndex(game => game.endTime >= weekStartTime)
    const weekStartRating = firstRecentIndex > 0
        ? games[firstRecentIndex - 1].ratingAfter
        : games[firstRecentIndex].ratingBefore
    const weeklyTrend = currentRating - weekStartRating
    const recentSlope = clamp(
        weeklyTrend / FIDE_PROJECTION_RECENT_DAYS,
        -FIDE_PROJECTION_MAX_RECENT_SLOPE,
        FIDE_PROJECTION_MAX_RECENT_SLOPE
    )
    const trendSlope = FIDE_PROJECTION_RECENT_WEIGHT * recentSlope + (1 - FIDE_PROJECTION_RECENT_WEIGHT) * slope

    const rawProjection = currentRating + trendSlope * FIDE_PROJECTION_DAYS
    const damping = spanDays / (spanDays + FIDE_PROJECTION_DAMPING_DAYS)
    const dampedChange = (rawProjection - currentRating) * damping
    const projectedRating = clamp(currentRating + dampedChange, FIDE_MIN_RATING, FIDE_MAX_RATING)

    const lineFitForecast = intercept + slope * targetX
    const forecastError = residualError * Math.sqrt(1 + 1 / count + Math.pow(targetX - meanX, 2) / sxx)
    const dampingGap = Math.abs(rawProjection - projectedRating)
    const lineFitGap = Math.abs(lineFitForecast - projectedRating)
    const halfWidth = clamp(
        Math.max(
            FIDE_PROJECTION_MIN_RANGE,
            1.96 * forecastError + dampingGap * 0.5,
            Math.abs(weeklyTrend),
            lineFitGap
        ),
        FIDE_PROJECTION_MIN_RANGE,
        FIDE_PROJECTION_MAX_RANGE
    )

    return {
        fromTime: lastTime,
        toTime: lastTime + FIDE_PROJECTION_DAYS * DAY_MS,
        currentRating,
        projectedRating,
        low: clamp(projectedRating - halfWidth, FIDE_MIN_RATING, FIDE_MAX_RATING),
        high: clamp(projectedRating + halfWidth, FIDE_MIN_RATING, FIDE_MAX_RATING),
        change: projectedRating - currentRating,
        games: count,
        spanDays,
    }
}
