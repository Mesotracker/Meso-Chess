"use client"

import { useEffect, useRef, useState } from "react"
import type { SkillPoint } from "@/engine/skillIndex"
import { formatSkillAxis, formatSkillIndex, SKILL_BONUS_WINDOW_DAYS, SKILL_WINDOW_DAYS } from "@/engine/skillIndex"
import { formatReportDate, formatReportDayKey } from "./format"
import { buildSmoothSkillPath } from "./skillCurve"

const HEIGHT = 210
const PADDING_LEFT = 46
const PADDING_RIGHT = 14
const PADDING_TOP = 16
const PADDING_BOTTOM = 26
const ALL_DOTS_LIMIT = 120

function clamp(value: number, min: number, max: number) {
    return Math.min(Math.max(value, min), max)
}

export function getSkillScale(values: number[]) {
    const highest = Math.max(1, ...values)
    const rough = highest / 4
    const power = Math.pow(10, Math.floor(Math.log10(Math.max(rough, 1))))
    const candidates = [1, 2, 2.5, 5, 10]
    const step = Math.max(1, (candidates.find(candidate => candidate * power >= rough) ?? 10) * power)
    const high = Math.ceil(highest / step) * step
    const ticks: number[] = []

    for (let value = 0; value <= high + step / 2; value += step) ticks.push(value)

    return { high, ticks }
}

export default function SkillTrend(props: { skill: { history: SkillPoint[] } }) {
    const { skill } = props
    const points = skill.history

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

    const hasTrend = points.length >= 1
    const innerWidth = Math.max(1, width - PADDING_LEFT - PADDING_RIGHT)
    const innerHeight = HEIGHT - PADDING_TOP - PADDING_BOTTOM
    const startTime = points[0]?.time ?? 0
    const endTime = points[points.length - 1]?.time ?? 0
    const timeSpan = endTime - startTime
    const scale = getSkillScale(points.map(point => point.index))
    const allDots = points.length <= ALL_DOTS_LIMIT

    function getX(point: SkillPoint, index: number) {
        if (points.length === 1) return PADDING_LEFT + innerWidth / 2
        const fraction = timeSpan > 0
            ? (point.time - startTime) / timeSpan
            : index / (points.length - 1)
        return PADDING_LEFT + clamp(fraction, 0, 1) * innerWidth
    }

    function getY(value: number) {
        return PADDING_TOP + (1 - clamp(value / Math.max(1, scale.high), 0, 1)) * innerHeight
    }

    function hoverPoint(e: React.MouseEvent<SVGSVGElement>) {
        if (!hasTrend) return
        if (points.length === 1) {
            setHovered(0)
            return
        }

        const bounds = e.currentTarget.getBoundingClientRect()
        if (!bounds.width) return

        const position = ((e.clientX - bounds.left) / bounds.width) * width
        const relation = clamp((position - PADDING_LEFT) / innerWidth, 0, 1)

        if (timeSpan <= 0) {
            setHovered(clamp(Math.round(relation * (points.length - 1)), 0, points.length - 1))
            return
        }

        const target = startTime + relation * timeSpan
        let bestIndex = 0
        let bestDistance = Infinity

        points.forEach((point, index) => {
            const distance = Math.abs(point.time - target)
            if (distance < bestDistance) {
                bestIndex = index
                bestDistance = distance
            }
        })

        setHovered(bestIndex)
    }

    function handleKeyDown(e: React.KeyboardEvent<SVGSVGElement>) {
        if (points.length < 2 || (e.key !== "ArrowLeft" && e.key !== "ArrowRight")) return
        e.preventDefault()

        const current = hovered === null ? points.length - 1 : hovered
        const next = e.key === "ArrowLeft" ? Math.max(0, current - 1) : Math.min(points.length - 1, current + 1)
        setHovered(next)
    }

    const activeIndex = hovered === null ? points.length - 1 : clamp(hovered, 0, Math.max(0, points.length - 1))
    const active = points[activeIndex]
    const heldFrom = active?.carriedFromDayKey ? formatReportDayKey(active.carriedFromDayKey) : "the last scored day"

    const activeLabel = active
        ? active.carried
            ? `${formatReportDate(active.time)} · held at skill ${formatSkillIndex(active.index)} (${active.level.label}) · ${active.gamesThatDay > 0 ? "no new score" : "no games"}`
            : `${formatReportDate(active.time)} · skill ${formatSkillIndex(active.index)} (${active.level.label}) · ${active.gamesThatDay} ${active.gamesThatDay === 1 ? "game" : "games"} that day`
        : "Oldest to newest"

    const activeDetail = active
        ? active.carried
            ? `No new score this day. Holding the last scored value from ${heldFrom}.`
            : `${active.games} ${active.games === 1 ? "game" : "games"} in last ${SKILL_WINDOW_DAYS} days · ${active.wins} ${active.wins === 1 ? "win" : "wins"} · ${(active.meanAccuracy * 100).toFixed(1)}% avg · ${active.greatMoves} great + ${active.brilliants} brilliant in last ${SKILL_BONUS_WINDOW_DAYS} days`
        : ""

    const curvePath = buildSmoothSkillPath(points.map((point, index) => ({
        x: getX(point, index),
        y: getY(point.index),
    })))

    return (
        <div className="bg-backgroundBox rounded-borderRoundness p-4 flex flex-col gap-2 min-w-0">
            <div className="flex flex-row flex-wrap justify-between items-baseline gap-2">
                <h2 className="font-extrabold text-lg text-foreground">Skill over time</h2>
                <span className="text-xs text-foregroundGrey">{activeLabel}</span>
            </div>
            <p className="text-[11px] text-foregroundGrey leading-snug">
                One point per day from the first to the last rated game. Each day uses the last {SKILL_WINDOW_DAYS} days for Elo, wins and accuracy, and the last {SKILL_BONUS_WINDOW_DAYS} days for great moves and brilliants. Days without a scored game hold the last score, so breaks do not drop to 0. A smooth curve joins the daily points.
            </p>
            {hasTrend ? (
                <>
                    <div ref={containerRef} className="w-full">
                        <svg
                            width={width}
                            height={HEIGHT}
                            tabIndex={0}
                            className="bg-evaluationBarBlack rounded-borderRoundness focus:outline-none focus-visible:ring-2 focus-visible:ring-backgroundBoxBoxHighlighted"
                            role="img"
                            aria-label={`Skill index over time across ${points.length} daily ${points.length === 1 ? "point" : "points"}. ${activeLabel}. Use left and right arrow keys to move through days.`}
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
                            <path
                                d={curvePath}
                                fill="none"
                                className="stroke-backgroundBoxBoxHighlightedHover stroke-2"
                                strokeLinejoin="round"
                                strokeLinecap="round"
                            />
                            {points.map((point, index) => {
                                const isActive = activeIndex === index
                                const showDot = allDots || !point.carried || isActive || index === 0 || index === points.length - 1
                                if (!showDot) return null

                                return (
                                    <circle
                                        key={point.dayKey}
                                        cx={getX(point, index)}
                                        cy={getY(point.index)}
                                        r={isActive ? 5 : point.carried ? 1.8 : 3}
                                        fill={point.level.color}
                                        opacity={point.carried && !isActive ? 0.6 : 1}
                                        stroke={isActive ? "var(--foreground)" : "var(--evaluationBarBlack)"}
                                        strokeWidth={isActive ? 2 : 1}
                                    >
                                        <title>{point.carried
                                            ? `${formatReportDate(point.time)}: skill ${formatSkillIndex(point.index)} held from ${point.carriedFromDayKey ? formatReportDayKey(point.carriedFromDayKey) : "an earlier day"} (${point.level.label})`
                                            : `${formatReportDate(point.time)}: skill ${formatSkillIndex(point.index)} (${point.level.label}) · ${point.gamesThatDay} ${point.gamesThatDay === 1 ? "game" : "games"} that day`}</title>
                                    </circle>
                                )
                            })}
                            {hovered !== null && points[hovered] ? (
                                <line
                                    x1={getX(points[hovered], hovered)}
                                    y1={PADDING_TOP}
                                    x2={getX(points[hovered], hovered)}
                                    y2={HEIGHT - PADDING_BOTTOM}
                                    className="stroke-white opacity-40 stroke-1"
                                />
                            ) : ""}
                        </svg>
                    </div>
                    <div className="flex flex-row justify-between gap-2 text-xs text-foregroundGrey">
                        <span>{formatReportDate(points[0].time)}</span>
                        <span className="hidden navTop:inline truncate">{activeDetail}</span>
                        <span>{formatReportDate(points[points.length - 1].time)}</span>
                    </div>
                </>
            ) : (
                <div className="h-[150px] bg-evaluationBarBlack rounded-borderRoundness flex items-center justify-center text-sm text-foregroundGrey text-center px-4">
                    Play rated games with great moves and brilliants to plot skill over time.
                </div>
            )}
        </div>
    )
}
