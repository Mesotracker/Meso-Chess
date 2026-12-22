"use client"

import { useMemo } from "react"
import type { ReportGame } from "@/engine/playerReport"
import { evaluateFairPlay, FAIR_PLAY_BANDS, FAIR_PLAY_SUSPICIOUS_SCORE } from "@/engine/fairPlay"
import type { FairPlayBand } from "@/engine/fairPlay"
import { capitalize, formatReportDate } from "@/components/report/format"

const VIEW_WIDTH = 360
const VIEW_HEIGHT = 240
const CENTER_X = 180
const CENTER_Y = 172
const RADIUS = 118
const STROKE = 22
const ARC_GAP = 1.6
const MAX_LISTED_GAMES = 10

function clamp(value: number, min: number, max: number) {
    return Math.min(Math.max(value, min), max)
}

function polar(angleDegrees: number, radius: number) {
    const radians = (angleDegrees * Math.PI) / 180
    return {
        x: CENTER_X + Math.cos(radians) * radius,
        y: CENTER_Y - Math.sin(radians) * radius,
    }
}

function arcPath(startAngle: number, endAngle: number, radius: number) {
    const start = polar(startAngle, radius)
    const end = polar(endAngle, radius)
    return `M ${start.x.toFixed(2)} ${start.y.toFixed(2)} A ${radius} ${radius} 0 0 1 ${end.x.toFixed(2)} ${end.y.toFixed(2)}`
}

// Each band takes an equal part of the dial, and the needle moves inside the
// current band by how far the score is from the band start.
function dialFraction(score: number, band: FairPlayBand) {
    const index = Math.max(0, FAIR_PLAY_BANDS.findIndex(entry => entry.id === band.id))
    const span = Math.max(1, band.max - 1 - band.min)
    const within = clamp((score - band.min) / span, 0, 1)
    return (index + within) / FAIR_PLAY_BANDS.length
}

function resultBadgeClass(result: "win" | "loss" | "draw") {
    if (result === "win") return "bg-winGreen text-black"
    if (result === "loss") return "bg-lossRed text-white"
    return "bg-backgroundBox text-foregroundGrey"
}

function resultLabel(result: "win" | "loss" | "draw") {
    if (result === "win") return "Win"
    if (result === "loss") return "Loss"
    return "Draw"
}

export default function FairPlayIndicator(props: { games: ReportGame[], rangeLabel: string }) {
    const { games, rangeLabel } = props
    const report = useMemo(() => evaluateFairPlay(games), [games])
    const { band } = report
    const fraction = dialFraction(report.score, band)
    const needleAngle = 180 - fraction * 180
    const needleTip = polar(needleAngle, RADIUS - STROKE - 10)
    const listedGames = report.suspiciousGames.slice(0, MAX_LISTED_GAMES)

    return (
        <section aria-label="Cheating indicator result" className="flex flex-col gap-3">
            <div className="bg-backgroundBox rounded-borderRoundness p-4 flex flex-col gap-4 min-w-0">
                <div className="flex flex-row flex-wrap justify-between items-baseline gap-1">
                    <h2 className="font-extrabold text-lg text-foreground">Result</h2>
                    <span className="text-xs text-foregroundGrey">
                        Fast check of {report.scannedGames} scanned {report.scannedGames === 1 ? "game" : "games"} · {rangeLabel}
                    </span>
                </div>

                <div className="grid grid-cols-1 vertical:grid-cols-2 gap-4 items-center">
                    <div className="flex flex-col items-center gap-2 min-w-0">
                        <svg
                            viewBox={`0 0 ${VIEW_WIDTH} ${VIEW_HEIGHT}`}
                            className="w-full max-w-[400px] h-auto"
                            role="img"
                            aria-label={`Cheating indicator score ${report.score} out of 100, ${band.label}. ${report.summary}`}
                        >
                            {FAIR_PLAY_BANDS.map((entry, index) => {
                                const high = 180 - (index / FAIR_PLAY_BANDS.length) * 180
                                const low = 180 - ((index + 1) / FAIR_PLAY_BANDS.length) * 180
                                const active = entry.id === band.id

                                return (
                                    <path
                                        key={entry.id}
                                        d={arcPath(high - ARC_GAP, low + ARC_GAP, RADIUS)}
                                        fill="none"
                                        stroke={entry.color}
                                        strokeWidth={STROKE}
                                        opacity={active ? 1 : 0.35}
                                    >
                                        <title>{entry.label}</title>
                                    </path>
                                )
                            })}
                            <line
                                x1={CENTER_X}
                                y1={CENTER_Y}
                                x2={needleTip.x}
                                y2={needleTip.y}
                                stroke="var(--foreground)"
                                strokeWidth={3.5}
                                strokeLinecap="round"
                            />
                            <circle cx={needleTip.x} cy={needleTip.y} r={4.5} fill={band.color} stroke="var(--foreground)" strokeWidth={1.5} />
                            <circle cx={CENTER_X} cy={CENTER_Y} r={8} fill="var(--backgroundBoxDarker)" stroke="var(--foreground)" strokeWidth={2.5} />
                            <text x={CENTER_X} y={CENTER_Y + 34} textAnchor="middle" fontSize={34} fontWeight={800} className="fill-foreground">
                                {report.score}
                            </text>
                            <text x={CENTER_X} y={CENTER_Y + 56} textAnchor="middle" fontSize={13} fontWeight={700} fill={band.color}>
                                {band.label}
                            </text>
                        </svg>
                        <div className="flex flex-row flex-wrap justify-center gap-x-2 gap-y-1" aria-label="Cheating indicator scale">
                            {FAIR_PLAY_BANDS.map(entry => (
                                <span
                                    key={entry.id}
                                    className={`flex flex-row items-center gap-1.5 rounded-borderRoundness px-2 py-1 text-[11px] font-bold whitespace-nowrap ${entry.id === band.id ? "bg-backgroundBoxBox text-foreground" : "text-foregroundGrey"}`}
                                >
                                    <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: entry.color }} />
                                    {entry.label}
                                </span>
                            ))}
                        </div>
                    </div>

                    <div className="flex flex-col gap-2 min-w-0">
                        <div className="flex flex-row flex-wrap items-baseline gap-2">
                            <span className="text-2xl font-extrabold leading-none" style={{ color: band.color }}>{band.label}</span>
                            <span className="text-xs text-foregroundGrey">
                                Score {report.score} / 100
                                {report.averageAccuracy !== null ? ` · ${report.averageAccuracy.toFixed(1)}% average accuracy` : ""}
                            </span>
                        </div>
                        <p className="text-sm font-bold text-foreground leading-snug">{report.summary}</p>
                        {report.signals.length ? (
                            <div className="bg-backgroundBoxBox rounded-borderRoundness p-3 flex flex-col gap-1.5">
                                <span className="text-[11px] uppercase tracking-wide font-bold text-foregroundGrey">Signs found</span>
                                <ul className="text-xs text-foregroundGrey leading-snug flex flex-col gap-1">
                                    {report.signals.map(signal => (
                                        <li key={signal.id}>
                                            <span className="font-bold text-foreground">{signal.label}:</span> {signal.detail}
                                        </li>
                                    ))}
                                </ul>
                            </div>
                        ) : ""}
                    </div>
                </div>
            </div>

            <div className="bg-backgroundBox rounded-borderRoundness p-4 flex flex-col gap-3 min-w-0">
                <div className="flex flex-row flex-wrap justify-between items-baseline gap-1">
                    <h3 className="font-extrabold text-lg text-foreground">Suspicious games</h3>
                    <span className="text-xs text-foregroundGrey">
                        {report.suspiciousGames.length
                            ? `${report.suspiciousGames.length} of ${report.ratedGames} rated ${report.ratedGames === 1 ? "game" : "games"} above ${FAIR_PLAY_SUSPICIOUS_SCORE} points`
                            : "Sorted by suspicion score"}
                    </span>
                </div>
                {listedGames.length ? (
                    <ul className="flex flex-col gap-2">
                        {listedGames.map(finding => {
                            const game = finding.game
                            const accuracy = game.accuracy ?? 0

                            return (
                                <li key={game.url} className="bg-backgroundBoxBox rounded-borderRoundness p-3 flex flex-col gap-1.5 min-w-0">
                                    <div className="flex flex-row flex-wrap items-center justify-between gap-2">
                                        <a
                                            className="inline-flex flex-row items-center gap-2 min-w-0 font-bold text-foreground hover:text-foregroundHighlighted"
                                            href={game.url}
                                            target="_blank"
                                            rel="noreferrer"
                                            title={`Open the game against ${game.opponent} on Chess.com`}
                                        >
                                            <span className={`h-3 w-3 min-w-[12px] rounded-borderRoundness ${game.color === "w" ? "bg-evaluationBarWhite" : "bg-evaluationBarBlack border border-neutral-500"}`} />
                                            <span className="truncate max-w-[220px]">vs {game.opponent}{game.opponentRating ? ` (${game.opponentRating})` : ""}</span>
                                            <span>↗</span>
                                        </a>
                                        <span className="flex flex-row flex-wrap items-center gap-1.5">
                                            <span className={`inline-block px-2 py-0.5 rounded-borderRoundness text-xs font-extrabold ${resultBadgeClass(game.result)}`}>{resultLabel(game.result)}</span>
                                            <span className="inline-block px-2 py-0.5 rounded-borderRoundness bg-backgroundBox text-xs font-bold text-foregroundGrey">
                                                {capitalize(game.timeClass)} · {game.color === "w" ? "White" : "Black"}
                                            </span>
                                            <span
                                                className="inline-block px-2 py-0.5 rounded-borderRoundness text-xs font-extrabold whitespace-nowrap"
                                                style={{ backgroundColor: `${finding.band.color}22`, color: finding.band.color }}
                                            >
                                                {finding.score} · {finding.band.shortLabel}
                                            </span>
                                        </span>
                                    </div>
                                    <div className="flex flex-row flex-wrap gap-x-3 gap-y-1 text-xs text-foregroundGrey">
                                        <span>{formatReportDate(game.endTime)}</span>
                                        <span className="font-bold text-foreground">{accuracy.toFixed(1)}% accuracy</span>
                                        <span>{game.ratedMoves} rated moves</span>
                                        {game.elo !== null ? <span>{game.elo} game Elo{game.playerRating > 0 ? ` (rating ${game.playerRating})` : ""}</span> : ""}
                                        <span>{game.mistakes} {game.mistakes === 1 ? "mistake" : "mistakes"}</span>
                                        <span>{game.blunders} {game.blunders === 1 ? "blunder" : "blunders"}</span>
                                        {game.acpl !== null ? <span>{game.acpl.toFixed(0)} ACPL</span> : ""}
                                    </div>
                                    {finding.reasons.length ? (
                                        <ul className="flex flex-col gap-0.5 text-xs text-foregroundGrey leading-snug list-disc pl-4">
                                            {finding.reasons.map(reason => <li key={reason}>{reason}</li>)}
                                        </ul>
                                    ) : ""}
                                </li>
                            )
                        })}
                    </ul>
                ) : (
                    <div className="bg-backgroundBoxBox rounded-borderRoundness p-4 text-sm text-foregroundGrey">
                        No game crossed the warning line of {FAIR_PLAY_SUSPICIOUS_SCORE} points. Games with fewer signs stay out of this list.
                    </div>
                )}
                {report.suspiciousGames.length > listedGames.length ? (
                    <p className="text-xs text-foregroundGrey">
                        Showing the {listedGames.length} highest scores of {report.suspiciousGames.length} suspicious games.
                    </p>
                ) : ""}
            </div>

            <p className="text-[11px] text-foregroundGrey leading-snug">
                This is a fast statistical check of the scanned games. It compares accuracy, mistakes, blunders, ACPL and play in worse positions with the player&apos;s rating. Low-rated games get a wider margin, because accuracy swings more at that level. It is not proof of cheating: strong players and lucky games can score high, and some cheats stay hidden. Scan a wider range, such as All time, to check more games.
            </p>
        </section>
    )
}
