import { Chess } from "chess.js"
import type { Color, PieceSymbol, Square } from "chess.js"

// The public chess.js move list builds a SAN string and two FENs for every
// legal move, which means it lists all legal moves again for each one. Move
// ratings only need squares and pieces, so these helpers read the internal
// move list instead. The chess.js version is pinned to one commit in
// package.json: check this file when that commit changes.
interface InternalMove {
    color: Color,
    from: number,
    to: number,
    piece: PieceSymbol,
    captured?: PieceSymbol,
    promotion?: PieceSymbol,
}

interface ChessInternals {
    _moves: () => InternalMove[],
    _makeMove: (move: InternalMove) => void,
    _undoMove: () => unknown,
}

export interface LegalMove {
    from: Square,
    to: Square,
    piece: PieceSymbol,
    captured?: PieceSymbol,
    raw: InternalMove,
}

function internals(chess: Chess) {
    return chess as unknown as ChessInternals
}

// chess.js uses a 0x88 board: rank 8 is the first row.
function squareName(index: number) {
    return `${"abcdefgh"[index & 0xf]}${8 - (index >> 4)}` as Square
}

const BOARD_POOL_SIZE = 8
const boards: { fen: string, chess: Chess }[] = []

/**
 * A shared board for a FEN that chess.js itself produced. One move is checked
 * for several ideas in a row, so the last few boards are kept. Callers must
 * only read the board, or undo every move they make before they return.
 */
export function boardAt(fen: string): Chess {
    const index = boards.findIndex(entry => entry.fen === fen)
    if (index >= 0) {
        const [entry] = boards.splice(index, 1)
        boards.unshift(entry)
        return entry.chess
    }

    const chess = boards.length >= BOARD_POOL_SIZE ? (boards.pop() as { chess: Chess }).chess : new Chess()
    chess.load(fen, { skipValidation: true })
    boards.unshift({ fen, chess })
    return chess
}

export function legalMoves(chess: Chess): LegalMove[] {
    return internals(chess)._moves().map(move => ({
        from: squareName(move.from),
        to: squareName(move.to),
        piece: move.piece,
        captured: move.captured,
        raw: move,
    }))
}

// Plays a move, reads the position and takes the move back.
export function afterMove<T>(chess: Chess, move: LegalMove, read: () => T): T {
    const board = internals(chess)
    board._makeMove(move.raw)
    const value = read()
    board._undoMove()
    return value
}

export function countLegalMoves(chess: Chess) {
    return internals(chess)._moves().length
}

export function hasMateInOne(chess: Chess) {
    const board = internals(chess)

    for (const move of board._moves()) {
        board._makeMove(move)
        const mate = chess.isCheck() && board._moves().length === 0
        board._undoMove()
        if (mate) return true
    }

    return false
}
