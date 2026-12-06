import { Chess } from "chess.js"
import type { moveRating } from "./ratings"

export interface AccuracyMove {
    color: 'w' | 'b',
    fen: string,
    moveRating?: moveRating,
    whiteEval?: number | null,
    mateInWhite?: number | null,
}

type Board = ({ type: string, color: 'w' | 'b' } | null)[][]

export interface accuracyPhases {
    opening: { w: number[], b: number[] },
    middlegame: { w: number[], b: number[] },
    endgame: { w: number[], b: number[] },
}

export interface AccuracyPoint {
    moveNumber: number,
    accuracy: number,
}

export interface AccuracyModel {
    total: { w: number, b: number },
    phases: accuracyPhases,
    series: { w: AccuracyPoint[], b: AccuracyPoint[] },
    rated: { w: number, b: number },
}

const PHASE_MIN_MOVES = 3
const MIN_BLOCK_SIZE = 3
const MAX_BLOCK_SIZE = 10
const MAX_SERIES_POINTS = 12
const SMOOTHING = 0.4

function clamp(value: number, min: number, max: number) {
    return Math.min(Math.max(value, min), max)
}

function invert(color: 'w' | 'b'): 'w' | 'b' {
    return color === 'w' ? 'b' : 'w'
}

function emptyPhases(): accuracyPhases {
    return { opening: { w: [], b: [] }, middlegame: { w: [], b: [] }, endgame: { w: [], b: [] } }
}

export function avg(values: number[]) {
    if (!values.length) return 0
    return values.reduce((total, value) => total + value, 0) / values.length
}

export function evalToWhiteWinProbability(move: AccuracyMove): number | null {
    if (move.mateInWhite !== undefined && move.mateInWhite !== null) {
        if (move.mateInWhite === 0) return null
        return move.mateInWhite > 0 ? 1 : 0
    }

    if (move.whiteEval === undefined || move.whiteEval === null) return null

    const clampedEval = clamp(move.whiteEval, -10, 10)
    return 1 / (1 + Math.pow(10, -clampedEval / 4))
}

export function getMoveAccuracy(previousMove: AccuracyMove, currentMove: AccuracyMove) {
    if (!currentMove.moveRating || currentMove.moveRating === 'book' || currentMove.moveRating === 'forced') return null

    const winProbabilityBefore = evalToWhiteWinProbability(previousMove)
    const winProbabilityAfter = evalToWhiteWinProbability(currentMove)
    if (winProbabilityBefore === null || winProbabilityAfter === null) return null

    const mover = invert(currentMove.color)
    const moverBefore = mover === 'w' ? winProbabilityBefore : 1 - winProbabilityBefore
    const moverAfter = mover === 'w' ? winProbabilityAfter : 1 - winProbabilityAfter

    const loss = Math.max(0, moverBefore - moverAfter)

    return {
        accuracy: clamp(100 * (1 - loss), 0, 100),
        weight: 1.5 - 2 * Math.abs(winProbabilityBefore - 0.5),
        mover,
    }
}

function isEndOpening(position: Board) {
    let nonDeveloppedBlack = 0, nonDeveloppedWhite = 0
    for (const square of position[0]) {
        if (square?.color === 'w') continue
        if (square?.type === 'n' || square?.type === 'b' || square?.type === 'q') nonDeveloppedBlack++
    }
    for (const square of position[position.length - 1]) {
        if (square?.color === 'b') continue
        if (square?.type === 'n' || square?.type === 'b' || square?.type === 'q') nonDeveloppedWhite++
    }

    const developpedBlack = 5 - nonDeveloppedBlack
    const developpedWhite = 5 - nonDeveloppedWhite

    if (developpedBlack >= 3 && developpedWhite >= 2) return true
    if (developpedWhite >= 3 && developpedBlack >= 2) return true
    if (developpedBlack >= 4) return true
    if (developpedWhite >= 4) return true
}

function isEndMiddlegame(position: Board) {
    let whitePieces = 0, blackPieces = 0
    for (const row of position) {
        for (const square of row) {
            if (square?.type === 'r' || square?.type === 'n' || square?.type === 'b' || square?.type === 'q') {
                if (square.color === 'w') whitePieces++
                else blackPieces++
            }
        }
    }

    if (whitePieces <= 2 && blackPieces <= 2) return true
    if (whitePieces <= 1 || blackPieces <= 1) return true
}

function smoothSeries(points: AccuracyPoint[]) {
    if (!points.length) return []

    const blockSize = clamp(Math.ceil(points.length / MAX_SERIES_POINTS), MIN_BLOCK_SIZE, MAX_BLOCK_SIZE)
    const blocks: AccuracyPoint[] = []

    for (let i = 0; i < points.length; i += blockSize) {
        const block = points.slice(i, i + blockSize)
        blocks.push({
            moveNumber: block[Math.floor(block.length / 2)].moveNumber,
            accuracy: avg(block.map(point => point.accuracy)),
        })
    }

    let previous: number | undefined
    return blocks.map(block => {
        const accuracy = previous === undefined ? block.accuracy : previous + SMOOTHING * (block.accuracy - previous)
        previous = accuracy
        return { moveNumber: block.moveNumber, accuracy }
    })
}

export function getAccuracyModel(moves: AccuracyMove[]): AccuracyModel {
    const accuracyValues: { w: number[], b: number[] } = { w: [], b: [] }
    const points: { w: AccuracyPoint[], b: AccuracyPoint[] } = { w: [], b: [] }
    const weighted: { w: { value: number, weight: number }, b: { value: number, weight: number } } = {
        w: { value: 0, weight: 0 },
        b: { value: 0, weight: 0 },
    }
    const phases = emptyPhases()

    let currentPhase: 'opening' | 'middlegame' | 'endgame' = 'opening'

    for (let i = 1; i < moves.length; i++) {
        const currentMove = moves[i]
        const previousMove = moves[i - 1]
        if (!currentMove || !previousMove) continue

        const moveAccuracy = getMoveAccuracy(previousMove, currentMove)
        if (!moveAccuracy) continue

        const { accuracy, weight, mover } = moveAccuracy

        accuracyValues[mover].push(accuracy)
        points[mover].push({ moveNumber: i, accuracy })
        weighted[mover].value += accuracy * weight
        weighted[mover].weight += weight

        const board = new Chess(currentMove.fen).board()

        switch (currentPhase) {
            case 'opening':
                phases.opening[mover].push(accuracy)
                if (isEndOpening(board)) currentPhase = 'middlegame'
                break
            case 'middlegame':
                phases.middlegame[mover].push(accuracy)
                if (isEndMiddlegame(board)) currentPhase = 'endgame'
                break
            case 'endgame':
                phases.endgame[mover].push(accuracy)
                break
        }
    }

    const total = {
        w: weighted.w.weight ? weighted.w.value / weighted.w.weight : 0,
        b: weighted.b.weight ? weighted.b.value / weighted.b.weight : 0,
    }

    return {
        total,
        phases,
        series: { w: smoothSeries(points.w), b: smoothSeries(points.b) },
        rated: { w: accuracyValues.w.length, b: accuracyValues.b.length },
    }
}

export function accuracyToElo(accuracy: number) {
    if (!isFinite(accuracy)) return 0

    const normalized = clamp(accuracy, 0, 100)
    const rating = 300 + 2700 / (1 + Math.exp(-(normalized - 70) / 9))

    return Math.round(rating / 25) * 25
}

export function getRatingPhase(accuracy: number[]): { rating: moveRating | null, accuracy: string | null } {
    if (accuracy.length < PHASE_MIN_MOVES) return { rating: null, accuracy: null }

    const average = avg(accuracy)

    let rating: moveRating
    if (average >= 95) rating = 'great'
    else if (average >= 88) rating = 'best'
    else if (average >= 78) rating = 'good'
    else if (average >= 62) rating = 'basic'
    else if (average >= 45) rating = 'mistake'
    else if (average >= 25) rating = 'blunder'
    else rating = 'critical'

    return { rating, accuracy: average.toFixed(1) }
}
