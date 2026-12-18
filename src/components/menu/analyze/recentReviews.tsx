import { useContext, useEffect, useState } from "react"
import { AnalyzeContext } from "@/context/analyze"
import { clearRecentReviews, getRecentReviews, RECENT_REVIEWS_EVENT, removeRecentReview } from "@/engine/gameReview"
import type { RecentReview } from "@/engine/gameReview"

function formatAccuracy(value: number | null) {
    return value === null ? "-" : `${value.toFixed(1)}%`
}

function resultLabel(result: string) {
    if (result === "1-0") return "White wins"
    if (result === "0-1") return "Black wins"
    if (result === "1/2-1/2") return "Draw"
    return "Result unknown"
}

function formatDate(time: number) {
    try {
        return new Date(time).toLocaleDateString(undefined, { month: "short", day: "numeric" })
    } catch {
        return ""
    }
}

export default function RecentReviews() {
    const analyzeContext = useContext(AnalyzeContext)
    const [, setData] = analyzeContext.data
    const [, setDepth] = analyzeContext.depth

    const [reviews, setReviews] = useState<RecentReview[] | null>(null)

    useEffect(() => {
        let active = true

        function load() {
            getRecentReviews().then(list => {
                if (active) setReviews(list)
            })
        }

        load()
        window.addEventListener(RECENT_REVIEWS_EVENT, load)

        return () => {
            active = false
            window.removeEventListener(RECENT_REVIEWS_EVENT, load)
        }
    }, [])

    async function refresh() {
        setReviews(await getRecentReviews())
    }

    function openReview(review: RecentReview) {
        setDepth(review.depth)
        setData({ format: "pgn", string: review.pgn })
    }

    async function removeReview(key: string) {
        await removeRecentReview(key)
        await refresh()
    }

    async function clearAll() {
        await clearRecentReviews()
        await refresh()
    }

    if (reviews === null) return null

    return (
        <div className="w-[85%] mx-auto mt-4 flex flex-col gap-2 pb-4">
            <div className="flex flex-row items-center justify-between gap-2">
                <span className="font-bold text-foregroundGrey">Recent reviews</span>
                {reviews.length ? (
                    <button
                        type="button"
                        onClick={clearAll}
                        className="px-2 py-1 rounded-borderRoundness bg-backgroundBoxBox text-[11px] font-bold text-foregroundGrey hover:bg-backgroundBoxBoxHover hover:text-foregroundHighlighted transition-colors"
                    >
                        Clear saved
                    </button>
                ) : ""}
            </div>
            {reviews.length ? (
                <ul className="flex flex-col gap-2">
                    {reviews.map(review => (
                        <li key={review.key} className="bg-backgroundBoxBox rounded-borderRoundness p-2.5 flex flex-col gap-2">
                            <div className="flex flex-row justify-between items-start gap-2">
                                <div className="min-w-0">
                                    <p className="text-sm font-bold text-foreground truncate">
                                        {review.metadata.players[0]?.name || "White"} vs {review.metadata.players[1]?.name || "Black"}
                                    </p>
                                    <p className="text-[11px] text-foregroundGrey">
                                        {resultLabel(review.metadata.result)} · d{review.depth} · {review.moveCount} moves · {formatDate(review.savedAt)}
                                    </p>
                                    <p className="text-[11px] text-foregroundGrey">
                                        Accuracy: White {formatAccuracy(review.accuracy.w)} · Black {formatAccuracy(review.accuracy.b)}
                                    </p>
                                </div>
                                <div className="flex flex-col gap-1 shrink-0">
                                    <button
                                        type="button"
                                        onClick={() => openReview(review)}
                                        className="px-2.5 py-1 rounded-borderRoundness bg-backgroundBox text-[11px] font-bold text-foregroundGrey hover:bg-backgroundBoxBoxHover hover:text-foregroundHighlighted transition-colors"
                                    >
                                        Open
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => removeReview(review.key)}
                                        className="px-2.5 py-1 rounded-borderRoundness bg-backgroundBox text-[11px] font-bold text-foregroundGrey hover:bg-backgroundBoxBoxHover hover:text-foregroundHighlighted transition-colors"
                                    >
                                        Remove
                                    </button>
                                </div>
                            </div>
                        </li>
                    ))}
                </ul>
            ) : (
                <p className="text-xs text-foregroundGrey">No saved reviews yet. Analyze a game to save it here.</p>
            )}
        </div>
    )
}
