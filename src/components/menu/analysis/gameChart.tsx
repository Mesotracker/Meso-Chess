import { move, moveRating } from "@/engine/stockfish"
import { useEffect, useMemo, useState } from "react"
import { getLastBookMove } from "./moves/moves"
import { getRatingCssVar, getRatingLabel } from "@/engine/ratings"

function importantCssVar(rating: moveRating) {
    return getRatingCssVar(rating).slice(2)
}

function isImportantMove(moveNumber: number, rating: moveRating | undefined, prevRating: moveRating | undefined, lastBookMove: number): string | undefined {
    if (!rating) return

    if (moveNumber === lastBookMove) return importantCssVar('book')
    if (rating === 'best' && prevRating === 'basic') return importantCssVar('best')

    const importantRatings: moveRating[] = ['critical', 'blunder', 'mistake', 'great', 'tricky', 'genius', 'tacticalBrilliant', 'terminalBrilliant', 'tactical']
    if (importantRatings.includes(rating)) return importantCssVar(rating)

    return
}

function clamp(value: number, min: number, max: number) {
    return Math.min(Math.max(value, min), max)
}

function plyLabel(index: number, san?: string) {
    if (index <= 0) return "Start position"
    const number = Math.ceil(index / 2)
    return `${number}${index % 2 === 1 ? "." : "..."} ${san ?? ""}`.trim()
}

export default function GameChart(props: { moves: move[], container: HTMLElement, moveNumber: number, setMoveNumber: (moveNumber: number) => void, setAnimation: (animation: boolean) => void, setForward: (forward: boolean) => void }) {
    const { moves, container, moveNumber, setMoveNumber, setAnimation, setForward } = props

    const [hoveredMove, setHoveredMove] = useState<number | null>(null)
    const [size, setSize] = useState({ width: 400, height: 96 })

    const totalMoves = Math.max(0, moves.length - 1)
    const lastBookMove = useMemo(() => getLastBookMove(moves), [moves])

    const importantMoves = useMemo(() => moves.map((entry, i) => {
        const rating = entry?.moveRating
        const previousRating = moves[i - 1]?.moveRating
        return { color: isImportantMove(i, rating, previousRating, lastBookMove), move: entry }
    }), [moves, lastBookMove])

    const hoveredMoveX = hoveredMove === null ? NaN : getMoveX(hoveredMove, totalMoves) * size.width
    const moveNumberX = getMoveX(moveNumber, totalMoves) * size.width

    useEffect(() => {
        function setRealSize() {
            setSize({ width: container.offsetWidth * 0.85, height: 96 })
        }

        setRealSize()

        window.addEventListener('resize', setRealSize)

        return () => window.removeEventListener('resize', setRealSize)
    }, [container])

    function moveFromClientX(clientX: number, svg: SVGSVGElement) {
        if (totalMoves <= 0) return null
        const rect = svg.getBoundingClientRect()
        if (!rect.width) return null
        const ratio = clamp((clientX - rect.left) / rect.width, 0, 1)
        return clamp(Math.round(ratio * totalMoves), 0, totalMoves)
    }

    function hoverMove(e: React.PointerEvent<SVGSVGElement>) {
        const target = moveFromClientX(e.clientX, e.currentTarget)
        setHoveredMove(target)
    }

    function changeMoveNumber(e: React.MouseEvent<SVGSVGElement>) {
        // Read the pointer position directly so a tap or fast click works even
        // when no pointer-move event happened first.
        const target = moveFromClientX(e.clientX, e.currentTarget)
        if (target === null) return

        setHoveredMove(target)
        if (target === moveNumber) return

        if (Math.abs(moveNumber - target) === 1) setAnimation(true)
        setForward(target > moveNumber)
        setMoveNumber(target)
    }

    function getMoveY(entry: move, index: number) {
        const OLD_PERCENTS = [-400, 400]
        const NEW_PERCENTS = [0.075, 0.925]

        const advantage = entry.previousStaticEvals?.[0] ?? ['cp', "0"]
        const whiteMoving = index % 2 === 0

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
            percent = clamp(rawPercent, NEW_PERCENTS[0], NEW_PERCENTS[1])
        }

        return percent
    }

    function getMoveX(index: number, maxNumber: number) {
        if (maxNumber <= 0 || !Number.isFinite(index)) return NaN
        return index / maxNumber
    }

    function handleKeyDown(e: React.KeyboardEvent<SVGSVGElement>) {
        let target: number | null = null
        if (e.key === 'ArrowLeft') target = moveNumber - 1
        else if (e.key === 'ArrowRight') target = moveNumber + 1
        else if (e.key === 'Home') target = 0
        else if (e.key === 'End') target = totalMoves
        else return

        e.preventDefault()
        e.stopPropagation()

        if (target === null) return
        target = clamp(target, 0, totalMoves)
        if (target === moveNumber) return

        setHoveredMove(target)
        setAnimation(Math.abs(moveNumber - target) === 1)
        setForward(target > moveNumber)
        setMoveNumber(target)
    }

    const currentRating = moves[moveNumber]?.moveRating
    const strokeColor = currentRating && currentRating !== 'forced' ? importantCssVar(currentRating) : 'foregroundGrey'
    const hasChartPath = totalMoves > 0

    const activeIndex = hoveredMove ?? moveNumber
    const activeMove = moves[activeIndex]
    const activeText = `${plyLabel(activeIndex, activeMove?.san)}${activeMove?.moveRating ? ` · ${getRatingLabel(activeMove.moveRating)}` : ""}`
    const showHoverLabel = hoveredMove !== null && hoveredMove !== moveNumber

    return (
        <div className="flex flex-col gap-1" style={{ width: size.width }}>
            <svg
                onClick={changeMoveNumber}
                onPointerMove={hoverMove}
                onPointerLeave={() => setHoveredMove(null)}
                onKeyDown={handleKeyDown}
                tabIndex={0}
                role="slider"
                aria-orientation="horizontal"
                aria-label="Game evaluation chart. Click or tap to jump to a move, or use the left and right arrow keys."
                aria-valuemin={0}
                aria-valuemax={totalMoves}
                aria-valuenow={clamp(moveNumber, 0, totalMoves)}
                aria-valuetext={activeText}
                width={size.width}
                height={size.height}
                className="bg-evaluationBarBlack rounded-borderRoundness focus:outline-none focus-visible:ring-2 focus-visible:ring-backgroundBoxBoxHighlighted cursor-pointer touch-manipulation"
            >
                {hasChartPath ? (
                    <path fill="#ffffff"
                        d={`M 0 ${size.height * 0.5} ${moves.map((entry, index) => {
                            const xRelation = getMoveX(index, totalMoves)
                            const yRelation = 1 - getMoveY(entry, index)

                            const x = size.width * xRelation
                            const y = size.height * yRelation

                            return `L ${x} ${y}`
                        }).join(" ")
                            } L ${size.width} ${size.height} L 0 ${size.height}`}
                    />
                ) : ''}
                <line x1={0} y1={size.height / 2} x2={size.width} y2={size.height / 2} className="stroke-foregroundGrey opacity-75 stroke-2" />
                { Number.isFinite(hoveredMoveX) ? <line x1={hoveredMoveX} y1={size.height} x2={hoveredMoveX} y2={0} className="stroke-foregroundGrey opacity-50 stroke-2" /> : '' }
                { Number.isFinite(moveNumberX) ? <line style={{display: !moveNumber ? 'none' : '', stroke: `var(--${strokeColor})`}} x1={moveNumberX} y1={size.height} x2={moveNumberX} y2={0} className="stroke-[4px]" /> : '' }
                { importantMoves.map((entry, i) => {
                    if (!(entry.color || (i === moveNumber && moveNumber))) return

                    const xRelation = getMoveX(i, totalMoves)
                    const yRelation = 1 - getMoveY(entry.move, i)

                    const x = size.width * xRelation
                    const y = size.height * yRelation

                    if (!Number.isFinite(x) || !Number.isFinite(y)) return

                    return <circle key={i} style={{fill: `var(--${entry.color ?? strokeColor})`}} cx={x} cy={y} r={5} />
                }) }
            </svg>
            <div className="flex flex-row justify-between gap-2 text-[11px] text-foregroundGrey" style={{ width: size.width }}>
                <span className="truncate">{showHoverLabel ? `${activeText}` : `${plyLabel(moveNumber, moves[moveNumber]?.san)}${moves[moveNumber]?.moveRating ? ` · ${getRatingLabel(moves[moveNumber].moveRating as moveRating)}` : ""}`}</span>
                <span className="shrink-0">Click or tap · ← →</span>
            </div>
        </div>
    )
}
