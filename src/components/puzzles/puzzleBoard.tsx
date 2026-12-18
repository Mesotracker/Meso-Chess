"use client"

import { useEffect, useMemo, useRef, useState } from "react"
import { Chess } from "chess.js"
import type { Color, Square } from "chess.js"
import PieceSVG from "@/components/svg/piece"
import { isCheckmateMove } from "@/engine/puzzleSet"

type BoardStatus = "solving" | "wrong" | "solved" | "revealed"

interface LastMove {
    from: Square,
    to: Square,
}

export default function PuzzleBoard(props: {
    fen: string,
    side: Color,
    solutionSan: string,
    note: string,
    onSolved?: () => void,
}) {
    const { fen, side, solutionSan, note, onSolved } = props

    const [position, setPosition] = useState(() => new Chess(fen))
    const [selected, setSelected] = useState<Square | null>(null)
    const [lastMove, setLastMove] = useState<LastMove | null>(null)
    const [status, setStatus] = useState<BoardStatus>("solving")
    const [squareSize, setSquareSize] = useState(54)

    const resetTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

    const solutionIsMate = useMemo(() => isCheckmateMove(fen, solutionSan), [fen, solutionSan])

    useEffect(() => {
        setPosition(new Chess(fen))
        setSelected(null)
        setLastMove(null)
        setStatus("solving")

        return () => {
            if (resetTimerRef.current) clearTimeout(resetTimerRef.current)
        }
    }, [fen])

    useEffect(() => {
        function resize() {
            setSquareSize(Math.max(34, Math.min(54, Math.floor((window.innerWidth - 96) / 8))))
        }

        resize()
        window.addEventListener("resize", resize)
        return () => window.removeEventListener("resize", resize)
    }, [])

    const board = position.board()
    const oriented = side === "b"
        ? board.slice().reverse().map(row => row.slice().reverse())
        : board

    const legalMoves = useMemo(() => {
        if (!selected) return [] as string[]
        return position.moves({ square: selected, verbose: true }).map(move => move.to as string)
    }, [position, selected])

    function squareIdAt(row: number, col: number): Square {
        const file = side === "b" ? 7 - col : col
        const rank = side === "b" ? row : 7 - row
        return `${String.fromCharCode(97 + file)}${rank + 1}` as Square
    }

    function attemptMove(from: Square, to: Square) {
        const next = new Chess(position.fen())
        let moved

        try {
            moved = next.move({ from, to, promotion: "q" })
        } catch {
            return
        }

        if (!moved) return

        const correct = moved.san === solutionSan || (solutionIsMate && next.isCheckmate())

        setPosition(next)
        setSelected(null)
        setLastMove({ from, to })

        if (correct) {
            setStatus("solved")
            onSolved?.()
            return
        }

        setStatus("wrong")
        if (resetTimerRef.current) clearTimeout(resetTimerRef.current)
        resetTimerRef.current = setTimeout(() => {
            setPosition(new Chess(fen))
            setLastMove(null)
            setSelected(null)
            setStatus("solving")
        }, 1000)
    }

    function handleSquare(square: Square) {
        if (status === "solved" || status === "revealed" || status === "wrong") return

        const piece = position.get(square)

        if (selected && selected !== square) {
            if (legalMoves.includes(square)) {
                attemptMove(selected, square)
                return
            }
        }

        if (piece && piece.color === position.turn()) {
            setSelected(square)
        } else {
            setSelected(null)
        }
    }

    function showSolution() {
        if (resetTimerRef.current) clearTimeout(resetTimerRef.current)

        const next = new Chess(fen)

        try {
            const moved = next.move(solutionSan)
            setPosition(next)
            setLastMove({ from: moved.from, to: moved.to })
            setSelected(null)
            setStatus("revealed")
        } catch {
            setStatus("revealed")
        }
    }

    function reset() {
        if (resetTimerRef.current) clearTimeout(resetTimerRef.current)
        setPosition(new Chess(fen))
        setSelected(null)
        setLastMove(null)
        setStatus("solving")
    }

    const message = status === "solved"
        ? `Correct — ${solutionSan}. ${note}`
        : status === "revealed"
            ? `Solution: ${solutionSan}. ${note}`
            : status === "wrong"
                ? "Not the move. Try again."
                : `Find the best move for ${side === "w" ? "White" : "Black"}.`

    const messageClass = status === "solved"
        ? "text-winGreen"
        : status === "wrong"
            ? "text-lossRed"
            : status === "revealed"
                ? "text-highlightTerminalBrilliant"
                : "text-foregroundGrey"

    return (
        <div className="flex flex-col gap-3 items-center">
            <div className="grid w-fit h-fit relative rounded-borderRoundness overflow-hidden" style={{ gridTemplateColumns: `repeat(8, ${squareSize}px)` }}>
                {oriented.map((row, rowIndex) => row.map((piece, colIndex) => {
                    const square = squareIdAt(rowIndex, colIndex)
                    const light = (rowIndex + colIndex) % 2 === 0
                    const isSelected = selected === square
                    const isLegal = legalMoves.includes(square)
                    const isLast = lastMove?.from === square || lastMove?.to === square

                    return (
                        <button
                            key={square}
                            type="button"
                            aria-label={`${square}${piece ? ` ${piece.color === "w" ? "white" : "black"} ${piece.type}` : ""}`}
                            onClick={() => handleSquare(square)}
                            className={`relative flex items-center justify-center ${light ? "bg-whiteBoard" : "bg-blackBoard"}`}
                            style={{ width: squareSize, height: squareSize }}
                        >
                            {isLast ? <span className={`absolute inset-0 ${status === "solved" ? "bg-winGreen" : "bg-backgroundBoxBoxHighlighted"} opacity-35`} /> : null}
                            {isSelected ? <span className="absolute inset-0 bg-backgroundBoxBoxHighlighted opacity-50" /> : null}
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

            <p className={`min-h-[40px] text-sm font-bold text-center leading-snug ${messageClass}`} aria-live="polite">{message}</p>

            <div className="flex flex-row flex-wrap justify-center gap-2">
                <button
                    type="button"
                    onClick={showSolution}
                    disabled={status === "solved" || status === "revealed"}
                    className="px-3 py-1.5 rounded-borderRoundness bg-backgroundBoxBox text-sm font-bold text-foregroundGrey hover:bg-backgroundBoxBoxHover hover:text-foregroundHighlighted transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                >
                    Show solution
                </button>
                <button
                    type="button"
                    onClick={reset}
                    className="px-3 py-1.5 rounded-borderRoundness bg-backgroundBoxBox text-sm font-bold text-foregroundGrey hover:bg-backgroundBoxBoxHover hover:text-foregroundHighlighted transition-colors"
                >
                    Reset
                </button>
            </div>
        </div>
    )
}
