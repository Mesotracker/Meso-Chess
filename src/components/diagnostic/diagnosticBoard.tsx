"use client"

import { useEffect, useMemo, useRef, useState } from "react"
import { Chess } from "chess.js"
import type { Color, PieceSymbol, Square } from "chess.js"
import PieceSVG from "@/components/svg/piece"

export interface BoardMove {
    from: Square,
    to: Square,
    promotion?: PieceSymbol,
}

export interface BoardLastMove {
    from: Square,
    to: Square,
}

export default function DiagnosticBoard(props: {
    fen: string,
    playerColor: Color,
    lastMove: BoardLastMove | null,
    interactive: boolean,
    onMove: (move: BoardMove) => void,
}) {
    const { fen, playerColor, lastMove, interactive, onMove } = props
    const [selected, setSelected] = useState<Square | null>(null)
    const [squareSize, setSquareSize] = useState(52)
    const containerRef = useRef<HTMLDivElement>(null)

    const position = useMemo(() => new Chess(fen), [fen])

    useEffect(() => {
        setSelected(null)
    }, [fen])

    useEffect(() => {
        function resize() {
            const width = containerRef.current?.clientWidth ?? 420
            setSquareSize(Math.max(32, Math.min(64, Math.floor(width / 8))))
        }

        resize()
        window.addEventListener("resize", resize)
        const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(resize) : null
        if (containerRef.current && observer) observer.observe(containerRef.current)

        return () => {
            window.removeEventListener("resize", resize)
            observer?.disconnect()
        }
    }, [])

    const board = position.board()
    const oriented = playerColor === "b"
        ? board.slice().reverse().map(row => row.slice().reverse())
        : board

    const legalMoves = useMemo(() => {
        if (!selected) return [] as string[]
        return position.moves({ square: selected, verbose: true }).map(move => move.to as string)
    }, [position, selected])

    const checkedKing = useMemo(() => {
        if (!position.isCheck()) return null
        const turn = position.turn()
        for (const row of board) {
            for (const piece of row) {
                if (piece && piece.type === "k" && piece.color === turn) return piece.square as Square
            }
        }
        return null
    }, [position, board])

    function squareIdAt(row: number, col: number): Square {
        const file = playerColor === "b" ? 7 - col : col
        const rank = playerColor === "b" ? row : 7 - row
        return `${String.fromCharCode(97 + file)}${rank + 1}` as Square
    }

    function handleSquare(square: Square) {
        if (!interactive) return

        const piece = position.get(square)

        if (selected && selected !== square && legalMoves.includes(square)) {
            const moving = position.get(selected)
            const promotion = moving?.type === "p" && (square[1] === "8" || square[1] === "1") ? "q" : undefined
            onMove({ from: selected, to: square, promotion })
            setSelected(null)
            return
        }

        if (piece && piece.color === position.turn()) {
            setSelected(selected === square ? null : square)
        } else {
            setSelected(null)
        }
    }

    return (
        <div ref={containerRef} className="w-full max-w-[520px] mx-auto flex justify-center">
            <div
                className="grid w-fit h-fit relative rounded-borderRoundness overflow-hidden select-none"
                style={{ gridTemplateColumns: `repeat(8, ${squareSize}px)` }}
            >
                {oriented.map((row, rowIndex) => row.map((piece, colIndex) => {
                    const square = squareIdAt(rowIndex, colIndex)
                    const light = (rowIndex + colIndex) % 2 === 0
                    const isSelected = selected === square
                    const isLegal = legalMoves.includes(square)
                    const isLast = lastMove?.from === square || lastMove?.to === square
                    const isCheck = checkedKing === square

                    return (
                        <button
                            key={square}
                            type="button"
                            aria-label={`${square}${piece ? ` ${piece.color === "w" ? "white" : "black"} ${piece.type}` : ""}`}
                            aria-pressed={isSelected}
                            disabled={!interactive}
                            onClick={() => handleSquare(square)}
                            className={`relative flex items-center justify-center ${light ? "bg-whiteBoard" : "bg-blackBoard"} ${interactive ? "cursor-pointer" : "cursor-default"}`}
                            style={{ width: squareSize, height: squareSize }}
                        >
                            {isLast ? <span className="absolute inset-0 bg-backgroundBoxBoxHighlighted opacity-30" /> : null}
                            {isSelected ? <span className="absolute inset-0 bg-backgroundBoxBoxHighlighted opacity-50" /> : null}
                            {isCheck ? <span className="absolute inset-0 bg-lossRed opacity-45" /> : null}
                            {isLegal ? (
                                piece
                                    ? <span className="absolute inset-0 ring-inset ring-4 ring-backgroundBoxBoxHighlighted opacity-70" />
                                    : <span className="absolute h-[28%] w-[28%] rounded-full bg-backgroundBoxDarker opacity-40" />
                            ) : null}
                            {piece ? <PieceSVG piece={piece.type} color={piece.color} size={squareSize} className="relative z-[1] pointer-events-none" /> : null}
                        </button>
                    )
                }))}
            </div>
        </div>
    )
}
