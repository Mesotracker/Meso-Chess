import type { moveRating } from "./ratings"

export interface AccuracyMove {
    color: 'w' | 'b',
    fen: string,
    moveRating?: moveRating,
    whiteEval?: number | null,
    mateInWhite?: number | null,
    // True when the move delivered checkmate. The winner is the side that
    // just moved, which is stored in the sign of whiteEval.
    checkmate?: boolean,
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

export type ratingEventCounts = Partial<Record<moveRating, number>>

export interface phaseEventCounts {
    opening: { w: ratingEventCounts, b: ratingEventCounts },
    middlegame: { w: ratingEventCounts, b: ratingEventCounts },
    endgame: { w: ratingEventCounts, b: ratingEventCounts },
}

export type accuracyStateId = "ahead" | "equal" | "behind"

export interface AccuracyStateBucket {
    accuracy: number | null,
    moves: number,
}

export type accuracyStateSummary = Record<accuracyStateId, AccuracyStateBucket>

export interface AccuracyModel {
    total: { w: number, b: number },
    phases: accuracyPhases,
    phaseEvents: phaseEventCounts,
    series: { w: AccuracyPoint[], b: AccuracyPoint[] },
    rated: { w: number, b: number },
    events: { w: ratingEventCounts, b: ratingEventCounts },
    acpl: { w: number | null, b: number | null },
    state: { w: accuracyStateSummary, b: accuracyStateSummary },
}

export const MIN_RATED_MOVES = 3
const MIN_BLOCK_SIZE = 3
const MAX_BLOCK_SIZE = 10
const MAX_SERIES_POINTS = 12
const SMOOTHING = 0.4
const ACCURACY_SCALE = 103.1668
const ACCURACY_DECAY = 0.04354
const ACCURACY_OFFSET = 3.1669
const MISSED_MATE_ACCURACY_CAP = 55
// A forced mate scores by distance, not as a flat 100% win. Mate in 1 is a sure
// win, and each extra move lowers the win chance by one point, down to a cap.
// The losing side gets the same small edge back, so a slow mate costs a little
// accuracy and a quick one scores higher.
const MATE_DISTANCE_STEP = 0.01
const MATE_MAX_DISTANCE = 20

// Fallback game rating calibration for games with no pre-game rating. Accuracy
// sets the base of the scale (90% accuracy is around 2400 Elo) and the moves
// actually played nudge it up or down. Accuracy already reflects the cost of
// errors, so the move deltas are small: brilliants and great moves add a
// little, basic moves cost a little, and mistakes, blunders and critical moves
// cost more.
export const RATING_EVENT_DELTAS: Partial<Record<moveRating, number>> = {
    terminalBrilliant: 80,
    tacticalBrilliant: 70,
    genius: 60,
    great: 15,
    tricky: 0,
    tactical: 5,
    best: 3,
    good: 0,
    book: 0,
    forced: 0,
    basic: -3,
    mistake: -20,
    blunder: -50,
    critical: -70,
}

export const MAX_RATING_BONUS = 240
export const MAX_RATING_PENALTY = 300
export const BASE_ACCURACY_ANCHOR = 90
export const BASE_ELO_ANCHOR = 2400
export const BASE_ELO_GROWTH = 0.045
export const PRIOR_MOVES = 6
export const PRIOR_RATING = 1000
export const MIN_ELO = 100
export const MAX_ELO = 3000
// Chess.com Game Rating (its "performance rating") compares the quality of the
// moves with what is expected from a player at their own rating. The estimate
// starts at the player's pre-game rating plus GAME_RATING_OFFSET and moves by
// how far the game accuracy lies from the typical accuracy for that rating.
// Typical accuracy and its spread come from about 4,000 Chess.com rapid and
// blitz games. Accuracy scatters a lot between games of low-rated players and
// little between games of masters, so one accuracy point is worth more Elo at a
// high rating. Short games move less because their accuracy is noisier, and a
// single game can move at most GAME_RATING_SHIFT_LIMIT Elo from the anchor.
export const GAME_RATING_OFFSET = 105
export const GAME_RATING_SHIFT_LIMIT = 900
export const GAME_RATING_PRIOR_SD = 725
const ACCURACY_PER_ELO = 0.008
const TYPICAL_RATED_MOVES = 30
const TYPICAL_ACCURACY: [number, number][] = [
    [200, 65.7],
    [600, 70.4],
    [1000, 73.6],
    [1400, 76.8],
    [1800, 79.8],
    [2200, 83.2],
    [2600, 86.0],
    [3000, 88.0],
]
const ACCURACY_SPREAD: [number, number][] = [
    [200, 18.0],
    [600, 15.1],
    [1000, 12.3],
    [1400, 11.5],
    [1800, 11.0],
    [2200, 9.6],
    [2600, 7.5],
    [3000, 7.4],
]

export type accuracyPhaseId = "opening" | "middlegame" | "endgame"

// A phase has fewer moves than the full game, so it is noisier. Its shift is
// damped by moves / (moves + PHASE_PRIOR_MOVES[phase]). The endgame gets the
// most damping because accuracy saturates in simplified positions, where
// almost any safe move keeps a winning evaluation.
export const PHASE_PRIOR_MOVES: Record<accuracyPhaseId, number> = {
    opening: 2,
    middlegame: 4,
    endgame: 7,
}

function clamp(value: number, min: number, max: number) {
    return Math.min(Math.max(value, min), max)
}

function invert(color: 'w' | 'b'): 'w' | 'b' {
    return color === 'w' ? 'b' : 'w'
}

function emptyPhases(): accuracyPhases {
    return { opening: { w: [], b: [] }, middlegame: { w: [], b: [] }, endgame: { w: [], b: [] } }
}

function emptyPhaseEvents(): phaseEventCounts {
    return {
        opening: { w: {}, b: {} },
        middlegame: { w: {}, b: {} },
        endgame: { w: {}, b: {} },
    }
}

export function avg(values: number[]) {
    if (!values.length) return 0
    return values.reduce((total, value) => total + value, 0) / values.length
}

// Win chance for White when one side has a forced mate in N moves. The step
// gets smaller than a normal eval edge on purpose: the mate is still forced,
// so only the distance changes how sure the win is.
function mateWinProbabilityForWhite(mateInWhite: number) {
    const distance = Math.min(Math.max(Math.abs(mateInWhite), 1), MATE_MAX_DISTANCE)
    const edge = MATE_DISTANCE_STEP * (distance - 1)
    return mateInWhite > 0 ? 1 - edge : edge
}

// A missed mate costs more when the mate was close. The cap is lower for a
// mate in 1 or 2 because the chance was clear.
function missedMateAccuracyCap(mateBefore: number) {
    const distance = Math.abs(mateBefore)
    if (distance <= 1) return 45
    if (distance === 2) return 50
    return MISSED_MATE_ACCURACY_CAP
}

export function evalToWhiteWinProbability(move: AccuracyMove): number | null {
    if (move.checkmate) return (move.whiteEval ?? 0) > 0 ? 1 : 0

    if (move.mateInWhite !== undefined && move.mateInWhite !== null) {
        if (move.mateInWhite === 0) return null
        return mateWinProbabilityForWhite(move.mateInWhite)
    }

    if (move.whiteEval === undefined || move.whiteEval === null) return null

    const clampedEval = clamp(move.whiteEval, -10, 10)
    return 1 / (1 + Math.pow(10, -clampedEval / 4))
}

function winProbabilityForMover(move: AccuracyMove, mover: 'w' | 'b') {
    const whiteProbability = evalToWhiteWinProbability(move)
    if (whiteProbability === null) return null

    return mover === 'w' ? whiteProbability : 1 - whiteProbability
}

function mateForMover(move: AccuracyMove, mover: 'w' | 'b') {
    if (move.mateInWhite === undefined || move.mateInWhite === null) return null

    return mover === 'w' ? move.mateInWhite : -move.mateInWhite
}

// Evaluation in pawns from the mover's point of view. Mate is treated as a
// ten-pawn advantage so it can be compared with normal evaluations.
function evalPawnsForMover(move: AccuracyMove, mover: 'w' | 'b') {
    if (move.mateInWhite !== undefined && move.mateInWhite !== null) {
        if (move.mateInWhite === 0) return null
        const winningForWhite = move.mateInWhite > 0
        return winningForWhite === (mover === 'w') ? 10 : -10
    }

    if (move.whiteEval === undefined || move.whiteEval === null) return null

    return mover === 'w' ? move.whiteEval : -move.whiteEval
}

function emptyStateSummary(): accuracyStateSummary {
    return {
        ahead: { accuracy: null, moves: 0 },
        equal: { accuracy: null, moves: 0 },
        behind: { accuracy: null, moves: 0 },
    }
}

export function getMoveAccuracy(previousMove: AccuracyMove, currentMove: AccuracyMove) {
    if (!currentMove.moveRating || currentMove.moveRating === 'book' || currentMove.moveRating === 'forced') return null

    const mover = invert(currentMove.color)
    const moverBefore = winProbabilityForMover(previousMove, mover)
    const moverAfter = winProbabilityForMover(currentMove, mover)
    if (moverBefore === null || moverAfter === null) return null

    // Lichess-style accuracy curve: a 10% win-probability drop is already a
    // significant error, so the loss is measured in percentage points and
    // decays exponentially instead of being subtracted linearly.
    const winProbabilityDrop = Math.max(0, moverBefore - moverAfter) * 100
    let accuracy = ACCURACY_SCALE * Math.exp(-ACCURACY_DECAY * winProbabilityDrop) - ACCURACY_OFFSET

    // A missed forced mate often looks harmless in centipawns, so cap it
    // explicitly when the mover had mate and no longer has one. A close mate
    // costs more than a long one. Delivering checkmate is not a missed mate.
    const mateBefore = mateForMover(previousMove, mover)
    const mateAfter = mateForMover(currentMove, mover)
    if (!currentMove.checkmate && mateBefore !== null && mateBefore > 0 && (mateAfter === null || mateAfter <= 0)) {
        accuracy = Math.min(accuracy, missedMateAccuracyCap(mateBefore))
    }

    return {
        accuracy: clamp(accuracy, 0, 100),
        weight: 1.5 - 2 * Math.abs(moverBefore - 0.5),
        mover,
    }
}

// Reads only the piece placement of a FEN. The phase checks need piece counts
// and the back ranks, so building a full chess.js board for every move is not
// needed.
function boardFromFen(fen: string): Board {
    const rows = (fen.split(' ')[0] ?? '').split('/')
    const board: Board = []

    for (let r = 0; r < 8; r++) {
        const row: Board[number] = []

        for (const ch of rows[r] ?? '') {
            if (ch >= '1' && ch <= '8') {
                for (let i = 0; i < Number(ch); i++) row.push(null)
            } else {
                row.push({ type: ch.toLowerCase(), color: ch === ch.toUpperCase() ? 'w' : 'b' })
            }
        }

        board.push(row)
    }

    return board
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
    const events: { w: ratingEventCounts, b: ratingEventCounts } = { w: {}, b: {} }
    const phases = emptyPhases()
    const phaseEvents = emptyPhaseEvents()
    const acplTotals = { w: 0, b: 0 }
    const acplCounts = { w: 0, b: 0 }
    const stateSums: { w: Record<accuracyStateId, number>, b: Record<accuracyStateId, number> } = {
        w: { ahead: 0, equal: 0, behind: 0 },
        b: { ahead: 0, equal: 0, behind: 0 },
    }
    const stateWeights: { w: Record<accuracyStateId, number>, b: Record<accuracyStateId, number> } = {
        w: { ahead: 0, equal: 0, behind: 0 },
        b: { ahead: 0, equal: 0, behind: 0 },
    }
    const stateMoves: { w: Record<accuracyStateId, number>, b: Record<accuracyStateId, number> } = {
        w: { ahead: 0, equal: 0, behind: 0 },
        b: { ahead: 0, equal: 0, behind: 0 },
    }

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

        const beforePawns = evalPawnsForMover(previousMove, mover)
        const afterPawns = evalPawnsForMover(currentMove, mover)
        if (beforePawns !== null && afterPawns !== null) {
            acplTotals[mover] += Math.min(1000, Math.max(0, beforePawns - afterPawns) * 100)
            acplCounts[mover] += 1
        }

        const moverChance = winProbabilityForMover(previousMove, mover)
        if (moverChance !== null) {
            const stateId: accuracyStateId = moverChance > 0.65 ? "ahead" : moverChance < 0.35 ? "behind" : "equal"
            stateSums[mover][stateId] += accuracy * weight
            stateWeights[mover][stateId] += weight
            stateMoves[mover][stateId] += 1
        }

        const moveRating = currentMove.moveRating
        if (moveRating) {
            events[mover][moveRating] = (events[mover][moveRating] ?? 0) + 1
            const phaseCounts = phaseEvents[currentPhase][mover]
            phaseCounts[moveRating] = (phaseCounts[moveRating] ?? 0) + 1
        }

        phases[currentPhase][mover].push(accuracy)

        if (currentPhase === 'opening') {
            if (isEndOpening(boardFromFen(currentMove.fen))) currentPhase = 'middlegame'
        } else if (currentPhase === 'middlegame') {
            if (isEndMiddlegame(boardFromFen(currentMove.fen))) currentPhase = 'endgame'
        }
    }

    const total = {
        w: weighted.w.weight ? weighted.w.value / weighted.w.weight : 0,
        b: weighted.b.weight ? weighted.b.value / weighted.b.weight : 0,
    }

    function summarizeState(color: 'w' | 'b'): accuracyStateSummary {
        const result = emptyStateSummary()

        for (const id of ["ahead", "equal", "behind"] as const) {
            result[id] = {
                accuracy: stateWeights[color][id] ? stateSums[color][id] / stateWeights[color][id] : null,
                moves: stateMoves[color][id],
            }
        }

        return result
    }

    return {
        total,
        phases,
        phaseEvents,
        series: { w: smoothSeries(points.w), b: smoothSeries(points.b) },
        rated: { w: accuracyValues.w.length, b: accuracyValues.b.length },
        events,
        acpl: {
            w: acplCounts.w ? acplTotals.w / acplCounts.w : null,
            b: acplCounts.b ? acplTotals.b / acplCounts.b : null,
        },
        state: {
            w: summarizeState("w"),
            b: summarizeState("b"),
        },
    }
}

export function accuracyToBaseElo(accuracy: number) {
    // Exponential curve anchored at 90% accuracy = 2400 Elo, so every extra
    // accuracy point is worth more the better the game already is.
    const normalized = clamp(accuracy, 0, 100)
    return BASE_ELO_ANCHOR * Math.exp(BASE_ELO_GROWTH * (normalized - BASE_ACCURACY_ANCHOR))
}

export function getRatingAdjustment(events: ratingEventCounts = {}) {
    let bonus = 0
    let penalty = 0

    for (const [rating, count] of Object.entries(events)) {
        const delta = RATING_EVENT_DELTAS[rating as moveRating] ?? 0
        if (!delta || !count) continue

        if (delta > 0) bonus += delta * count
        else penalty += -delta * count
    }

    // Rewards and punishments are both capped so one wild game can't leave the
    // scale entirely.
    return Math.min(bonus, MAX_RATING_BONUS) - Math.min(penalty, MAX_RATING_PENALTY)
}

export function parsePlayerRating(value: string | number | null | undefined) {
    if (typeof value === "number") return isFinite(value) && value > 0 ? value : null
    if (!value) return null

    const parsed = Number(value)
    return isFinite(parsed) && parsed > 0 ? parsed : null
}

function validRating(value?: number | null): number | null {
    return typeof value === "number" && isFinite(value) && value > 0 ? value : null
}

function interpolateTable(table: [number, number][], x: number) {
    if (x <= table[0][0]) return table[0][1]
    for (let i = 0; i < table.length - 1; i++) {
        const [xLow, yLow] = table[i]
        const [xHigh, yHigh] = table[i + 1]
        if (x <= xHigh) return yLow + ((x - xLow) / (xHigh - xLow)) * (yHigh - yLow)
    }
    return table[table.length - 1][1]
}

// Typical game accuracy for a player at this rating.
export function typicalAccuracyFor(rating: number) {
    return interpolateTable(TYPICAL_ACCURACY, rating)
}

// Elo per accuracy point above or below typical accuracy for a game with this
// many rated moves.
export function accuracySlopeFor(rating: number, ratedMoves: number) {
    const spread = interpolateTable(ACCURACY_SPREAD, rating) * Math.sqrt(TYPICAL_RATED_MOVES / Math.max(1, ratedMoves))
    const priorVariance = GAME_RATING_PRIOR_SD ** 2
    return (priorVariance * ACCURACY_PER_ELO) / (priorVariance * ACCURACY_PER_ELO ** 2 + spread ** 2)
}

function anchoredRating(accuracy: number, ratedMoves: number, anchor: number, damping = 1) {
    const shift = accuracySlopeFor(anchor, ratedMoves) * (accuracy - typicalAccuracyFor(anchor)) * damping
    return anchor + GAME_RATING_OFFSET + GAME_RATING_SHIFT_LIMIT * Math.tanh(shift / GAME_RATING_SHIFT_LIMIT)
}

function roundRating(rating: number) {
    return Math.round(clamp(rating, MIN_ELO, MAX_ELO) / 25) * 25
}

// The player's own rating is the anchor; the opponent's rating is the fallback
// when the player's rating is missing. No anchor means the accuracy base curve.
function ratingAnchorFor(opponentRating?: number | null, playerRating?: number | null) {
    return validRating(playerRating) ?? validRating(opponentRating)
}

export function accuracyToElo(accuracy: number, ratedMoves = 0, events: ratingEventCounts = {}, opponentRating?: number | null, playerRating?: number | null) {
    if (!isFinite(accuracy) || ratedMoves < MIN_RATED_MOVES) return 0

    const anchor = ratingAnchorFor(opponentRating, playerRating)
    const rating = anchor !== null
        ? anchoredRating(accuracy, ratedMoves, anchor)
        : accuracyToBaseElo(accuracy) + getRatingAdjustment(events)

    return roundRating(rating)
}

export function accuracyToPhaseElo(accuracy: number, ratedMoves: number, totalRatedMoves: number, events: ratingEventCounts = {}, phase: accuracyPhaseId = "middlegame", opponentRating?: number | null, playerRating?: number | null) {
    if (!isFinite(accuracy) || ratedMoves < MIN_RATED_MOVES || totalRatedMoves < ratedMoves) return null

    const anchor = ratingAnchorFor(opponentRating, playerRating)
    if (anchor !== null) {
        const damping = ratedMoves / (ratedMoves + PHASE_PRIOR_MOVES[phase])
        return roundRating(anchoredRating(accuracy, ratedMoves, anchor, damping))
    }

    const priorMoves = PHASE_PRIOR_MOVES[phase]
    const quality = accuracyToBaseElo(accuracy) + getRatingAdjustment(events)
    return roundRating((quality * ratedMoves + PRIOR_RATING * priorMoves) / (ratedMoves + priorMoves))
}

export const SKILL_LEVELS = ["Novice", "Beginner", "Intermediate", "Club", "Advanced", "Candidate Master", "Grandmaster", "Super Grandmaster"] as const

export type skillLevel = typeof SKILL_LEVELS[number]

// The game rating is mapped onto chess skill labels in 300-point bands. The
// top titles stay rare: a game has to be close to flawless to read as a super
// grandmaster, which is what the accuracy anchor and move events produce.
const SKILL_BANDS: { level: skillLevel, minElo: number }[] = [
    { level: "Super Grandmaster", minElo: 2700 },
    { level: "Grandmaster", minElo: 2400 },
    { level: "Candidate Master", minElo: 2100 },
    { level: "Advanced", minElo: 1800 },
    { level: "Club", minElo: 1500 },
    { level: "Intermediate", minElo: 1200 },
    { level: "Beginner", minElo: 900 },
    { level: "Novice", minElo: 0 },
]

export function getSkillLevel(elo: number): skillLevel {
    return SKILL_BANDS.find(band => elo >= band.minElo)?.level ?? "Novice"
}

export function getRatingPhase(accuracy: number[]): { rating: moveRating | null, accuracy: string | null } {
    if (accuracy.length < MIN_RATED_MOVES) return { rating: null, accuracy: null }

    const average = avg(accuracy)

    let rating: moveRating
    if (average >= 92) rating = 'great'
    else if (average >= 85) rating = 'best'
    else if (average >= 75) rating = 'good'
    else if (average >= 60) rating = 'basic'
    else if (average >= 42) rating = 'mistake'
    else if (average >= 22) rating = 'blunder'
    else rating = 'critical'

    return { rating, accuracy: average.toFixed(1) }
}
