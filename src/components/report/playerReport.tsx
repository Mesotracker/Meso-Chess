"use client"

import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react"
import {
    fetchReportArchives,
    fetchReportMonthDayCounts,
    reportDayFromKey,
    REPORT_RANGES,
    ReportError,
    summarizeReport,
} from "@/engine/playerReport"
import { DEFAULT_DEPTH, DEPTH_LEVELS } from "@/engine/depth"
import { SKILL_WINDOW_DAYS } from "@/engine/skillIndex"
import type { SkillLookbackGame } from "@/engine/skillIndex"
import DepthPicker from "@/components/depth/depthPicker"
import type { ReportArchive, ReportGame, ReportRange } from "@/engine/playerReport"
import { scanReportGames } from "./reportScan"
import type { ScanCurrentGame } from "./reportScan"
import ReportCalendar from "./reportCalendar"
import ReportResults from "./reportResults"
import { formatReportDate, formatReportDay, formatReportDayKey, formatTimeRemaining } from "./format"

type ReportStatus = "idle" | "fetching" | "starting" | "analyzing" | "done" | "empty"

const DEFAULT_RANGE: ReportRange = "week"
const LAST_SCAN_KEY = "reportLastScan"
const REPORT_TIME_CLASSES = [
    { id: "all", label: "All" },
    { id: "bullet", label: "Bullet" },
    { id: "blitz", label: "Blitz" },
    { id: "rapid", label: "Rapid" },
]

interface SavedScan {
    username: string,
    range: ReportRange,
    depth: number,
    timeClass: string,
    at: number,
}

function loadSavedScan(): SavedScan | null {
    try {
        const raw = localStorage.getItem(LAST_SCAN_KEY)
        if (!raw) return null
        const value = JSON.parse(raw) as Partial<SavedScan>
        if (typeof value.username !== "string" || !value.username.trim()) return null
        if (!REPORT_RANGES.some(option => option.id === value.range)) return null
        if (!DEPTH_LEVELS.some(level => level.depth === value.depth)) return null
        const timeClass = typeof value.timeClass === "string" && REPORT_TIME_CLASSES.some(option => option.id === value.timeClass)
            ? value.timeClass
            : "all"
        return { username: value.username, range: value.range as ReportRange, depth: value.depth as number, timeClass, at: typeof value.at === "number" ? value.at : Date.now() }
    } catch {
        return null
    }
}

interface RangeScan {
    games: ReportGame[],
    skillGames: ReportGame[],
    skillLookback?: SkillLookbackGame[],
    skipped: number,
}

// A day or a week picked from the calendar. The report fetches and analyzes
// only the games that ended inside this window.
interface ReportSlice {
    start: number,
    end: number,
    label: string,
    dayKey: string | null,
    weekStart: string | null,
}

function formatWeekLabel(start: number, end: number) {
    const endTime = end - 1
    const sameYear = new Date(start).getFullYear() === new Date(endTime).getFullYear()

    return sameYear
        ? `Week of ${formatReportDay(start)} – ${formatReportDate(endTime)}`
        : `Week of ${formatReportDate(start)} – ${formatReportDate(endTime)}`
}

export default function PlayerReport() {
    const [username, setUsername] = useState("")
    const [range, setRange] = useState<ReportRange>(DEFAULT_RANGE)
    const [depth, setDepth] = useState(DEFAULT_DEPTH)
    const [timeClass, setTimeClass] = useState("all")
    const [resultUsername, setResultUsername] = useState("")
    const [resultRange, setResultRange] = useState<ReportRange>(DEFAULT_RANGE)
    const [resultDepth, setResultDepth] = useState(DEFAULT_DEPTH)
    const [resultTimeClass, setResultTimeClass] = useState("all")
    const [status, setStatus] = useState<ReportStatus>("idle")
    const [message, setMessage] = useState("")
    const [progress, setProgress] = useState(0)
    const [timeRemaining, setTimeRemaining] = useState<number | null>(null)
    const [currentGame, setCurrentGame] = useState<ScanCurrentGame | null>(null)
    const [games, setGames] = useState<ReportGame[]>([])
    const [skillGames, setSkillGames] = useState<ReportGame[]>([])
    const [skillLookback, setSkillLookback] = useState<SkillLookbackGame[] | undefined>(undefined)
    const [skipped, setSkipped] = useState(0)
    const [skippedDetails, setSkippedDetails] = useState<{ url: string, opponent: string, reason: string }[]>([])
    const [error, setError] = useState<string | null>(null)
    const [calendarArchives, setCalendarArchives] = useState<ReportArchive[]>([])
    const [calendarCounts, setCalendarCounts] = useState<Record<string, number>>({})
    const [calendarLoaded, setCalendarLoaded] = useState<Record<string, boolean>>({})
    const [calendarLoadingMonth, setCalendarLoadingMonth] = useState<string | null>(null)
    const [calendarFailedMonth, setCalendarFailedMonth] = useState<string | null>(null)
    const [calendarPlayer, setCalendarPlayer] = useState("")
    const [calendarOpening, setCalendarOpening] = useState(false)
    const [activeSlice, setActiveSlice] = useState<ReportSlice | null>(null)
    const [savedCount, setSavedCount] = useState(0)
    const [priorRatedGames, setPriorRatedGames] = useState<number | null>(null)
    const [lastScan, setLastScan] = useState<SavedScan | null>(null)

    const abortRef = useRef<AbortController | null>(null)
    const workerRef = useRef<Worker | null>(null)
    const rangeScanRef = useRef<RangeScan | null>(null)
    const calendarAbortRef = useRef<AbortController | null>(null)
    const calendarRequestRef = useRef<string | null>(null)
    const calendarArchivesAbortRef = useRef<AbortController | null>(null)
    const calendarSectionRef = useRef<HTMLDivElement | null>(null)
    const scrollToCalendarRef = useRef(false)

    const running = status === "fetching" || status === "starting" || status === "analyzing"
    const summary = useMemo(() => summarizeReport(games, skillGames, skillLookback), [games, skillGames, skillLookback])
    const rangeLabel = REPORT_RANGES.find(option => option.id === resultRange)?.label ?? "Selected range"
    const calendarMonths = useMemo(() => calendarArchives.map(archive => archive.month), [calendarArchives])

    const loadCalendarMonth = useCallback((month: string) => {
        if (calendarRequestRef.current === month) return

        const archive = calendarArchives.find(entry => entry.month === month)
        if (!archive) return

        calendarAbortRef.current?.abort()
        const controller = new AbortController()
        calendarAbortRef.current = controller
        calendarRequestRef.current = month

        setCalendarLoadingMonth(month)
        setCalendarFailedMonth(null)

        void fetchReportMonthDayCounts(archive, controller.signal, { username: calendarPlayer, timeClass })
            .then(dayCounts => {
                setCalendarCounts(previous => {
                    const merged = { ...previous }
                    for (const [key, count] of Object.entries(dayCounts)) merged[key] = (merged[key] ?? 0) + count
                    return merged
                })
                setCalendarLoaded(previous => ({ ...previous, [month]: true }))
            })
            .catch(() => {
                if (controller.signal.aborted) return
                setCalendarLoaded(previous => ({ ...previous, [month]: true }))
                setCalendarFailedMonth(month)
            })
            .finally(() => {
                if (calendarRequestRef.current === month) calendarRequestRef.current = null
                setCalendarLoadingMonth(current => current === month ? null : current)
            })
    }, [calendarArchives, calendarPlayer, timeClass])

    // Load the player's months before any scan, so the calendar is ready from
    // the form. A day or week picked there scans only that window.
    async function openCalendar() {
        if (running || calendarOpening) return

        const player = username.trim()
        if (!player) {
            setError("Enter a Chess.com username.")
            return
        }

        calendarArchivesAbortRef.current?.abort()
        const controller = new AbortController()
        calendarArchivesAbortRef.current = controller
        setCalendarOpening(true)
        setError(null)

        try {
            const archives = await fetchReportArchives(player, controller.signal)
            if (controller.signal.aborted) return

            if (!archives.length) {
                setError(`Chess.com has no game archives for ${player}. Check the username and try again.`)
                return
            }

            calendarAbortRef.current?.abort()
            calendarRequestRef.current = null
            setCalendarPlayer(player)
            setCalendarArchives(archives)
            setCalendarCounts({})
            setCalendarLoaded({})
            setCalendarLoadingMonth(null)
            setCalendarFailedMonth(null)
            localStorage.setItem("reportUsername", player)
            scrollToCalendarRef.current = true
        } catch (calendarError) {
            if (controller.signal.aborted) return
            setError(calendarError instanceof ReportError ? calendarError.message : "The game calendar could not be loaded. Try again in a moment.")
        } finally {
            if (calendarArchivesAbortRef.current === controller) {
                calendarArchivesAbortRef.current = null
                setCalendarOpening(false)
            }
        }
    }

    useEffect(() => {
        if (!scrollToCalendarRef.current || !calendarArchives.length) return
        scrollToCalendarRef.current = false
        calendarSectionRef.current?.scrollIntoView({ behavior: "smooth", block: "start" })
    }, [calendarArchives])

    useEffect(() => {
        const savedUsername = localStorage.getItem("reportUsername")
        if (savedUsername) setUsername(savedUsername)

        const savedRange = localStorage.getItem("reportRange")
        if (REPORT_RANGES.some(option => option.id === savedRange)) setRange(savedRange as ReportRange)

        const savedDepth = Number(localStorage.getItem("reportDepth"))
        if (DEPTH_LEVELS.some(level => level.depth === savedDepth)) setDepth(savedDepth)

        const savedTimeClass = localStorage.getItem("reportTimeClass")
        if (REPORT_TIME_CLASSES.some(option => option.id === savedTimeClass)) setTimeClass(savedTimeClass as string)

        setLastScan(loadSavedScan())
    }, [])

    useEffect(() => {
        return () => {
            abortRef.current?.abort()
            calendarAbortRef.current?.abort()
            calendarArchivesAbortRef.current?.abort()
            workerRef.current?.terminate()
        }
    }, [])

    function changeRange(nextRange: ReportRange) {
        setRange(nextRange)
        localStorage.setItem("reportRange", nextRange)
    }

    function changeDepth(nextDepth: number) {
        setDepth(nextDepth)
        localStorage.setItem("reportDepth", String(nextDepth))

        // A cached range scan was made at the old depth, so do not return to it.
        rangeScanRef.current = null
    }

    function changeTimeClass(nextTimeClass: string) {
        if (nextTimeClass === timeClass) return

        setTimeClass(nextTimeClass)
        localStorage.setItem("reportTimeClass", nextTimeClass)

        // A cached range scan was made for the old time class.
        rangeScanRef.current = null

        // Calendar day counts follow the time class, so reload the shown month.
        if (calendarPlayer) {
            calendarAbortRef.current?.abort()
            calendarRequestRef.current = null
            setCalendarCounts({})
            setCalendarLoaded({})
            setCalendarLoadingMonth(null)
            setCalendarFailedMonth(null)
        }
    }

    function cancelReport() {
        abortRef.current?.abort()

        const worker = workerRef.current
        if (!worker) return

        try {
            worker.postMessage("stop")
        } catch { }
    }

    async function startReport(player: string, reportRange: ReportRange, slice: ReportSlice | null, depthOverride?: number, timeClassOverride?: string) {
        if (running || abortRef.current) return

        if (!player) {
            setError("Enter a Chess.com username.")
            return
        }

        const scanDepth = depthOverride ?? depth
        const scanTimeClass = timeClassOverride ?? timeClass

        if (!slice) {
            localStorage.setItem("reportUsername", player)
            rangeScanRef.current = null

            // Keep the calendar when it already shows this player. Another
            // player's calendar is cleared so stale days cannot be picked.
            if (calendarPlayer !== player) {
                calendarAbortRef.current?.abort()
                calendarRequestRef.current = null
                setCalendarPlayer("")
                setCalendarArchives([])
                setCalendarCounts({})
                setCalendarLoaded({})
                setCalendarLoadingMonth(null)
                setCalendarFailedMonth(null)
            }
        }

        setResultUsername(player)
        setResultRange(reportRange)
        setResultDepth(scanDepth)
        setResultTimeClass(scanTimeClass)
        setActiveSlice(slice)

        setError(null)
        setGames([])
        setSkillGames([])
        setSkillLookback(undefined)
        setSkipped(0)
        setSkippedDetails([])
        setProgress(0)
        setTimeRemaining(null)
        setSavedCount(0)
        setPriorRatedGames(null)
        setCurrentGame(null)
        setMessage("Fetching game archives…")
        setStatus("fetching")

        const saved: SavedScan = { username: player, range: reportRange, depth: scanDepth, timeClass: scanTimeClass, at: Date.now() }
        try {
            localStorage.setItem(LAST_SCAN_KEY, JSON.stringify(saved))
        } catch {
            // Storage can be full. The scan still runs without a resume point.
        }
        setLastScan(saved)

        const controller = new AbortController()
        abortRef.current = controller

        try {
            const result = await scanReportGames(
                player,
                reportRange,
                scanDepth,
                slice ? { start: slice.start, end: slice.end, label: slice.label } : null,
                controller.signal,
                {
                    onStage: stage => {
                        setStatus(stage)
                        if (stage === "fetching") setMessage("Fetching game archives…")
                        else if (stage === "starting") setMessage("Loading the analysis engine…")
                        else setMessage("Analyzing games…")
                    },
                    onMessage: setMessage,
                    onProgress: setProgress,
                    onTimeRemaining: setTimeRemaining,
                    onCurrentGame: setCurrentGame,
                    onCachedCount: setSavedCount,
                    onWorker: worker => {
                        workerRef.current = worker
                    },
                },
                { timeClass: scanTimeClass }
            )

            if (!slice) {
                setCalendarPlayer(player)
                setCalendarArchives(result.archives)
            }

            if (!result.games.length) {
                localStorage.removeItem(LAST_SCAN_KEY)
                setLastScan(null)
                setStatus("empty")
                setMessage("")
                return
            }

            setSkipped(result.skipped)
            setSkippedDetails(result.skippedDetails)
            setPriorRatedGames(result.priorRatedGames)

            if (!slice) {
                rangeScanRef.current = { games: result.games, skillGames: result.skillGames, skillLookback: result.skillLookback, skipped: result.skipped }
            }

            localStorage.removeItem(LAST_SCAN_KEY)
            setLastScan(null)
            setProgress(100)
            setMessage("")
            setGames(result.games)
            setSkillGames(result.skillGames)
            setSkillLookback(result.skillLookback)
            setStatus("done")
        } catch (reportError) {
            if (controller.signal.aborted) {
                setStatus("idle")
                setMessage("")
                return
            }

            setError(reportError instanceof ReportError ? reportError.message : "The report could not be finished. Try again in a moment.")
            setStatus("idle")
        } finally {
            setTimeRemaining(null)
            setCurrentGame(null)
            abortRef.current = null
            workerRef.current = null
        }
    }

    function runReport(e: FormEvent<HTMLFormElement>) {
        e.preventDefault()
        void startReport(username.trim(), range, null)
    }

    function analyzeDay(key: string) {
        if (running || !calendarPlayer) return

        const day = reportDayFromKey(key)

        void startReport(calendarPlayer, resultRange, {
            start: day.start,
            end: day.end,
            label: formatReportDayKey(key),
            dayKey: key,
            weekStart: null,
        })
    }

    function analyzeWeek(weekStart: string) {
        if (running || !calendarPlayer) return

        const start = reportDayFromKey(weekStart).start
        const endDate = new Date(start)
        endDate.setDate(endDate.getDate() + 7)
        const end = endDate.getTime()

        void startReport(calendarPlayer, resultRange, {
            start,
            end,
            label: formatWeekLabel(start, end),
            dayKey: null,
            weekStart,
        })
    }

    function showRange() {
        if (running) return

        const cached = rangeScanRef.current

        if (!cached) {
            void startReport(resultUsername, resultRange, null, resultDepth, resultTimeClass)
            return
        }

        setActiveSlice(null)
        setGames(cached.games)
        setSkillGames(cached.skillGames)
        setSkillLookback(cached.skillLookback)
        setSkipped(cached.skipped)
        setProgress(100)
        setError(null)
        setStatus("done")
    }

    function resumeLastScan() {
        if (running || !lastScan) return

        const resumeTimeClass = lastScan.timeClass ?? "all"

        setUsername(lastScan.username)
        setRange(lastScan.range)
        setDepth(lastScan.depth)
        setTimeClass(resumeTimeClass)

        if (calendarPlayer && resumeTimeClass !== timeClass) {
            calendarAbortRef.current?.abort()
            calendarRequestRef.current = null
            setCalendarCounts({})
            setCalendarLoaded({})
            setCalendarLoadingMonth(null)
            setCalendarFailedMonth(null)
        }

        void startReport(lastScan.username, lastScan.range, null, lastScan.depth, resumeTimeClass)
    }

    function retrySkipped() {
        if (running || !resultUsername) return
        void startReport(resultUsername, resultRange, activeSlice, resultDepth, resultTimeClass)
    }

    const barWidth = status === "analyzing" ? `${Math.max(1, progress)}%` : status === "starting" ? "12%" : "8%"

    return (
        <div className="w-full max-w-[1050px] mx-auto flex flex-col gap-4 py-2">
            <div className="flex flex-col gap-1">
                <h1 className="text-3xl font-extrabold text-foreground">Player report</h1>
                <p className="text-foregroundGrey">Scan a Chess.com player&apos;s games for a skill index, estimated playing Elo, phase ratings, charts and a game list.</p>
            </div>

            <form onSubmit={runReport} className="bg-backgroundBox rounded-borderRoundness p-4 flex flex-col gap-3">
                <div className="flex flex-col navTop:flex-row gap-2">
                    <div className="flex-1 min-w-0">
                        <label htmlFor="report-username" className="sr-only">Chess.com username</label>
                        <input
                            id="report-username"
                            type="text"
                            value={username}
                            onChange={e => setUsername(e.currentTarget.value)}
                            disabled={running}
                            spellCheck={false}
                            autoCapitalize="none"
                            autoComplete="off"
                            placeholder="Chess.com username"
                            className="w-full h-14 px-4 flex items-center transition-colors text-lg font-bold rounded-borderRoundness border-border hover:border-borderHighlighted focus:border-borderHighlighted border-solid border-[1px] bg-backgroundBoxBox outline-none placeholder:text-placeholder placeholder:font-normal disabled:opacity-60"
                        />
                    </div>
                    <div className="flex flex-row gap-2">
                        <button
                            type="button"
                            onClick={() => void openCalendar()}
                            disabled={running || calendarOpening}
                            aria-pressed={calendarMonths.length > 0}
                            title="See the player's games by day or week before you build a report"
                            className={`h-14 px-5 rounded-borderRoundness text-lg font-extrabold transition-colors disabled:opacity-60 disabled:cursor-not-allowed whitespace-nowrap ${calendarMonths.length > 0 ? "bg-backgroundBoxBoxHighlighted text-black hover:bg-backgroundBoxBoxHighlightedHover" : "bg-backgroundBoxBox text-foregroundGrey hover:bg-backgroundBoxBoxHover hover:text-foregroundHighlighted"}`}
                        >
                            {calendarOpening ? "Loading calendar…" : "Game calendar"}
                        </button>
                        <button
                            type="submit"
                            disabled={running}
                            className="h-14 px-6 rounded-borderRoundness text-lg font-extrabold bg-backgroundBoxBoxHighlighted hover:bg-backgroundBoxBoxHighlightedHover transition-colors disabled:opacity-60 disabled:cursor-not-allowed whitespace-nowrap"
                        >
                            {running ? "Scanning…" : "Build report"}
                        </button>
                    </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                    {REPORT_RANGES.map(option => {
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

                <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs uppercase tracking-wide font-bold text-foregroundGrey">Time class</span>
                    {REPORT_TIME_CLASSES.map(option => {
                        const selected = timeClass === option.id

                        return (
                            <button
                                key={option.id}
                                type="button"
                                title={option.id === "all" ? "Games of every time class" : `${option.label} games only`}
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

                <div className="flex flex-col vertical:flex-row vertical:items-center vertical:justify-between gap-2">
                    <DepthPicker value={depth} onChange={changeDepth} disabled={running} label="Scan depth" />
                    <span className="text-xs text-foregroundGrey">Quick is fastest. Deep is slowest but sees more tactics.</span>
                </div>

                <p className="text-xs text-foregroundGrey">
                    Every standard game in the selected range is scanned at depth {depth} and saved in this browser.
                    The Time class buttons limit the report and the calendar counts to bullet, blitz or rapid games; All keeps every time class.
                    The Game calendar button loads the player&apos;s months before a scan, so you can pick a day or a week first.
                    A day or week picked there scans only its own games in the report list. A one-day report estimates the {SKILL_WINDOW_DAYS}-day skill window from that day and the win/loss results of earlier games, without scanning them. A week or a full range also scans the earlier games in the {SKILL_WINDOW_DAYS} days before the newest game, so the skill index matches the all-time graph.
                    A repeat range or a calendar day from an earlier scan is not searched again.
                </p>
            </form>

            {lastScan && !running ? (
                <div className="bg-backgroundBox rounded-borderRoundness p-4 flex flex-row flex-wrap items-center justify-between gap-3">
                    <div className="min-w-0">
                        <span className="text-xs uppercase tracking-wide font-bold text-foregroundGrey">Unfinished scan</span>
                        <p className="text-sm text-foreground">
                            <span className="font-bold">{lastScan.username}</span> · {REPORT_RANGES.find(option => option.id === lastScan.range)?.label ?? lastScan.range} · depth {lastScan.depth}
                        </p>
                        <p className="text-xs text-foregroundGrey">Games already scanned come from saved analysis.</p>
                    </div>
                    <button
                        type="button"
                        onClick={resumeLastScan}
                        className="px-4 py-2 rounded-borderRoundness bg-backgroundBoxBoxHighlighted text-sm font-extrabold text-black hover:bg-backgroundBoxBoxHighlightedHover transition-colors"
                    >
                        Resume scan
                    </button>
                </div>
            ) : ""}

            {error ? (
                <div className="bg-lossRed text-white rounded-borderRoundness p-3 font-bold" role="alert">{error}</div>
            ) : ""}

            {running ? (
                <div className="bg-backgroundBox rounded-borderRoundness p-4 flex flex-col gap-3">
                    <div className="flex flex-row justify-between items-baseline gap-2">
                        <span className="font-extrabold text-lg">
                            {status === "fetching" ? "Finding games" : status === "starting" ? "Starting engine" : "Analyzing games"}
                        </span>
                        <span className="text-sm font-bold text-foregroundGrey">{status === "analyzing" ? `${Math.floor(progress)}%` : ""}</span>
                    </div>

                    <div className="h-2 w-full rounded-full bg-backgroundBoxBox overflow-hidden">
                        <div
                            className={`h-full bg-backgroundBoxBoxHighlighted transition-[width] duration-150 ${status === "fetching" ? "animate-pulse" : ""}`}
                            style={{ width: barWidth }}
                        />
                    </div>

                    <div className="flex flex-row flex-wrap justify-between gap-2 text-sm text-foregroundGrey">
                        <span className="min-w-0 truncate">
                            {message}
                            {savedCount ? ` · ${savedCount} ${savedCount === 1 ? "game" : "games"} from saved analysis` : ""}
                        </span>
                        <span className="flex flex-row flex-wrap items-center gap-x-3 gap-y-1">
                            {status === "analyzing" ? (
                                <span className={`whitespace-nowrap ${timeRemaining !== null ? "font-bold text-foreground" : ""}`}>
                                    {timeRemaining !== null ? `About ${formatTimeRemaining(timeRemaining)} left` : "Estimating time left…"}
                                </span>
                            ) : ""}
                            {currentGame ? (
                                <span className="whitespace-nowrap">
                                    {currentGame.inReportRange
                                        ? `Game ${currentGame.index} of ${currentGame.total} scanned`
                                        : `Skill lookback ${currentGame.index - currentGame.reportTotal} of ${currentGame.total - currentGame.reportTotal}`}
                                    {currentGame.total > currentGame.reportTotal ? ` · ${currentGame.reportTotal} in report range` : ""}
                                </span>
                            ) : ""}
                        </span>
                    </div>

                    <div className="flex flex-row flex-wrap justify-between items-center gap-2">
                        <span className="min-w-0 truncate text-xs text-foregroundGrey">
                            {currentGame ? `vs ${currentGame.opponent} · ${formatReportDate(currentGame.endTime)}` : "This can take a few minutes for a large batch."}
                        </span>
                        <button type="button" onClick={cancelReport} className="px-3 py-1.5 rounded-borderRoundness bg-backgroundBoxBox text-sm font-bold text-foregroundGrey hover:bg-backgroundBoxBoxHover hover:text-foregroundHighlighted transition-colors">
                            Cancel
                        </button>
                    </div>
                </div>
            ) : ""}

            {status === "empty" ? (
                <div className="bg-backgroundBox rounded-borderRoundness p-6 flex flex-col gap-2 items-center text-center">
                    <span className="font-extrabold text-xl">{activeSlice ? "No games in this selection" : "No standard games found"}</span>
                    <span className="text-sm text-foregroundGrey">
                        {activeSlice
                            ? `${activeSlice.label} has no standard games in the scanned archives. Go back to the full range to pick another day or week.`
                            : "Try a longer time range or check that the username is spelled correctly."}
                    </span>
                    {activeSlice ? (
                        <button type="button" onClick={showRange} className="mt-1 px-3 py-1.5 rounded-borderRoundness bg-backgroundBoxBox text-sm font-bold text-foregroundGrey hover:bg-backgroundBoxBoxHover hover:text-foregroundHighlighted transition-colors">
                            Back to full range
                        </button>
                    ) : ""}
                </div>
            ) : ""}

            {calendarMonths.length > 0 ? (
                <div ref={calendarSectionRef} className="scroll-mt-4">
                    <ReportCalendar
                        months={calendarMonths}
                        counts={calendarCounts}
                        loadedMonths={calendarLoaded}
                        loadingMonth={calendarLoadingMonth}
                        failedMonth={calendarFailedMonth}
                        onLoadMonth={loadCalendarMonth}
                        selectedDay={activeSlice?.dayKey ?? null}
                        selectedWeekStart={activeSlice?.weekStart ?? null}
                        onSelectDay={analyzeDay}
                        onSelectWeek={analyzeWeek}
                        busy={running}
                    />
                </div>
            ) : ""}

            {status === "done" ? (
                <ReportResults
                    summary={summary}
                    skillGames={skillGames}
                    username={resultUsername}
                    range={resultRange}
                    rangeLabel={rangeLabel}
                    timeClass={resultTimeClass}
                    sliceLabel={activeSlice?.label ?? null}
                    sliceWindow={activeSlice ? { start: activeSlice.start, end: activeSlice.end, label: activeSlice.label } : null}
                    depth={resultDepth}
                    skipped={skipped}
                    skippedDetails={skippedDetails}
                    accountGames={priorRatedGames}
                    onShowRange={showRange}
                    onRetrySkipped={retrySkipped}
                />
            ) : ""}
        </div>
    )
}
