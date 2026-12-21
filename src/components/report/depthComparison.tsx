"use client"

import { FormEvent, useEffect, useRef, useState } from "react"
import { DEPTH_LEVELS, getDepthLabel } from "@/engine/depth"
import {
    analyzeReportGame,
    createReportEngine,
    fetchRecentFullReportGames,
    fetchReportOpenings,
    ReportError,
    summarizeReport,
} from "@/engine/playerReport"
import type { ReportGame } from "@/engine/playerReport"
import { prepareStockfish } from "@/engine/stockfish"
import { getAproxMemory } from "@/engine/wasmChecks"
import { formatReportDate } from "./format"

const ENGINE_TIMEOUT = 120000
const STORAGE_KEY = "depthComparison"
const GAME_COUNTS = [1, 2, 3]
const GAME_COLORS = [
    "var(--highlightGreat)",
    "var(--highlightBest)",
    "var(--highlightGenius)",
    "var(--highlightTerminalBrilliant)",
    "var(--highlightTacticalBrilliant)",
]

const CHART_WIDTH = 340
const CHART_HEIGHT = 170
const CHART_PADDING = { left: 44, right: 12, top: 12, bottom: 32 }

type ComparisonStatus = "idle" | "running" | "done"

interface DepthGameSample {
    url: string,
    opponent: string,
    endTime: number,
    accuracy: number | null,
    ratedMoves: number,
    elo: number | null,
}

interface DepthResult {
    depth: number,
    accuracy: number | null,
    ratedMoves: number,
    elo: number | null,
    brilliants: number,
    greats: number,
    mistakes: number,
    blunders: number,
    games: DepthGameSample[],
}

interface SavedComparison {
    version: 1,
    username: string,
    at: number,
    gameCount: number,
    results: DepthResult[],
}

function withTimeout<T>(promise: Promise<T>, milliseconds: number, signal: AbortSignal) {
    return new Promise<T>((resolve, reject) => {
        let settled = false

        function finish(action: () => void) {
            if (settled) return
            settled = true
            clearTimeout(timer)
            signal.removeEventListener("abort", handleAbort)
            action()
        }

        function handleAbort() {
            finish(() => reject(new ReportError("Comparison cancelled.")))
        }

        const timer = setTimeout(() => finish(() => reject(
            new ReportError("The analysis engine took too long to start. Check your connection and try again.")
        )), milliseconds)

        if (signal.aborted) {
            handleAbort()
            return
        }

        signal.addEventListener("abort", handleAbort)

        promise.then(value => finish(() => resolve(value)), error => finish(() => reject(error)))
    })
}

function loadSavedComparison(): SavedComparison | null {
    try {
        const raw = localStorage.getItem(STORAGE_KEY)
        if (!raw) return null

        const value = JSON.parse(raw) as Partial<SavedComparison>
        if (value.version !== 1 || typeof value.username !== "string" || typeof value.at !== "number" || typeof value.gameCount !== "number") return null
        if (!Array.isArray(value.results) || value.results.length !== DEPTH_LEVELS.length) return null

        return value as SavedComparison
    } catch {
        return null
    }
}

function saveComparison(comparison: SavedComparison) {
    try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(comparison))
    } catch {
        // A full storage quota should not hide a finished comparison.
    }
}

function toDepthResult(depth: number, games: ReportGame[]): DepthResult {
    const summary = summarizeReport(games)

    return {
        depth,
        accuracy: summary.averageAccuracy,
        ratedMoves: summary.totalRatedMoves,
        elo: summary.estimatedElo,
        brilliants: summary.totalBrilliants,
        greats: games.reduce((total, game) => total + (game.moveCounts.great ?? 0), 0),
        mistakes: games.reduce((total, game) => total + game.mistakes, 0),
        blunders: games.reduce((total, game) => total + game.blunders, 0),
        games: games.map(game => ({
            url: game.url,
            opponent: game.opponent,
            endTime: game.endTime,
            accuracy: game.accuracy,
            ratedMoves: game.ratedMoves,
            elo: game.elo,
        })),
    }
}

function signed(value: number, digits = 0) {
    const rounded = Number(value.toFixed(digits))
    return `${rounded >= 0 ? "+" : ""}${rounded}`
}

function accuracyText(value: number | null) {
    return value === null ? "—" : `${value.toFixed(1)}%`
}

function eloText(value: number | null) {
    return value === null ? "—" : `${value}`
}

function countText(count: number, singular: string) {
    return `${count} ${singular}${count === 1 ? "" : "s"}`
}

interface ChartProps {
    title: string,
    caption: string,
    results: DepthResult[],
    average: (result: DepthResult) => number | null,
    gameValue: (game: DepthGameSample) => number | null,
    format: (value: number) => string,
    minSpan: number,
    floor?: number,
    ceiling?: number,
}

function DepthChart(props: ChartProps) {
    const { title, caption, results, average, gameValue, format, minSpan, floor, ceiling } = props

    const allValues: number[] = []
    for (const result of results) {
        const averageValue = average(result)
        if (averageValue !== null) allValues.push(averageValue)
        for (const game of result.games) {
            const value = gameValue(game)
            if (value !== null) allValues.push(value)
        }
    }

    let low = allValues.length ? Math.min(...allValues) : 0
    let high = allValues.length ? Math.max(...allValues) : 0

    if (high - low < minSpan) {
        const middle = (high + low) / 2
        low = middle - minSpan / 2
        high = middle + minSpan / 2
    }

    const extra = Math.max((high - low) * 0.12, minSpan * 0.08)
    low -= extra
    high += extra

    if (floor !== undefined && low < floor) {
        high += floor - low
        low = floor
    }

    if (ceiling !== undefined && high > ceiling) {
        low -= high - ceiling
        high = ceiling
    }

    if (high <= low) high = low + 1

    const innerWidth = CHART_WIDTH - CHART_PADDING.left - CHART_PADDING.right
    const innerHeight = CHART_HEIGHT - CHART_PADDING.top - CHART_PADDING.bottom
    const x = (index: number) => CHART_PADDING.left + (results.length <= 1 ? innerWidth / 2 : (index / (results.length - 1)) * innerWidth)
    const y = (value: number) => CHART_PADDING.top + (1 - (value - low) / (high - low)) * innerHeight
    const ticks = [low, (low + high) / 2, high]
    const gameNames = results[0]?.games ?? []
    const averagePoints = results
        .map((result, index) => {
            const value = average(result)
            return value === null ? null : `${x(index)},${y(value)}`
        })
        .filter((point): point is string => point !== null)

    return (
        <div className="bg-backgroundBoxBox rounded-borderRoundness p-3 flex flex-col gap-1 min-w-0">
            <h4 className="font-extrabold text-sm text-foreground">{title}</h4>
            <p className="text-[11px] text-foregroundGrey leading-snug">{caption}</p>
            {allValues.length ? (
                <svg viewBox={`0 0 ${CHART_WIDTH} ${CHART_HEIGHT}`} className="w-full h-auto" role="img" aria-label={title}>
                    {ticks.map((tick, index) => (
                        <g key={index}>
                            <line x1={CHART_PADDING.left} y1={y(tick)} x2={CHART_WIDTH - CHART_PADDING.right} y2={y(tick)} className="stroke-foregroundGrey opacity-20" strokeWidth={1} />
                            <text x={CHART_PADDING.left - 5} y={y(tick) + 3} textAnchor="end" fontSize={8} className="fill-foregroundGrey">{format(tick)}</text>
                        </g>
                    ))}
                    {results.map((result, index) => (
                        <g key={`label-${result.depth}`}>
                            <text x={x(index)} y={CHART_HEIGHT - 16} textAnchor="middle" fontSize={8} className="fill-foregroundGrey">{getDepthLabel(result.depth)}</text>
                            <text x={x(index)} y={CHART_HEIGHT - 6} textAnchor="middle" fontSize={8} className="fill-foregroundGrey">d{result.depth}</text>
                        </g>
                    ))}
                    {gameNames.map((game, gameIndex) => {
                        const points = results
                            .map((result, index) => {
                                const found = result.games.find(entry => entry.url === game.url)
                                const value = found ? gameValue(found) : null
                                return value === null ? null : `${x(index)},${y(value)}`
                            })
                            .filter((point): point is string => point !== null)

                        if (points.length < 2) return null

                        return (
                            <polyline
                                key={`line-${game.url}`}
                                points={points.join(" ")}
                                fill="none"
                                strokeWidth={1.4}
                                strokeLinejoin="round"
                                strokeLinecap="round"
                                style={{ stroke: GAME_COLORS[gameIndex % GAME_COLORS.length] }}
                                opacity={0.8}
                            >
                                <title>{`vs ${game.opponent}`}</title>
                            </polyline>
                        )
                    })}
                    {gameNames.map((game, gameIndex) => results.map((result, index) => {
                        const found = result.games.find(entry => entry.url === game.url)
                        const value = found ? gameValue(found) : null
                        if (value === null) return null

                        return (
                            <circle
                                key={`point-${game.url}-${result.depth}`}
                                cx={x(index)}
                                cy={y(value)}
                                r={2}
                                style={{ fill: GAME_COLORS[gameIndex % GAME_COLORS.length] }}
                                opacity={0.9}
                            >
                                <title>{`vs ${game.opponent} · ${getDepthLabel(result.depth)} d${result.depth}: ${format(value)}`}</title>
                            </circle>
                        )
                    }))}
                    {averagePoints.length >= 2 ? (
                        <polyline
                            points={averagePoints.join(" ")}
                            fill="none"
                            className="stroke-white"
                            strokeWidth={2.2}
                            strokeLinejoin="round"
                            strokeLinecap="round"
                        />
                    ) : ""}
                </svg>
            ) : (
                <div className="h-[120px] flex items-center justify-center text-xs text-foregroundGrey text-center px-2">No rated values at these depths.</div>
            )}
        </div>
    )
}

export default function DepthComparison(props: { username?: string }) {
    const { username } = props

    const [player, setPlayer] = useState(username ?? "")
    const [gameCount, setGameCount] = useState(3)
    const [status, setStatus] = useState<ComparisonStatus>("idle")
    const [message, setMessage] = useState("")
    const [progress, setProgress] = useState(0)
    const [error, setError] = useState<string | null>(null)
    const [comparison, setComparison] = useState<SavedComparison | null>(null)

    const abortRef = useRef<AbortController | null>(null)
    const workerRef = useRef<Worker | null>(null)

    const running = status === "running"

    useEffect(() => {
        if (username) {
            setPlayer(username)
        } else {
            const saved = localStorage.getItem("reportUsername")
            if (saved) setPlayer(saved)
        }

        setComparison(loadSavedComparison())
    }, [username])

    useEffect(() => {
        return () => {
            abortRef.current?.abort()
            workerRef.current?.terminate()
        }
    }, [])

    function changeGameCount(count: number) {
        if (running) return
        setGameCount(count)
    }

    function cancelComparison() {
        abortRef.current?.abort()

        const worker = workerRef.current
        if (!worker) return

        try {
            worker.postMessage("stop")
        } catch { }
    }

    async function runComparison(e: FormEvent<HTMLFormElement>) {
        e.preventDefault()
        if (running) return

        const target = player.trim()
        if (!target) {
            setError("Enter a Chess.com username.")
            return
        }

        localStorage.setItem("reportUsername", target)
        setError(null)
        setStatus("running")
        setMessage("Finding recent games…")
        setProgress(0)

        const controller = new AbortController()
        abortRef.current = controller

        let worker: Worker | null = null

        try {
            const games = await fetchRecentFullReportGames(target, gameCount, controller.signal)

            if (!games.length) throw new ReportError("No standard games found for this player. Try another username.")

            setMessage("Loading the analysis engine…")

            worker = createReportEngine()
            workerRef.current = worker

            const hash = Math.min(64, Math.max(16, Math.floor(getAproxMemory() / 16)))
            await withTimeout(prepareStockfish(worker, 1, hash, controller.signal), ENGINE_TIMEOUT, controller.signal)

            if (controller.signal.aborted) throw new ReportError("Comparison cancelled.")

            const openings = await fetchReportOpenings(controller.signal)
            const totalRuns = games.length * DEPTH_LEVELS.length
            let finished = 0
            const results: DepthResult[] = []

            for (const level of DEPTH_LEVELS) {
                const analyzed: ReportGame[] = []

                for (let index = 0; index < games.length; index++) {
                    if (controller.signal.aborted) throw new ReportError("Comparison cancelled.")

                    setMessage(`${level.label} d${level.depth} · game ${index + 1} of ${games.length}`)

                    const game = await analyzeReportGame(
                        worker,
                        games[index],
                        target,
                        level.depth,
                        openings,
                        controller.signal,
                        gameProgress => {
                            setProgress(Math.min(99, ((finished + gameProgress / 100) / totalRuns) * 100))
                        }
                    )

                    analyzed.push(game)
                    finished++
                    setProgress(Math.min(99, (finished / totalRuns) * 100))
                }

                results.push(toDepthResult(level.depth, analyzed))
            }

            const saved: SavedComparison = {
                version: 1,
                username: target,
                at: Date.now(),
                gameCount: games.length,
                results,
            }

            setComparison(saved)
            saveComparison(saved)
            setProgress(100)
            setStatus("done")
            setMessage("")
        } catch (comparisonError) {
            if (controller.signal.aborted) {
                setStatus("idle")
                setMessage("")
                return
            }

            setError(comparisonError instanceof ReportError ? comparisonError.message : "The depth comparison could not finish. Try again in a moment.")
            setStatus("idle")
        } finally {
            setMessage("")
            abortRef.current = null
            workerRef.current = null

            if (worker) {
                try {
                    worker.postMessage("quit")
                } catch { }

                worker.terminate()
            }
        }
    }

    const results = comparison?.results ?? []
    const first = results[0] ?? null
    const last = results[results.length - 1] ?? null
    const firstLabel = first ? getDepthLabel(first.depth) : ""
    const lastLabel = last ? getDepthLabel(last.depth) : ""
    const delta = first && last ? {
        accuracy: first.accuracy !== null && last.accuracy !== null ? signed(last.accuracy - first.accuracy, 1) : "—",
        moves: signed(last.ratedMoves - first.ratedMoves),
        elo: first.elo !== null && last.elo !== null ? signed(last.elo - first.elo) : "—",
    } : null

    return (
        <div id="depth-comparison" className="bg-backgroundBoxBox rounded-borderRoundness p-3 flex flex-col gap-3">
            <div className="flex flex-col gap-0.5">
                <h3 className="font-extrabold text-foreground">Depth comparison</h3>
                <p className="text-xs text-foregroundGrey leading-relaxed">
                    Run the same recent games at Quick, Balanced and Deep. The graphs show how accuracy, rated moves and the game rating change with depth.
                    Accuracy is weighted across your rated moves, and the game rating is the median estimate. The last run is saved in this browser.
                </p>
            </div>

            <form onSubmit={runComparison} className="flex flex-col gap-2">
                <div className="flex flex-col navTop:flex-row gap-2">
                    <div className="flex-1 min-w-0">
                        <label htmlFor="depth-username" className="sr-only">Chess.com username</label>
                        <input
                            id="depth-username"
                            type="text"
                            value={player}
                            onChange={e => setPlayer(e.currentTarget.value)}
                            disabled={running}
                            spellCheck={false}
                            autoCapitalize="none"
                            autoComplete="off"
                            placeholder="Chess.com username"
                            className="w-full h-11 px-3 flex items-center transition-colors text-sm font-bold rounded-borderRoundness border-border hover:border-borderHighlighted focus:border-borderHighlighted border-solid border-[1px] bg-backgroundBox outline-none placeholder:text-placeholder placeholder:font-normal disabled:opacity-60"
                        />
                    </div>
                    <button
                        type="submit"
                        disabled={running}
                        className="h-11 px-4 rounded-borderRoundness text-sm font-extrabold bg-backgroundBoxBoxHighlighted hover:bg-backgroundBoxBoxHighlightedHover transition-colors disabled:opacity-60 disabled:cursor-not-allowed whitespace-nowrap"
                    >
                        {running ? "Comparing…" : comparison ? "Run again" : "Run comparison"}
                    </button>
                </div>

                <div className="flex flex-row flex-wrap items-center gap-2">
                    <span className="text-xs uppercase tracking-wide font-bold text-foregroundGrey">Games</span>
                    {GAME_COUNTS.map(count => {
                        const selected = gameCount === count

                        return (
                            <button
                                key={count}
                                type="button"
                                disabled={running}
                                aria-pressed={selected}
                                onClick={() => changeGameCount(count)}
                                className={`px-2.5 py-1.5 rounded-borderRoundness text-xs font-bold transition-colors disabled:opacity-60 disabled:cursor-not-allowed ${selected ? "bg-backgroundBoxBoxHighlighted text-black" : "bg-backgroundBox text-foregroundGrey hover:bg-backgroundBoxBoxHover hover:text-foregroundHighlighted"}`}
                            >
                                {count} {count === 1 ? "game" : "games"}
                            </button>
                        )
                    })}
                    <span className="text-[11px] text-foregroundGrey">Depth 8 is fastest. Depth 16 can take a few minutes per game.</span>
                    {running ? (
                        <button type="button" onClick={cancelComparison} className="ml-auto px-3 py-1.5 rounded-borderRoundness bg-backgroundBox text-xs font-bold text-foregroundGrey hover:bg-backgroundBoxBoxHover hover:text-foregroundHighlighted transition-colors">
                            Cancel
                        </button>
                    ) : ""}
                </div>
            </form>

            {running ? (
                <div className="flex flex-col gap-1.5">
                    <div className="h-2 w-full rounded-full bg-backgroundBox overflow-hidden">
                        <div className="h-full bg-backgroundBoxBoxHighlighted transition-[width] duration-150" style={{ width: `${Math.max(1, progress)}%` }} />
                    </div>
                    <div className="flex flex-row flex-wrap justify-between gap-2 text-xs text-foregroundGrey">
                        <span>{message}</span>
                        <span>{Math.floor(progress)}%</span>
                    </div>
                </div>
            ) : ""}

            {error ? (
                <div className="bg-lossRed text-white rounded-borderRoundness p-2.5 text-sm font-bold" role="alert">{error}</div>
            ) : ""}

            {comparison && delta ? (
                <>
                    <div className="flex flex-col gap-1 border-t border-neutral-700 pt-2">
                        <span className="text-xs text-foregroundGrey">
                            Last run: <span className="font-bold text-foreground">{comparison.username}</span> · {formatReportDate(comparison.at)} · {comparison.gameCount} {comparison.gameCount === 1 ? "game" : "games"}
                        </span>
                        <span className="text-xs text-foregroundGrey">
                            <span className="font-bold text-foreground">{lastLabel} vs {firstLabel}:</span>
                            {" "}{delta.accuracy}% accuracy · {delta.moves} rated moves · {delta.elo} Elo
                        </span>
                    </div>

                    <div className="grid grid-cols-1 navTop:grid-cols-3 gap-2">
                        {comparison.results.map(result => (
                            <div key={result.depth} className="bg-backgroundBox rounded-borderRoundness p-2.5 flex flex-col gap-1.5">
                                <div className="flex flex-row items-baseline justify-between gap-2">
                                    <span className="font-extrabold text-sm text-foreground">{getDepthLabel(result.depth)}</span>
                                    <span className="text-[10px] uppercase tracking-wide font-bold text-foregroundGrey">depth {result.depth}</span>
                                </div>
                                <div className="grid grid-cols-3 gap-1.5">
                                    <div className="flex flex-col">
                                        <span className="text-[10px] uppercase tracking-wide font-bold text-foregroundGrey">Accuracy</span>
                                        <span className="text-lg font-extrabold leading-none text-foreground">{accuracyText(result.accuracy)}</span>
                                    </div>
                                    <div className="flex flex-col">
                                        <span className="text-[10px] uppercase tracking-wide font-bold text-foregroundGrey">Moves</span>
                                        <span className="text-lg font-extrabold leading-none text-foreground">{result.ratedMoves}</span>
                                    </div>
                                    <div className="flex flex-col">
                                        <span className="text-[10px] uppercase tracking-wide font-bold text-foregroundGrey">Rating</span>
                                        <span className="text-lg font-extrabold leading-none text-foreground">{eloText(result.elo)}</span>
                                    </div>
                                </div>
                                <span className="text-[11px] text-foregroundGrey">
                                    {countText(result.brilliants, "brilliant")} · {countText(result.greats, "great move")} · {countText(result.mistakes, "mistake")} · {countText(result.blunders, "blunder")}
                                </span>
                            </div>
                        ))}
                    </div>

                    <div className="flex flex-row flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-foregroundGrey">
                        {comparison.results[0].games.map((game, index) => (
                            <span key={game.url} className="flex flex-row items-center gap-1 min-w-0">
                                <span className="h-2 w-2 min-w-[8px] rounded-full" style={{ backgroundColor: GAME_COLORS[index % GAME_COLORS.length] }} />
                                <span className="truncate max-w-[140px]">vs {game.opponent}</span>
                            </span>
                        ))}
                        <span className="flex flex-row items-center gap-1">
                            <span className="h-[2px] w-4 bg-white" />
                            Average
                        </span>
                    </div>

                    <div className="grid grid-cols-1 navTop:grid-cols-3 gap-2">
                        <DepthChart
                            title="Accuracy by depth"
                            caption="Weighted accuracy of your rated moves."
                            results={comparison.results}
                            average={result => result.accuracy}
                            gameValue={game => game.accuracy}
                            format={value => `${value.toFixed(1)}%`}
                            minSpan={6}
                            floor={0}
                            ceiling={100}
                        />
                        <DepthChart
                            title="Rated moves by depth"
                            caption="Moves the accuracy model could rate. Book and forced moves are left out."
                            results={comparison.results}
                            average={result => result.games.length ? result.ratedMoves / result.games.length : null}
                            gameValue={game => game.ratedMoves}
                            format={value => `${Math.round(value)}`}
                            minSpan={6}
                            floor={0}
                        />
                        <DepthChart
                            title="Game rating by depth"
                            caption="Median estimated game rating. Higher depth can find tactics that the fast scan misses."
                            results={comparison.results}
                            average={result => result.elo}
                            gameValue={game => game.elo}
                            format={value => `${Math.round(value)}`}
                            minSpan={100}
                            floor={0}
                            ceiling={3000}
                        />
                    </div>
                </>
            ) : !running ? (
                <p className="text-xs text-foregroundGrey">
                    No comparison saved yet. Enter your Chess.com username and run it to put your own graphs here.
                </p>
            ) : ""}
        </div>
    )
}
