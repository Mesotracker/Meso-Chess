import { BISHOP, Chess, Color, KING, Move, PieceSymbol, QUEEN, ROOK, Square } from "chess.js"

const PIECE_VALUES: Record<PieceSymbol, number> = {
    p: 1,
    n: 3,
    b: 3,
    r: 5,
    q: 9,
    k: 100,
}

const FILES = "abcdefgh"

interface Target {
    square: Square,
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

/**
 * Pieces the piece on `from` can win material from. The enemy king counts as a
 * target because a fork that gives check while attacking another piece wins it.
 */
export function getForkTargets(chess: Chess, from: Square, color: Color): Target[] {
    const piece = chess.get(from)
    if (!piece || piece.color !== color) return []

    const enemyColor = opposite(color)
    const targets: Target[] = []

    for (const row of chess.board()) {
        for (const target of row) {
            if (!target || target.color !== enemyColor) continue

            if (!chess.attackers(target.square, color).includes(from)) continue

            if (target.type === KING) {
                targets.push({ square: target.square, value: PIECE_VALUES.k })
                continue
            }

            const value = PIECE_VALUES[target.type]
            if (value < 3) continue

            const defenders = chess.attackers(target.square, enemyColor)
            const attackers = chess.attackers(target.square, color)
            const cheapestAttacker = attackers.length
                ? Math.min(...attackers.map(attacker => valueOf(chess, attacker)))
                : Infinity

            if (!defenders.length || cheapestAttacker < value) {
                targets.push({ square: target.square, value })
            }
        }
    }

    return targets
}

export function getForkMoves(fen: string, color: Color) {
    const chess = new Chess(fen)
    const forks: { move: Move, targets: Target[] }[] = []

    for (const move of chess.moves({ verbose: true })) {
        const test = new Chess(fen)

        try {
            const applied = test.move({ from: move.from, to: move.to, promotion: move.promotion })
            if (!applied) continue
        } catch {
            continue
        }

        const targets = getForkTargets(test, move.to, color)
        if (targets.length >= 2) forks.push({ move, targets })
    }

    return forks
}

export function isForkMove(move: Move) {
    return getForkTargets(new Chess(move.after), move.to, move.color).length >= 2
}

export interface PinSkewerDiscovered {
    pin: boolean,
    skewer: boolean,
    discovered: boolean,
}

export function getPinSkewerDiscovered(move: Move): PinSkewerDiscovered {
    const chess = new Chess(move.after)
    const result: PinSkewerDiscovered = { pin: false, skewer: false, discovered: false }

    const enemyColor = opposite(move.color)

    for (const row of chess.board()) {
        for (const square of row) {
            if (!square || square.color !== move.color || square.square !== move.to) continue

            const directions = getSliderDirections(square.type)

            for (const direction of directions) {
                const pieces = getPiecesOnRay(chess, square.square, direction)
                if (pieces.length < 2) continue

                const [first, second] = pieces

                if (first.color === enemyColor && second.color === enemyColor) {
                    if (first.type !== KING && second.type === KING) {
                        result.pin = true
                    } else if (PIECE_VALUES[first.type] > PIECE_VALUES[second.type] && PIECE_VALUES[first.type] >= 5) {
                        result.skewer = true
                    }
                }
            }
        }
    }

    // Discovered attack: an unmoved friendly slider now attacks a valuable enemy
    // piece along a line that the moved piece used to block.
    for (const row of chess.board()) {
        for (const slider of row) {
            if (!slider || slider.color !== move.color || slider.square === move.to) continue
            if (getSliderDirections(slider.type).length === 0) continue

            for (const targetRow of chess.board()) {
                for (const target of targetRow) {
                    if (!target || target.color !== enemyColor) continue
                    if (target.type !== KING && PIECE_VALUES[target.type] < 3) continue

                    const attackers = chess.attackers(target.square, move.color)
                    if (!attackers.includes(slider.square)) continue

                    const ray = getRaySquares(slider.square, target.square)
                    if (ray?.includes(move.from)) {
                        result.discovered = true
                    }
                }
            }
        }
    }

    return result
}

export function isPinSkewerDiscovered(move: Move) {
    const result = getPinSkewerDiscovered(move)
    return result.pin || result.skewer || result.discovered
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
    const chess = new Chess(afterFen)
    const enemyColor = opposite(moverColor)

    let best: HangingMajor | undefined

    for (const row of chess.board()) {
        for (const piece of row) {
            if (!piece || piece.color !== moverColor) continue
            if (piece.type !== QUEEN && piece.type !== ROOK) continue

            const attackers = chess.attackers(piece.square, enemyColor)
            if (!attackers.length) continue

            const legalAttackers = attackers.filter(attacker => {
                return chess.moves({ verbose: true, square: attacker }).some(move => move.to === piece.square)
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

export function countAllowedForks(afterFen: string, opponentColor: Color) {
    return getForkMoves(afterFen, opponentColor).length
}

/**
 * Counts how many different opponent replies still leave the sacrificing side
 * with a fork. Two or more replies count as "multiple future forks".
 */
export function countFutureTacticReplies(afterFen: string, moverColor: Color) {
    const chess = new Chess(afterFen)
    let replies = 0
    let tacticalReplies = 0

    for (const reply of chess.moves({ verbose: true })) {
        if (replies >= 24) break
        replies++

        const test = new Chess(afterFen)

        try {
            const applied = test.move({ from: reply.from, to: reply.to, promotion: reply.promotion })
            if (!applied) continue
        } catch {
            continue
        }

        if (getForkMoves(test.fen(), moverColor).length) tacticalReplies++
    }

    return tacticalReplies
}
