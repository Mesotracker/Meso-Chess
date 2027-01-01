"use client"

import { useEffect, useMemo, useRef, useState } from "react"
import type { ReportGame, ReportSummary } from "@/engine/playerReport"
import type { SkillPoint } from "@/engine/skillIndex"
import { formatSkillAxis, formatSkillIndex } from "@/engine/skillIndex"
import { buildFideEloHistory } from "@/engine/fideElo"
import type { FideEloGame, FideEloHistory } from "@/engine/fideElo"
import { buildSmoothSkillPath } from "./skillCurve"
import { formatReportDate } from "./format"
import { getSkillScale } from "./skillTrend"
import { getEloScale } from "./fideEloChart"

export interface ComparePlayer {
    username: string,
    summary: ReportSummary,
    accountGames: number | null,
}

export const COMPARE_COLORS = [
    "var(--backgroundBoxBoxHighlightedHover)",
    "var(--highlightTacticalBrilliant)",
]

const HEIGHT = 220
const PADDING_LEFT = 46
const PADDING_RIGHT = 14
const PADDING_TOP = 16
const PADDING_BOTTOM = 26
const ALL_DOTS_LIMIT = 120

function clamp(value: number, min: number, max: number) {
    return Math.min(Math.max(value, min), max)
}

function signed(value: number) {
    return `${value >= 0 ? "+" : ""}${value}`
}

function useContainerWidth() {
    const containerRef = useRef<HTMLDivElement>(null)
    const [width, setWidth] = useState(600)

    useEffect(() => {
        function updateWidth() {
            setWidth(containerRef.current?.offsetWidth ?? 600)
        }

        updateWidth()
        window.addEventListener("resize", updateWidth)

        return () => window.removeEventListener("resize", updateWidth)
    }, [])

    return { containerRef, width }
}

function PlayerLegend(props: { first: string, second: string }) {
    const { first, second } = props

    return (
        <div className="flex flex-row flex-wrap gap-x-4 gap-y-1 text-xs">
            {[first, second].map((name, index) => (
                <span key={name} className="inline-flex flex-row items-center gap-1.5 min-w-0">
                    <span className="h-[3px] w-4 min-w-[16px] rounded-full" style={{ backgroundColor: COMPARE_COLORS[index] }} />
                    <span className="truncate max-w-[180px] font-bold text-foreground" title={name}>{name}</span>
                </span>
            ))}
        </div>
    )
}

function nearestIndex(times: number[], target: number) {
    let bestIndex = 0
    let bestDistance = Infinity

    times.forEach((time, index) => {
        const distance = Math.abs(time - target)
        if (distance < bestDistance) {
            bestIndex = index
            bestDistance = distance
        }
    })

    return bestIndex
}

export function CompareSkillChart(props: { first: ComparePlayer, second: ComparePlayer }) {
    const { first, second } = props
    const firstPoints = first.summary.skill.history
    const secondPoints = second.summary.skill.history
    const { containerRef, width } = useContainerWidth()
    const [hovered, setHovered] = useState<number | null>(null)

    const days = useMemo(() => {
        const map = new Map<string, number>()
        for (const point of firstPoints) map.set(point.dayKey, point.time)
        for (const point of secondPoints) map.set(point.dayKey, point.time)
        return Array.from(map, ([dayKey, time]) => ({ dayKey, time })).sort((a, b) => a.time - b.time)
    }, [firstPoints, secondPoints])

    const firstByDay = useMemo(() => new Map(firstPoints.map(point => [point.dayKey, point])), [firstPoints])
    const secondByDay = useMemo(() => new Map(secondPoints.map(point => [point.dayKey, point])), [secondPoints])
    const dayTimes = useMemo(() => days.map(day => day.time), [days])

    const hasData = days.length > 0 && (firstPoints.length > 0 || secondPoints.length > 0)
    const innerWidth = Math.max(1, width - PADDING_LEFT - PADDING_RIGHT)
    const innerHeight = HEIGHT - PADDING_TOP - PADDING_BOTTOM
    const startTime = days[0]?.time ?? 0
    const endTime = days[days.length - 1]?.time ?? 0
    const timeSpan = endTime - startTime
    const scale = getSkillScale([...firstPoints, ...secondPoints].map(point => point.index))

    function getX(time: number) {
        if (days.length <= 1) return PADDING_LEFT + innerWidth / 2
        const fraction = timeSpan > 0 ? (time - startTime) / timeSpan : 0
        return PADDING_LEFT + clamp(fraction, 0, 1) * innerWidth
    }

    function getY(value: number) {
        return PADDING_TOP + (1 - clamp(value / Math.max(1, scale.high), 0, 1)) * innerHeight
    }

    function hoverDay(e: React.MouseEvent<SVGSVGElement>) {
        if (!hasData) return

        const bounds = e.currentTarget.getBoundingClientRect()
        if (!bounds.width) return

        const position = ((e.clientX - bounds.left) / bounds.width) * width
        const relation = clamp((position - PADDING_LEFT) / innerWidth, 0, 1)

        if (timeSpan <= 0) {
            setHovered(0)
            return
        }

        setHovered(nearestIndex(dayTimes, startTime + relation * timeSpan))
    }

    function handleKeyDown(e: React.KeyboardEvent<SVGSVGElement>) {
        if (days.length < 2 || (e.key !== "ArrowLeft" && e.key !== "ArrowRight")) return
        e.preventDefault()

        const current = hovered === null ? days.length - 1 : hovered
        setHovered(e.key === "ArrowLeft" ? Math.max(0, current - 1) : Math.min(days.length - 1, current + 1))
    }

    const activeIndex = hovered === null ? days.length - 1 : clamp(hovered, 0, Math.max(0, days.length - 1))
    const activeDay = days[activeIndex]
    const firstActive = activeDay ? firstByDay.get(activeDay.dayKey) : undefined
    const secondActive = activeDay ? secondByDay.get(activeDay.dayKey) : undefined

    const activeLabel = activeDay
        ? `${formatReportDate(activeDay.time)} · ${first.username}: ${firstActive ? formatSkillIndex(firstActive.index) : "—"} · ${second.username}: ${secondActive ? formatSkillIndex(secondActive.index) : "—"}`
        : "Daily skill index for both players"

    const firstPath = buildSmoothSkillPath(firstPoints.map(point => ({ x: getX(point.time), y: getY(point.index) })))
    const secondPath = buildSmoothSkillPath(secondPoints.map(point => ({ x: getX(point.time), y: getY(point.index) })))

    function renderDots(points: SkillPoint[], name: string, color: string, active: SkillPoint | undefined) {
        const allDots = points.length <= ALL_DOTS_LIMIT

        return points.map((point, index) => {
            const isActive = active?.dayKey === point.dayKey
            const showDot = allDots || !point.carried || isActive || index === 0 || index === points.length - 1
            if (!showDot) return null

            return (
                <circle
                    key={point.dayKey}
                    cx={getX(point.time)}
                    cy={getY(point.index)}
                    r={isActive ? 5 : point.carried ? 1.8 : 2.8}
                    fill={color}
                    opacity={point.carried && !isActive ? 0.6 : 1}
                    stroke={isActive ? "var(--foreground)" : "var(--evaluationBarBlack)"}
                    strokeWidth={isActive ? 2 : 1}
                >
                    <title>{`${name} · ${formatReportDate(point.time)}: skill ${formatSkillIndex(point.index)}${point.carried ? " (held, no new score)" : ""} (${point.level.label})`}</title>
                </circle>
            )
        })
    }

    return (
        <div className="bg-backgroundBox rounded-borderRoundness p-4 flex flex-col gap-2 min-w-0">
            <div className="flex flex-row flex-wrap justify-between items-baseline gap-2">
                <h3 className="font-extrabold text-lg text-foreground">Skill over time</h3>
                <span className="text-xs text-foregroundGrey">{activeLabel}</span>
            </div>
            <p className="text-[11px] text-foregroundGrey leading-snug">
                Daily skill points for both players, layered on one time axis. Days without a scored game hold the last score, so breaks do not drop to 0.
            </p>
            <PlayerLegend first={first.username} second={second.username} />
            {hasData ? (
                <>
                    <div ref={containerRef} className="w-full">
                        <svg
                            width={width}
                            height={HEIGHT}
                            tabIndex={0}
                            className="bg-evaluationBarBlack rounded-borderRoundness focus:outline-none focus-visible:ring-2 focus-visible:ring-backgroundBoxBoxHighlighted"
                            role="img"
                            aria-label={`Skill over time for ${first.username} and ${second.username} across ${days.length} daily ${days.length === 1 ? "point" : "points"}. ${activeLabel}. Use left and right arrow keys to move through days.`}
                            onMouseMove={hoverDay}
                            onMouseLeave={() => setHovered(null)}
                            onClick={hoverDay}
                            onKeyDown={handleKeyDown}
                        >
                            {scale.ticks.map(tick => (
                                <g key={tick}>
                                    <line x1={PADDING_LEFT} y1={getY(tick)} x2={width - PADDING_RIGHT} y2={getY(tick)} className="stroke-foregroundGrey opacity-20 stroke-1" />
                                    <text x={PADDING_LEFT - 6} y={getY(tick) + 3} textAnchor="end" fontSize={9} className="fill-foregroundGrey">{formatSkillAxis(tick)}</text>
                                </g>
                            ))}
                            {firstPath ? <path d={firstPath} fill="none" stroke={COMPARE_COLORS[0]} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" /> : ""}
                            {secondPath ? <path d={secondPath} fill="none" stroke={COMPARE_COLORS[1]} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" /> : ""}
                            {activeDay ? (
                                <line x1={getX(activeDay.time)} y1={PADDING_TOP} x2={getX(activeDay.time)} y2={HEIGHT - PADDING_BOTTOM} className="stroke-white opacity-40 stroke-1" />
                            ) : ""}
                            {renderDots(firstPoints, first.username, COMPARE_COLORS[0], firstActive)}
                            {renderDots(secondPoints, second.username, COMPARE_COLORS[1], secondActive)}
                        </svg>
                    </div>
                    <div className="flex flex-row justify-between gap-2 text-xs text-foregroundGrey">
                        <span>{formatReportDate(startTime)}</span>
                        <span>{formatReportDate(endTime)}</span>
                    </div>
                </>
            ) : (
                <div className="h-[150px] bg-evaluationBarBlack rounded-borderRoundness flex items-center justify-center text-sm text-foregroundGrey text-center px-4">
                    Both players need rated games with great moves and brilliants to plot skill over time.
                </div>
            )}
        </div>
    )
}

interface EloPoint {
    time: number,
    rating: number,
    game: FideEloGame | null,
}

function priorGamesPlayed(games: ReportGame[], accountGames: number | null) {
    const ratedCount = games.filter(game => game.rated && game.opponentRating > 0).length
    return accountGames && accountGames > 0 ? Math.max(0, accountGames - ratedCount) : 0
}

function toEloPoints(history: FideEloHistory): EloPoint[] {
    if (!history.games.length) return []

    return [
        { time: history.startTime ?? history.games[0].endTime, rating: history.startRating, game: null },
        ...history.games.map(game => ({ time: game.endTime, rating: game.ratingAfter, game })),
    ]
}

// Rating shown for a player at a moment: the latest rated game that ended by then.
function ratingAt(points: EloPoint[], time: number) {
    let value: number | null = null

    for (const point of points) {
        if (point.time > time) break
        value = point.rating
    }

    return value
}

export function CompareEloChart(props: { first: ComparePlayer, second: ComparePlayer }) {
    const { first, second } = props
    const { containerRef, width } = useContainerWidth()
    const [hovered, setHovered] = useState<number | null>(null)

    const firstHistory = useMemo(
        () => buildFideEloHistory(first.summary.games, priorGamesPlayed(first.summary.games, first.accountGames)),
        [first.summary.games, first.accountGames]
    )
    const secondHistory = useMemo(
        () => buildFideEloHistory(second.summary.games, priorGamesPlayed(second.summary.games, second.accountGames)),
        [second.summary.games, second.accountGames]
    )
    const firstPoints = useMemo(() => toEloPoints(firstHistory), [firstHistory])
    const secondPoints = useMemo(() => toEloPoints(secondHistory), [secondHistory])

    const events = useMemo(() => {
        return Array.from(new Set([
            ...firstPoints.map(point => point.time),
            ...secondPoints.map(point => point.time),
        ])).sort((a, b) => a - b)
    }, [firstPoints, secondPoints])

    const hasData = events.length > 0
    const innerWidth = Math.max(1, width - PADDING_LEFT - PADDING_RIGHT)
    const innerHeight = HEIGHT - PADDING_TOP - PADDING_BOTTOM
    const startTime = events[0] ?? 0
    const endTime = events[events.length - 1] ?? 0
    const timeSpan = endTime - startTime
    const scale = hasData
        ? getEloScale([...firstPoints, ...secondPoints].map(point => point.rating))
        : { low: 0, high: 1, ticks: [] }

    function getX(time: number) {
        if (events.length <= 1) return PADDING_LEFT + innerWidth / 2
        const fraction = timeSpan > 0 ? (time - startTime) / timeSpan : 0
        return PADDING_LEFT + clamp(fraction, 0, 1) * innerWidth
    }

    function getY(value: number) {
        return PADDING_TOP + (1 - (value - scale.low) / Math.max(1, scale.high - scale.low)) * innerHeight
    }

    function hoverEvent(e: React.MouseEvent<SVGSVGElement>) {
        if (!hasData) return

        const bounds = e.currentTarget.getBoundingClientRect()
        if (!bounds.width) return

        const position = ((e.clientX - bounds.left) / bounds.width) * width
        const relation = clamp((position - PADDING_LEFT) / innerWidth, 0, 1)

        if (timeSpan <= 0) {
            setHovered(0)
            return
        }

        setHovered(nearestIndex(events, startTime + relation * timeSpan))
    }

    function handleKeyDown(e: React.KeyboardEvent<SVGSVGElement>) {
        if (events.length < 2 || (e.key !== "ArrowLeft" && e.key !== "ArrowRight")) return
        e.preventDefault()

        const current = hovered === null ? events.length - 1 : hovered
        setHovered(e.key === "ArrowLeft" ? Math.max(0, current - 1) : Math.min(events.length - 1, current + 1))
    }

    const activeIndex = hovered === null ? events.length - 1 : clamp(hovered, 0, Math.max(0, events.length - 1))
    const activeTime = events[activeIndex]
    const firstRating = activeTime !== undefined ? ratingAt(firstPoints, activeTime) : null
    const secondRating = activeTime !== undefined ? ratingAt(secondPoints, activeTime) : null

    const activeLabel = activeTime !== undefined
        ? `${formatReportDate(activeTime)} · ${first.username}: ${firstRating !== null ? Math.round(firstRating) : "—"} · ${second.username}: ${secondRating !== null ? Math.round(secondRating) : "—"}`
        : "Rated games for both players"

    const histories = [
        { name: first.username, history: firstHistory, points: firstPoints, color: COMPARE_COLORS[0] },
        { name: second.username, history: secondHistory, points: secondPoints, color: COMPARE_COLORS[1] },
    ]

    return (
        <div className="bg-backgroundBox rounded-borderRoundness p-4 flex flex-col gap-2 min-w-0">
            <div className="flex flex-row flex-wrap justify-between items-baseline gap-2">
                <h3 className="font-extrabold text-lg text-foreground">Elo over time</h3>
                <span className="text-xs text-foregroundGrey">{activeLabel}</span>
            </div>
            <p className="text-[11px] text-foregroundGrey leading-snug">
                Both players&apos; Chess.com rating trend on one time axis. This is the rated-game rating (FIDE-style from rated games and results), not the estimated playing Elo from move accuracy.
            </p>
            <PlayerLegend first={first.username} second={second.username} />
            {hasData ? (
                <>
                    <div ref={containerRef} className="w-full">
                        <svg
                            width={width}
                            height={HEIGHT}
                            tabIndex={0}
                            className="bg-evaluationBarBlack rounded-borderRoundness focus:outline-none focus-visible:ring-2 focus-visible:ring-backgroundBoxBoxHighlighted"
                            role="img"
                            aria-label={`Chess.com rating trend for ${first.username} and ${second.username} across ${events.length} rating ${events.length === 1 ? "event" : "events"}. ${activeLabel}. Use left and right arrow keys to move through games.`}
                            onMouseMove={hoverEvent}
                            onMouseLeave={() => setHovered(null)}
                            onClick={hoverEvent}
                            onKeyDown={handleKeyDown}
                        >
                            {scale.ticks.map(tick => (
                                <g key={tick}>
                                    <line x1={PADDING_LEFT} y1={getY(tick)} x2={width - PADDING_RIGHT} y2={getY(tick)} className="stroke-foregroundGrey opacity-20 stroke-1" />
                                    <text x={PADDING_LEFT - 6} y={getY(tick) + 3} textAnchor="end" fontSize={9} className="fill-foregroundGrey">{tick}</text>
                                </g>
                            ))}
                            {histories.map(entry => entry.points.length >= 2 ? (
                                <polyline
                                    key={`line-${entry.name}`}
                                    points={entry.points.map(point => `${getX(point.time)},${getY(point.rating)}`).join(" ")}
                                    fill="none"
                                    stroke={entry.color}
                                    strokeWidth={2}
                                    strokeLinejoin="round"
                                    strokeLinecap="round"
                                />
                            ) : "")}
                            {activeTime !== undefined ? (
                                <line x1={getX(activeTime)} y1={PADDING_TOP} x2={getX(activeTime)} y2={HEIGHT - PADDING_BOTTOM} className="stroke-white opacity-40 stroke-1" />
                            ) : ""}
                            {histories.map(entry => entry.points.map((point, index) => {
                                const isActive = activeTime !== undefined && point.time === activeTime
                                const pointRadius = isActive ? 5 : 2.8

                                return (
                                    <circle
                                        key={`${entry.name}-${index}-${point.time}`}
                                        cx={getX(point.time)}
                                        cy={getY(point.rating)}
                                        r={pointRadius}
                                        fill={entry.color}
                                        stroke={isActive ? "var(--foreground)" : "var(--evaluationBarBlack)"}
                                        strokeWidth={isActive ? 2 : 1}
                                    >
                                        <title>{point.game
                                            ? `${entry.name} · ${formatReportDate(point.game.endTime)} · vs ${point.game.opponent} (${point.game.opponentRating}) · ${Math.round(point.game.ratingBefore)} → ${Math.round(point.game.ratingAfter)} (${signed(Math.round(point.game.ratingAfter) - Math.round(point.game.ratingBefore))})`
                                            : `${entry.name} · start rating ${Math.round(point.rating)}`}</title>
                                    </circle>
                                )
                            }))}
                        </svg>
                    </div>
                    <div className="flex flex-row flex-wrap justify-between gap-x-3 gap-y-1 text-xs text-foregroundGrey">
                        <span>{formatReportDate(startTime)}</span>
                        <span>{formatReportDate(endTime)}</span>
                    </div>
                    <div className="flex flex-col gap-1 text-xs text-foregroundGrey">
                        {histories.map(entry => {
                            const latest = entry.history.games[entry.history.games.length - 1]
                            const start = Math.round(entry.history.startRating)
                            const now = latest ? Math.round(latest.ratingAfter) : null

                            return (
                                <span key={entry.name} className="flex flex-row flex-wrap items-center gap-x-1.5 min-w-0">
                                    <span className="h-2 w-2 min-w-[8px] rounded-full" style={{ backgroundColor: entry.color }} />
                                    <span className="font-bold text-foreground truncate max-w-[160px]">{entry.name}</span>
                                    <span>{now !== null
                                        ? `${start} → ${now} (${signed(now - start)}) · ${entry.history.games.length} rated ${entry.history.games.length === 1 ? "game" : "games"}`
                                        : "no rated games in this range"}</span>
                                </span>
                            )
                        })}
                    </div>
                </>
            ) : (
                <div className="h-[150px] bg-evaluationBarBlack rounded-borderRoundness flex items-center justify-center text-sm text-foregroundGrey text-center px-4">
                    Both players need rated standard games to plot rating over time.
                </div>
            )}
        </div>
    )
}
