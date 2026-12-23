"use client"

import { useEffect, useMemo, useRef, useState } from "react"
import type { ReportGame } from "@/engine/playerReport"
import { buildFideEloHistory } from "@/engine/fideElo"
import type { FideEloGame } from "@/engine/fideElo"
import { formatReportDate } from "./format"

const HEIGHT = 190
const PADDING_LEFT = 46
const PADDING_RIGHT = 14
const PADDING_TOP = 16
const PADDING_BOTTOM = 24
const ALL_DOTS_LIMIT = 120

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

export function getEloScale(values: number[]) {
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
    const allDots = points.length <= ALL_DOTS_LIMIT
    const scale = hasHistory ? getEloScale(points.map(point => point.rating)) : { low: 0, high: 1, ticks: [] }
    const innerWidth = Math.max(1, width - PADDING_LEFT - PADDING_RIGHT)
    const innerHeight = HEIGHT - PADDING_TOP - PADDING_BOTTOM

    function getX(index: number) {
        if (points.length <= 1) return PADDING_LEFT
        return PADDING_LEFT + (index / (points.length - 1)) * innerWidth
    }

    function getY(value: number) {
        return PADDING_TOP + (1 - (value - scale.low) / (scale.high - scale.low)) * innerHeight
    }

    function hoverPoint(e: React.MouseEvent<SVGSVGElement>) {
        if (!hasHistory) return

        const bounds = e.currentTarget.getBoundingClientRect()
        if (!bounds.width) return

        const position = ((e.clientX - bounds.left) / bounds.width) * width
        const relation = (position - PADDING_LEFT) / Math.max(1, innerWidth)
        const index = Math.round(relation * (points.length - 1))

        setHovered(Math.min(Math.max(index, 0), points.length - 1))
    }

    function handleKeyDown(e: React.KeyboardEvent<SVGSVGElement>) {
        if (!hasHistory || (e.key !== "ArrowLeft" && e.key !== "ArrowRight")) return
        e.preventDefault()

        const current = hovered === null ? points.length - 1 : hovered
        const next = e.key === "ArrowLeft" ? Math.max(0, current - 1) : Math.min(points.length - 1, current + 1)
        setHovered(next)
    }

    const activeIndex = hovered === null ? points.length - 1 : Math.min(hovered, points.length - 1)
    const active = points[activeIndex]

    let activeLabel = "Rated games, oldest to newest"
    if (active) {
        if (active.game) {
            const before = Math.round(active.game.ratingBefore)
            const after = Math.round(active.game.ratingAfter)
            activeLabel = `${formatReportDate(active.game.endTime)} · vs ${active.game.opponent} (${active.game.opponentRating}) · ${resultLabel(active.game.result)} · ${after} rating (${signed(after - before)})`
        } else {
            activeLabel = `Start · ${Math.round(active.rating)} rating · ${formatReportDate(active.endTime)}`
        }
    }

    const latest = history.games[history.games.length - 1]
    const startRounded = Math.round(history.startRating)
    const latestRounded = latest ? Math.round(latest.ratingAfter) : 0

    return (
        <div className="bg-backgroundBox rounded-borderRoundness p-4 flex flex-col gap-2 min-w-0">
            <div className="flex flex-row flex-wrap justify-between items-baseline gap-2">
                <h2 className="font-extrabold text-lg text-foreground">Chess.com rating trend</h2>
                <span className="text-xs text-foregroundGrey">{activeLabel}</span>
            </div>
            <p className="text-xs text-foregroundGrey leading-snug">
                FIDE-style calculation from your Chess.com ratings and results. This is your rated-game rating, not the estimated playing Elo from move accuracy.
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
                            aria-label={`Chess.com rating across rated games. ${activeLabel}. Use left and right arrow keys to move through games.`}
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
                            <polyline
                                points={points.map((point, index) => `${getX(index)},${getY(point.rating)}`).join(" ")}
                                fill="none"
                                className="stroke-backgroundBoxBoxHighlightedHover stroke-2"
                                strokeLinejoin="round"
                                strokeLinecap="round"
                            />
                            {points.map((point, index) => {
                                const isActive = hovered === index
                                const showDot = allDots || isActive || index === 0 || index === points.length - 1
                                if (!showDot) return null
                                const dotClass = point.game ? resultDotClass(point.game.result) : "fill-backgroundBoxBoxHighlightedHover"
                                const title = point.game
                                    ? `${formatReportDate(point.game.endTime)} · vs ${point.game.opponent} (${point.game.opponentRating}) · ${resultLabel(point.game.result)}: ${Math.round(point.game.ratingBefore)} → ${Math.round(point.game.ratingAfter)} rating (${signed(Math.round(point.game.ratingAfter) - Math.round(point.game.ratingBefore))}, K=${point.game.kFactor})`
                                    : `Start rating: ${Math.round(point.rating)} (Chess.com rating from the earliest rated game)`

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
                            {hovered !== null ? (
                                <line x1={getX(hovered)} y1={PADDING_TOP} x2={getX(hovered)} y2={HEIGHT - PADDING_BOTTOM} className="stroke-white opacity-40 stroke-1" />
                            ) : ""}
                        </svg>
                    </div>
                    <div className="flex flex-row flex-wrap justify-between gap-x-3 gap-y-1 text-xs text-foregroundGrey">
                        <span>{formatReportDate(points[0].endTime)}</span>
                        <span>Start {startRounded} → Now {latestRounded} rating ({signed(latestRounded - startRounded)}) · {history.games.length} rated {history.games.length === 1 ? "game" : "games"}</span>
                        <span>{formatReportDate(points[points.length - 1].endTime)}</span>
                    </div>
                </>
            ) : (
                <div className="h-[150px] bg-evaluationBarBlack rounded-borderRoundness flex items-center justify-center text-sm text-foregroundGrey text-center px-4">
                    Play at least one rated standard game in this range to plot your Chess.com rating.
                </div>
            )}
        </div>
    )
}
