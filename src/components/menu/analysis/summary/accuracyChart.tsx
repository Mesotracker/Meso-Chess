import { useEffect, useRef, useState } from "react"
import type { AccuracyPoint } from "@/engine/accuracy"

const HEIGHT = 150
const PADDING_X = 10
const PADDING_Y = 14

function linePoints(points: AccuracyPoint[], maxMove: number, width: number) {
    return points.map(point => {
        const x = PADDING_X + (point.moveNumber / maxMove) * (width - PADDING_X * 2)
        const y = PADDING_Y + (1 - point.accuracy / 100) * (HEIGHT - PADDING_Y * 2)
        return { ...point, x, y }
    })
}

export default function AccuracyChart(props: { series: { w: AccuracyPoint[], b: AccuracyPoint[] } }) {
    const { series } = props

    const containerRef = useRef<HTMLDivElement>(null)
    const [width, setWidth] = useState(400)

    useEffect(() => {
        function resize() {
            setWidth(containerRef.current?.offsetWidth ?? 400)
        }

        resize()

        window.addEventListener("resize", resize)
        return () => window.removeEventListener("resize", resize)
    }, [])

    const allPoints = [...series.w, ...series.b]
    const maxMove = Math.max(1, ...allPoints.map(point => point.moveNumber))
    const hasData = series.w.length >= 2 || series.b.length >= 2

    const whitePoints = linePoints(series.w, maxMove, width)
    const blackPoints = linePoints(series.b, maxMove, width)

    function polyline(points: ReturnType<typeof linePoints>) {
        return points.map(point => `${point.x},${point.y}`).join(' ')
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
                <svg width={width} height={HEIGHT} className="bg-evaluationBarBlack rounded-borderRoundness" role="img" aria-label="Accuracy over time">
                    {[25, 50, 75].map(accuracy => {
                        const y = PADDING_Y + (1 - accuracy / 100) * (HEIGHT - PADDING_Y * 2)
                        return <line key={accuracy} x1={PADDING_X} y1={y} x2={width - PADDING_X} y2={y} className="stroke-foregroundGrey opacity-20 stroke-1" />
                    })}
                    <text x={PADDING_X} y={HEIGHT - 2} fontSize={9} className="fill-foregroundGrey">0</text>
                    <text x={PADDING_X} y={PADDING_Y - 3} fontSize={9} className="fill-foregroundGrey">100</text>
                    {whitePoints.length >= 2 ? <polyline points={polyline(whitePoints)} fill="none" className="stroke-white stroke-2" strokeLinejoin="round" strokeLinecap="round" /> : ''}
                    {blackPoints.length >= 2 ? <polyline points={polyline(blackPoints)} fill="none" className="stroke-highlightGreat stroke-2" strokeLinejoin="round" strokeLinecap="round" /> : ''}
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
            ) : (
                <div className="h-[150px] bg-evaluationBarBlack rounded-borderRoundness flex items-center justify-center text-sm text-foregroundGrey">Not enough moves to plot accuracy.</div>
            )}
        </div>
    )
}
