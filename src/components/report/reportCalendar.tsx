"use client"

import { useEffect, useState } from "react"
import type { ReportDayStats } from "@/engine/playerReport"
import { formatTimeRemaining } from "./format"

const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"]
const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]

// Tints of the site's accent green (--backgroundBoxBoxHighlighted).
const HEAT_COLORS = ["", "rgba(129, 182, 76, 0.16)", "rgba(129, 182, 76, 0.32)", "rgba(129, 182, 76, 0.46)", "rgba(129, 182, 76, 0.62)"]
// Tints of --lossRed, used for lost rating.
const LOSS_COLORS = ["", "rgba(250, 65, 45, 0.16)", "rgba(250, 65, 45, 0.32)", "rgba(250, 65, 45, 0.46)", "rgba(250, 65, 45, 0.62)"]

const VIEWS = [
    { id: "games", label: "Games", description: "Standard games finished per day. Click a day to analyze it, or browse earlier months with the arrows." },
    { id: "time", label: "Time spent", description: "Estimated live time played per day, from game clocks. Daily games are left out. Click a day to analyze it." },
    { id: "winRate", label: "Win rate", description: "Share of games won each day. Click a day to analyze it." },
    { id: "elo", label: "Elo gained/lost", description: "Rating gained or lost in rated games each day. The first rated game of a month uses an estimate. Click a day to analyze it." },
    { id: "score", label: "Score", description: "Share of points scored each day: a win is 1, a draw is ½. Click a day to analyze it." },
    { id: "opponent", label: "Opponent rating", description: "Average rating of the opponents faced each day. Click a day to analyze it." },
    { id: "rating", label: "Rating", description: "Player rating after the last game of each day. Click a day to analyze it." },
] as const

type CalendarView = typeof VIEWS[number]["id"]

type DayDisplay = {
    text: string,
    level: number,
    sign: "plus" | "minus" | null,
    metric: string,
}

function pad(value: number) {
    return `${value}`.padStart(2, "0")
}

function getMonthParts(month: string) {
    const [year, monthNumber] = month.split("-").map(Number)
    return { year, monthNumber }
}

function monthLabel(month: string) {
    const { year, monthNumber } = getMonthParts(month)
    return `${MONTH_NAMES[monthNumber - 1]} ${year}`
}

function dayLabel(month: string, day: number) {
    const { year, monthNumber } = getMonthParts(month)
    return `${MONTH_NAMES[monthNumber - 1]} ${day}, ${year}`
}

function keyLabel(key: string) {
    const [year, month, day] = key.split("-").map(Number)
    return `${MONTH_NAMES[month - 1]} ${day}, ${year}`
}

// Monday of the week that holds this day. A week can start in the month
// before the one on screen, which is why the key is built from a real date.
function weekStartKey(month: string, day: number) {
    const { year, monthNumber } = getMonthParts(month)
    const date = new Date(year, monthNumber - 1, day)
    date.setDate(date.getDate() - ((date.getDay() + 6) % 7))

    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

function monthStartOffset(month: string) {
    const { year, monthNumber } = getMonthParts(month)
    return (new Date(year, monthNumber - 1, 1).getDay() + 6) % 7
}

function monthLength(month: string) {
    const { year, monthNumber } = getMonthParts(month)
    return new Date(year, monthNumber, 0).getDate()
}

function getDays(month: string) {
    const days: (number | null)[] = []

    for (let i = 0; i < monthStartOffset(month); i++) days.push(null)

    const length = monthLength(month)
    for (let day = 1; day <= length; day++) days.push(day)

    while (days.length % 7 !== 0) days.push(null)

    return days
}

function signed(value: number) {
    return `${value > 0 ? "+" : ""}${value}`
}

function clampLevel(value: number) {
    return Math.min(4, Math.max(1, Math.ceil(value)))
}

function percentage(part: number, whole: number) {
    return whole > 0 ? Math.round((part / whole) * 100) : 0
}

function formatCompactMinutes(seconds: number) {
    const minutes = Math.max(1, Math.round(seconds / 60))
    if (minutes < 60) return `${minutes}m`
    const hours = minutes / 60
    if (hours >= 10) return `${Math.round(hours)}h`
    return `${Math.round(hours * 10) / 10}h`.replace(".0h", "h")
}

function ratingSpan(values: number[]) {
    if (!values.length) return { low: 0, high: 0 }
    return { low: Math.min(...values), high: Math.max(...values) }
}

function rangeLevel(value: number, low: number, high: number) {
    if (high <= low) return 4
    return clampLevel(1 + ((value - low) / (high - low)) * 3)
}

export default function ReportCalendar(props: {
    months: string[],
    stats: Record<string, ReportDayStats>,
    loadedMonths: Record<string, boolean>,
    loadingMonth: string | null,
    failedMonth: string | null,
    onLoadMonth: (month: string) => void,
    selectedDay: string | null,
    selectedWeekStart: string | null,
    onSelectDay: (key: string) => void,
    onSelectWeek: (weekStart: string) => void,
    busy?: boolean,
}) {
    const { months, stats, loadedMonths, loadingMonth, failedMonth, onLoadMonth, selectedDay, selectedWeekStart, onSelectDay, onSelectWeek, busy } = props

    const [viewMonth, setViewMonth] = useState<string | null>(null)
    const [selectMode, setSelectMode] = useState<"day" | "week">("day")
    const [view, setView] = useState<CalendarView>("games")
    const [hoveredWeekKey, setHoveredWeekKey] = useState<string | null>(null)

    const selectedMonth = selectedDay?.slice(0, 7) ?? null
    const fallbackMonth = selectedMonth && months.includes(selectedMonth) ? selectedMonth : months[months.length - 1]
    const month = viewMonth && months.includes(viewMonth) ? viewMonth : fallbackMonth

    const loaded = month ? Boolean(loadedMonths[month]) : false
    const loading = month !== null && loadingMonth === month
    const failed = month !== null && failedMonth === month

    useEffect(() => {
        if (!month || loaded || loading || failed) return
        onLoadMonth(month)
    }, [month, loaded, loading, failed, onLoadMonth])

    if (!month) return null

    const monthIndex = months.indexOf(month)
    const days = getDays(month)
    const activeStats = days
        .map(day => day === null ? null : stats[`${month}-${pad(day)}`] ?? null)
        .filter((entry): entry is ReportDayStats => entry !== null && entry.games > 0)
    const totalGames = activeStats.reduce((total, day) => total + day.games, 0)
    const totalWins = activeStats.reduce((total, day) => total + day.wins, 0)
    const activeDays = activeStats.length
    const maxGames = Math.max(1, ...activeStats.map(day => day.games))
    const maxSeconds = Math.max(1, ...activeStats.map(day => day.timeSeconds))
    const maxEloAbs = Math.max(1, ...activeStats.map(day => Math.abs(day.eloChange ?? 0)))
    const opponentSpan = ratingSpan(activeStats
        .filter(day => day.opponentRatingGames > 0)
        .map(day => day.opponentRatingTotal / day.opponentRatingGames))
    const playerSpan = ratingSpan(activeStats
        .filter(day => day.rating !== null)
        .map(day => day.rating as number))

    const viewInfo = VIEWS.find(option => option.id === view)
    const helperText = busy
        ? "Day totals for the shown month. Pick a day or a week once the scan finishes."
        : selectMode === "week"
            ? "Click any day to analyze that whole week, Monday to Sunday. Use the arrows to pick another month."
            : viewInfo?.description ?? ""

    function describeDay(day: ReportDayStats | null): DayDisplay | null {
        if (!day || day.games === 0) return null

        switch (view) {
            case "games":
                return { text: `${day.games}`, level: clampLevel((day.games / maxGames) * 4), sign: null, metric: "" }
            case "time": {
                if (day.timeSeconds <= 0) return { text: "—", level: 0, sign: null, metric: "no live game time estimate" }
                return {
                    text: formatCompactMinutes(day.timeSeconds),
                    level: clampLevel((day.timeSeconds / maxSeconds) * 4),
                    sign: null,
                    metric: `estimated ${formatTimeRemaining(day.timeSeconds * 1000)}`,
                }
            }
            case "winRate": {
                const pct = percentage(day.wins, day.games)
                return { text: `${pct}%`, level: pct > 0 ? clampLevel(pct / 25) : 0, sign: null, metric: `${pct}% win rate` }
            }
            case "elo": {
                if (day.eloChange === null) return { text: "—", level: 0, sign: null, metric: "no rated games" }
                const change = day.eloChange
                return {
                    text: signed(change),
                    level: change === 0 ? 0 : clampLevel((Math.abs(change) / maxEloAbs) * 4),
                    sign: change > 0 ? "plus" : change < 0 ? "minus" : null,
                    metric: `Elo ${signed(change)}`,
                }
            }
            case "score": {
                const pct = percentage(day.wins + day.draws / 2, day.games)
                return { text: `${pct}%`, level: pct > 0 ? clampLevel(pct / 25) : 0, sign: null, metric: `${pct}% score` }
            }
            case "opponent": {
                if (day.opponentRatingGames <= 0) return { text: "—", level: 0, sign: null, metric: "no opponent rating" }
                const average = Math.round(day.opponentRatingTotal / day.opponentRatingGames)
                return {
                    text: `${average}`,
                    level: rangeLevel(average, opponentSpan.low, opponentSpan.high),
                    sign: null,
                    metric: `average opponent rating ${average}`,
                }
            }
            case "rating": {
                if (day.rating === null) return { text: "—", level: 0, sign: null, metric: "no rating" }
                const rating = Math.round(day.rating)
                return {
                    text: `${rating}`,
                    level: rangeLevel(rating, playerSpan.low, playerSpan.high),
                    sign: null,
                    metric: `rating ${rating}`,
                }
            }
            default:
                return null
        }
    }

    function monthModeSummary() {
        switch (view) {
            case "games":
                return ""
            case "time": {
                const totalSeconds = activeStats.reduce((total, day) => total + day.timeSeconds, 0)
                return totalSeconds > 0 ? `~${formatTimeRemaining(totalSeconds * 1000)} of live games` : "no live game time estimate"
            }
            case "winRate":
                return `${percentage(totalWins, totalGames)}% win rate`
            case "elo": {
                if (!activeStats.some(day => day.eloChange !== null)) return "no rated games"
                const totalChange = activeStats.reduce((total, day) => total + (day.eloChange ?? 0), 0)
                return `Elo ${signed(Math.round(totalChange))}`
            }
            case "score": {
                const totalDraws = activeStats.reduce((total, day) => total + day.draws, 0)
                return `${percentage(totalWins + totalDraws / 2, totalGames)}% score`
            }
            case "opponent": {
                const totalOpponentRating = activeStats.reduce((total, day) => total + day.opponentRatingTotal, 0)
                const opponentGames = activeStats.reduce((total, day) => total + day.opponentRatingGames, 0)
                return opponentGames ? `average opponent ${Math.round(totalOpponentRating / opponentGames)}` : ""
            }
            case "rating": {
                const rated = activeStats.filter(day => day.rating !== null)
                if (!rated.length) return ""
                return `latest rating ${Math.round(rated[rated.length - 1].rating as number)}`
            }
            default:
                return ""
        }
    }

    const viewTotal = monthModeSummary()

    function changeMonth(offset: number) {
        const next = months[monthIndex + offset]
        if (next) setViewMonth(next)
    }

    return (
        <div className="bg-backgroundBox rounded-borderRoundness p-4 flex flex-col gap-3" aria-busy={loading}>
            <div className="flex flex-row flex-wrap justify-between items-start gap-2">
                <div className="min-w-0">
                    <h2 className="font-extrabold text-lg text-foreground">Game calendar</h2>
                    <p className="text-xs text-foregroundGrey">{helperText}</p>
                </div>
                <div className="flex flex-row flex-wrap items-center justify-end gap-1">
                    <div role="group" aria-label="Select a day or a week" className="flex flex-row items-center gap-0.5 mr-1 rounded-borderRoundness bg-backgroundBoxBox p-0.5">
                        {(["day", "week"] as const).map(mode => (
                            <button
                                key={mode}
                                type="button"
                                aria-pressed={selectMode === mode}
                                onClick={() => setSelectMode(mode)}
                                className={`px-2.5 py-1 rounded-borderRoundness text-xs font-bold transition-colors ${selectMode === mode ? "bg-backgroundBoxBoxHighlighted text-black" : "text-foregroundGrey hover:text-foregroundHighlighted"}`}
                            >
                                {mode === "day" ? "Days" : "Weeks"}
                            </button>
                        ))}
                    </div>
                    <button
                        type="button"
                        onClick={() => changeMonth(-1)}
                        disabled={monthIndex <= 0}
                        aria-label="Previous month"
                        className="h-8 w-8 flex items-center justify-center rounded-borderRoundness bg-backgroundBoxBox text-lg font-bold text-foregroundGrey hover:bg-backgroundBoxBoxHover hover:text-foregroundHighlighted transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                    >
                        ‹
                    </button>
                    <span className="min-w-[130px] text-center text-sm font-bold text-foreground">{monthLabel(month)}</span>
                    <button
                        type="button"
                        onClick={() => changeMonth(1)}
                        disabled={monthIndex >= months.length - 1}
                        aria-label="Next month"
                        className="h-8 w-8 flex items-center justify-center rounded-borderRoundness bg-backgroundBoxBox text-lg font-bold text-foregroundGrey hover:bg-backgroundBoxBoxHover hover:text-foregroundHighlighted transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                    >
                        ›
                    </button>
                </div>
            </div>

            <div className="flex flex-row flex-wrap items-center gap-2">
                <label className="flex flex-row items-center gap-1.5 text-xs text-foregroundGrey">
                    View
                    <select
                        aria-label="Calendar view"
                        value={view}
                        onChange={event => setView(event.currentTarget.value as CalendarView)}
                        className="h-8 rounded-borderRoundness bg-backgroundBoxBox px-2 text-xs font-bold text-foreground outline-none hover:bg-backgroundBoxBoxHover"
                    >
                        {VIEWS.map(option => <option key={option.id} value={option.id}>{option.label}</option>)}
                    </select>
                </label>
            </div>

            <div className={`w-full max-w-[520px] grid grid-cols-7 gap-1 transition-opacity ${loading ? "opacity-60" : ""}`}>
                {WEEKDAYS.map(weekday => (
                    <span key={weekday} className="text-center text-[10px] uppercase tracking-wide font-bold text-foregroundGrey">{weekday[0]}</span>
                ))}
                {days.map((day, index) => {
                    if (day === null) return <span key={`empty-${index}`} className="aspect-square" />

                    const key = `${month}-${pad(day)}`
                    const dayInfo = stats[key] ?? null
                    const display = describeDay(dayInfo)
                    const hasGames = display !== null
                    const weekKey = weekStartKey(month, day)
                    const selected = selectedDay === key || selectedWeekStart === weekKey
                    const hovered = selectMode === "week" && hoveredWeekKey === weekKey
                    const backgroundColor = display
                        ? display.sign === "minus"
                            ? LOSS_COLORS[display.level]
                            : display.level > 0 ? HEAT_COLORS[display.level] : undefined
                        : undefined
                    const summaryText = dayInfo && dayInfo.games > 0
                        ? `${dayInfo.games} ${dayInfo.games === 1 ? "game" : "games"} (${dayInfo.wins}W ${dayInfo.draws}D ${dayInfo.losses}L)`
                        : "No games"
                    const metricText = display && display.metric ? ` · ${display.metric}` : ""
                    const dayText = dayInfo && dayInfo.games > 0
                        ? `${summaryText}${metricText} on ${dayLabel(month, day)}`
                        : `No games on ${dayLabel(month, day)}`
                    const label = selectMode === "week"
                        ? `${dayText} · Analyze the week starting ${keyLabel(weekKey)}`
                        : hasGames ? `${dayText} · Analyze this day` : dayText
                    const valueClass = display?.sign === "minus"
                        ? "text-lossRed"
                        : !display || display.text === "—"
                            ? "text-foregroundGrey"
                            : "text-foregroundHighlighted"

                    return (
                        <button
                            key={key}
                            type="button"
                            disabled={!loaded || busy || (selectMode === "day" && !hasGames)}
                            aria-pressed={selectMode === "week" ? selectedWeekStart === weekKey : selectedDay === key}
                            aria-label={label}
                            title={label}
                            onClick={() => selectMode === "week" ? onSelectWeek(weekKey) : onSelectDay(key)}
                            onMouseEnter={() => setHoveredWeekKey(weekKey)}
                            onMouseLeave={() => setHoveredWeekKey(null)}
                            style={{
                                ...(backgroundColor ? { backgroundColor } : undefined),
                                ...(hovered ? { boxShadow: "inset 0 0 0 1px rgba(129, 182, 76, 0.55)" } : undefined),
                            }}
                            className={`relative aspect-square min-w-0 rounded-borderRoundness p-1 flex flex-col justify-between text-left transition-[filter,box-shadow] disabled:cursor-default ${hasGames ? "cursor-pointer hover:brightness-125" : "bg-backgroundBoxBox"} ${hasGames && !backgroundColor ? "bg-backgroundBoxBox" : ""} ${selected ? "ring-2 ring-foregroundHighlighted" : ""}`}
                        >
                            <span className={`text-[10px] leading-none font-bold ${hasGames ? "text-foreground" : "text-foregroundGrey opacity-60"}`}>{day}</span>
                            {display ? <span className={`self-end ${view === "games" ? "text-sm vertical:text-base" : "text-[11px] vertical:text-sm"} font-extrabold leading-none ${valueClass}`}>{display.text}</span> : ""}
                        </button>
                    )
                })}
            </div>

            <div className="flex flex-row flex-wrap justify-between items-center gap-2 text-xs text-foregroundGrey">
                {loading || (!loaded && !failed) ? (
                    <span className="flex flex-row items-center gap-2">
                        <span className="h-2.5 w-2.5 rounded-full bg-backgroundBoxBoxHighlighted animate-pulse" />
                        Loading {monthLabel(month)} games…
                    </span>
                ) : failed ? (
                    <span className="flex flex-row flex-wrap items-center gap-2">
                        Chess.com did not return {monthLabel(month)}.
                        <button
                            type="button"
                            onClick={() => onLoadMonth(month)}
                            className="font-bold text-foregroundHighlighted underline underline-offset-2"
                        >
                            Retry
                        </button>
                    </span>
                ) : (
                    <span>
                        {activeDays} active {activeDays === 1 ? "day" : "days"} · {totalGames} {totalGames === 1 ? "game" : "games"} in {monthLabel(month)}
                        {viewTotal ? ` · ${viewTotal}` : ""}
                    </span>
                )}
                {view === "elo" ? (
                    <span className="flex flex-row items-center gap-1" aria-hidden="true">
                        <span className="h-2.5 w-2.5 rounded-[2px]" style={{ backgroundColor: LOSS_COLORS[3] }} />
                        Lost
                        <span className="h-2.5 w-2.5 rounded-[2px] ml-1" style={{ backgroundColor: HEAT_COLORS[3] }} />
                        Gained
                    </span>
                ) : (
                    <span className="flex flex-row items-center gap-1" aria-hidden="true">
                        Less
                        {HEAT_COLORS.slice(1).map(color => (
                            <span key={color} className="h-2.5 w-2.5 rounded-[2px]" style={{ backgroundColor: color }} />
                        ))}
                        More
                    </span>
                )}
            </div>
        </div>
    )
}
