import { useEffect, useMemo, useRef, useState } from "react";
import { players } from "@/context/analyze";
import RatingCount from "./ratingCount";
import PlayersAccuracy from "./playersAccuracy";
import GameRating from "./gameRating";
import type { move, result } from "@/engine/stockfish";
import { getAccuracyModel, parsePlayerRating } from "@/engine/accuracy";
import AccuracyDetails from "./accuracyDetails";
import GameChart from "../gameChart";
import AccuracyChart from "./accuracyChart";
import RatingMethodology from "@/components/report/ratingMethodology";
import { reduceSummary } from "../../../../../tailwind.config";

export default function Summary(props: { moves: move[], container: HTMLElement, players: players, result: result, moveNumber: number, setMoveNumber: (moveNumber: number) => void, setAnimation: (animation: boolean) => void, setForward: (forward: boolean) => void }) {
    const { moves, container, players, result, moveNumber, setMoveNumber, setAnimation, setForward } = props

    const [reducedSummary, setReducedSummary] = useState(false)

    const componentRef = useRef<HTMLDivElement>(null)

    const accuracyModel = useMemo(() => getAccuracyModel(moves), [moves])
    const whiteRating = parsePlayerRating(players[0]?.elo)
    const blackRating = parsePlayerRating(players[1]?.elo)
    const opponentRatings = { w: blackRating, b: whiteRating }

    useEffect(() => {
        const observer = new ResizeObserver(entries => {
            entries.forEach(() => {
                setReducedSummary(window.innerWidth < reduceSummary)
            })
        })

        const component = componentRef.current

        if (!component) return
        observer.observe(component)
    }, [])

    return (
        <div ref={componentRef} className="flex flex-col gap-3 items-center">
            <GameChart setMoveNumber={setMoveNumber} moves={moves} container={container} moveNumber={moveNumber} setAnimation={setAnimation} setForward={setForward} />
            <AccuracyChart series={accuracyModel.series} />
            <PlayersAccuracy reducedSummary={reducedSummary} accuracy={accuracyModel.total} rated={accuracyModel.rated} players={players} events={accuracyModel.events} opponentRatings={opponentRatings} />
            <AccuracyDetails
                model={accuracyModel}
                players={players}
                moves={moves}
                result={result}
                onJumpToMove={index => {
                    setAnimation(false);
                    setForward(true);
                    setMoveNumber(index);
                }}
            />
            <hr className="border-neutral-600 w-[85%]" />
            <RatingCount moves={moves} />
            <hr className="border-neutral-600 w-[85%]" />
            <GameRating reducedSummary={reducedSummary} accuracy={accuracyModel.total} rated={accuracyModel.rated} accuracyPhases={accuracyModel.phases} events={accuracyModel.events} opponentRatings={opponentRatings} />
            <RatingMethodology className="w-[85%]" />
        </div>
    )
}
