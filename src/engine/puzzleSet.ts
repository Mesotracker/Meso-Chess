import { Chess } from "chess.js"
import type { Color } from "chess.js"
import { cacheGet, cacheSet } from "./cache"
import { getRatingLabel } from "./ratings"
import { isSacrifice, parsePGNWithPool, puzzleBookNodeBudgetForDepth, puzzleNodeBudgetForDepth, puzzleVerifyNodeBudgetForDepth } from "./stockfish"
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
    // Puzzle difficulty estimate. It uses only the puzzle, not player Elo.
    elo: number,
    gameUrl: string,
    gameDate: number,
    opponent: string,
    playerColor: Color,
    gameResult: "win" | "loss" | "draw",
    timeClass: string,
}

const PUZZLE_CACHE_VERSION = 11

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
const ERROR_RATINGS: moveRating[] = ["mistake", "miss", "blunder", "critical"]
const WASTED_RATINGS: moveRating[] = ["mistake", "miss", "blunder", "critical", "inaccuracy", "tricky"]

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

const PUZZLE_BASE_ELO: Record<PuzzleKind, number> = {
    checkmate: 750,
    missedCheckmate: 1050,
    great: 1250,
    missedGreat: 1400,
    brilliant: 1650,
    missedBrilliant: 1850,
}

function clampNumber(value: number, min: number, max: number) {
    return Math.min(max, Math.max(min, value))
}

// A puzzle Elo comes from the puzzle itself: the move type, the engine score
// and the position. It never uses the players' ratings or the game rating.
export function estimatePuzzleElo(input: {
    kind: PuzzleKind,
    rating: moveRating,
    fen: string,
    solutionSan: string,
    swing: number,
}) {
    let elo = PUZZLE_BASE_ELO[input.kind]

    if (input.rating === "genius") elo += 150
    else if (input.rating === "tacticalBrilliant") elo += 50

    // A bigger engine swing means a sharper tactic.
    const swing = Number.isFinite(input.swing) ? clampNumber(input.swing, 0, 4) : 0
    elo += Math.round(swing * 35)

    try {
        const chess = new Chess(input.fen)
        const legalMoves = chess.moves().length
        const candidate = chess.moves({ verbose: true }).find(move => move.san === input.solutionSan)

        // More legal moves give more ways to go wrong.
        elo += clampNumber(Math.round((legalMoves - 8) * 14), -200, 300)

        if (candidate) {
            const after = new Chess(candidate.after)
            const check = after.isCheck()
            const capture = Boolean(candidate.captured)

            // Forcing and capturing moves are easier to find than quiet moves.
            if (check) elo -= 100
            else if (capture) elo -= 60
            else if (!candidate.promotion) elo += 150

            if (isSacrifice(candidate)) elo += 200
        }

        const pieceCount = chess.board().flat().filter(Boolean).length
        if (pieceCount <= 8) elo -= 75
        else if (pieceCount >= 26) elo += 40
    } catch {
        // Keep the base estimate when the position cannot be read.
    }

    return Math.round(clampNumber(elo, 400, 2800) / 25) * 25
}

function playerResult(game: ReportGamePreview, side: Color): "win" | "loss" | "draw" {
    const own = side === "w" ? game.white : game.black
    const other = side === "w" ? game.black : game.white

    if (own.result === "win") return "win"
    if (other.result === "win") return "loss"
    return "draw"
}

export async function analyzeGamePuzzles(
    workers: Worker[],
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

    // The pool runs several positions at once. The smaller puzzle node budget
    // and the shared position cache keep a scan fast.
    const { moves } = await parsePGNWithPool(
        workers,
        game.pgn,
        depth,
        openings,
        percent => onProgress?.(percent),
        signal,
        undefined,
        {
            fullNodes: puzzleNodeBudgetForDepth(depth),
            bookNodes: puzzleBookNodeBudgetForDepth(depth),
            verifyNodes: puzzleVerifyNodeBudgetForDepth(depth),
            reuseEngine: true,
        }
    )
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
        const beforeEval = moverEval(before, mover)
        const playedEval = moverEval(played, mover)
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
            const beforePawns = beforeEval
            const afterPawns = playedEval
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

        const missed = isMissedPuzzle(kind)
        const swing = beforeEval !== null && playedEval !== null
            ? Math.max(0, missed ? beforeEval - playedEval : playedEval - beforeEval)
            : 0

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
            elo: estimatePuzzleElo({ kind, rating, fen: before.fen, solutionSan, swing }),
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
