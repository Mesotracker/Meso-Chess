import { REPORT_PHASES } from "@/engine/playerReport"
import type { ReportSummary } from "@/engine/playerReport"
import { buildFideEloHistory } from "@/engine/fideElo"

const VIEW_WIDTH = 400
const VIEW_HEIGHT = 300
const CENTER_X = 200
const CENTER_Y = 150
const RADIUS = 86
const LABEL_RADIUS = 106
const RINGS = [0.25, 0.5, 0.75, 1]

interface RadarAxis {
    id: string,
    label: string,
    value: number,
    detail: string,
}

function signed(value: number) {
    return `${value >= 0 ? "+" : ""}${value}`
}

function median(values: number[]) {
    if (!values.length) return 0
    const sorted = values.slice().sort((a, b) => a - b)
    const middle = Math.floor(sorted.length / 2)
    return sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
}

function getAxisMax(values: number[]) {
    const highest = Math.max(...values)
    const step = highest <= 1000 ? 250 : 500
    return Math.max(step * 2, Math.ceil((highest * 1.05) / step) * step)
}

export default function StrengthRadar(props: { summary: ReportSummary, accountGames?: number | null }) {
    const { summary, accountGames } = props
    const axes: RadarAxis[] = []

    for (const phase of REPORT_PHASES) {
        const entry = summary.phases[phase.id]
        if (entry.elo === null) continue

        axes.push({
            id: phase.id,
            label: phase.label,
            value: entry.elo,
            detail: entry.accuracy === null
                ? `${entry.moves} rated moves`
                : `${entry.accuracy.toFixed(1)}% accuracy over ${entry.moves} rated ${entry.moves === 1 ? "move" : "moves"}`,
        })
    }

    if (summary.estimatedElo !== null) {
        axes.push({
            id: "overall",
            label: "Overall",
            value: summary.estimatedElo,
            detail: `Estimated playing Elo from move accuracy across ${summary.ratedGames} rated ${summary.ratedGames === 1 ? "game" : "games"}`,
        })
    }

    const ratedRangeGames = summary.games.filter(game => game.rated && game.opponentRating > 0).length
    const priorGames = accountGames && accountGames > 0 ? Math.max(0, accountGames - ratedRangeGames) : 0
    const fideHistory = buildFideEloHistory(summary.games, priorGames)
    if (fideHistory.rating !== null) {
        axes.push({
            id: "results",
            label: "Results",
            value: Math.round(fideHistory.rating),
            detail: `FIDE-style Elo from ${fideHistory.games.length} rated ${fideHistory.games.length === 1 ? "result" : "results"} against opponent ratings`,
        })
    }

    const enoughAxes = axes.length >= 3
    const axisMax = enoughAxes ? getAxisMax(axes.map(axis => axis.value)) : 1000
    const sorted = axes.slice().sort((a, b) => b.value - a.value)
    const middle = median(axes.map(axis => axis.value))
    const hasSpread = sorted.length > 1 && sorted[0].value > sorted[sorted.length - 1].value
    const highlightCount = sorted.length >= 4 ? 2 : 1
    const aboveMiddle = sorted.filter(axis => axis.value > middle)
    const belowMiddle = sorted.filter(axis => axis.value < middle).reverse()
    const strengths = hasSpread ? (aboveMiddle.length ? aboveMiddle.slice(0, highlightCount) : sorted.slice(0, 1)) : []
    const weaknesses = hasSpread ? (belowMiddle.length ? belowMiddle.slice(0, highlightCount) : sorted.slice(-1)) : []

    function pointAt(index: number, fraction: number) {
        const angle = -Math.PI / 2 + (index * Math.PI * 2) / axes.length
        return {
            x: CENTER_X + Math.cos(angle) * RADIUS * fraction,
            y: CENTER_Y + Math.sin(angle) * RADIUS * fraction,
            angle,
            cos: Math.cos(angle),
            sin: Math.sin(angle),
        }
    }

    const valuePoints = axes.map((axis, index) => ({
        ...pointAt(index, Math.max(0.02, Math.min(1, axis.value / axisMax))),
        axis,
    }))

    return (
        <div className="bg-backgroundBox rounded-borderRoundness p-4 flex flex-col gap-3 min-w-0">
            <div className="flex flex-row flex-wrap justify-between items-baseline gap-1">
                <h2 className="font-extrabold text-lg text-foreground">Strengths and weaknesses</h2>
                <span className="text-xs text-foregroundGrey">Elo by area · farther out is stronger</span>
            </div>

            {enoughAxes ? (
                <>
                    <svg
                        viewBox={`0 0 ${VIEW_WIDTH} ${VIEW_HEIGHT}`}
                        className="w-full max-w-[460px] mx-auto h-auto"
                        role="img"
                        aria-label="Strengths and weaknesses radar chart"
                    >
                        {RINGS.map(ring => (
                            <polygon
                                key={ring}
                                points={axes.map((axis, index) => {
                                    const point = pointAt(index, ring)
                                    return `${point.x},${point.y}`
                                }).join(" ")}
                                fill="none"
                                className="stroke-foregroundGrey opacity-20"
                                strokeWidth={1}
                            />
                        ))}
                        {axes.map((axis, index) => {
                            const edge = pointAt(index, 1)
                            return (
                                <line
                                    key={axis.id}
                                    x1={CENTER_X}
                                    y1={CENTER_Y}
                                    x2={edge.x}
                                    y2={edge.y}
                                    className="stroke-foregroundGrey opacity-20"
                                    strokeWidth={1}
                                />
                            )
                        })}
                        <polygon
                            points={valuePoints.map(point => `${point.x},${point.y}`).join(" ")}
                            className="fill-backgroundBoxBoxHighlighted stroke-backgroundBoxBoxHighlightedHover"
                            fillOpacity={0.28}
                            strokeWidth={2}
                            strokeLinejoin="round"
                        />
                        {valuePoints.map(point => (
                            <circle
                                key={point.axis.id}
                                cx={point.x}
                                cy={point.y}
                                r={4}
                                className="fill-backgroundBoxBoxHighlightedHover stroke-white"
                                strokeWidth={1.5}
                            >
                                <title>{`${point.axis.label}: ${point.axis.value} Elo — ${point.axis.detail}`}</title>
                            </circle>
                        ))}
                        {axes.map((axis, index) => {
                            const point = pointAt(index, 1)
                            const labelX = CENTER_X + point.cos * LABEL_RADIUS
                            const labelY = CENTER_Y + point.sin * LABEL_RADIUS
                            const anchor = Math.abs(point.cos) < 0.2 ? "middle" : point.cos > 0 ? "start" : "end"
                            const top = point.sin < -0.9

                            return (
                                <g key={axis.id}>
                                    <text
                                        x={labelX}
                                        y={top ? labelY - 4 : labelY + 2}
                                        textAnchor={anchor}
                                        fontSize={11}
                                        fontWeight={700}
                                        className="fill-foreground"
                                    >
                                        {axis.label}
                                    </text>
                                    <text
                                        x={labelX}
                                        y={top ? labelY + 9 : labelY + 15}
                                        textAnchor={anchor}
                                        fontSize={10}
                                        className="fill-foregroundGrey"
                                    >
                                        {axis.value} Elo
                                    </text>
                                </g>
                            )
                        })}
                    </svg>

                    {hasSpread ? (
                        <div className="grid grid-cols-2 gap-2">
                            <div className="bg-backgroundBoxBox rounded-borderRoundness p-2.5 flex flex-col gap-1 min-w-0">
                                <span className="text-[10px] uppercase tracking-wide font-bold text-foregroundGrey">{strengths.length === 1 ? "Strength" : "Strengths"}</span>
                                {strengths.map(axis => (
                                    <div key={axis.id} className="flex flex-row items-baseline justify-between gap-2 min-w-0">
                                        <span className="font-bold text-sm text-foreground truncate">{axis.label}</span>
                                        <span className="text-xs font-bold text-foreground whitespace-nowrap">
                                            {axis.value} <span className="text-foregroundGrey">({signed(Math.round(axis.value - middle))})</span>
                                        </span>
                                    </div>
                                ))}
                            </div>
                            <div className="bg-backgroundBoxBox rounded-borderRoundness p-2.5 flex flex-col gap-1 min-w-0">
                                <span className="text-[10px] uppercase tracking-wide font-bold text-foregroundGrey">{weaknesses.length === 1 ? "Weakness" : "Weaknesses"}</span>
                                {weaknesses.map(axis => (
                                    <div key={axis.id} className="flex flex-row items-baseline justify-between gap-2 min-w-0">
                                        <span className="font-bold text-sm text-foreground truncate">{axis.label}</span>
                                        <span className="text-xs font-bold text-foreground whitespace-nowrap">
                                            {axis.value} <span className="text-foregroundGrey">({signed(Math.round(axis.value - middle))})</span>
                                        </span>
                                    </div>
                                ))}
                            </div>
                        </div>
                    ) : (
                        <div className="bg-backgroundBoxBox rounded-borderRoundness p-2.5 text-sm text-foregroundGrey text-center">
                            All areas are level at {Math.round(middle)} Elo.
                        </div>
                    )}

                    <p className="text-[11px] text-foregroundGrey leading-snug">
                        Gap from your median of {Math.round(middle)} Elo · scale 0–{axisMax} Elo · Results is the latest FIDE-style Elo; the other spokes are Elo estimates from your games.
                    </p>
                </>
            ) : (
                <div className="h-[150px] bg-evaluationBarBlack rounded-borderRoundness flex items-center justify-center text-sm text-foregroundGrey text-center px-4">
                    Play more games with 3+ rated moves in each phase to compare your strengths and weaknesses.
                </div>
            )}
        </div>
    )
}
