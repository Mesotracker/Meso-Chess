import type { ReportGame } from "./playerReport"

// Fast cheating check for a player report. It uses only the games that the
// report has already analyzed, so it needs no extra engine searches. The score
// is a warning signal, not proof: it looks for accuracy and error rates that
// are far above what the player's rating suggests.

export type FairPlayBandId = "clear" | "possible" | "high"

export interface FairPlayBand {
    id: FairPlayBandId,
    label: string,
    shortLabel: string,
    min: number,
    // Exclusive upper bound. The last band uses 101 so a score of 100 fits.
    max: number,
    color: string,
}

export const FAIR_PLAY_BANDS: FairPlayBand[] = [
    { id: "clear", label: "Clear", shortLabel: "Clear", min: 0, max: 25, color: "#5cc98b" },
    { id: "possible", label: "Possibly cheating", shortLabel: "Possibly cheating", min: 25, max: 60, color: "#f2c94c" },
    { id: "high", label: "High certainty", shortLabel: "High certainty", min: 60, max: 101, color: "#ef5a5a" },
]

// A single game needs this many points before it is listed as suspicious.
export const FAIR_PLAY_SUSPICIOUS_SCORE = 35

export interface FairPlayGameFinding {
    game: ReportGame,
    score: number,
    band: FairPlayBand,
    reasons: string[],
}

export interface FairPlaySignal {
    id: string,
    label: string,
    detail: string,
}

export interface FairPlayResult {
    score: number,
    band: FairPlayBand,
    summary: string,
    signals: FairPlaySignal[],
    suspiciousGames: FairPlayGameFinding[],
    scannedGames: number,
    ratedGames: number,
    averageAccuracy: number | null,
}

export function getFairPlayBand(score: number): FairPlayBand {
    const safe = Number.isFinite(score) ? Math.max(0, score) : 0
    return FAIR_PLAY_BANDS.find(band => safe < band.max) ?? FAIR_PLAY_BANDS[FAIR_PLAY_BANDS.length - 1]
}

function clamp(value: number, min: number, max: number) {
    return Math.min(Math.max(value, min), max)
}

function average(values: number[]) {
    return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0
}

function median(values: number[]) {
    if (!values.length) return 0

    const sorted = values.slice().sort((a, b) => a - b)
    const middle = Math.floor(sorted.length / 2)

    return sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
}

function standardDeviation(values: number[]) {
    if (values.length < 2) return 0

    const mean = average(values)
    return Math.sqrt(average(values.map(value => (value - mean) ** 2)))
}

function isRatable(game: ReportGame) {
    return game.accuracy !== null && game.ratedMoves >= 4
}

// Accuracy rises slowly with rating. This curve puts the expected accuracy
// near 66% at 800, 68% at 1000, 72% at 1200, 79% at 1600 and 89% at 2400.
// Low ratings keep a 66% floor, because accuracy in beginner games is higher
// than a plain log curve suggests. A player far above this line is worth a
// closer look.
export function expectedAccuracyFor(rating: number | null | undefined) {
    const safe = clamp(rating && rating > 0 ? rating : 1500, 600, 3200)
    return clamp(62 + 17 * Math.log2(safe / 800), 66, 90)
}

// Low-rated games swing more between good and bad accuracy. A 300-rated
// player can play one game at 1200 level and the next like a beginner, so a
// low rating needs a bigger accuracy excess before it counts as evidence.
function lowRatingMargin(rating: number | null | undefined) {
    if (rating === null || rating === undefined || rating <= 0) return 0
    return clamp((1300 - rating) / 40, 0, 16)
}

// The game rating comes from accuracy, and it is pulled toward a prior built
// mostly from the opponent rating and partly from the player's own rating.
// Below about 1300 that pull makes a low-rated player's game rating look
// further from their rating than it is, so trust the rating gap less there.
function gapTrust(rating: number | null | undefined) {
    if (rating === null || rating === undefined || rating <= 0) return 1
    return clamp((rating - 700) / 600, 0, 1)
}

interface ScoredGame {
    finding: FairPlayGameFinding,
    excess: number,
    rawExcess: number,
    expected: number,
    margin: number,
    rating: number | null,
    errors: number,
    cleanHigh: boolean,
    fast: boolean,
    eloGap: number | null,
    behind: { accuracy: number | null, moves: number },
}

interface Reason {
    text: string,
    weight: number,
}

function evaluateGame(game: ReportGame): ScoredGame | null {
    if (!isRatable(game)) return null

    const accuracy = game.accuracy as number
    const rating = game.playerRating > 0 ? game.playerRating : null
    const expected = expectedAccuracyFor(rating)
    const margin = lowRatingMargin(rating)
    const rawExcess = accuracy - expected
    const excess = Math.max(0, rawExcess - margin)
    const errors = game.mistakes + game.blunders
    const ratedMoves = game.ratedMoves
    const acpl = game.acpl
    const timeClass = game.timeClass.toLowerCase()
    const fast = timeClass === "bullet" || timeClass === "blitz"
    const behind = game.state?.behind ?? { accuracy: null, moves: 0 }
    const eloGap = rating !== null && game.elo !== null ? game.elo - rating : null
    const ratingText = rating !== null ? ` for rating ${rating}` : ""
    const reasons: Reason[] = []

    if (excess >= 18) {
        reasons.push({ text: `Accuracy ${accuracy.toFixed(0)}% is about ${Math.round(rawExcess)} points above the expected ${Math.round(expected)}%${ratingText}`, weight: 24 })
    } else if (excess >= 12) {
        reasons.push({ text: `Accuracy ${accuracy.toFixed(0)}% is about ${Math.round(rawExcess)} points above the expected ${Math.round(expected)}%${ratingText}`, weight: 16 })
    } else if (excess >= 6) {
        reasons.push({ text: `Accuracy ${accuracy.toFixed(0)}% is above the expected ${Math.round(expected)}%${ratingText}`, weight: 8 })
    }

    if (accuracy >= 95 && excess >= 3) {
        reasons.push({ text: `Near-perfect accuracy (${accuracy.toFixed(0)}%)`, weight: 8 })
    }

    if (ratedMoves >= 15 && errors === 0 && excess >= 4) {
        reasons.push({
            text: excess >= 10
                ? `No mistakes or blunders in ${ratedMoves} rated moves, far above the rating level`
                : `No mistakes or blunders in ${ratedMoves} rated moves`,
            weight: excess >= 10 ? 16 : 10,
        })
    }

    if (acpl !== null && ratedMoves >= 15 && excess >= 4) {
        if (acpl <= 8) reasons.push({ text: `Very low average centipawn loss (${acpl.toFixed(0)})`, weight: 10 })
        else if (acpl <= 14) reasons.push({ text: `Low average centipawn loss (${acpl.toFixed(0)})`, weight: 5 })
    }

    const behindThreshold = Math.min(96, Math.max(85, expected + 6 + margin))
    if (behind.moves >= 5 && behind.accuracy !== null && behind.accuracy >= behindThreshold) {
        reasons.push({ text: `Strong defense: ${behind.accuracy.toFixed(0)}% accuracy when behind`, weight: 10 })
    }

    if (fast && ratedMoves >= 12) {
        const fastThreshold = Math.min(96, Math.max(88, expected + 8 + margin))
        if (accuracy >= fastThreshold) {
            reasons.push({ text: `High accuracy in a fast ${timeClass} game (${accuracy.toFixed(0)}%)`, weight: 10 })
        }
    }

    if (eloGap !== null && accuracy >= 88) {
        const gapWeight = Math.round((eloGap >= 500 ? 14 : eloGap >= 300 ? 8 : 0) * gapTrust(rating))
        if (gapWeight >= 3) {
            reasons.push({ text: `Game rating about ${Math.round(eloGap)} points above the ${rating} rating`, weight: gapWeight })
        }
    }

    const counts = game.moveCounts
    let nonBook = 0
    for (const [key, count] of Object.entries(counts)) {
        if (!count || key === "book" || key === "forced") continue
        nonBook += count
    }

    const topMoves = (counts.best ?? 0) + (counts.great ?? 0) + (counts.genius ?? 0) + (counts.tacticalBrilliant ?? 0) + (counts.terminalBrilliant ?? 0)
    if (nonBook >= 12 && excess >= 4) {
        const share = topMoves / nonBook
        if (share >= 0.75) reasons.push({ text: `Best or great moves ${Math.round(share * 100)}% of the time`, weight: 8 })
        else if (share >= 0.62) reasons.push({ text: `Best or great moves ${Math.round(share * 100)}% of the time`, weight: 5 })
    }

    if (ratedMoves >= 28 && errors === 0 && excess >= 4) {
        reasons.push({ text: `Long flawless game (${ratedMoves} rated moves)`, weight: 8 })
    }

    reasons.sort((a, b) => b.weight - a.weight)
    const score = Math.min(100, reasons.reduce((sum, reason) => sum + reason.weight, 0))
    const band = getFairPlayBand(score)

    return {
        finding: {
            game,
            score,
            band,
            reasons: reasons.map(reason => reason.text),
        },
        excess,
        rawExcess,
        expected,
        margin,
        rating,
        errors,
        cleanHigh: ratedMoves >= 15 && errors === 0 && excess >= 5,
        fast,
        eloGap,
        behind: { accuracy: behind.accuracy, moves: behind.moves },
    }
}

function plural(count: number, word: string) {
    return `${count} ${word}${count === 1 ? "" : "s"}`
}

export function evaluateFairPlay(games: ReportGame[]): FairPlayResult {
    const scored = games
        .map(evaluateGame)
        .filter((entry): entry is ScoredGame => entry !== null)
    const ratedGames = scored.length
    const scannedGames = games.length

    if (!ratedGames) {
        return {
            score: 0,
            band: FAIR_PLAY_BANDS[0],
            summary: "The scanned games do not have enough rated moves for a check. Scan more games or a wider range.",
            signals: [],
            suspiciousGames: [],
            scannedGames,
            ratedGames: 0,
            averageAccuracy: null,
        }
    }

    const totalRatedMoves = scored.reduce((sum, entry) => sum + entry.finding.game.ratedMoves, 0)
    const averageAccuracy = totalRatedMoves
        ? scored.reduce((sum, entry) => sum + (entry.finding.game.accuracy as number) * entry.finding.game.ratedMoves, 0) / totalRatedMoves
        : null
    const averageExcess = average(scored.map(entry => entry.excess))
    const signals: FairPlaySignal[] = []
    let raw = 0

    const highGames = scored.filter(entry => entry.excess >= 9)
    const highShare = highGames.length / ratedGames
    if (highGames.length >= 2 && highShare >= 0.25) {
        raw += highShare >= 0.5 ? 22 : 12
        signals.push({
            id: "accuracy",
            label: "Accuracy far above rating",
            detail: `${highGames.length} of ${ratedGames} games scored about ${Math.round(average(highGames.map(entry => entry.rawExcess)))} points above the expected accuracy for the player's rating.`,
        })
    }

    const cleanGames = scored.filter(entry => entry.cleanHigh)
    const cleanShare = cleanGames.length / ratedGames
    if (cleanGames.length >= 2 && cleanShare >= 0.3) {
        raw += cleanShare >= 0.6 ? 16 : 8
        signals.push({
            id: "clean",
            label: "Error-free games",
            detail: `${cleanGames.length} of ${ratedGames} games had no mistakes or blunders and high accuracy.`,
        })
    }

    const gaps = scored
        .map(entry => entry.eloGap)
        .filter((gap): gap is number => gap !== null)
    if (gaps.length >= 2) {
        const gapMedian = median(gaps)
        const gapRatings = scored
            .map(entry => entry.rating)
            .filter((rating): rating is number => rating !== null)
        const gapWeight = Math.round((gapMedian >= 350 ? 20 : gapMedian >= 200 ? 10 : 0) * gapTrust(median(gapRatings)))
        if (averageExcess >= 4 && gapWeight >= 5) {
            raw += gapWeight
            signals.push({
                id: "rating-gap",
                label: "Performance above rating",
                detail: `The median game rating is about ${Math.round(gapMedian)} points above the player's Chess.com rating.`,
            })
        }
    }

    const fastGames = scored.filter(entry => entry.fast && entry.finding.game.ratedMoves >= 12)
    if (fastGames.length >= 3) {
        const fastExcess = average(fastGames.map(entry => entry.excess))
        if (fastExcess >= 6) {
            raw += fastExcess >= 12 ? 18 : 10
            signals.push({
                id: "fast-games",
                label: "High accuracy in fast games",
                detail: `${fastGames.length} bullet and blitz games averaged ${average(fastGames.map(entry => entry.finding.game.accuracy as number)).toFixed(1)}% accuracy, about ${Math.round(average(fastGames.map(entry => entry.rawExcess)))} points above the rating level.`,
            })
        }
    }

    const defenseGames = scored.filter(entry => entry.behind.moves >= 5 && entry.behind.accuracy !== null)
    if (defenseGames.length >= 3) {
        const defenseExcess = average(defenseGames.map(entry => (entry.behind.accuracy as number) - entry.expected - entry.margin))
        if (defenseExcess >= 6) {
            raw += defenseExcess >= 10 ? 14 : 8
            signals.push({
                id: "defense",
                label: "Strong defense when behind",
                detail: `${defenseGames.length} games averaged ${average(defenseGames.map(entry => entry.behind.accuracy as number)).toFixed(0)}% accuracy in worse positions, about ${Math.round(average(defenseGames.map(entry => (entry.behind.accuracy as number) - entry.expected)))} points above the rating level.`,
            })
        }
    }

    const longGames = scored.filter(entry => entry.finding.game.ratedMoves >= 28 && entry.errors === 0 && entry.excess >= 4)
    if (longGames.length >= 1) {
        raw += longGames.length >= 3 ? 12 : 6
        signals.push({
            id: "long-games",
            label: "Flawless long games",
            detail: `${plural(longGames.length, "long game")} had no mistakes or blunders and high accuracy.`,
        })
    }

    const spread = standardDeviation(scored.map(entry => entry.finding.game.accuracy as number))
    if (ratedGames >= 5 && spread <= 3.5 && averageExcess >= 6) {
        raw += 8
        signals.push({
            id: "consistency",
            label: "Very steady accuracy",
            detail: `Accuracy stays within a narrow range (spread ${spread.toFixed(1)} points) and above the rating level.`,
        })
    }

    const suspiciousGames = scored
        .map(entry => entry.finding)
        .filter(finding => finding.score >= FAIR_PLAY_SUSPICIOUS_SCORE)
        .sort((a, b) => b.score - a.score || b.game.endTime - a.game.endTime)

    raw += Math.round((suspiciousGames.length / ratedGames) * 20)
    // A few games can be a lucky streak. Keep a small sample from reaching a
    // high band on its own.
    if (ratedGames < 4) raw *= ratedGames / 4

    const score = clamp(Math.round(raw), 0, 100)
    const band = getFairPlayBand(score)

    let summary = ""
    if (band.id === "clear") {
        summary = signals.length
            ? `No strong cheating signs in ${plural(ratedGames, "rated game")}. A few small hints are listed below.`
            : `No unusual accuracy or error patterns in ${plural(ratedGames, "rated game")}.`
    } else if (band.id === "possible") {
        summary = `Some patterns in ${plural(ratedGames, "rated game")} look unusual for this rating. Treat this as a warning, not proof.`
    } else {
        summary = `Many of the ${plural(ratedGames, "rated game")} show accuracy and error rates far above this rating. This is a strong sign of engine use.`
    }
    if (ratedGames < 4) summary = `Small sample (${plural(ratedGames, "rated game")}). ${summary}`

    return {
        score,
        band,
        summary,
        signals,
        suspiciousGames,
        scannedGames,
        ratedGames,
        averageAccuracy,
    }
}
