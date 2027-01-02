"use client"

import { useEffect, useRef, useState } from "react"
import type { SkillDailyPoint } from "@/engine/skillIndex"
import { formatSkillAxis, formatSkillIndex, SKILL_BONUS_WINDOW_DAYS, SKILL_MAX_PLAY_DAY_SWING, SKILL_WINDOW_DAYS } from "@/engine/skillIndex"
import { formatReportDay } from "./format"
import { getSkillScale } from "./skillTrend"

const HEIGHT = 210
const PADDING_LEFT = 46
const PADDING_RIGHT = 14
const PADDING_TOP = 16
const PADDING_BOTTOM = 26

function clamp(value: number, min: number, max: number) {
    return Math.min(Math.max(value, min), max)
}

export default function SkillDailyChart(props: { points: SkillDailyPoint[] }) {
    const { points } = props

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

    const hasData = points.length >= 2
    const innerWidth = Math.max(1, width - PADDING_LEFT - PADDING_RIGHT)
    const innerHeight = HEIGHT - PADDING_TOP - PADDING_BOTTOM
    const scale = getSkillScale(points.map(point => point.index))

    function getX(index: number) {
        if (points.length <= 1) return PADDING_LEFT
        return PADDING_LEFT + (index / (points.length - 1)) * innerWidth
    }

    function getY(value: number) {
        return PADDING_TOP + (1 - clamp(value / Math.max(1, scale.high), 0, 1)) * innerHeight
    }

    function hoverPoint(e: React.MouseEvent<SVGSVGElement>) {
        if (!hasData) return

        const bounds = e.currentTarget.getBoundingClientRect()
        if (!bounds.width) return

        const position = ((e.clientX - bounds.left) / bounds.width) * width
        const relation = clamp((position - PADDING_LEFT) / innerWidth, 0, 1)
        setHovered(clamp(Math.round(relation * (points.length - 1)), 0, points.length - 1))
    }

    function handleKeyDown(e: React.KeyboardEvent<SVGSVGElement>) {
        if (!hasData || (e.key !== "ArrowLeft" && e.key !== "ArrowRight")) return
        e.preventDefault()

        const current = hovered === null ? points.length - 1 : hovered
        const next = e.key === "ArrowLeft" ? Math.max(0, current - 1) : Math.min(points.length - 1, current + 1)
        setHovered(next)
    }

    const activeIndex = hovered === null ? points.length - 1 : clamp(hovered, 0, Math.max(0, points.length - 1))
    const active = points[activeIndex]

    const activeLabel = active
        ? `${formatReportDay(active.dayStart)} · skill ${formatSkillIndex(active.index)} (${active.level.label}) · ${active.gamesThatDay} ${active.gamesThatDay === 1 ? "game" : "games"} that day`
        : "First to last day"

    const activeDetail = active
        ? `${active.games} ${active.games === 1 ? "game" : "games"} in last ${SKILL_WINDOW_DAYS} days · ${active.wins} ${active.wins === 1 ? "win" : "wins"} · ${(active.meanAccuracy * 100).toFixed(1)}% avg · ${active.elo} Elo · ${active.greatMoves} great + ${active.brilliants} brilliant in last ${SKILL_BONUS_WINDOW_DAYS} days`
        : ""

    return (
        <div className="bg-backgroundBox rounded-borderRoundness p-4 flex flex-col gap-2 min-w-0">
            <div className="flex flex-row flex-wrap justify-between items-baseline gap-2">
                <h2 className="font-extrabold text-lg text-foreground">Skill day by day</h2>
                <span className="text-xs text-foregroundGrey">{activeLabel}</span>
            </div>
            <p className="text-[11px] text-foregroundGrey leading-snug">
                Shown for intervals of {points.length} days. Each point is the skill index for that day: Elo, wins and mean accuracy from the last {SKILL_WINDOW_DAYS} days; great moves and brilliants from the last {SKILL_BONUS_WINDOW_DAYS} days. Not cumulative. The plotted index moves by at most {SKILL_MAX_PLAY_DAY_SWING} points from one play day to the next, and rest days keep the last plotted value. Dots mark days with games.
            </p>
            {hasData ? (
                <>
                    <div ref={containerRef} className="w-full">
                        <svg
                            width={width}
                            height={HEIGHT}
                            tabIndex={0}
                            className="bg-evaluationBarBlack rounded-borderRoundness focus:outline-none focus-visible:ring-2 focus-visible:ring-backgroundBoxBoxHighlighted"
                            role="img"
                            aria-label={`Skill index day by day across ${points.length} days. ${activeLabel}. Use left and right arrow keys to move through days.`}
                            onMouseMove={hoverPoint}
                            onMouseLeave={() => setHovered(null)}
                            onClick={hoverPoint}
                            onKeyDown={handleKeyDown}
                        >
                            {scale.ticks.map(tick => (
                                <g key={tick}>
                                    <line x1={PADDING_LEFT} y1={getY(tick)} x2={width - PADDING_RIGHT} y2={getY(tick)} className="stroke-foregroundGrey opacity-20 stroke-1" />
                                    <text x={PADDING_LEFT - 6} y={getY(tick) + 3} textAnchor="end" fontSize={9} className="fill-foregroundGrey">{formatSkillAxis(tick)}</text>
                                </g>
                            ))}
                            <polyline
                                points={points.map((point, index) => `${getX(index)},${getY(point.index)}`).join(" ")}
                                fill="none"
                                className="stroke-backgroundBoxBoxHighlightedHover stroke-2"
                                strokeLinejoin="round"
                                strokeLinecap="round"
                            />
                            {points.map((point, index) => {
                                const isActive = activeIndex === index
                                const showDot = point.gamesThatDay > 0 || isActive || index === 0 || index === points.length - 1
                                if (!showDot) return null

                                return (
                                    <circle
                                        key={point.dayKey}
                                        cx={getX(index)}
                                        cy={getY(point.index)}
                                        r={isActive ? 5 : 2.5}
                                        fill={point.level.color}
                                        stroke={isActive ? "var(--foreground)" : "var(--evaluationBarBlack)"}
                                        strokeWidth={isActive ? 2 : 1}
                                    >
                                        <title>{`${formatReportDay(point.dayStart)}: skill ${formatSkillIndex(point.index)} (${point.level.label}) · ${point.gamesThatDay} ${point.gamesThatDay === 1 ? "game" : "games"}`}</title>
                                    </circle>
                                )
                            })}
                            {hovered !== null && points[hovered] ? (
                                <line
                                    x1={getX(hovered)}
                                    y1={PADDING_TOP}
                                    x2={getX(hovered)}
                                    y2={HEIGHT - PADDING_BOTTOM}
                                    className="stroke-white opacity-40 stroke-1"
                                />
                            ) : ""}
                        </svg>
                    </div>
                    <div className="flex flex-row justify-between gap-2 text-xs text-foregroundGrey">
                        <span>{formatReportDay(points[0].dayStart)}</span>
                        <span className="hidden navTop:inline truncate">{activeDetail}</span>
                        <span>{formatReportDay(points[points.length - 1].dayStart)}</span>
                    </div>
                </>
            ) : (
                <div className="h-[150px] bg-evaluationBarBlack rounded-borderRoundness flex items-center justify-center text-sm text-foregroundGrey text-center px-4">
                    Day-by-day skill needs at least two days of games.
                </div>
            )}
        </div>
    )
}
