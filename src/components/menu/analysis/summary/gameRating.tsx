import { moveRating } from "@/engine/stockfish"
import { accuracyPhases, accuracyToElo, BASE_ACCURACY_ANCHOR, BASE_ELO_ANCHOR, getRatingPhase, MIN_RATED_MOVES, OPPONENT_RATING_MARGIN, PRIOR_RATING, ratingEventCounts } from "@/engine/accuracy"
import RatingBox from "./ratingBox"
import RatingSVG from "@/components/svg/rating"

function topElo(elo: number) {
    const MAX_ELO = 3000

    if (elo > MAX_ELO) return `${MAX_ELO}+`
    else return String(elo)
}

function RatingIcon(props: { ratingPhase: { rating: moveRating | null, accuracy: string | null }, titleText: string }) {
    const { titleText, ratingPhase } = props
    const { rating, accuracy } = ratingPhase

    if (!rating || !accuracy) return <span className="text-xl" title="Not enough moves to evaluate this phase.">-</span>

    return <RatingSVG draggable rating={rating} size={30} title={titleText + ': ' + accuracy} />
}

export default function GameRating(props: { reducedSummary: boolean, accuracy: { w: number, b: number }, rated: { w: number, b: number }, accuracyPhases: accuracyPhases, events: { w: ratingEventCounts, b: ratingEventCounts }, opponentRatings: { w: number | null, b: number | null } }) {
    const { accuracy, accuracyPhases, rated, reducedSummary, events, opponentRatings } = props

    function estimatedRating(value: number, count: number, ratingEvents: ratingEventCounts, opponentRating: number | null) {
        if (count < MIN_RATED_MOVES) return '-'
        return topElo(accuracyToElo(value, count, ratingEvents, opponentRating))
    }

    function ratingTitle(count: number, opponentRating: number | null) {
        if (count < MIN_RATED_MOVES) return 'Not enough rated moves'
        const cap = opponentRating ? ` Ratings above the opponent's level are pulled down on a curve that levels off at ${opponentRating + OPPONENT_RATING_MARGIN} Elo (opponent rating + ${OPPONENT_RATING_MARGIN}).` : ''
        return `Base rating from accuracy (${BASE_ACCURACY_ANCHOR}% is about ${BASE_ELO_ANCHOR} Elo), then adjusted for the moves played: brilliants and great moves add, basic moves cost a little, mistakes, blunders and critical moves cost more. Short games are pulled toward ${PRIOR_RATING} Elo.${cap} ${count} rated moves.`
    }

    return (
        <div className="w-[85%] flex flex-col items-end gap-3">
            <div className="flex flex-row w-full justify-between items-center">
                <span className="font-bold text-foregroundGrey reduceSummary:text-lg text-base" title="Base rating from accuracy, adjusted for the moves played. Short games are pulled toward the middle.">{reducedSummary ? '' : 'Game '}Rating</span>
                <div className="flex flex-row reduceSummary:w-[262px] reduceSummary:min-w-[262px] min-w-[160px] w-[160px] justify-between">
                    <RatingBox fontSize={reducedSummary ? 18 : undefined} width={reducedSummary ? 64 : undefined} paddingY={reducedSummary ? 4 : undefined} title={ratingTitle(rated.w, opponentRatings.w)} white>{estimatedRating(accuracy.w, rated.w, events.w, opponentRatings.w)}</RatingBox>
                    <RatingBox fontSize={reducedSummary ? 18 : undefined} width={reducedSummary ? 64 : undefined} paddingY={reducedSummary ? 4 : undefined} title={ratingTitle(rated.b, opponentRatings.b)}>{estimatedRating(accuracy.b, rated.b, events.b, opponentRatings.b)}</RatingBox>
                </div>
            </div>
            <div className="flex flex-row w-full justify-between items-center">
                <span className="font-bold text-foregroundGrey reduceSummary:text-lg text-base">Opening</span>
                <div className="flex flex-row reduceSummary:w-[262px] w-[160px] justify-between">
                    <div className="reduceSummary:w-20 w-16 flex items-center justify-center select-none"><RatingIcon ratingPhase={getRatingPhase(accuracyPhases.opening.w)} titleText="Opening Accuracy" /></div>
                    <div className="reduceSummary:w-20 w-16 flex items-center justify-center select-none"><RatingIcon ratingPhase={getRatingPhase(accuracyPhases.opening.b)} titleText="Opening Accuracy" /></div>
                </div>
            </div>
            <div className="flex flex-row w-full justify-between items-center">
                <span className="font-bold text-foregroundGrey reduceSummary:text-lg text-base">Midgame</span>
                <div className="flex flex-row reduceSummary:w-[262px] w-[160px] justify-between">
                    <div className="reduceSummary:w-20 w-16 flex items-center justify-center select-none"><RatingIcon ratingPhase={getRatingPhase(accuracyPhases.middlegame.w)} titleText="Middlegame Accuracy" /></div>
                    <div className="reduceSummary:w-20 w-16 flex items-center justify-center select-none"><RatingIcon ratingPhase={getRatingPhase(accuracyPhases.middlegame.b)} titleText="Middlegame Accuracy" /></div>
                </div>
            </div>
            <div className="flex flex-row w-full justify-between items-center">
                <span className="font-bold text-foregroundGrey reduceSummary:text-lg text-base">Endgame</span>
                <div className="flex flex-row reduceSummary:w-[262px] w-[160px] justify-between">
                    <div className="reduceSummary:w-20 w-16 flex items-center justify-center select-none"><RatingIcon ratingPhase={getRatingPhase(accuracyPhases.endgame.w)} titleText="Endgame Accuracy" /></div>
                    <div className="reduceSummary:w-20 w-16 flex items-center justify-center select-none"><RatingIcon ratingPhase={getRatingPhase(accuracyPhases.endgame.b)} titleText="Endgame Accuracy" /></div>
                </div>
            </div>
        </div>
    )
}
