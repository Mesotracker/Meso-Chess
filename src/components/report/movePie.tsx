import type { ReportMoveCounts } from "@/engine/playerReport"
import type { moveRating } from "@/engine/ratings"

interface PieGroup {
    id: string,
    label: string,
    members: moveRating[],
    color: string,
}

const GROUPS: PieGroup[] = [
    { id: "brilliant", label: "Brilliant", members: ["genius", "tacticalBrilliant", "terminalBrilliant"], color: "var(--highlightGenius)" },
    { id: "great", label: "Great", members: ["great"], color: "var(--highlightGreat)" },
    { id: "tricky", label: "Tricky", members: ["tricky"], color: "var(--highlightTricky)" },
    { id: "tactical", label: "Tactical", members: ["tactical"], color: "var(--highlightTactical)" },
    { id: "best", label: "Best", members: ["best"], color: "var(--highlightBest)" },
    { id: "excellent", label: "Excellent", members: ["excellent"], color: "#a6c97a" },
    { id: "good", label: "Good", members: ["good"], color: "var(--highlightGood)" },
    { id: "book", label: "Book", members: ["book"], color: "var(--highlightBook)" },
    { id: "inaccuracy", label: "Inaccuracy", members: ["inaccuracy"], color: "var(--highlightInaccuracy)" },
    { id: "mistake", label: "Mistake", members: ["mistake"], color: "var(--highlightMistake)" },
    { id: "miss", label: "Miss", members: ["miss"], color: "var(--highlightMiss)" },
    { id: "blunder", label: "Blunder", members: ["blunder"], color: "var(--highlightBlunder)" },
    { id: "critical", label: "Critical", members: ["critical"], color: "var(--highlightCritical)" },
    { id: "forced", label: "Forced", members: ["forced"], color: "#59616a" },
]

const SIZE = 180
const CENTER = SIZE / 2
const RADIUS = 64
const STROKE = 26
const CIRCUMFERENCE = 2 * Math.PI * RADIUS

export default function MovePie(props: { counts: ReportMoveCounts, games: number }) {
    const { counts, games } = props

    const groups = GROUPS.map(group => ({
        ...group,
        count: group.members.reduce((total, rating) => total + (counts[rating] ?? 0), 0),
    }))
    const total = groups.reduce((sum, group) => sum + group.count, 0)

    let runningOffset = 0
    const segments = groups
        .filter(group => group.count > 0)
        .map(group => {
            const portion = group.count / total
            const dash = portion * CIRCUMFERENCE
            const offset = runningOffset
            runningOffset += dash

            return { ...group, portion, dash, offset }
        })

    return (
        <div className="bg-backgroundBox rounded-borderRoundness p-4 flex flex-col gap-3">
            <div className="flex flex-row flex-wrap justify-between items-baseline gap-1">
                <h2 className="font-extrabold text-lg text-foreground">Move types</h2>
                <span className="text-xs text-foregroundGrey">
                    {total ? `${total} of your moves · ${games} ${games === 1 ? "game" : "games"}` : "Your moves"}
                </span>
            </div>

            {total ? (
                <div className="flex flex-col navTop:flex-row navTop:items-center gap-4">
                    <svg
                        width={SIZE}
                        height={SIZE}
                        viewBox={`0 0 ${SIZE} ${SIZE}`}
                        className="shrink-0 mx-auto navTop:mx-0"
                        role="img"
                        aria-label="Share of each move type across the scanned games"
                    >
                        <circle cx={CENTER} cy={CENTER} r={RADIUS} fill="none" strokeWidth={STROKE} className="stroke-backgroundBoxDarker" />
                        {segments.map(segment => (
                            <circle
                                key={segment.id}
                                cx={CENTER}
                                cy={CENTER}
                                r={RADIUS}
                                fill="none"
                                strokeWidth={STROKE}
                                strokeLinecap="butt"
                                strokeDasharray={`${segment.dash} ${CIRCUMFERENCE - segment.dash}`}
                                strokeDashoffset={-segment.offset}
                                transform={`rotate(-90 ${CENTER} ${CENTER})`}
                                style={{ stroke: segment.color }}
                            >
                                <title>{`${segment.label}: ${segment.count} (${(segment.portion * 100).toFixed(1)}%)`}</title>
                            </circle>
                        ))}
                        <text x={CENTER} y={CENTER - 1} textAnchor="middle" fontSize={26} fontWeight={800} className="fill-foreground">{total}</text>
                        <text x={CENTER} y={CENTER + 16} textAnchor="middle" fontSize={10} className="fill-foregroundGrey">moves</text>
                    </svg>

                    <ul className="grid grid-cols-2 gap-x-4 gap-y-1.5 w-full min-w-0">
                        {segments.map(segment => (
                            <li key={segment.id} className="flex flex-row items-center gap-1.5 text-xs min-w-0">
                                <span className="h-2.5 w-2.5 min-w-[10px] rounded-full" style={{ backgroundColor: segment.color }} />
                                <span className="truncate text-foregroundGrey">{segment.label}</span>
                                <span className="ml-auto font-bold text-foreground">{segment.count}</span>
                                <span className="w-10 text-right text-foregroundGrey">{(segment.portion * 100).toFixed(1)}%</span>
                            </li>
                        ))}
                    </ul>
                </div>
            ) : (
                <div className="h-[150px] bg-evaluationBarBlack rounded-borderRoundness flex items-center justify-center text-sm text-foregroundGrey text-center px-4">
                    Scan a game with rated moves to see the mix of move types.
                </div>
            )}
        </div>
    )
}
