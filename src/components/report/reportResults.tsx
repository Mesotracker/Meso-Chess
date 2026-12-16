import Link from "next/link"
import { MIN_RATED_MOVES } from "@/engine/accuracy"
import type { ReportGame, ReportSummary } from "@/engine/playerReport"
import { REPORT_PHASES } from "@/engine/playerReport"
import RatingSVG from "../svg/rating"
import RatingMethodology from "./ratingMethodology"
import MovePie from "./movePie"
import ReportTrend from "./reportTrend"
import FideEloChart from "./fideEloChart"
import StrengthRadar from "./strengthRadar"
import { capitalize, formatReportDate, formatReportWindow } from "./format"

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
    username: string,
    rangeLabel: string,
    sliceLabel: string | null,
    depth: number,
    skipped: number,
    onShowRange: () => void,
}) {
    const { summary, username, rangeLabel, sliceLabel, depth, skipped, onShowRange } = props
    const { bestGame, record } = summary

    // Send the exact span of the analyzed games to the puzzle builder, so its
    // sample comes from this report window instead of the newest games.
    const windowStart = summary.games.length ? Math.min(...summary.games.map(game => game.endTime)) : 0
    const windowEnd = summary.games.length ? Math.max(...summary.games.map(game => game.endTime)) + 1 : 0
    const puzzleLabel = windowStart ? formatReportWindow(windowStart, windowEnd) : ""
    const puzzleHref = `/puzzles?username=${encodeURIComponent(username)}&start=${windowStart}&end=${windowEnd}&depth=${depth}&label=${encodeURIComponent(puzzleLabel)}`

    const phasesWithElo = REPORT_PHASES
        .map(phase => ({ ...phase, entry: summary.phases[phase.id] }))
        .filter(phase => phase.entry.elo !== null)
    const rankedPhases = phasesWithElo.slice().sort((a, b) => (b.entry.elo ?? 0) - (a.entry.elo ?? 0))
    const strongest = rankedPhases[0] ?? null
    const weakest = rankedPhases.length > 1 ? rankedPhases[rankedPhases.length - 1] : null

    return (
        <div className="flex flex-col gap-4">
            <div className="flex flex-row flex-wrap justify-between items-end gap-2">
                <div className="min-w-0">
                    <h2 className="text-2xl font-extrabold text-foreground break-words">{username}</h2>
                    <p className="text-sm text-foregroundGrey">
                        {sliceLabel
                            ? `${sliceLabel} · ${summary.games.length} standard ${summary.games.length === 1 ? "game" : "games"} analyzed`
                            : `${rangeLabel} · ${summary.games.length} standard ${summary.games.length === 1 ? "game" : "games"} scanned`}
                        {` · depth ${depth}`}
                    </p>
                </div>
                <div className="flex flex-row flex-wrap items-center gap-3">
                    {sliceLabel ? (
                        <button type="button" onClick={onShowRange} className="text-sm font-bold text-backgroundBoxBoxHighlightedHover hover:underline">← Back to {rangeLabel}</button>
                    ) : ""}
                    {windowStart ? (
                        <Link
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

            <div className="grid grid-cols-2 vertical:grid-cols-4 gap-3">
                <StatCard
                    label="Estimated playing Elo"
                    value={summary.estimatedElo ?? "—"}
                    detail={summary.estimatedElo === null ? "Not enough ratable games" : `Median of ${summary.ratedGames} rated ${summary.ratedGames === 1 ? "game" : "games"}`}
                    highlight
                />
                <StatCard
                    label="Average accuracy"
                    value={summary.averageAccuracy === null ? "—" : `${summary.averageAccuracy.toFixed(1)}%`}
                    detail={summary.averageAccuracy === null ? "Not enough ratable games" : `Across ${summary.totalRatedMoves} rated moves`}
                />
                <StatCard
                    label="Brilliant moves"
                    value={summary.totalBrilliants}
                    detail={summary.totalBrilliants ? `Across ${summary.gamesWithBrilliants} ${summary.gamesWithBrilliants === 1 ? "game" : "games"}` : "None found in this range"}
                />
                <StatCard
                    label="Games scanned"
                    value={summary.games.length}
                    detail={`${record.wins}W · ${record.draws}D · ${record.losses}L`}
                />
            </div>

            <div className="bg-backgroundBox rounded-borderRoundness p-4 flex flex-col gap-3">
                <div className="flex flex-row flex-wrap justify-between items-baseline gap-1">
                    <h2 className="font-extrabold text-lg text-foreground">Phase ratings</h2>
                    <span className="text-xs text-foregroundGrey">Estimated Elo in each part of the game</span>
                </div>

                <div className="grid grid-cols-1 vertical:grid-cols-3 gap-3">
                    {REPORT_PHASES.map(phase => {
                        const entry = summary.phases[phase.id]
                        const best = phasesWithElo.length > 1 && strongest?.id === phase.id

                        return (
                            <div key={phase.id} className="bg-backgroundBoxBox rounded-borderRoundness p-3 flex flex-col gap-2 min-w-0">
                                <div className="flex flex-row items-center justify-between gap-2">
                                    <span className="text-xs uppercase tracking-wide font-bold text-foregroundGrey">{phase.label}</span>
                                    {best ? <span className="text-[10px] uppercase tracking-wide font-extrabold text-backgroundBoxBoxHighlightedHover">Strongest</span> : ""}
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
                                <div className="relative h-1.5 w-full rounded-full bg-backgroundBoxDarker">
                                    <div className="h-full rounded-full bg-backgroundBoxBoxHighlighted" style={{ width: `${Math.min(100, ((entry.elo ?? 0) / 3000) * 100)}%` }} />
                                    {summary.estimatedElo !== null ? (
                                        <span
                                            className="absolute -top-0.5 h-2.5 w-[2px] rounded-full bg-foreground"
                                            style={{ left: `${Math.min(99, (summary.estimatedElo / 3000) * 100)}%` }}
                                            title={`Overall ${summary.estimatedElo} Elo`}
                                        />
                                    ) : ""}
                                </div>
                                <div className="flex flex-row flex-wrap gap-x-2 gap-y-0.5 text-[11px] text-foregroundGrey">
                                    <span>{entry.games} {entry.games === 1 ? "game" : "games"}</span>
                                    <span>{entry.mistakes} {entry.mistakes === 1 ? "mistake" : "mistakes"}</span>
                                    <span>{entry.blunders} {entry.blunders === 1 ? "blunder" : "blunders"}</span>
                                </div>
                            </div>
                        )
                    })}
                </div>

                <div className="flex flex-row flex-wrap justify-between gap-2 text-xs text-foregroundGrey">
                    <span>
                        {strongest && weakest ? (
                            <>
                                Strongest: <span className="font-bold text-foreground">{strongest.label}</span>
                                {summary.estimatedElo !== null && strongest.entry.elo !== null ? ` (${strongest.entry.elo >= summary.estimatedElo ? "+" : ""}${strongest.entry.elo - summary.estimatedElo} vs overall)` : ""}
                                {" · "}Weakest: <span className="font-bold text-foreground">{weakest.label}</span>
                                {summary.estimatedElo !== null && weakest.entry.elo !== null ? ` (${weakest.entry.elo >= summary.estimatedElo ? "+" : ""}${weakest.entry.elo - summary.estimatedElo} vs overall)` : ""}
                            </>
                        ) : "Play games with 3+ rated moves in at least two phases to compare them."}
                    </span>
                    <span>Bars scaled 0–3000 Elo · marker is the overall rating · short phases, especially the endgame, stay conservative</span>
                </div>
            </div>

            {summary.timeClasses.length ? (
                <div className="bg-backgroundBox rounded-borderRoundness p-4 flex flex-col gap-2">
                    <div className="flex flex-row flex-wrap justify-between items-baseline gap-1">
                        <h2 className="font-extrabold text-lg text-foreground">Time classes</h2>
                        <span className="text-xs text-foregroundGrey">Accuracy and rating by game speed</span>
                    </div>
                    <div className="grid grid-cols-2 vertical:grid-cols-4 gap-2">
                        {summary.timeClasses.map(entry => (
                            <div key={entry.timeClass} className="bg-backgroundBoxBox rounded-borderRoundness px-3 py-2 flex flex-col gap-0.5 min-w-0">
                                <span className="text-xs uppercase tracking-wide font-bold text-foregroundGrey truncate">{capitalize(entry.timeClass)}</span>
                                <span className="text-xl font-extrabold leading-none text-foreground">
                                    {entry.elo ?? "—"}{entry.elo !== null ? <span className="text-xs font-bold text-foregroundGrey"> Elo</span> : ""}
                                </span>
                                <span className="text-[11px] text-foregroundGrey truncate">
                                    {entry.accuracy === null ? "—" : `${entry.accuracy.toFixed(1)}%`} · {entry.games} {entry.games === 1 ? "game" : "games"}
                                </span>
                            </div>
                        ))}
                    </div>
                </div>
            ) : ""}

            <div className="grid grid-cols-1 vertical:grid-cols-2 gap-3">
                <ReportTrend games={summary.trend} />
                <FideEloChart games={summary.games} />
            </div>

            <div className="grid grid-cols-1 vertical:grid-cols-2 gap-3">
                <MovePie counts={summary.moveCounts} games={summary.games.length} />
                <StrengthRadar summary={summary} />
            </div>

            <div className="grid grid-cols-1 vertical:grid-cols-3 gap-3">
                <div className="vertical:col-span-2 bg-backgroundBox rounded-borderRoundness p-4 flex flex-col gap-3">
                    <div className="flex flex-row flex-wrap justify-between items-baseline gap-1">
                        <h2 className="font-extrabold text-lg text-foreground">Best game</h2>
                        <span className="text-xs text-foregroundGrey">Highest quick-scan rating</span>
                    </div>
                    {bestGame ? (
                        <div className="flex flex-row flex-wrap items-center gap-4">
                            <div title="Estimated game rating" className="text-4xl font-extrabold text-backgroundBoxBoxHighlightedHover leading-none">{bestGame.elo ?? "—"}</div>
                            <div className="flex-1 min-w-[180px] flex flex-col gap-1">
                                <span className="font-bold text-foreground">vs {bestGame.opponent}{bestGame.opponentRating ? ` (${bestGame.opponentRating})` : ""}</span>
                                <span className="text-sm text-foregroundGrey">{formatReportDate(bestGame.endTime)} · {capitalize(bestGame.timeClass)} · {bestGame.color === "w" ? "White" : "Black"} · {resultLabel(bestGame.result)}</span>
                                <span className="text-sm text-foregroundGrey">
                                    {accuracyText(bestGame.accuracy)} accuracy · {bestGame.ratedMoves} rated moves
                                    {bestGame.brilliants.total ? ` · ${bestGame.brilliants.total} brilliant${bestGame.brilliants.total === 1 ? "" : "s"}` : ""}
                                </span>
                            </div>
                            <a className="text-sm font-bold text-backgroundBoxBoxHighlightedHover hover:underline" href={bestGame.url} target="_blank" rel="noreferrer">View game ↗</a>
                        </div>
                    ) : (
                        <p className="text-sm text-foregroundGrey">No game in this range had enough moves to rate.</p>
                    )}
                </div>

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

            <div className="bg-backgroundBox rounded-borderRoundness p-4 flex flex-col gap-2">
                <div className="flex flex-row flex-wrap justify-between items-baseline gap-1">
                    <h2 className="font-extrabold text-lg text-foreground">Scanned games</h2>
                    <span className="text-xs text-foregroundGrey">Newest first</span>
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
                                <th className="py-2 px-2 font-bold text-right">Rating</th>
                                <th className="py-2 pl-2 pr-3 font-bold text-right">Brilliants</th>
                            </tr>
                        </thead>
                        <tbody>
                            {summary.games.map(game => (
                                <tr key={game.url} className="border-t border-neutral-700 hover:bg-backgroundBoxHover transition-colors">
                                    <td className="py-2 pl-3 pr-2 whitespace-nowrap text-foregroundGrey">{formatReportDate(game.endTime)}</td>
                                    <td className="py-2 px-2 min-w-[140px]">
                                        <a className="flex flex-row items-center gap-2 font-bold hover:text-foregroundHighlighted" href={game.url} target="_blank" rel="noreferrer" title={`Open ${game.opponent}'s game on Chess.com`}>
                                            <span className={`h-3 w-3 min-w-[12px] rounded-borderRoundness ${game.color === "w" ? "bg-evaluationBarWhite" : "bg-evaluationBarBlack border border-neutral-500"}`} />
                                            <span className="truncate max-w-[180px]">{game.opponent}</span>
                                        </a>
                                    </td>
                                    <td className="py-2 px-2">
                                        <span className={`inline-block px-2 py-0.5 rounded-borderRoundness text-xs font-extrabold ${resultClass(game.result)}`}>{resultLabel(game.result)}</span>
                                    </td>
                                    <td className="py-2 px-2 text-right font-bold whitespace-nowrap text-foregroundGrey" title={phaseTooltip(game)}>{phaseAccuracy(game)}</td>
                                    <td className="py-2 px-2 text-right font-bold" title={`${game.ratedMoves} rated moves`}>{accuracyText(game.accuracy)}</td>
                                    <td className="py-2 px-2 text-right font-bold">{game.elo ?? "—"}</td>
                                    <td className={`py-2 pl-2 pr-3 text-right font-bold ${game.brilliants.total ? "text-highlightGenius" : "text-foregroundGrey"}`}>{game.brilliants.total || "—"}</td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            </div>

            <RatingMethodology username={username} />

            {skipped > 0 ? (
                <p className="text-xs text-foregroundGrey">{skipped} {skipped === 1 ? "game was" : "games were"} skipped because the game could not be read.</p>
            ) : ""}
        </div>
    )
}
