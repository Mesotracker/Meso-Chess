"use client"

import { useEffect, useMemo, useRef, useState } from "react"
import type { ReportGame } from "@/engine/playerReport"
import {
    buildFideEloHistory,
    FIDE_K_NEW,
    FIDE_K_STANDARD,
    FIDE_K_TOP,
    FIDE_NEW_GAME_LIMIT,
    FIDE_PROJECTION_MIN_GAMES,
    FIDE_PROJECTION_MIN_SPAN_DAYS,
    FIDE_TOP_RATING,
    projectFideElo,
} from "@/engine/fideElo"
import type { FideEloGame } from "@/engine/fideElo"
import { formatReportDate } from "./format"

const HEIGHT = 190
const PADDING_LEFT = 46
const PADDING_RIGHT = 14
const PADDING_TOP = 16
const PADDING_BOTTOM = 24
const PROJECTION_SHARE = 0.72

function signed(value: number) {
    return `${value >= 0 ? "+" : ""}${value}`
}

function resultLabel(result: "win" | "loss" | "draw") {
    if (result === "win") return "Win"
    if (result === "loss") return "Loss"
    return "Draw"
}

function resultDotClass(result: "win" | "loss" | "draw") {
    if (result === "win") return "fill-winGreen"
    if (result === "loss") return "fill-lossRed"
    return "fill-foregroundGrey"
}

function getScale(values: number[]) {
    const rawLow = Math.min(...values)
    const rawHigh = Math.max(...values)
    const padding = Math.max((rawHigh - rawLow) * 0.25, 30)
    let low = rawLow - padding
    let high = rawHigh + padding

    const roughStep = (high - low) / 3
    const power = Math.pow(10, Math.floor(Math.log10(Math.max(roughStep, 1))))
    const candidates = [1, 2, 2.5, 5, 10]
    const step = (candidates.find(candidate => candidate * power >= roughStep) ?? 10) * power

    low = Math.floor(low / step) * step
    high = Math.ceil(high / step) * step

    const ticks: number[] = []
    for (let value = low; value <= high + step / 2; value += step) {
        ticks.push(Math.round(value))
    }

    return { low, high, ticks }
}

interface ChartPoint {
    url: string,
    endTime: number,
    rating: number,
    game: FideEloGame | null,
}

export default function FideEloChart(props: { games: ReportGame[], accountGames?: number | null }) {
    const { games, accountGames } = props

    const ratedCount = useMemo(() => games.filter(game => game.rated && game.opponentRating > 0).length, [games])
    const priorGames = accountGames && accountGames > 0 ? Math.max(0, accountGames - ratedCount) : 0
    const history = useMemo(() => buildFideEloHistory(games, priorGames), [games, priorGames])
    const projection = useMemo(() => projectFideElo(history), [history])
    const containerRef = useRef<HTMLDivElement>(null)
    const [width, setWidth] = useState(600)
    const [hovered, setHovered] = useState<number | null>(null)

    useEffect(() => {
        function updateWidth() {
            setWidth(containerRef.current?.offsetWidth ?? 600)
        }

        updateWidth()
        window.addEventListener("resize", updateWidth)

        return () => window.removeEventListener("resize", updateWidth)
    }, [])

    const points: ChartPoint[] = history.games.length
        ? [
            { url: "__start__", endTime: history.startTime ?? history.games[0].endTime, rating: history.startRating, game: null },
            ...history.games.map(game => ({ url: game.url, endTime: game.endTime, rating: game.ratingAfter, game })),
        ]
        : []

    const hasHistory = points.length >= 2
    const scaleValues = points.map(point => point.rating)
    if (projection) scaleValues.push(projection.low, projection.high)
    const scale = hasHistory ? getScale(scaleValues) : { low: 0, high: 1, ticks: [] }
    const innerWidth = Math.max(1, width - PADDING_LEFT - PADDING_RIGHT)
    const innerHeight = HEIGHT - PADDING_TOP - PADDING_BOTTOM
    const historyWidth = innerWidth * (projection ? PROJECTION_SHARE : 1)
    const projectionX = PADDING_LEFT + innerWidth

    function getX(index: number) {
        if (points.length <= 1) return PADDING_LEFT
        return PADDING_LEFT + (index / (points.length - 1)) * historyWidth
    }

    const lastHistoryX = getX(points.length - 1)

    function getY(value: number) {
        return PADDING_TOP + (1 - (value - scale.low) / (scale.high - scale.low)) * innerHeight
    }

    function hoverPoint(e: React.MouseEvent<SVGSVGElement>) {
        if (!hasHistory) return

        const bounds = e.currentTarget.getBoundingClientRect()
        const position = ((e.clientX - bounds.left) / bounds.width) * width

        if (projection && position > lastHistoryX + 6) {
            setHovered(-1)
            return
        }

        const relation = (position - PADDING_LEFT) / Math.max(1, historyWidth)
        const index = Math.round(relation * (points.length - 1))

        setHovered(Math.min(Math.max(index, 0), points.length - 1))
    }

    function handleKeyDown(e: React.KeyboardEvent<SVGSVGElement>) {
        if (!hasHistory || (e.key !== "ArrowLeft" && e.key !== "ArrowRight")) return
        e.preventDefault()

        if (hovered === -1) {
            if (e.key === "ArrowLeft") setHovered(points.length - 1)
            return
        }

        const current = hovered === null ? points.length - 1 : hovered
        const next = e.key === "ArrowLeft" ? Math.max(0, current - 1) : Math.min(points.length - 1, current + 1)
        setHovered(next)
    }

    const projectionHover = hovered === -1 && projection !== null
    const activeIndex = hovered === null || hovered === -1 ? points.length - 1 : Math.min(hovered, points.length - 1)
    const active = points[activeIndex]

    let activeLabel = "Rated games, oldest to newest"
    if (projectionHover && projection) {
        activeLabel = `In 3 months · ${formatReportDate(projection.toTime)} · ${Math.round(projection.projectedRating)} Elo (likely ${Math.round(projection.low)}–${Math.round(projection.high)})`
    } else if (active) {
        if (active.game) {
            const before = Math.round(active.game.ratingBefore)
            const after = Math.round(active.game.ratingAfter)
            activeLabel = `${formatReportDate(active.game.endTime)} · vs ${active.game.opponent} (${active.game.opponentRating}) · ${resultLabel(active.game.result)} · ${after} Elo (${signed(after - before)})`
        } else {
            activeLabel = `Start · ${Math.round(active.rating)} Elo · ${formatReportDate(active.endTime)}`
        }
    }

    const latest = history.games[history.games.length - 1]
    const startRounded = Math.round(history.startRating)
    const latestRounded = latest ? Math.round(latest.ratingAfter) : 0
    const projectedRounded = projection ? Math.round(projection.projectedRating) : 0
    const projectedLow = projection ? Math.round(projection.low) : 0
    const projectedHigh = projection ? Math.round(projection.high) : 0

    return (
        <div className="bg-backgroundBox rounded-borderRoundness p-4 flex flex-col gap-2 min-w-0">
            <div className="flex flex-row flex-wrap justify-between items-baseline gap-2">
                <h2 className="font-extrabold text-lg text-foreground">FIDE-style Elo over time</h2>
                <span className="text-xs text-foregroundGrey">{activeLabel}</span>
            </div>
            <p className="text-xs text-foregroundGrey leading-snug">
                Rated games only. Each result moves the rating by the FIDE expected score against the opponent&apos;s rating and the K-factor
                ({FIDE_K_NEW} for the first {FIDE_NEW_GAME_LIMIT} games, {FIDE_K_STANDARD} below {FIDE_TOP_RATING}, {FIDE_K_TOP} at {FIDE_TOP_RATING}+),
                starting from the earliest Chess.com rating in this range.
                {priorGames > 0
                    ? ` The K-factor count starts from ${priorGames} earlier account ${priorGames === 1 ? "game" : "games"}, so the same game keeps the same K across report ranges.`
                    : " The K-factor counts rated games in this range when account game totals are not available."}
                {" "}The dashed line projects 3 months ahead, leaning toward the last week&apos;s trend over the full straight-line fit; the shaded band is the likely range, covering last week&apos;s overall change, the line-fit error and the straight-line estimate.
            </p>
            {hasHistory ? (
                <>
                    <div ref={containerRef} className="w-full">
                        <svg
                            width={width}
                            height={HEIGHT}
                            tabIndex={0}
                            className="bg-evaluationBarBlack rounded-borderRoundness focus:outline-none focus-visible:ring-2 focus-visible:ring-backgroundBoxBoxHighlighted"
                            role="img"
                            aria-label={`FIDE-style Elo across rated games with a three-month projection. ${activeLabel}. Use left and right arrow keys to move through games.`}
                            onMouseMove={hoverPoint}
                            onMouseLeave={() => setHovered(null)}
                            onClick={hoverPoint}
                            onKeyDown={handleKeyDown}
                        >
                            {scale.ticks.map(tick => (
                                <g key={tick}>
                                    <line x1={PADDING_LEFT} y1={getY(tick)} x2={width - PADDING_RIGHT} y2={getY(tick)} className="stroke-foregroundGrey opacity-20 stroke-1" />
                                    <text x={PADDING_LEFT - 6} y={getY(tick) + 3} textAnchor="end" fontSize={9} className="fill-foregroundGrey">{tick}</text>
                                </g>
                            ))}
                            {projection ? (
                                <>
                                    <polygon
                                        points={`${lastHistoryX},${getY(latest.ratingAfter)} ${projectionX},${getY(projection.high)} ${projectionX},${getY(projection.low)}`}
                                        className="fill-backgroundBoxBoxHighlighted"
                                        fillOpacity={0.16}
                                    >
                                        <title>{`Likely range in 3 months: ${projectedLow}–${projectedHigh} Elo`}</title>
                                    </polygon>
                                    <line
                                        x1={lastHistoryX}
                                        y1={PADDING_TOP}
                                        x2={lastHistoryX}
                                        y2={HEIGHT - PADDING_BOTTOM}
                                        className="stroke-foregroundGrey opacity-30 stroke-1"
                                        strokeDasharray="2 4"
                                    />
                                    <line
                                        x1={lastHistoryX}
                                        y1={getY(latest.ratingAfter)}
                                        x2={projectionX}
                                        y2={getY(projection.projectedRating)}
                                        className="stroke-backgroundBoxBoxHighlightedHover stroke-2"
                                        strokeDasharray="5 4"
                                        strokeLinecap="round"
                                    >
                                        <title>{`3-month projection: ${projectedRounded} Elo (${signed(projectedRounded - latestRounded)})`}</title>
                                    </line>
                                    <circle
                                        cx={projectionX}
                                        cy={getY(projection.projectedRating)}
                                        r={4}
                                        className="fill-backgroundBoxBoxHighlightedHover stroke-white"
                                        strokeWidth={1.5}
                                    >
                                        <title>{`In 3 months: ${projectedRounded} Elo · likely range ${projectedLow}–${projectedHigh} Elo`}</title>
                                    </circle>
                                </>
                            ) : ""}
                            <polyline
                                points={points.map((point, index) => `${getX(index)},${getY(point.rating)}`).join(" ")}
                                fill="none"
                                className="stroke-backgroundBoxBoxHighlightedHover stroke-2"
                                strokeLinejoin="round"
                                strokeLinecap="round"
                            />
                            {points.map((point, index) => {
                                const isActive = hovered === index
                                const dotClass = point.game ? resultDotClass(point.game.result) : "fill-backgroundBoxBoxHighlightedHover"
                                const title = point.game
                                    ? `${formatReportDate(point.game.endTime)} · vs ${point.game.opponent} (${point.game.opponentRating}) · ${resultLabel(point.game.result)}: ${Math.round(point.game.ratingBefore)} → ${Math.round(point.game.ratingAfter)} Elo (${signed(Math.round(point.game.ratingAfter) - Math.round(point.game.ratingBefore))}, K=${point.game.kFactor})`
                                    : `Start rating: ${Math.round(point.rating)} Elo (Chess.com rating from the earliest rated game)`

                                return (
                                    <circle
                                        key={point.url}
                                        cx={getX(index)}
                                        cy={getY(point.rating)}
                                        r={isActive ? 5 : 3}
                                        className={`${dotClass} ${isActive ? "stroke-white stroke-2" : ""}`}
                                    >
                                        <title>{title}</title>
                                    </circle>
                                )
                            })}
                            {hovered !== null && hovered >= 0 ? (
                                <line x1={getX(hovered)} y1={PADDING_TOP} x2={getX(hovered)} y2={HEIGHT - PADDING_BOTTOM} className="stroke-white opacity-40 stroke-1" />
                            ) : ""}
                        </svg>
                    </div>
                    <div className="flex flex-row flex-wrap justify-between gap-x-3 gap-y-1 text-xs text-foregroundGrey">
                        <span>{formatReportDate(points[0].endTime)}</span>
                        <span>Start {startRounded} → Now {latestRounded} Elo ({signed(latestRounded - startRounded)}) · {history.games.length} rated {history.games.length === 1 ? "game" : "games"}</span>
                        <span>{projection ? `In 3 months · ${formatReportDate(projection.toTime)}` : formatReportDate(points[points.length - 1].endTime)}</span>
                    </div>
                    {projection ? (
                        <div className="bg-backgroundBoxBox rounded-borderRoundness px-3 py-2 flex flex-row flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                            <span className="text-xs uppercase tracking-wide font-bold text-foregroundGrey">3-month projection</span>
                            <span className="text-base font-extrabold text-foreground">
                                {projectedRounded} Elo <span className="text-xs font-bold text-backgroundBoxBoxHighlightedHover">({signed(projectedRounded - latestRounded)})</span>
                            </span>
                            <span className="text-xs text-foregroundGrey">Likely {projectedLow}–{projectedHigh} Elo · by {formatReportDate(projection.toTime)}</span>
                        </div>
                    ) : (
                        <p className="text-xs text-foregroundGrey">
                            Play at least {FIDE_PROJECTION_MIN_GAMES} rated games across at least {FIDE_PROJECTION_MIN_SPAN_DAYS} days to project the next 3 months.
                        </p>
                    )}
                </>
            ) : (
                <div className="h-[150px] bg-evaluationBarBlack rounded-borderRoundness flex items-center justify-center text-sm text-foregroundGrey text-center px-4">
                    Play at least one rated standard game in this range to plot a FIDE-style Elo.
                </div>
            )}
        </div>
    )
}
