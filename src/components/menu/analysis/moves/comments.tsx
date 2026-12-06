import RatingSVG from "@/components/svg/rating"
import { moveRating } from "@/engine/stockfish"
import { RATING_META } from "@/engine/ratings"

const RATING_FORMATS_GUIDE = {
    _isA_Move: 'is a _ move',
    _isAn_Move: 'is an _ move',
    _is_: 'is _',
    _isAn_: 'is an _',
    _isA_: 'is a _',
}

const RATING_FORMATS: Record<moveRating, string> = {
    critical: RATING_FORMATS_GUIDE._isA_Move,
    blunder: RATING_FORMATS_GUIDE._isA_Move,
    mistake: RATING_FORMATS_GUIDE._isA_Move,
    basic: RATING_FORMATS_GUIDE._isA_Move,
    book: RATING_FORMATS_GUIDE._isA_Move,
    good: RATING_FORMATS_GUIDE._isA_Move,
    best: RATING_FORMATS_GUIDE._isA_Move,
    bestFork: RATING_FORMATS_GUIDE._isA_Move,
    bestPin: RATING_FORMATS_GUIDE._isA_Move,
    great: RATING_FORMATS_GUIDE._isA_Move,
    genius: RATING_FORMATS_GUIDE._isA_Move,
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

    return (
        <div style={{ fontSize: smaller ? "14px" : "", padding: smaller ? "2px" : "", width: smaller ? "46px" : "", backgroundColor: prevChar === '-' ? 'var(--evaluationBarBlack)' : 'var(--evaluationBarWhite)', color: prevChar === '-' ? 'var(--foreground)' : 'var(--foregroundBlack)', filter: prevChar === '-' ? '' : 'brightness(0.9)'}} className="rounded-borderRoundness py-1 font-extrabold w-[61px] text-center">
            {(() => {
                if (evaluation[0] === 'mate' && evaluation[1]) {
                    return prevChar + "M" + (Math.abs(Number(evaluation[1])) - Number(Boolean(best)))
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

export default function Comments(props: { comment?: string, rating?: moveRating, moveSan?: string, evaluation: string[], white: boolean, overallGameComment: string }) {
    const { comment, rating, moveSan, evaluation, white, overallGameComment } = props

    if (!comment || !rating || !moveSan) {
        return (
            <div className="bg-white w-[85%] rounded-borderExtraRoundness p-4 font-bold text-base vertical:text-lg text-foregroundBlack" dangerouslySetInnerHTML={{ __html: overallGameComment }} />
        )
    }

    return (
        <div style={{backgroundColor: "#ffffff"}} className="min-h-44 h-auto w-[85%] p-4 rounded-borderExtraRoundness text-foregroundBlack text-base vertical:text-lg font-bold flex flex-col gap-1">
            <div className="flex flex-row justify-between items-center">
                <div className="flex flex-row items-center gap-2">
                    <RatingSVG draggable rating={rating} size={32} />
                    <span>{moveSan} {RATING_FORMATS[rating].replace('_', RATING_META[rating].label.toLowerCase())}</span>
                </div>
                <FormatEval evaluation={evaluation} white={white} />
            </div>
            <div>
                {comment}
            </div>
        </div>
    )
}