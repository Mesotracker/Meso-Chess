import { move, moveRating } from "@/engine/stockfish"
import { useEffect, useState } from "react"
import { getLastBookMove } from "./moves/moves"
import { getRatingCssVar } from "@/engine/ratings"

function importantCssVar(rating: moveRating) {
    return getRatingCssVar(rating).slice(2)
}

function isImportantMove(moveNumber: number, rating: moveRating | undefined, prevRating: moveRating | undefined, nextRating: moveRating | undefined, lastBookMove: number): string | undefined {
    if (!rating) return

    if (moveNumber === lastBookMove) return importantCssVar('book')
    if (rating === 'best' && prevRating === 'basic') return importantCssVar('best')

    const importantRatings: moveRating[] = ['critical', 'blunder', 'mistake', 'great', 'genius', 'tacticalBrilliant', 'terminalBrilliant', 'tactical']
    if (importantRatings.includes(rating)) return importantCssVar(rating)

    return
}

export default function GameChart(props: { moves: move[], container: HTMLElement, moveNumber: number, setMoveNumber: (moveNumber: number) => void, setAnimation: (animation: boolean) => void, setForward: (forward: boolean) => void }) {
    const { moves, container, moveNumber, setMoveNumber, setAnimation, setForward } = props

    const [hoveredMove, setHoveredMove] = useState(NaN)
    const [importantMoves, setImportantMoves] = useState<{color: (string|undefined), move: move}[]>([])
    const [size, setSize] = useState({ width: 400, height: 96 })

    const totalMoves = moves.length - 1
    const hoveredMoveX = getMoveX(hoveredMove, totalMoves) * size.width
    const moveNumberX = getMoveX(moveNumber, totalMoves) * size.width

    useEffect(() => {
        function setRealSize() {
            setSize({ width: container.offsetWidth * 0.85, height: 96 })
        }

        setRealSize()

        window.addEventListener('resize', setRealSize)

        return () => window.removeEventListener('resize', setRealSize)
    }, [])

    useEffect(() => {
        const newImportantMoves = moves.map((move, i) => {
            const rating = move.moveRating
            const previousRating = moves[i - 1]?.moveRating
            const nextRating = moves[i + 1]?.moveRating

            return {color: isImportantMove(i, rating, previousRating, nextRating, lastBookMove), move: move}
        })

        setImportantMoves(newImportantMoves)
    }, [moves])

    function hoverMove(e: React.MouseEvent) {
        if (totalMoves <= 0) return

        const svg = e.currentTarget as SVGAElement
        const svgPosition = svg.getBoundingClientRect().x

        const mousePosition = e.clientX

        const mouseInSvgPosition = mousePosition - svgPosition

        const moveSize = size.width / totalMoves
        if (!moveSize) return

        const move = Math.round(mouseInSvgPosition / moveSize)

        setHoveredMove(move)
    }

    function changeMoveNumber() {
        // The chart can be clicked before the pointer ever moved over it (touch,
        // keyboard, fast clicks), so there may be no hovered move. Never write a
        // non-finite or out-of-range move number into the app state.
        if (!Number.isFinite(hoveredMove)) return

        const target = Math.min(Math.max(Math.round(hoveredMove), 0), totalMoves)
        if (target === moveNumber) return

        if (Math.abs(moveNumber - target) === 1) {
            setAnimation(true)
        }
        if (target > moveNumber) {
            setForward(true)
        } else {
            setForward(false)
        }
        setMoveNumber(target)
    }

    function getMoveY(move: move, moveNumber: number) {
        const OLD_PERCENTS = [-400, 400]
        const NEW_PERCENTS = [0.075, 0.925]

        const advantage = move.previousStaticEvals?.[0] ?? ['cp', "0"]
        const whiteMoving = moveNumber % 2 === 0

        const parsedAdvantage = Number(advantage[1])
        const advantageAmount = (Number.isFinite(parsedAdvantage) ? parsedAdvantage : 0) * (whiteMoving ? 1 : -1)

        const rawPercent = ((advantageAmount - OLD_PERCENTS[0]) * (NEW_PERCENTS[1] - NEW_PERCENTS[0])) / (OLD_PERCENTS[1] - OLD_PERCENTS[0]) + NEW_PERCENTS[0]
        let percent
        if (advantage[0] === 'mate') {
            if (advantage[1]) {
                percent = advantageAmount >= 0 ? 1 : 0
            } else {
                percent = whiteMoving ? 0 : 1
            }
        } else {
            percent = Math.min(Math.max(rawPercent, NEW_PERCENTS[0]), NEW_PERCENTS[1])
        }

        return percent
    }

    function getMoveX(moveNumber: number, maxNumber: number) {
        if (maxNumber <= 0 || !Number.isFinite(moveNumber)) return NaN
        return moveNumber / maxNumber
    }

    function handleKeyDown(e: React.KeyboardEvent<SVGSVGElement>) {
        if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
        e.preventDefault()
        const target = Math.min(Math.max(moveNumber + (e.key === 'ArrowRight' ? 1 : -1), 0), totalMoves)
        if (target === moveNumber) return
        setAnimation(Math.abs(moveNumber - target) === 1)
        setForward(target > moveNumber)
        setMoveNumber(target)
    }

    const lastBookMove = getLastBookMove(moves)
    const currentRating = moves[moveNumber]?.moveRating
    const strokeColor = currentRating && currentRating !== 'forced' ? importantCssVar(currentRating) : 'foregroundGrey'
    const hasChartPath = totalMoves > 0

    return (
        <svg
            onClick={changeMoveNumber}
            onMouseMove={hoverMove}
            onMouseLeave={() => setHoveredMove(NaN)}
            onKeyDown={handleKeyDown}
            tabIndex={0}
            role="img"
            aria-label="Game evaluation chart. Click to jump to a move, or use left and right arrow keys."
            width={size.width}
            height={size.height}
            className="bg-evaluationBarBlack rounded-borderRoundness focus:outline-none focus-visible:ring-2 focus-visible:ring-backgroundBoxBoxHighlighted"
        >
            {hasChartPath ? (
                <path fill="#ffffff"
                    d={`M 0 ${size.height * 0.5} ${moves.map((move, moveNumber) => {
                        const xRelation = getMoveX(moveNumber, totalMoves)
                        const yRelation = 1 - getMoveY(move, moveNumber)

                        const x = size.width * xRelation
                        const y = size.height * yRelation

                        return `L ${x} ${y}`
                    }).join(" ")
                        } L ${size.width} ${size.height} L 0 ${size.height}`}
                />
            ) : ''}
            <line x1={0} y1={size.height / 2} x2={size.width} y2={size.height / 2} className="stroke-foregroundGrey opacity-75 stroke-2" />
            { isNaN(hoveredMoveX) ? '' : <line x1={hoveredMoveX} y1={size.height} x2={hoveredMoveX} y2={0} className="stroke-foregroundGrey opacity-50 stroke-2" /> }
            { isNaN(moveNumberX) ? '' : <line style={{display: !moveNumber ? 'none' : '', stroke: `var(--${strokeColor})`}} x1={moveNumberX} y1={size.height} x2={moveNumberX} y2={0} className="stroke-[4px]" /> }
            { importantMoves.map((move, i) => {
                if (!(move.color || (i === moveNumber && moveNumber))) return

                const xRelation = getMoveX(i, totalMoves)
                const yRelation = 1 - getMoveY(move.move, i)

                const x = size.width * xRelation
                const y = size.height * yRelation

                if (!Number.isFinite(x) || !Number.isFinite(y)) return

                return <circle key={i} style={{fill: `var(--${move.color ?? strokeColor})`}} cx={x} cy={y} r={5} />
            }) }
        </svg>
    )
}