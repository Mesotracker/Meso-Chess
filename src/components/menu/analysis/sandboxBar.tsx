"use client"

import { useContext, useEffect, useMemo, useState } from "react"
import { Chess, WHITE } from "chess.js"
import { AnalyzeContext } from "@/context/analyze"
import { RATING_META } from "@/engine/ratings"
import { buildSandboxPgn } from "@/engine/gameReview"
import { isInsufficientMaterialDraw } from "@/engine/drawRules"
import RatingSVG from "@/components/svg/rating"

function plyLabel(ply: number) {
    return `${Math.ceil(ply / 2)}${ply % 2 === 1 ? "." : "..."}`
}

function buttonClass(primary: boolean) {
    return primary
        ? "bg-backgroundBoxBoxHighlighted hover:bg-backgroundBoxBoxHighlightedHover text-black font-extrabold text-xs px-3 py-1.5 rounded-borderRoundness transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
        : "bg-backgroundBoxBox hover:bg-backgroundBoxBoxHover text-foreground font-bold text-xs px-3 py-1.5 rounded-borderRoundness transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
}

export default function SandboxPanel() {
    const analyzeContext = useContext(AnalyzeContext)

    const [sandbox] = analyzeContext.sandbox
    const [suggesting] = analyzeContext.suggesting
    const [analyzingMove] = analyzeContext.analyzingMove
    const [customLine] = analyzeContext.customLine
    const [data] = analyzeContext.data
    const [game] = analyzeContext.game
    const [moveNumber] = analyzeContext.moveNumber
    const [players] = analyzeContext.players
    const [retryMoment] = analyzeContext.retryMoment
    const [, setCustomLine] = analyzeContext.customLine
    const [, setReturnedToNormalGame] = analyzeContext.returnedToNormalGame
    const [, setAnimation] = analyzeContext.animation

    const [showExport, setShowExport] = useState(false)
    const [copyStatus, setCopyStatus] = useState<"idle" | "copied" | "failed">("idle")

    const moves = customLine.moves
    const attempt = moves[0]

    const sandboxPgn = useMemo(() => {
        if (!sandbox || moves.length === 0) return ""
        return buildSandboxPgn({
            sourceFormat: data.format,
            sourcePgn: data.string,
            baseMoves: game,
            baseIndex: moveNumber,
            sandboxMoves: moves,
            players,
        })
    }, [sandbox, moves, data, game, moveNumber, players])

    useEffect(() => {
        setShowExport(false)
        setCopyStatus("idle")
    }, [sandbox, moves.length])

    const current = customLine.moveNumber >= 0 ? customLine.moves[customLine.moveNumber] : game[moveNumber]

    let chess: Chess | null = null
    try {
        chess = current?.fen ? new Chess(current.fen) : null
    } catch {
        chess = null
    }

    const turn = chess?.turn() ?? WHITE
    const sideName = players[turn === WHITE ? 0 : 1]?.name ?? "Side to move"
    const canSuggest = chess !== null && !chess.isGameOver() && !isInsufficientMaterialDraw(chess)

    function resetAttempt() {
        setAnimation(false)
        setReturnedToNormalGame(null)
        setCustomLine({ moveNumber: -1, moves: [], arrows: {} })
    }

    async function copyPgn() {
        if (!sandboxPgn) return

        try {
            await navigator.clipboard.writeText(sandboxPgn)
            setCopyStatus("copied")
        } catch {
            setCopyStatus("failed")
        }
        setTimeout(() => setCopyStatus("idle"), 2000)
    }

    if (!sandbox) {
        return (
            <div className="bg-backgroundBox rounded-borderRoundness px-3 py-1.5 w-full flex items-center justify-between gap-2">
                <span className="text-xs text-foregroundGrey min-w-0 truncate">
                    <span className="text-[11px] uppercase tracking-wide font-extrabold text-foreground mr-2">Sandbox</span>
                    Play out your own line and rate every move.
                </span>
                <button type="button" onClick={() => analyzeContext.sandboxActions.current.enter()} className={`${buttonClass(false)} shrink-0`}>Enter sandbox</button>
            </div>
        )
    }

    return (
        <div className="bg-backgroundBox rounded-borderRoundness px-3 py-2 w-full flex flex-col gap-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 min-w-0">
                    <span className={`text-[11px] uppercase tracking-wide font-extrabold ${retryMoment ? "text-highlightMistake" : "text-highlightGreat"}`}>{retryMoment ? "Retry a mistake" : "Sandbox"}</span>
                    <span className="text-xs text-foregroundGrey">
                        {moves.length} {moves.length === 1 ? "move" : "moves"} · {sideName} to move
                    </span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                    <button type="button" onClick={() => analyzeContext.sandboxActions.current.suggest()} disabled={!canSuggest || suggesting || analyzingMove} className={buttonClass(true)}>
                        {suggesting ? "Thinking…" : "Suggest next move"}
                    </button>
                    <button type="button" onClick={() => { setShowExport(true); setCopyStatus("idle") }} disabled={!sandboxPgn} className={buttonClass(false)}>Export sandbox</button>
                    <button type="button" onClick={() => analyzeContext.sandboxActions.current.exit()} className={buttonClass(false)}>Exit sandbox</button>
                </div>
            </div>

            {showExport && sandboxPgn ? (
                <div className="bg-backgroundBoxBox rounded-borderRoundness px-2.5 py-2 flex flex-col gap-1.5">
                    <div className="flex flex-row items-center justify-between gap-2">
                        <span className="text-[11px] uppercase tracking-wide font-bold text-foregroundGrey">Sandbox PGN</span>
                        <button type="button" onClick={() => setShowExport(false)} className="text-[11px] font-bold text-foregroundGrey hover:text-foregroundHighlighted transition-colors">Close</button>
                    </div>
                    <textarea
                        readOnly
                        value={sandboxPgn}
                        rows={6}
                        spellCheck={false}
                        onFocus={event => event.currentTarget.select()}
                        className="w-full resize-y rounded-borderRoundness bg-backgroundBox px-2 py-1.5 text-[11px] leading-snug font-mono text-foreground outline-none"
                    />
                    <div className="flex flex-row flex-wrap items-center gap-2">
                        <button type="button" onClick={copyPgn} className={buttonClass(true)}>
                            {copyStatus === "copied" ? "Copied" : copyStatus === "failed" ? "Copy failed" : "Copy PGN"}
                        </button>
                        {copyStatus === "failed" ? <span className="text-[11px] text-foregroundGrey">Select the text and copy it manually.</span> : ""}
                    </div>
                </div>
            ) : ""}

            {retryMoment ? (
                <div className="bg-backgroundBoxBox rounded-borderRoundness px-2.5 py-2 flex flex-col gap-1">
                    <p className="text-xs font-bold text-foreground">
                        Retry {retryMoment.moveLabel} ({retryMoment.label.toLowerCase()}). Find a better move.
                    </p>
                    {moves.length > 0 && attempt ? (
                        attempt.moveRating ? (
                            <div className="flex flex-col gap-1">
                                <p className="text-xs text-foregroundGrey">
                                    Your move: <span className="font-bold text-foreground">{attempt.san}</span> — {RATING_META[attempt.moveRating].label}
                                </p>
                                {retryMoment.bestMoveSan ? (
                                    <p className="text-xs text-foregroundGrey">
                                        {attempt.san === retryMoment.bestMoveSan ? "That is the best move." : <>Best move was <span className="font-bold text-foreground">{retryMoment.bestMoveSan}</span>.</>}
                                    </p>
                                ) : ""}
                                <div>
                                    <button type="button" onClick={resetAttempt} className={buttonClass(false)}>Try another move</button>
                                </div>
                            </div>
                        ) : (
                            <p className="text-xs text-foregroundGrey">Rating your move…</p>
                        )
                    ) : (
                        <p className="text-xs text-foregroundGrey">Make a move on the board to see its rating and the best move.</p>
                    )}
                </div>
            ) : ""}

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
