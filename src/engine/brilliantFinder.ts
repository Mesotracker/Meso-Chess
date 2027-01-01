import { Chess } from "chess.js"
import { cacheGet, cacheSet } from "./cache"
import { getRatingLabel } from "./ratings"
import { isSacrifice, parsePGN } from "./stockfish"
import { PIECE_VALUES } from "./tactics"
import type { moveRating } from "./ratings"
import type { move as EngineMove, openings } from "./stockfish"

// A single game is small, so a low depth keeps the scan quick while still
// catching the tactics that create great moves and brilliants.
export const BRILLIANT_FINDER_DEPTH = 8

const BRILLIANT_CACHE_VERSION = 10

function brilliantCacheKey(url: string, depth: number) {
    return `brilliants:v${BRILLIANT_CACHE_VERSION}:${depth}:${url}`
}

export async function getCachedBrilliantScan(url: string, depth: number): Promise<BrilliantScanResult | null> {
    const cached = await cacheGet<BrilliantScanResult>(brilliantCacheKey(url, depth))
    return cached && Array.isArray(cached.events) ? cached : null
}

export async function saveCachedBrilliantScan(url: string, depth: number, result: BrilliantScanResult) {
    return cacheSet(brilliantCacheKey(url, depth), result)
}

export type BrilliantEventKind = "great" | "brilliant" | "missedGreat" | "missedBrilliant"

export interface BrilliantEvent {
    id: string,
    kind: BrilliantEventKind,
    ply: number,
    moveNumber: number,
    color: "w" | "b",
    san: string,
    rating: moveRating,
    label: string,
    comment: string,
    evalPawns: number | null,
    loss?: number,
    bestSan?: string,
    playedRating?: moveRating,
}

export interface BrilliantProgress {
    percent: number,
    ply: number,
    total: number,
}

export interface BrilliantScanOptions {
    worker: Worker,
    pgn: string,
    openings: openings,
    signal: AbortSignal,
    depth?: number,
    onEvent?: (event: BrilliantEvent) => void,
    onProgress?: (progress: BrilliantProgress) => void,
}

export interface BrilliantScanResult {
    events: BrilliantEvent[],
    totalMoves: number,
    elapsedMs: number,
    depth: number,
}

const GREAT_RATINGS: moveRating[] = ["great"]
const BRILLIANT_RATINGS: moveRating[] = ["genius", "tacticalBrilliant", "terminalBrilliant"]
const ERROR_RATINGS: moveRating[] = ["mistake", "miss", "blunder", "critical"]
const WASTED_RATINGS: moveRating[] = ["mistake", "miss", "blunder", "critical", "inaccuracy", "tricky"]

// A missed chance has to actually cost something. The sacrifice threshold is
// lower because a tactical sacrifice is rarer than an ordinary better move.
const MISSED_BRILLIANT_LOSS = 1.5
const MISSED_GREAT_LOSS = 2

function moverEval(entry: EngineMove, mover: "w" | "b") {
    if (entry.mateInWhite !== undefined && entry.mateInWhite !== null) {
        const mateIn = mover === "w" ? entry.mateInWhite : -entry.mateInWhite
        return mateIn > 0 ? 10 : -10
    }

    if (entry.whiteEval === undefined || entry.whiteEval === null) return null

    return mover === "w" ? entry.whiteEval : -entry.whiteEval
}

function materialBalance(fen: string, color: "w" | "b") {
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
function sameMove(before: EngineMove, entry: EngineMove) {
    const best = before.bestMove
    const played = entry.movement

    if (best?.length === 2 && played?.length === 2) {
        return best[0].col === played[0].col
            && best[0].row === played[0].row
            && best[1].col === played[1].col
            && best[1].row === played[1].row
    }

    return Boolean(before.bestMoveSan && before.bestMoveSan === entry.san)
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

function formatPawns(value: number) {
    return `${value >= 0 ? "+" : ""}${value.toFixed(1)}`
}

/**
 * Scans a game move by move at low depth, streaming every great and brilliant
 * as it is found and flagging the sacrifices and punished mistakes that were
 * missed. Results are returned in chronological order.
 */
export async function runBrilliantScan(options: BrilliantScanOptions): Promise<BrilliantScanResult> {
    const depth = options.depth ?? BRILLIANT_FINDER_DEPTH
    const started = Date.now()
    const events: BrilliantEvent[] = []

    let totalEntries = 0
    let previous: EngineMove | null = null

    function emit(event: BrilliantEvent) {
        events.push(event)
        options.onEvent?.(event)
    }

    await parsePGN(
        options.worker,
        options.pgn,
        depth,
        options.openings,
        percent => {
            const total = Math.max(0, totalEntries - 1)
            const ply = total ? Math.round((percent / 100) * total) : 0

            options.onProgress?.({ percent: Math.min(99, percent), ply, total })
        },
        options.signal,
        (entry, index, total) => {
            totalEntries = total

            if (index === 0) {
                previous = entry
                return
            }

            const mover = index % 2 === 1 ? "w" : "b"
            const moveNumber = Math.ceil(index / 2)
            const before = previous
            const afterPawns = moverEval(entry, mover)
            const rating = entry.moveRating

            if (rating && (GREAT_RATINGS.includes(rating) || BRILLIANT_RATINGS.includes(rating))) {
                emit({
                    id: `${index}-found`,
                    kind: BRILLIANT_RATINGS.includes(rating) ? "brilliant" : "great",
                    ply: index,
                    moveNumber,
                    color: mover,
                    san: entry.san ?? "",
                    rating,
                    label: getRatingLabel(rating),
                    comment: entry.comment ?? "",
                    evalPawns: afterPawns,
                })

                previous = entry
                return
            }

            if (before?.bestMoveSan && !sameMove(before, entry)) {
                const beforePawns = moverEval(before, mover)
                const loss = beforePawns !== null && afterPawns !== null ? beforePawns - afterPawns : 0
                const alreadyLost = beforePawns !== null && beforePawns <= -2
                const playedWasWasted = rating !== undefined && WASTED_RATINGS.includes(rating)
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
                    emit({
                        id: `${index}-missed-brilliant`,
                        kind: "missedBrilliant",
                        ply: index,
                        moveNumber,
                        color: mover,
                        san: entry.san ?? "",
                        rating: "genius",
                        label: "Missed brilliant",
                        comment: `The engine wanted the sacrifice ${before.bestMoveSan}. ${entry.san ?? "The played move"} was rated ${rating ? getRatingLabel(rating).toLowerCase() : "average"} and gave up ${loss.toFixed(1)} pawns (${formatPawns(beforePawns ?? 0)} → ${formatPawns(afterPawns ?? 0)}).`,
                        evalPawns: afterPawns,
                        loss,
                        bestSan: before.bestMoveSan,
                        playedRating: rating,
                    })
                } else if (
                    before.moveRating
                    && ERROR_RATINGS.includes(before.moveRating)
                    && playedWasWasted
                    && !alreadyLost
                    && loss >= MISSED_GREAT_LOSS
                    && !topMoveIsSacrifice(before)
                ) {
                    emit({
                        id: `${index}-missed-great`,
                        kind: "missedGreat",
                        ply: index,
                        moveNumber,
                        color: mover,
                        san: entry.san ?? "",
                        rating: "great",
                        label: "Missed great",
                        comment: `The ${getRatingLabel(before.moveRating).toLowerCase()} before this move went unpunished: ${before.bestMoveSan} was the move. ${entry.san ?? "The played move"} was rated ${rating ? getRatingLabel(rating).toLowerCase() : "average"} and lost ${loss.toFixed(1)} pawns.`,
                        evalPawns: afterPawns,
                        loss,
                        bestSan: before.bestMoveSan,
                        playedRating: rating,
                    })
                }
            }

            previous = entry
        }
    )

    return {
        events,
        totalMoves: Math.max(0, totalEntries - 1),
        elapsedMs: Date.now() - started,
        depth,
    }
}
