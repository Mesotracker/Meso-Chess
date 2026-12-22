"use client"

import { FormEvent, useEffect, useMemo, useRef, useState } from "react"
import type { ReportRange, ReportSummary } from "@/engine/playerReport"
import { ReportError, summarizeReport } from "@/engine/playerReport"
import { formatSkillIndex } from "@/engine/skillIndex"
import { CompareEloChart, CompareSkillChart, COMPARE_COLORS } from "./compareCharts"
import type { ComparePlayer } from "./compareCharts"
import { scanReportGames } from "./reportScan"
import type { ScanCurrentGame } from "./reportScan"
import { formatReportDate, formatTimeRemaining } from "./format"

export interface CompareSliceWindow {
    start: number,
    end: number,
    label: string,
}

interface CompareResult {
    username: string,
    summary: ReportSummary,
    accountGames: number | null,
}

interface MetricValue {
    value: string,
    detail: string,
}

interface MetricRow {
    label: string,
    first: MetricValue,
    second: MetricValue,
}

function accuracyMetric(summary: ReportSummary): MetricValue {
    return {
        value: summary.averageAccuracy === null ? "—" : `${summary.averageAccuracy.toFixed(1)}%`,
        detail: summary.averageAccuracy === null ? "Not enough rated games" : `${summary.totalRatedMoves} rated moves`,
    }
}

function brilliantsMetric(summary: ReportSummary): MetricValue {
    const games = summary.games.length
    const perGame = games > 0 ? (summary.totalBrilliants / games).toFixed(2) : "0.00"

    return {
        value: `${summary.totalBrilliants}`,
        detail: `${perGame} per game · ${summary.gamesWithBrilliants} ${summary.gamesWithBrilliants === 1 ? "game" : "games"} with at least one`,
    }
}

function skillMetric(summary: ReportSummary): MetricValue {
    return {
        value: summary.skill.games > 0 ? formatSkillIndex(summary.skill.index) : "—",
        detail: summary.skill.games > 0 ? summary.skill.level.label : "No rated games",
    }
}

function eloMetric(summary: ReportSummary): MetricValue {
    return {
        value: summary.estimatedElo === null ? "—" : `${summary.estimatedElo}`,
        detail: summary.estimatedElo === null
            ? "Not enough ratable games"
            : `Median of ${summary.ratedGames} rated ${summary.ratedGames === 1 ? "game" : "games"}`,
    }
}

function gamesMetric(summary: ReportSummary): MetricValue {
    return {
        value: `${summary.games.length}`,
        detail: `${summary.record.wins}W · ${summary.record.draws}D · ${summary.record.losses}L`,
    }
}

const METRICS: { label: string, read: (summary: ReportSummary) => MetricValue }[] = [
    { label: "Skill index", read: skillMetric },
    { label: "Average accuracy", read: accuracyMetric },
    { label: "Brilliants", read: brilliantsMetric },
    { label: "Estimated playing Elo", read: eloMetric },
    { label: "Games scanned", read: gamesMetric },
]

export default function CompareSection(props: {
    summary: ReportSummary,
    username: string,
    accountGames: number | null,
    range: ReportRange,
    rangeLabel: string,
    depth: number,
    sliceLabel: string | null,
    sliceWindow: CompareSliceWindow | null,
}) {
    const { summary, username, accountGames, range, rangeLabel, depth, sliceLabel, sliceWindow } = props
    const [opponentName, setOpponentName] = useState("")
    const [status, setStatus] = useState<"idle" | "scanning" | "done">("idle")
    const [message, setMessage] = useState("")
    const [progress, setProgress] = useState(0)
    const [timeRemaining, setTimeRemaining] = useState<number | null>(null)
    const [currentGame, setCurrentGame] = useState<ScanCurrentGame | null>(null)
    const [savedCount, setSavedCount] = useState(0)
    const [error, setError] = useState<string | null>(null)
    const [comparison, setComparison] = useState<CompareResult | null>(null)

    const abortRef = useRef<AbortController | null>(null)
    const workerRef = useRef<Worker | null>(null)

    const running = status === "scanning"
    const scopeLabel = sliceLabel ?? rangeLabel
    const sliceStart = sliceWindow?.start ?? null
    const sliceEnd = sliceWindow?.end ?? null

    // A new main report makes an old comparison stale.
    useEffect(() => {
        abortRef.current?.abort()
        const worker = workerRef.current
        if (worker) {
            try {
                worker.postMessage("stop")
            } catch { }
        }

        setComparison(null)
        setError(null)
        setStatus("idle")
        setMessage("")
        setProgress(0)
        setTimeRemaining(null)
        setCurrentGame(null)
        setSavedCount(0)
    }, [username, range, depth, sliceLabel, sliceStart, sliceEnd])

    useEffect(() => {
        return () => {
            abortRef.current?.abort()
            const worker = workerRef.current
            if (!worker) return

            try {
                worker.postMessage("stop")
            } catch { }
        }
    }, [])

    function cancelCompare() {
        abortRef.current?.abort()
        const worker = workerRef.current
        if (worker) {
            try {
                worker.postMessage("stop")
            } catch { }
        }

        setStatus("idle")
        setMessage("")
        setTimeRemaining(null)
        setCurrentGame(null)
    }

    async function runCompare(e: FormEvent<HTMLFormElement>) {
        e.preventDefault()
        if (running) return

        const target = opponentName.trim()
        if (!target) {
            setError("Enter a second Chess.com username.")
            return
        }
        if (target.toLowerCase() === username.toLowerCase()) {
            setError("Enter a different username to compare.")
            return
        }

        setError(null)
        setComparison(null)
        setStatus("scanning")
        setMessage("Fetching game archives…")
        setProgress(0)
        setTimeRemaining(null)
        setCurrentGame(null)
        setSavedCount(0)

        const controller = new AbortController()
        abortRef.current = controller

        try {
            const result = await scanReportGames(
                target,
                range,
                depth,
                sliceWindow ? { start: sliceWindow.start, end: sliceWindow.end, label: sliceWindow.label } : null,
                controller.signal,
                {
                    onStage: stage => {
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
                }
            )

            if (controller.signal.aborted) return
            if (!result.games.length) throw new ReportError(`No standard games found for ${target} in ${scopeLabel}. Try another player or range.`)

            setComparison({
                username: target,
                summary: summarizeReport(result.games, result.skillGames),
                accountGames: result.priorRatedGames,
            })
            setProgress(100)
            setMessage("")
            setStatus("done")
        } catch (compareError) {
            if (controller.signal.aborted) return
            setError(compareError instanceof ReportError ? compareError.message : "The comparison scan could not finish. Try again in a moment.")
            setStatus("idle")
            setMessage("")
        } finally {
            setTimeRemaining(null)
            setCurrentGame(null)
            abortRef.current = null
            workerRef.current = null
        }
    }

    const firstPlayer: ComparePlayer = useMemo(() => ({ username, summary, accountGames }), [username, summary, accountGames])
    const secondPlayer: ComparePlayer | null = useMemo(() => (comparison
        ? { username: comparison.username, summary: comparison.summary, accountGames: comparison.accountGames }
        : null), [comparison])

    const rows: MetricRow[] = useMemo(() => {
        if (!comparison) return []

        return METRICS.map(metric => ({
            label: metric.label,
            first: metric.read(summary),
            second: metric.read(comparison.summary),
        }))
    }, [summary, comparison])

    return (
        <section id="compare" className="flex flex-col gap-3 scroll-mt-4">
            <div className="bg-backgroundBox rounded-borderRoundness p-4 flex flex-col gap-3">
                <div className="flex flex-col gap-0.5">
                    <h2 className="font-extrabold text-lg text-foreground">Compare players</h2>
                    <p className="text-xs text-foregroundGrey leading-snug">
                        Scan a second Chess.com player over the same range and depth. Both players share the same skill and rating charts, and their brilliant moves and accuracy sit side by side.
                    </p>
                </div>
                <form onSubmit={runCompare} className="flex flex-col navTop:flex-row gap-2">
                    <div className="flex-1 min-w-0">
                        <label htmlFor="compare-username" className="sr-only">Second Chess.com username</label>
                        <input
                            id="compare-username"
                            type="text"
                            value={opponentName}
                            onChange={event => setOpponentName(event.currentTarget.value)}
                            disabled={running}
                            spellCheck={false}
                            autoCapitalize="none"
                            autoComplete="off"
                            placeholder="Second Chess.com username"
                            className="w-full h-11 px-3 flex items-center transition-colors text-sm font-bold rounded-borderRoundness border-border hover:border-borderHighlighted focus:border-borderHighlighted border-solid border-[1px] bg-backgroundBox outline-none placeholder:text-placeholder placeholder:font-normal disabled:opacity-60"
                        />
                    </div>
                    <button
                        type="submit"
                        disabled={running}
                        className="h-11 px-4 rounded-borderRoundness text-sm font-extrabold bg-backgroundBoxBoxHighlighted hover:bg-backgroundBoxBoxHighlightedHover transition-colors disabled:opacity-60 disabled:cursor-not-allowed whitespace-nowrap"
                    >
                        {running ? "Scanning…" : "Compare"}
                    </button>
                </form>
                <span className="text-xs text-foregroundGrey">
                    Same range: {scopeLabel} · depth {depth}. Saved games are reused.
                </span>
            </div>

            {running ? (
                <div className="bg-backgroundBox rounded-borderRoundness p-4 flex flex-col gap-3">
                    <div className="flex flex-row justify-between items-baseline gap-2">
                        <span className="font-extrabold">Scanning {opponentName.trim()}</span>
                        <span className="text-sm font-bold text-foregroundGrey">{Math.floor(progress)}%</span>
                    </div>
                    <div className="h-2 w-full rounded-full bg-backgroundBoxBox overflow-hidden">
                        <div className="h-full bg-backgroundBoxBoxHighlighted transition-[width] duration-150" style={{ width: `${Math.max(1, progress)}%` }} />
                    </div>
                    <div className="flex flex-row flex-wrap justify-between gap-2 text-sm text-foregroundGrey">
                        <span className="min-w-0 truncate">
                            {message}
                            {savedCount ? ` · ${savedCount} ${savedCount === 1 ? "game" : "games"} from saved analysis` : ""}
                        </span>
                        <span className="flex flex-row flex-wrap items-center gap-x-3 gap-y-1">
                            {message === "Analyzing games…" ? (
                                <span className={`whitespace-nowrap ${timeRemaining !== null ? "font-bold text-foreground" : ""}`}>
                                    {timeRemaining !== null ? `About ${formatTimeRemaining(timeRemaining)} left` : "Estimating time left…"}
                                </span>
                            ) : ""}
                            {currentGame ? <span className="whitespace-nowrap">Game {currentGame.index} of {currentGame.total}</span> : ""}
                        </span>
                    </div>
                    <div className="flex flex-row flex-wrap justify-between items-center gap-2">
                        <span className="min-w-0 truncate text-xs text-foregroundGrey">
                            {currentGame ? `vs ${currentGame.opponent} · ${formatReportDate(currentGame.endTime)}` : "The comparison scan uses the same engine as the report."}
                        </span>
                        <button type="button" onClick={cancelCompare} className="px-3 py-1.5 rounded-borderRoundness bg-backgroundBoxBox text-sm font-bold text-foregroundGrey hover:bg-backgroundBoxBoxHover hover:text-foregroundHighlighted transition-colors">
                            Cancel
                        </button>
                    </div>
                </div>
            ) : ""}

            {error ? (
                <div className="bg-lossRed text-white rounded-borderRoundness p-3 font-bold text-sm" role="alert">{error}</div>
            ) : ""}

            {comparison && secondPlayer ? (
                <>
                    <div className="bg-backgroundBox rounded-borderRoundness p-4 flex flex-col gap-3">
                        <div className="flex flex-row flex-wrap justify-between items-baseline gap-2">
                            <h3 className="font-extrabold text-lg text-foreground break-words">{username} vs {comparison.username}</h3>
                            <span className="text-xs text-foregroundGrey">{scopeLabel} · depth {depth}</span>
                        </div>
                        <div className="overflow-x-auto">
                            <table className="w-full text-sm border-collapse">
                                <thead>
                                    <tr className="text-left text-foregroundGrey">
                                        <th className="py-2 pr-3 font-bold">Metric</th>
                                        <th className="py-2 px-2 font-bold">
                                            <span className="inline-flex flex-row items-center gap-1.5 min-w-0 max-w-[190px]">
                                                <span className="h-2.5 w-2.5 min-w-[10px] rounded-full" style={{ backgroundColor: COMPARE_COLORS[0] }} />
                                                <span className="truncate">{username}</span>
                                            </span>
                                        </th>
                                        <th className="py-2 pl-2 font-bold">
                                            <span className="inline-flex flex-row items-center gap-1.5 min-w-0 max-w-[190px]">
                                                <span className="h-2.5 w-2.5 min-w-[10px] rounded-full" style={{ backgroundColor: COMPARE_COLORS[1] }} />
                                                <span className="truncate">{comparison.username}</span>
                                            </span>
                                        </th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {rows.map(row => (
                                        <tr key={row.label} className="border-t border-neutral-700">
                                            <td className="py-2 pr-3 align-top font-bold text-foregroundGrey">{row.label}</td>
                                            <td className="py-2 px-2 align-top">
                                                <span className="block font-extrabold text-foreground leading-tight">{row.first.value}</span>
                                                <span className="block text-[11px] text-foregroundGrey leading-snug">{row.first.detail}</span>
                                            </td>
                                            <td className="py-2 pl-2 align-top">
                                                <span className="block font-extrabold text-foreground leading-tight">{row.second.value}</span>
                                                <span className="block text-[11px] text-foregroundGrey leading-snug">{row.second.detail}</span>
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    </div>
                    <div className="grid grid-cols-1 gap-3">
                        <CompareSkillChart first={firstPlayer} second={secondPlayer} />
                        <CompareEloChart first={firstPlayer} second={secondPlayer} />
                    </div>
                </>
            ) : !running ? (
                <p className="text-xs text-foregroundGrey">
                    No comparison yet. Enter a second username to layer both players on the same charts.
                </p>
            ) : ""}
        </section>
    )
}
