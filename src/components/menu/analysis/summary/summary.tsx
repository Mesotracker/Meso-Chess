import { useContext, useEffect, useMemo, useRef, useState } from "react";
import { AnalyzeContext, players } from "@/context/analyze";
import RatingCount from "./ratingCount";
import PlayersAccuracy from "./playersAccuracy";
import GameRating from "./gameRating";
import type { move, result } from "@/engine/stockfish";
import { getAccuracyModel, parsePlayerRating } from "@/engine/accuracy";
import AccuracyDetails from "./accuracyDetails";
import GameChart from "../gameChart";
import AccuracyChart from "./accuracyChart";
import KeyMoments from "./keyMoments";
import RatingMethodology from "@/components/report/ratingMethodology";
import { buildAnnotatedPgn, buildReviewFacts, getKeyMoments, moveRefLabel, REVIEW_DEPTHS } from "@/engine/gameReview";
import type { KeyMoment } from "@/engine/gameReview";
import { getRatingLabel } from "@/engine/ratings";
import { reduceSummary } from "../../../../../tailwind.config";

export default function Summary(props: { moves: move[], container: HTMLElement, players: players, result: result, moveNumber: number, setMoveNumber: (moveNumber: number) => void, setAnimation: (animation: boolean) => void, setForward: (forward: boolean) => void }) {
    const { moves, container, players, result, moveNumber, setMoveNumber, setAnimation, setForward } = props

    const analyzeContext = useContext(AnalyzeContext)
    const [data, setData] = analyzeContext.data
    const [depth, setDepth] = analyzeContext.depth
    const [openingName] = analyzeContext.openingName
    const [time] = analyzeContext.time
    const [, setTab] = analyzeContext.tab
    const [, setSandbox] = analyzeContext.sandbox
    const [, setCustomLine] = analyzeContext.customLine
    const [, setReturnedToNormalGame] = analyzeContext.returnedToNormalGame
    const [, setRetryMoment] = analyzeContext.retryMoment
    const [, setPlaying] = analyzeContext.playing

    const [reducedSummary, setReducedSummary] = useState(false)
    const [copyStatus, setCopyStatus] = useState<"idle" | "copied" | "failed">("idle")

    const componentRef = useRef<HTMLDivElement>(null)

    const accuracyModel = useMemo(() => getAccuracyModel(moves), [moves])
    const whiteRating = parsePlayerRating(players[0]?.elo)
    const blackRating = parsePlayerRating(players[1]?.elo)
    const opponentRatings = useMemo(() => ({ w: blackRating, b: whiteRating }), [blackRating, whiteRating])
    const playerRatings = useMemo(() => ({ w: whiteRating, b: blackRating }), [whiteRating, blackRating])

    const facts = useMemo(() => buildReviewFacts({ moves, players, result, openingName }), [moves, players, result, openingName])
    const keyMoments = useMemo(() => getKeyMoments(moves), [moves])

    const canExportPgn = data.format === "pgn" && Boolean(data.string.trim()) && moves.length > 1
    const canReanalyze = data.format === "pgn" && Boolean(data.string.trim())

    useEffect(() => {
        const observer = new ResizeObserver(entries => {
            entries.forEach(() => {
                setReducedSummary(window.innerWidth < reduceSummary)
            })
        })

        const component = componentRef.current

        if (!component) return
        observer.observe(component)

        return () => observer.disconnect()
    }, [])

    useEffect(() => {
        setCopyStatus("idle")
    }, [moves])

    const totalMoves = Math.max(0, moves.length - 1)

    function jumpToMove(index: number, showMoves: boolean) {
        const target = Math.min(Math.max(index, 0), totalMoves)
        if (showMoves) setTab("moves")
        if (target === moveNumber) return
        setAnimation(Math.abs(target - moveNumber) === 1)
        setForward(target > moveNumber)
        setMoveNumber(target)
    }

    function startReview() {
        setTab("moves")
        if (moveNumber > 0 && moveNumber < totalMoves) return
        jumpToMove(1, true)
    }

    function tryAgain(moment: KeyMoment) {
        const before = moves[moment.index - 1]
        const target = Math.max(0, moment.index - 1)

        setPlaying(false)
        setAnimation(false)
        setForward(true)
        setCustomLine({ moveNumber: -1, moves: [], arrows: {} })
        setReturnedToNormalGame(null)
        setRetryMoment({
            index: moment.index,
            san: moment.san,
            rating: moment.rating,
            label: getRatingLabel(moment.rating),
            moveLabel: moveRefLabel(moment.index, moment.san),
            bestMoveSan: before?.bestMoveSan ?? "",
        })
        setSandbox(true)
        setMoveNumber(target)
        setTab("moves")
    }

    function reanalyze(newDepth: number) {
        if (!canReanalyze || newDepth === depth) return
        setDepth(newDepth)
        setData({ format: "pgn", string: data.string })
    }

    function downloadPgn() {
        if (!canExportPgn) return

        const pgn = buildAnnotatedPgn(data.string, moves, { time, players, result })
        const blob = new Blob([pgn], { type: "application/x-chess-pgn;charset=utf-8" })
        const url = URL.createObjectURL(blob)
        const anchor = document.createElement("a")
        const baseName = `${players[0]?.name || "white"}-vs-${players[1]?.name || "black"}-d${depth}`
            .replace(/[^a-z0-9-_]+/gi, "-")
            .replace(/^-+|-+$/g, "") || "meso-review"

        anchor.href = url
        anchor.download = `${baseName}.pgn`
        document.body.appendChild(anchor)
        anchor.click()
        anchor.remove()
        URL.revokeObjectURL(url)
    }

    async function copySummary() {
        const keyLines = keyMoments.map(moment => `- ${moveRefLabel(moment.index, moment.san)} (${getRatingLabel(moment.rating)})`)
        const lines = facts.length ? [...facts] : ["No review summary yet."]
        if (keyLines.length) {
            lines.push("Key moments:", ...keyLines)
        }

        try {
            await navigator.clipboard.writeText(lines.join("\n"))
            setCopyStatus("copied")
        } catch {
            setCopyStatus("failed")
        }
        setTimeout(() => setCopyStatus("idle"), 2000)
    }

    const startReviewButton = (
        <button
            type="button"
            onClick={startReview}
            className="w-[85%] h-14 rounded-borderExtraRoundness text-xl font-extrabold text-white bg-backgroundBoxBoxHighlighted hover:bg-backgroundBoxBoxHighlightedHover transition-all hover:shadow-shadowBoxBoxHighlighted"
        >
            {moveNumber > 0 && moveNumber < totalMoves ? "Continue review" : "Start review"}
        </button>
    )

    return (
        <div ref={componentRef} className="flex flex-col gap-3 items-center">
            <GameChart
                setMoveNumber={index => {
                    if (index === moveNumber) {
                        setTab("moves")
                        return
                    }
                    setMoveNumber(index)
                    setTab("moves")
                }}
                moves={moves}
                container={container}
                moveNumber={moveNumber}
                setAnimation={setAnimation}
                setForward={setForward}
            />
            <PlayersAccuracy reducedSummary={reducedSummary} accuracy={accuracyModel.total} rated={accuracyModel.rated} players={players} events={accuracyModel.events} opponentRatings={opponentRatings} playerRatings={playerRatings} />
            {/* The page scrolls as a whole on small screens, so the button cannot
                stay at the bottom of the panel there. */}
            <div className="w-full flex justify-center vertical:hidden">{startReviewButton}</div>
            <hr className="border-neutral-600 w-[85%]" />
            <RatingCount moves={moves} />
            <hr className="border-neutral-600 w-[85%]" />
            <GameRating reducedSummary={reducedSummary} accuracy={accuracyModel.total} rated={accuracyModel.rated} accuracyPhases={accuracyModel.phases} phaseEvents={accuracyModel.phaseEvents} events={accuracyModel.events} opponentRatings={opponentRatings} playerRatings={playerRatings} />
            <hr className="border-neutral-600 w-[85%]" />
            {facts.length ? (
                <div className="w-[85%] bg-backgroundBoxBox rounded-borderRoundness px-3 py-2 flex flex-col gap-1">
                    <span className="text-xs uppercase tracking-wide font-bold text-foregroundGrey">Game review</span>
                    {facts.map((fact, index) => {
                        const separator = fact.indexOf(": ")
                        return (
                            <p key={index} className="text-xs text-foregroundGrey leading-snug">
                                {separator > 0 ? (
                                    <>
                                        <span className="font-bold text-foreground">{fact.slice(0, separator)}:</span> {fact.slice(separator + 2)}
                                    </>
                                ) : fact}
                            </p>
                        )
                    })}
                </div>
            ) : ""}
            <AccuracyDetails
                model={accuracyModel}
                players={players}
                moves={moves}
                result={result}
                onJumpToMove={index => jumpToMove(index, true)}
            />
            <KeyMoments
                moments={keyMoments}
                onJump={moment => jumpToMove(moment.index, true)}
                onTryAgain={tryAgain}
            />
            <AccuracyChart
                series={accuracyModel.series}
                moveNumber={moveNumber}
                totalMoves={totalMoves}
                onJumpToMove={index => jumpToMove(index, false)}
            />
            <div className="w-[85%] bg-backgroundBoxBox rounded-borderRoundness px-3 py-2 flex flex-col gap-2">
                <span className="text-xs uppercase tracking-wide font-bold text-foregroundGrey">Review tools</span>
                <div className="flex flex-row flex-wrap gap-2">
                    <button
                        type="button"
                        onClick={copySummary}
                        className="px-3 py-1.5 rounded-borderRoundness bg-backgroundBox text-xs font-bold text-foregroundGrey hover:bg-backgroundBoxBoxHover hover:text-foregroundHighlighted transition-colors"
                    >
                        {copyStatus === "copied" ? "Copied" : copyStatus === "failed" ? "Copy failed" : "Copy summary"}
                    </button>
                    {canExportPgn ? (
                        <button
                            type="button"
                            onClick={downloadPgn}
                            className="px-3 py-1.5 rounded-borderRoundness bg-backgroundBox text-xs font-bold text-foregroundGrey hover:bg-backgroundBoxBoxHover hover:text-foregroundHighlighted transition-colors"
                        >
                            Download annotated PGN
                        </button>
                    ) : ""}
                </div>
                {canReanalyze ? (
                    <div className="flex flex-col gap-1">
                        <span className="text-[11px] text-foregroundGrey">Scan depth: d{depth}. Re-analyze:</span>
                        <div className="flex flex-row flex-wrap gap-1.5">
                            {REVIEW_DEPTHS.map(option => (
                                <button
                                    key={option.depth}
                                    type="button"
                                    disabled={option.depth === depth}
                                    onClick={() => reanalyze(option.depth)}
                                    className="px-2.5 py-1 rounded-borderRoundness bg-backgroundBox text-[11px] font-bold text-foregroundGrey hover:bg-backgroundBoxBoxHover hover:text-foregroundHighlighted transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                                >
                                    {option.label} d{option.depth}
                                </button>
                            ))}
                        </div>
                        <span className="text-[11px] text-foregroundGrey">Saved reviews stay in Recent reviews until a new scan finishes.</span>
                    </div>
                ) : ""}
            </div>
            <RatingMethodology className="w-[85%]" />
            <div className="sticky bottom-0 z-10 w-full hidden vertical:flex justify-center pb-2 pt-4 bg-gradient-to-t from-backgroundPanel from-70% to-transparent">
                {startReviewButton}
            </div>
        </div>
    )
}
