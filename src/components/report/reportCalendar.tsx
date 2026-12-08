"use client"

import { useEffect, useState } from "react"

const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"]
const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]

// Tints of the site's accent green (--backgroundBoxBoxHighlighted).
const HEAT_COLORS = ["", "rgba(129, 182, 76, 0.16)", "rgba(129, 182, 76, 0.32)", "rgba(129, 182, 76, 0.46)", "rgba(129, 182, 76, 0.62)"]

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

export default function ReportCalendar(props: {
    months: string[],
    counts: Record<string, number>,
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
    const { months, counts, loadedMonths, loadingMonth, failedMonth, onLoadMonth, selectedDay, selectedWeekStart, onSelectDay, onSelectWeek, busy } = props

    const [viewMonth, setViewMonth] = useState<string | null>(null)
    const [selectMode, setSelectMode] = useState<"day" | "week">("day")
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
    const dayCounts = days.map(day => day === null ? 0 : counts[`${month}-${pad(day)}`] ?? 0)
    const totalGames = dayCounts.reduce((total, count) => total + count, 0)
    const activeDays = dayCounts.filter(count => count > 0).length
    const maxCount = Math.max(1, ...dayCounts)

    function changeMonth(offset: number) {
        const next = months[monthIndex + offset]
        if (next) setViewMonth(next)
    }

    return (
        <div className="bg-backgroundBox rounded-borderRoundness p-4 flex flex-col gap-3" aria-busy={loading}>
            <div className="flex flex-row flex-wrap justify-between items-start gap-2">
                <div className="min-w-0">
                    <h2 className="font-extrabold text-lg text-foreground">Game calendar</h2>
                    <p className="text-xs text-foregroundGrey">
                        {busy
                            ? "Standard games finished per day in the shown month. Pick a day or a week once the scan finishes."
                            : selectMode === "week"
                                ? "Click any day to analyze that whole week, Monday to Sunday. Use the arrows to pick another month."
                                : "Standard games finished per day in the shown month. Click a day to analyze it, or browse earlier months with the arrows."}
                    </p>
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

            <div className={`w-full max-w-[520px] grid grid-cols-7 gap-1 transition-opacity ${loading ? "opacity-60" : ""}`}>
                {WEEKDAYS.map(weekday => (
                    <span key={weekday} className="text-center text-[10px] uppercase tracking-wide font-bold text-foregroundGrey">{weekday[0]}</span>
                ))}
                {days.map((day, index) => {
                    if (day === null) return <span key={`empty-${index}`} className="aspect-square" />

                    const key = `${month}-${pad(day)}`
                    const count = counts[key] ?? 0
                    const weekKey = weekStartKey(month, day)
                    const selected = selectedDay === key || selectedWeekStart === weekKey
                    const hovered = selectMode === "week" && hoveredWeekKey === weekKey
                    const level = count === 0 ? 0 : Math.min(4, Math.max(1, Math.ceil((count / maxCount) * 4)))
                    const dayText = count
                        ? `${count} ${count === 1 ? "game" : "games"} on ${dayLabel(month, day)}`
                        : `No games on ${dayLabel(month, day)}`
                    const label = selectMode === "week"
                        ? `${dayText} · Analyze the week starting ${keyLabel(weekKey)}`
                        : count ? `${dayText} · Analyze this day` : dayText

                    return (
                        <button
                            key={key}
                            type="button"
                            disabled={!loaded || busy || (selectMode === "day" && !count)}
                            aria-pressed={selectMode === "week" ? selectedWeekStart === weekKey : selectedDay === key}
                            aria-label={label}
                            title={label}
                            onClick={() => selectMode === "week" ? onSelectWeek(weekKey) : onSelectDay(key)}
                            onMouseEnter={() => setHoveredWeekKey(weekKey)}
                            onMouseLeave={() => setHoveredWeekKey(null)}
                            style={{
                                ...(count ? { backgroundColor: HEAT_COLORS[level] } : undefined),
                                ...(hovered ? { boxShadow: "inset 0 0 0 1px rgba(129, 182, 76, 0.55)" } : undefined),
                            }}
                            className={`relative aspect-square min-w-0 rounded-borderRoundness p-1 flex flex-col justify-between text-left transition-[filter,box-shadow] disabled:cursor-default ${count ? "cursor-pointer hover:brightness-125" : "bg-backgroundBoxBox"} ${selected ? "ring-2 ring-foregroundHighlighted" : ""}`}
                        >
                            <span className={`text-[10px] leading-none font-bold ${count ? "text-foreground" : "text-foregroundGrey opacity-60"}`}>{day}</span>
                            {count ? <span className="self-end text-sm vertical:text-base font-extrabold leading-none text-foregroundHighlighted">{count}</span> : ""}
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
                    <span>{activeDays} active {activeDays === 1 ? "day" : "days"} · {totalGames} {totalGames === 1 ? "game" : "games"} in {monthLabel(month)}</span>
                )}
                <span className="flex flex-row items-center gap-1" aria-hidden="true">
                    Less
                    {HEAT_COLORS.slice(1).map(color => (
                        <span key={color} className="h-2.5 w-2.5 rounded-[2px]" style={{ backgroundColor: color }} />
                    ))}
                    More
                </span>
            </div>
        </div>
    )
}
