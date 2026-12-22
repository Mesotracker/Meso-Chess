"use client"

import { FormEvent, useEffect, useRef, useState } from "react"
import { REPORT_RANGES, ReportError } from "@/engine/playerReport"
import type { ReportGame, ReportRange } from "@/engine/playerReport"
import { DEFAULT_DEPTH, DEPTH_LEVELS } from "@/engine/depth"
import DepthPicker from "@/components/depth/depthPicker"
import { scanReportGames } from "@/components/report/reportScan"
import type { ScanCurrentGame } from "@/components/report/reportScan"
import { formatReportDate, formatTimeRemaining } from "@/components/report/format"
import FairPlayIndicator from "./fairPlayIndicator"

type CheckStatus = "idle" | "fetching" | "starting" | "analyzing" | "done" | "empty"

const DEFAULT_RANGE: ReportRange = "week"

export default function FairPlayCheck() {
    const [username, setUsername] = useState("")
    const [range, setRange] = useState<ReportRange>(DEFAULT_RANGE)
    const [depth, setDepth] = useState(DEFAULT_DEPTH)
    const [resultUsername, setResultUsername] = useState("")
    const [resultRange, setResultRange] = useState<ReportRange>(DEFAULT_RANGE)
    const [resultDepth, setResultDepth] = useState(DEFAULT_DEPTH)
    const [status, setStatus] = useState<CheckStatus>("idle")
    const [message, setMessage] = useState("")
    const [progress, setProgress] = useState(0)
    const [timeRemaining, setTimeRemaining] = useState<number | null>(null)
    const [currentGame, setCurrentGame] = useState<ScanCurrentGame | null>(null)
    const [games, setGames] = useState<ReportGame[]>([])
    const [skipped, setSkipped] = useState(0)
    const [error, setError] = useState<string | null>(null)
    const [savedCount, setSavedCount] = useState(0)

    const abortRef = useRef<AbortController | null>(null)
    const workerRef = useRef<Worker | null>(null)

    const running = status === "fetching" || status === "starting" || status === "analyzing"

    useEffect(() => {
        const savedUsername = localStorage.getItem("fairPlayUsername")
        if (savedUsername) setUsername(savedUsername)

        const savedRange = localStorage.getItem("fairPlayRange")
        if (REPORT_RANGES.some(option => option.id === savedRange)) setRange(savedRange as ReportRange)

        const savedDepth = Number(localStorage.getItem("fairPlayDepth"))
        if (DEPTH_LEVELS.some(level => level.depth === savedDepth)) setDepth(savedDepth)
    }, [])

    useEffect(() => {
        return () => {
            abortRef.current?.abort()
            workerRef.current?.terminate()
        }
    }, [])

    function changeRange(nextRange: ReportRange) {
        setRange(nextRange)
        localStorage.setItem("fairPlayRange", nextRange)
    }

    function changeDepth(nextDepth: number) {
        setDepth(nextDepth)
        localStorage.setItem("fairPlayDepth", String(nextDepth))
    }

    function cancelCheck() {
        abortRef.current?.abort()

        const worker = workerRef.current
        if (!worker) return

        try {
            worker.postMessage("stop")
        } catch { }
    }

    async function startCheck(player: string, checkRange: ReportRange, checkDepth: number) {
        if (running || abortRef.current) return

        if (!player) {
            setError("Enter a Chess.com username.")
            return
        }

        localStorage.setItem("fairPlayUsername", player)
        setResultUsername(player)
        setResultRange(checkRange)
        setResultDepth(checkDepth)
        setError(null)
        setGames([])
        setSkipped(0)
        setProgress(0)
        setTimeRemaining(null)
        setSavedCount(0)
        setCurrentGame(null)
        setMessage("Fetching game archives…")
        setStatus("fetching")

        const controller = new AbortController()
        abortRef.current = controller

        try {
            const result = await scanReportGames(
                player,
                checkRange,
                checkDepth,
                null,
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
                // Only the selected range is needed for the cheating check.
                { includeSkillWindow: false }
            )

            if (!result.games.length) {
                setStatus("empty")
                setMessage("")
                return
            }

            setSkipped(result.skipped)
            setGames(result.games)
            setProgress(100)
            setMessage("")
            setStatus("done")
        } catch (checkError) {
            if (controller.signal.aborted) {
                setStatus("idle")
                setMessage("")
                return
            }

            setError(checkError instanceof ReportError ? checkError.message : "The check could not be finished. Try again in a moment.")
            setStatus("idle")
        } finally {
            setTimeRemaining(null)
            setCurrentGame(null)
            abortRef.current = null
            workerRef.current = null
        }
    }

    function runCheck(e: FormEvent<HTMLFormElement>) {
        e.preventDefault()
        void startCheck(username.trim(), range, depth)
    }

    const rangeLabel = REPORT_RANGES.find(option => option.id === resultRange)?.label ?? "Selected range"
    const barWidth = status === "analyzing" ? `${Math.max(1, progress)}%` : status === "starting" ? "12%" : "8%"

    return (
        <div className="w-full max-w-[1050px] mx-auto flex flex-col gap-4 py-2">
            <div className="flex flex-col gap-1">
                <h1 className="text-3xl font-extrabold text-foreground">Cheating indicator</h1>
                <p className="text-foregroundGrey">Scan a Chess.com player&apos;s games for signs of engine use. It uses the same fast analysis and saved games as the player report.</p>
            </div>

            <form onSubmit={runCheck} className="bg-backgroundBox rounded-borderRoundness p-4 flex flex-col gap-3">
                <div className="flex flex-col navTop:flex-row gap-2">
                    <div className="flex-1 min-w-0">
                        <label htmlFor="fair-play-username" className="sr-only">Chess.com username</label>
                        <input
                            id="fair-play-username"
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
                        {running ? "Scanning…" : "Check player"}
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
                    A repeat scan is not searched again. Scan a wider range, such as All time, to check more games.
                </p>
            </form>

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
                            {currentGame ? <span className="whitespace-nowrap">Game {currentGame.index} of {currentGame.total}</span> : ""}
                        </span>
                    </div>

                    <div className="flex flex-row flex-wrap justify-between items-center gap-2">
                        <span className="min-w-0 truncate text-xs text-foregroundGrey">
                            {currentGame ? `vs ${currentGame.opponent} · ${formatReportDate(currentGame.endTime)}` : "This can take a few minutes for a large batch."}
                        </span>
                        <button type="button" onClick={cancelCheck} className="px-3 py-1.5 rounded-borderRoundness bg-backgroundBoxBox text-sm font-bold text-foregroundGrey hover:bg-backgroundBoxBoxHover hover:text-foregroundHighlighted transition-colors">
                            Cancel
                        </button>
                    </div>
                </div>
            ) : ""}

            {status === "empty" ? (
                <div className="bg-backgroundBox rounded-borderRoundness p-6 flex flex-col gap-2 items-center text-center">
                    <span className="font-extrabold text-xl">No standard games found</span>
                    <span className="text-sm text-foregroundGrey">Try a longer time range or check that the username is spelled correctly.</span>
                </div>
            ) : ""}

            {status === "done" ? (
                <div className="flex flex-col gap-3">
                    <div className="flex flex-row flex-wrap justify-between items-end gap-2">
                        <div className="min-w-0">
                            <h2 className="text-2xl font-extrabold text-foreground break-words">{resultUsername}</h2>
                            <p className="text-sm text-foregroundGrey">
                                {rangeLabel} · {games.length} standard {games.length === 1 ? "game" : "games"} scanned · depth {resultDepth}
                                {skipped ? ` · ${skipped} skipped` : ""}
                            </p>
                        </div>
                        <a className="text-sm font-bold text-backgroundBoxBoxHighlightedHover hover:underline" target="_blank" rel="noreferrer" href={`https://www.chess.com/member/${encodeURIComponent(resultUsername)}`}>Chess.com profile ↗</a>
                    </div>
                    <FairPlayIndicator games={games} rangeLabel={rangeLabel} />
                </div>
            ) : ""}
        </div>
    )
}
