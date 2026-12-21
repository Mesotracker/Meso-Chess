import { CustomLine } from "@/context/analyze"
import { move, moveRating, square } from "@/engine/stockfish"
import { getKeyMoments } from "@/engine/gameReview"
import { useEffect, useMemo, useRef, useState } from "react"
import Comments, { FormatEval } from "./comments"
import { WHITE } from "chess.js"
import GameChart from "../gameChart"
import RatingSVG from "@/components/svg/rating"
import { RATING_META, RATING_ORDER } from "@/engine/ratings"

export const RATING_TEXT_COLORS = RATING_ORDER.reduce((colors, rating) => {
    colors[rating] = RATING_META[rating].textClass
    return colors
}, {} as Record<moveRating, string>)

function getRating(moveNumber: number, rating: moveRating | undefined, prevRating: moveRating | undefined, nextRating: moveRating | undefined, lastBookMove: number): { rating: moveRating, textClass: string } | undefined {
    if (!rating) return

    if (moveNumber === lastBookMove) return { rating, textClass: RATING_TEXT_COLORS[rating] }

    if (rating === 'best' && prevRating === 'basic') return { rating, textClass: RATING_TEXT_COLORS[rating] }

    const importantRatings: moveRating[] = ['critical', 'blunder', 'mistake', 'great', 'tricky', 'genius', 'tacticalBrilliant', 'terminalBrilliant', 'tactical']

    if (importantRatings.includes(rating)) return { rating, textClass: RATING_TEXT_COLORS[rating] }

    return
}

export function getLastBookMove(moves: move[]) {
    for (let i = moves.length - 1; i >= 0; i--) {
        if (moves[i].moveRating === 'book') return i
    }

    return -1
}

export default function Moves(props: { moves: move[], overallGameComment: string, container: HTMLElement, moveNumber: number, setMoveNumber: (moveNumber: number) => void, setAnimation: (animation: boolean) => void, setForward: (forward: boolean) => void, customLine: CustomLine, returnedToNormalGame: square[] | null, analyzingMove: boolean, showKeyMomentNav?: boolean }) {
    const { moves, overallGameComment, container, moveNumber, setMoveNumber, setAnimation, setForward, customLine, analyzingMove, showKeyMomentNav = true } = props

    const [movesHeight, setMovesHeight] = useState(0)

    const componentRef = useRef<HTMLDivElement>(null)
    const commentsRef = useRef<HTMLDivElement>(null)
    const moveListRef = useRef<HTMLUListElement>(null)
    const gameChartRef = useRef<HTMLDivElement>(null)

    const firstMoveBlack = moves[1]?.color === WHITE

    const keyMoments = useMemo(() => getKeyMoments(moves), [moves])
    const previousMoment = useMemo(() => [...keyMoments].reverse().find(moment => moment.index < moveNumber), [keyMoments, moveNumber])
    const nextMoment = useMemo(() => keyMoments.find(moment => moment.index > moveNumber), [keyMoments, moveNumber])

    function jumpToMoment(index: number) {
        const target = Math.min(Math.max(index, 0), Math.max(0, moves.length - 1))
        if (target === moveNumber) return
        setAnimation(false)
        setForward(target > moveNumber)
        setMoveNumber(target)
    }

    function getTurns() {
        const realMoves = moves.slice(1)

        const turns: [number, string | undefined, string | undefined][] = []
        let i = 0

        if (firstMoveBlack) {
            turns.push([1, undefined, realMoves[0].san ?? ''])
            i += 1
        }

        for (; i < realMoves.length; i += 2) {
            const turn = realMoves.slice(i, i + 2) as [move, move]
            const turnNumber = Math.ceil((i + 2) / 2)

            if (turn[1]) {
                turns.push([turnNumber, turn[0].san ?? '', turn[1].san ?? ''])
            } else {
                turns.push([turnNumber, turn[0].san ?? '', undefined])
            }
        }

        return turns
    }

    function scrollToCurrentMove() {
        if (!moveListRef.current) return

        const moveListRow = moveListRef.current.getElementsByTagName('li')[0]
        if (!moveListRow) return

        const turnHeight = moveListRow.offsetHeight

        const gap = 4

        moveListRef.current.scrollTo({
            behavior: moveNumber ? "smooth" : "instant",
            top: (turnHeight * Math.floor((moveNumber - 1) / 2)) + (gap * (Math.floor((moveNumber - 1) / 2))),
        })
    }

    useEffect(scrollToCurrentMove, [moveNumber])

    useEffect(scrollToCurrentMove, [])

    function resizeMoves() {
        if (!componentRef.current || !commentsRef.current || !moveListRef.current || !gameChartRef.current) return

        const totalHeight = componentRef.current.offsetHeight

        const commentsHeight = commentsRef.current.offsetHeight
        const gameChartHeight = gameChartRef.current.offsetHeight

        const newMovesHeight = totalHeight - (commentsHeight + gameChartHeight)

        setMovesHeight(newMovesHeight)
        moveListRef.current.style.height = newMovesHeight ? `${newMovesHeight}px` : '100%'
    }

    useEffect(() => {
        resizeMoves()

        window.addEventListener('resize', resizeMoves)

        return () => window.removeEventListener('resize', resizeMoves)
    }, [])

    useEffect(() => {
        resizeMoves()
    }, [moveNumber, keyMoments.length, customLine.moveNumber])

    function handleMoveClick(number: number) {
        setMoveNumber(number)

        const numberDiff = moveNumber - number

        if (numberDiff === 1) {
            setAnimation(true)
            setForward(false)
        } else if (numberDiff === -1) {
            setAnimation(true)
            setForward(true)
        }
    }

    const lastBookMove = getLastBookMove(moves)

    // Moves always receives an array where the shown move sits at moveNumber,
    // including the combined normal-game and sandbox array.
    const move = moves[moveNumber]
    const previousMove = moveNumber > 0 ? moves[moveNumber - 1] : undefined

    return (
        <div ref={componentRef} className="flex flex-col gap-3 items-center h-full">
            <div ref={commentsRef} className="w-full flex flex-col items-center gap-1.5">
                {showKeyMomentNav && customLine.moveNumber < 0 && keyMoments.length > 0 ? (
                    <div className="w-[85%] flex flex-row items-center justify-between gap-2 text-[11px] font-bold text-foregroundGrey">
                        <button
                            type="button"
                            disabled={!previousMoment}
                            onClick={() => previousMoment && jumpToMoment(previousMoment.index)}
                            className="px-2 py-1 rounded-borderRoundness bg-backgroundBoxBox hover:bg-backgroundBoxBoxHover hover:text-foregroundHighlighted transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                        >
                            ‹ Prev key moment
                        </button>
                        <span className="truncate">{keyMoments.length} key moment{keyMoments.length === 1 ? "" : "s"}</span>
                        <button
                            type="button"
                            disabled={!nextMoment}
                            onClick={() => nextMoment && jumpToMoment(nextMoment.index)}
                            className="px-2 py-1 rounded-borderRoundness bg-backgroundBoxBox hover:bg-backgroundBoxBoxHover hover:text-foregroundHighlighted transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                        >
                            Next key moment ›
                        </button>
                    </div>
                ) : ""}
                <Comments
                    comment={analyzingMove ? previousMove?.comment : move?.comment}
                    rating={analyzingMove ? previousMove?.moveRating : move?.moveRating}
                    moveSan={analyzingMove ? previousMove?.san : move?.san}
                    evaluation={analyzingMove ? previousMove?.previousStaticEvals?.[0] ?? ["cp", "0"] : move?.previousStaticEvals?.[0] ?? ["cp", "0"]}
                    white={analyzingMove ? previousMove?.color === WHITE : move?.color === WHITE}
                    overallGameComment={overallGameComment}
                    bestMoveSan={analyzingMove ? undefined : previousMove?.bestMoveSan}
                    evaluationBefore={analyzingMove ? undefined : previousMove?.previousStaticEvals?.[0]}
                    whiteBefore={analyzingMove ? undefined : previousMove?.color === WHITE}
                    previousPosition={analyzingMove ? undefined : previousMove}
                    currentPosition={analyzingMove ? undefined : move}
                />
            </div>
            <div style={{ display: previousMove ? '' : 'none' }} className="bg-backgroundBoxDarker w-full">
                <div className="w-[85%] font-extrabold text-highlightBest mx-auto flex flex-row items-center gap-2 py-2">
                    <FormatEval best smaller evaluation={previousMove?.previousStaticEvals?.[0] ?? ["cp", "0"]} white={(previousMove?.color ?? WHITE) === WHITE} />
                    <RatingSVG rating="best" size={22} />
                    {previousMove?.bestMoveSan ? `Best move here: ${previousMove.bestMoveSan}` : "Best move here"}
                </div>
            </div>
            <ul style={{height: (movesHeight || '100%')}} ref={moveListRef} className="gap-y-1 overflow-y-auto overflow-x-hidden w-[85%] select-none flex flex-col">
                {getTurns().map((turn, i) => (
                    <li key={i} className="flex flex-row text-foregroundGrey items-center w-full">
                        <span className="font-bold w-[33px]">{turn[0]}.</span>
                        <div className="flex flex-row text-lg font-extrabold flex-grow">
                            {turn.slice(1).map((move, j) => {
                                if (!move) return <div key={`${i}-${j}`} className="w-1/2" />

                                const currentMoveNumber = (i * 2) + j + (firstMoveBlack ? 0 : 1)

                                const isSelected = moveNumber === currentMoveNumber

                                const rating = moves[currentMoveNumber]?.moveRating

                                const prevRating = moves[currentMoveNumber - 1]?.moveRating
                                const nextRating = moves[currentMoveNumber + 1]?.moveRating

                                const shownRating = getRating(currentMoveNumber, rating, prevRating, nextRating, lastBookMove)

                                const fgColorClass = shownRating ? shownRating.textClass : isSelected ? 'text-foregroundHighlighted' : ''

                                return (
                                    <div key={`${i}-${j}`} className="w-1/2 flex flex-row gap-1 items-center">
                                        <button type="button" onClick={() => handleMoveClick(currentMoveNumber)} className="w-[22px] outline-none">{shownRating ? <RatingSVG draggable rating={shownRating.rating} size={22} /> : null}</button>
                                        <button type="button" onClick={() => handleMoveClick(currentMoveNumber)} className={`rounded-borderRoundness outline-none border-b-2 text-left px-2 w-fit ${isSelected ? 'bg-backgroundBoxBox border-backgroundBoxBoxHover' : 'border-transparent'} ${fgColorClass}`}>{move}</button>
                                    </div>
                                )
                            })}
                        </div>
                    </li>
                ))}
            </ul>
            <div ref={gameChartRef} className="flex flex-col items-center">
                <GameChart container={container} moves={moves} moveNumber={moveNumber} setMoveNumber={setMoveNumber} setAnimation={setAnimation} setForward={setForward} />
            </div>
        </div>
    )
}
