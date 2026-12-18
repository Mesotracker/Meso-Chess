import { evalToWhiteWinProbability, MIN_RATED_MOVES, parsePlayerRating } from "@/engine/accuracy"
import type { AccuracyModel, accuracyStateId } from "@/engine/accuracy"
import { expectedScoreFor } from "@/engine/ratingStats"
import type { move, result } from "@/engine/stockfish"
import type { players } from "@/context/analyze"

const STATE_LABELS: { id: accuracyStateId, label: string }[] = [
    { id: "ahead", label: "Ahead" },
    { id: "equal", label: "Equal" },
    { id: "behind", label: "Behind" },
]

function signed(value: number, digits = 2) {
    const rounded = Number(value.toFixed(digits))
    return `${rounded >= 0 ? "+" : ""}${rounded}`
}

function accuracyValue(accuracy: number | null, moves: number) {
    if (accuracy === null || moves < MIN_RATED_MOVES) return "-"
    return `${accuracy.toFixed(1)}%`
}

interface TurningPoint {
    index: number,
    san: string,
    mover: "w" | "b",
    swing: number,
    rating: string | null,
}

function findTurningPoint(moves: move[]): TurningPoint | null {
    let best: TurningPoint | null = null

    for (let index = 1; index < moves.length; index++) {
        const before = moves[index - 1]
        const after = moves[index]
        const beforeChance = evalToWhiteWinProbability(before)
        const afterChance = evalToWhiteWinProbability(after)
        if (beforeChance === null || afterChance === null) continue

        const swing = Math.abs(afterChance - beforeChance)
        if (!best || swing > best.swing) {
            best = {
                index,
                san: after.san ?? "",
                mover: after.color === "w" ? "b" : "w",
                swing,
                rating: after.moveRating ?? null,
            }
        }
    }

    return best && best.swing >= 0.1 ? best : null
}

function scoreFromResult(result: result): number | null {
    if (result === "1-0") return 1
    if (result === "0-1") return 0
    if (result === "1/2-1/2") return 0.5
    return null
}

export default function AccuracyDetails(props: {
    model: AccuracyModel,
    players: players,
    moves: move[],
    result?: result,
    onJumpToMove?: (index: number) => void,
}) {
    const { model, players, moves, result, onJumpToMove } = props

    const whiteRating = parsePlayerRating(players[0]?.elo)
    const blackRating = parsePlayerRating(players[1]?.elo)
    const whiteExpected = whiteRating && blackRating ? expectedScoreFor(whiteRating, blackRating) : null
    const actual = result ? scoreFromResult(result) : null
    const turningPoint = findTurningPoint(moves)

    return (
        <div className="w-[85%] flex flex-col gap-3">
            <div className="flex flex-row w-full justify-between items-center">
                <span className="font-bold text-foregroundGrey reduceSummary:text-lg text-base" title="Average centipawn loss: mean evaluation drop in hundredths of a pawn on rated moves.">ACPL</span>
                <div className="flex flex-row reduceSummary:w-[262px] w-[160px] justify-between">
                    <span className="w-16 text-center text-sm font-extrabold text-foreground" title="White average centipawn loss">
                        {model.acpl.w === null ? "-" : model.acpl.w.toFixed(0)}
                    </span>
                    <span className="w-16 text-center text-sm font-extrabold text-foreground" title="Black average centipawn loss">
                        {model.acpl.b === null ? "-" : model.acpl.b.toFixed(0)}
                    </span>
                </div>
            </div>

            {STATE_LABELS.map(state => (
                <div key={state.id} className="flex flex-row w-full justify-between items-center">
                    <span className="font-bold text-foregroundGrey" title={`Accuracy when the player's win chance before the move is ${state.id === "ahead" ? "above 65%" : state.id === "behind" ? "below 35%" : "between 35% and 65%"}`}>
                        Accuracy {state.label.toLowerCase()}
                    </span>
                    <div className="flex flex-row reduceSummary:w-[262px] w-[160px] justify-between">
                        <span className="w-16 text-center text-xs font-extrabold text-foreground" title={`${model.state.w[state.id].moves} rated white moves`}>
                            {accuracyValue(model.state.w[state.id].accuracy, model.state.w[state.id].moves)}
                        </span>
                        <span className="w-16 text-center text-xs font-extrabold text-foreground" title={`${model.state.b[state.id].moves} rated black moves`}>
                            {accuracyValue(model.state.b[state.id].accuracy, model.state.b[state.id].moves)}
                        </span>
                    </div>
                </div>
            ))}

            <div className="bg-backgroundBoxBox rounded-borderRoundness px-3 py-2 flex flex-col gap-1">
                <span className="text-xs uppercase tracking-wide font-bold text-foregroundGrey">Score vs expectation</span>
                {whiteExpected !== null && actual !== null ? (
                    <span className="text-xs text-foregroundGrey leading-snug">
                        White expected <span className="font-bold text-foreground">{(whiteExpected * 100).toFixed(0)}%</span>, scored <span className="font-bold text-foreground">{(actual * 100).toFixed(0)}%</span> ({signed((actual - whiteExpected) * 100, 0)} points).
                        Black expected <span className="font-bold text-foreground">{((1 - whiteExpected) * 100).toFixed(0)}%</span>, scored <span className="font-bold text-foreground">{((1 - actual) * 100).toFixed(0)}%</span>.
                    </span>
                ) : (
                    <span className="text-xs text-foregroundGrey">Needs pre-game ratings and a finished result.</span>
                )}
            </div>

            {turningPoint ? (
                <div className="bg-backgroundBoxBox rounded-borderRoundness px-3 py-2 flex flex-row flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0">
                        <span className="text-xs uppercase tracking-wide font-bold text-foregroundGrey">Turning point</span>
                        <p className="text-sm font-bold text-foreground">
                            Move {Math.ceil(turningPoint.index / 2)}{turningPoint.mover === "w" ? "." : "..."} {turningPoint.san}
                            <span className="font-normal text-foregroundGrey"> · {turningPoint.mover === "w" ? "White" : "Black"} · largest win-chance swing {Math.round(turningPoint.swing * 100)}%</span>
                        </p>
                    </div>
                    {onJumpToMove ? (
                        <button
                            type="button"
                            onClick={() => onJumpToMove(turningPoint.index)}
                            className="px-3 py-1.5 rounded-borderRoundness bg-backgroundBox text-xs font-bold text-foregroundGrey hover:bg-backgroundBoxBoxHover hover:text-foregroundHighlighted transition-colors"
                        >
                            Go to move
                        </button>
                    ) : ""}
                </div>
            ) : ""}
        </div>
    )
}
