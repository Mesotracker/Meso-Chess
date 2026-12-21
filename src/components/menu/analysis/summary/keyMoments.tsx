import RatingSVG from "@/components/svg/rating"
import { getRatingLabel } from "@/engine/ratings"
import { isErrorRating, moveRefLabel } from "@/engine/gameReview"
import type { KeyMoment } from "@/engine/gameReview"

export default function KeyMoments(props: {
    moments: KeyMoment[],
    onJump: (moment: KeyMoment) => void,
    onTryAgain?: (moment: KeyMoment) => void,
}) {
    const { moments, onJump, onTryAgain } = props

    return (
        <div className="w-[85%] flex flex-col gap-2">
            <div className="flex flex-row justify-between items-center">
                <span className="font-bold text-foregroundGrey reduceSummary:text-lg text-base">Key moments</span>
                <span className="text-xs font-bold text-foregroundGrey">{moments.length} found</span>
            </div>
            {moments.length ? (
                <ul className="flex flex-col gap-1 max-h-48 overflow-y-auto pr-1">
                    {moments.map(moment => (
                        <li key={moment.index} className="bg-backgroundBoxBox rounded-borderRoundness px-2.5 py-2 flex flex-row flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-row items-center gap-2 min-w-0">
                                <RatingSVG draggable={false} rating={moment.rating} size={20} />
                                <div className="min-w-0">
                                    <p className="text-xs font-extrabold text-foreground truncate">{moveRefLabel(moment.index, moment.san)}</p>
                                    <p className="text-[11px] text-foregroundGrey">
                                        {moment.mover === "w" ? "White" : "Black"} · {getRatingLabel(moment.rating)}
                                        {moment.swing !== null ? ` · ${Math.round(moment.swing * 100)}% win-chance swing` : ""}
                                    </p>
                                </div>
                            </div>
                            <div className="flex flex-row items-center gap-1 shrink-0">
                                {onTryAgain && isErrorRating(moment.rating) ? (
                                    <button
                                        type="button"
                                        onClick={() => onTryAgain(moment)}
                                        className="px-2 py-1 rounded-borderRoundness bg-backgroundBox text-[11px] font-bold text-foregroundGrey hover:bg-backgroundBoxBoxHover hover:text-foregroundHighlighted transition-colors"
                                    >
                                        Try again
                                    </button>
                                ) : ""}
                                <button
                                    type="button"
                                    onClick={() => onJump(moment)}
                                    className="px-2 py-1 rounded-borderRoundness bg-backgroundBox text-[11px] font-bold text-foregroundGrey hover:bg-backgroundBoxBoxHover hover:text-foregroundHighlighted transition-colors"
                                >
                                    Show
                                </button>
                            </div>
                        </li>
                    ))}
                </ul>
            ) : (
                <p className="bg-backgroundBoxBox rounded-borderRoundness px-3 py-2 text-xs text-foregroundGrey">No mistakes, blunders, critical moves, great moves, tricky moves or brilliants in this game.</p>
            )}
        </div>
    )
}
