import RatingSVG from "@/components/svg/rating"
import { evalToWhiteWinProbability } from "@/engine/accuracy"
import { isErrorRating } from "@/engine/gameReview"
import { RATING_META } from "@/engine/ratings"
import { move, moveRating } from "@/engine/stockfish"

const RATING_FORMATS_GUIDE = {
    _isA_Move: 'is a _ move',
    _isAn_Move: 'is an _ move',
    _is_: 'is _',
    _isAn_: 'is an _',
    _isA_: 'is a _',
}

const RATING_FORMATS: Record<moveRating, string> = {
    critical: RATING_FORMATS_GUIDE._isA_Move,
    blunder: RATING_FORMATS_GUIDE._isA_,
    mistake: RATING_FORMATS_GUIDE._isA_,
    miss: RATING_FORMATS_GUIDE._isA_,
    inaccuracy: RATING_FORMATS_GUIDE._isAn_,
    excellent: RATING_FORMATS_GUIDE._isAn_Move,
    book: RATING_FORMATS_GUIDE._isA_Move,
    good: RATING_FORMATS_GUIDE._isA_Move,
    best: RATING_FORMATS_GUIDE._isA_Move,
    tactical: RATING_FORMATS_GUIDE._isA_Move,
    great: RATING_FORMATS_GUIDE._isA_Move,
    tricky: RATING_FORMATS_GUIDE._isA_Move,
    genius: 'is brilliant',
    tacticalBrilliant: RATING_FORMATS_GUIDE._isA_Move,
    terminalBrilliant: RATING_FORMATS_GUIDE._isA_Move,
    forced: RATING_FORMATS_GUIDE._is_,
}

export function FormatEval(props: {evaluation: string[], white: boolean, smaller?: boolean, best?: boolean}) {
    const { evaluation, white, smaller, best } = props

    const number = (Number(evaluation[1]) / 100) * (white ? 1 : -1)

    let prevChar = ''
    if (number > 0) prevChar = '+'
    if (number < 0) prevChar = '-'

    const mateValue = evaluation[0] === 'mate' ? Number(evaluation[1]) : NaN
    const isTerminalMate = evaluation[0] === 'mate' && !evaluation[1]

    return (
        <div style={{ fontSize: smaller ? "13px" : "", padding: smaller ? "2px" : "", width: smaller ? "46px" : "", backgroundColor: prevChar === '-' || isTerminalMate && white ? 'var(--evaluationBarBlack)' : 'var(--evaluationBarWhite)', color: prevChar === '-' || isTerminalMate && white ? 'var(--foreground)' : 'var(--foregroundBlack)', filter: prevChar === '-' || isTerminalMate && white ? '' : 'brightness(0.9)'}} className="rounded-borderRoundness py-1 font-extrabold w-[61px] text-center">
            {(() => {
                if (!Number.isNaN(mateValue) && mateValue) {
                    return prevChar + "M" + (Math.abs(mateValue) - Number(Boolean(best)))
                } else if (isTerminalMate) {
                    if (white) return '0-1'
                    else return '1-0'
                } else if (!evaluation[1]) {
                    if (white) return '0-1'
                    else return '1-0'
                } else {
                    return prevChar + Math.abs(number).toFixed(2)
                }
            })()}
        </div>
    )
}

function describeErrorCost(previousPosition?: move, currentPosition?: move) {
    if (!previousPosition || !currentPosition) return null

    const mover = currentPosition.color === "w" ? "b" : "w"
    const beforeChance = evalToWhiteWinProbability(previousPosition)
    const afterChance = evalToWhiteWinProbability(currentPosition)

    let winDrop: number | null = null
    if (beforeChance !== null && afterChance !== null) {
        const moverBefore = mover === "w" ? beforeChance : 1 - beforeChance
        const moverAfter = mover === "w" ? afterChance : 1 - afterChance
        winDrop = Math.max(0, moverBefore - moverAfter) * 100
    }

    let pawnDrop: number | null = null
    const beforePawns = previousPosition.whiteEval
    const afterPawns = currentPosition.whiteEval
    if (beforePawns !== null && beforePawns !== undefined && afterPawns !== null && afterPawns !== undefined && Number.isFinite(beforePawns) && Number.isFinite(afterPawns)) {
        const loss = mover === "w" ? beforePawns - afterPawns : afterPawns - beforePawns
        if (loss >= 0) pawnDrop = loss
    }

    const parts: string[] = []
    if (pawnDrop !== null && pawnDrop >= 0.05) parts.push(`${pawnDrop.toFixed(2)} pawns`)
    if (winDrop !== null && winDrop >= 0.5) parts.push(`${Math.round(winDrop)}% win chance`)

    return parts.length ? parts.join(" · ") : null
}

export default function Comments(props: {
    comment?: string,
    rating?: moveRating,
    moveSan?: string,
    evaluation: string[],
    white: boolean,
    overallGameComment: string,
    bestMoveSan?: string,
    evaluationBefore?: string[],
    whiteBefore?: boolean,
    previousPosition?: move,
    currentPosition?: move,
}) {
    const { comment, rating, moveSan, evaluation, white, overallGameComment, bestMoveSan, evaluationBefore, whiteBefore, previousPosition, currentPosition } = props

    if (!comment || !rating || !moveSan) {
        return (
            <div className="bg-white w-[85%] rounded-borderExtraRoundness p-4 font-bold text-base vertical:text-lg text-foregroundBlack" dangerouslySetInnerHTML={{ __html: overallGameComment }} />
        )
    }

    const showBest = Boolean(bestMoveSan && bestMoveSan !== moveSan && rating !== "best" && rating !== "book" && rating !== "forced")
    const errorCost = isErrorRating(rating) ? describeErrorCost(previousPosition, currentPosition) : null

    return (
        <div style={{backgroundColor: "#ffffff"}} className="min-h-32 h-auto w-[85%] p-4 rounded-borderExtraRoundness text-foregroundBlack text-base vertical:text-lg font-bold flex flex-col gap-1.5">
            <div className="flex flex-row flex-wrap justify-between items-start gap-2">
                <div className="flex flex-row items-center gap-2 min-w-0">
                    <RatingSVG draggable rating={rating} size={32} />
                    <span>{moveSan} {RATING_FORMATS[rating].replace('_', RATING_META[rating].label.toLowerCase())}</span>
                </div>
                <div className="flex flex-row items-center gap-1.5 shrink-0">
                    {evaluationBefore ? (
                        <div className="flex flex-col items-center gap-0.5">
                            <span className="text-[9px] uppercase tracking-wide font-extrabold text-foregroundBlack/60 leading-none">Before</span>
                            <FormatEval smaller evaluation={evaluationBefore} white={Boolean(whiteBefore)} />
                        </div>
                    ) : ""}
                    <div className="flex flex-col items-center gap-0.5">
                        <span className="text-[9px] uppercase tracking-wide font-extrabold text-foregroundBlack/60 leading-none">After</span>
                        <FormatEval smaller evaluation={evaluation} white={white} />
                    </div>
                </div>
            </div>
            {showBest ? (
                <div className="text-xs font-bold text-foregroundBlack/80" title="Best move in the position before this move.">
                    Best was <span className="font-extrabold">{bestMoveSan}</span>
                </div>
            ) : ""}
            {errorCost ? (
                <div className="text-xs font-bold text-foregroundBlack/80">
                    Cost of error: <span className="font-extrabold">{errorCost}</span>
                </div>
            ) : ""}
            <div>
                {comment}
            </div>
        </div>
    )
}
