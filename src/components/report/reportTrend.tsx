"use client"

import { useEffect, useRef, useState } from "react"
import type { ReportGame } from "@/engine/playerReport"
import { formatReportDate } from "./format"

const HEIGHT = 190
const PADDING_LEFT = 34
const PADDING_RIGHT = 14
const PADDING_TOP = 16
const PADDING_BOTTOM = 24
const NICE_STEPS = [50, 100, 200, 250, 500, 1000]

export type ReportTrendMetric = "accuracy" | "elo"

function getValue(game: ReportGame, metric: ReportTrendMetric) {
    return metric === "elo" ? game.elo : game.accuracy
}

function formatValue(value: number, metric: ReportTrendMetric) {
    return metric === "elo" ? `${Math.round(value)} Elo` : `${value.toFixed(1)}%`
}

function getDomain(values: number[], metric: ReportTrendMetric) {
    if (metric === "accuracy") return { min: 0, max: 100, ticks: [25, 50, 75, 100] }
    if (!values.length) return { min: 0, max: 100, ticks: [] as number[] }

    // Elo has no fixed range, so pad the games on show and round the axis to
    // sensible 50-point steps that keep the line off the edges.
    const lowest = Math.min(...values)
    const highest = Math.max(...values)
    const padding = Math.max(25, (highest - lowest) * 0.15)
    const min = Math.max(0, Math.floor((lowest - padding) / 50) * 50)
    const max = Math.ceil((highest + padding) / 50) * 50
    const step = NICE_STEPS.find(size => size >= (max - min) / 4) ?? 1000
    const ticks: number[] = []

    for (let tick = min; tick <= max; tick += step) ticks.push(tick)

    return { min, max, ticks }
}

export default function ReportTrend(props: { games: ReportGame[], metric?: ReportTrendMetric }) {
    const { games, metric = "accuracy" } = props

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

    const points = games.filter(game => {
        const value = getValue(game, metric)
        return value !== null && (metric === "accuracy" || value > 0)
    })
    const values = points.map(game => getValue(game, metric) as number)
    const hasTrend = points.length >= 2
    const innerWidth = Math.max(1, width - PADDING_LEFT - PADDING_RIGHT)
    const innerHeight = HEIGHT - PADDING_TOP - PADDING_BOTTOM
    const domain = getDomain(values, metric)

    function getX(index: number) {
        if (points.length <= 1) return PADDING_LEFT
        return PADDING_LEFT + (index / (points.length - 1)) * innerWidth
    }

    function getY(value: number) {
        return PADDING_TOP + (1 - (value - domain.min) / Math.max(1, domain.max - domain.min)) * innerHeight
    }

    function hoverPoint(e: React.MouseEvent<SVGSVGElement>) {
        if (!hasTrend) return

        const bounds = e.currentTarget.getBoundingClientRect()
        const position = e.clientX - bounds.left
        const relation = (position - PADDING_LEFT) / innerWidth
        const index = Math.round(relation * (points.length - 1))

        setHovered(Math.min(Math.max(index, 0), points.length - 1))
    }

    const average = values.length ? values.reduce((total, value) => total + value, 0) / values.length : 0
    const active = hovered !== null ? points[hovered] : points[points.length - 1]
    const activeValue = active ? getValue(active, metric) : null

    return (
        <div className="bg-backgroundBox rounded-borderRoundness p-4 flex flex-col gap-2">
            <div className="flex flex-row flex-wrap justify-between items-baseline gap-2">
                <h2 className="font-extrabold text-lg text-foreground">{metric === "elo" ? "Elo over time" : "Accuracy trend"}</h2>
                <span className="text-xs text-foregroundGrey">
                    {active && activeValue !== null
                        ? `${formatReportDate(active.endTime)} · vs ${active.opponent} · ${formatValue(activeValue, metric)}${metric === "elo"
                            ? active.accuracy !== null ? ` · ${active.accuracy.toFixed(1)}% accuracy` : ""
                            : active.elo ? ` · ${active.elo} Elo` : ""}`
                        : "Oldest to newest"}
                </span>
            </div>
            {hasTrend ? (
                <>
                    <div ref={containerRef} className="w-full">
                        <svg
                            width={width}
                            height={HEIGHT}
                            className="bg-evaluationBarBlack rounded-borderRoundness"
                            role="img"
                            aria-label={metric === "elo" ? "Estimated playing Elo across scanned games" : "Accuracy across scanned games"}
                            onMouseMove={hoverPoint}
                            onMouseLeave={() => setHovered(null)}
                            onClick={hoverPoint}
                        >
                            {domain.ticks.map(tick => (
                                <g key={tick}>
                                    <line x1={PADDING_LEFT} y1={getY(tick)} x2={width - PADDING_RIGHT} y2={getY(tick)} className="stroke-foregroundGrey opacity-20 stroke-1" />
                                    <text x={PADDING_LEFT - 6} y={getY(tick) + 3} textAnchor="end" fontSize={9} className="fill-foregroundGrey">{tick}</text>
                                </g>
                            ))}
                            <line x1={PADDING_LEFT} y1={getY(average)} x2={width - PADDING_RIGHT} y2={getY(average)} className="stroke-foregroundGrey opacity-50 stroke-1" strokeDasharray="4 4" />
                            <polyline
                                points={points.map((game, index) => `${getX(index)},${getY(getValue(game, metric) ?? 0)}`).join(" ")}
                                fill="none"
                                className="stroke-backgroundBoxBoxHighlightedHover stroke-2"
                                strokeLinejoin="round"
                                strokeLinecap="round"
                            />
                            {points.map((game, index) => {
                                const isActive = hovered === index
                                const value = getValue(game, metric) ?? 0

                                return (
                                    <circle
                                        key={game.url}
                                        cx={getX(index)}
                                        cy={getY(value)}
                                        r={isActive ? 5 : 2.5}
                                        className={isActive ? "fill-white stroke-backgroundBoxBoxHighlightedHover stroke-2" : "fill-backgroundBoxBoxHighlightedHover"}
                                    >
                                        <title>{`${formatReportDate(game.endTime)} · vs ${game.opponent}: ${formatValue(value, metric)}`}</title>
                                    </circle>
                                )
                            })}
                            {hovered !== null ? (
                                <line x1={getX(hovered)} y1={PADDING_TOP} x2={getX(hovered)} y2={HEIGHT - PADDING_BOTTOM} className="stroke-white opacity-40 stroke-1" />
                            ) : ""}
                        </svg>
                    </div>
                    <div className="flex flex-row justify-between text-xs text-foregroundGrey">
                        <span>{formatReportDate(points[0].endTime)}</span>
                        <span>{formatReportDate(points[points.length - 1].endTime)}</span>
                    </div>
                </>
            ) : (
                <div className="h-[150px] bg-evaluationBarBlack rounded-borderRoundness flex items-center justify-center text-sm text-foregroundGrey text-center px-4">
                    {metric === "elo"
                        ? "Play at least two ratable games in this range to plot a rating trend."
                        : "Play at least two ratable games in this range to plot a trend."}
                </div>
            )}
        </div>
    )
}
