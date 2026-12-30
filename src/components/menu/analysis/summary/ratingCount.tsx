import RatingSVG from "@/components/svg/rating";
import { move } from "@/engine/stockfish";
import { SUMMARY_ROWS, SummaryRow } from "@/engine/ratings";
import { useMemo, useState } from "react";

export default function RatingCount(props: { moves: move[] }) {
    const [expanded, setExpanded] = useState(false)
    const { moves } = props

    const counter = useMemo(() => {
        const newCounter: { w: { [key: string]: number }, b: { [key: string]: number } } = { w: {}, b: {} }
        moves.forEach((move, i) => {
            const rating = move.moveRating as string
            if (!rating) return
            const color = i % 2 === 0 ? 'b' : 'w'

            newCounter[color][rating] = newCounter[color][rating] + 1 || 1
        })
        return newCounter
    }, [moves])

    function getCount(row: SummaryRow, color: 'w' | 'b') {
        return row.members.reduce((total, rating) => total + (counter[color][rating] ?? 0), 0)
    }

    function count(row: SummaryRow, color: 'w' | 'b') {
        const value = getCount(row, color)
        return (
            <span className={`reduceSummary:w-20 w-14 text-center tabular-nums ${row.textClass || 'text-foreground'} ${value ? '' : 'opacity-40'}`}>{value}</span>
        )
    }

    const rows = SUMMARY_ROWS.filter(row => row.alwaysVisible || expanded)

    return (
        <div className="w-[85%] flex flex-col gap-1.5 justify-center">
            {rows.map(row => {
                const isChild = Boolean(row.parent)

                return (
                    <div key={row.id} className={`flex flex-row items-center justify-between rounded-borderRoundness ${isChild ? 'opacity-80' : ''}`}>
                        <span className={`font-bold text-foregroundGrey truncate min-w-0 ${isChild ? 'pl-4 text-sm' : 'text-base'}`}>{row.label}</span>
                        <div className={`flex flex-row items-center justify-between shrink-0 reduceSummary:w-[262px] w-[160px] font-extrabold ${isChild ? 'text-base' : 'text-lg'}`}>
                            {count(row, 'w')}
                            <RatingSVG className="select-none shrink-0" rating={row.icon} size={isChild ? 20 : 24} />
                            {count(row, 'b')}
                        </div>
                    </div>
                )
            })}
            <button
                type="button"
                aria-expanded={expanded}
                onClick={() => setExpanded(previous => !previous)}
                className="mt-1 w-full rounded-borderRoundness bg-backgroundBoxBox px-3 py-2 text-sm font-bold text-foregroundGrey transition-colors hover:bg-backgroundBoxBoxHover hover:text-foregroundHighlighted"
            >
                {expanded ? 'Show fewer labels' : 'Show all labels'}
            </button>
        </div>
    )
}
