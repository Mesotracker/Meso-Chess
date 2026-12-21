import { useEffect, useMemo, useRef, useState } from "react"
import type { AccuracyPoint } from "@/engine/accuracy"

const HEIGHT = 150
const PADDING_X = 10
const PADDING_Y = 14

function linePoints(points: AccuracyPoint[], maxMove: number, width: number) {
    return points.map(point => {
        const x = PADDING_X + (point.moveNumber / maxMove) * Math.max(0, width - PADDING_X * 2)
        const y = PADDING_Y + (1 - point.accuracy / 100) * (HEIGHT - PADDING_Y * 2)
        return { ...point, x, y }
    })
}

function clamp(value: number, min: number, max: number) {
    return Math.min(Math.max(value, min), max)
}

function nearestPoint(points: AccuracyPoint[], move: number) {
    if (!points.length) return null
    return points.reduce((best, point) => Math.abs(point.moveNumber - move) < Math.abs(best.moveNumber - move) ? point : best)
}

export default function AccuracyChart(props: {
    series: { w: AccuracyPoint[], b: AccuracyPoint[] },
    moveNumber?: number,
    totalMoves?: number,
    onJumpToMove?: (index: number) => void,
}) {
    const { series, moveNumber = 0, totalMoves, onJumpToMove } = props

    const containerRef = useRef<HTMLDivElement>(null)
    const svgRef = useRef<SVGSVGElement>(null)
    const [width, setWidth] = useState(400)
    const [hoveredMove, setHoveredMove] = useState<number | null>(null)

    useEffect(() => {
        function resize() {
            setWidth(containerRef.current?.offsetWidth ?? 400)
        }

        resize()

        window.addEventListener("resize", resize)
        return () => window.removeEventListener("resize", resize)
    }, [])

    const maxMove = useMemo(() => {
        let max = Math.max(1, totalMoves ?? 0)
        for (const point of series.w) max = Math.max(max, point.moveNumber)
        for (const point of series.b) max = Math.max(max, point.moveNumber)
        return max
    }, [series, totalMoves])
    const hasData = series.w.length >= 2 || series.b.length >= 2
    const currentMove = clamp(moveNumber, 0, maxMove)

    const whitePoints = useMemo(() => linePoints(series.w, maxMove, width), [series.w, maxMove, width])
    const blackPoints = useMemo(() => linePoints(series.b, maxMove, width), [series.b, maxMove, width])
    const currentX = PADDING_X + (currentMove / maxMove) * Math.max(0, width - PADDING_X * 2)
    const hoveredX = hoveredMove === null ? null : PADDING_X + (hoveredMove / maxMove) * Math.max(0, width - PADDING_X * 2)

    function polyline(points: ReturnType<typeof linePoints>) {
        return points.map(point => `${point.x},${point.y}`).join(" ")
    }

    function moveFromClientX(clientX: number) {
        const svg = svgRef.current
        if (!svg) return null

        const rect = svg.getBoundingClientRect()
        if (!rect.width || maxMove <= 0) return null

        const padding = PADDING_X * (rect.width / Math.max(1, width))
        const usable = Math.max(1, rect.width - padding * 2)
        const fraction = clamp((clientX - rect.left - padding) / usable, 0, 1)
        return clamp(Math.round(fraction * maxMove), 0, maxMove)
    }

    function jumpTo(clientX: number) {
        if (!onJumpToMove) return
        const target = moveFromClientX(clientX)
        if (target === null) return
        setHoveredMove(target)
        if (target !== currentMove) onJumpToMove(target)
    }

    function handleKeyDown(e: React.KeyboardEvent<SVGSVGElement>) {
        if (!onJumpToMove) return

        let target: number | null = null
        if (e.key === "ArrowLeft") target = currentMove - 1
        else if (e.key === "ArrowRight") target = currentMove + 1
        else if (e.key === "Home") target = 0
        else if (e.key === "End") target = maxMove
        else return

        e.preventDefault()
        e.stopPropagation()

        const next = clamp(target, 0, maxMove)
        setHoveredMove(null)
        if (next !== currentMove) onJumpToMove(next)
    }

    function hoverDetails() {
        const move = hoveredMove ?? currentMove
        const whitePoint = nearestPoint(series.w, move)
        const blackPoint = nearestPoint(series.b, move)
        const parts = [`Move ${move}`]

        if (whitePoint) parts.push(`White ${whitePoint.accuracy.toFixed(0)}%`)
        if (blackPoint) parts.push(`Black ${blackPoint.accuracy.toFixed(0)}%`)

        return parts.join(" · ")
    }

    return (
        <div ref={containerRef} className="w-[85%] flex flex-col gap-2">
            <div className="flex flex-row justify-between items-center">
                <span className="font-bold text-foregroundGrey reduceSummary:text-lg text-base">Accuracy over time</span>
                <div className="flex flex-row gap-3 text-xs font-bold text-foregroundGrey">
                    <span className="flex flex-row items-center gap-1"><span className="w-4 h-[3px] rounded-full bg-white inline-block" />White</span>
                    <span className="flex flex-row items-center gap-1"><span className="w-4 h-[3px] rounded-full bg-highlightGreat inline-block" />Black</span>
                </div>
            </div>
            {hasData ? (
                <>
                    <svg
                        ref={svgRef}
                        width={width}
                        height={HEIGHT}
                        className="bg-evaluationBarBlack rounded-borderRoundness focus:outline-none focus-visible:ring-2 focus-visible:ring-backgroundBoxBoxHighlighted cursor-pointer touch-manipulation"
                        role="slider"
                        tabIndex={0}
                        aria-label="Accuracy over time. Use left and right arrow keys to jump to a move, or click or tap the chart."
                        aria-valuemin={0}
                        aria-valuemax={maxMove}
                        aria-valuenow={currentMove}
                        aria-valuetext={`Move ${currentMove} of ${maxMove}`}
                        onPointerMove={e => setHoveredMove(moveFromClientX(e.clientX))}
                        onPointerLeave={() => setHoveredMove(null)}
                        onClick={e => jumpTo(e.clientX)}
                        onKeyDown={handleKeyDown}
                    >
                        {[25, 50, 75].map(accuracy => {
                            const y = PADDING_Y + (1 - accuracy / 100) * (HEIGHT - PADDING_Y * 2)
                            return <line key={accuracy} x1={PADDING_X} y1={y} x2={width - PADDING_X} y2={y} className="stroke-foregroundGrey opacity-20 stroke-1" />
                        })}
                        <text x={PADDING_X} y={HEIGHT - 2} fontSize={9} className="fill-foregroundGrey">0</text>
                        <text x={PADDING_X} y={PADDING_Y - 3} fontSize={9} className="fill-foregroundGrey">100</text>
                        <text x={width - PADDING_X} y={HEIGHT - 2} fontSize={9} textAnchor="end" className="fill-foregroundGrey">{maxMove}</text>
                        {whitePoints.length >= 2 ? <polyline points={polyline(whitePoints)} fill="none" className="stroke-white stroke-2" strokeLinejoin="round" strokeLinecap="round" /> : ""}
                        {blackPoints.length >= 2 ? <polyline points={polyline(blackPoints)} fill="none" className="stroke-highlightGreat stroke-2" strokeLinejoin="round" strokeLinecap="round" /> : ""}
                        {hoveredX !== null ? <line x1={hoveredX} y1={PADDING_Y} x2={hoveredX} y2={HEIGHT - PADDING_Y} className="stroke-foregroundGrey opacity-50 stroke-1" /> : ""}
                        {currentMove > 0 ? <line x1={currentX} y1={0} x2={currentX} y2={HEIGHT} className="stroke-white opacity-70 stroke-2" /> : ""}
                        {whitePoints.map(point => (
                            <circle key={`w-${point.moveNumber}`} cx={point.x} cy={point.y} r={2.5} className="fill-white">
                                <title>{`White, move ${point.moveNumber}: ${point.accuracy.toFixed(1)}%`}</title>
                            </circle>
                        ))}
                        {blackPoints.map(point => (
                            <circle key={`b-${point.moveNumber}`} cx={point.x} cy={point.y} r={2.5} className="fill-highlightGreat">
                                <title>{`Black, move ${point.moveNumber}: ${point.accuracy.toFixed(1)}%`}</title>
                            </circle>
                        ))}
                    </svg>
                    <div className="flex flex-row justify-between gap-2 text-[11px] text-foregroundGrey" style={{ width }}>
                        <span className="truncate">{hoverDetails()}</span>
                        <span className="shrink-0">Click or tap to jump · ← →</span>
                    </div>
                </>
            ) : (
                <div className="h-[150px] bg-evaluationBarBlack rounded-borderRoundness flex items-center justify-center text-sm text-foregroundGrey">Not enough moves to plot accuracy.</div>
            )}
        </div>
    )
}
