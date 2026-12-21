import { memo } from "react"
import { moveRating } from "@/engine/stockfish"
import { accuracyPhases, accuracyToElo, accuracyToPhaseElo, avg, BASE_ACCURACY_ANCHOR, BASE_ELO_ANCHOR, getRatingPhase, MIN_RATED_MOVES, OPPONENT_RATING_MARGIN, PRIOR_RATING, ratingEventCounts, accuracyPhaseId, phaseEventCounts } from "@/engine/accuracy"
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

    return <RatingSVG draggable rating={rating} size={26} title={titleText + ': ' + accuracy} />
}

const PHASES: { id: accuracyPhaseId, label: string }[] = [
    { id: "opening", label: "Opening" },
    { id: "middlegame", label: "Middlegame" },
    { id: "endgame", label: "Endgame" },
]

function GameRating(props: { reducedSummary: boolean, accuracy: { w: number, b: number }, rated: { w: number, b: number }, accuracyPhases: accuracyPhases, phaseEvents: phaseEventCounts, events: { w: ratingEventCounts, b: ratingEventCounts }, opponentRatings: { w: number | null, b: number | null } }) {
    const { accuracy, accuracyPhases, phaseEvents, rated, reducedSummary, events, opponentRatings } = props

    function estimatedRating(value: number, count: number, ratingEvents: ratingEventCounts, opponentRating: number | null) {
        if (count < MIN_RATED_MOVES) return '-'
        return topElo(accuracyToElo(value, count, ratingEvents, opponentRating))
    }

    function ratingTitle(count: number, opponentRating: number | null) {
        if (count < MIN_RATED_MOVES) return 'Not enough rated moves'
        const cap = opponentRating ? ` Ratings above the opponent's level are pulled down on a curve that levels off at ${opponentRating + OPPONENT_RATING_MARGIN} Elo (opponent rating + ${OPPONENT_RATING_MARGIN}).` : ''
        return `Base rating from accuracy (${BASE_ACCURACY_ANCHOR}% is about ${BASE_ELO_ANCHOR} Elo), then adjusted for the moves played: brilliants and great moves add, basic moves cost a little, mistakes, blunders and critical moves cost more. Short games are pulled toward ${PRIOR_RATING} Elo.${cap} ${count} rated moves.`
    }

    function phaseCell(phaseId: accuracyPhaseId, color: "w" | "b") {
        const values = accuracyPhases[phaseId][color]
        const count = values.length
        const phase = getRatingPhase(values)

        if (!phase.rating || !phase.accuracy) {
            return <span className="text-xs font-bold text-foregroundGrey" title={`Needs at least ${MIN_RATED_MOVES} rated moves (has ${count}).`}>-</span>
        }

        const accuracyValue = avg(values)
        const elo = accuracyToPhaseElo(accuracyValue, count, rated[color], phaseEvents[phaseId][color], phaseId, opponentRatings[color])
        const label = PHASES.find(entry => entry.id === phaseId)?.label ?? phaseId
        const caption = `${label} accuracy: ${phase.accuracy}% over ${count} rated moves${elo !== null ? ` · ${elo} Elo` : ""}`

        return (
            <div className="flex flex-col items-center justify-center gap-0.5" title={caption}>
                <RatingIcon ratingPhase={phase} titleText={`${label} Accuracy`} />
                <span className="text-[10px] font-bold text-foregroundGrey leading-none">{phase.accuracy}%</span>
            </div>
        )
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
            {PHASES.map(phase => (
                <div key={phase.id} className="flex flex-row w-full justify-between items-center">
                    <span className="font-bold text-foregroundGrey reduceSummary:text-lg text-base">{phase.label}</span>
                    <div className="flex flex-row reduceSummary:w-[262px] w-[160px] justify-between">
                        <div className="reduceSummary:w-20 w-16 min-h-[42px] flex items-center justify-center select-none">{phaseCell(phase.id, "w")}</div>
                        <div className="reduceSummary:w-20 w-16 min-h-[42px] flex items-center justify-center select-none">{phaseCell(phase.id, "b")}</div>
                    </div>
                </div>
            ))}
        </div>
    )
}

export default memo(GameRating)
