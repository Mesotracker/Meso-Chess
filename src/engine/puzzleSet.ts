import { Chess } from "chess.js"
import type { Color } from "chess.js"
import { cacheGet, cacheSet } from "./cache"
import { getRatingLabel } from "./ratings"
import { isSacrifice, parsePGN } from "./stockfish"
import { PIECE_VALUES } from "./tactics"
import type { move as EngineMove, openings } from "./stockfish"
import type { moveRating } from "./ratings"
import type { ReportGamePreview } from "./playerReport"

export type PuzzleKind = "brilliant" | "great" | "checkmate" | "missedBrilliant" | "missedGreat" | "missedCheckmate"

export interface Puzzle {
    id: string,
    kind: PuzzleKind,
    label: string,
    fen: string,
    side: Color,
    moveNumber: number,
    solutionSan: string,
    playedSan: string,
    comment: string,
    rating: moveRating,
    gameUrl: string,
    gameDate: number,
    opponent: string,
    playerColor: Color,
    gameResult: "win" | "loss" | "draw",
    timeClass: string,
}

const PUZZLE_CACHE_VERSION = 6

function puzzleCacheKey(url: string, depth: number) {
    return `puzzles:v${PUZZLE_CACHE_VERSION}:${depth}:${url}`
}

export async function getCachedPuzzles(url: string, depth: number): Promise<Puzzle[] | null> {
    const cached = await cacheGet<Puzzle[]>(puzzleCacheKey(url, depth))
    return Array.isArray(cached) ? cached : null
}

export async function saveCachedPuzzles(url: string, depth: number, puzzles: Puzzle[]) {
    return cacheSet(puzzleCacheKey(url, depth), puzzles)
}

const KIND_LABEL: Record<PuzzleKind, string> = {
    brilliant: "Brilliant found",
    great: "Great move found",
    checkmate: "Checkmate found",
    missedBrilliant: "Missed brilliant",
    missedGreat: "Missed great",
    missedCheckmate: "Missed checkmate",
}

const BRILLIANT_RATINGS: moveRating[] = ["genius", "tacticalBrilliant", "terminalBrilliant"]
const ERROR_RATINGS: moveRating[] = ["mistake", "blunder", "critical"]
const WASTED_RATINGS: moveRating[] = ["mistake", "blunder", "critical", "basic", "tricky"]

const MISSED_BRILLIANT_LOSS = 1.5
const MISSED_GREAT_LOSS = 2

export function getPuzzleLabel(kind: PuzzleKind) {
    return KIND_LABEL[kind]
}

export function isMissedPuzzle(kind: PuzzleKind) {
    return kind === "missedBrilliant" || kind === "missedGreat" || kind === "missedCheckmate"
}

export function isCheckmatePuzzle(kind: PuzzleKind) {
    return kind === "checkmate" || kind === "missedCheckmate"
}

export function isCheckmateMove(fen: string, san: string) {
    try {
        const chess = new Chess(fen)
        chess.move(san)
        return chess.isCheckmate()
    } catch {
        return false
    }
}

function moverEval(entry: EngineMove, mover: Color) {
    if (entry.mateInWhite !== undefined && entry.mateInWhite !== null) {
        const mateIn = mover === "w" ? entry.mateInWhite : -entry.mateInWhite
        return mateIn > 0 ? 10 : -10
    }

    if (entry.whiteEval === undefined || entry.whiteEval === null) return null

    return mover === "w" ? entry.whiteEval : -entry.whiteEval
}

function materialBalance(fen: string, color: Color) {
    try {
        const chess = new Chess(fen)
        let balance = 0

        for (const row of chess.board()) {
            for (const piece of row) {
                if (!piece || piece.type === "k") continue
                balance += piece.color === color ? PIECE_VALUES[piece.type] : -PIECE_VALUES[piece.type]
            }
        }

        return balance
    } catch {
        return 0
    }
}

// Compare the engine's best move with the move that was played by squares.
// SAN strings can differ in small ways, but squares never lie.
function sameMove(before: EngineMove, played: EngineMove) {
    const best = before.bestMove
    const move = played.movement

    if (best?.length === 2 && move?.length === 2) {
        return best[0].col === move[0].col
            && best[0].row === move[0].row
            && best[1].col === move[1].col
            && best[1].row === move[1].row
    }

    return Boolean(before.bestMoveSan && before.bestMoveSan === played.san)
}

function topMoveIsSacrifice(entry: EngineMove) {
    if (!entry.bestMoveSan) return false

    try {
        const chess = new Chess(entry.fen)
        const candidate = chess.moves({ verbose: true }).find(move => move.san === entry.bestMoveSan)
        return candidate ? isSacrifice(candidate) : false
    } catch {
        return false
    }
}

function moverHasMateInOne(entry: EngineMove, mover: Color) {
    if (entry.mateInWhite === undefined || entry.mateInWhite === null) return false
    if (Math.abs(entry.mateInWhite) !== 1) return false

    const mateIn = mover === "w" ? entry.mateInWhite : -entry.mateInWhite
    return mateIn > 0
}

function playerResult(game: ReportGamePreview, side: Color): "win" | "loss" | "draw" {
    const own = side === "w" ? game.white : game.black
    const other = side === "w" ? game.black : game.white

    if (own.result === "win") return "win"
    if (other.result === "win") return "loss"
    return "draw"
}

export async function analyzeGamePuzzles(
    worker: Worker,
    game: ReportGamePreview,
    username: string,
    depth: number,
    openings: openings,
    signal: AbortSignal,
    onProgress?: (percent: number) => void,
): Promise<Puzzle[]> {
    const player = username.trim().toLowerCase()
    const playerColor: Color = game.white.name.toLowerCase() === player ? "w" : "b"
    const opponent = playerColor === "w" ? game.black.name : game.white.name
    const result = playerResult(game, playerColor)

    const { moves } = await parsePGN(worker, game.pgn, depth, openings, percent => onProgress?.(percent), signal)
    const puzzles: Puzzle[] = []

    // moves[0] is the starting position. Every later entry is the position
    // after that ply, so moves[index - 1] is the puzzle position.
    for (let index = 1; index < moves.length; index++) {
        const before = moves[index - 1]
        const played = moves[index]
        const mover = before.color
        const playedSan = played.san

        // A puzzle set belongs to the requested player, so skip the opponent's
        // moves even when they were great or brilliant.
        if (mover !== playerColor) continue
        if (!before.fen || !playedSan) continue

        const moveNumber = Math.ceil(index / 2)
        const bestSan = before.bestMoveSan
        const foundMate = isCheckmateMove(before.fen, playedSan)
        const missedMate = Boolean(
            bestSan
            && bestSan !== playedSan
            && moverHasMateInOne(before, mover)
            && isCheckmateMove(before.fen, bestSan)
        )

        let kind: PuzzleKind | null = null
        let solutionSan = playedSan
        let comment = ""
        let rating: moveRating = "best"

        if (foundMate) {
            kind = "checkmate"
            rating = "terminalBrilliant"
            comment = `You delivered checkmate with ${playedSan}.`
        } else if (missedMate && bestSan) {
            kind = "missedCheckmate"
            solutionSan = bestSan
            rating = "terminalBrilliant"
            comment = `Checkmate was available with ${bestSan}. ${playedSan} missed it.`
        } else if (played.moveRating && BRILLIANT_RATINGS.includes(played.moveRating)) {
            kind = "brilliant"
            rating = played.moveRating
            comment = played.comment || `You found the brilliant move ${playedSan}.`
        } else if (played.moveRating === "great") {
            kind = "great"
            rating = "great"
            comment = played.comment || `You found the great move ${playedSan}.`
        } else if (bestSan && !sameMove(before, played)) {
            const beforePawns = moverEval(before, mover)
            const afterPawns = moverEval(played, mover)
            const loss = beforePawns !== null && afterPawns !== null ? beforePawns - afterPawns : 0
            const alreadyLost = beforePawns !== null && beforePawns <= -2
            const playedRating = played.moveRating
            const playedWasWasted = playedRating !== undefined && WASTED_RATINGS.includes(playedRating)
            const sacrificeWasSound = beforePawns !== null && beforePawns >= -0.5
            const notAlreadyWinning = materialBalance(before.fen, mover) < 5

            if (
                playedWasWasted
                && sacrificeWasSound
                && notAlreadyWinning
                && !alreadyLost
                && loss >= MISSED_BRILLIANT_LOSS
                && topMoveIsSacrifice(before)
            ) {
                kind = "missedBrilliant"
                solutionSan = bestSan
                rating = "genius"
                comment = `The engine wanted the sacrifice ${bestSan}. ${playedSan} was rated ${playedRating ? getRatingLabel(playedRating).toLowerCase() : "average"} and gave up ${loss.toFixed(1)} pawns.`
            } else if (
                before.moveRating
                && ERROR_RATINGS.includes(before.moveRating)
                && playedWasWasted
                && !alreadyLost
                && loss >= MISSED_GREAT_LOSS
                && !topMoveIsSacrifice(before)
            ) {
                kind = "missedGreat"
                solutionSan = bestSan
                rating = "great"
                comment = `A ${getRatingLabel(before.moveRating).toLowerCase()} went unpunished. ${bestSan} was the move; ${playedSan} was rated ${playedRating ? getRatingLabel(playedRating).toLowerCase() : "average"} and lost ${loss.toFixed(1)} pawns.`
            }
        }

        if (!kind) continue

        puzzles.push({
            id: `${game.url}-${index}-${kind}`,
            kind,
            label: KIND_LABEL[kind],
            fen: before.fen,
            side: mover,
            moveNumber,
            solutionSan,
            playedSan,
            comment,
            rating,
            gameUrl: game.url,
            gameDate: game.endTime,
            opponent,
            playerColor,
            gameResult: result,
            timeClass: game.timeClass,
        })
    }

    return puzzles
}
