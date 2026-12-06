import { players } from "@/context/analyze";
import { MIN_RATED_MOVES } from "@/engine/accuracy";
import Profile from "../../../svg/profile";
import RatingBox from "./ratingBox";

export default function PlayersAccuracy(props: { reducedSummary: boolean, players: players, accuracy: { w: number, b: number }, rated: { w: number, b: number } }) {
    const { players, accuracy, rated } = props

    function displayAccuracy(value: number, count: number) {
        if (count < MIN_RATED_MOVES) return '-'
        return value.toFixed(1)
    }

    function accuracyTitle(count: number) {
        if (count < MIN_RATED_MOVES) return 'Not enough rated moves'
        return `${count} rated moves`
    }

    return (
        <div className="w-[85%] flex flex-col items-end gap-3">
            <div className="reduceSummary:w-[262px] w-[160px] flex flex-row justify-between font-extrabold">
                <div className="reduceSummary:w-20 w-16 flex flex-row justify-center whitespace-nowrap overflow-visible"><span>{players[0].name}</span></div>
                <div className="reduceSummary:w-20 w-16 flex flex-row justify-center whitespace-nowrap overflow-visible"><span>{players[1].name}</span></div>
            </div>
            <div className="flex flex-row w-full justify-between items-center">
                <span className="font-bold text-foregroundGrey reduceSummary:text-lg text-base">Players</span>
                <div className="flex flex-row reduceSummary:w-[262px] w-[160px] justify-between">
                    <div className="reduceSummary:h-20 reduceSummary:w-20 h-16 w-16 flex flex-row justify-center items-end bg-backgroundProfileWhite rounded-borderRoundness">
                        <Profile width={props.reducedSummary ? 58 : 70} height={props.reducedSummary ? 58 : 70} class="fill-foregroundProfileWhite" />
                    </div>
                    <div className="reduceSummary:h-20 reduceSummary:w-20 h-16 w-16 flex flex-row justify-center items-end bg-backgroundProfileBlack rounded-borderRoundness">
                        <Profile width={props.reducedSummary ? 58 : 70} height={props.reducedSummary ? 58 : 70} class="fill-foregroundProfileBlack" />
                    </div>
                </div>
            </div>
            <div className="flex flex-row w-full justify-between items-center">
                <span className="font-bold text-foregroundGrey reduceSummary:text-lg text-base">Accuracy</span>
                <div className="flex flex-row reduceSummary:w-[262px] w-[160px] justify-between">
                    <RatingBox fontSize={props.reducedSummary ? 18 : undefined} width={props.reducedSummary ? 64 : undefined} paddingY={props.reducedSummary ? 4 : undefined} title={accuracyTitle(rated.w)} white>{displayAccuracy(accuracy.w, rated.w)}</RatingBox>
                    <RatingBox fontSize={props.reducedSummary ? 18 : undefined} width={props.reducedSummary ? 64 : undefined} paddingY={props.reducedSummary ? 4 : undefined} title={accuracyTitle(rated.b)}>{displayAccuracy(accuracy.b, rated.b)}</RatingBox>
                </div>
            </div>
        </div>
    )
}
