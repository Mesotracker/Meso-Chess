import { BISHOP, Chess, Color, KING, Move, PAWN, PieceSymbol, QUEEN, ROOK, Square } from "chess.js"
import { boardAt, legalMoves } from "./fastBoard"

export const PIECE_VALUES: Record<PieceSymbol, number> = {
    p: 1,
    n: 3,
    b: 3,
    r: 5,
    q: 9,
    k: 100,
}

const FILES = "abcdefgh"

export interface Target {
    square: Square,
    type: PieceSymbol,
    value: number,
}

export interface EnPrisePiece {
    square: Square,
    type: PieceSymbol,
    value: number,
}

function opposite(color: Color): Color {
    return color === "w" ? "b" : "w"
}

function valueOf(chess: Chess, square: Square) {
    const piece = chess.get(square)
    return piece ? PIECE_VALUES[piece.type] : 0
}

function getCoordinates(square: Square): [number, number] {
    return [FILES.indexOf(square[0]), Number(square[1]) - 1]
}

function getSquare(file: number, rank: number): Square {
    return `${FILES[file]}${rank + 1}` as Square
}

function getRaySquares(from: Square, to: Square): Square[] | undefined {
    const [fromFile, fromRank] = getCoordinates(from)
    const [toFile, toRank] = getCoordinates(to)

    if (fromFile !== toFile && fromRank !== toRank && Math.abs(toFile - fromFile) !== Math.abs(toRank - fromRank)) return

    const fileStep = Math.sign(toFile - fromFile)
    const rankStep = Math.sign(toRank - fromRank)
    const distance = Math.max(Math.abs(toFile - fromFile), Math.abs(toRank - fromRank))

    const squares: Square[] = []
    for (let i = 1; i < distance; i++) {
        squares.push(getSquare(fromFile + fileStep * i, fromRank + rankStep * i))
    }

    return squares
}

function getSliderDirections(type: PieceSymbol) {
    const diagonals: [number, number][] = [[1, 1], [1, -1], [-1, 1], [-1, -1]]
    const straights: [number, number][] = [[1, 0], [-1, 0], [0, 1], [0, -1]]

    if (type === BISHOP) return diagonals
    if (type === ROOK) return straights
    if (type === QUEEN) return [...diagonals, ...straights]
    return []
}

function getPiecesOnRay(chess: Chess, from: Square, direction: [number, number]) {
    const [fromFile, fromRank] = getCoordinates(from)
    const pieces: { square: Square, type: PieceSymbol, color: Color }[] = []

    for (let distance = 1; distance < 8; distance++) {
        const file = fromFile + direction[0] * distance
        const rank = fromRank + direction[1] * distance

        if (file < 0 || file > 7 || rank < 0 || rank > 7) break

        const square = getSquare(file, rank)
        const piece = chess.get(square)
        if (piece) {
            pieces.push({ square, ...piece })
        }
    }

    return pieces
}

function findKing(chess: Chess, color: Color) {
    for (const row of chess.board()) {
        for (const piece of row) {
            if (piece && piece.type === KING && piece.color === color) return piece.square
        }
    }

    return undefined
}

/**
 * Own pieces the opponent can win material from. A capture wins material when
 * the piece is undefended or the cheapest attacker is worth less than it. This
 * is a fast static exchange approximation, so pinned attackers may count.
 */
export function getEnPrisePieces(chess: Chess, color: Color): EnPrisePiece[] {
    const enemyColor = opposite(color)
    const pieces: EnPrisePiece[] = []

    for (const row of chess.board()) {
        for (const piece of row) {
            if (!piece || piece.color !== color) continue
            if (piece.type === PAWN || piece.type === KING) continue

            const attackers = chess.attackers(piece.square, enemyColor)
            if (!attackers.length) continue

            const defenders = chess.attackers(piece.square, color)
            const value = PIECE_VALUES[piece.type]
            const cheapestAttacker = Math.min(...attackers.map(attacker => valueOf(chess, attacker)))

            if (defenders.length && cheapestAttacker >= value) continue

            pieces.push({ square: piece.square, type: piece.type, value })
        }
    }

    return pieces
}

/**
 * Pieces the piece on `from` can win material from. The enemy king counts as a
 * target because a fork that gives check while attacking another piece wins it.
 */
export function getForkTargets(chess: Chess, from: Square, color: Color): Target[] {
    const piece = chess.get(from)
    if (!piece || piece.color !== color) return []

    const enemyColor = opposite(color)
    const targets: Target[] = []

    const kingSquare = findKing(chess, enemyColor)

    if (kingSquare && chess.attackers(kingSquare, color).includes(from)) {
        targets.push({ square: kingSquare, type: KING, value: PIECE_VALUES.k })
    }

    for (const row of chess.board()) {
        for (const target of row) {
            if (!target || target.color !== enemyColor) continue
            if (target.type === KING) continue

            if (!chess.attackers(target.square, color).includes(from)) continue

            const value = PIECE_VALUES[target.type]
            if (value < 3) continue

            const defenders = chess.attackers(target.square, enemyColor)
            const attackers = chess.attackers(target.square, color)
            const cheapestAttacker = attackers.length
                ? Math.min(...attackers.map(attacker => valueOf(chess, attacker)))
                : Infinity

            if (!defenders.length || cheapestAttacker < value) {
                targets.push({ square: target.square, type: target.type, value })
            }
        }
    }

    return targets
}

/**
 * A fork only wins material when the forking piece can stay on its square.
 * If the opponent can take it with a piece of equal or lower value, the
 * exchange wins the forker back and saves both targets. A free capture also
 * refutes the fork. This stops a defended fork square from looking critical.
 */
function isForkRefuted(after: Chess, move: Move) {
    const forker = after.get(move.to)
    if (!forker) return true

    const captures = legalMoves(after).filter(capture => capture.to === move.to)
    if (!captures.length) return false

    const defenders = after.attackers(move.to, move.color)
    if (!defenders.length) return true

    const cheapestAttacker = Math.min(...captures.map(capture => PIECE_VALUES[capture.piece]))
    return cheapestAttacker <= PIECE_VALUES[forker.type]
}

export function getForkMoves(fen: string) {
    const chess = new Chess(fen)
    const forks: { move: Move, targets: Target[] }[] = []

    // chess.js already stores the position after each legal move, so there is
    // no need to clone the board and apply every move again. The moved piece
    // always belongs to the side to move, so use its colour here.
    for (const move of chess.moves({ verbose: true })) {
        const after = new Chess(move.after)
        const targets = getForkTargets(after, move.to, move.color)
        if (targets.length < 2 || isForkRefuted(after, move)) continue
        forks.push({ move, targets })
    }

    return forks
}

export function isForkMove(move: Move) {
    return getForkTargets(boardAt(move.after), move.to, move.color).length >= 2
}

export interface DiscoveredAttack {
    sliderSquare: Square,
    sliderType: PieceSymbol,
    targetSquare: Square,
    targetType: PieceSymbol,
}

export interface Pin {
    target: Square,
    targetType: PieceSymbol,
    king: Square,
}

export interface Skewer {
    front: Square,
    frontType: PieceSymbol,
    behind: Square,
    behindType: PieceSymbol,
}

export interface TacticalMotifs {
    forks: Target[],
    pins: Pin[],
    skewers: Skewer[],
    discovered: DiscoveredAttack[],
    threats: Target[],
}

/**
 * Friendly sliders that now look through `through` at an enemy piece. The moved
 * piece used to stand on `through`, so it was blocking that line before.
 */
function findDiscoveredAttacks(chess: Chess, color: Color, through: Square, exclude: Square) {
    const enemyColor = opposite(color)
    const attacks: DiscoveredAttack[] = []

    for (const row of chess.board()) {
        for (const slider of row) {
            if (!slider || slider.color !== color || slider.square === exclude) continue

            for (const direction of getSliderDirections(slider.type)) {
                const pieces = getPiecesOnRay(chess, slider.square, direction)
                const target = pieces[0]

                if (!target || target.color !== enemyColor) continue
                if (target.type !== KING && PIECE_VALUES[target.type] < 3) continue

                const ray = getRaySquares(slider.square, target.square)
                if (!ray?.includes(through)) continue

                attacks.push({
                    sliderSquare: slider.square,
                    sliderType: slider.type,
                    targetSquare: target.square,
                    targetType: target.type,
                })
            }
        }
    }

    return attacks
}

export function getDiscoveredAttacks(move: Move) {
    return findDiscoveredAttacks(boardAt(move.after), move.color, move.from, move.to)
}

/**
 * Reads the board once for a played move and returns every tactical idea it
 * creates: forks, pins, skewers, discovered attacks and new threats.
 */
export function getTacticalMotifs(move: Move): TacticalMotifs {
    const after = boardAt(move.after)
    const enemyColor = opposite(move.color)
    const motifs: TacticalMotifs = {
        forks: getForkTargets(after, move.to, move.color),
        pins: [],
        skewers: [],
        discovered: getDiscoveredAttacks(move),
        threats: [],
    }

    const piece = after.get(move.to)

    if (piece) {
        for (const direction of getSliderDirections(piece.type)) {
            const pieces = getPiecesOnRay(after, move.to, direction)
            if (pieces.length < 2) continue

            const [first, second] = pieces

            if (first.color !== enemyColor || second.color !== enemyColor) continue

            if (first.type !== KING && second.type === KING) {
                motifs.pins.push({ target: first.square, targetType: first.type, king: second.square })
            } else if (PIECE_VALUES[first.type] > PIECE_VALUES[second.type] && PIECE_VALUES[first.type] >= 5) {
                motifs.skewers.push({ front: first.square, frontType: first.type, behind: second.square, behindType: second.type })
            }
        }
    }

    // A threat is only news when the piece did not already attack that square
    // before the move. The king is left out because that is a check.
    if (motifs.forks.length) {
        const before = boardAt(move.before)
        const alreadyAttacked = new Set(getForkTargets(before, move.from, move.color).map(target => target.square))
        motifs.threats = motifs.forks.filter(target => target.type !== KING && !alreadyAttacked.has(target.square))
    }

    return motifs
}

export interface HangingMajor {
    square: Square,
    type: PieceSymbol,
    value: number,
}

/**
 * A queen or rook of `moverColor` that the side to move can win by capturing.
 * Looks at both completely undefended pieces and favorable exchanges.
 */
export function getWinningMajorCapture(afterFen: string, moverColor: Color): HangingMajor | undefined {
    const chess = boardAt(afterFen)
    const enemyColor = opposite(moverColor)
    let replies: ReturnType<typeof legalMoves> | undefined

    let best: HangingMajor | undefined

    for (const row of chess.board()) {
        for (const piece of row) {
            if (!piece || piece.color !== moverColor) continue
            if (piece.type !== QUEEN && piece.type !== ROOK) continue

            const attackers = chess.attackers(piece.square, enemyColor)
            if (!attackers.length) continue

            const legalReplies = replies ??= legalMoves(chess)
            const legalAttackers = attackers.filter(attacker => {
                return legalReplies.some(move => move.from === attacker && move.to === piece.square)
            })

            if (!legalAttackers.length) continue

            const defenders = chess.attackers(piece.square, moverColor)
            const cheapestAttacker = Math.min(...legalAttackers.map(attacker => valueOf(chess, attacker)))
            const value = PIECE_VALUES[piece.type]

            if (!defenders.length || cheapestAttacker < value) {
                if (!best || value > best.value) {
                    best = { square: piece.square, type: piece.type, value }
                }
            }
        }
    }

    return best
}

export function getAllowedForks(fen: string) {
    return getForkMoves(fen)
}

/**
 * Discovered attacks the side to move can play against a king, queen or rook.
 */
export function getAllowedDiscoveredAttacks(fen: string) {
    const chess = new Chess(fen)
    const found: { move: Move, attack: DiscoveredAttack }[] = []

    for (const move of chess.moves({ verbose: true })) {
        const attacks = getDiscoveredAttacks(move)
            .filter(attack => attack.targetType === KING || PIECE_VALUES[attack.targetType] >= 5)

        if (!attacks.length) continue

        const attack = attacks.sort((a, b) => PIECE_VALUES[b.targetType] - PIECE_VALUES[a.targetType])[0]
        found.push({ move, attack })
    }

    return found
}
