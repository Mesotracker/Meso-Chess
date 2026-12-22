"use client"

import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react"
import DepthPicker from "@/components/depth/depthPicker"
import { capitalize, formatReportDate, formatReportWindow } from "@/components/report/format"
import RatingSVG from "@/components/svg/rating"
import { DEFAULT_DEPTH, DEPTH_LEVELS } from "@/engine/depth"
import {
    createReportEngine,
    fetchRecentReportGames,
    fetchReportGames,
    fetchReportOpenings,
    ReportError,
    toReportGamePreview,
} from "@/engine/playerReport"
import type { ReportGamePreview } from "@/engine/playerReport"
import { analyzeGamePuzzles, getCachedPuzzles, getPuzzleLabel, isCheckmatePuzzle, isMissedPuzzle, saveCachedPuzzles } from "@/engine/puzzleSet"
import type { Puzzle } from "@/engine/puzzleSet"
import { createReviewPool, getEngineSettings, prepareStockfish } from "@/engine/stockfish"
import type { ReviewWorkerPool } from "@/engine/stockfish"
import PuzzleBoard from "./puzzleBoard"

const PUZZLE_GAME_LIMIT = 10
const MAX_PUZZLES = 36
const MAX_PUZZLES_PER_GAME = 6
const ENGINE_TIMEOUT = 30000

type BuildStatus = "idle" | "fetching" | "starting" | "scanning" | "done" | "empty"
type PuzzleFilter = "all" | "found" | "missed" | "great" | "brilliant" | "checkmate" | "unsolved"

const FILTERS: { id: PuzzleFilter, label: string }[] = [
    { id: "all", label: "All" },
    { id: "found", label: "Found" },
    { id: "missed", label: "Missed" },
    { id: "great", label: "Great" },
    { id: "brilliant", label: "Brilliant" },
    { id: "checkmate", label: "Checkmates" },
    { id: "unsolved", label: "Unsolved" },
]

const SOLVED_KEY = "puzzleSolvedIds"

function loadSolved(): Record<string, boolean> {
    try {
        const raw = localStorage.getItem(SOLVED_KEY)
        if (!raw) return {}
        const value = JSON.parse(raw) as Record<string, unknown>
        const result: Record<string, boolean> = {}
        for (const [id, solved] of Object.entries(value)) {
            if (solved) result[id] = true
        }
        return result
    } catch {
        return {}
    }
}

function saveSolved(solved: Record<string, boolean>) {
    try {
        localStorage.setItem(SOLVED_KEY, JSON.stringify(solved))
    } catch {
        // Progress still lives in memory if storage is full.
    }
}

interface CurrentGame {
    index: number,
    total: number,
    label: string,
    endTime: number,
}

// A date window sent from a report. The set samples games from this window
// instead of the newest games on the account.
interface PuzzleWindow {
    start: number,
    end: number,
    label: string,
}

function parseWindowFromUrl(): { player: string, window: PuzzleWindow, depth: number | null } | null {
    if (typeof window === "undefined") return null

    const params = new URLSearchParams(window.location.search)
    const player = params.get("username")?.trim() ?? ""
    const start = Number(params.get("start"))
    const end = Number(params.get("end"))

    if (!player || !Number.isFinite(start) || !Number.isFinite(end) || end <= start) return null

    const requestedDepth = Number(params.get("depth"))
    const label = params.get("label")?.trim() || formatReportWindow(start, end)

    return {
        player,
        window: { start, end, label },
        depth: DEPTH_LEVELS.some(level => level.depth === requestedDepth) ? requestedDepth : null,
    }
}

// Evenly spread the picks over the window, so the sample covers its whole
// span and not only its newest games.
function sampleWindowGames(games: ReportGamePreview[], limit: number): ReportGamePreview[] {
    if (games.length <= limit) return games

    const step = (games.length - 1) / (limit - 1)
    const sampled: ReportGamePreview[] = []

    for (let index = 0; index < limit; index++) {
        sampled.push(games[Math.round(index * step)])
    }

    return sampled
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

function matchesFilter(puzzle: Puzzle, filter: PuzzleFilter, solved: Record<string, boolean>) {
    switch (filter) {
        case "found": return !isMissedPuzzle(puzzle.kind)
        case "missed": return isMissedPuzzle(puzzle.kind)
        case "great": return puzzle.kind === "great" || puzzle.kind === "missedGreat"
        case "brilliant": return puzzle.kind === "brilliant" || puzzle.kind === "missedBrilliant"
        case "checkmate": return isCheckmatePuzzle(puzzle.kind)
        case "unsolved": return !solved[puzzle.id]
        default: return true
    }
}

function Counter(props: { label: string, value: number, className: string }) {
    return (
        <div className="bg-backgroundBoxBox rounded-borderRoundness px-3 py-2 flex flex-col gap-0.5 min-w-0">
            <span className="text-[11px] uppercase tracking-wide font-bold text-foregroundGrey truncate">{props.label}</span>
            <span className={`text-2xl font-extrabold leading-none ${props.className}`}>{props.value}</span>
        </div>
    )
}

export default function PuzzleBuilder() {
    const [username, setUsername] = useState("")
    const [depth, setDepth] = useState(DEFAULT_DEPTH)
    const [resultUsername, setResultUsername] = useState("")
    const [resultDepth, setResultDepth] = useState(DEFAULT_DEPTH)
    const [status, setStatus] = useState<BuildStatus>("idle")
    const [message, setMessage] = useState("")
    const [progress, setProgress] = useState(0)
    const [currentGame, setCurrentGame] = useState<CurrentGame | null>(null)
    const [puzzles, setPuzzles] = useState<Puzzle[]>([])
    const [scannedGames, setScannedGames] = useState(0)
    const [skippedGames, setSkippedGames] = useState(0)
    const [scanWindow, setScanWindow] = useState<PuzzleWindow | null>(null)
    const [windowTotal, setWindowTotal] = useState(0)
    const [resultWindow, setResultWindow] = useState<PuzzleWindow | null>(null)
    const [resultWindowTotal, setResultWindowTotal] = useState(0)
    const [error, setError] = useState<string | null>(null)
    const [filter, setFilter] = useState<PuzzleFilter>("all")
    const [sideFilter, setSideFilter] = useState<"all" | "w" | "b">("all")
    const [timeFilter, setTimeFilter] = useState("all")
    const [activeIndex, setActiveIndex] = useState(0)
    const [solved, setSolved] = useState<Record<string, boolean>>({})
    const [savedGames, setSavedGames] = useState(0)

    const abortRef = useRef<AbortController | null>(null)
    const workerRef = useRef<Worker | null>(null)
    const poolRef = useRef<ReviewWorkerPool | null>(null)

    const running = status === "fetching" || status === "starting" || status === "scanning"
    const timeClassOptions = useMemo(() => Array.from(new Set(puzzles.map(puzzle => puzzle.timeClass))).sort(), [puzzles])
    const filtered = useMemo(() => puzzles.filter(puzzle => {
        if (sideFilter !== "all" && puzzle.side !== sideFilter) return false
        if (timeFilter !== "all" && puzzle.timeClass !== timeFilter) return false
        return matchesFilter(puzzle, filter, solved)
    }), [puzzles, filter, sideFilter, timeFilter, solved])
    const safeIndex = filtered.length ? Math.min(activeIndex, filtered.length - 1) : 0
    const activePuzzle = filtered[safeIndex] ?? null
    const solvedCount = puzzles.filter(puzzle => solved[puzzle.id]).length

    const counts = useMemo(() => ({
        great: puzzles.filter(puzzle => puzzle.kind === "great" || puzzle.kind === "missedGreat").length,
        brilliant: puzzles.filter(puzzle => puzzle.kind === "brilliant" || puzzle.kind === "missedBrilliant").length,
        checkmate: puzzles.filter(puzzle => isCheckmatePuzzle(puzzle.kind)).length,
        missed: puzzles.filter(puzzle => isMissedPuzzle(puzzle.kind)).length,
    }), [puzzles])

    useEffect(() => {
        const savedUsername = localStorage.getItem("reportUsername")
        if (savedUsername) setUsername(savedUsername)

        const savedDepth = Number(localStorage.getItem("puzzleDepth"))
        if (DEPTH_LEVELS.some(level => level.depth === savedDepth)) setDepth(savedDepth)

        setSolved(loadSolved())
    }, [])

    useEffect(() => {
        return () => {
            abortRef.current?.abort()
            try {
                poolRef.current?.close()
            } catch {
                // The pool may already be gone.
            }
            workerRef.current?.terminate()
        }
    }, [])

    function changeDepth(nextDepth: number) {
        setDepth(nextDepth)
        localStorage.setItem("puzzleDepth", String(nextDepth))
    }

    function cancelBuild() {
        abortRef.current?.abort()

        const workers = poolRef.current?.workers ?? (workerRef.current ? [workerRef.current] : [])
        for (const worker of workers) {
            try {
                worker.postMessage("stop")
            } catch { }
        }
    }

    function changeFilter(nextFilter: PuzzleFilter) {
        setFilter(nextFilter)
        setActiveIndex(0)
    }

    function markSolved(id: string) {
        setSolved(previous => {
            if (previous[id]) return previous
            const next = { ...previous, [id]: true }
            saveSolved(next)
            return next
        })
    }

    function reviewMissedAgain() {
        setSolved(previous => {
            const next = { ...previous }
            for (const puzzle of puzzles) {
                if (isMissedPuzzle(puzzle.kind)) delete next[puzzle.id]
            }
            saveSolved(next)
            return next
        })
        setFilter("missed")
        setSideFilter("all")
        setTimeFilter("all")
        setActiveIndex(0)
    }

    function resetProgress() {
        setSolved({})
        try {
            localStorage.removeItem(SOLVED_KEY)
        } catch {
            // Nothing to clear if storage is unavailable.
        }
    }

    const buildSet = useCallback(async (player: string, scanDepth: number, reportWindow: PuzzleWindow | null) => {
        if (abortRef.current) return

        setError(null)
        setPuzzles([])
        setScannedGames(0)
        setSkippedGames(0)
        setProgress(0)
        setCurrentGame(null)
        setFilter("all")
        setSideFilter("all")
        setTimeFilter("all")
        setActiveIndex(0)
        setSavedGames(0)
        setResultUsername(player)
        setResultDepth(scanDepth)
        setResultWindow(reportWindow)
        setResultWindowTotal(0)
        setWindowTotal(0)
        setMessage(reportWindow ? "Finding games in the report window…" : "Finding recent games…")
        setStatus("fetching")

        const controller = new AbortController()
        abortRef.current = controller

        let worker: Worker | null = null
        let pool: ReviewWorkerPool | null = null
        let skipped = 0
        let scanned = 0
        let savedCount = 0

        try {
            let recent: ReportGamePreview[]

            if (reportWindow) {
                const fetched = await fetchReportGames(
                    player,
                    "all",
                    controller.signal,
                    progressMessage => setMessage(progressMessage),
                    { start: reportWindow.start, end: reportWindow.end }
                )

                setWindowTotal(fetched.games.length)
                setResultWindowTotal(fetched.games.length)
                recent = sampleWindowGames(fetched.games.map(toReportGamePreview), PUZZLE_GAME_LIMIT)
            } else {
                recent = await fetchRecentReportGames(player, PUZZLE_GAME_LIMIT, controller.signal)
            }

            if (!recent.length) {
                setStatus("empty")
                setMessage("")
                return
            }

            localStorage.setItem("reportUsername", player)

            let openings: Awaited<ReturnType<typeof fetchReportOpenings>> | null = null
            const collected: Puzzle[] = []
            const seen = new Set<string>()

            async function ensureEngine() {
                if (worker) return

                setStatus("starting")
                setMessage("Loading the analysis engine…")

                const created = createReportEngine()
                worker = created
                workerRef.current = created

                const settings = getEngineSettings()
                const cores = navigator.hardwareConcurrency ?? 1
                const threads = Math.max(1, Math.min(cores, settings.isMobile ? 2 : 3))
                await withTimeout(prepareStockfish(created, threads, settings.hash), ENGINE_TIMEOUT)

                if (controller.signal.aborted) throw new ReportError("Puzzle build cancelled.")

                // The pool runs many small searches at the same time on
                // single-threaded workers, so a game scans much faster.
                const createdPool = await withTimeout(
                    createReviewPool(created, settings, controller.signal, settings.isMobile ? 3 : 4, true),
                    ENGINE_TIMEOUT
                )
                pool = createdPool
                poolRef.current = createdPool

                if (controller.signal.aborted) throw new ReportError("Puzzle build cancelled.")

                openings = await fetchReportOpenings(controller.signal)
                setStatus("scanning")
                setMessage("Scanning games for puzzles…")
            }

            setStatus("scanning")
            setMessage("Scanning games for puzzles…")

            for (let index = 0; index < recent.length; index++) {
                if (controller.signal.aborted) throw new ReportError("Puzzle build cancelled.")
                if (collected.length >= MAX_PUZZLES) break

                const game = recent[index]

                setCurrentGame({
                    index: index + 1,
                    total: recent.length,
                    label: `${game.white.name} vs ${game.black.name}`,
                    endTime: game.endTime,
                })

                try {
                    const cached = await getCachedPuzzles(game.url, scanDepth)
                    if (controller.signal.aborted) throw new ReportError("Puzzle build cancelled.")

                    let found: Puzzle[]

                    if (cached) {
                        found = cached
                        savedCount++
                        setSavedGames(savedCount)
                        setProgress(Math.min(99, ((index + 1) / recent.length) * 100))
                    } else {
                        await ensureEngine()

                        const activePool = pool as ReviewWorkerPool | null
                        const book = openings as Awaited<ReturnType<typeof fetchReportOpenings>> | null
                        if (!activePool || !book) throw new ReportError("The analysis engine did not start. Reload the page and try again.")

                        found = await analyzeGamePuzzles(
                            activePool.workers,
                            game,
                            player,
                            scanDepth,
                            book,
                            controller.signal,
                            gameProgress => {
                                setProgress(Math.min(99, ((index + Math.min(gameProgress, 100) / 100) / recent.length) * 100))
                            }
                        )

                        void saveCachedPuzzles(game.url, scanDepth, found)
                    }

                    scanned++

                    for (const puzzle of found.slice(0, MAX_PUZZLES_PER_GAME)) {
                        if (seen.has(puzzle.fen)) continue

                        seen.add(puzzle.fen)
                        collected.push(puzzle)

                        if (collected.length >= MAX_PUZZLES) break
                    }

                    setPuzzles([...collected])
                    setScannedGames(scanned)
                } catch (gameError) {
                    if (controller.signal.aborted) throw gameError
                    skipped++
                    setSkippedGames(skipped)
                }
            }

            if (!scanned) {
                throw new ReportError(reportWindow
                    ? "None of the games in this window could be read. Try another player or another depth."
                    : "None of the recent games could be read. Try another player or another depth.")
            }

            if (!collected.length) {
                setStatus("empty")
                setMessage("")
                return
            }

            setProgress(100)
            setMessage("")
            setStatus("done")
        } catch (buildError) {
            if (controller.signal.aborted) {
                setStatus("idle")
                setMessage("")
                return
            }

            setError(buildError instanceof ReportError ? buildError.message : "The puzzle set could not be built. Try again in a moment.")
            setStatus("idle")
        } finally {
            setCurrentGame(null)
            abortRef.current = null
            poolRef.current = null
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
    }, [])

    function runBuild(e: FormEvent<HTMLFormElement>) {
        e.preventDefault()

        const player = username.trim()

        if (!player) {
            setError("Enter a Chess.com username.")
            return
        }

        void buildSet(player, depth, scanWindow)
    }

    function clearWindow() {
        if (running) return

        setScanWindow(null)
        setWindowTotal(0)

        const url = new URL(window.location.href)
        for (const key of ["username", "start", "end", "depth", "label"]) url.searchParams.delete(key)
        window.history.replaceState(null, "", url.toString())
    }

    // A report link carries its date window. Open the set with that window and
    // start the build once, so the button in the report is the only click.
    useEffect(() => {
        const parsed = parseWindowFromUrl()
        if (!parsed) return

        setUsername(parsed.player)
        setScanWindow(parsed.window)

        const savedDepth = Number(localStorage.getItem("puzzleDepth"))
        const autoDepth = parsed.depth
            ?? (DEPTH_LEVELS.some(level => level.depth === savedDepth) ? savedDepth : DEFAULT_DEPTH)

        setDepth(autoDepth)
        localStorage.setItem("puzzleDepth", String(autoDepth))

        const timer = setTimeout(() => {
            void buildSet(parsed.player, autoDepth, parsed.window)
        }, 0)

        return () => clearTimeout(timer)
    }, [buildSet])

    const barWidth = status === "scanning" ? `${Math.max(1, progress)}%` : status === "starting" ? "12%" : "8%"

    return (
        <div className="w-full max-w-[1050px] mx-auto flex flex-col gap-4 py-2">
            <div className="flex flex-col gap-1">
                <h1 className="text-3xl font-extrabold text-foreground">Puzzle set</h1>
                <p className="text-foregroundGrey">
                    Build a puzzle set from a Chess.com player&apos;s games. Every great move, brilliant and checkmate that
                    was found or missed becomes a puzzle to solve.
                </p>
            </div>

            <form onSubmit={runBuild} className="bg-backgroundBox rounded-borderRoundness p-4 flex flex-col gap-3">
                <div className="flex flex-col navTop:flex-row gap-2">
                    <div className="flex-1 min-w-0">
                        <label htmlFor="puzzle-username" className="sr-only">Chess.com username</label>
                        <input
                            id="puzzle-username"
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
                        {running ? "Building…" : "Build puzzle set"}
                    </button>
                </div>

                <div className="flex flex-col vertical:flex-row vertical:items-center vertical:justify-between gap-2">
                    <DepthPicker value={depth} onChange={changeDepth} disabled={running} label="Scan depth" />
                    <p className="text-xs text-foregroundGrey">
                        {scanWindow
                            ? `Samples up to ${PUZZLE_GAME_LIMIT} standard games from the report window and keeps up to ${MAX_PUZZLES} puzzles.`
                            : `Scans the ${PUZZLE_GAME_LIMIT} newest standard games and keeps up to ${MAX_PUZZLES} puzzles.`}{" "}
                        A higher depth is slower but finds more tactics.
                    </p>
                </div>
            </form>

            {scanWindow ? (
                <div className="bg-backgroundBoxBox rounded-borderRoundness p-3 flex flex-col navTop:flex-row navTop:items-center justify-between gap-2">
                    <div className="min-w-0">
                        <span className="text-[11px] uppercase tracking-wide font-bold text-foregroundGrey">Report window</span>
                        <p className="font-extrabold text-foreground">{scanWindow.label}</p>
                        <p className="text-xs text-foregroundGrey">
                            {windowTotal
                                ? `${windowTotal} standard ${windowTotal === 1 ? "game" : "games"} in this window. Up to ${PUZZLE_GAME_LIMIT} are sampled across it.`
                                : `Games are sampled from this window instead of the newest games.`}
                        </p>
                    </div>
                    <button
                        type="button"
                        onClick={clearWindow}
                        disabled={running}
                        className="px-3 py-1.5 rounded-borderRoundness bg-backgroundBox text-sm font-bold text-foregroundGrey hover:bg-backgroundBoxBoxHover hover:text-foregroundHighlighted transition-colors disabled:opacity-60 disabled:cursor-not-allowed whitespace-nowrap"
                    >
                        Use newest games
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
                            {status === "fetching" ? "Finding games" : status === "starting" ? "Starting engine" : "Scanning games"}
                        </span>
                        <span className="text-sm font-bold text-foregroundGrey">{status === "scanning" ? `${Math.floor(progress)}%` : ""}</span>
                    </div>

                    <div className="h-2 w-full rounded-full bg-backgroundBoxBox overflow-hidden">
                        <div
                            className={`h-full bg-backgroundBoxBoxHighlighted transition-[width] duration-150 ${status === "fetching" ? "animate-pulse" : ""}`}
                            style={{ width: barWidth }}
                        />
                    </div>

                    <div className="flex flex-row flex-wrap justify-between gap-2 text-sm text-foregroundGrey">
                        <span className="min-w-0 truncate">{message}</span>
                        {currentGame ? <span className="whitespace-nowrap">Game {currentGame.index} of {currentGame.total}</span> : ""}
                    </div>

                    <div className="flex flex-row flex-wrap justify-between items-center gap-2">
                        <span className="min-w-0 truncate text-xs text-foregroundGrey">
                            {currentGame ? `${currentGame.label} · ${formatReportDate(currentGame.endTime)} · ${puzzles.length} puzzles so far${savedGames ? ` · ${savedGames} ${savedGames === 1 ? "game" : "games"} from saved analysis` : ""}` : "This can take a few minutes."}
                        </span>
                        <button type="button" onClick={cancelBuild} className="px-3 py-1.5 rounded-borderRoundness bg-backgroundBoxBox text-sm font-bold text-foregroundGrey hover:bg-backgroundBoxBoxHover hover:text-foregroundHighlighted transition-colors">
                            Cancel
                        </button>
                    </div>
                </div>
            ) : ""}

            {status === "empty" ? (
                <div className="bg-backgroundBox rounded-borderRoundness p-6 flex flex-col gap-2 items-center text-center">
                    <span className="font-extrabold text-xl">No puzzles found</span>
                    <span className="text-sm text-foregroundGrey">
                        {resultWindow
                            ? `The games in ${resultWindow.label} had no great moves, brilliants or checkmates to turn into puzzles. Try another player, a higher depth, or another report window.`
                            : "The newest games had no great moves, brilliants or checkmates to turn into puzzles. Try another player, a higher depth, or a player with more recent games."}
                    </span>
                </div>
            ) : ""}

            {status === "done" && puzzles.length ? (
                <>
                    <div className="bg-backgroundBox rounded-borderRoundness p-4 flex flex-col gap-3">
                        <div className="flex flex-row flex-wrap justify-between items-end gap-2">
                            <div className="min-w-0">
                                <h2 className="text-2xl font-extrabold text-foreground break-words">Puzzle set for {resultUsername}</h2>
                                <p className="text-sm text-foregroundGrey">
                                    {puzzles.length} {puzzles.length === 1 ? "puzzle" : "puzzles"} · depth {resultDepth} · {solvedCount} solved
                                    {resultWindow
                                        ? ` · ${scannedGames} ${scannedGames === 1 ? "game" : "games"} scanned · window ${resultWindow.label} (${resultWindowTotal} ${resultWindowTotal === 1 ? "game" : "games"})`
                                        : ` · ${scannedGames} ${scannedGames === 1 ? "game" : "games"} scanned`}
                                    {skippedGames ? ` · ${skippedGames} skipped` : ""}
                                </p>
                            </div>
                            <a className="text-sm font-bold text-backgroundBoxBoxHighlightedHover hover:underline" target="_blank" rel="noreferrer" href={`https://www.chess.com/member/${encodeURIComponent(resultUsername)}`}>Chess.com profile ↗</a>
                        </div>

                        <div className="grid grid-cols-2 vertical:grid-cols-4 gap-2">
                            <Counter label="Great" value={counts.great} className="text-highlightGreat" />
                            <Counter label="Brilliant" value={counts.brilliant} className="text-highlightGenius" />
                            <Counter label="Checkmates" value={counts.checkmate} className="text-highlightTerminalBrilliant" />
                            <Counter label="Missed" value={counts.missed} className="text-foreground" />
                        </div>
                    </div>

                    <div className="bg-backgroundBox rounded-borderRoundness p-4 flex flex-col gap-3">
                        <div className="flex flex-row flex-wrap items-center gap-2">
                            <span className="text-xs uppercase tracking-wide font-bold text-foregroundGrey">Show</span>
                            {FILTERS.map(option => {
                                const selected = filter === option.id

                                return (
                                    <button
                                        key={option.id}
                                        type="button"
                                        aria-pressed={selected}
                                        onClick={() => changeFilter(option.id)}
                                        className={`px-3 py-1.5 rounded-borderRoundness text-sm font-bold transition-colors ${selected ? "bg-backgroundBoxBoxHighlighted text-black" : "bg-backgroundBoxBox text-foregroundGrey hover:bg-backgroundBoxBoxHover hover:text-foregroundHighlighted"}`}
                                    >
                                        {option.label}
                                    </button>
                                )
                            })}
                        </div>

                        <div className="flex flex-row flex-wrap items-center gap-2 text-xs">
                            <label className="flex flex-row items-center gap-1.5 text-foregroundGrey">
                                Color
                                <select
                                    aria-label="Filter puzzles by color"
                                    value={sideFilter}
                                    onChange={event => { setSideFilter(event.currentTarget.value as "all" | "w" | "b"); setActiveIndex(0) }}
                                    className="h-8 rounded-borderRoundness bg-backgroundBoxBox px-2 font-bold text-foreground outline-none"
                                >
                                    <option value="all">All</option>
                                    <option value="w">White</option>
                                    <option value="b">Black</option>
                                </select>
                            </label>
                            <label className="flex flex-row items-center gap-1.5 text-foregroundGrey">
                                Time
                                <select
                                    aria-label="Filter puzzles by time class"
                                    value={timeFilter}
                                    onChange={event => { setTimeFilter(event.currentTarget.value); setActiveIndex(0) }}
                                    className="h-8 rounded-borderRoundness bg-backgroundBoxBox px-2 font-bold text-foreground outline-none"
                                >
                                    <option value="all">All</option>
                                    {timeClassOptions.map(option => <option key={option} value={option}>{capitalize(option)}</option>)}
                                </select>
                            </label>
                            <button
                                type="button"
                                onClick={reviewMissedAgain}
                                disabled={!counts.missed}
                                className="px-3 py-1.5 rounded-borderRoundness bg-backgroundBoxBox text-xs font-bold text-highlightTerminalBrilliant hover:bg-backgroundBoxBoxHover transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                            >
                                Review missed again
                            </button>
                            <button
                                type="button"
                                onClick={resetProgress}
                                disabled={!solvedCount}
                                className="px-3 py-1.5 rounded-borderRoundness bg-backgroundBoxBox text-xs font-bold text-foregroundGrey hover:bg-backgroundBoxBoxHover hover:text-foregroundHighlighted transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                            >
                                Reset progress
                            </button>
                            <span className="text-foregroundGrey">{solvedCount} of {puzzles.length} solved</span>
                        </div>

                        {activePuzzle ? (
                            <div className="grid grid-cols-1 vertical:grid-cols-2 gap-4">
                                <div className="bg-backgroundBoxBox rounded-borderRoundness p-3 flex justify-center">
                                    <PuzzleBoard
                                        key={activePuzzle.id}
                                        fen={activePuzzle.fen}
                                        side={activePuzzle.side}
                                        solutionSan={activePuzzle.solutionSan}
                                        note={activePuzzle.comment}
                                        onSolved={() => markSolved(activePuzzle.id)}
                                    />
                                </div>

                                <div className="flex flex-col gap-3 min-w-0">
                                    <div className="flex flex-row flex-wrap justify-between items-start gap-2">
                                        <div className="min-w-0">
                                            <span className={`text-[11px] uppercase tracking-wide font-extrabold ${isMissedPuzzle(activePuzzle.kind) ? "text-highlightTerminalBrilliant" : activePuzzle.kind === "great" ? "text-highlightGreat" : "text-highlightGenius"}`}>
                                                {getPuzzleLabel(activePuzzle.kind)}
                                            </span>
                                            <h3 className="text-xl font-extrabold text-foreground">
                                                Puzzle {safeIndex + 1} of {filtered.length}
                                            </h3>
                                            <p className="text-sm text-foregroundGrey">
                                                {activePuzzle.side === "w" ? "White" : "Black"} to move · Move {activePuzzle.moveNumber} ·{" "}
                                                <span title="Estimated from the puzzle only, not from player ratings or the game rating.">Puzzle Elo ~{activePuzzle.elo}</span> · {capitalize(activePuzzle.timeClass)} · from a {activePuzzle.gameResult}
                                                {solved[activePuzzle.id] ? <span className="font-bold text-winGreen"> · solved</span> : ""}
                                            </p>
                                        </div>
                                        <RatingSVG rating={activePuzzle.rating} size={36} />
                                    </div>

                                    <div className="bg-backgroundBoxBox rounded-borderRoundness p-3 flex flex-col gap-1 text-sm text-foregroundGrey">
                                        <span className="font-bold text-foreground">vs {activePuzzle.opponent}</span>
                                        <span>{formatReportDate(activePuzzle.gameDate)}</span>
                                        <a className="font-bold text-backgroundBoxBoxHighlightedHover hover:underline" href={activePuzzle.gameUrl} target="_blank" rel="noreferrer">Open the game on Chess.com ↗</a>
                                    </div>

                                    <div className="flex flex-row flex-wrap gap-2">
                                        <button
                                            type="button"
                                            onClick={() => setActiveIndex(Math.max(0, safeIndex - 1))}
                                            disabled={safeIndex === 0}
                                            className="px-3 py-1.5 rounded-borderRoundness bg-backgroundBoxBox text-sm font-bold text-foregroundGrey hover:bg-backgroundBoxBoxHover hover:text-foregroundHighlighted transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                                        >
                                            ← Previous
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => setActiveIndex(Math.min(filtered.length - 1, safeIndex + 1))}
                                            disabled={safeIndex >= filtered.length - 1}
                                            className="px-3 py-1.5 rounded-borderRoundness bg-backgroundBoxBox text-sm font-bold text-foregroundGrey hover:bg-backgroundBoxBoxHover hover:text-foregroundHighlighted transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                                        >
                                            Next →
                                        </button>
                                    </div>
                                </div>
                            </div>
                        ) : (
                            <p className="text-sm text-foregroundGrey">No puzzles match this filter. Pick another filter to continue.</p>
                        )}
                    </div>

                    <div className="bg-backgroundBox rounded-borderRoundness p-4 flex flex-col gap-2">
                        <div className="flex flex-row flex-wrap justify-between items-baseline gap-1">
                            <h2 className="font-extrabold text-lg text-foreground">The set</h2>
                            <span className="text-xs text-foregroundGrey">Click a puzzle to jump to it</span>
                        </div>
                        <div className="grid grid-cols-2 vertical:grid-cols-3 gap-1.5 max-h-[300px] overflow-auto pr-1">
                            {filtered.map((puzzle, index) => (
                                <button
                                    key={puzzle.id}
                                    type="button"
                                    onClick={() => setActiveIndex(index)}
                                    aria-pressed={index === safeIndex}
                                    className={`text-left rounded-borderRoundness px-2.5 py-2 text-xs font-bold transition-colors ${index === safeIndex ? "bg-backgroundBoxBoxHover ring-1 ring-backgroundBoxBoxHighlighted" : "bg-backgroundBoxBox hover:bg-backgroundBoxBoxHover"}`}
                                >
                                    <span className="text-foregroundGrey">{index + 1}.</span>{" "}
                                    <span className={isMissedPuzzle(puzzle.kind) ? "text-highlightTerminalBrilliant" : puzzle.kind === "great" ? "text-highlightGreat" : "text-highlightGenius"}>
                                        {getPuzzleLabel(puzzle.kind)}
                                    </span>{" "}
                                    <span className="text-foregroundGrey">· move {puzzle.moveNumber} · ~{puzzle.elo}{solved[puzzle.id] ? " · solved" : ""}</span>
                                </button>
                            ))}
                        </div>
                    </div>

                    <div className="bg-backgroundBox rounded-borderRoundness p-4 flex flex-col gap-1">
                        <h2 className="font-extrabold text-foreground">How the puzzles are made</h2>
                        <p className="text-xs text-foregroundGrey leading-relaxed">
                            Each puzzle starts at the position before the move. A found puzzle asks for the great move, brilliant or
                            checkmate that was played. A missed puzzle asks for the engine&apos;s best move instead. Checkmate puzzles
                            are immediate mates; missed checkmates are mate-in-one chances that the player did not play. The engine
                            scans at depth {resultDepth}, so a low depth can miss or mislabel a tactic. Treat the set as training, not
                            as a full review.
                        </p>
                        <p className="text-xs text-foregroundGrey leading-relaxed">
                            Each puzzle also has a puzzle Elo. It is an estimate from the puzzle itself: the move type, the engine
                            score, the number of legal moves and the position. It does not use the players&apos; ratings or the game
                            rating.
                        </p>
                    </div>
                </>
            ) : ""}
        </div>
    )
}
