"use client"

import Link from "next/link"
import { useEffect, useMemo, useState } from "react"
import { MIN_RATED_MOVES } from "@/engine/accuracy"
import type { ReportConfidence, ReportGame, ReportRange, ReportSummary } from "@/engine/playerReport"
import { REPORT_PHASES } from "@/engine/playerReport"
import { formatSkillIndex, SKILL_BONUS_WINDOW_DAYS, SKILL_WINDOW_DAYS } from "@/engine/skillIndex"
import RatingSVG from "../svg/rating"
import RatingMethodology from "./ratingMethodology"
import MovePie from "./movePie"
import SkillMeter from "./skillMeter"
import SkillTrend from "./skillTrend"
import FideEloChart from "./fideEloChart"
import CompareSection from "./compareSection"
import type { CompareSliceWindow } from "./compareSection"
import ReportMetrics from "./reportMetrics"
import { capitalize, formatReportDate, formatReportWindow } from "./format"

type ColorFilter = "all" | "w" | "b"
type ResultFilter = "all" | "win" | "draw" | "loss"
type SortOrder = "newest" | "oldest" | "accuracy" | "elo"

const GAME_PAGE_SIZE = 60

function downloadFile(name: string, content: string, type: string) {
    const blob = new Blob([content], { type })
    const url = URL.createObjectURL(blob)
    const link = document.createElement("a")
    link.href = url
    link.download = name
    document.body.appendChild(link)
    link.click()
    link.remove()
    URL.revokeObjectURL(url)
}

function csvCell(value: string | number | boolean | null) {
    if (value === null) return ""
    const text = String(value)
    return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

function resultLabel(result: "win" | "loss" | "draw") {
    switch (result) {
        case "win": return "Win"
        case "loss": return "Loss"
        default: return "Draw"
    }
}

function resultClass(result: "win" | "loss" | "draw") {
    switch (result) {
        case "win": return "bg-winGreen text-black"
        case "loss": return "bg-lossRed text-white"
        default: return "bg-backgroundBoxBox text-foregroundGrey"
    }
}

function accuracyText(value: number | null) {
    return value === null ? "—" : `${value.toFixed(1)}%`
}

function confidenceLabel(value: ReportConfidence) {
    return value === "high" ? "High" : value === "medium" ? "Medium" : "Low"
}

function confidenceClass(value: ReportConfidence) {
    return value === "high" ? "text-winGreen" : value === "medium" ? "text-foregroundGrey" : "text-warning"
}

function phaseAccuracy(game: ReportGame) {
    return REPORT_PHASES
        .map(phase => {
            const accuracy = game.phases[phase.id].accuracy
            return accuracy === null ? "—" : `${Math.round(accuracy)}`
        })
        .join(" / ")
}

function phaseTooltip(game: ReportGame) {
    return REPORT_PHASES
        .map(phase => {
            const entry = game.phases[phase.id]
            return `${phase.label}: ${entry.accuracy === null ? "not rated" : `${entry.accuracy.toFixed(1)}% accuracy`}`
        })
        .join(" · ")
}

function StatCard(props: { label: string, value: React.ReactNode, detail: string, highlight?: boolean }) {
    const { label, value, detail, highlight } = props

    return (
        <div className="bg-backgroundBox rounded-borderRoundness p-4 flex flex-col gap-1 min-w-0">
            <span className="text-xs uppercase tracking-wide font-bold text-foregroundGrey">{label}</span>
            <span className={`font-extrabold leading-none ${highlight ? "text-4xl text-backgroundBoxBoxHighlightedHover" : "text-3xl text-foreground"}`}>{value}</span>
            <span className="text-xs text-foregroundGrey leading-snug">{detail}</span>
        </div>
    )
}

export default function ReportResults(props: {
    summary: ReportSummary,
    skillGames: ReportGame[],
    username: string,
    range: ReportRange,
    rangeLabel: string,
    timeClass: string,
    sliceLabel: string | null,
    sliceWindow: CompareSliceWindow | null,
    depth: number,
    skipped: number,
    skippedDetails?: { url: string, opponent: string, reason: string }[],
    accountGames: number | null,
    onShowRange: () => void,
    onRetrySkipped: () => void,
}) {
    const { summary, skillGames, username, range, rangeLabel, timeClass, sliceLabel, sliceWindow, depth, skipped, skippedDetails, accountGames, onShowRange, onRetrySkipped } = props
    const { bestGame, worstGame, record } = summary
    // The scan also analyzes earlier games when the rolling skill window needs
    // them. Show that work beside the game count for the selected range.
    const lookbackGames = Math.max(0, skillGames.length - summary.games.length)
    const [colorFilter, setColorFilter] = useState<ColorFilter>("all")
    const [timeFilter, setTimeFilter] = useState("all")
    const [resultFilter, setResultFilter] = useState<ResultFilter>("all")
    const [sortBy, setSortBy] = useState<SortOrder>("newest")
    const [visibleLimit, setVisibleLimit] = useState(GAME_PAGE_SIZE)

    const timeClassOptions = useMemo(() => {
        return Array.from(new Set(summary.games.map(game => game.timeClass))).sort()
    }, [summary.games])

    const visibleGames = useMemo(() => {
        const filtered = summary.games.filter(game => {
            if (colorFilter !== "all" && game.color !== colorFilter) return false
            if (timeFilter !== "all" && game.timeClass !== timeFilter) return false
            if (resultFilter !== "all" && game.result !== resultFilter) return false
            return true
        })

        return filtered.slice().sort((a, b) => {
            if (sortBy === "oldest") return a.endTime - b.endTime
            if (sortBy === "newest") return b.endTime - a.endTime
            if (sortBy === "accuracy") return (b.accuracy ?? -1) - (a.accuracy ?? -1)
            return (b.elo ?? -1) - (a.elo ?? -1)
        })
    }, [summary.games, colorFilter, timeFilter, resultFilter, sortBy])

    // Paint the table in small pages so a long report stays smooth on phones.
    const shownGames = visibleGames.slice(0, visibleLimit)

    useEffect(() => {
        setVisibleLimit(GAME_PAGE_SIZE)
    }, [summary.games, colorFilter, timeFilter, resultFilter, sortBy])

    function exportJson() {
        downloadFile(`${username}-report.json`, JSON.stringify(summary.games, null, 2), "application/json")
    }

    function exportCsv() {
        const header = ["Date", "Color", "Opponent", "OpponentRating", "PlayerRating", "Result", "TimeClass", "Rated", "Accuracy", "Elo", "RatedMoves", "Opening", "ACPL", "Mistakes", "Blunders", "Criticals", "BrilliantMoves", "WinningPosition", "LosingPosition"]
        const rows = summary.games.map(game => [
            formatReportDate(game.endTime),
            game.color === "w" ? "White" : "Black",
            game.opponent,
            game.opponentRating,
            game.playerRating,
            game.result,
            game.timeClass,
            game.rated,
            game.accuracy === null ? null : game.accuracy.toFixed(2),
            game.elo,
            game.ratedMoves,
            game.openingName,
            game.acpl === null ? null : game.acpl.toFixed(1),
            game.mistakes,
            game.blunders,
            game.criticals,
            game.brilliants.total,
            game.reachedWinning,
            game.reachedLosing,
        ].map(csvCell).join(","))

        downloadFile(`${username}-games.csv`, [header.map(csvCell).join(","), ...rows].join("\n"), "text/csv;charset=utf-8")
    }

    // Send the exact span of the analyzed games to the puzzle builder, so its
    // sample comes from this report window instead of the newest games.
    const windowStart = summary.games.length ? Math.min(...summary.games.map(game => game.endTime)) : 0
    const windowEnd = summary.games.length ? Math.max(...summary.games.map(game => game.endTime)) + 1 : 0
    const puzzleLabel = windowStart ? formatReportWindow(windowStart, windowEnd) : ""
    const puzzleHref = `/puzzles?username=${encodeURIComponent(username)}&start=${windowStart}&end=${windowEnd}&depth=${depth}&label=${encodeURIComponent(puzzleLabel)}`

    const strongestPhase = REPORT_PHASES
        .map(phase => ({ ...phase, entry: summary.phases[phase.id] }))
        .filter(phase => phase.entry.elo !== null)
        .sort((a, b) => (b.entry.elo ?? 0) - (a.entry.elo ?? 0))[0]?.id ?? null

    return (
        <div className="flex flex-col gap-4">
            <div className="flex flex-row flex-wrap justify-between items-end gap-2">
                <div className="min-w-0">
                    <h2 className="text-2xl font-extrabold text-foreground break-words">{username}</h2>
                    <p className="text-sm text-foregroundGrey">
                        {sliceLabel
                            ? `${sliceLabel}${timeClass !== "all" ? ` · ${capitalize(timeClass)} only` : ""} · ${summary.games.length} standard ${summary.games.length === 1 ? "game" : "games"} analyzed`
                            : `${rangeLabel}${timeClass !== "all" ? ` · ${capitalize(timeClass)} only` : ""} · ${summary.games.length} standard ${summary.games.length === 1 ? "game" : "games"} scanned`}
                        {lookbackGames > 0 ? ` · ${lookbackGames} earlier ${lookbackGames === 1 ? "game" : "games"} analyzed for the skill trend` : ""}
                        {` · depth ${depth}`}
                        {` · ${summary.activity.activeDays} active ${summary.activity.activeDays === 1 ? "day" : "days"}`}
                    </p>
                </div>
                <div className="flex flex-row flex-wrap items-center gap-3">
                    {sliceLabel ? (
                        <button type="button" onClick={onShowRange} className="text-sm font-bold text-backgroundBoxBoxHighlightedHover hover:underline">← Back to {rangeLabel}</button>
                    ) : ""}
                    <button
                        type="button"
                        onClick={exportJson}
                        className="h-9 px-3 flex items-center rounded-borderRoundness bg-backgroundBoxBox text-sm font-extrabold text-foregroundGrey hover:bg-backgroundBoxBoxHover hover:text-foregroundHighlighted transition-colors"
                    >
                        Export JSON
                    </button>
                    <button
                        type="button"
                        onClick={exportCsv}
                        className="h-9 px-3 flex items-center rounded-borderRoundness bg-backgroundBoxBox text-sm font-extrabold text-foregroundGrey hover:bg-backgroundBoxBoxHover hover:text-foregroundHighlighted transition-colors"
                    >
                        Export CSV
                    </button>
                    {windowStart ? (
                        <Link
                            prefetch={false}
                            href={puzzleHref}
                            className="h-9 px-3 flex items-center rounded-borderRoundness bg-backgroundBoxBox text-sm font-extrabold text-backgroundBoxBoxHighlightedHover hover:bg-backgroundBoxBoxHover hover:text-foregroundHighlighted transition-colors"
                            title={`Build a puzzle set from ${puzzleLabel}`}
                        >
                            Puzzles from this window →
                        </Link>
                    ) : ""}
                    <a className="text-sm font-bold text-backgroundBoxBoxHighlightedHover hover:underline" target="_blank" rel="noreferrer" href={`https://www.chess.com/member/${encodeURIComponent(username)}`}>Chess.com profile ↗</a>
                </div>
            </div>

            <nav aria-label="Report sections" className="flex flex-row flex-wrap gap-1.5">
                {[
                    ["overview", "Overview"],
                    ["skill", "Skill"],
                    ["phases", "Phases"],
                    ["time-classes", "Time classes"],
                    ["charts", "Charts"],
                    ["compare", "Compare"],
                    ["move-types", "Move types"],
                    ["metrics", "Stats"],
                    ["best-game", "Best and worst"],
                    ["games", "Games"],
                    ["methodology", "Info & methodology"],
                ].map(([id, label]) => (
                    <a
                        key={id}
                        href={`#${id}`}
                        className="px-2.5 py-1 rounded-borderRoundness bg-backgroundBoxBox text-xs font-bold text-foregroundGrey hover:bg-backgroundBoxBoxHover hover:text-foregroundHighlighted transition-colors"
                    >
                        {label}
                    </a>
                ))}
            </nav>

            <div id="overview" className="grid grid-cols-2 vertical:grid-cols-3 gap-3 scroll-mt-4">
                <StatCard
                    label="Estimated playing Elo"
                    value={summary.estimatedElo ?? "—"}
                    detail={summary.estimatedElo === null
                        ? "Not enough ratable games"
                        : `Median of ${summary.ratedGames} rated ${summary.ratedGames === 1 ? "game" : "games"}${summary.eloInterval ? ` · likely ${summary.eloInterval.low}–${summary.eloInterval.high}` : ""}${summary.ratedGames < 3 ? " · small sample" : ""}`}
                    highlight
                />
                <StatCard
                    label="Average accuracy"
                    value={summary.averageAccuracy === null ? "—" : `${summary.averageAccuracy.toFixed(1)}%`}
                    detail={summary.averageAccuracy === null ? "Not enough ratable games" : `Across ${summary.totalRatedMoves} rated moves${summary.confidence ? ` · ${confidenceLabel(summary.confidence)} confidence` : ""}`}
                />
                <StatCard
                    label="Games scanned"
                    value={summary.games.length}
                    detail={`${record.wins}W · ${record.draws}D · ${record.losses}L`}
                />
            </div>

            <section id="skill" className="flex flex-col gap-3 scroll-mt-4">
                <div className="grid grid-cols-1 vertical:grid-cols-2 gap-3">
                    <SkillMeter skill={summary.skill} />
                    <div className="bg-backgroundBox rounded-borderRoundness p-4 flex flex-col gap-3 min-w-0">
                        <div className="flex flex-row flex-wrap justify-between items-baseline gap-1">
                            <h2 className="font-extrabold text-lg text-foreground">Skill index breakdown</h2>
                            <span className="text-xs text-foregroundGrey">Inputs to the current index</span>
                        </div>
                        {summary.skill.games > 0 ? (
                            <>
                                <div className="flex flex-row flex-wrap items-baseline gap-2">
                                    <span className="text-4xl font-extrabold leading-none" style={{ color: summary.skill.level.color }}>{formatSkillIndex(summary.skill.index)}</span>
                                    <span className="text-sm font-extrabold" style={{ color: summary.skill.level.color }}>{summary.skill.level.label}</span>
                                </div>
                                <div className="grid grid-cols-2 navTop:grid-cols-3 gap-2">
                                    {[
                                        { label: "Elo input", value: `${summary.skill.inputs.elo}`, detail: `Median game Elo in last ${SKILL_WINDOW_DAYS} days` },
                                        { label: "Win rate", value: `${Math.round(summary.skill.inputs.winRate * 100)}%`, detail: `${summary.skill.inputs.winVolume} ${summary.skill.inputs.winVolume === 1 ? "win" : "wins"} over ${summary.skill.games} rated games in last ${SKILL_WINDOW_DAYS} days` },
                                        { label: "Mean accuracy", value: `${(summary.skill.inputs.meanAccuracy * 100).toFixed(1)}%`, detail: "Weighted by rated moves" },
                                        { label: "Great moves", value: `${summary.skill.inputs.greatRate.toFixed(2)}`, detail: `Per rated game · last ${SKILL_BONUS_WINDOW_DAYS} days` },
                                        { label: "Brilliants", value: `${summary.skill.inputs.brilliantRate.toFixed(2)}`, detail: `Per rated game · last ${SKILL_BONUS_WINDOW_DAYS} days` },
                                    ].map(item => (
                                        <div key={item.label} className="bg-backgroundBoxBox rounded-borderRoundness px-3 py-2 flex flex-col gap-0.5 min-w-0">
                                            <span className="text-[10px] uppercase tracking-wide font-bold text-foregroundGrey">{item.label}</span>
                                            <span className="text-lg font-extrabold leading-none text-foreground">{item.value}</span>
                                            <span className="text-[11px] text-foregroundGrey truncate">{item.detail}</span>
                                        </div>
                                    ))}
                                </div>
                                <p className="text-xs text-foregroundGrey leading-snug">{summary.skill.level.description}</p>
                            </>
                        ) : (
                            <div className="h-[150px] bg-evaluationBarBlack rounded-borderRoundness flex items-center justify-center text-sm text-foregroundGrey text-center px-4">
                                No rated games in this range yet.
                            </div>
                        )}
                    </div>
                </div>
            </section>

            <div id="phases" className="bg-backgroundBox rounded-borderRoundness p-4 flex flex-col gap-3 scroll-mt-4">
                <div className="flex flex-row flex-wrap justify-between items-baseline gap-1">
                    <h2 className="font-extrabold text-lg text-foreground">Phase ratings</h2>
                    <span className="text-xs text-foregroundGrey">Estimated from each phase against the game rating</span>
                </div>

                <div className="grid grid-cols-1 vertical:grid-cols-3 gap-3">
                    {REPORT_PHASES.map(phase => {
                        const entry = summary.phases[phase.id]
                        const best = strongestPhase === phase.id

                        return (
                            <div key={phase.id} className="bg-backgroundBoxBox rounded-borderRoundness p-3 flex flex-col gap-2 min-w-0">
                                <div className="flex flex-row items-center justify-between gap-2">
                                    <span className="text-xs uppercase tracking-wide font-bold text-foregroundGrey">{phase.label}</span>
                                    <span className="flex flex-row items-center gap-2">
                                        {entry.elo !== null && entry.games < 3 ? <span className="text-[10px] uppercase tracking-wide font-extrabold text-warning">Small sample</span> : ""}
                                        {best ? <span className="text-[10px] uppercase tracking-wide font-extrabold text-backgroundBoxBoxHighlightedHover">Strongest</span> : ""}
                                    </span>
                                </div>
                                <div className="flex flex-row items-baseline gap-1.5">
                                    <span className="text-3xl font-extrabold leading-none text-foreground">{entry.elo ?? "—"}</span>
                                    <span className="text-xs text-foregroundGrey">{entry.elo === null ? "not enough moves" : "Elo"}</span>
                                </div>
                                <span className="text-xs text-foregroundGrey leading-snug">
                                    {entry.accuracy === null
                                        ? `${entry.moves} rated ${entry.moves === 1 ? "move" : "moves"} · needs ${MIN_RATED_MOVES}`
                                        : `${entry.accuracy.toFixed(1)}% accuracy · ${entry.moves} rated ${entry.moves === 1 ? "move" : "moves"}`}
                                </span>
                                <div className="flex flex-row flex-wrap gap-x-2 gap-y-0.5 text-[11px] text-foregroundGrey">
                                    <span>{entry.games} {entry.games === 1 ? "game" : "games"}</span>
                                    <span>{entry.mistakes} {entry.mistakes === 1 ? "mistake" : "mistakes"}</span>
                                    <span>{entry.blunders} {entry.blunders === 1 ? "blunder" : "blunders"}</span>
                                </div>
                            </div>
                        )
                    })}
                </div>

            </div>

            {summary.timeClasses.length ? (
                <div id="time-classes" className="bg-backgroundBox rounded-borderRoundness p-4 flex flex-col gap-2 scroll-mt-4">
                    <div className="flex flex-row flex-wrap justify-between items-baseline gap-1">
                        <h2 className="font-extrabold text-lg text-foreground">Time classes</h2>
                        <span className="text-xs text-foregroundGrey">Accuracy by game speed</span>
                    </div>
                    <div className="grid grid-cols-2 vertical:grid-cols-4 gap-2">
                        {summary.timeClasses.map(entry => (
                            <div key={entry.timeClass} className="bg-backgroundBoxBox rounded-borderRoundness px-3 py-2 flex flex-col gap-0.5 min-w-0">
                                <span className="text-xs uppercase tracking-wide font-bold text-foregroundGrey truncate">{capitalize(entry.timeClass)}</span>
                                <span className="text-xl font-extrabold leading-none text-foreground">
                                    {entry.accuracy === null ? "—" : `${entry.accuracy.toFixed(1)}%`}
                                </span>
                                <span className="text-[11px] text-foregroundGrey truncate">
                                    {entry.games} {entry.games === 1 ? "game" : "games"}{entry.games < 3 ? " · small sample" : ""}
                                </span>
                            </div>
                        ))}
                    </div>
                </div>
            ) : ""}

            <div id="charts" className="grid grid-cols-1 vertical:grid-cols-2 gap-3 scroll-mt-4">
                <SkillTrend skill={summary.skill} />
                <FideEloChart games={summary.games} accountGames={accountGames} />
            </div>

            <CompareSection
                summary={summary}
                skillGames={skillGames}
                username={username}
                accountGames={accountGames}
                range={range}
                rangeLabel={rangeLabel}
                timeClass={timeClass}
                depth={depth}
                sliceLabel={sliceLabel}
                sliceWindow={sliceWindow}
            />

            <div id="move-types" className="grid grid-cols-1 vertical:grid-cols-2 gap-3 scroll-mt-4">
                <MovePie counts={summary.moveCounts} games={summary.games.length} />
                <div className="bg-backgroundBox rounded-borderRoundness p-4 flex flex-col gap-3">
                    <div className="flex flex-row justify-between items-center gap-2">
                        <h2 className="font-extrabold text-lg text-foreground">Brilliants</h2>
                        <RatingSVG rating="genius" size={26} />
                    </div>
                    <div className="flex flex-row items-baseline gap-2">
                        <span className="text-4xl font-extrabold text-highlightGenius leading-none">{summary.totalBrilliants}</span>
                        <span className="text-xs text-foregroundGrey">total</span>
                    </div>
                    <div className="grid grid-cols-3 gap-2">
                        <div className="flex flex-col items-center bg-backgroundBoxBox rounded-borderRoundness py-2">
                            <span className="font-extrabold text-lg text-highlightGenius">{summary.brilliantBreakdown.genius}</span>
                            <span className="text-[11px] text-foregroundGrey">Genius</span>
                        </div>
                        <div className="flex flex-col items-center bg-backgroundBoxBox rounded-borderRoundness py-2">
                            <span className="font-extrabold text-lg text-highlightTacticalBrilliant">{summary.brilliantBreakdown.tactical}</span>
                            <span className="text-[11px] text-foregroundGrey">Tactical</span>
                        </div>
                        <div className="flex flex-col items-center bg-backgroundBoxBox rounded-borderRoundness py-2">
                            <span className="font-extrabold text-lg text-highlightTerminalBrilliant">{summary.brilliantBreakdown.terminal}</span>
                            <span className="text-[11px] text-foregroundGrey">Terminal</span>
                        </div>
                    </div>
                </div>
            </div>

            <section id="metrics" className="flex flex-col gap-3 scroll-mt-4">
                <ReportMetrics summary={summary} />
            </section>

            <div id="best-game" className="scroll-mt-4">
                <div className="bg-backgroundBox rounded-borderRoundness p-4 flex flex-col gap-3">
                    <div className="flex flex-row flex-wrap justify-between items-baseline gap-1">
                        <h2 className="font-extrabold text-lg text-foreground">Best and worst game</h2>
                        <span className="text-xs text-foregroundGrey">By game rating</span>
                    </div>
                    {bestGame ? (
                        <div className="flex flex-row flex-wrap items-center gap-4">
                            <div title="Estimated game rating" className="text-4xl font-extrabold text-backgroundBoxBoxHighlightedHover leading-none">{bestGame.elo ?? "—"}</div>
                            <div className="flex-1 min-w-[180px] flex flex-col gap-1">
                                <span className="font-bold text-foreground">Best · vs {bestGame.opponent}{bestGame.opponentRating ? ` (${bestGame.opponentRating})` : ""}</span>
                                <span className="text-sm text-foregroundGrey">{formatReportDate(bestGame.endTime)} · {capitalize(bestGame.timeClass)} · {bestGame.color === "w" ? "White" : "Black"} · {resultLabel(bestGame.result)}</span>
                                <span className="text-sm text-foregroundGrey">
                                    {accuracyText(bestGame.accuracy)} accuracy · {bestGame.ratedMoves} rated moves
                                    {bestGame.acpl !== null ? ` · ${bestGame.acpl.toFixed(0)} ACPL` : ""}
                                    {bestGame.brilliants.total ? ` · ${bestGame.brilliants.total} brilliant${bestGame.brilliants.total === 1 ? "" : "s"}` : ""}
                                </span>
                            </div>
                            <a className="text-sm font-bold text-backgroundBoxBoxHighlightedHover hover:underline" href={bestGame.url} target="_blank" rel="noreferrer">View game ↗</a>
                        </div>
                    ) : (
                        <p className="text-sm text-foregroundGrey">No game in this range had enough moves to rate.</p>
                    )}
                    {bestGame && worstGame && worstGame.url !== bestGame.url ? (
                        <div className="flex flex-row flex-wrap items-center gap-4 border-t border-neutral-700 pt-3">
                            <div title="Lowest estimated game rating" className="text-3xl font-extrabold text-lossRed leading-none">{worstGame.elo ?? "—"}</div>
                            <div className="flex-1 min-w-[180px] flex flex-col gap-1">
                                <span className="font-bold text-foreground">Worst · vs {worstGame.opponent}{worstGame.opponentRating ? ` (${worstGame.opponentRating})` : ""}</span>
                                <span className="text-sm text-foregroundGrey">{formatReportDate(worstGame.endTime)} · {capitalize(worstGame.timeClass)} · {worstGame.color === "w" ? "White" : "Black"} · {resultLabel(worstGame.result)}</span>
                                <span className="text-sm text-foregroundGrey">
                                    {accuracyText(worstGame.accuracy)} accuracy · {worstGame.ratedMoves} rated moves
                                    {worstGame.acpl !== null ? ` · ${worstGame.acpl.toFixed(0)} ACPL` : ""}
                                </span>
                            </div>
                            <a className="text-sm font-bold text-backgroundBoxBoxHighlightedHover hover:underline" href={worstGame.url} target="_blank" rel="noreferrer">View game ↗</a>
                        </div>
                    ) : ""}
                </div>
            </div>

            <div id="games" className="bg-backgroundBox rounded-borderRoundness p-4 flex flex-col gap-2 scroll-mt-4">
                <div className="flex flex-row flex-wrap justify-between items-baseline gap-1">
                    <h2 className="font-extrabold text-lg text-foreground">Scanned games</h2>
                    <span className="text-xs text-foregroundGrey">{visibleGames.length} of {summary.games.length} games match · {shownGames.length} shown</span>
                </div>

                <div className="flex flex-row flex-wrap items-center gap-2 text-xs">
                    <label className="flex flex-row items-center gap-1.5 text-foregroundGrey">
                        Color
                        <select
                            aria-label="Filter by color"
                            value={colorFilter}
                            onChange={event => setColorFilter(event.currentTarget.value as ColorFilter)}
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
                            aria-label="Filter by time class"
                            value={timeFilter}
                            onChange={event => setTimeFilter(event.currentTarget.value)}
                            className="h-8 rounded-borderRoundness bg-backgroundBoxBox px-2 font-bold text-foreground outline-none"
                        >
                            <option value="all">All</option>
                            {timeClassOptions.map(option => <option key={option} value={option}>{capitalize(option)}</option>)}
                        </select>
                    </label>
                    <label className="flex flex-row items-center gap-1.5 text-foregroundGrey">
                        Result
                        <select
                            aria-label="Filter by result"
                            value={resultFilter}
                            onChange={event => setResultFilter(event.currentTarget.value as ResultFilter)}
                            className="h-8 rounded-borderRoundness bg-backgroundBoxBox px-2 font-bold text-foreground outline-none"
                        >
                            <option value="all">All</option>
                            <option value="win">Win</option>
                            <option value="draw">Draw</option>
                            <option value="loss">Loss</option>
                        </select>
                    </label>
                    <label className="flex flex-row items-center gap-1.5 text-foregroundGrey">
                        Sort
                        <select
                            aria-label="Sort games"
                            value={sortBy}
                            onChange={event => setSortBy(event.currentTarget.value as SortOrder)}
                            className="h-8 rounded-borderRoundness bg-backgroundBoxBox px-2 font-bold text-foreground outline-none"
                        >
                            <option value="newest">Newest</option>
                            <option value="oldest">Oldest</option>
                            <option value="accuracy">Accuracy</option>
                            <option value="elo">Rating</option>
                        </select>
                    </label>
                </div>

                <div className="max-h-[430px] overflow-auto rounded-borderRoundness">
                    <table className="w-full text-sm border-collapse">
                        <thead className="sticky top-0 bg-backgroundBoxDarker z-10">
                            <tr className="text-left text-foregroundGrey">
                                <th className="py-2 pl-3 pr-2 font-bold">Date</th>
                                <th className="py-2 px-2 font-bold">Opponent</th>
                                <th className="py-2 px-2 font-bold">Result</th>
                                <th className="py-2 px-2 font-bold text-right" title="Opening / middlegame / endgame accuracy">O / M / E</th>
                                <th className="py-2 px-2 font-bold text-right">Accuracy</th>
                                <th className="py-2 px-2 font-bold text-right">Game Elo</th>
                                <th className="py-2 pl-2 pr-3 font-bold text-right">Brilliants</th>
                            </tr>
                        </thead>
                        <tbody>
                            {shownGames.map(game => (
                                <tr key={game.url} className="border-t border-neutral-700 hover:bg-backgroundBoxHover transition-colors">
                                    <td className="py-2 pl-3 pr-2 whitespace-nowrap text-foregroundGrey">{formatReportDate(game.endTime)}</td>
                                    <td className="py-2 px-2 min-w-[160px]">
                                        <a className="flex flex-row items-center gap-2 font-bold hover:text-foregroundHighlighted" href={game.url} target="_blank" rel="noreferrer" title={`Open ${game.opponent}'s game on Chess.com`}>
                                            <span className={`h-3 w-3 min-w-[12px] rounded-borderRoundness ${game.color === "w" ? "bg-evaluationBarWhite" : "bg-evaluationBarBlack border border-neutral-500"}`} />
                                            <span className="truncate max-w-[180px]">{game.opponent}</span>
                                        </a>
                                        <span className="block pl-5 text-[11px] text-foregroundGrey truncate max-w-[190px]" title={game.openingName ?? undefined}>{game.openingName ?? "Opening not named"}</span>
                                    </td>
                                    <td className="py-2 px-2">
                                        <span className={`inline-block px-2 py-0.5 rounded-borderRoundness text-xs font-extrabold ${resultClass(game.result)}`}>{resultLabel(game.result)}</span>
                                    </td>
                                    <td className="py-2 px-2 text-right font-bold whitespace-nowrap text-foregroundGrey" title={phaseTooltip(game)}>{phaseAccuracy(game)}</td>
                                    <td className="py-2 px-2 text-right font-bold whitespace-nowrap" title={`${game.ratedMoves} rated moves${game.verifiedMoves ? ` · ${game.verifiedMoves} re-checked` : ""} · ${confidenceLabel(game.confidence)} confidence${game.acpl !== null ? ` · ${game.acpl.toFixed(0)} ACPL` : ""}`}>
                                        {accuracyText(game.accuracy)}
                                        {game.accuracy === null ? "" : (
                                            <span className={`ml-1.5 inline-block align-middle text-[10px] uppercase tracking-wide font-extrabold ${confidenceClass(game.confidence)}`}>{confidenceLabel(game.confidence)}</span>
                                        )}
                                    </td>
                                    <td className="py-2 px-2 text-right font-bold">{game.elo ?? "—"}</td>
                                    <td className={`py-2 pl-2 pr-3 text-right font-bold ${game.brilliants.total ? "text-highlightGenius" : "text-foregroundGrey"}`}>{game.brilliants.total || "—"}</td>
                                </tr>
                            ))}
                            {!visibleGames.length ? (
                                <tr>
                                    <td colSpan={7} className="py-4 px-3 text-center text-sm text-foregroundGrey">No games match these filters.</td>
                                </tr>
                            ) : ""}
                        </tbody>
                    </table>
                </div>
                {visibleGames.length > shownGames.length ? (
                    <div className="flex flex-row flex-wrap items-center gap-2">
                        <button
                            type="button"
                            onClick={() => setVisibleLimit(limit => limit + GAME_PAGE_SIZE)}
                            className="px-3 py-1.5 rounded-borderRoundness bg-backgroundBoxBox text-xs font-bold text-foregroundGrey hover:bg-backgroundBoxBoxHover hover:text-foregroundHighlighted transition-colors"
                        >
                            Show {Math.min(GAME_PAGE_SIZE, visibleGames.length - shownGames.length)} more games
                        </button>
                        <button
                            type="button"
                            onClick={() => setVisibleLimit(visibleGames.length)}
                            className="px-3 py-1.5 rounded-borderRoundness bg-backgroundBoxBox text-xs font-bold text-foregroundGrey hover:bg-backgroundBoxBoxHover hover:text-foregroundHighlighted transition-colors"
                        >
                            Show all {visibleGames.length}
                        </button>
                    </div>
                ) : ""}
                <p className="text-[11px] text-foregroundGrey leading-snug">
                    Accuracy confidence: Low, Medium or High. It comes from rated moves, scan depth and how many of your moves were checked again with a larger search.
                </p>
            </div>

            <div id="methodology" className="scroll-mt-4">
                <RatingMethodology
                    username={username}
                    skillBandId={summary.skill.games > 0 ? summary.skill.level.id : undefined}
                    showSkillStudy
                />
            </div>

            {skipped > 0 ? (
                <div className="bg-backgroundBox rounded-borderRoundness p-3 flex flex-col gap-2">
                    <div className="flex flex-row flex-wrap items-center justify-between gap-2">
                        <p className="text-xs text-foregroundGrey">
                            {skipped} {skipped === 1 ? "game was" : "games were"} skipped because the game could not be read. Saved games will not be scanned again.
                        </p>
                        <button
                            type="button"
                            onClick={onRetrySkipped}
                            className="px-3 py-1.5 rounded-borderRoundness bg-backgroundBoxBox text-xs font-bold text-foregroundGrey hover:bg-backgroundBoxBoxHover hover:text-foregroundHighlighted transition-colors"
                        >
                            Retry skipped games
                        </button>
                    </div>
                    {skippedDetails?.length ? (
                        <ul className="text-xs text-foregroundGrey flex flex-col gap-1">
                            {skippedDetails.slice(0, 5).map(game => (
                                <li key={game.url} className="flex flex-row flex-wrap gap-x-2">
                                    <a className="font-bold text-backgroundBoxBoxHighlightedHover hover:underline" href={game.url} target="_blank" rel="noreferrer">vs {game.opponent} ↗</a>
                                    <span>{game.reason}</span>
                                </li>
                            ))}
                            {skippedDetails.length > 5 ? <li>and {skippedDetails.length - 5} more.</li> : ""}
                        </ul>
                    ) : ""}
                </div>
            ) : ""}
        </div>
    )
}
