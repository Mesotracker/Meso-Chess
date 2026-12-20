import {
    formatSkillIndex,
    getSkillBandRangeLabel,
    getSkillMeterReading,
    SKILL_BONUS_WINDOW_DAYS,
    SKILL_LEVEL_BANDS,
    SKILL_WINDOW_DAYS,
} from "@/engine/skillIndex"
import type { ReportSkillSummary } from "@/engine/skillIndex"

const VIEW_WIDTH = 360
const VIEW_HEIGHT = 268
const CENTER_X = 180
const CENTER_Y = 196
const RADIUS = 124
const STROKE = 22
const ARC_GAP = 1.4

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

export default function SkillMeter(props: { skill: ReportSkillSummary }) {
    const { skill } = props
    const hasGames = skill.games > 0
    const reading = getSkillMeterReading(skill.index)
    const needleAngle = 180 - reading.fraction * 180
    const needleTip = polar(needleAngle, RADIUS - STROKE - 10)
    const segments = SKILL_LEVEL_BANDS.length
    const nextBand = SKILL_LEVEL_BANDS[reading.bandIndex + 1] ?? null

    return (
        <div className="bg-backgroundBox rounded-borderRoundness p-4 flex flex-col gap-3 min-w-0">
            <div className="flex flex-row flex-wrap justify-between items-baseline gap-1">
                <h2 className="font-extrabold text-lg text-foreground">Skill meter</h2>
                <span className="text-xs text-foregroundGrey">Last {SKILL_WINDOW_DAYS} days · great moves and brilliants last {SKILL_BONUS_WINDOW_DAYS} days</span>
            </div>
            {hasGames ? (
                <>
                    <svg
                        viewBox={`0 0 ${VIEW_WIDTH} ${VIEW_HEIGHT}`}
                        className="w-full max-w-[420px] mx-auto h-auto"
                        role="img"
                        aria-label={`Skill index ${formatSkillIndex(skill.index)}, level ${reading.band.label}.`}
                    >
                        {SKILL_LEVEL_BANDS.map((band, index) => {
                            const high = 180 - (index / segments) * 180
                            const low = 180 - ((index + 1) / segments) * 180
                            const active = index === reading.bandIndex

                            return (
                                <path
                                    key={band.id}
                                    d={arcPath(high - ARC_GAP, low + ARC_GAP, RADIUS)}
                                    fill="none"
                                    stroke={band.color}
                                    strokeWidth={STROKE}
                                    opacity={active ? 1 : 0.45}
                                >
                                    <title>{`${band.label}: ${getSkillBandRangeLabel(index)}`}</title>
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
                        <circle cx={needleTip.x} cy={needleTip.y} r={4.5} fill={reading.band.color} stroke="var(--foreground)" strokeWidth={1.5} />
                        <circle cx={CENTER_X} cy={CENTER_Y} r={8} fill="var(--backgroundBoxDarker)" stroke="var(--foreground)" strokeWidth={2.5} />
                        <text x={CENTER_X} y={CENTER_Y + 34} textAnchor="middle" fontSize={32} fontWeight={800} className="fill-foreground">
                            {formatSkillIndex(skill.index)}
                        </text>
                        <text x={CENTER_X} y={CENTER_Y + 56} textAnchor="middle" fontSize={13} fontWeight={700} fill={reading.band.color}>
                            {reading.band.label}
                        </text>
                    </svg>
                    <div className="flex flex-row flex-wrap justify-center gap-x-2 gap-y-1" aria-label="Skill levels">
                        {SKILL_LEVEL_BANDS.map((band, index) => (
                            <span
                                key={band.id}
                                className={`flex flex-row items-center gap-1.5 rounded-borderRoundness px-2 py-1 text-[11px] font-bold whitespace-nowrap ${index === reading.bandIndex ? "bg-backgroundBoxBox text-foreground" : "text-foregroundGrey"}`}
                            >
                                <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: band.color }} />
                                {band.shortLabel}
                            </span>
                        ))}
                    </div>
                    <p className="text-xs text-foregroundGrey text-center">
                        {nextBand
                            ? `Next level: ${nextBand.label} at ${formatSkillIndex(nextBand.min)}`
                            : "Top skill level reached"}
                    </p>
                </>
            ) : (
                <div className="h-[220px] bg-evaluationBarBlack rounded-borderRoundness flex items-center justify-center text-sm text-foregroundGrey text-center px-4">
                    Play rated games in the last 30 days to measure skill.
                </div>
            )}
        </div>
    )
}
