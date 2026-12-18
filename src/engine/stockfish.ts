import { players } from "@/context/analyze";
import { Chess, Color, KING, Move, PieceSymbol, Square, WHITE } from "chess.js";
import { getAllowedDiscoveredAttacks, getAllowedForks, getEnPrisePieces, getTacticalMotifs, getWinningMajorCapture, PIECE_VALUES } from "./tactics";
import type { DiscoveredAttack, HangingMajor, TacticalMotifs, Target } from "./tactics";
import type { moveRating } from "./ratings";

export type { moveRating };

export type result = '1-0' | '0-1' | '1/2-1/2' | '*' | ''

export type position = ({
    square: Square,
    type: PieceSymbol,
    color: Color,
} | null)[][]

export type square = {
    row: number,
    col: number,
}


export interface move {
    fen: string,
    movement?: square[],
    bestMove?: square[],
    bestMoveSan?: string,
    moveRating?: moveRating,
    comment?: string,
    color: Color,
    capture?: PieceSymbol,
    castle?: 'k' | 'q',
    san?: string,
    sacrifice?: boolean,
    previousStaticEvals?: string[][],
    whiteEval?: number | null,
    mateInWhite?: number | null,
}

export interface openings {
    [key: string]: string,
}

const COMMENTS = {
    critical: [
        'This move allows an exceptionally terrible tactic: a forced mate, a major piece, or multiple forks.',
        'A critical error that hands your opponent a decisive continuation.',
        'This move allows your opponent to win a major piece, force mate, or create multiple forks.',
    ],
    genius: [
        'You found a brilliant way to sacrifice a piece.',
        'This sacrifice showcases a deep understanding of the position.',
        'A bold and exceptional sacrifice to gain a strategic edge.',
    ],
    tacticalBrilliant: [
        'A brilliant sacrifice that keeps creating tactical chances, including forks, in the follow-up.',
        'This sacrifice sets up multiple future tactics that your opponent cannot fully contain.',
        'A deep sacrifice that guarantees tactical opportunities, including forks, on several replies.',
    ],
    terminalBrilliant: [
        'A brilliant sacrifice that starts a forced checkmate.',
        'This sacrifice is the first step of an unavoidable checkmate.',
        'A brilliant sacrifice that keeps the forced checkmate on track.',
    ],
    tactical: [
        'The best move, and it creates a fork, pin or skewer.',
        'This is the most precise move and it creates a fork, pin or skewer.',
        'The optimal move, adding a fork, pin or skewer to the position.',
    ],
    great: [
        "You capitalized on your opponent's mistake effectively.",
        "This move takes full advantage of your opponent's error.",
        "A strong response to punish your opponent's oversight.",
    ],
    best: [
        'This has been the best move in this position.',
        'This was the most optimal move you could play here.',
        'The most precise and effective move for this scenario.',
    ],
    good: [
        'This was not the absolute best move, but it is just as strong.',
        'A good move that fits the demands of the position perfectly. It is not the best though.',
        'A top-tier choice, even if not the single best move.',
    ],
    basic: [
        'This is not among the best moves, but it is still acceptable.',
        'An acceptable move, but there were better options.',
        'This move works, but it misses stronger alternatives.',
    ],
    inaccuracy: [
        'This move causes you to lose some advantage.',
        'This move weakens your overall position.',
        'An avoidable slip that leads to a worse situation.',
    ],
    blunder: [
        'This move loses significant advantage.',
        'This move significantly worsens your position.',
        'This move severely harms your position.',
    ],
    mate: [
        'Delivering checkmate is always a satisfying move.',
        'Checkmating your opponent is the ultimate goal.',
        'A decisive and final move to end the game.',
    ],
    mateIn: [
        'This is the right move to force an eventual checkmate.',
        'A precise move that guarantees a checkmate in the near future.',
        'This move sets up an unstoppable sequence to deliver checkmate.',
    ],
    delayMate: [
        'This move delays a checkmate, but your opponent is still being checkmated.',
        "You slowed down the checkmate sequence, but it's still guaranteed.",
        'A move that postpones the unavoidable checkmate you are delivering.',
    ],
    advanceMate: [
        "This decision shortens the path to your opponent's victory.",
        'You hastened the process of being checkmated with this move.',
        'This move brings your opponent closer to delivering checkmate.',
    ],
    loseAdvantage: [
        'This move causes you to lose the advantage you had.',
        'A costly error that sacrifices your winning edge.',
        'This move shifts the position from advantageous to equal or worse.',
    ],
    giveAdvantage: [
        'This move turns an equal position into a losing one.',
        'A mistake that hands the advantage to your opponent.',
        'This move creates a clear advantage for your opponent.',
    ],
    gettingMated: [
        'This move leads to an eventual forced checkmate by your opponent.',
        'A fatal error that guarantees your opponent will checkmate you.',
        'This move sets up an inevitable checkmate against you.',
    ],
    missMate: [
        'You missed an opportunity to force a checkmate, allowing your opponent to escape.',
        'A chance to secure a decisive checkmate was overlooked with this move.',
        'This move lets your opponent avoid a checkmate you could have forced.',
    ],
    missAdvantage: [
        'You missed an opportunity to gain an advantage.',
        'A key chance to improve your position was lost.',
        'This move overlooks a way to strengthen your position.',
    ],
    forced: [
        'There were no alternatives; this was the only possible move.',
        'You had no choice but to play this move.',
        'The situation left you with just one legal option, and this was it.',
    ]
}

const PIECE_NAMES: Record<PieceSymbol, string> = {
    p: 'pawn',
    n: 'knight',
    b: 'bishop',
    r: 'rook',
    q: 'queen',
    k: 'king',
}

function joinParts(parts: string[]) {
    if (parts.length <= 1) return parts[0] ?? ''
    return `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`
}

function describeTarget(target: Target) {
    if (target.type === 'k') return `the king on ${target.square}`
    return `the ${PIECE_NAMES[target.type]} on ${target.square}`
}

function strongestTarget(targets: Target[]) {
    return [...targets].sort((a, b) => b.value - a.value)[0]
}

function strongestDiscovered(attacks: DiscoveredAttack[]) {
    return [...attacks].sort((a, b) => PIECE_VALUES[b.targetType] - PIECE_VALUES[a.targetType])[0]
}

function describeDiscovered(attack: DiscoveredAttack) {
    const target = attack.targetType === 'k'
        ? `the king on ${attack.targetSquare}`
        : `the ${PIECE_NAMES[attack.targetType]} on ${attack.targetSquare}`

    return `your ${PIECE_NAMES[attack.sliderType]} on ${attack.sliderSquare} now hits ${target}`
}

function describeAllowedDiscovered(attack: DiscoveredAttack) {
    const target = attack.targetType === 'k'
        ? `your king on ${attack.targetSquare}`
        : `your ${PIECE_NAMES[attack.targetType]} on ${attack.targetSquare}`

    return `the ${PIECE_NAMES[attack.sliderType]} on ${attack.sliderSquare} hits ${target}`
}

function describeTactics(motifs: TacticalMotifs) {
    if (motifs.forks.length >= 2) return `forks ${joinParts(motifs.forks.map(describeTarget))}`

    const pin = motifs.pins[0]
    if (pin) return `pins the ${PIECE_NAMES[pin.targetType]} on ${pin.target} to the king on ${pin.king}`

    const skewer = motifs.skewers[0]
    if (skewer) return `skewers the ${PIECE_NAMES[skewer.frontType]} on ${skewer.front} and the ${PIECE_NAMES[skewer.behindType]} on ${skewer.behind}`

    return undefined
}

function describeExtra(motifs: TacticalMotifs) {
    const discovered = strongestDiscovered(motifs.discovered)
    if (discovered) return `It also uncovers a discovered attack: ${describeDiscovered(discovered)}.`

    const threat = strongestTarget(motifs.threats)
    if (threat) return `It also attacks the ${PIECE_NAMES[threat.type]} on ${threat.square}, which is not defended well.`

    return undefined
}

function getTacticalComment(commentNumber: number, motifs: TacticalMotifs) {
    const detail = describeTactics(motifs)
    if (!detail) return COMMENTS.tactical[commentNumber]

    return [
        `The best move, and it ${detail}.`,
        `This is the most precise move, and it ${detail}.`,
        `The optimal move, and it ${detail}.`,
    ][commentNumber]
}

function getBestComment(commentNumber: number, motifs: TacticalMotifs) {
    const extra = describeExtra(motifs)
    if (!extra) return COMMENTS.best[commentNumber]

    return [
        `The best move in this position. ${extra}`,
        `This was the most precise move. ${extra}`,
        `The optimal move for this position. ${extra}`,
    ][commentNumber]
}

function getGreatComment(commentNumber: number, motifs: TacticalMotifs) {
    const tactic = describeTactics(motifs)
    const extra = tactic ? `It also ${tactic}.` : describeExtra(motifs)
    if (!extra) return COMMENTS.great[commentNumber]

    return [
        `You punished your opponent's mistake. ${extra}`,
        `This takes full advantage of the error. ${extra}`,
        `A strong reply to the oversight. ${extra}`,
    ][commentNumber]
}

function getCriticalComment(commentNumber: number, hangingMajor: HangingMajor | undefined, allowedFork: { move: Move, targets: Target[] } | undefined, allowedDiscovery: { move: Move, attack: DiscoveredAttack } | undefined) {
    if (hangingMajor) {
        return `This move leaves your ${PIECE_NAMES[hangingMajor.type]} on ${hangingMajor.square} hanging. Your opponent can take it for free.`
    }

    if (allowedFork) {
        return `This move allows a fork. After ${allowedFork.move.san}, the ${PIECE_NAMES[allowedFork.move.piece]} on ${allowedFork.move.to} hits ${joinParts(allowedFork.targets.map(describeTarget))}.`
    }

    if (allowedDiscovery) {
        return `This move opens a discovered attack. After ${allowedDiscovery.move.san}, ${describeAllowedDiscovered(allowedDiscovery.attack)}.`
    }

    return COMMENTS.critical[commentNumber]
}

async function setHashValue(stockfish: Worker, hash: number) {
    let lastHash = hash

    setTimeout(() => {
        stockfish.removeEventListener("error", reduceHash)
    }, 2000)

    function reduceHash() {
        const hash = lastHash - 50

        stockfish.postMessage(`setoption name Hash value ${hash}`)

        lastHash = hash

        if (lastHash - 50 < 0) {
            stockfish.removeEventListener("error", reduceHash)
        }
    }

    stockfish.addEventListener("error", reduceHash)

    stockfish.postMessage(`setoption name Hash value ${hash}`)
}

export async function prepareStockfish(stockfish: Worker, threads: number, hash: number) {
    await waitTillReady(stockfish)

    stockfish.postMessage("uci")
    stockfish.postMessage(`setoption name Threads value ${threads}`)
    await setHashValue(stockfish, hash)
}

export function invertColor(color: Color): Color {
    return color === 'w' ? 'b' : 'w'
}

function getRandomNumber(number: number) {
    return Math.floor(Math.random() * number)
}

function getPlayers(headers: Record<string, string>) {
    const NO_NAME = 'Unknown'
    const NO_ELO = 'NOELO'

    const whiteName = headers.White ?? NO_NAME
    const blackName = headers.Black ?? NO_NAME

    const whiteElo = headers.WhiteElo ?? NO_ELO
    const blackElo = headers.BlackElo ?? NO_ELO

    return [{ name: whiteName, elo: whiteElo }, { name: blackName, elo: blackElo }]
}

function getTime(headers: Record<string, string>) {
    const seconds = headers.TimeControl ?? "0"
    return Number(seconds)
}

function getResult(headers: Record<string, string>, pgn: string): result {
    if (headers.Result) return headers.Result as result
    return (pgn.split(' ').pop() ?? "") as result
}

export function formatSquare(square: string): square {
    const letters = 'abcdefgh'.split('')

    const col = letters.indexOf(square[0])
    const row = Number(square[1]) - 1

    return { col, row }
}

export function deformatSquare(square: square) {
    const letters = 'abcdefgh'.split('')

    return `${letters[square.col]}${square.row + 1}`
}

function formatMove(evaluation: string) {
    const line = evaluation.split('\n').filter(line => line.startsWith('bestmove'))[0]
    const move = line?.split(/\s+/)[1]
    if (move === '(none)') return { }

    const movement = move ? [move.slice(0, 2), move.slice(2, 4)].map(square => {
        const { col, row } = formatSquare(square)

        return { col, row }
    }) : undefined

    const coronation = move ? move[4] as PieceSymbol : undefined

    return { movement, coronation }
}

function formatStaticEval(evaluation: string) {
    const line = evaluation.split('\n').filter(line => line.startsWith('info')).pop()
    const fields = line?.split(/\s+/)

    const staticEval = fields?.slice(fields?.indexOf('score') + 1, fields.indexOf('nodes'))

    return staticEval
}

async function getBestMove(program: Worker, depth: number, signal: AbortSignal): Promise<{ bestMove: square[], coronation?: PieceSymbol, staticEval: string[] }> {
    program.postMessage(`go depth ${depth}`)

    let staticEval: string[] = ["cp", "0"]
    return new Promise((resolve, reject) => {
        function cleanUp() {
            program.removeEventListener('message', readMessage)
            signal?.removeEventListener('abort', handleAbort)
        }

        function readMessage(e: MessageEvent) {
            const line = e.data

            const { movement: bestMove, coronation } = formatMove(line)
            staticEval = formatStaticEval(line) ?? staticEval

            if (bestMove) {
                cleanUp()
                resolve({ bestMove, coronation, staticEval })
                return
            }

            // Terminal positions have no legal move, so Stockfish answers
            // "bestmove (none)". Resolve instead of waiting forever.
            if (typeof line === "string" && line.startsWith("bestmove")) {
                cleanUp()
                resolve({ bestMove: [], coronation: undefined, staticEval })
            }
        }

        function handleAbort() {
            cleanUp()
            reject(new Error('canceled'))
        }

        signal.addEventListener('abort', handleAbort)

        program.addEventListener('message', readMessage)
    })
}

// Chess.com rates moves with expected points instead of raw pawns. This
// logistic curve maps an evaluation to a win chance, where 0.5 is equal.
function winChance(pawns: number) {
    return 1 / (1 + Math.exp(-0.368 * pawns))
}

// Engine scores are from the side to move, so convert them to the mover's
// point of view before comparing positions of opposite colours.
function scoreForMover(score: string[], sideToMove: Color, mover: Color) {
    if (!score || score[1] === undefined) return 0

    if (score[0] === 'mate') {
        const mateIn = Number(score[1])
        if (!Number.isFinite(mateIn)) return 0

        const value = mateIn > 0 ? 10 : -10
        return sideToMove === mover ? value : -value
    }

    const pawns = Number(score[1]) / 100
    if (!Number.isFinite(pawns)) return 0

    return sideToMove === mover ? pawns : -pawns
}

function materialBalance(fen: string, color: Color) {
    try {
        const chess = new Chess(fen)
        let balance = 0

        for (const row of chess.board()) {
            for (const piece of row) {
                if (!piece || piece.type === 'k') continue
                balance += piece.color === color ? PIECE_VALUES[piece.type] : -PIECE_VALUES[piece.type]
            }
        }

        return balance
    } catch {
        return 0
    }
}

function getMoveRating(staticEval: string[], previousStaticEvals: string[][], bestMoveSan: string, moveSan: string, fen: string, color: Color, sacrifice: boolean, previousSacrice: boolean, openings: openings, chessMove: Move): { comment: string, moveRating: moveRating } {
    if (previousStaticEvals[0] === undefined) previousStaticEvals[0] = []
    if (previousStaticEvals[1] === undefined) previousStaticEvals[1] = []
    if (previousStaticEvals[2] === undefined) previousStaticEvals[2] = []
    if (previousStaticEvals[3] === undefined) previousStaticEvals[3] = []

    const winning = Number(staticEval[1]) < 0
    const previousWinig = Number(previousStaticEvals[0][1]) > 0

    const previousColor = invertColor(color)
    const moverColor = previousColor

    function getRandomCommentNumber() {
        return getRandomNumber(3)
    }

    const commentNumber = getRandomCommentNumber()

    function getStandardRating(diff: number) {
        let rating: moveRating = 'good'
        if (diff >= 0.4) rating = 'basic'
        if (diff >= 4) rating = 'blunder'

        return rating
    }

    function losingGeatAdvantage(evaluation: number, previousEvaluation: number, color: Color) {
        const GREAT_ADVANTAGE = 2

        if (color === "w") {
            return previousEvaluation >= GREAT_ADVANTAGE && evaluation < GREAT_ADVANTAGE
        } else {
            return previousEvaluation <= -GREAT_ADVANTAGE && evaluation > -GREAT_ADVANTAGE
        }
    }

    function givingGeatAdvantage(evaluation: number, previousEvaluation: number, color: Color) {
        const GREAT_ADVANTAGE = -2

        if (color === "w") {
            return previousEvaluation >= GREAT_ADVANTAGE && evaluation < GREAT_ADVANTAGE
        } else {
            return previousEvaluation <= -GREAT_ADVANTAGE && evaluation > -GREAT_ADVANTAGE
        }
    }

    function keepMating(mateIn: number, previousMateIn: number, color: Color) {
        if (color === "w") {
            return mateIn < previousMateIn
        } else {
            return mateIn > previousMateIn
        }
    }

    function advanceMate(mateIn: number, previousMateIn: number, color: Color) {
        if (color === "w") {
            return mateIn > previousMateIn
        } else {
            return mateIn < previousMateIn
        }
    }

    function getPreviousStaticEvalAmount(number: number) {
        const checkColor = number % 2 === 0 ? 'b' : 'w'
        return Number(previousStaticEvals[number][1]) / 100 * (color === checkColor ? -1 : 1)
    }

    const staticEvalAmount = Number(staticEval[1]) / 100 * (color === 'w' ? -1 : 1)

    function getWasNotMateRelated(number: number) {
        return previousStaticEvals[number][0] !== 'mate' && previousStaticEvals[number + 1][0] !== 'mate'
    }

    const isNotMateRelated = staticEval[0] !== 'mate' && previousStaticEvals[0][0] !== 'mate'

    // checkmate - delivering mate is always the best move
    if (staticEval[0] === 'mate' && staticEval[1] === undefined) return { moveRating: 'best', comment: COMMENTS.mate[commentNumber] }

    // book
    const openingName = openings[fen]
    if (openingName) return { moveRating: 'book', comment: openingName }

    // standard
    function getPreviousStandardRating(number: number) {
        return getStandardRating(getPreviousEvaluationDiff(number))
    }

    function getPreviousEvaluationDiff(number: number) {
        const checkColor = number % 2 === 0 ? 'b' : 'w'
        return color === checkColor ? getPreviousStaticEvalAmount(number + 1) - getPreviousStaticEvalAmount(number) : getPreviousStaticEvalAmount(number) - getPreviousStaticEvalAmount(number + 1)
    }

    const evaluationDiff = color === "w" ? getPreviousStaticEvalAmount(0) - staticEvalAmount : staticEvalAmount - getPreviousStaticEvalAmount(0)
    const standardRating = getStandardRating(evaluationDiff)

    const previousMistake = getWasNotMateRelated(0) && getWasNotMateRelated(1) && getPreviousEvaluationDiff(0) < 4 && getPreviousEvaluationDiff(0) >= 1.2 && (losingGeatAdvantage(getPreviousStaticEvalAmount(0), getPreviousStaticEvalAmount(1), previousColor) || givingGeatAdvantage(getPreviousStaticEvalAmount(0), getPreviousStaticEvalAmount(1), previousColor))
    const previousPreviousMistake = getWasNotMateRelated(1) && getWasNotMateRelated(2) && getPreviousEvaluationDiff(1) < 4 && getPreviousEvaluationDiff(1) >= 1.2 && (losingGeatAdvantage(getPreviousStaticEvalAmount(1), getPreviousStaticEvalAmount(2), color) || givingGeatAdvantage(getPreviousStaticEvalAmount(1), getPreviousStaticEvalAmount(2), color))

    const previousMiss =
    (
        getWasNotMateRelated(0)
        &&
        (previousPreviousMistake || getPreviousStandardRating(1) === "blunder")
        &&
        (getPreviousEvaluationDiff(0) >= 0.8)
        &&
        (getPreviousEvaluationDiff(0) <= getPreviousEvaluationDiff(1) + 0.5)
    )

    const sideAfter = invertColor(color)
    const hasPreviousOpponentMove = previousStaticEvals[1]?.[0] !== 'mate' && previousStaticEvals[1]?.[1] !== undefined
    const moverAfter = scoreForMover(staticEval, sideAfter, color)
    const moverBefore = scoreForMover(previousStaticEvals[0], color, color)
    const moverBeforeOpponentMove = hasPreviousOpponentMove ? scoreForMover(previousStaticEvals[1], sideAfter, color) : moverBefore

    const epAfter = winChance(moverAfter)
    const epBefore = winChance(moverBefore)
    const epBeforeOpponentMove = winChance(moverBeforeOpponentMove)
    const opponentLoss = epBefore - epBeforeOpponentMove
    const swing = epAfter - epBeforeOpponentMove

    const isBest = bestMoveSan === moveSan

    // terminal brilliant - sacrifice starting or keeping a forced mate
    if (sacrifice && winning && staticEval[0] === 'mate') {
        const startsMate = previousStaticEvals[0][0] !== 'mate'
        const keepsMate = previousStaticEvals[0][0] === 'mate' && keepMating(staticEvalAmount, getPreviousStaticEvalAmount(0), color)

        if (startsMate || keepsMate) return { moveRating: 'terminalBrilliant', comment: COMMENTS.terminalBrilliant[commentNumber] }
    }

    // brilliant - a sound piece sacrifice that is the best or nearly the best
    // move. Chess.com does not require future tactics: the sacrificer must not
    // be worse after the move, and must not already be completely winning.
    const nearBest = isBest || standardRating === 'good'
    const soundSacrifice =
        sacrifice
        && nearBest
        && moverAfter >= -1
        && materialBalance(chessMove.before, color) < 5

    if (soundSacrifice) {
        const motifs = getTacticalMotifs(chessMove)

        if (motifs.forks.length >= 2) return { moveRating: 'tacticalBrilliant', comment: COMMENTS.tacticalBrilliant[commentNumber] }

        const extra = describeExtra(motifs)
        if (extra) return { moveRating: 'genius', comment: `You found a sound sacrifice. ${extra}` }

        return { moveRating: 'genius', comment: COMMENTS.genius[commentNumber] }
    }

    // great - the move punished the opponent's mistake and changed the course
    // of the game, for example losing to equal or equal to winning.
    const previousMoveWasError = opponentLoss >= 0.1
    const courseChanged = swing >= 0.15
    const notAlreadyDecided = epBeforeOpponentMove < 0.8
    const reachedAtLeastEqual = epAfter >= 0.45

    if (
        nearBest
        &&
        isNotMateRelated
        &&
        previousMoveWasError
        &&
        courseChanged
        &&
        notAlreadyDecided
        &&
        reachedAtLeastEqual
    ) return { moveRating: 'great', comment: getGreatComment(commentNumber, getTacticalMotifs(chessMove)) }

    // critical - allows a forced mate, but not the move that delivers mate
    const previousMoverEvaluation = getPreviousStaticEvalAmount(0)
    const notAlreadyLost = previousMoverEvaluation > -2

    if (previousStaticEvals[0][0] !== 'mate' && staticEval[0] === 'mate' && Boolean(staticEval[1]) && !winning && notAlreadyLost) return { moveRating: 'critical', comment: COMMENTS.critical[commentNumber] }
    if (previousStaticEvals[0][0] === 'mate' && staticEval[0] === 'mate' && !winning && previousWinig) return { moveRating: 'critical', comment: COMMENTS.critical[commentNumber] }

    // critical - hangs a major piece, allows a fork, or opens a discovered
    // attack on a king, queen or rook
    if (isNotMateRelated && notAlreadyLost && evaluationDiff >= 2) {
        const hangingMajor = getWinningMajorCapture(fen, moverColor)
        const allowedForks = getAllowedForks(fen)
        const allowedFork = allowedForks.find(fork => fork.targets.some(target => target.type === KING || target.value >= 5))
            ?? (allowedForks.length >= 2 ? allowedForks[0] : undefined)
        const allowedDiscovery = hangingMajor || allowedFork ? undefined : getAllowedDiscoveredAttacks(fen)[0]

        if (hangingMajor || allowedFork || allowedDiscovery) {
            return { moveRating: 'critical', comment: getCriticalComment(commentNumber, hangingMajor, allowedFork, allowedDiscovery) }
        }
    }

    // best
    if (isBest && staticEval[0] === 'mate' && !staticEval[1]) return { moveRating: 'best', comment: COMMENTS.mate[commentNumber] }

    if (isBest) {
        const motifs = getTacticalMotifs(chessMove)

        if (motifs.forks.length >= 2 || motifs.pins.length || motifs.skewers.length) {
            return { moveRating: 'tactical', comment: getTacticalComment(commentNumber, motifs) }
        }

        return { moveRating: 'best', comment: getBestComment(commentNumber, motifs) }
    }

    // good - mate
    if (staticEval[0] === 'mate' && !staticEval[1]) return { moveRating: 'good', comment: COMMENTS.mate[commentNumber] }

    // good - start mate
    if (previousStaticEvals[0][0] !== 'mate' && staticEval[0] === 'mate' && winning) return { moveRating: 'good', comment: COMMENTS.mateIn[commentNumber] }

    // good - right move to mate
    if (previousStaticEvals[0][0] === 'mate' && staticEval[0] === 'mate' && keepMating(staticEvalAmount, getPreviousStaticEvalAmount(0), color) && winning) return { moveRating: 'good', comment: COMMENTS.mateIn[commentNumber] }

    // basic - delay mate
    if (previousStaticEvals[0][0] === 'mate' && staticEval[0] === 'mate' && !keepMating(staticEvalAmount, getPreviousStaticEvalAmount(0), color) && winning) return { moveRating: 'basic', comment: COMMENTS.delayMate[commentNumber] }

    // basic - advance mate
    if (previousStaticEvals[0][0] === 'mate' && staticEval[0] === 'mate' && advanceMate(staticEvalAmount, getPreviousStaticEvalAmount(0), color) && !winning) return { moveRating: 'basic', comment: COMMENTS.advanceMate[commentNumber] }

    // mistake - mate
    if (previousStaticEvals[0][0] === 'mate' && staticEval[0] !== 'mate' && previousWinig) return { moveRating: 'mistake', comment: COMMENTS.missMate[commentNumber] }

    // miss - gain advantage
    if (
        !previousMiss
        &&
        isNotMateRelated
        &&
        (previousMistake || getPreviousStandardRating(0) === 'blunder')
        &&
        (standardRating === "blunder" || evaluationDiff >= 0.8)
        &&
        (evaluationDiff <= getPreviousEvaluationDiff(0) + 0.5)
    ) return { moveRating: 'mistake', comment: COMMENTS.missAdvantage[commentNumber] }

    // mistake - lose advantage
    if (isNotMateRelated && standardRating === "basic" && evaluationDiff >= 1.2 && losingGeatAdvantage(staticEvalAmount, getPreviousStaticEvalAmount(0), color)) return { moveRating: 'mistake', comment: COMMENTS.loseAdvantage[commentNumber] }

    // mistake - give advantage
    if (isNotMateRelated && standardRating === "basic" && evaluationDiff >= 1.2 && givingGeatAdvantage(staticEvalAmount, getPreviousStaticEvalAmount(0), color)) return { moveRating: 'mistake', comment: COMMENTS.giveAdvantage[commentNumber] }

    // mistake - mate
    if (previousStaticEvals[0][0] !== 'mate' && staticEval[0] === 'mate' && !winning && (color === WHITE ? getPreviousStaticEvalAmount(0) <= -2 : getPreviousStaticEvalAmount(0) >= 2)) return { moveRating: 'mistake', comment: COMMENTS.gettingMated[commentNumber] }

    return { moveRating: standardRating, comment: COMMENTS[standardRating][commentNumber] }
}

interface CachedSearch {
    bestMove: square[],
    staticEval: string[],
    bestMoveCoronation?: PieceSymbol,
}

// Opening positions repeat across games. Keep the engine result for each
// position and depth so a new game does not search the same position again.
const searchCache = new Map<string, CachedSearch>()
const SEARCH_CACHE_LIMIT = 40000

async function analyze(program: Worker, fen: string, depth: number, signal: AbortSignal) {
    if (signal.aborted) throw new Error('cancelled')

    const key = `${depth}:${fen}`
    const cached = searchCache.get(key)
    if (cached) {
        return { bestMove: cached.bestMove, staticEval: cached.staticEval, bestMoveCoronation: cached.bestMoveCoronation }
    }

    program.postMessage(`position fen ${fen}`)

    try {
        const { bestMove, staticEval, coronation } = await getBestMove(program, depth, signal)
        const result: CachedSearch = { bestMove, staticEval, bestMoveCoronation: coronation }

        if (staticEval.length) {
            if (searchCache.size >= SEARCH_CACHE_LIMIT) {
                const oldest = searchCache.keys().next().value
                if (oldest !== undefined) searchCache.delete(oldest)
            }
            searchCache.set(key, result)
        }

        return result
    } catch {
        throw new Error('cancelled')
    }
}

export function isSacrifice(move: Move) {
    const looseAfter = getEnPrisePieces(new Chess(move.after), move.color)
    if (!looseAfter.length) return false

    const looseBefore = getEnPrisePieces(new Chess(move.before), move.color)
    const capturedValue = move.captured ? PIECE_VALUES[move.captured] : 0

    for (const piece of looseAfter) {
        const wasAlreadyLoose = looseBefore.some(before => before.square === piece.square && before.value >= piece.value)
        if (!wasAlreadyLoose && piece.value > capturedValue) return true
    }

    return false
}

function isForced(move: Move) {
    const chess = new Chess(move.before)

    return chess.moves().length === 1
}

function cleanStockfish(stockfish: Worker) {
    stockfish.postMessage("stop")
    stockfish.postMessage("ucinewgame")
}

async function waitTillReady(engine: Worker, signal?: AbortSignal) {
    return new Promise((resolve, reject) => {
        function cleanUp() {
            engine.removeEventListener('message', isReadyOk)
            signal?.removeEventListener('abort', handleAbort)
        }

        function isReadyOk(e: MessageEvent) {
            if (e.data === 'readyok') {
                cleanUp()
                resolve(true)
            }
        }

        function handleAbort() {
            cleanUp()
            reject(new Error('canceled'))
        }

        signal?.addEventListener('abort', handleAbort)

        engine.addEventListener('message', isReadyOk)
        engine.postMessage('isready')
    })
}

function clearPgn(pgn: string) {
    // remove comments
    return pgn.replace(/^%.*/gm, '')
}

export function moveToSan(move: square[], coronation: PieceSymbol | undefined, fen: string) {
    if (!move.length) return ""

    try {
        const chess = new Chess(fen)
        const moveObject = chess.move({ from: deformatSquare(move[0]), to: deformatSquare(move[1]), promotion: coronation })
        return moveObject.san
    } catch {
        return ""
    }
}

export function getCastle(san: string) {
    return san === 'O-O' ? 'k' : san === 'O-O-O' ? 'q' : undefined
}

export async function parseMove(stockfish: Worker, depth: number, move: Move, chess: Chess, previousStaticEvals: string[][], previousBestMoveSan: string | undefined, previousSacrifice: boolean, openings: openings, handleAbort: () => void, signal: AbortSignal): Promise<move> {
    if (signal.aborted) handleAbort()
    const movement: square[] = [move.from, move.to].map(square => {
        const { col, row } = formatSquare(square)

        return { col, row }
    })

    const fen = move.after
    chess.load(fen)

    const color = invertColor(move.color)
    const capture = move.captured
    const san = move.san

    const castle = getCastle(move.san)

    let sacrifice, staticEval: string[], bestMove: square[] | undefined, forced, bestMoveCoronation
    if (chess.isGameOver()) {
        // Checkmate is a win for the mover, while stalemate and other terminal
        // draws are level. Terminal positions have no move to search either.
        sacrifice = false
        staticEval = chess.isCheckmate() ? ["mate"] : ["cp", "0"]
        bestMove = undefined
        forced = false
        bestMoveCoronation = undefined
    } else {
        sacrifice = move.promotion ? false : isSacrifice(move)

        try {
            ({ staticEval, bestMove, bestMoveCoronation } = await analyze(stockfish, move.after, depth, signal))
        } catch {
            handleAbort()
            bestMove = undefined
            staticEval = []
            bestMoveCoronation = undefined
        }

        if (signal.aborted) handleAbort()
        forced = isForced(move)
    }

    const { moveRating, comment } = forced ? { moveRating: 'forced', comment: COMMENTS.forced[getRandomNumber(3)] } as { moveRating: moveRating, comment: string } : getMoveRating(staticEval, previousStaticEvals, previousBestMoveSan ?? "", move.san, move.after, move.color, sacrifice, previousSacrifice, openings, move)

    if (chess.isGameOver()) bestMove = undefined

    const bestMoveSan = bestMove ? moveToSan(bestMove, bestMoveCoronation, fen) : undefined

    const newPreviousStaticEval = [staticEval, ...previousStaticEvals]

    const whiteEval = staticEval[0] === 'mate'
        ? (staticEval[1] === undefined ? (move.color === 'w' ? 10 : -10) : null)
        : staticEval[1] === undefined ? null : Number(staticEval[1]) / 100 * (color === 'w' ? 1 : -1)
    const mateInWhite = staticEval[0] === 'mate' && staticEval[1] !== undefined ? Number(staticEval[1]) * (color === 'w' ? 1 : -1) : null

    return {
        color,
        capture,
        san,
        castle,
        moveRating,
        comment,
        bestMove,
        bestMoveSan,
        fen,
        sacrifice,
        movement,
        previousStaticEvals: newPreviousStaticEval,
        whiteEval,
        mateInWhite,
    }
}

export async function parsePosition(stockfish: Worker, chess: Chess, depth: number, signal: AbortSignal, handleAbort: () => void): Promise<move> {
    const fen = chess.fen()
    const color = chess.turn()

    let analyzeObject
    try {
        analyzeObject = await analyze(stockfish, fen, depth, signal)
    } catch {
        handleAbort()
        analyzeObject = { bestMove: [], staticEval: [] }
    }

    if (signal.aborted) handleAbort()

    const { bestMove, staticEval, bestMoveCoronation } = analyzeObject

    const bestMoveSan = moveToSan(bestMove, bestMoveCoronation, fen)

    const previousStaticEvals = [staticEval]

    const whiteEval = staticEval[0] === 'mate'
        ? null
        : staticEval[1] === undefined ? null : Number(staticEval[1]) / 100 * (color === 'w' ? 1 : -1)
    const mateInWhite = staticEval[0] === 'mate' && staticEval[1] !== undefined ? Number(staticEval[1]) * (color === 'w' ? 1 : -1) : null

    return {
        fen,
        bestMove,
        bestMoveSan,
        color,
        previousStaticEvals,
        whiteEval,
        mateInWhite,
    }
}

export function parsePGN(stockfish: Worker, rawPgn: string, depth: number, openings: openings, setProgress: (progress: number) => void, signal: AbortSignal, onMove?: (entry: move, index: number, total: number) => void): Promise<{ metadata: { time: number, players: players, result: result }, moves: move[] }> {
    return new Promise(async (resolve, reject) => {
        let settled = false

        function rejectOnce(error: Error) {
            if (settled) return
            settled = true
            reject(error)
        }

        function handleAbort() {
            signal.removeEventListener('abort', handleAbort)
            setProgress(0)
            rejectOnce(new Error('canceled'))
        }

        signal.addEventListener('abort', handleAbort)

        const chess = new Chess()

        const pgn = clearPgn(rawPgn)

        try {
            chess.loadPgn(pgn)
        } catch {
            rejectOnce(new Error('pgn'))
            return
        }

        const headers = chess.header()

        const players = getPlayers(headers)
        const time = getTime(headers)
        const result = getResult(headers, pgn)

        const history = chess.history({ verbose: true })

        const totalMoves = history.length
        let progress = 0

        const metadata = { players, time, result }

        const moves: move[] = []

        cleanStockfish(stockfish)
        try {
            await waitTillReady(stockfish, signal)
        } catch {
            handleAbort()
            return
        }

        if (signal.aborted) {
            handleAbort()
            return
        }

        let moveNumber = 0, previousBestMoveSan, previousSacrifice = false, previousStaticEvals: string[][] = []
        for (const move of history) {
            if (signal.aborted) {
                handleAbort()
                return
            }

            if (moveNumber === 0) {
                chess.load(move.before)
                const {
                    fen,
                    bestMove,
                    bestMoveSan,
                    color,
                    sacrifice,
                    previousStaticEvals: newPreviousStaticEvals,
                    whiteEval,
                    mateInWhite,
                } = await parsePosition(stockfish, chess, depth, signal, handleAbort)

                if (!newPreviousStaticEvals) return

                moves.push({
                    fen,
                    bestMove,
                    bestMoveSan,
                    color,
                    sacrifice,
                    previousStaticEvals: newPreviousStaticEvals,
                    whiteEval,
                    mateInWhite,
                })

                onMove?.(moves[moves.length - 1], moves.length - 1, totalMoves + 1)

                if (signal.aborted) {
                    handleAbort()
                    return
                }

                previousStaticEvals = newPreviousStaticEvals
                previousSacrifice = false
                previousBestMoveSan = bestMoveSan
            }

            const {
                fen,
                movement,
                bestMove,
                moveRating,
                comment,
                color,
                capture,
                castle,
                san,
                bestMoveSan,
                sacrifice,
                previousStaticEvals: newPreviousStaticEvals,
                whiteEval,
                mateInWhite,
            } = await parseMove(stockfish, depth, move, chess, previousStaticEvals, previousBestMoveSan, previousSacrifice, openings, handleAbort, signal)

            if (signal.aborted) {
                handleAbort()
                return
            }

            moves.push({
                fen,
                movement,
                bestMove,
                moveRating,
                comment,
                color,
                capture,
                castle,
                san,
                bestMoveSan,
                sacrifice,
                previousStaticEvals: newPreviousStaticEvals,
                whiteEval,
                mateInWhite,
            })

            onMove?.(moves[moves.length - 1], moves.length - 1, totalMoves + 1)

            if (!newPreviousStaticEvals || sacrifice === undefined) continue

            previousStaticEvals = newPreviousStaticEvals

            previousBestMoveSan = bestMoveSan

            moveNumber++
            previousSacrifice = sacrifice
    
            progress++
            setProgress((progress / totalMoves) * 100)
        }

        if (signal.aborted) {
            handleAbort()
            return
        }

        settled = true
        signal.removeEventListener('abort', handleAbort)
        resolve({ metadata, moves })
    })
}