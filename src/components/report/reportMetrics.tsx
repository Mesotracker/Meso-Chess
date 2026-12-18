import { MIN_RATED_MOVES } from "@/engine/accuracy"
import { MIN_CONFIDENT_GAMES } from "@/engine/openings"
import type { ReportSummary } from "@/engine/playerReport"

function percent(value: number | null, digits = 0) {
    return value === null ? "—" : `${(value * 100).toFixed(digits)}%`
}

function signed(value: number, digits = 0) {
    const rounded = Number(value.toFixed(digits))
    return `${rounded >= 0 ? "+" : ""}${rounded}`
}

function Metric(props: { label: string, value: React.ReactNode, detail: string }) {
    return (
        <div className="bg-backgroundBoxBox rounded-borderRoundness p-3 flex flex-col gap-1 min-w-0">
            <span className="text-[11px] uppercase tracking-wide font-bold text-foregroundGrey">{props.label}</span>
            <span className="text-2xl font-extrabold leading-none text-foreground">{props.value}</span>
            <span className="text-xs text-foregroundGrey leading-snug">{props.detail}</span>
        </div>
    )
}

function StateRow(props: { label: string, accuracy: number | null, moves: number }) {
    return (
        <div className="flex flex-row items-center justify-between gap-2 bg-backgroundBoxBox rounded-borderRoundness px-3 py-2">
            <span className="text-xs font-bold text-foregroundGrey">{props.label}</span>
            <div className="text-right">
                <span className="text-sm font-extrabold text-foreground">
                    {props.moves < MIN_RATED_MOVES ? "—" : props.accuracy === null ? "—" : `${props.accuracy.toFixed(1)}%`}
                </span>
                <span className="block text-[11px] text-foregroundGrey">
                    {props.moves} rated {props.moves === 1 ? "move" : "moves"}
                </span>
            </div>
        </div>
    )
}

export default function ReportMetrics(props: { summary: ReportSummary }) {
    const { summary } = props
    const { results, state, colorSplit, activity, consistency } = summary
    const colorEntries = [
        { id: "w", label: "As White", entry: colorSplit.w },
        { id: "b", label: "As Black", entry: colorSplit.b },
    ]
    const openingSample = summary.openings.filter(entry => entry.games >= MIN_CONFIDENT_GAMES)

    return (
        <>
            <div className="bg-backgroundBox rounded-borderRoundness p-4 flex flex-col gap-3">
                <div className="flex flex-row flex-wrap justify-between items-baseline gap-1">
                    <h2 className="font-extrabold text-lg text-foreground">Results and expectation</h2>
                    <span className="text-xs text-foregroundGrey">Rated games against opponent ratings</span>
                </div>

                <div className="grid grid-cols-1 navTop:grid-cols-2 vertical:grid-cols-4 gap-2">
                    <Metric
                        label="Performance rating"
                        value={results.performance ?? "—"}
                        detail={results.performance === null
                            ? results.games < 5 ? `Needs at least 5 rated games (has ${results.games})` : "Not enough rated games"
                            : `${percent(results.score)} score vs average ${results.averageOpponent} over ${results.games} rated ${results.games === 1 ? "game" : "games"}`}
                    />
                    <Metric
                        label="Score vs expectation"
                        value={results.diff === null ? "—" : `${signed(results.diff, 2)} pts`}
                        detail={results.diff === null
                            ? "Pre-game ratings are missing"
                            : `Scored ${results.actualPoints?.toFixed(1)} vs ${results.expectedPoints?.toFixed(1)} expected over ${results.expectationGames} ${results.expectationGames === 1 ? "game" : "games"}`}
                    />
                    <Metric
                        label="Rating consistency"
                        value={consistency.eloStdDev === null ? "—" : `±${Math.round(consistency.eloStdDev)}`}
                        detail={consistency.eloStdDev === null
                            ? "Needs at least 2 rated games"
                            : `Game rating spread · accuracy spread ${consistency.accuracyStdDev === null ? "—" : `±${consistency.accuracyStdDev.toFixed(1)}%`}`}
                    />
                    <Metric
                        label="Activity"
                        value={activity.gamesPerWeek === null ? "—" : `${activity.gamesPerWeek.toFixed(1)}`}
                        detail={`Games per week · ${activity.activeDays} active ${activity.activeDays === 1 ? "day" : "days"}${activity.currentWinStreak > 0 ? ` · ${activity.currentWinStreak} win streak` : ""}${activity.longestWinStreak > 0 ? ` · best ${activity.longestWinStreak}` : ""}`}
                    />
                </div>
            </div>

            <div className="grid grid-cols-1 vertical:grid-cols-2 gap-3">
                <div className="bg-backgroundBox rounded-borderRoundness p-4 flex flex-col gap-3 min-w-0">
                    <div className="flex flex-row flex-wrap justify-between items-baseline gap-1">
                        <h2 className="font-extrabold text-lg text-foreground">Accuracy detail</h2>
                        <span className="text-xs text-foregroundGrey">How clean the moves are</span>
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                        <Metric
                            label="ACPL"
                            value={summary.acpl === null ? "—" : summary.acpl.toFixed(0)}
                            detail="Average centipawn loss (hundredths of a pawn) on rated moves"
                        />
                        <Metric
                            label="Errors per 100 moves"
                            value={summary.errorRate === null ? "—" : summary.errorRate.toFixed(1)}
                            detail="Mistakes, blunders and critical moves per 100 rated moves"
                        />
                    </div>

                    <div className="flex flex-col gap-2">
                        <span className="text-[11px] uppercase tracking-wide font-bold text-foregroundGrey">Accuracy by game state</span>
                        <div className="grid grid-cols-1 navTop:grid-cols-3 gap-2">
                            <StateRow label="Ahead" accuracy={state.ahead.accuracy} moves={state.ahead.moves} />
                            <StateRow label="Equal" accuracy={state.equal.accuracy} moves={state.equal.moves} />
                            <StateRow label="Behind" accuracy={state.behind.accuracy} moves={state.behind.moves} />
                        </div>
                        <span className="text-[11px] text-foregroundGrey leading-snug">
                            A move counts as ahead or behind when the player&apos;s win chance before the move is above 65% or below 35%.
                        </span>
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                        <Metric
                            label="Conversion"
                            value={summary.conversion.rate === null ? "—" : percent(summary.conversion.rate)}
                            detail={summary.conversion.opportunities
                                ? `${summary.conversion.converted} wins from ${summary.conversion.opportunities} winning ${summary.conversion.opportunities === 1 ? "position" : "positions"}`
                                : "No game reached a 75% win chance"}
                        />
                        <Metric
                            label="Comeback"
                            value={summary.comeback.rate === null ? "—" : percent(summary.comeback.rate)}
                            detail={summary.comeback.opportunities
                                ? `${summary.comeback.points.toFixed(1)} of ${summary.comeback.opportunities} points from losing positions`
                                : "No game dropped below a 25% win chance"}
                        />
                    </div>
                </div>

                <div className="bg-backgroundBox rounded-borderRoundness p-4 flex flex-col gap-3 min-w-0">
                    <div className="flex flex-row flex-wrap justify-between items-baseline gap-1">
                        <h2 className="font-extrabold text-lg text-foreground">Colors and opponents</h2>
                        <span className="text-xs text-foregroundGrey">Where the points come from</span>
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                        {colorEntries.map(({ id, label, entry }) => (
                            <div key={id} className="bg-backgroundBoxBox rounded-borderRoundness p-3 flex flex-col gap-1 min-w-0">
                                <span className="text-[11px] uppercase tracking-wide font-bold text-foregroundGrey">{label}</span>
                                <span className="text-2xl font-extrabold leading-none text-foreground">{percent(entry.score)}</span>
                                <span className="text-xs text-foregroundGrey">
                                    {entry.games} {entry.games === 1 ? "game" : "games"} · {entry.wins}W {entry.draws}D {entry.losses}L
                                </span>
                                <span className="text-xs text-foregroundGrey">
                                    {entry.accuracy === null ? "No accuracy" : `${entry.accuracy.toFixed(1)}% accuracy`}
                                    {entry.elo !== null ? ` · ${entry.elo} Elo` : ""}
                                </span>
                            </div>
                        ))}
                    </div>

                    {summary.opponentBands.length ? (
                        <div className="flex flex-col gap-1.5">
                            <span className="text-[11px] uppercase tracking-wide font-bold text-foregroundGrey">Score by opponent rating</span>
                            {summary.opponentBands.map(band => (
                                <div key={band.id} className="flex flex-row flex-wrap items-center justify-between gap-x-3 gap-y-0.5 bg-backgroundBoxBox rounded-borderRoundness px-3 py-2 text-xs">
                                    <span className="font-bold text-foreground">{band.label}</span>
                                    <span className="text-foregroundGrey">
                                        {band.games} {band.games === 1 ? "game" : "games"} · score <span className="font-bold text-foreground">{percent(band.score)}</span>
                                        {band.accuracy !== null ? ` · ${band.accuracy.toFixed(1)}% accuracy` : ""}
                                        {band.elo !== null ? ` · ${band.elo} Elo` : ""}
                                    </span>
                                </div>
                            ))}
                        </div>
                    ) : (
                        <p className="text-xs text-foregroundGrey">Opponent rating bands need games with both player and opponent ratings.</p>
                    )}
                </div>
            </div>

            {openingSample.length ? (
                <div className="bg-backgroundBox rounded-borderRoundness p-4 flex flex-col gap-3">
                    <div className="flex flex-row flex-wrap justify-between items-baseline gap-1">
                        <h2 className="font-extrabold text-lg text-foreground">Opening results</h2>
                        <span className="text-xs text-foregroundGrey">Lines with at least {MIN_CONFIDENT_GAMES} games · opening phase errors</span>
                    </div>
                    <div className="grid grid-cols-1 vertical:grid-cols-2 gap-2">
                        {openingSample.slice(0, 6).map(entry => (
                            <div key={entry.name} className="bg-backgroundBoxBox rounded-borderRoundness px-3 py-2 flex flex-col gap-0.5 min-w-0">
                                <div className="flex flex-row flex-wrap items-baseline justify-between gap-2">
                                    <span className="font-bold text-sm text-foreground break-words min-w-0">{entry.name}</span>
                                    <span className="text-sm font-extrabold text-foreground whitespace-nowrap">{percent(entry.score)}</span>
                                </div>
                                <span className="text-[11px] text-foregroundGrey">
                                    {entry.games} {entry.games === 1 ? "game" : "games"} · {entry.wins}W {entry.draws}D {entry.losses}L
                                    {entry.accuracy !== null ? ` · ${entry.accuracy.toFixed(1)}% opening accuracy` : ""}
                                    {` · ${entry.openingMistakes} ${entry.openingMistakes === 1 ? "mistake" : "mistakes"} · ${entry.openingBlunders} ${entry.openingBlunders === 1 ? "blunder" : "blunders"}`}
                                </span>
                            </div>
                        ))}
                    </div>
                </div>
            ) : ""}
        </>
    )
}
