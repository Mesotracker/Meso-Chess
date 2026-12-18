// Small shared helpers for rating and result statistics.

// FIDE score-to-rating-point table (dp). The score is in [0, 1].
const DP_TABLE: { score: number, dp: number }[] = [
    { score: 1.00, dp: 800 },
    { score: 0.99, dp: 677 },
    { score: 0.98, dp: 589 },
    { score: 0.97, dp: 538 },
    { score: 0.96, dp: 501 },
    { score: 0.95, dp: 470 },
    { score: 0.94, dp: 444 },
    { score: 0.93, dp: 422 },
    { score: 0.92, dp: 401 },
    { score: 0.91, dp: 383 },
    { score: 0.90, dp: 366 },
    { score: 0.89, dp: 351 },
    { score: 0.88, dp: 336 },
    { score: 0.87, dp: 322 },
    { score: 0.86, dp: 309 },
    { score: 0.85, dp: 296 },
    { score: 0.84, dp: 284 },
    { score: 0.83, dp: 273 },
    { score: 0.82, dp: 262 },
    { score: 0.81, dp: 251 },
    { score: 0.80, dp: 240 },
    { score: 0.79, dp: 230 },
    { score: 0.78, dp: 220 },
    { score: 0.77, dp: 211 },
    { score: 0.76, dp: 202 },
    { score: 0.75, dp: 193 },
    { score: 0.74, dp: 184 },
    { score: 0.73, dp: 175 },
    { score: 0.72, dp: 166 },
    { score: 0.71, dp: 158 },
    { score: 0.70, dp: 149 },
    { score: 0.69, dp: 141 },
    { score: 0.68, dp: 133 },
    { score: 0.67, dp: 125 },
    { score: 0.66, dp: 117 },
    { score: 0.65, dp: 110 },
    { score: 0.64, dp: 102 },
    { score: 0.63, dp: 95 },
    { score: 0.62, dp: 87 },
    { score: 0.61, dp: 80 },
    { score: 0.60, dp: 72 },
    { score: 0.59, dp: 65 },
    { score: 0.58, dp: 57 },
    { score: 0.57, dp: 50 },
    { score: 0.56, dp: 43 },
    { score: 0.55, dp: 36 },
    { score: 0.54, dp: 29 },
    { score: 0.53, dp: 21 },
    { score: 0.52, dp: 14 },
    { score: 0.51, dp: 7 },
    { score: 0.50, dp: 0 },
]

export function fideDp(score: number): number {
    const clamped = Math.min(1, Math.max(0, score))
    if (clamped <= 0) return -800
    if (clamped === 0.5) return 0

    const direct = DP_TABLE.find(entry => entry.score === clamped)
    if (direct) return direct.dp

    if (clamped > 0.5) {
        const low = DP_TABLE.find(entry => entry.score <= clamped && entry.score >= 0.5) ?? DP_TABLE[DP_TABLE.length - 1]
        const highIndex = DP_TABLE.indexOf(low) - 1
        const high = DP_TABLE[highIndex] ?? DP_TABLE[0]
        if (high.score === low.score) return high.dp
        const ratio = (clamped - low.score) / (high.score - low.score)
        return low.dp + (high.dp - low.dp) * ratio
    }

    return -fideDp(1 - clamped)
}

export function performanceRatingFromScore(averageOpponentRating: number, score: number) {
    return Math.round(averageOpponentRating + fideDp(score))
}

// Expected score from two ratings, using the FIDE 400-point gap limit.
export function expectedScoreFor(rating: number, opponentRating: number) {
    const gap = Math.min(400, Math.max(-400, opponentRating - rating))
    return 1 / (1 + Math.pow(10, gap / 400))
}

// Wilson score interval for a score in [0, 1] over a number of games.
export function scoreConfidenceInterval(score: number, games: number) {
    if (games <= 0) return null

    const z = 1.96
    const n = games
    const p = Math.min(1, Math.max(0, score))
    const denominator = 1 + (z * z) / n
    const center = (p + (z * z) / (2 * n)) / denominator
    const margin = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / denominator

    return {
        low: Math.max(0, center - margin),
        high: Math.min(1, center + margin),
    }
}

export function standardDeviation(values: number[]) {
    if (values.length < 2) return null

    const mean = values.reduce((total, value) => total + value, 0) / values.length
    const variance = values.reduce((total, value) => total + Math.pow(value - mean, 2), 0) / (values.length - 1)

    return Math.sqrt(variance)
}
