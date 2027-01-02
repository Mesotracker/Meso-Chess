import Link from "next/link"
import { RATING_META } from "@/engine/ratings"
import type { DiagnosticReport, DiagnosticSkill } from "@/engine/diagnosticBot"

function signed(value: number, digits = 1) {
    const rounded = Number(value.toFixed(digits))
    return `${rounded >= 0 ? "+" : ""}${rounded}`
}

function scoreTone(score: number | null) {
    if (score === null) return { text: "text-foregroundGrey", bar: "bg-foregroundGrey" }
    if (score >= 75) return { text: "text-winGreen", bar: "bg-winGreen" }
    if (score >= 60) return { text: "text-highlightInaccuracy", bar: "bg-highlightInaccuracy" }
    return { text: "text-lossRed", bar: "bg-lossRed" }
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

function SkillLine(props: { skill: DiagnosticSkill }) {
    const { skill } = props
    const tone = scoreTone(skill.score)

    return (
        <div className="bg-backgroundBoxBox rounded-borderRoundness p-2.5 flex flex-col gap-1 min-w-0">
            <div className="flex flex-row items-baseline justify-between gap-2">
                <span className="font-bold text-sm text-foreground">{skill.label}</span>
                <span className={`text-sm font-extrabold whitespace-nowrap ${tone.text}`}>
                    {skill.score === null ? "Not tested" : `${skill.score}/100`}
                </span>
            </div>
            <div className="h-2 w-full rounded-full bg-backgroundBox overflow-hidden">
                <span className={`block h-full ${tone.bar}`} style={{ width: `${skill.score ?? 0}%` }} />
            </div>
            <span className="text-xs text-foregroundGrey leading-snug">{skill.detail}</span>
        </div>
    )
}

const MOVE_SCORES: { id: string, label: string, className: string }[] = [
    { id: "best", label: "Best", className: RATING_META.best.textClass },
    { id: "excellent", label: "Excellent", className: RATING_META.excellent.textClass },
    { id: "good", label: "Good", className: RATING_META.good.textClass },
    { id: "inaccuracy", label: "Inaccuracy", className: RATING_META.inaccuracy.textClass },
    { id: "mistake", label: "Mistake", className: RATING_META.mistake.textClass },
    { id: "blunder", label: "Blunder", className: RATING_META.blunder.textClass },
]

export default function DiagnosticReportView(props: { report: DiagnosticReport }) {
    const { report } = props
    const accuracyDetail = report.accuracy !== null && report.typicalAccuracy !== null && report.gameRating !== null
        ? `Typical at ${report.gameRating} Elo: ${report.typicalAccuracy.toFixed(1)}% (${signed(report.accuracy - report.typicalAccuracy)} pts)`
        : "Needs at least 3 rated moves"

    return (
        <section className="flex flex-col gap-3" aria-label="Game diagnosis">
            <div className="bg-backgroundBox rounded-borderRoundness p-4 flex flex-col gap-2">
                <div className="flex flex-row flex-wrap justify-between items-baseline gap-2">
                    <h2 className="font-extrabold text-xl text-foreground">Game diagnosis</h2>
                    <span className="text-xs text-foregroundGrey">Engine read of your moves in this game</span>
                </div>
                <p className="text-sm text-foreground break-words">{report.summary}</p>
                {!report.hasEnoughMoves ? (
                    <p className="text-xs text-foregroundGrey">A full skill map needs at least 3 rated moves. The bot can play another game when you are ready.</p>
                ) : null}
            </div>

            <div className="bg-backgroundBox rounded-borderRoundness p-4 flex flex-col gap-3 min-w-0">
                <h2 className="font-extrabold text-lg text-foreground">Scores and level</h2>
                <div className="grid grid-cols-2 vertical:grid-cols-4 gap-2">
                    <Metric
                        label="Accuracy"
                        value={report.accuracy === null ? "—" : `${report.accuracy.toFixed(1)}%`}
                        detail={accuracyDetail}
                    />
                    <Metric
                        label="Estimated rating"
                        value={report.gameRating === null ? "—" : report.gameRating}
                        detail="Accuracy-based estimate; starts near 1000 and firms up slowly with more moves"
                    />
                    <Metric
                        label="Level"
                        value={report.level ?? "—"}
                        detail={report.level ? "Skill band mapped from your estimated rating" : "Play at least 3 rated moves"}
                    />
                    <Metric
                        label="Avg. centipawn loss"
                        value={report.acpl === null ? "—" : report.acpl.toFixed(0)}
                        detail="Average value lost per rated move. Lower is better."
                    />
                </div>

                <div className="flex flex-col gap-2">
                    <div className="flex flex-row flex-wrap justify-between items-baseline gap-1">
                        <span className="text-xs uppercase tracking-wide font-bold text-foregroundGrey">Move scores</span>
                        <span className="text-xs text-foregroundGrey">{report.ratedMoves} rated {report.ratedMoves === 1 ? "move" : "moves"}</span>
                    </div>
                    <div className="flex flex-row flex-wrap gap-2">
                        {MOVE_SCORES.map(row => (
                            <span key={row.id} className="bg-backgroundBoxBox rounded-borderRoundness px-2.5 py-1.5 flex flex-row items-baseline gap-1.5">
                                <span className={`text-xs font-bold ${row.className}`}>{row.label}</span>
                                <span className="text-sm font-extrabold text-foreground">{report.moveCounts[row.id] ?? 0}</span>
                            </span>
                        ))}
                    </div>
                </div>
            </div>

            <div className="grid grid-cols-1 vertical:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] gap-3 items-start">
                <div className="bg-backgroundBox rounded-borderRoundness p-4 flex flex-col gap-3 min-w-0">
                    <div className="flex flex-row flex-wrap justify-between items-baseline gap-1">
                        <h2 className="font-extrabold text-lg text-foreground">Skill map</h2>
                        <span className="text-xs text-foregroundGrey">0–100 · from this game</span>
                    </div>
                    <div className="grid grid-cols-1 gap-2">
                        {report.skills.map(skill => <SkillLine key={skill.id} skill={skill} />)}
                    </div>
                    <p className="text-[11px] text-foregroundGrey leading-snug">
                        Opening and endgame scores use accuracy in those phases. Calculation uses average centipawn loss. Defense and finishing need at least 3 moves while clearly behind or ahead. Consistency is the share of rated moves that were good or better.
                    </p>
                </div>

                <div className="flex flex-col gap-3 min-w-0">
                    <div className="bg-backgroundBox rounded-borderRoundness p-4 flex flex-col gap-2 min-w-0">
                        <h2 className="font-extrabold text-lg text-foreground">Strengths</h2>
                        {report.strengths.length ? report.strengths.map(skill => (
                            <div key={skill.id} className="bg-backgroundBoxBox rounded-borderRoundness p-2.5 flex flex-col gap-1">
                                <div className="flex flex-row items-baseline justify-between gap-2">
                                    <span className="font-bold text-sm text-foreground">{skill.label}</span>
                                    <span className="text-xs font-bold text-winGreen">{skill.score}/100</span>
                                </div>
                                <span className="text-xs text-foregroundGrey leading-snug">{skill.detail}</span>
                            </div>
                        )) : (
                            <p className="text-sm text-foregroundGrey">No clear strength yet. Play more rated moves to find your best area.</p>
                        )}
                    </div>

                    <div className="bg-backgroundBox rounded-borderRoundness p-4 flex flex-col gap-2 min-w-0">
                        <h2 className="font-extrabold text-lg text-foreground">Weaknesses</h2>
                        {report.weaknesses.length ? report.weaknesses.map(skill => (
                            <div key={skill.id} className="bg-backgroundBoxBox rounded-borderRoundness p-2.5 flex flex-col gap-1">
                                <div className="flex flex-row items-baseline justify-between gap-2">
                                    <span className="font-bold text-sm text-foreground">{skill.label}</span>
                                    <span className={`text-xs font-bold ${scoreTone(skill.score).text}`}>{skill.score === null ? "Not tested" : `${skill.score}/100`}</span>
                                </div>
                                <span className="text-xs text-foregroundGrey leading-snug">{skill.detail}</span>
                            </div>
                        )) : (
                            <p className="text-sm text-foregroundGrey">No clear weakness in this game. All scored areas are solid.</p>
                        )}
                    </div>
                </div>
            </div>

            <div className="bg-backgroundBox rounded-borderRoundness p-4 flex flex-col gap-3 min-w-0">
                <div className="flex flex-row flex-wrap justify-between items-baseline gap-1">
                    <h2 className="font-extrabold text-lg text-foreground">What to work on</h2>
                    <span className="text-xs text-foregroundGrey">Based on the lowest scores and this game&apos;s moves</span>
                </div>
                {report.focus.length ? (
                    <div className="flex flex-col gap-2">
                        {report.focus.map((skill, index) => (
                            <div key={skill.id} className="bg-backgroundBoxBox rounded-borderRoundness p-3 flex flex-row gap-3 items-start">
                                <span className="h-6 w-6 shrink-0 rounded-full bg-backgroundBoxDarker text-foreground text-xs font-extrabold flex items-center justify-center">{index + 1}</span>
                                <div className="flex flex-col gap-1 min-w-0">
                                    <div className="flex flex-row flex-wrap items-baseline gap-2">
                                        <span className="font-bold text-sm text-foreground">{skill.label}</span>
                                        <span className={`text-xs font-bold ${scoreTone(skill.score).text}`}>{skill.score === null ? "Not tested" : `${skill.score}/100`}</span>
                                    </div>
                                    <p className="text-sm text-foreground leading-snug">{skill.advice}</p>
                                    <p className="text-xs text-foregroundGrey leading-snug">From this game: {skill.detail}</p>
                                    {skill.link ? (
                                        <Link href={skill.link.href} prefetch={false} className="text-xs font-bold text-backgroundBoxBoxHighlightedHover hover:underline w-fit">
                                            {skill.link.label} →
                                        </Link>
                                    ) : null}
                                </div>
                            </div>
                        ))}
                    </div>
                ) : (
                    <p className="text-sm text-foregroundGrey">Play at least 3 rated moves to get a focus plan.</p>
                )}
            </div>

            <div className="bg-backgroundBox rounded-borderRoundness p-4 flex flex-col gap-3 min-w-0">
                <div className="flex flex-row flex-wrap justify-between items-baseline gap-1">
                    <h2 className="font-extrabold text-lg text-foreground">Key moments</h2>
                    <span className="text-xs text-foregroundGrey">Your three largest errors in this game</span>
                </div>
                {report.moments.length ? (
                    <div className="flex flex-col gap-2">
                        {report.moments.map(moment => (
                            <div key={moment.ply} className="bg-backgroundBoxBox rounded-borderRoundness p-2.5 flex flex-row flex-wrap items-baseline gap-x-2 gap-y-1">
                                <span className="font-mono font-extrabold text-sm text-foreground">{moment.moveLabel}</span>
                                <span className={`text-xs font-bold ${RATING_META[moment.rating].textClass}`}>{moment.ratingLabel}</span>
                                <span className="text-xs text-foregroundGrey">
                                    Lost {Math.round(moment.pointsLost * 100)}% win chance{moment.bestSan ? ` · best was ${moment.bestSan}` : ""}
                                </span>
                            </div>
                        ))}
                    </div>
                ) : (
                    <p className="text-sm text-foregroundGrey">No clear errors in this game. Keep checking every move for checks, captures and threats.</p>
                )}
                <p className="text-[11px] text-foregroundGrey leading-snug">
                    About this diagnosis: the scores come from engine analysis of your moves in this game. One game is a first read, not a stable rating. The bot keeps the game near equal, so defense and finishing are only scored when the position goes clearly behind or ahead.
                </p>
            </div>
        </section>
    )
}
