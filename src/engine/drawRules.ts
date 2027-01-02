import type { Chess, Color } from "chess.js"
import { hasMateInOne } from "./fastBoard"

interface PieceCounts {
    p: number,
    r: number,
    q: number,
    b: number,
    n: number,
}

function countPieces(chess: Chess, color: Color): PieceCounts {
    const counts: PieceCounts = { p: 0, r: 0, q: 0, b: 0, n: 0 }

    for (const row of chess.board()) {
        for (const piece of row) {
            if (!piece || piece.color !== color || piece.type === "k") continue
            counts[piece.type]++
        }
    }

    return counts
}

function nonKingPieces(counts: PieceCounts) {
    return counts.p + counts.r + counts.q + counts.b + counts.n
}

// Chess.com's insufficient material rule. A side cannot force checkmate with
// only a king, or with a king and one bishop or knight, even when the opponent
// still has pieces. Two knights only count as insufficient against a lone
// king. The chess.js check adds the FIDE dead positions, such as bishops that
// all sit on one color.
export function hasInsufficientMatingMaterial(chess: Chess, color: Color): boolean {
    const own = countPieces(chess, color)
    if (own.p + own.r + own.q > 0) return false
    if (chess.isInsufficientMaterial()) return true

    const minors = own.b + own.n
    if (minors <= 1) return true
    if (own.b === 0 && own.n === 2) {
        const opponent = countPieces(chess, color === "w" ? "b" : "w")
        return nonKingPieces(opponent) === 0
    }

    return false
}

export function isInsufficientMaterial(chess: Chess): boolean {
    return hasInsufficientMatingMaterial(chess, "w") && hasInsufficientMatingMaterial(chess, "b")
}

// A live game is drawn when both sides have insufficient mating material,
// unless the side to move can checkmate at once (Chess.com rule).
export function isInsufficientMaterialDraw(chess: Chess): boolean {
    if (!isInsufficientMaterial(chess)) return false
    if (chess.isCheckmate() || chess.isStalemate()) return false
    return !hasMateInOne(chess)
}
