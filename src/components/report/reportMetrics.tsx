import type { ReportSummary, ReportTermination } from "@/engine/playerReport"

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

const END_REASONS: { id: ReportTermination, label: string }[] = [
    { id: "checkmate", label: "Checkmate" },
    { id: "time", label: "Time" },
    { id: "resign", label: "Resign" },
    { id: "other", label: "Other" },
]

function EndReasonColumn(props: { title: string, total: number, counts: Record<ReportTermination, number>, barClass: string }) {
    return (
        <div className="bg-backgroundBoxBox rounded-borderRoundness p-3 flex flex-col gap-2 min-w-0">
            <div className="flex flex-row items-baseline justify-between gap-2">
                <span className="text-xs uppercase tracking-wide font-bold text-foregroundGrey">{props.title}</span>
                <span className="text-xs font-bold text-foregroundGrey">{props.total} {props.total === 1 ? "game" : "games"}</span>
            </div>
            {END_REASONS.map(reason => {
                const count = props.counts[reason.id]
                const share = props.total > 0 ? count / props.total : null

                return (
                    <div key={reason.id} className="flex flex-col gap-1">
                        <div className="flex flex-row items-baseline justify-between gap-2">
                            <span className="text-sm font-bold text-foreground">{reason.label}</span>
                            <span className="text-sm font-extrabold text-foreground">
                                {count}
                                <span className="text-xs font-bold text-foregroundGrey"> · {percent(share)}</span>
                            </span>
                        </div>
                        <div className="h-1.5 w-full rounded-full bg-backgroundBox overflow-hidden">
                            <span className={`block h-full ${props.barClass}`} style={{ width: `${share === null ? 0 : share * 100}%` }} />
                        </div>
                    </div>
                )
            })}
        </div>
    )
}

export default function ReportMetrics(props: { summary: ReportSummary }) {
    const { summary } = props
    const { results, activity } = summary

    return (
        <div className="flex flex-col gap-3">
            <div className="grid grid-cols-1 vertical:grid-cols-2 gap-3">
            <div className="bg-backgroundBox rounded-borderRoundness p-4 flex flex-col gap-3 min-w-0">
                <div className="flex flex-row flex-wrap justify-between items-baseline gap-1">
                    <h2 className="font-extrabold text-lg text-foreground">Results and expectation</h2>
                    <span className="text-xs text-foregroundGrey">Rated games against opponent ratings</span>
                </div>

                <div className="grid grid-cols-1 navTop:grid-cols-3 gap-2">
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
                        label="Activity"
                        value={activity.gamesPerWeek === null ? "—" : `${activity.gamesPerWeek.toFixed(1)}`}
                        detail={`Games per week · ${activity.activeDays} active ${activity.activeDays === 1 ? "day" : "days"}${activity.currentWinStreak > 0 ? ` · ${activity.currentWinStreak} win streak` : ""}`}
                    />
                </div>
            </div>

            <div className="bg-backgroundBox rounded-borderRoundness p-4 flex flex-col gap-3 min-w-0">
                <div className="flex flex-row flex-wrap justify-between items-baseline gap-1">
                    <h2 className="font-extrabold text-lg text-foreground">Accuracy detail</h2>
                    <span className="text-xs text-foregroundGrey">How clean the moves are</span>
                </div>

                <div className="grid grid-cols-2 gap-2">
                    <Metric
                        label="ACPL"
                        value={summary.acpl === null ? "—" : summary.acpl.toFixed(0)}
                        detail="Average centipawn loss on rated moves"
                    />
                    <Metric
                        label="Errors per 100 moves"
                        value={summary.errorRate === null ? "—" : summary.errorRate.toFixed(1)}
                        detail="Mistakes, blunders and critical moves per 100 rated moves"
                    />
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
            </div>

            <div className="bg-backgroundBox rounded-borderRoundness p-4 flex flex-col gap-3 min-w-0">
                <div className="flex flex-row flex-wrap justify-between items-baseline gap-1">
                    <h2 className="font-extrabold text-lg text-foreground">How games end</h2>
                    <span className="text-xs text-foregroundGrey">Wins and losses by checkmate, time and resignation</span>
                </div>
                <div className="grid grid-cols-1 navTop:grid-cols-2 gap-3">
                    <EndReasonColumn title="Wins" total={summary.record.wins} counts={summary.endReasons.wins} barClass="bg-winGreen" />
                    <EndReasonColumn title="Losses" total={summary.record.losses} counts={summary.endReasons.losses} barClass="bg-lossRed" />
                </div>
            </div>
        </div>
    )
}
