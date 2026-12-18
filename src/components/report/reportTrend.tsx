"use client"

import { useEffect, useRef, useState } from "react"
import type { ReportGame } from "@/engine/playerReport"
import { formatReportDate } from "./format"

const HEIGHT = 190
const PADDING_LEFT = 34
const PADDING_RIGHT = 14
const PADDING_TOP = 16
const PADDING_BOTTOM = 24
const TICKS = [25, 50, 75, 100]

export default function ReportTrend(props: { games: ReportGame[] }) {
    const { games } = props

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

    const points = games.filter(game => game.accuracy !== null)
    const values = points.map(game => game.accuracy as number)
    const hasTrend = points.length >= 2
    const innerWidth = Math.max(1, width - PADDING_LEFT - PADDING_RIGHT)
    const innerHeight = HEIGHT - PADDING_TOP - PADDING_BOTTOM

    function getX(index: number) {
        if (points.length <= 1) return PADDING_LEFT
        return PADDING_LEFT + (index / (points.length - 1)) * innerWidth
    }

    function getY(value: number) {
        return PADDING_TOP + (1 - value / 100) * innerHeight
    }

    function hoverPoint(e: React.MouseEvent<SVGSVGElement>) {
        if (!hasTrend) return

        const bounds = e.currentTarget.getBoundingClientRect()
        const position = e.clientX - bounds.left
        const relation = (position - PADDING_LEFT) / innerWidth
        const index = Math.round(relation * (points.length - 1))

        setHovered(Math.min(Math.max(index, 0), points.length - 1))
    }

    function handleKeyDown(e: React.KeyboardEvent<SVGSVGElement>) {
        if (!hasTrend || (e.key !== "ArrowLeft" && e.key !== "ArrowRight")) return
        e.preventDefault()
        const current = hovered === null ? points.length - 1 : hovered
        const next = e.key === "ArrowLeft" ? Math.max(0, current - 1) : Math.min(points.length - 1, current + 1)
        setHovered(next)
    }

    const average = values.length ? values.reduce((total, value) => total + value, 0) / values.length : 0
    const active = hovered !== null ? points[hovered] : points[points.length - 1]

    return (
        <div className="bg-backgroundBox rounded-borderRoundness p-4 flex flex-col gap-2">
            <div className="flex flex-row flex-wrap justify-between items-baseline gap-2">
                <h2 className="font-extrabold text-lg text-foreground">Accuracy trend</h2>
                <span className="text-xs text-foregroundGrey">
                    {active && active.accuracy !== null
                        ? `${formatReportDate(active.endTime)} · vs ${active.opponent} · ${active.accuracy.toFixed(1)}% accuracy${active.elo ? ` · ${active.elo} Elo` : ""}`
                        : "Oldest to newest"}
                </span>
            </div>
            {hasTrend ? (
                <>
                    <div ref={containerRef} className="w-full">
                        <svg
                            width={width}
                            height={HEIGHT}
                            tabIndex={0}
                            className="bg-evaluationBarBlack rounded-borderRoundness focus:outline-none focus-visible:ring-2 focus-visible:ring-backgroundBoxBoxHighlighted"
                            role="img"
                            aria-label="Accuracy across scanned games. Use left and right arrow keys to move through games."
                            onMouseMove={hoverPoint}
                            onMouseLeave={() => setHovered(null)}
                            onClick={hoverPoint}
                            onKeyDown={handleKeyDown}
                        >
                            {TICKS.map(tick => (
                                <g key={tick}>
                                    <line x1={PADDING_LEFT} y1={getY(tick)} x2={width - PADDING_RIGHT} y2={getY(tick)} className="stroke-foregroundGrey opacity-20 stroke-1" />
                                    <text x={PADDING_LEFT - 6} y={getY(tick) + 3} textAnchor="end" fontSize={9} className="fill-foregroundGrey">{tick}</text>
                                </g>
                            ))}
                            <line x1={PADDING_LEFT} y1={getY(average)} x2={width - PADDING_RIGHT} y2={getY(average)} className="stroke-foregroundGrey opacity-50 stroke-1" strokeDasharray="4 4" />
                            <polyline
                                points={points.map((game, index) => `${getX(index)},${getY(game.accuracy ?? 0)}`).join(" ")}
                                fill="none"
                                className="stroke-backgroundBoxBoxHighlightedHover stroke-2"
                                strokeLinejoin="round"
                                strokeLinecap="round"
                            />
                            {points.map((game, index) => {
                                const isActive = hovered === index

                                return (
                                    <circle
                                        key={game.url}
                                        cx={getX(index)}
                                        cy={getY(game.accuracy ?? 0)}
                                        r={isActive ? 5 : 2.5}
                                        className={isActive ? "fill-white stroke-backgroundBoxBoxHighlightedHover stroke-2" : "fill-backgroundBoxBoxHighlightedHover"}
                                    >
                                        <title>{`${formatReportDate(game.endTime)} · vs ${game.opponent}: ${(game.accuracy ?? 0).toFixed(1)}%`}</title>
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
                    Play at least two ratable games in this range to plot a trend.
                </div>
            )}
        </div>
    )
}
