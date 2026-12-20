"use client"

import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react"
import {
    analyzeReportGameCached,
    createReportEngine,
    fetchReportGames,
    fetchReportMonthDayCounts,
    fetchReportOpenings,
    fetchReportPriorRatedGames,
    getCachedReportGame,
    reportDayFromKey,
    REPORT_RANGES,
    ReportError,
    summarizeReport,
} from "@/engine/playerReport"
import { DEFAULT_DEPTH, DEPTH_LEVELS } from "@/engine/depth"
import DepthPicker from "@/components/depth/depthPicker"
import type { ReportArchive, ReportGame, ReportRange } from "@/engine/playerReport"
import { createReviewPool, getEngineSettings, prepareStockfish, reportBookNodeBudgetForDepth, reportNodeBudgetForDepth } from "@/engine/stockfish"
import type { ReviewWorkerPool } from "@/engine/stockfish"
import ReportCalendar from "./reportCalendar"
import ReportResults from "./reportResults"
import { formatReportDate, formatReportDay, formatReportDayKey } from "./format"

type ReportStatus = "idle" | "fetching" | "starting" | "analyzing" | "done" | "empty"

const DEFAULT_RANGE: ReportRange = "week"
const ENGINE_TIMEOUT = 30000
const LAST_SCAN_KEY = "reportLastScan"

interface SavedScan {
    username: string,
    range: ReportRange,
    depth: number,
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
        return { username: value.username, range: value.range as ReportRange, depth: value.depth as number, at: typeof value.at === "number" ? value.at : Date.now() }
    } catch {
        return null
    }
}

interface CurrentGame {
    index: number,
    total: number,
    opponent: string,
    endTime: number,
}

interface RangeScan {
    games: ReportGame[],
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

function withTimeout<T>(promise: Promise<T>, milliseconds: number) {
    return new Promise<T>((resolve, reject) => {
        const timer = setTimeout(() => reject(new ReportError("The analysis engine took too long to start. Reload the page and try again.")), milliseconds)

        promise.then(value => {
            clearTimeout(timer)
            resolve(value)
        }, error => {
            clearTimeout(timer)
            reject(error)
        })
    })
}

export default function PlayerReport() {
    const [username, setUsername] = useState("")
    const [range, setRange] = useState<ReportRange>(DEFAULT_RANGE)
    const [depth, setDepth] = useState(DEFAULT_DEPTH)
    const [resultUsername, setResultUsername] = useState("")
    const [resultRange, setResultRange] = useState<ReportRange>(DEFAULT_RANGE)
    const [resultDepth, setResultDepth] = useState(DEFAULT_DEPTH)
    const [status, setStatus] = useState<ReportStatus>("idle")
    const [message, setMessage] = useState("")
    const [progress, setProgress] = useState(0)
    const [currentGame, setCurrentGame] = useState<CurrentGame | null>(null)
    const [games, setGames] = useState<ReportGame[]>([])
    const [skipped, setSkipped] = useState(0)
    const [skippedDetails, setSkippedDetails] = useState<{ url: string, opponent: string, reason: string }[]>([])
    const [error, setError] = useState<string | null>(null)
    const [calendarArchives, setCalendarArchives] = useState<ReportArchive[]>([])
    const [calendarCounts, setCalendarCounts] = useState<Record<string, number>>({})
    const [calendarLoaded, setCalendarLoaded] = useState<Record<string, boolean>>({})
    const [calendarLoadingMonth, setCalendarLoadingMonth] = useState<string | null>(null)
    const [calendarFailedMonth, setCalendarFailedMonth] = useState<string | null>(null)
    const [activeSlice, setActiveSlice] = useState<ReportSlice | null>(null)
    const [savedCount, setSavedCount] = useState(0)
    const [priorRatedGames, setPriorRatedGames] = useState<number | null>(null)
    const [lastScan, setLastScan] = useState<SavedScan | null>(null)

    const abortRef = useRef<AbortController | null>(null)
    const workerRef = useRef<Worker | null>(null)
    const rangeScanRef = useRef<RangeScan | null>(null)
    const calendarAbortRef = useRef<AbortController | null>(null)
    const calendarRequestRef = useRef<string | null>(null)

    const running = status === "fetching" || status === "starting" || status === "analyzing"
    const summary = useMemo(() => summarizeReport(games), [games])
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

        void fetchReportMonthDayCounts(archive, controller.signal)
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
    }, [calendarArchives])

    useEffect(() => {
        const savedUsername = localStorage.getItem("reportUsername")
        if (savedUsername) setUsername(savedUsername)

        const savedRange = localStorage.getItem("reportRange")
        if (REPORT_RANGES.some(option => option.id === savedRange)) setRange(savedRange as ReportRange)

        const savedDepth = Number(localStorage.getItem("reportDepth"))
        if (DEPTH_LEVELS.some(level => level.depth === savedDepth)) setDepth(savedDepth)

        setLastScan(loadSavedScan())
    }, [])

    useEffect(() => {
        return () => {
            abortRef.current?.abort()
            calendarAbortRef.current?.abort()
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

    function cancelReport() {
        abortRef.current?.abort()

        const worker = workerRef.current
        if (!worker) return

        try {
            worker.postMessage("stop")
        } catch { }
    }

    async function startReport(player: string, reportRange: ReportRange, slice: ReportSlice | null, depthOverride?: number) {
        if (running || abortRef.current) return

        if (!player) {
            setError("Enter a Chess.com username.")
            return
        }

        const scanDepth = depthOverride ?? depth

        if (!slice) {
            localStorage.setItem("reportUsername", player)
            rangeScanRef.current = null
            calendarAbortRef.current?.abort()
            calendarRequestRef.current = null
            setCalendarArchives([])
            setCalendarCounts({})
            setCalendarLoaded({})
            setCalendarLoadingMonth(null)
            setCalendarFailedMonth(null)
        }

        setResultUsername(player)
        setResultRange(reportRange)
        setResultDepth(scanDepth)
        setActiveSlice(slice)

        setError(null)
        setGames([])
        setSkipped(0)
        setSkippedDetails([])
        setProgress(0)
        setSavedCount(0)
        setPriorRatedGames(null)
        setCurrentGame(null)
        setMessage("Fetching game archives…")
        setStatus("fetching")

        const saved: SavedScan = { username: player, range: reportRange, depth: scanDepth, at: Date.now() }
        try {
            localStorage.setItem(LAST_SCAN_KEY, JSON.stringify(saved))
        } catch {
            // Storage can be full. The scan still runs without a resume point.
        }
        setLastScan(saved)

        const controller = new AbortController()
        abortRef.current = controller

        let worker: Worker | null = null
        let pool: ReviewWorkerPool | null = null
        let openings: Awaited<ReturnType<typeof fetchReportOpenings>> | null = null
        let skippedGames = 0
        let cachedHits = 0
        const skippedList: { url: string, opponent: string, reason: string }[] = []

        async function ensureEngine() {
            if (worker) return

            setStatus("starting")
            setMessage("Loading the analysis engine…")

            worker = createReportEngine()
            workerRef.current = worker

            const settings = getEngineSettings()
            const cores = navigator.hardwareConcurrency ?? 1
            // Report scans may use a few more threads than a live review.
            const threads = Math.max(1, Math.min(cores, settings.isMobile ? 3 : 4))
            await withTimeout(prepareStockfish(worker, threads, settings.hash), ENGINE_TIMEOUT)

            if (controller.signal.aborted) throw new ReportError("Report cancelled.")

            // Searches inside each game run across the same worker pool as the
            // single-game review, so a scan uses every available core.
            pool = await createReviewPool(worker, settings, controller.signal, settings.isMobile ? 3 : 4)

            if (controller.signal.aborted) {
                pool.close()
                throw new ReportError("Report cancelled.")
            }

            openings = await fetchReportOpenings(controller.signal)
            setStatus("analyzing")
            setMessage("Analyzing games…")
        }

        try {
            const fetched = await fetchReportGames(
                player,
                reportRange,
                controller.signal,
                setMessage,
                slice ? { start: slice.start, end: slice.end } : undefined
            )

            if (!slice) setCalendarArchives(fetched.archives)

            if (!fetched.games.length) {
                localStorage.removeItem(LAST_SCAN_KEY)
                setLastScan(null)
                setStatus("empty")
                setMessage("")
                return
            }

            // Account game count lets the FIDE chart keep the same K-factor
            // across different report ranges.
            const prior = await fetchReportPriorRatedGames(player, controller.signal)
            if (controller.signal.aborted) throw new ReportError("Report cancelled.")
            setPriorRatedGames(prior)

            const total = fetched.games.length
            const analyzed: ReportGame[] = []
            // Batch scans use a light node budget and skip review-only work so
            // a report can cover many games quickly.
            const scanOptions = {
                fullNodes: reportNodeBudgetForDepth(scanDepth),
                bookNodes: reportBookNodeBudgetForDepth(scanDepth),
                lite: true,
                reuseEngine: true,
            }
            let lastPercent = -1
            const reportProgress = (value: number) => {
                const percent = Math.min(99, Math.round(value))
                if (percent === lastPercent) return
                lastPercent = percent
                setProgress(percent)
            }

            setStatus("analyzing")
            setMessage("Analyzing games…")

            for (let i = 0; i < fetched.games.length; i++) {
                if (controller.signal.aborted) throw new ReportError("Report cancelled.")

                const game = fetched.games[i]

                setCurrentGame({
                    index: i + 1,
                    total,
                    opponent: game.white.username.toLowerCase() === player.toLowerCase() ? game.black.username : game.white.username,
                    endTime: game.end_time * 1000,
                })

                try {
                    const cached = await getCachedReportGame(game.url, scanDepth)
                    if (controller.signal.aborted) throw new ReportError("Report cancelled.")

                    if (cached) {
                        analyzed.push(cached)
                        cachedHits++
                        setSavedCount(cachedHits)
                        reportProgress(((i + 1) / total) * 100)
                        continue
                    }

                    await ensureEngine()

                    const engine = worker as Worker | null
                    const book = openings as Awaited<ReturnType<typeof fetchReportOpenings>> | null
                    const activePool = pool as ReviewWorkerPool | null
                    if (!engine || !book || !activePool) throw new ReportError("The analysis engine did not start. Reload the page and try again.")

                    const result = await analyzeReportGameCached(
                        activePool.workers,
                        game,
                        player,
                        scanDepth,
                        book,
                        controller.signal,
                        gameProgress => {
                            reportProgress(((i + Math.min(gameProgress, 100) / 100) / total) * 100)
                        },
                        scanOptions
                    )

                    analyzed.push(result.game)
                    if (result.cached) {
                        cachedHits++
                        setSavedCount(cachedHits)
                    }
                } catch (gameError) {
                    if (controller.signal.aborted) throw gameError
                    skippedGames++
                    skippedList.push({
                        url: game.url,
                        opponent: game.white.username.toLowerCase() === player.toLowerCase() ? game.black.username : game.white.username,
                        reason: gameError instanceof Error ? gameError.message : "The game could not be read.",
                    })
                }
            }

            setSkipped(skippedGames)
            setSkippedDetails(skippedList)

            if (!analyzed.length) {
                if (skippedList.length > 0) {
                    throw new ReportError(`None of the games in this range could be analyzed. First skipped game: ${skippedList[0].reason}`)
                }
                throw new ReportError(slice
                    ? `None of the games in ${slice.label} could be analyzed. Try another day or week.`
                    : "None of the games in this range could be analyzed. Try a different range or player.")
            }

            if (!slice) {
                rangeScanRef.current = { games: analyzed, skipped: skippedGames }
            }

            localStorage.removeItem(LAST_SCAN_KEY)
            setLastScan(null)
            setProgress(100)
            setMessage("")
            setGames(analyzed)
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
            setCurrentGame(null)
            abortRef.current = null
            workerRef.current = null

            const activePool = pool as ReviewWorkerPool | null
            if (activePool) {
                try {
                    activePool.close()
                } catch {
                    // The pool may already be gone.
                }
            }

            const activeWorker = worker as Worker | null
            if (activeWorker) {
                try {
                    activeWorker.postMessage("quit")
                } catch { }

                activeWorker.terminate()
            }
        }
    }

    function runReport(e: FormEvent<HTMLFormElement>) {
        e.preventDefault()
        void startReport(username.trim(), range, null)
    }

    function analyzeDay(key: string) {
        if (running || !resultUsername) return

        const day = reportDayFromKey(key)

        void startReport(resultUsername, resultRange, {
            start: day.start,
            end: day.end,
            label: formatReportDayKey(key),
            dayKey: key,
            weekStart: null,
        })
    }

    function analyzeWeek(weekStart: string) {
        if (running || !resultUsername) return

        const start = reportDayFromKey(weekStart).start
        const endDate = new Date(start)
        endDate.setDate(endDate.getDate() + 7)
        const end = endDate.getTime()

        void startReport(resultUsername, resultRange, {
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
            void startReport(resultUsername, resultRange, null, resultDepth)
            return
        }

        setActiveSlice(null)
        setGames(cached.games)
        setSkipped(cached.skipped)
        setProgress(100)
        setError(null)
        setStatus("done")
    }

    function resumeLastScan() {
        if (running || !lastScan) return

        setUsername(lastScan.username)
        setRange(lastScan.range)
        setDepth(lastScan.depth)
        void startReport(lastScan.username, lastScan.range, null, lastScan.depth)
    }

    function retrySkipped() {
        if (running || !resultUsername) return
        void startReport(resultUsername, resultRange, activeSlice, resultDepth)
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
                    <button
                        type="submit"
                        disabled={running}
                        className="h-14 px-6 rounded-borderRoundness text-lg font-extrabold bg-backgroundBoxBoxHighlighted hover:bg-backgroundBoxBoxHighlightedHover transition-colors disabled:opacity-60 disabled:cursor-not-allowed whitespace-nowrap"
                    >
                        {running ? "Scanning…" : "Build report"}
                    </button>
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

                <div className="flex flex-col vertical:flex-row vertical:items-center vertical:justify-between gap-2">
                    <DepthPicker value={depth} onChange={changeDepth} disabled={running} label="Scan depth" />
                    <span className="text-xs text-foregroundGrey">Quick is fastest. Deep is slowest but sees more tactics.</span>
                </div>

                <p className="text-xs text-foregroundGrey">
                    Every standard game in the selected range is scanned at depth {depth} and saved in this browser.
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
                        {currentGame ? <span className="whitespace-nowrap">Game {currentGame.index} of {currentGame.total}</span> : ""}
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
            ) : ""}

            {status === "done" ? (
                <ReportResults
                    summary={summary}
                    username={resultUsername}
                    rangeLabel={rangeLabel}
                    sliceLabel={activeSlice?.label ?? null}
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
