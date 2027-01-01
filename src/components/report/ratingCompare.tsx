"use client"

import { FormEvent, useEffect, useMemo, useRef, useState } from "react"
import { ReportError } from "@/engine/playerReport"
import { fetchPlayerRatingHistory, RATING_RANGES, RATING_TIME_CLASSES } from "@/engine/ratingHistory"
import type { PlayerRatingHistory, RatingPoint, RatingRange, RatingTimeClass } from "@/engine/ratingHistory"
import { formatReportDate } from "./format"
import { getEloScale } from "./fideEloChart"
import { buildSmoothSkillPath } from "./skillCurve"
import FriendsLeaderboard from "./friendsLeaderboard"

export const RATING_COMPARE_COLORS = [
    "#57c7e3",
    "#81b64c",
    "#e8b53b",
    "#c4a7f5",
]

const MIN_PLAYERS = 2
const MAX_PLAYERS = 4
const HEIGHT = 280
const PADDING_LEFT = 42
const PADDING_RIGHT = 12
const PADDING_TOP = 18
const PADDING_BOTTOM = 30

interface AppliedCompare {
    players: PlayerRatingHistory[],
    timeClass: RatingTimeClass,
    range: RatingRange,
}

function colorFor(index: number) {
    return RATING_COMPARE_COLORS[index % RATING_COMPARE_COLORS.length]
}

function clamp(value: number, min: number, max: number) {
    return Math.min(Math.max(value, min), max)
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

function nearestIndex(times: number[], target: number) {
    if (!times.length) return 0

    let low = 0
    let high = times.length - 1

    while (low < high) {
        const mid = Math.floor((low + high) / 2)
        if (times[mid] < target) low = mid + 1
        else high = mid
    }

    if (low > 0 && Math.abs(times[low - 1] - target) <= Math.abs(times[low] - target)) return low - 1
    return low
}

// Rating shown for a player at a moment: the latest rated game that ended by then.
function ratingAt(points: RatingPoint[], time: number) {
    let value: number | null = null

    for (const point of points) {
        if (point.time > time) break
        value = point.rating
    }

    return value
}

function RatingHistoryChart(props: { compare: AppliedCompare }) {
    const { players, timeClass, range } = props.compare
    const { containerRef, width } = useContainerWidth()
    const [hovered, setHovered] = useState<number | null>(null)

    const events = useMemo(() => {
        const unique = new Set<number>()
        for (const player of players) {
            for (const point of player.points) unique.add(point.time)
        }
        return Array.from(unique).sort((a, b) => a - b)
    }, [players])

    const allPoints = useMemo(() => players.flatMap(player => player.points), [players])
    const hasData = events.length > 0
    const innerWidth = Math.max(1, width - PADDING_LEFT - PADDING_RIGHT)
    const innerHeight = HEIGHT - PADDING_TOP - PADDING_BOTTOM
    const startTime = events[0] ?? 0
    const endTime = events[events.length - 1] ?? 0
    const timeSpan = endTime - startTime
    const scale = hasData
        ? getEloScale(allPoints.map(point => point.rating))
        : { low: 0, high: 1, ticks: [] }

    const timeClassLabel = RATING_TIME_CLASSES.find(option => option.id === timeClass)?.label ?? timeClass
    const rangeLabel = RATING_RANGES.find(option => option.id === range)?.label ?? range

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
    const activeTime = events.length ? events[activeIndex] : undefined
    const activeRatings = players.map(player => ({
        player,
        rating: activeTime !== undefined ? ratingAt(player.points, activeTime) : null,
    }))

    const activeLabel = activeTime !== undefined
        ? `${formatReportDate(activeTime)} · ${activeRatings.map(entry => `${entry.player.username}: ${entry.rating !== null ? entry.rating : "—"}`).join(" · ")}`
        : `${timeClassLabel} ratings`

    const baseY = HEIGHT - PADDING_BOTTOM
    const series = players.map((player, index) => {
        const color = colorFor(index)
        const coords = player.points.map(point => ({ x: getX(point.time), y: getY(point.rating) }))
        const line = buildSmoothSkillPath(coords)
        const first = coords[0]
        const last = coords[coords.length - 1]
        const area = coords.length >= 2 && line
            ? `${line} L ${last.x.toFixed(2)} ${baseY} L ${first.x.toFixed(2)} ${baseY} Z`
            : ""

        return { player, index, color, coords, line, area }
    })

    const tiles = players.map((player, index) => {
        const first = player.points[0]
        const latest = player.points[player.points.length - 1]
        const delta = first && latest ? latest.rating - first.rating : null

        return { player, index, color: colorFor(index), first, latest, delta }
    })

    return (
        <div className="bg-backgroundBox rounded-borderRoundness p-4 flex flex-col gap-3 min-w-0">
            <div className="flex flex-row flex-wrap justify-between items-baseline gap-2">
                <h2 className="font-extrabold text-lg text-foreground">Chess.com rating over time</h2>
                <span className="text-xs text-foregroundGrey">{activeLabel}</span>
            </div>
            <p className="text-[11px] text-foregroundGrey leading-snug">
                Real Chess.com {timeClassLabel.toLowerCase()} ratings from rated standard games, {rangeLabel.toLowerCase()}. Each point is the rating on a Chess.com game record, not the estimated playing Elo from move accuracy.
            </p>
            {hasData ? (
                <>
                    <div className="grid gap-2" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))" }}>
                        {tiles.map(tile => (
                            <div key={tile.player.username} className="bg-backgroundBoxBox rounded-borderRoundness px-3 py-2.5 flex flex-col gap-1 min-w-0">
                                <span className="inline-flex flex-row items-center gap-1.5 min-w-0">
                                    <span className="h-2 w-2 min-w-[8px] rounded-full" style={{ backgroundColor: tile.color }} />
                                    <span className="truncate text-xs font-bold text-foregroundGrey" title={tile.player.username}>{tile.player.username}</span>
                                </span>
                                <span className="flex flex-row flex-wrap items-baseline gap-x-1.5 gap-y-0">
                                    <span className="text-3xl font-extrabold leading-none text-foreground">{tile.latest ? tile.latest.rating : "—"}</span>
                                    {tile.latest && tile.delta !== null ? (
                                        <span className={`text-sm font-extrabold whitespace-nowrap ${tile.delta > 0 ? "text-winGreen" : tile.delta < 0 ? "text-lossRed" : "text-foregroundGrey"}`}>
                                            {tile.delta > 0 ? `↑ ${tile.delta}` : tile.delta < 0 ? `↓ ${Math.abs(tile.delta)}` : "0"}
                                        </span>
                                    ) : ""}
                                </span>
                                <span className="text-[11px] text-foregroundGrey truncate">
                                    {tile.first && tile.latest
                                        ? `${tile.first.rating} → ${tile.latest.rating} · ${tile.player.points.length} rated ${timeClassLabel.toLowerCase()} ${tile.player.points.length === 1 ? "game" : "games"}`
                                        : `no rated ${timeClassLabel.toLowerCase()} games in this range`}
                                </span>
                            </div>
                        ))}
                    </div>
                    <div ref={containerRef} className="w-full">
                        <svg
                            width={width}
                            height={HEIGHT}
                            tabIndex={0}
                            className="bg-evaluationBarBlack rounded-borderRoundness focus:outline-none focus-visible:ring-2 focus-visible:ring-backgroundBoxBoxHighlighted"
                            role="img"
                            aria-label={`Chess.com ${timeClassLabel} rating over time for ${players.map(player => player.username).join(", ")} across ${events.length} rating ${events.length === 1 ? "event" : "events"}. ${activeLabel}. Use left and right arrow keys to move through games.`}
                            onMouseMove={hoverEvent}
                            onMouseLeave={() => setHovered(null)}
                            onClick={hoverEvent}
                            onKeyDown={handleKeyDown}
                        >
                            <defs>
                                {series.map(entry => (
                                    <linearGradient key={`gradient-${entry.index}`} id={`rating-area-${entry.index}`} x1="0" y1="0" x2="0" y2="1">
                                        <stop offset="0%" stopColor={entry.color} stopOpacity={0.42} />
                                        <stop offset="70%" stopColor={entry.color} stopOpacity={0.08} />
                                        <stop offset="100%" stopColor={entry.color} stopOpacity={0} />
                                    </linearGradient>
                                ))}
                            </defs>
                            {scale.ticks.map(tick => (
                                <g key={tick}>
                                    <line
                                        x1={PADDING_LEFT}
                                        y1={getY(tick)}
                                        x2={width - PADDING_RIGHT}
                                        y2={getY(tick)}
                                        stroke="var(--foregroundGrey)"
                                        strokeOpacity={0.22}
                                        strokeWidth={1}
                                        strokeDasharray="3 6"
                                    />
                                    <text x={PADDING_LEFT - 8} y={getY(tick) + 3} textAnchor="end" fontSize={10} fill="var(--foregroundGrey)">{tick}</text>
                                </g>
                            ))}
                            {[0, 0.5, 1].map(fraction => (
                                <line
                                    key={`column-${fraction}`}
                                    x1={PADDING_LEFT + fraction * innerWidth}
                                    y1={PADDING_TOP}
                                    x2={PADDING_LEFT + fraction * innerWidth}
                                    y2={baseY}
                                    stroke="var(--foregroundGrey)"
                                    strokeOpacity={0.14}
                                    strokeWidth={1}
                                    strokeDasharray="3 6"
                                />
                            ))}
                            {series.map(entry => entry.area ? (
                                <path key={`area-${entry.index}`} d={entry.area} fill={`url(#rating-area-${entry.index})`} />
                            ) : "")}
                            {series.map(entry => entry.player.points.length >= 2 && entry.line ? (
                                <path
                                    key={`line-${entry.index}`}
                                    d={entry.line}
                                    fill="none"
                                    stroke={entry.color}
                                    strokeWidth={2.6}
                                    strokeLinejoin="round"
                                    strokeLinecap="round"
                                />
                            ) : "")}
                            {activeTime !== undefined ? (
                                <line x1={getX(activeTime)} y1={PADDING_TOP} x2={getX(activeTime)} y2={baseY} stroke="var(--foreground)" strokeOpacity={0.35} strokeWidth={1} />
                            ) : ""}
                            {series.map(entry => {
                                const lastPoint = entry.player.points[entry.player.points.length - 1]
                                const activeRating = activeTime !== undefined ? ratingAt(entry.player.points, activeTime) : null

                                return (
                                    <g key={`dots-${entry.index}`}>
                                        {lastPoint && activeTime !== lastPoint.time ? (
                                            <circle
                                                cx={getX(lastPoint.time)}
                                                cy={getY(lastPoint.rating)}
                                                r={3.2}
                                                fill={entry.color}
                                                stroke="var(--evaluationBarBlack)"
                                                strokeWidth={1.5}
                                            >
                                                <title>{`${entry.player.username} · ${formatReportDate(lastPoint.time)} · ${lastPoint.rating} ${timeClassLabel} rating`}</title>
                                            </circle>
                                        ) : ""}
                                        {activeTime !== undefined && activeRating !== null ? (
                                            <circle
                                                cx={getX(activeTime)}
                                                cy={getY(activeRating)}
                                                r={5}
                                                fill={entry.color}
                                                stroke="var(--foreground)"
                                                strokeWidth={2}
                                            >
                                                <title>{`${entry.player.username} · ${formatReportDate(activeTime)} · ${activeRating} ${timeClassLabel} rating`}</title>
                                            </circle>
                                        ) : ""}
                                    </g>
                                )
                            })}
                        </svg>
                    </div>
                    <div className="flex flex-row justify-between gap-2 px-1 text-[11px] text-foregroundGrey">
                        <span>{formatReportDate(startTime, false)}</span>
                        <span>{formatReportDate(startTime + timeSpan / 2, false)}</span>
                        <span>{formatReportDate(endTime, false)}</span>
                    </div>
                </>
            ) : (
                <div className="h-[150px] bg-evaluationBarBlack rounded-borderRoundness flex items-center justify-center text-sm text-foregroundGrey text-center px-4">
                    No rated {timeClassLabel.toLowerCase()} games for these players in this range. Try another time category or a longer range.
                </div>
            )}
        </div>
    )
}

export default function RatingCompare() {
    const [names, setNames] = useState<string[]>(["", ""])
    const [timeClass, setTimeClass] = useState<RatingTimeClass>("blitz")
    const [range, setRange] = useState<RatingRange>("3m")
    const [status, setStatus] = useState<"idle" | "loading" | "done">("idle")
    const [applied, setApplied] = useState<AppliedCompare | null>(null)
    const [submitted, setSubmitted] = useState<string[]>([])
    const [error, setError] = useState<string | null>(null)
    const [progress, setProgress] = useState<Record<string, { checked: number, total: number }>>({})
    const abortRef = useRef<AbortController | null>(null)

    const running = status === "loading"
    const progressValues = Object.values(progress)
    const totalMonths = progressValues.reduce((total, entry) => total + entry.total, 0)
    const checkedMonths = progressValues.reduce((total, entry) => total + entry.checked, 0)
    const progressPercent = totalMonths > 0 ? Math.max(1, Math.min(100, Math.round((checkedMonths / totalMonths) * 100))) : 8

    useEffect(() => {
        return () => abortRef.current?.abort()
    }, [])

    function changeName(index: number, value: string) {
        setNames(previous => previous.map((name, i) => i === index ? value : name))
    }

    function addPlayer() {
        setNames(previous => previous.length < MAX_PLAYERS ? [...previous, ""] : previous)
    }

    function removePlayer(index: number) {
        setNames(previous => previous.length > MIN_PLAYERS ? previous.filter((_, i) => i !== index) : previous)
    }

    function cancelCompare() {
        abortRef.current?.abort()
        abortRef.current = null
        setStatus("idle")
        setProgress({})
    }

    async function startCompare(playerNames: string[], nextTimeClass: RatingTimeClass, nextRange: RatingRange) {
        abortRef.current?.abort()
        const controller = new AbortController()
        abortRef.current = controller

        setSubmitted(playerNames)
        setStatus("loading")
        setError(null)
        setApplied(null)
        setProgress({})

        const outcomes = await Promise.all(playerNames.map(async name => {
            try {
                const history = await fetchPlayerRatingHistory(name, nextTimeClass, nextRange, controller.signal, (checked, total) => {
                    if (controller.signal.aborted) return
                    setProgress(previous => ({ ...previous, [name.toLowerCase()]: { checked, total } }))
                })
                return { ok: true as const, history }
            } catch (playerError) {
                const reason = controller.signal.aborted
                    ? ""
                    : playerError instanceof ReportError ? playerError.message : "The ratings could not be loaded."
                return { ok: false as const, name, reason }
            }
        }))

        if (controller.signal.aborted) return

        const histories: PlayerRatingHistory[] = []
        const failures: string[] = []

        for (const outcome of outcomes) {
            if (outcome.ok) histories.push(outcome.history)
            else failures.push(`${outcome.name}: ${outcome.reason}`)
        }

        if (abortRef.current === controller) abortRef.current = null
        setProgress({})

        if (!histories.length) {
            setError(failures[0] ?? "The ratings could not be loaded. Try again in a moment.")
            setStatus("idle")
            return
        }

        setApplied({ players: histories, timeClass: nextTimeClass, range: nextRange })
        setError(failures.length ? failures.join(" ") : null)
        setStatus("done")
    }

    function runCompare(e: FormEvent<HTMLFormElement>) {
        e.preventDefault()
        if (running) return

        const entered = names.map(name => name.trim()).filter(Boolean)
        if (entered.length < MIN_PLAYERS) {
            setError("Enter at least two Chess.com usernames.")
            return
        }

        const seen = new Set<string>()
        for (const name of entered) {
            const key = name.toLowerCase()
            if (seen.has(key)) {
                setError("Each username must be different.")
                return
            }
            seen.add(key)
        }

        void startCompare(entered, timeClass, range)
    }

    function changeTimeClass(nextTimeClass: RatingTimeClass) {
        if (running || nextTimeClass === timeClass) return
        setTimeClass(nextTimeClass)
        if (applied) void startCompare(submitted.length ? submitted : applied.players.map(player => player.username), nextTimeClass, range)
    }

    function changeRange(nextRange: RatingRange) {
        if (running || nextRange === range) return
        setRange(nextRange)
        if (applied) void startCompare(submitted.length ? submitted : applied.players.map(player => player.username), timeClass, nextRange)
    }

    return (
        <div className="w-full max-w-[1050px] mx-auto flex flex-col gap-4 py-2">
            <div className="flex flex-col gap-1">
                <h1 className="text-3xl font-extrabold text-foreground">Elo compare</h1>
                <p className="text-foregroundGrey">Compare real Chess.com ratings over time for 2 to 4 players, or rank friends by estimated playing Elo from a brief game scan.</p>
            </div>

            <section id="rating-compare" className="flex flex-col gap-3 scroll-mt-4">
                <div className="bg-backgroundBox rounded-borderRoundness p-4 flex flex-col gap-3">
                    <div className="flex flex-col gap-0.5">
                        <h2 className="font-extrabold text-lg text-foreground">Compare Chess.com ratings</h2>
                        <p className="text-xs text-foregroundGrey leading-snug">
                            Pick any time category: bullet, blitz, rapid or daily. Ratings come from the rated standard games in the player&apos;s Chess.com archives.
                        </p>
                    </div>
                    <form onSubmit={runCompare} className="flex flex-col gap-2">
                        <div className="grid grid-cols-1 vertical:grid-cols-2 gap-2">
                            {names.map((name, index) => (
                                <div key={index} className="flex flex-row items-center gap-2 min-w-0">
                                    <label htmlFor={`rating-compare-player-${index}`} className="sr-only">Player {index + 1} Chess.com username</label>
                                    <input
                                        id={`rating-compare-player-${index}`}
                                        type="text"
                                        value={name}
                                        onChange={event => changeName(index, event.currentTarget.value)}
                                        disabled={running}
                                        spellCheck={false}
                                        autoCapitalize="none"
                                        autoComplete="off"
                                        placeholder={`Chess.com username${index >= MIN_PLAYERS ? " (optional)" : ""}`}
                                        className="w-full h-11 px-3 flex items-center transition-colors text-sm font-bold rounded-borderRoundness border-border hover:border-borderHighlighted focus:border-borderHighlighted border-solid border-[1px] bg-backgroundBoxBox outline-none placeholder:text-placeholder placeholder:font-normal disabled:opacity-60"
                                    />
                                    {index >= MIN_PLAYERS ? (
                                        <button
                                            type="button"
                                            onClick={() => removePlayer(index)}
                                            disabled={running}
                                            aria-label={`Remove player ${index + 1}`}
                                            title="Remove player"
                                            className="h-11 w-11 min-w-[44px] rounded-borderRoundness bg-backgroundBoxBox text-lg font-extrabold text-foregroundGrey hover:bg-backgroundBoxBoxHover hover:text-foregroundHighlighted transition-colors disabled:opacity-60 disabled:cursor-not-allowed"
                                        >
                                            ×
                                        </button>
                                    ) : ""}
                                </div>
                            ))}
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                            <span className="text-xs uppercase tracking-wide font-bold text-foregroundGrey">Time category</span>
                            {RATING_TIME_CLASSES.map(option => {
                                const selected = timeClass === option.id

                                return (
                                    <button
                                        key={option.id}
                                        type="button"
                                        disabled={running}
                                        aria-pressed={selected}
                                        onClick={() => changeTimeClass(option.id)}
                                        className={`px-3 py-2 rounded-borderRoundness text-sm font-bold transition-colors disabled:opacity-60 disabled:cursor-not-allowed ${selected ? "bg-backgroundBoxBoxHighlighted text-black" : "bg-backgroundBoxBox text-foregroundGrey hover:bg-backgroundBoxBoxHover hover:text-foregroundHighlighted"}`}
                                    >
                                        {option.label}
                                    </button>
                                )
                            })}
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                            <span className="text-xs uppercase tracking-wide font-bold text-foregroundGrey">Time range</span>
                            {RATING_RANGES.map(option => {
                                const selected = range === option.id

                                return (
                                    <button
                                        key={option.id}
                                        type="button"
                                        title={option.title}
                                        disabled={running}
                                        aria-pressed={selected}
                                        onClick={() => changeRange(option.id)}
                                        className={`px-3 py-2 rounded-borderRoundness text-sm font-bold transition-colors disabled:opacity-60 disabled:cursor-not-allowed ${selected ? "bg-backgroundBoxBoxHighlighted text-black" : "bg-backgroundBoxBox text-foregroundGrey hover:bg-backgroundBoxBoxHover hover:text-foregroundHighlighted"}`}
                                    >
                                        {option.label}
                                    </button>
                                )
                            })}
                        </div>
                        <div className="flex flex-row flex-wrap items-center gap-2">
                            {names.length < MAX_PLAYERS ? (
                                <button
                                    type="button"
                                    onClick={addPlayer}
                                    disabled={running}
                                    className="h-11 px-4 rounded-borderRoundness text-sm font-extrabold bg-backgroundBoxBox text-foregroundGrey hover:bg-backgroundBoxBoxHover hover:text-foregroundHighlighted transition-colors disabled:opacity-60 disabled:cursor-not-allowed whitespace-nowrap"
                                >
                                    + Add player
                                </button>
                            ) : ""}
                            <button
                                type="submit"
                                disabled={running}
                                className="h-11 px-4 rounded-borderRoundness text-sm font-extrabold bg-backgroundBoxBoxHighlighted hover:bg-backgroundBoxBoxHighlightedHover transition-colors disabled:opacity-60 disabled:cursor-not-allowed whitespace-nowrap"
                            >
                                {running ? "Comparing…" : "Compare ratings"}
                            </button>
                            <span className="text-xs text-foregroundGrey">2 to 4 usernames · saved archive data is reused</span>
                        </div>
                    </form>
                </div>

                {running ? (
                    <div className="bg-backgroundBox rounded-borderRoundness p-4 flex flex-col gap-2">
                        <div className="flex flex-row justify-between items-baseline gap-2">
                            <span className="font-extrabold">Loading Chess.com ratings</span>
                            <span className="text-sm font-bold text-foregroundGrey">{totalMonths > 0 ? `${checkedMonths} / ${totalMonths} months` : ""}</span>
                        </div>
                        <div className="h-2 w-full rounded-full bg-backgroundBoxBox overflow-hidden">
                            <div className="h-full bg-backgroundBoxBoxHighlighted transition-[width] duration-150" style={{ width: `${progressPercent}%` }} />
                        </div>
                        <div className="flex flex-row flex-wrap justify-between items-center gap-2 text-sm text-foregroundGrey">
                            <span className="min-w-0 truncate">Reading game archives from Chess.com…</span>
                            <button type="button" onClick={cancelCompare} className="px-3 py-1.5 rounded-borderRoundness bg-backgroundBoxBox text-sm font-bold text-foregroundGrey hover:bg-backgroundBoxBoxHover hover:text-foregroundHighlighted transition-colors">
                                Cancel
                            </button>
                        </div>
                    </div>
                ) : ""}

                {error ? (
                    <div className="bg-lossRed text-white rounded-borderRoundness p-3 font-bold text-sm" role="alert">{error}</div>
                ) : ""}

                {applied ? (
                    <RatingHistoryChart compare={applied} />
                ) : !running ? (
                    <p className="text-xs text-foregroundGrey">
                        No comparison yet. Enter two to four usernames, pick a time category and compare their real Chess.com ratings over time.
                    </p>
                ) : ""}
            </section>

            <FriendsLeaderboard />
        </div>
    )
}
