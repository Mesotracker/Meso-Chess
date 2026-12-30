import type { moveRating } from "./ratings"

// Chess.com rates a move by the expected points it loses: 1 is a sure win,
// 0.5 is an equal game and 0 is a sure loss. Chess.com does not publish its
// curve, so this uses the public win-chance curve that Lichess fitted to real
// games. Move labels, accuracy and win-chance text all share this one curve.
const WIN_CHANCE_SLOPE = 0.368208

export function winChance(pawns: number) {
    return 1 / (1 + Math.exp(-WIN_CHANCE_SLOPE * pawns))
}

// The limits from the Chess.com help page "How are moves classified?". Each
// value is the largest loss that still earns the label.
export const EXCELLENT_MAX_LOSS = 0.02
export const GOOD_MAX_LOSS = 0.05
export const INACCURACY_MAX_LOSS = 0.1
export const MISTAKE_MAX_LOSS = 0.2

export type lossRating = Extract<moveRating, "excellent" | "good" | "inaccuracy" | "mistake" | "blunder">

export function ratingForLoss(loss: number): lossRating {
    if (loss <= EXCELLENT_MAX_LOSS) return "excellent"
    if (loss <= GOOD_MAX_LOSS) return "good"
    if (loss <= INACCURACY_MAX_LOSS) return "inaccuracy"
    if (loss <= MISTAKE_MAX_LOSS) return "mistake"
    return "blunder"
}
