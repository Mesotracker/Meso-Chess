import { players } from "@/context/analyze";
import { Chess, Color, KING, Move, PieceSymbol, Square } from "chess.js";
import { getAllowedDiscoveredAttacks, getAllowedForks, getEnPrisePieces, getTacticalMotifs, getWinningMajorCapture, PIECE_VALUES } from "./tactics";
import type { DiscoveredAttack, HangingMajor, TacticalMotifs, Target } from "./tactics";
import type { moveRating } from "./ratings";
import { boardAt, countLegalMoves, hasMateInOne, legalMoves } from "./fastBoard";
import { EXCELLENT_MAX_LOSS, INACCURACY_MAX_LOSS, MISTAKE_MAX_LOSS, ratingForLoss, winChance } from "./expectedPoints";
import { getAproxMemory, wasmSupported, wasmThreadsSupported } from "./wasmChecks";
import { cacheGet, cacheGetMany, cacheSet, cacheSetMany } from "./cache";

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
    // Set on report moves that got a second, larger search check.
    verified?: boolean,
    // True when the move delivered checkmate.
    checkmate?: boolean,
    // Expected points the move lost, from 0 to 1, measured between two searches
    // of the same size. Accuracy uses it so it always agrees with the label.
    pointsLost?: number,
}

export interface openings {
    [key: string]: string,
}

const START_BOOK_POSITION = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq -"

// The book stores full FENs with move counters, so transpositions have a
// different key. The first four fields describe the position itself.
function bookPositionKey(fen: string) {
    return fen.split(" ").slice(0, 4).join(" ")
}

const bookLookupCache = new WeakMap<openings, Map<string, string>>()

function getBookPositions(openings: openings) {
    const cached = bookLookupCache.get(openings)
    if (cached) return cached

    const positions = new Map<string, string>()
    for (const [fen, name] of Object.entries(openings)) {
        if (!fen || !name) continue
        positions.set(bookPositionKey(fen), name)
    }

    bookLookupCache.set(openings, positions)
    return positions
}

// A move is a book move only when the position before it is still in the book
// (or the game just started) and the move leads to another book position. A
// strange move that only lands in a known position is not a book move.
function bookMoveName(beforeFen: string, afterFen: string, openings: openings) {
    const positions = getBookPositions(openings)
    const name = positions.get(bookPositionKey(afterFen))
    if (!name) return undefined

    const before = bookPositionKey(beforeFen)
    if (before === START_BOOK_POSITION || positions.has(before)) return name

    return undefined
}

function isBookMove(beforeFen: string, afterFen: string, openings: openings) {
    return Boolean(bookMoveName(beforeFen, afterFen, openings))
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
    tricky: [
        "A tricky move. It is not the best move, but it is a hard one to answer.",
        "Not the engine's top choice, but a sacrifice or threat that gives your opponent a hard problem.",
        "A practical trick: the move is good or slightly inaccurate, but the right reply is hard to find.",
    ],
    best: [
        'This has been the best move in this position.',
        'This was the most optimal move you could play here.',
        'The most precise and effective move for this scenario.',
    ],
    excellent: [
        'This was not the absolute best move, but it is just as strong.',
        'A good move that fits the demands of the position perfectly. It is not the best though.',
        'A top-tier choice, even if not the single best move.',
    ],
    good: [
        'This is not among the best moves, but it is still acceptable.',
        'An acceptable move, but there were better options.',
        'This move works, but it misses stronger alternatives.',
    ],
    inaccuracy: [
        'This move causes you to lose some advantage.',
        'This move weakens your overall position.',
        'An avoidable slip that leads to a worse situation.',
    ],
    mistake: [
        'This move gives away a real part of your chances.',
        'A mistake. There was a clearly better move here.',
        'This move makes the game noticeably harder for you.',
    ],
    onlyMove: [
        'A great find. Every other move was clearly worse.',
        'This was the only good move in the position.',
        'You found the one move that holds everything together.',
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

export interface EngineSettings {
    threads: number,
    hash: number,
    isMobile: boolean,
}

export function getEngineSettings(): EngineSettings {
    const userAgent = navigator.userAgent
    // iPadOS reports a Mac user agent, so touch points mark an iPad too.
    const isMobile = /android|iphone|ipad|ipod/i.test(userAgent)
        || (/macintosh/i.test(userAgent) && (navigator.maxTouchPoints ?? 0) > 1)
    const cores = navigator.hardwareConcurrency ?? 1
    // Leave one core for the page so the interface stays smooth while the
    // engine searches. Many small threads also make phones hot and slow.
    const threads = Math.max(1, Math.min(cores > 1 ? cores - 1 : 1, isMobile ? 2 : 3))
    // Small node-limited searches do not need a big hash table. A smaller
    // table starts faster and uses less memory on low-end devices.
    const hash = Math.min(isMobile ? 32 : 64, Math.floor(getAproxMemory() / 8))

    return { threads, hash, isMobile }
}

// The main engine uses shared memory threads when the browser allows it. The
// review pool uses single-threaded engines so each position can run on its own
// core without needing special response headers.
export function createEngineWorker(allowThreads: boolean) {
    const basePath = process.env.NEXT_PUBLIC_BASE_PATH ?? ""
    // Stockfish 19 lite builds: the multi-threaded engine when the browser
    // allows shared memory, otherwise the single-threaded engine.
    const file = allowThreads && wasmThreadsSupported()
        ? "stockfish-19-lite.js"
        : "stockfish-19-lite-single.js"

    return new window.Worker(`${basePath}/engine/${file}`)
}

// Chess.com runs Game Review with a fixed number of nodes (positions the
// engine looks at) per move instead of a fixed depth. A node budget keeps the
// time per position predictable, even in sharp positions. The budget is kept
// low so a whole game review finishes fast and the page stays responsive.
const NODES_AT_DEPTH_12 = 30_000

export function nodeBudgetForDepth(depth: number) {
    const safeDepth = Number.isFinite(depth) ? Math.max(1, depth) : 12
    const budget = NODES_AT_DEPTH_12 * Math.pow(2, (safeDepth - 12) / 3)

    return Math.max(2000, Math.round(budget / 1000) * 1000)
}

// Opening book moves only need a light search for the evaluation graph and
// the best-move arrow. The Book label itself comes from the opening book.
export function bookNodeBudgetForDepth(depth: number) {
    return Math.max(4000, Math.round(nodeBudgetForDepth(depth) / 5 / 1000) * 1000)
}

// Report scans analyze many games at once, so they use a much smaller node
// budget per position. Quick (depth 8) stays light enough for mobile.
const REPORT_NODES_AT_DEPTH_8 = 600

export function reportNodeBudgetForDepth(depth: number, mobile = false) {
    const safeDepth = Number.isFinite(depth) ? Math.max(1, depth) : 8
    // Phones run many times slower per node than a laptop. Mobile uses a small
    // quick budget so a full report scan can finish on a phone. Key errors are
    // still re-checked with the verify budget below.
    const base = mobile ? 100 : REPORT_NODES_AT_DEPTH_8
    const budget = base * Math.pow(2, (safeDepth - 8) / 3)

    return Math.max(mobile ? 50 : 300, Math.round(budget / (mobile ? 50 : 100)) * (mobile ? 50 : 100))
}

export function reportBookNodeBudgetForDepth(depth: number, mobile = false) {
    // Book moves are not rated, but their position eval is the baseline for
    // the next rated move. Keep it closer to the full search so that boundary
    // does not add noise to accuracy and the game rating on quick scans.
    if (mobile) return Math.max(50, Math.round(reportNodeBudgetForDepth(depth, mobile) / 2 / 25) * 25)
    return Math.max(200, Math.round(reportNodeBudgetForDepth(depth, mobile) / 2 / 50) * 50)
}

// Puzzle sets use full move labels and best moves, but they do not need the
// large node budgets of a single-game review. They share the report scan
// budgets, so saved report searches can be used again in a puzzle set.
export function puzzleNodeBudgetForDepth(depth: number) {
    return reportNodeBudgetForDepth(depth)
}

export function puzzleBookNodeBudgetForDepth(depth: number) {
    return reportBookNodeBudgetForDepth(depth)
}

// A report search is very small, so a claimed brilliant is checked again with
// a larger budget before it is kept. This keeps shallow sacrifice blunders
// out of the brilliant count without slowing down normal moves. Only brilliant
// candidates are checked, so the extra work stays a small part of a scan.
const REPORT_VERIFY_NODES_AT_DEPTH_8 = 1_500

export function reportVerifyNodeBudgetForDepth(depth: number, mobile = false) {
    const safeDepth = Number.isFinite(depth) ? Math.max(1, depth) : 8
    const base = mobile ? 250 : REPORT_VERIFY_NODES_AT_DEPTH_8
    const budget = base * Math.pow(2, (safeDepth - 8) / 3)

    return Math.max(mobile ? 200 : 1000, Math.round(budget / (mobile ? 50 : 500)) * (mobile ? 50 : 500))
}

export function puzzleVerifyNodeBudgetForDepth(depth: number) {
    return reportVerifyNodeBudgetForDepth(depth)
}

// A game review searches deeper, but its key moves also get a second check
// with twice the nodes. The extra work only covers brilliants, sacrifices
// and key errors, so most moves keep the fast budget.
function reviewVerifyNodeBudgetForDepth(depth: number) {
    return Math.max(2000, Math.round((nodeBudgetForDepth(depth) * 2) / 1000) * 1000)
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

export async function prepareStockfish(stockfish: Worker, threads: number, hash: number, signal?: AbortSignal) {
    await waitTillReady(stockfish, signal)

    if (signal?.aborted) throw new Error('canceled')

    stockfish.postMessage("uci")
    stockfish.postMessage(`setoption name Threads value ${threads}`)
    await setHashValue(stockfish, hash)
    // Wait for the options to be applied before the first search starts.
    await waitTillReady(stockfish, signal)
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

// Only the score and the best move are needed from engine output. Matching
// those two fields directly is much cheaper than splitting every long info
// line (depth, nodes, PV moves) while a review runs.
const SCORE_PATTERN = /\bscore (cp|mate) (-?\d+)/

function parseBestMoveLine(line: string) {
    const move = line.split(/\s+/)[1]
    if (!move || move === '(none)') return { }

    const movement = [move.slice(0, 2), move.slice(2, 4)].map(square => {
        const { col, row } = formatSquare(square)

        return { col, row }
    })

    const coronation = move[4] as PieceSymbol | undefined

    return { movement, coronation }
}

async function getBestMove(program: Worker, nodes: number, signal: AbortSignal): Promise<{ bestMove: square[], coronation?: PieceSymbol, staticEval: string[] }> {
    program.postMessage(`go nodes ${nodes}`)

    let staticEval: string[] = ["cp", "0"]
    return new Promise((resolve, reject) => {
        function cleanUp() {
            program.removeEventListener('message', readMessage)
            signal?.removeEventListener('abort', handleAbort)
        }

        function readMessage(e: MessageEvent) {
            const data = e.data
            if (typeof data !== "string") return

            const lines = data.indexOf("\n") >= 0 ? data.split("\n") : [data]

            for (const rawLine of lines) {
                const line = rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine

                if (line.startsWith("info")) {
                    const match = SCORE_PATTERN.exec(line)
                    if (match) staticEval = [match[1], match[2]]
                    continue
                }

                if (!line.startsWith("bestmove")) continue

                const { movement: bestMove, coronation } = parseBestMoveLine(line)

                // Terminal positions have no legal move, so Stockfish answers
                // "bestmove (none)". Resolve instead of waiting forever.
                if (!bestMove) {
                    cleanUp()
                    resolve({ bestMove: [], coronation: undefined, staticEval })
                    return
                }

                cleanUp()
                resolve({ bestMove, coronation, staticEval })
                return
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

// White material minus black material from the pieces on the board.
export function materialForWhite(fen: string) {
    let balance = 0

    for (const char of fen.split(' ')[0]) {
        const type = char.toLowerCase()
        if (type === 'k' || !(type in PIECE_VALUES)) continue
        const value = PIECE_VALUES[type as PieceSymbol]
        balance += char === type ? -value : value
    }

    return balance
}

function materialBalance(fen: string, color: Color) {
    const balance = materialForWhite(fen)
    return color === 'w' ? balance : -balance
}

// A brilliant follows the Chess.com rule: a good piece sacrifice that is the
// best or nearly the best move, does not leave the player in a bad position,
// and does not come from a position that is already completely winning. A
// quiet sacrifice counts too. "Nearly best" is the Excellent limit.
const BRILLIANT_MIN_EVAL = -0.8
const BRILLIANT_MAX_EVAL_BEFORE = 8
const BRILLIANT_MAX_MATERIAL_BEFORE = 8
// Report scans use a 600-node search, which is too small to know the best
// move. A sacrifice only needs to pass these wider limits to get a second
// check with the larger verification search.
const BRILLIANT_CANDIDATE_MIN_EVAL = -1.5
const BRILLIANT_CANDIDATE_MAX_EVAL_BEFORE = 7
// A great move changes the course of the game after an opponent error, or is
// the only move that keeps the result. Every other move must lose at least a
// mistake's worth of expected points.
const GREAT_MIN_OPPONENT_ERROR = INACCURACY_MAX_LOSS
const GREAT_MIN_SWING = 0.15
const GREAT_MIN_POINTS_AFTER = 0.45
const GREAT_MAX_POINTS_BEFORE = 0.8
const ONLY_MOVE_MIN_GAP = 0.15
const ONLY_MOVE_MAX_POINTS = 0.92
// A miss lets the opponent off after an error. The move gives the gain back
// but does not end up clearly worse than before that error. Anything worse is
// a mistake or a blunder of its own.
const MISS_MAX_NET_LOSS = 0.05
function isBrilliantRating(rating: moveRating) {
    return rating === 'genius' || rating === 'tacticalBrilliant' || rating === 'terminalBrilliant'
}

// Score from the mover's point of view for brilliant checks. Mate scores keep
// their distance, so a move that makes a forced mate slower does not look like
// a gain. Closer mates score higher (for example, mate in 2 is 98).
function brilliantScoreForMover(score: string[], sideToMove: Color, mover: Color) {
    if (!score || score[1] === undefined) {
        if (score?.[0] === 'mate') return sideToMove === mover ? 100 : -100
        return 0
    }

    if (score[0] === 'mate') {
        const mateIn = Number(score[1])
        if (!Number.isFinite(mateIn)) return 0

        const mateForMover = sideToMove === mover ? mateIn > 0 : mateIn < 0
        const distance = Math.min(Math.abs(mateIn), 99)
        return mateForMover ? 100 - distance : -(100 - distance)
    }

    const pawns = Number(score[1]) / 100
    if (!Number.isFinite(pawns)) return 0

    return sideToMove === mover ? pawns : -pawns
}

interface MoveRatingInput {
    // Engine score after the move, from the opponent's point of view.
    staticEval: string[],
    // Scores before the move and before the opponent's last move, newest first.
    previousStaticEvals: string[][],
    isBest: boolean,
    // null means "not checked yet": report scans only look for a sacrifice
    // when the move could be a brilliant.
    sacrifice: boolean | null,
    openings: openings,
    move: Move,
    lite: boolean,
    previousMove?: Move,
    previousBestMove?: square[],
    previousBestMoveSan?: string,
}

interface MoveRatingResult {
    moveRating: moveRating,
    comment: string,
    pointsLost: number,
}

function mateDistance(score: string[] | undefined, forMover: boolean) {
    if (!score || score[0] !== 'mate' || score[1] === undefined) return null
    const mateIn = Number(score[1])
    if (!Number.isFinite(mateIn) || mateIn === 0) return null
    return forMover ? mateIn : -mateIn
}

// Expected points for the mover. Chess.com counts a forced mate as a sure win.
function pointsForMover(score: string[], sideToMove: Color, mover: Color) {
    const mateIn = mateDistance(score, sideToMove === mover)
    if (mateIn !== null) return mateIn > 0 ? 1 : 0
    return winChance(scoreForMover(score, sideToMove, mover))
}

// Rates one move the way Chess.com does: expected points lost decide the basic
// label, and a few special rules add Brilliant, Great, Miss and Tricky. A book,
// forced or best move loses nothing, which keeps search noise out.
function getMoveRating(input: MoveRatingInput): MoveRatingResult {
    const { staticEval, previousStaticEvals, isBest, openings, move: chessMove, lite, previousMove, previousBestMove, previousBestMoveSan } = input

    const mover = chessMove.color
    const opponent = invertColor(mover)
    const commentNumber = getRandomNumber(3)
    const before = previousStaticEvals[0] ?? []
    const beforeOpponent = previousStaticEvals[1]

    let pointsLost = 0

    function rate(moveRating: moveRating, comment: string | (() => string)): MoveRatingResult {
        return { moveRating, comment: lite ? "" : typeof comment === "string" ? comment : comment(), pointsLost }
    }

    let sacrificeValue = input.sacrifice
    function isSacrificeMove() {
        if (sacrificeValue === null) sacrificeValue = chessMove.promotion ? false : isSacrifice(chessMove, previousMove)
        return sacrificeValue
    }

    // checkmate - delivering mate is always the best move
    if (staticEval[0] === 'mate' && staticEval[1] === undefined) return rate('best', COMMENTS.mate[commentNumber])

    // book
    const openingName = bookMoveName(chessMove.before, chessMove.after, openings)
    if (openingName) return { moveRating: 'book', comment: openingName, pointsLost }

    const mateBefore = mateDistance(before, true)
    const mateAfter = mateDistance(staticEval, false)
    const mateRelated = mateBefore !== null || mateAfter !== null
    const hadMate = mateBefore !== null && mateBefore > 0
    const hasMate = mateAfter !== null && mateAfter > 0
    const wasGettingMated = mateBefore !== null && mateBefore < 0
    const gettingMated = mateAfter !== null && mateAfter < 0

    const pointsBefore = pointsForMover(before, mover, mover)
    const pointsAfter = pointsForMover(staticEval, opponent, mover)
    pointsLost = isBest ? 0 : Math.max(0, pointsBefore - pointsAfter)
    const nearBest = pointsLost <= EXCELLENT_MAX_LOSS

    // Points before the opponent's last move show if that move was an error.
    const pointsBeforeOpponent = beforeOpponent?.[1] !== undefined ? pointsForMover(beforeOpponent, opponent, mover) : pointsBefore
    const opponentError = pointsBefore - pointsBeforeOpponent

    // terminal brilliant - a sound sacrifice that starts a forced mate or
    // shortens one. A sacrifice that makes the mate slower is not brilliant.
    if (hasMate && (!hadMate || (mateAfter as number) < (mateBefore as number)) && isSacrificeMove()) {
        return rate('terminalBrilliant', COMMENTS.terminalBrilliant[commentNumber])
    }

    // brilliant - a sound sacrifice from a position that is not already won
    if (
        !mateRelated
        && nearBest
        && scoreForMover(staticEval, opponent, mover) >= BRILLIANT_MIN_EVAL
        && scoreForMover(before, mover, mover) < BRILLIANT_MAX_EVAL_BEFORE
        && materialBalance(chessMove.before, mover) < BRILLIANT_MAX_MATERIAL_BEFORE
        && isSacrificeMove()
    ) {
        const motifs = getTacticalMotifs(chessMove)

        if (motifs.forks.length >= 2) return rate('tacticalBrilliant', COMMENTS.tacticalBrilliant[commentNumber])

        return rate('genius', () => {
            const extra = describeExtra(motifs)
            return extra ? `You found a sound sacrifice. ${extra}` : COMMENTS.genius[commentNumber]
        })
    }

    // great - the move punished the opponent's mistake and changed the course
    // of the game, for example losing to equal or equal to winning.
    if (
        nearBest
        && !mateRelated
        && opponentError >= GREAT_MIN_OPPONENT_ERROR
        && pointsAfter - pointsBeforeOpponent >= GREAT_MIN_SWING
        && pointsBeforeOpponent < GREAT_MAX_POINTS_BEFORE
        && pointsAfter >= GREAT_MIN_POINTS_AFTER
        && !isSimpleRecapture(chessMove, previousMove)
    ) return rate('great', () => getGreatComment(commentNumber, getTacticalMotifs(chessMove)))

    // best - the engine's first choice, whatever the score says
    if (isBest) {
        if (hasMate) return rate('best', COMMENTS.mateIn[commentNumber])

        const motifs = getTacticalMotifs(chessMove)
        if (motifs.forks.length >= 2 || motifs.pins.length || motifs.skewers.length) {
            return rate('tactical', () => getTacticalComment(commentNumber, motifs))
        }

        return rate('best', () => getBestComment(commentNumber, motifs))
    }

    // Moves inside a forced mate. The result does not change, so only the
    // length of the mate separates them.
    if (hadMate && hasMate) {
        const slower = (mateAfter as number) >= (mateBefore as number)
        return slower ? rate('good', COMMENTS.delayMate[commentNumber]) : rate('excellent', COMMENTS.mateIn[commentNumber])
    }
    if (hasMate) return rate('excellent', COMMENTS.mateIn[commentNumber])
    if (wasGettingMated && gettingMated) {
        // Both counts are negative. A smaller distance means a faster loss.
        const faster = Math.abs(mateAfter as number) < Math.abs(mateBefore as number) - 1
        return faster ? rate('good', COMMENTS.advanceMate[commentNumber]) : rate('excellent', COMMENTS.excellent[commentNumber])
    }

    // miss - the opponent just made an error, or a forced mate was there, and
    // this move does not use the chance
    if (
        pointsLost > INACCURACY_MAX_LOSS
        && !gettingMated
        && opponentError >= GREAT_MIN_OPPONENT_ERROR
        && pointsBeforeOpponent - pointsAfter <= MISS_MAX_NET_LOSS
    ) return rate('miss', hadMate ? COMMENTS.missMate[commentNumber] : COMMENTS.missAdvantage[commentNumber])

    // critical - a blunder with a concrete refutation: a forced mate, a queen
    // or rook that can be taken, a fork or a discovered attack
    if (pointsLost > MISTAKE_MAX_LOSS) {
        if (gettingMated) return rate('critical', hadMate ? COMMENTS.critical[commentNumber] : COMMENTS.gettingMated[commentNumber])

        const hangingMajor = getWinningMajorCapture(chessMove.after, mover)
        let allowedFork: ReturnType<typeof getAllowedForks>[number] | undefined
        let allowedDiscovery: ReturnType<typeof getAllowedDiscoveredAttacks>[number] | undefined

        // Fork and discovered-attack scans enumerate every legal move. Report
        // scans skip them to stay fast, so only a hanging major still counts.
        if (!lite && !hangingMajor) {
            const allowedForks = getAllowedForks(chessMove.after)
            allowedFork = allowedForks.find(fork => fork.targets.some(target => target.type === KING || target.value >= 5))
                ?? (allowedForks.length >= 2 ? allowedForks[0] : undefined)
            if (!allowedFork) allowedDiscovery = getAllowedDiscoveredAttacks(chessMove.after)[0]
        }

        if (hangingMajor || allowedFork || allowedDiscovery) {
            return rate('critical', () => getCriticalComment(commentNumber, hangingMajor, allowedFork, allowedDiscovery))
        }
    }

    // tricky - a Good move or an Inaccuracy that puts the opponent in a hard
    // spot, like Chess.com: a sacrifice or tactical threat such as a fork or
    // mate threat. The best move must not make the same kind of threat, and
    // retreats and simple recaptures do not count.
    if (
        !mateRelated
        && pointsLost > EXCELLENT_MAX_LOSS
        && pointsLost <= INACCURACY_MAX_LOSS
        && !isRetreat(chessMove)
        && !isSimpleRecapture(chessMove, previousMove)
    ) {
        const threatKinds = getMoveThreatKinds(chessMove, isSacrificeMove())

        if (threatKinds.size) {
            const bestMove = lite
                ? findBestMoveBySquares(chessMove.before, previousBestMove)
                : findBestMoveBySan(chessMove.before, previousBestMoveSan)
            const bestKinds = bestMove ? getMoveThreatKinds(bestMove) : new Set<ThreatKind>()

            if (!Array.from(threatKinds).some(kind => bestKinds.has(kind))) return rate('tricky', COMMENTS.tricky[commentNumber])
        }
    }

    const standardRating = ratingForLoss(pointsLost)

    return rate(standardRating, () => {
        if (hadMate) return COMMENTS.missMate[commentNumber]
        if (gettingMated) return COMMENTS.gettingMated[commentNumber]
        if (standardRating === 'mistake' || standardRating === 'blunder') {
            if (pointsBefore >= 0.67 && pointsAfter < 0.67) return COMMENTS.loseAdvantage[commentNumber]
            if (pointsBefore >= 0.4 && pointsAfter < 0.33) return COMMENTS.giveAdvantage[commentNumber]
        }
        return COMMENTS[standardRating][commentNumber]
    })
}

interface CachedSearch {
    bestMove: square[],
    staticEval: string[],
    bestMoveCoronation?: PieceSymbol,
}

// Positions repeat inside a game, in the opening and across games. The memory
// cache answers at once and IndexedDB keeps the results across reloads.
const POSITION_CACHE_VERSION = 2

function positionCacheKey(fen: string, nodes: number) {
    return `position-search:v${POSITION_CACHE_VERSION}:${nodes}:${fen}`
}

function isCachedSearch(value: unknown): value is CachedSearch {
    if (!value || typeof value !== "object") return false

    const candidate = value as Partial<CachedSearch>
    return Array.isArray(candidate.bestMove) && Array.isArray(candidate.staticEval)
}

async function analyze(program: Worker, fen: string, depth: number, signal: AbortSignal, book = false) {
    if (signal.aborted) throw new Error('cancelled')

    const nodes = book ? bookNodeBudgetForDepth(depth) : nodeBudgetForDepth(depth)
    const key = positionCacheKey(fen, nodes)
    const cached = await cacheGet<CachedSearch>(key)

    if (signal.aborted) throw new Error('cancelled')

    if (isCachedSearch(cached)) {
        return { bestMove: cached.bestMove, staticEval: cached.staticEval, bestMoveCoronation: cached.bestMoveCoronation }
    }

    program.postMessage(`position fen ${fen}`)

    try {
        const { bestMove, staticEval, coronation } = await getBestMove(program, nodes, signal)
        const result: CachedSearch = { bestMove, staticEval, bestMoveCoronation: coronation }

        if (staticEval.length) void cacheSet(key, result)

        return result
    } catch {
        throw new Error('cancelled')
    }
}

// The least material a move has to offer to count as a sacrifice: a piece for
// a pawn, or a rook for a minor piece.
const SACRIFICE_MIN_COST = 2

export function isSacrifice(move: Move, previousMove?: Move) {
    // A king cannot be a sacrifice. A king move that leaves another piece
    // hanging is not a sacrifice, even when the king captures something.
    if (move.piece === 'k') return false

    const after = boardAt(move.after)
    let loose = getEnPrisePieces(after, move.color)
    if (!loose.length) return false

    // A piece that was already on offer before the opponent's last move is an
    // old sacrifice that was not taken. A piece the opponent has just attacked,
    // or could not take because of a check, still counts. This catches ...Be6!!
    // in Byrne-Fischer, which ignores an attack on the queen.
    if (previousMove) {
        const earlier = boardAt(previousMove.before)
        const oldOffers = new Set(getEnPrisePieces(earlier, move.color).map(piece => piece.square))
        const couldTake = new Set(oldOffers.size ? legalMoves(earlier).map(reply => reply.to) : [])
        loose = loose.filter(piece => piece.square === move.to || !oldOffers.has(piece.square) || !couldTake.has(piece.square))
        if (!loose.length) return false
    }

    const offered = new Set(loose.map(piece => piece.square))
    const taken = move.captured ? PIECE_VALUES[move.captured] : 0

    // Only legal captures count, so a pinned attacker is no threat. A move
    // that lets the opponent win a piece at once is a sacrifice even when the
    // mover can win part of it back on the next move, as in a combination like
    // Morphy's 13.Rxd7!!. The soundness checks decide if the offer is good.
    return legalMoves(after).some(capture => {
        if (!capture.captured || !offered.has(capture.to)) return false

        const lost = PIECE_VALUES[capture.captured] - taken
        return lost >= SACRIFICE_MIN_COST
    })
}

function isForced(move: Move) {
    return countLegalMoves(boardAt(move.before)) === 1
}

// Chess.com's Tricky label: a Good move or an Inaccuracy that puts the
// opponent in a hard spot. It is a sacrifice or a tactical threat, and the
// best move is not the same kind of threat. Retreats and simple recaptures
// do not count. Chess.com also checks whether players at your rating would
// play the move; this engine uses one rule for all ratings.
export type ThreatKind = 'sacrifice' | 'fork' | 'pin' | 'skewer' | 'discovery' | 'mateThreat'

// Moving a piece toward your own first rank is a retreat.
export function isRetreat(move: Move) {
    if (move.piece === 'p') return false

    const from = formatSquare(move.from)
    const to = formatSquare(move.to)

    return move.color === 'w' ? to.row < from.row : to.row > from.row
}

// Taking back on the square where the opponent just captured.
function isSimpleRecapture(move: Move, previousMove?: Move) {
    return Boolean(previousMove?.captured && move.captured && previousMove.to === move.to)
}

// If the opponent did nothing, would the mover have mate in one? Give the turn
// back to the mover and clear en passant, then look for a mate.
function threatensMateInOne(move: Move) {
    // The opponent has to answer a check, so there is no free second move.
    if (boardAt(move.after).isCheck()) return false

    const fields = move.after.split(' ')

    return hasMateInOne(boardAt([fields[0], move.color, fields[2], '-', '0', '1'].join(' ')))
}

export function getMoveThreatKinds(move: Move, sacrifice?: boolean): Set<ThreatKind> {
    const kinds = new Set<ThreatKind>()
    const motifs = getTacticalMotifs(move)

    if (motifs.forks.length >= 2) kinds.add('fork')
    if (motifs.pins.length) kinds.add('pin')
    if (motifs.skewers.length) kinds.add('skewer')
    if (motifs.discovered.length) kinds.add('discovery')
    if (sacrifice ?? isSacrifice(move)) kinds.add('sacrifice')
    if (threatensMateInOne(move)) kinds.add('mateThreat')

    return kinds
}

function findBestMoveBySan(fen: string, san: string | undefined): Move | undefined {
    if (!san) return undefined

    try {
        return new Chess(fen).moves({ verbose: true }).find(candidate => candidate.san === san)
    } catch {
        return undefined
    }
}

function findBestMoveBySquares(fen: string, best: square[] | undefined): Move | undefined {
    if (!best || best.length < 2) return undefined

    try {
        const from = deformatSquare(best[0])
        const to = deformatSquare(best[1])
        return new Chess(fen).moves({ verbose: true }).find(candidate => candidate.from === from && candidate.to === to)
    } catch {
        return undefined
    }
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

function isBestBySquares(move: Move, best: square[] | undefined) {
    if (!best || best.length < 2) return false

    const from = formatSquare(move.from)
    const to = formatSquare(move.to)

    return best[0].row === from.row && best[0].col === from.col
        && best[1].row === to.row && best[1].col === to.col
}

// Evaluation fields for a move entry from a search score. The stored color is
// the side to move after the move, so the mover is the other side.
function evalValuesFromSearch(staticEval: string[], sideToMoveAfter: Color) {
    const mover = invertColor(sideToMoveAfter)
    const whiteEval = staticEval[0] === 'mate'
        ? (staticEval[1] === undefined ? (mover === 'w' ? 10 : -10) : null)
        : staticEval[1] === undefined ? null : Number(staticEval[1]) / 100 * (sideToMoveAfter === 'w' ? 1 : -1)
    const mateInWhite = staticEval[0] === 'mate' && staticEval[1] !== undefined ? Number(staticEval[1]) * (sideToMoveAfter === 'w' ? 1 : -1) : null

    return { whiteEval, mateInWhite }
}

// Turn a searched position into the move entry the review uses. This runs in
// game order after the engine searches, so ratings still compare each move
// with the positions before it. Lite mode skips comments and arrow helpers
// for fast report scans; it keeps the ratings, evaluations and SANs.
function finalizeMove(move: Move, search: CachedSearch | null, previousStaticEvals: string[][], previousBestMoveSan: string | undefined, openings: openings, terminal: boolean, lite: boolean, litePreviousBestMove?: square[], previousMove?: Move): move {
    const movement: square[] = [move.from, move.to].map(square => {
        const { col, row } = formatSquare(square)

        return { col, row }
    })

    const fen = move.after
    const color = invertColor(move.color)
    const capture = move.captured
    const san = move.san
    const castle = getCastle(move.san)

    let sacrifice: boolean
    let staticEval: string[]
    let bestMove: square[] | undefined
    let forced: boolean
    let bestMoveCoronation: PieceSymbol | undefined

    if (terminal) {
        // Checkmate is a win for the mover, while stalemate and other terminal
        // draws are level. Terminal positions have no move to search either.
        const board = new Chess(fen)
        sacrifice = false
        staticEval = board.isCheckmate() ? ["mate"] : ["cp", "0"]
        bestMove = undefined
        forced = false
        bestMoveCoronation = undefined
    } else {
        sacrifice = lite ? false : (move.promotion ? false : isSacrifice(move, previousMove))
        staticEval = search?.staticEval ?? []
        bestMove = search?.bestMove?.length ? search.bestMove : undefined
        bestMoveCoronation = search?.bestMoveCoronation
        forced = isForced(move)
    }

    const bestMoveSan = !lite && bestMove ? moveToSan(bestMove, bestMoveCoronation, fen) : undefined
    let isBest = false

    if (lite) {
        // Compare coordinates with the best move of the position before this
        // move instead of converting it to SAN with a new board.
        isBest = isBestBySquares(move, litePreviousBestMove)
    } else {
        isBest = Boolean(previousBestMoveSan && move.san && previousBestMoveSan === move.san)
    }

    const { moveRating, comment, pointsLost }: MoveRatingResult = forced
        ? { moveRating: 'forced', comment: lite ? "" : COMMENTS.forced[getRandomNumber(3)], pointsLost: 0 }
        : getMoveRating({
            staticEval,
            previousStaticEvals,
            isBest,
            sacrifice: lite && !terminal ? null : sacrifice,
            openings,
            move,
            lite,
            previousMove,
            previousBestMove: litePreviousBestMove,
            previousBestMoveSan,
        })

    if (terminal) bestMove = undefined

    // Only the last four evaluations are used for move ratings. Keeping the
    // list short stops long games from storing a quadratic amount of data in
    // memory and in the review cache.
    const newPreviousStaticEval = [staticEval, ...previousStaticEvals].slice(0, 4)

    const { whiteEval, mateInWhite } = evalValuesFromSearch(staticEval, color)

    return {
        color,
        capture,
        san,
        castle,
        moveRating,
        comment: lite ? "" : comment,
        bestMove: lite ? undefined : bestMove,
        bestMoveSan,
        fen,
        sacrifice,
        movement,
        previousStaticEvals: newPreviousStaticEval,
        whiteEval,
        mateInWhite,
        checkmate: terminal && staticEval[0] === 'mate',
        pointsLost,
    }
}

export async function parseMove(stockfish: Worker, depth: number, move: Move, chess: Chess, previousStaticEvals: string[][], previousBestMoveSan: string | undefined, openings: openings, handleAbort: () => void, signal: AbortSignal): Promise<move> {
    if (signal.aborted) handleAbort()

    const board = new Chess(move.after)
    const terminal = board.isGameOver()
    let search: CachedSearch | null = null

    if (!terminal) {
        try {
            search = await analyze(stockfish, move.after, depth, signal, isBookMove(move.before, move.after, openings))
        } catch {
            handleAbort()
            search = { bestMove: [], staticEval: [] }
        }

        if (signal.aborted) handleAbort()
    }

    return finalizeMove(move, search, previousStaticEvals, previousBestMoveSan, openings, terminal, false)
}

function startMoveFromSearch(fen: string, color: Color, search: CachedSearch, lite = false): move {
    const { bestMove, staticEval, bestMoveCoronation } = search

    const bestMoveSan = lite ? undefined : moveToSan(bestMove, bestMoveCoronation, fen)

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

export async function parsePosition(stockfish: Worker, chess: Chess, depth: number, signal: AbortSignal, handleAbort: () => void): Promise<move> {
    const fen = chess.fen()
    const color = chess.turn()

    let search: CachedSearch
    try {
        search = await analyze(stockfish, fen, depth, signal)
    } catch {
        handleAbort()
        search = { bestMove: [], staticEval: [] }
    }

    if (signal.aborted) handleAbort()

    return startMoveFromSearch(fen, color, search)
}

export interface ReviewWorkerPool {
    workers: Worker[],
    close: () => void,
}

// Every search runs alone on one core, so a desktop with many cores finishes a
// scan faster with more workers. The lite engine and its small hash table use
// little memory for each one.
export const MAX_POOL_WORKERS = 8

// Helper workers take a moment to load the engine. Keep them warm
// for a short time so a later review in the same session starts at once.
const WARM_POOL_MS = 120_000
let warmHelpers: Worker[] = []
let warmCleanup: ReturnType<typeof setTimeout> | undefined

function clearWarmCleanup() {
    if (warmCleanup) clearTimeout(warmCleanup)
    warmCleanup = undefined
}

function terminateWorker(worker: Worker) {
    try {
        worker.postMessage("stop")
        worker.terminate()
    } catch {
        // The worker may already be gone.
    }
}

function scheduleWarmCleanup() {
    clearWarmCleanup()

    warmCleanup = setTimeout(() => {
        for (const worker of warmHelpers) terminateWorker(worker)
        warmHelpers = []
        warmCleanup = undefined
    }, WARM_POOL_MS)
}

function checkWorkerReady(worker: Worker, timeoutMs = 2000): Promise<boolean> {
    return new Promise(resolve => {
        let settled = false

        const finish = (ok: boolean) => {
            if (settled) return
            settled = true
            clearTimeout(timer)
            worker.removeEventListener("message", onMessage)
            worker.removeEventListener("error", onError)
            resolve(ok)
        }

        const onMessage = (event: MessageEvent) => {
            if (event.data === "readyok") finish(true)
        }
        const onError = () => finish(false)
        const timer = setTimeout(() => finish(false), timeoutMs)

        worker.addEventListener("message", onMessage)
        worker.addEventListener("error", onError)
        worker.postMessage("isready")
    })
}

// Game review positions do not depend on each other, so they can run at the
// same time on a few single-threaded engines. This scales close to linearly
// with the number of workers, unlike adding threads to one search.
export async function createReviewPool(primary: Worker, settings: EngineSettings, signal?: AbortSignal, poolLimit?: number, preferWorkers = false): Promise<ReviewWorkerPool> {
    const cores = navigator.hardwareConcurrency ?? 2
    const deviceMemory = (navigator as Navigator & { deviceMemory?: number }).deviceMemory

    let poolSize = settings.isMobile
        ? Math.min(2, Math.max(1, cores))
        : cores <= 1 ? 1 : Math.min(MAX_POOL_WORKERS, Math.max(2, cores - 1))

    if (typeof poolLimit === "number" && poolLimit > 0) {
        poolSize = Math.min(Math.max(1, Math.floor(poolLimit)), Math.max(1, cores))
    }

    if (typeof deviceMemory === "number") {
        if (deviceMemory <= 2) poolSize = Math.min(poolSize, 1)
        else if (deviceMemory <= 4) poolSize = Math.min(poolSize, 2)
    }

    if (!wasmSupported()) poolSize = 1
    if (poolSize <= 1) return { workers: [primary], close: () => { } }

    // A game review or a batch scan runs many small node-limited searches.
    // Separate single-threaded workers run several positions at once and
    // avoid thread sync cost on every search, so those callers pass
    // preferWorkers. Only callers that search one position keep the plain
    // multi-threaded engine.
    if (wasmThreadsSupported() && !preferWorkers) return { workers: [primary], close: () => { } }

    const helperHash = settings.isMobile ? 16 : 32
    const helperCount = poolSize - 1

    const taken = warmHelpers.splice(0, helperCount)
    if (!warmHelpers.length) clearWarmCleanup()

    const checks = await Promise.all(taken.map(worker => checkWorkerReady(worker)))
    const reused: Worker[] = []

    for (let i = 0; i < taken.length; i++) {
        if (checks[i]) reused.push(taken[i])
        else terminateWorker(taken[i])
    }

    const missing = Math.max(0, helperCount - reused.length)

    const attempts = await Promise.all(Array.from({ length: missing }, async () => {
        if (signal?.aborted) return null

        let worker: Worker | null = null

        try {
            worker = createEngineWorker(false)
            await prepareStockfish(worker, 1, helperHash, signal)

            if (signal?.aborted) {
                worker.postMessage("stop")
                worker.terminate()
                return null
            }

            return worker
        } catch {
            try {
                worker?.postMessage("stop")
                worker?.terminate()
            } catch {
                // The worker may not have started.
            }
            return null
        }
    }))

    const created = attempts.filter((worker): worker is Worker => worker !== null)
    const helpers = [...reused, ...created]

    const terminateHelpers = () => {
        for (const worker of helpers) terminateWorker(worker)
    }

    if (signal?.aborted) {
        terminateHelpers()
        throw new Error("canceled")
    }

    if (!helpers.length) return { workers: [primary], close: () => { } }

    try {
        // The primary engine runs as one single-threaded pool worker while the
        // review runs. Its normal thread count comes back when the pool closes.
        primary.postMessage("setoption name Threads value 1")
        await waitTillReady(primary, signal)
    } catch (error) {
        terminateHelpers()
        try {
            primary.postMessage("stop")
            primary.postMessage(`setoption name Threads value ${settings.threads}`)
        } catch {
            // The primary worker may already be gone.
        }
        throw error
    }

    let closed = false

    const close = () => {
        if (closed) return
        closed = true

        for (const worker of helpers) {
            try {
                worker.postMessage("stop")
                worker.postMessage("ucinewgame")
            } catch {
                // The worker may already be gone.
            }
        }

        warmHelpers.push(...helpers)
        while (warmHelpers.length > MAX_POOL_WORKERS) {
            const extra = warmHelpers.shift()
            if (extra) terminateWorker(extra)
        }
        scheduleWarmCleanup()

        try {
            primary.postMessage("stop")
            primary.postMessage(`setoption name Threads value ${settings.threads}`)
            primary.postMessage("ucinewgame")
            primary.postMessage("isready")
        } catch {
            // The page may be closing.
        }
    }

    return { workers: [primary, ...helpers], close }
}

// A move of the side a lite scan does not report on. Only its evaluation is
// needed, as the starting point for the next move.
function evalOnlyMove(move: Move, search: CachedSearch | null, previousStaticEvals: string[][], terminal: boolean): move {
    const color = invertColor(move.color)
    const staticEval = terminal ? (boardAt(move.after).isCheckmate() ? ["mate"] : ["cp", "0"]) : search?.staticEval ?? []

    return {
        color,
        san: move.san,
        capture: move.captured,
        fen: move.after,
        previousStaticEvals: [staticEval, ...previousStaticEvals].slice(0, 4),
        checkmate: terminal && staticEval[0] === 'mate',
        ...evalValuesFromSearch(staticEval, color),
    }
}

function replaceLatestEval(entry: move, staticEval: string[]) {
    entry.previousStaticEvals = [staticEval, ...(entry.previousStaticEvals ?? []).slice(1)]
}

// Captures, moves that save an attacked piece and answers to a check are easy
// to find even when they are the only good move, so they stay Best.
function isOnlyMoveCandidate(entry: move, rawMove: Move, previousMove?: Move) {
    if (entry.moveRating !== 'best' && entry.moveRating !== 'tactical') return false
    if (entry.checkmate || entry.mateInWhite !== null || rawMove.captured) return false
    if (previousMove?.san.includes('+')) return false

    const points = winChance((entry.whiteEval ?? 0) * (rawMove.color === 'w' ? 1 : -1))
    if (points < GREAT_MIN_POINTS_AFTER || points > ONLY_MOVE_MAX_POINTS) return false

    return !getEnPrisePieces(boardAt(rawMove.before), rawMove.color).some(piece => piece.square === rawMove.from)
}

// Expected points between the best and the second-best move.
async function getBestMoveGap(worker: Worker, fen: string, mover: Color, nodes: number, signal: AbortSignal) {
    const lines: Record<string, string[]> = {}

    function readLine(event: MessageEvent) {
        if (typeof event.data !== "string") return
        for (const line of event.data.split("\n")) {
            const index = /\bmultipv (\d+)/.exec(line)?.[1]
            const score = SCORE_PATTERN.exec(line)
            if (index && score) lines[index] = [score[1], score[2]]
        }
    }

    worker.addEventListener("message", readLine)
    try {
        worker.postMessage(`position fen ${fen}`)
        await getBestMove(worker, nodes, signal)
    } finally {
        worker.removeEventListener("message", readLine)
    }

    if (!lines["1"] || !lines["2"]) return 0
    return pointsForMover(lines["1"], mover, mover) - pointsForMover(lines["2"], mover, mover)
}

export interface ParsePGNOptions {
    fullNodes?: number,
    bookNodes?: number,
    verifyNodes?: number,
    lite?: boolean,
    reuseEngine?: boolean,
    mobile?: boolean,
    // Lite scans only: rate and re-check the moves of one side. The other
    // side still gets evaluations, but no label.
    onlyColor?: Color,
    // Rebuild the game from saved position searches without starting the
    // engine. Throws SearchCacheMissError when a search is not saved.
    cacheOnly?: boolean,
}

export class SearchCacheMissError extends Error {
    constructor() {
        super("search not saved")
    }
}

export async function parsePGNWithPool(workers: Worker[], rawPgn: string, depth: number, openings: openings, setProgress: (progress: number) => void, signal: AbortSignal, onMove?: (entry: move, index: number, total: number) => void, options?: ParsePGNOptions): Promise<{ metadata: { time: number, players: players, result: result }, moves: move[] }> {
    const chess = new Chess()

    const pgn = clearPgn(rawPgn)

    try {
        chess.loadPgn(pgn)
    } catch {
        throw new Error('pgn')
    }

    const headers = chess.header()

    const players = getPlayers(headers)
    const time = getTime(headers)
    const result = getResult(headers, pgn)

    const history = chess.history({ verbose: true })

    const totalMoves = history.length

    const metadata = { players, time, result }

    const moves: move[] = []

    if (signal.aborted) {
        setProgress(0)
        throw new Error('canceled')
    }

    if (!totalMoves) return { metadata, moves }

    const lite = Boolean(options?.lite)
    const onlyColor = lite ? options?.onlyColor : undefined
    const startBoard = new Chess(history[0].before)
    const startFen = startBoard.fen()
    const startColor = startBoard.turn()
    const fullNodes = options?.fullNodes ?? nodeBudgetForDepth(depth)
    const bookNodes = options?.bookNodes ?? bookNodeBudgetForDepth(depth)

    interface SearchSlot {
        fen: string,
        nodes: number,
        terminal: boolean,
        cacheKey: string,
        color?: Color,
    }

    const slots: SearchSlot[] = [{
        fen: startFen,
        nodes: fullNodes,
        terminal: false,
        cacheKey: positionCacheKey(startFen, fullNodes),
        color: startColor,
    }]

    for (let i = 0; i < history.length; i++) {
        const entry = history[i]
        // Only the final position can be game over, so check it once per game
        // instead of building a board for every move.
        const terminal = i === history.length - 1 && chess.isGameOver()
        // Book moves still get a light search for the evaluation graph and the
        // best-move arrow, but they no longer cost a full search.
        const book = !terminal && isBookMove(entry.before, entry.after, openings)
        const nodes = book ? bookNodes : fullNodes

        slots.push({
            fen: entry.after,
            nodes,
            terminal,
            cacheKey: terminal ? "" : positionCacheKey(entry.after, nodes),
        })
    }

    let stopAll = () => { }
    let abortSearches = () => { }

    const onAbort = () => {
        abortSearches()
        stopAll()
    }

    signal.addEventListener('abort', onAbort, { once: true })

    try {
        // Report scans keep the engine hash warm across games. Reviews reset it
        // for each new game.
        if (!options?.reuseEngine) {
            for (const worker of workers) cleanStockfish(worker)

            try {
                await Promise.all(workers.map(worker => waitTillReady(worker, signal)))
            } catch {
                throw new Error('canceled')
            }
        }

        if (signal.aborted) throw new Error('canceled')

        const cacheKeys = Array.from(new Set(slots.map(slot => slot.cacheKey).filter(Boolean)))
        const cached = await cacheGetMany<CachedSearch>(cacheKeys)

        if (signal.aborted) throw new Error('canceled')

        interface SearchTask {
            cacheKey: string,
            fen: string,
            nodes: number,
            resolve: (result: CachedSearch) => void,
            reject: (error: Error) => void,
            settled: boolean,
        }

        const queue: SearchTask[] = []
        const promiseByKey = new Map<string, Promise<CachedSearch>>()
        const promises: Promise<CachedSearch | null>[] = []
        const persistEntries = new Map<string, { key: string, value: CachedSearch }>()

        for (const slot of slots) {
            if (slot.terminal) {
                promises.push(Promise.resolve(null))
                continue
            }

            const key = `${slot.nodes}:${slot.fen}`
            let promise = promiseByKey.get(key)

            if (!promise) {
                const cachedValue = cached.get(slot.cacheKey)

                if (isCachedSearch(cachedValue)) {
                    promise = Promise.resolve(cachedValue)
                } else {
                    let resolveTask!: (result: CachedSearch) => void
                    let rejectTask!: (error: Error) => void

                    promise = new Promise<CachedSearch>((resolve, reject) => {
                        resolveTask = resolve
                        rejectTask = reject
                    })
                    // A failed search can leave later promises without an awaiter.
                    void promise.catch(() => { })

                    queue.push({
                        cacheKey: slot.cacheKey,
                        fen: slot.fen,
                        nodes: slot.nodes,
                        resolve: resolveTask,
                        reject: rejectTask,
                        settled: false,
                    })
                }

                promiseByKey.set(key, promise)
            }

            promises.push(promise)
        }

        if (options?.cacheOnly && queue.length) throw new SearchCacheMissError()

        const controller = new AbortController()
        let failure: Error | null = null
        let nextTask = 0

        stopAll = () => {
            for (const worker of workers) {
                try {
                    worker.postMessage("stop")
                } catch {
                    // The worker may already be gone.
                }
            }
        }

        const rejectPending = (error: Error) => {
            for (const task of queue) {
                if (task.settled) continue
                task.settled = true
                task.reject(error)
            }
        }

        abortSearches = () => {
            controller.abort()
            rejectPending(new Error('canceled'))
        }

        const fail = (error: unknown) => {
            if (failure) return

            failure = error instanceof Error ? error : new Error('search failed')
            controller.abort()
            stopAll()
            rejectPending(failure)
        }

        async function runWorker(worker: Worker) {
            while (!failure && !controller.signal.aborted) {
                const taskIndex = nextTask++
                if (taskIndex >= queue.length) return

                const task = queue[taskIndex]
                if (task.settled) continue

                try {
                    worker.postMessage(`position fen ${task.fen}`)
                    const outcome = await getBestMove(worker, task.nodes, controller.signal)

                    if (task.settled) continue

                    const searchResult: CachedSearch = {
                        bestMove: outcome.bestMove,
                        staticEval: outcome.staticEval,
                        bestMoveCoronation: outcome.coronation,
                    }

                    task.settled = true

                    if (searchResult.staticEval.length) {
                        persistEntries.set(task.cacheKey, { key: task.cacheKey, value: searchResult })
                    }

                    task.resolve(searchResult)
                } catch (error) {
                    fail(error)
                    return
                }
            }
        }

        const runners = workers.map(worker => runWorker(worker))

        let previousBestMoveSan: string | undefined
        let previousBestMove: square[] | undefined
        let previousStaticEvals: string[][] = []
        let progress = 0
        let lastProgressAt = 0

        // Chess.com also calls the only good move in a position Great. That
        // needs the second-best move, so a full review runs a short two-line
        // search on the few best moves that were not obvious.
        async function markOnlyMoves() {
            const candidates = moves.flatMap((entry, index) => {
                if (index === 0 || !isOnlyMoveCandidate(entry, history[index - 1], history[index - 2])) return []
                return [{ entry, rawMove: history[index - 1] }]
            })
            const nodes = Math.max(4000, Math.round(fullNodes / 2))
            let next = 0

            await Promise.all(workers.map(async worker => {
                if (next >= candidates.length) return
                worker.postMessage("setoption name MultiPV value 2")

                try {
                    while (next < candidates.length && !signal.aborted) {
                        const { entry, rawMove } = candidates[next++]
                        const gap = await getBestMoveGap(worker, rawMove.before, rawMove.color, nodes, signal)
                        if (gap < ONLY_MOVE_MIN_GAP) continue

                        entry.moveRating = 'great'
                        entry.comment = COMMENTS.onlyMove[getRandomNumber(3)]
                    }
                } finally {
                    if (signal.aborted) worker.postMessage("stop")
                    worker.postMessage("setoption name MultiPV value 1")
                }
            }))
        }

        interface VerifyCandidate {
            index: number,
            move: Move,
            previousMove?: Move,
            shallowBrilliant: boolean,
            keyReview: boolean,
            // null lets the verified search check for a sacrifice again.
            sacrifice: boolean | null,
            previousStaticEvals: string[][],
        }
        const verifyCandidates: VerifyCandidate[] = []

        for (let index = 0; index < slots.length; index++) {
            if (signal.aborted) throw new Error('canceled')

            const search = await promises[index]

            if (signal.aborted) throw new Error('canceled')
            if (failure) throw failure

            if (index === 0) {
                const entry = startMoveFromSearch(
                    slots[0].fen,
                    slots[0].color ?? 'w',
                    search ?? { bestMove: [], staticEval: ["cp", "0"] },
                    lite
                )

                moves.push(entry)
                onMove?.(entry, 0, totalMoves + 1)

                previousStaticEvals = entry.previousStaticEvals ?? [search?.staticEval ?? []]
                previousBestMoveSan = entry.bestMoveSan
                previousBestMove = search?.bestMove
                continue
            }

            const rawMove = history[index - 1]
            const previousRawMove = index >= 2 ? history[index - 2] : undefined
            const skipRating = onlyColor !== undefined && rawMove.color !== onlyColor
            const entry = skipRating ? evalOnlyMove(rawMove, search, previousStaticEvals, slots[index].terminal) : finalizeMove(
                rawMove,
                search,
                previousStaticEvals,
                previousBestMoveSan,
                openings,
                slots[index].terminal,
                lite,
                previousBestMove,
                previousRawMove,
            )

            moves.push(entry)
            onMove?.(entry, moves.length - 1, totalMoves + 1)

            const shallowBrilliant = Boolean(entry.moveRating && isBrilliantRating(entry.moveRating))
            const afterScore = brilliantScoreForMover(search?.staticEval ?? [], invertColor(rawMove.color), rawMove.color)
            const beforeEval = previousStaticEvals[0] ?? []
            const beforeScore = brilliantScoreForMover(beforeEval, rawMove.color, rawMove.color)
            const beforeNotWinning = beforeEval[0] === 'mate' || beforeScore < BRILLIANT_CANDIDATE_MAX_EVAL_BEFORE
            const notBookOrForced = !skipRating && entry.moveRating !== 'book' && entry.moveRating !== 'forced' && !slots[index].terminal
            // A shallow search often picks the wrong best move, so a sound
            // sacrifice can miss the brilliant limits there. Send every
            // plausible sacrifice to the larger verification search and let
            // the stronger evaluation and best move decide.
            const sacrificeCandidate = notBookOrForced
                && !rawMove.promotion
                && afterScore >= BRILLIANT_CANDIDATE_MIN_EVAL
                && beforeNotWinning
                && materialBalance(rawMove.before, rawMove.color) < BRILLIANT_MAX_MATERIAL_BEFORE
            const movedSacrifice = lite ? (sacrificeCandidate && isSacrifice(rawMove, previousRawMove)) : Boolean(entry.sacrifice)
            const possibleSacrifice = !shallowBrilliant && sacrificeCandidate && movedSacrifice
            // Re-check the moves that carry the key labels (mistakes, blunders,
            // critical errors and, on a full review, great moves), so a shallow
            // miss cannot fix or spoil a turning point. Report scans need this
            // too: those moves set most of the accuracy and game rating, and a
            // 600-node eval can label them wrong or move the rating too far.
            // On mobile, skip the extra check for plain mistakes. They are
            // common and cost much time for a smaller effect on the rating.
            const keyReviewMove = entry.moveRating === 'critical' || entry.moveRating === 'blunder' || entry.moveRating === 'miss' || (!lite && entry.moveRating === 'great') || (entry.moveRating === 'mistake' && !options?.mobile)

            if (shallowBrilliant || possibleSacrifice || keyReviewMove) {
                verifyCandidates.push({
                    index: moves.length - 1,
                    move: rawMove,
                    previousMove: previousRawMove,
                    shallowBrilliant,
                    keyReview: keyReviewMove,
                    sacrifice: lite ? null : movedSacrifice,
                    previousStaticEvals: previousStaticEvals.slice(0, 4),
                })
            }

            previousStaticEvals = entry.previousStaticEvals ?? previousStaticEvals
            previousBestMoveSan = entry.bestMoveSan
            previousBestMove = search?.bestMove

            progress++
            // Updating the page view after every move makes the interface do
            // needless renders during a fast review. Ten updates a second is
            // smooth and keeps the engine loop light.
            const progressNow = Date.now()
            if (progress >= totalMoves || progressNow - lastProgressAt >= 100) {
                lastProgressAt = progressNow
                setProgress((progress / totalMoves) * 100)
            }
        }

        await Promise.allSettled(runners)

        if (failure) throw failure
        if (signal.aborted) throw new Error('canceled')

        // Check the key moves again with a larger search before the results
        // are saved. Report scans verify brilliants and sacrifices. A full
        // review also verifies mistakes, blunders, critical errors and great
        // moves, so their labels and evals come from the stronger search.
        if (verifyCandidates.length) {
            const verifyNodes = options?.verifyNodes ?? (lite ? reportVerifyNodeBudgetForDepth(depth, Boolean(options?.mobile)) : reviewVerifyNodeBudgetForDepth(depth))

            if (verifyNodes > fullNodes) {
                // Each candidate asks for the position before and after it, and
                // neighbors share positions. Search each position once, with
                // all workers busy.
                // A review looks twice as hard at sacrifices, because a
                // sound one often needs more depth to prove itself.
                const positions = new Map<string, number>()
                for (const candidate of verifyCandidates) {
                    const nodes = !lite && candidate.sacrifice ? verifyNodes * 2 : verifyNodes
                    for (const fen of [candidate.move.before, candidate.move.after]) {
                        positions.set(fen, Math.max(nodes, positions.get(fen) ?? 0))
                    }
                }

                const verified = new Map<string, CachedSearch>()
                const pendingPositions: string[] = []
                const positionKeyFor = (fen: string) => positionCacheKey(fen, positions.get(fen) ?? verifyNodes)
                const cachedSearches = await cacheGetMany<CachedSearch>(Array.from(positions.keys(), positionKeyFor))
                if (signal.aborted) throw new Error("canceled")

                for (const fen of positions.keys()) {
                    const cachedSearch = cachedSearches.get(positionKeyFor(fen))
                    if (isCachedSearch(cachedSearch)) verified.set(fen, cachedSearch)
                    else pendingPositions.push(fen)
                }

                if (pendingPositions.length) {
                    if (options?.cacheOnly) throw new SearchCacheMissError()

                    let verifyFailure: Error | null = null
                    let nextPosition = 0
                    const verifyController = new AbortController()
                    const onVerifyAbort = () => verifyController.abort()
                    signal.addEventListener('abort', onVerifyAbort, { once: true })

                    async function runVerify(worker: Worker) {
                        while (!verifyFailure && !verifyController.signal.aborted) {
                            const position = pendingPositions[nextPosition++]
                            if (position === undefined) return

                            try {
                                worker.postMessage(`position fen ${position}`)
                                const outcome = await getBestMove(worker, positions.get(position) ?? verifyNodes, verifyController.signal)
                                if (verifyController.signal.aborted) return

                                const result: CachedSearch = { bestMove: outcome.bestMove, staticEval: outcome.staticEval, bestMoveCoronation: outcome.coronation }
                                verified.set(position, result)
                                if (result.staticEval.length) void cacheSet(positionKeyFor(position), result)
                            } catch (error) {
                                if (!verifyController.signal.aborted) {
                                    verifyFailure = error instanceof Error ? error : new Error('search failed')
                                    stopAll()
                                    verifyController.abort()
                                }
                                return
                            }
                        }
                    }

                    try {
                        await Promise.all(workers.map(worker => runVerify(worker)))
                    } finally {
                        signal.removeEventListener('abort', onVerifyAbort)
                    }

                    if (signal.aborted) throw new Error('canceled')
                    if (verifyFailure) throw verifyFailure
                }

                for (const candidate of verifyCandidates) {
                    if (signal.aborted) throw new Error('canceled')

                    const before = verified.get(candidate.move.before) ?? { bestMove: [], staticEval: [] }
                    const after = verified.get(candidate.move.after) ?? { bestMove: [], staticEval: [] }
                    const beforeEval = before.staticEval.length ? before.staticEval : ["cp", "0"]
                    const afterEval = after.staticEval.length ? after.staticEval : ["cp", "0"]
                    const beforeBestMoveSan = lite || !before.bestMove.length
                        ? undefined
                        : moveToSan(before.bestMove, before.bestMoveCoronation, candidate.move.before)
                    const checked = getMoveRating({
                        staticEval: afterEval,
                        previousStaticEvals: [beforeEval, ...candidate.previousStaticEvals.slice(1)],
                        isBest: isBestBySquares(candidate.move, before.bestMove),
                        sacrifice: candidate.sacrifice,
                        openings,
                        move: candidate.move,
                        lite,
                        previousMove: candidate.previousMove,
                        previousBestMove: before.bestMove,
                        previousBestMoveSan: beforeBestMoveSan,
                    })
                    const verifiedMove = moves[candidate.index]
                    if (!verifiedMove) continue

                    if (lite) {
                        const nowBrilliant = isBrilliantRating(checked.moveRating)
                        const wasBrilliant = Boolean(verifiedMove.moveRating && isBrilliantRating(verifiedMove.moveRating))
                        // Report candidates change when the larger search finds
                        // or removes a brilliant, and for re-checked key moves
                        // whose shallow error label was wrong.
                        if (nowBrilliant || wasBrilliant || candidate.keyReview) {
                            verifiedMove.moveRating = checked.moveRating
                            verifiedMove.pointsLost = checked.pointsLost
                        }
                    } else {
                        verifiedMove.moveRating = checked.moveRating
                        verifiedMove.pointsLost = checked.pointsLost
                        if (checked.comment) verifiedMove.comment = checked.comment
                    }
                    verifiedMove.verified = true

                    // Keep the deeper evaluation, so accuracy, game rating and
                    // ACPL use the better score too.
                    Object.assign(verifiedMove, evalValuesFromSearch(afterEval, verifiedMove.color))
                    const beforeMove = moves[candidate.index - 1]
                    if (beforeMove) {
                        Object.assign(beforeMove, evalValuesFromSearch(beforeEval, beforeMove.color))
                        // The label now follows the deeper search, so the shown
                        // best move has to come from that search too.
                        if (!lite && beforeBestMoveSan) {
                            beforeMove.bestMove = before.bestMove
                            beforeMove.bestMoveSan = beforeBestMoveSan
                        }
                    }
                    if (!lite) {
                        replaceLatestEval(verifiedMove, afterEval)
                        if (beforeMove) replaceLatestEval(beforeMove, beforeEval)
                    }
                }
            }
        }

        if (options?.cacheOnly && !lite) throw new SearchCacheMissError()
        if (!lite && !options?.reuseEngine) await markOnlyMoves()

        if (persistEntries.size) void cacheSetMany(Array.from(persistEntries.values())).catch(() => { })

        return { metadata, moves }
    } catch (error) {
        if (signal.aborted) setProgress(0)
        throw error instanceof Error ? error : new Error('canceled')
    } finally {
        signal.removeEventListener('abort', onAbort)
        if (signal.aborted) stopAll()
    }
}

export function parsePGN(stockfish: Worker, rawPgn: string, depth: number, openings: openings, setProgress: (progress: number) => void, signal: AbortSignal, onMove?: (entry: move, index: number, total: number) => void): Promise<{ metadata: { time: number, players: players, result: result }, moves: move[] }> {
    return parsePGNWithPool([stockfish], rawPgn, depth, openings, setProgress, signal, onMove)
}