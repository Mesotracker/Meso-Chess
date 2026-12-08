"use client"

import { useContext } from "react"
import { Chess, WHITE } from "chess.js"
import { AnalyzeContext } from "@/context/analyze"
import { RATING_META } from "@/engine/ratings"
import RatingSVG from "@/components/svg/rating"

function plyLabel(ply: number) {
    return `${Math.ceil(ply / 2)}${ply % 2 === 1 ? "." : "..."}`
}

function buttonClass(primary: boolean) {
    return primary
        ? "bg-backgroundBoxBoxHighlighted hover:bg-backgroundBoxBoxHighlightedHover text-black font-extrabold text-xs px-3 py-1.5 rounded-borderRoundness transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
        : "bg-backgroundBoxBox hover:bg-backgroundBoxBoxHover text-foreground font-bold text-xs px-3 py-1.5 rounded-borderRoundness transition-colors"
}

export default function SandboxPanel() {
    const analyzeContext = useContext(AnalyzeContext)

    const [sandbox] = analyzeContext.sandbox
    const [suggesting] = analyzeContext.suggesting
    const [analyzingMove] = analyzeContext.analyzingMove
    const [customLine] = analyzeContext.customLine
    const [game] = analyzeContext.game
    const [moveNumber] = analyzeContext.moveNumber
    const [players] = analyzeContext.players

    const moves = customLine.moves

    const current = customLine.moveNumber >= 0 ? customLine.moves[customLine.moveNumber] : game[moveNumber]

    let chess: Chess | null = null
    try {
        chess = current?.fen ? new Chess(current.fen) : null
    } catch {
        chess = null
    }

    const turn = chess?.turn() ?? WHITE
    const sideName = players[turn === WHITE ? 0 : 1]?.name ?? "Side to move"
    const canSuggest = Boolean(chess) && !chess?.isGameOver()

    if (!sandbox) {
        return (
            <div className="bg-backgroundBox rounded-borderRoundness px-3 py-2 w-full flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs text-foregroundGrey min-w-0">
                    <span className="text-[11px] uppercase tracking-wide font-extrabold text-foreground mr-2">Sandbox</span>
                    Play out a different continuation and rate every move.
                </span>
                <button type="button" onClick={() => analyzeContext.sandboxActions.current.enter()} className={buttonClass(true)}>Enter sandbox</button>
            </div>
        )
    }

    return (
        <div className="bg-backgroundBox rounded-borderRoundness px-3 py-2 w-full flex flex-col gap-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 min-w-0">
                    <span className="text-[11px] uppercase tracking-wide font-extrabold text-highlightGreat">Sandbox</span>
                    <span className="text-xs text-foregroundGrey">
                        {moves.length} {moves.length === 1 ? "move" : "moves"} · {sideName} to move
                    </span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                    <button type="button" onClick={() => analyzeContext.sandboxActions.current.suggest()} disabled={!canSuggest || suggesting || analyzingMove} className={buttonClass(true)}>
                        {suggesting ? "Thinking…" : "Suggest next move"}
                    </button>
                    <button type="button" onClick={() => analyzeContext.sandboxActions.current.exit()} className={buttonClass(false)}>Exit sandbox</button>
                </div>
            </div>

            {moves.length ? (
                <ul className="flex flex-col gap-1 max-h-[92px] overflow-y-auto pr-1 text-xs">
                    {moves.map((entry, index) => {
                        const pending = !entry.moveRating && analyzingMove && index === moves.length - 1

                        return (
                            <li key={index} className="flex flex-row items-center gap-2 min-w-0">
                                <span className="w-[34px] min-w-[34px] text-foregroundGrey">{plyLabel(moveNumber + index + 1)}</span>
                                {entry.moveRating ? <RatingSVG rating={entry.moveRating} size={14} /> : <span className="w-[14px] min-w-[14px]" />}
                                <span className="font-bold text-foreground">{entry.san}</span>
                                <span className={`truncate ${pending ? "text-backgroundBoxBoxHighlightedHover" : "text-foregroundGrey"}`}>
                                    {entry.moveRating ? RATING_META[entry.moveRating].label : pending ? "Rating…" : ""}
                                </span>
                                {entry.bestMoveSan && entry.moveRating !== "best" ? (
                                    <span className="ml-auto text-[11px] text-foregroundGrey whitespace-nowrap">best: {entry.bestMoveSan}</span>
                                ) : ""}
                            </li>
                        )
                    })}
                </ul>
            ) : (
                <span className="text-[11px] text-foregroundGrey">Make a move on the board, or let the engine suggest the next one.</span>
            )}

            {!canSuggest ? (
                <span className="text-[11px] text-foregroundGrey">This position is already over. Step back in the game to explore a different move.</span>
            ) : ""}
        </div>
    )
}
