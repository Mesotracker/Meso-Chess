import RatingSVG from "@/components/svg/rating";
import { move } from "@/engine/stockfish";
import { SUMMARY_ROWS, SummaryRow } from "@/engine/ratings";
import { useEffect, useState } from "react";

export default function RatingCount(props: { moves: move[] }) {
    const [counter, setCounter] = useState<{ w: { [key: string]: number }, b: { [key: string]: number } }>({ w: {}, b: {} })
    const [expanded, setExpanded] = useState(false)
    const { moves } = props

    useEffect(() => {
        const newCounter: { w: { [key: string]: number }, b: { [key: string]: number } } = { w: {}, b: {} }
        moves.forEach((move, i) => {
            const rating = move.moveRating as string
            if (!rating) return
            const color = i % 2 === 0 ? 'b' : 'w'

            newCounter[color][rating] = newCounter[color][rating] + 1 || 1
        })
        setCounter(newCounter)
    }, [moves])

    function getCount(row: SummaryRow, color: 'w' | 'b') {
        return row.members.reduce((total, rating) => total + (counter[color][rating] ?? 0), 0)
    }

    const rows = SUMMARY_ROWS.filter(row => row.alwaysVisible || expanded)

    return (
        <div className="w-[85%] flex flex-col gap-2 justify-center reduceSummary:pr-[35px] pr-[26px]">
            {rows.map(row => {
                const isChild = Boolean(row.parent)

                return (
                    <div key={row.id} className={`flex flex-row items-center justify-between ${isChild ? 'pl-5 opacity-90' : ''}`}>
                        <div className="flex flex-row items-center gap-2 min-w-0">
                            <RatingSVG draggable className="select-none shrink-0" rating={row.icon} size={isChild ? 22 : 26} />
                            <span className={`font-bold text-foregroundGrey ${isChild ? 'text-sm mobile:text-base' : 'text-base'} truncate`}>{row.label}</span>
                        </div>
                        <div className="flex flex-row text-xl font-extrabold w-fit shrink-0">
                            <span className={`reduceSummary:w-[81px] mobile:w-[38px] w-[30px] text-left ${row.textClass}`}>{getCount(row, 'w')}</span>
                            <span className={`reduceSummary:w-[81px] mobile:w-[38px] w-[30px] text-right ${row.textClass}`}>{getCount(row, 'b')}</span>
                        </div>
                    </div>
                )
            })}
            <button
                type="button"
                onClick={() => setExpanded(previous => !previous)}
                className="mt-1 w-full rounded-borderRoundness bg-backgroundBoxBox px-3 py-2 text-sm font-bold text-foregroundGrey transition-colors hover:bg-backgroundBoxBoxHover hover:text-foregroundHighlighted"
            >
                {expanded ? 'Collapse all' : 'Expand all'}
            </button>
        </div>
    )
}
