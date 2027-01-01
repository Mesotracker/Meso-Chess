import {
    accuracyToBaseElo,
    accuracyToElo,
    BASE_ACCURACY_ANCHOR,
    BASE_ELO_ANCHOR,
    BASE_ELO_GROWTH,
    GAME_RATING_OFFSET,
    GAME_RATING_SHIFT_LIMIT,
    MAX_ELO,
    MAX_RATING_BONUS,
    MAX_RATING_PENALTY,
    MIN_ELO,
    PHASE_PRIOR_MOVES,
    PHASE_RATING_SHIFT_LIMIT,
    PRIOR_RATING,
    RATING_EVENT_DELTAS,
    typicalAccuracyFor,
} from "@/engine/accuracy"
import { RATING_META } from "@/engine/ratings"
import type { moveRating } from "@/engine/ratings"
import DepthComparison from "./depthComparison"
import SkillStudy from "./skillStudy"

const WIDTH = 560
const HEIGHT = 210
const PADDING = { left: 46, right: 14, top: 14, bottom: 26 }
const INNER_WIDTH = WIDTH - PADDING.left - PADDING.right
const INNER_HEIGHT = HEIGHT - PADDING.top - PADDING.bottom

const BASE_MAX = 3000
const BASE_TICKS = [500, 1000, 1500, 2000, 2500, 3000]
const BASE_ACCURACY_TICKS = [50, 60, 70, 75, 80, 90, 100]

const SAMPLE_MAX = 2400
const SAMPLE_TICKS = [600, 1200, 1800, 2400]
const SAMPLE_MOVE_TICKS = [3, 15, 30, 45, 60]
const SAMPLE_ACCURACIES = [60, 75, 85]
const SAMPLE_CLASSES = ["stroke-evaluationBarWhite", "stroke-highlightGreat", "stroke-backgroundBoxBoxHighlightedHover"]
const SAMPLE_FILL_CLASSES = ["fill-evaluationBarWhite", "fill-highlightGreat", "fill-backgroundBoxBoxHighlightedHover"]

const EVENT_ORDER: moveRating[] = ["terminalBrilliant", "tacticalBrilliant", "genius", "great", "tactical", "best", "inaccuracy", "mistake", "miss", "blunder", "critical"]
const EVENT_ROW = 22
const EVENT_HEIGHT = EVENT_ORDER.length * EVENT_ROW + 18
const EVENT_ZERO = 270
const EVENT_HALF = 130

function baseX(accuracy: number) {
    return PADDING.left + ((accuracy - 50) / 50) * INNER_WIDTH
}

function baseY(elo: number) {
    return PADDING.top + (1 - Math.min(elo, BASE_MAX) / BASE_MAX) * INNER_HEIGHT
}

function sampleX(moves: number) {
    return PADDING.left + ((moves - 3) / 57) * INNER_WIDTH
}

function sampleY(elo: number) {
    return PADDING.top + (1 - Math.min(elo, SAMPLE_MAX) / SAMPLE_MAX) * INNER_HEIGHT
}

const BASE_CURVE = Array.from({ length: 101 }, (_, index) => 50 + index / 2)
    .map(accuracy => `${baseX(accuracy)},${baseY(accuracyToBaseElo(accuracy))}`)
    .join(" ")

const SAMPLE_CURVES = SAMPLE_ACCURACIES.map(accuracy => {
    const points: string[] = []

    for (let moves = 3; moves <= 60; moves++) {
        points.push(`${sampleX(moves)},${sampleY(accuracyToElo(accuracy, moves, {}, PRIOR_RATING, PRIOR_RATING))}`)
    }

    return points.join(" ")
})

const BASE_AT_80 = Math.round(accuracyToBaseElo(80))
const EVENT_MAX = Math.max(...EVENT_ORDER.map(rating => Math.abs(RATING_EVENT_DELTAS[rating] ?? 0)))

function ChartCard(props: { title: string, caption: string, children: React.ReactNode }) {
    return (
        <div className="bg-backgroundBoxBox rounded-borderRoundness p-3 flex flex-col gap-2 min-w-0">
            <div className="flex flex-col gap-0.5">
                <h3 className="font-extrabold text-foreground">{props.title}</h3>
                <p className="text-xs text-foregroundGrey">{props.caption}</p>
            </div>
            {props.children}
        </div>
    )
}

export default function RatingMethodology(props: { className?: string, username?: string, skillBandId?: string, showSkillStudy?: boolean }) {
    const { className = "", username, skillBandId, showSkillStudy = false } = props

    return (
        <details className={`bg-backgroundBox rounded-borderRoundness p-4 group ${className}`}>
            <summary className="cursor-pointer list-none [&::-webkit-details-marker]:hidden flex flex-row flex-wrap justify-between items-center gap-2">
                <div className="min-w-0">
                    <h2 className="font-extrabold text-lg text-foreground">Rating methodology</h2>
                    <p className="text-xs text-foregroundGrey">
                        {showSkillStudy
                            ? "How accuracy becomes a game rating, how much to trust it, where the numbers come from, and how the skill index maps to chess levels."
                            : "How accuracy becomes a game rating, how much to trust it, and where the numbers come from."}
                    </p>
                </div>
                <span className="text-sm font-bold text-backgroundBoxBoxHighlightedHover whitespace-nowrap">
                    <span className="group-open:hidden">Show graphs →</span>
                    <span className="hidden group-open:inline">Hide graphs ↑</span>
                </span>
            </summary>

            <div className="mt-4 flex flex-col gap-3">
                <p className="text-sm text-foregroundGrey leading-relaxed">
                    Every move is compared with the engine&apos;s evaluation. A game rating (also called performance rating) starts at the player&apos;s pre-game rating
                    plus {GAME_RATING_OFFSET} Elo and moves by how far the game&apos;s accuracy is from the typical accuracy for that rating: about {typicalAccuracyFor(1000).toFixed(1)}% at 1000 Elo
                    and {typicalAccuracyFor(1800).toFixed(1)}% at 1800 Elo. Short games move less because one game&apos;s accuracy is noisier, and one game can move at most
                    {" "}{GAME_RATING_SHIFT_LIMIT} Elo from the anchor. When the player&apos;s rating is missing, the opponent&apos;s rating is used. When neither rating is known,
                    accuracy maps to a base rating with the move adjustments below. This follows how Chess.com&apos;s Game Rating compares your moves with what is expected at your rating.
                </p>

                <DepthComparison username={username} />

                <ChartCard
                    title="Accuracy → base rating"
                    caption={`Used when neither player has a rating. The base curve is anchored at ${BASE_ACCURACY_ANCHOR}% accuracy = ${BASE_ELO_ANCHOR} Elo and grows exponentially. ${Math.round((Math.exp(BASE_ELO_GROWTH) - 1) * 1000) / 10}% per accuracy point: 80% is about ${BASE_AT_80} Elo. It stops at ${MAX_ELO} Elo, because accuracy alone cannot tell players apart above that.`}
                >
                    <div className="w-full overflow-x-auto">
                    <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} className="w-full min-w-[420px] h-auto" role="img" aria-label="Base rating curve by accuracy">
                        {BASE_TICKS.map(tick => (
                            <g key={tick}>
                                <line x1={PADDING.left} y1={baseY(tick)} x2={WIDTH - PADDING.right} y2={baseY(tick)} className="stroke-foregroundGrey opacity-20" strokeWidth={1} />
                                <text x={PADDING.left - 6} y={baseY(tick) + 3} textAnchor="end" fontSize={9} className="fill-foregroundGrey">{tick}</text>
                            </g>
                        ))}
                        {BASE_ACCURACY_TICKS.map(tick => (
                            <text key={tick} x={baseX(tick)} y={HEIGHT - 6} textAnchor="middle" fontSize={9} className="fill-foregroundGrey">{tick}%</text>
                        ))}
                        <polyline points={BASE_CURVE} fill="none" className="stroke-backgroundBoxBoxHighlightedHover" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
                        <circle cx={baseX(BASE_ACCURACY_ANCHOR)} cy={baseY(BASE_ELO_ANCHOR)} r={4} className="fill-white stroke-backgroundBoxBoxHighlightedHover" strokeWidth={2} />
                        <text x={baseX(BASE_ACCURACY_ANCHOR) + 8} y={baseY(BASE_ELO_ANCHOR) - 7} fontSize={10} className="fill-foreground">
                            {BASE_ACCURACY_ANCHOR}% = {BASE_ELO_ANCHOR}
                        </text>
                    </svg>
                    </div>
                </ChartCard>

                <ChartCard
                    title="How sample size changes the estimate"
                    caption={`This chart assumes the player is rated ${PRIOR_RATING} Elo (the anchor) and the typical accuracy for that rating is ${typicalAccuracyFor(PRIOR_RATING).toFixed(1)}%. Short games stay closer to the anchor because a few moves are a noisy accuracy sample, and longer games move further when accuracy is above or below typical.`}
                >
                    <div className="w-full overflow-x-auto">
                    <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} className="w-full min-w-[420px] h-auto" role="img" aria-label="Estimated rating by number of rated moves">
                        {SAMPLE_TICKS.map(tick => (
                            <g key={tick}>
                                <line x1={PADDING.left} y1={sampleY(tick)} x2={WIDTH - PADDING.right} y2={sampleY(tick)} className="stroke-foregroundGrey opacity-20" strokeWidth={1} />
                                <text x={PADDING.left - 6} y={sampleY(tick) + 3} textAnchor="end" fontSize={9} className="fill-foregroundGrey">{tick}</text>
                            </g>
                        ))}
                        {SAMPLE_MOVE_TICKS.map(tick => (
                            <text key={tick} x={sampleX(tick)} y={HEIGHT - 6} textAnchor="middle" fontSize={9} className="fill-foregroundGrey">{tick}</text>
                        ))}
                        {SAMPLE_CURVES.map((curve, index) => (
                            <polyline key={SAMPLE_ACCURACIES[index]} points={curve} fill="none" className={SAMPLE_CLASSES[index]} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
                        ))}
                        {SAMPLE_ACCURACIES.map((accuracy, index) => (
                            <g key={accuracy}>
                                <rect x={PADDING.left + index * 92} y={PADDING.top + 2} width={14} height={3} className={SAMPLE_FILL_CLASSES[index]} rx={1.5} />
                                <text x={PADDING.left + 20 + index * 92} y={PADDING.top + 8} fontSize={10} className="fill-foregroundGrey">{accuracy}% accuracy</text>
                            </g>
                        ))}
                    </svg>
                    </div>
                </ChartCard>

                <ChartCard
                    title="What the moves themselves are worth"
                    caption={`Used when neither player has a rating. Rated moves adjust the base. Rewards are capped at +${MAX_RATING_BONUS} per game and penalties at -${MAX_RATING_PENALTY}, so one brilliant or one disaster cannot dominate the whole estimate.`}
                >
                    <div className="w-full overflow-x-auto">
                    <svg viewBox={`0 0 ${WIDTH} ${EVENT_HEIGHT}`} className="w-full min-w-[420px] h-auto" role="img" aria-label="Rating adjustment for each move type">
                        <line x1={EVENT_ZERO} y1={6} x2={EVENT_ZERO} y2={EVENT_HEIGHT - 6} className="stroke-foregroundGrey opacity-40" strokeWidth={1} />
                        {EVENT_ORDER.map((rating, index) => {
                            const delta = RATING_EVENT_DELTAS[rating] ?? 0
                            const rowY = 9 + index * EVENT_ROW
                            const length = Math.max(1, (Math.abs(delta) / EVENT_MAX) * EVENT_HALF)
                            const positive = delta >= 0

                            return (
                                <g key={rating}>
                                    <text x={0} y={rowY + 9} fontSize={10} className="fill-foregroundGrey">{RATING_META[rating].label}</text>
                                    <rect
                                        x={positive ? EVENT_ZERO : EVENT_ZERO - length}
                                        y={rowY}
                                        width={length}
                                        height={13}
                                        rx={2}
                                        className={positive ? "fill-backgroundBoxBoxHighlighted" : "fill-lossRed"}
                                    >
                                        <title>{`${RATING_META[rating].label}: ${delta > 0 ? "+" : ""}${delta} Elo`}</title>
                                    </rect>
                                    <text
                                        x={positive ? EVENT_ZERO + length + 5 : EVENT_ZERO - length - 5}
                                        y={rowY + 9}
                                        fontSize={9}
                                        textAnchor={positive ? "start" : "end"}
                                        className="fill-foreground"
                                    >
                                        {delta > 0 ? "+" : ""}{delta}
                                    </text>
                                </g>
                            )
                        })}
                    </svg>
                    </div>
                </ChartCard>

                <div className="grid grid-cols-1 vertical:grid-cols-2 gap-3">
                    <div className="bg-backgroundBoxBox rounded-borderRoundness p-3 flex flex-col gap-2">
                        <h3 className="font-extrabold text-foreground">Phase ratings</h3>
                        <div className="grid grid-cols-3 gap-2">
                            {(["opening", "middlegame", "endgame"] as const).map(phase => (
                                <div key={phase} className="rounded-borderRoundness bg-backgroundBox p-2 flex flex-col gap-0.5">
                                    <span className="text-[10px] uppercase tracking-wide font-bold text-foregroundGrey">{phase === "middlegame" ? "Midgame" : phase}</span>
                                    <span className="text-lg font-extrabold leading-none text-foreground">{PHASE_PRIOR_MOVES[phase]}</span>
                                    <span className="text-[10px] text-foregroundGrey">damping moves</span>
                                </div>
                            ))}
                        </div>
                        <p className="text-xs text-foregroundGrey leading-relaxed">
                            Phase ratings start at the game rating for that game and move by how far the phase accuracy is from the game accuracy. A typical
                            phase gap is removed first: at the same rating, opening and endgame accuracy usually read higher than whole-game accuracy, and middlegame
                            accuracy a little lower. The gap is a share of the room below 100% accuracy and shrinks for stronger players. A phase with fewer moves
                            moves less, damped by moves / (moves + N), and the shift is capped at {PHASE_RATING_SHIFT_LIMIT} Elo from the game rating. A phase with strong
                            play reads above the game rating, and a phase that gave points away reads below it.
                        </p>
                    </div>

                    <div className="bg-backgroundBoxBox rounded-borderRoundness p-3 flex flex-col gap-2">
                        <h3 className="font-extrabold text-foreground">Accuracy and limits</h3>
                        <ul className="text-xs text-foregroundGrey leading-relaxed list-disc pl-4 flex flex-col gap-1">
                            <li>Move accuracy is based on the drop in win probability: 103.17 × e^(−0.0435 × drop) − 3.17, where the drop is measured in percentage points. A forced mate counts as a 100% win chance, and the engine&apos;s first choice always scores 100.</li>
                            <li>Move labels use the expected points a move loses, with the limits Chess.com publishes: Excellent up to 0.02, Good up to 0.05, Inaccuracy up to 0.10, Mistake up to 0.20 and Blunder above that. A Miss is an error of at least 0.10 right after the opponent&apos;s own error, when the game goes back to about where it was. A Great move turns the game after an opponent error, or is the only good move in the position (full reviews only). Tactical, Critical and the brilliant types are extra detail on this site: they count as Best, Blunder and Brilliant.</li>
                            <li>Game accuracy is a weighted average of those moves, then set to the Chess.com scale. That last step was fitted on 396 public Chess.com games that carry Chess.com&apos;s own accuracy. On single games the average difference is about 7 points.</li>
                            <li>The report scans at the depth level you choose (8, 12 or 16), the main analysis uses its own depth setting, and phase boundaries are estimated from development and material, so the exact Elo is an estimate.</li>
                            <li>Deeper scans see more tactics, so the same game can get a different accuracy and rating at each depth. The comparison above measures that change on your own games.</li>
                            <li>A game rating starts at the player&apos;s pre-game rating plus {GAME_RATING_OFFSET} Elo. Accuracy above the typical accuracy for that rating raises it and accuracy below lowers it (about {typicalAccuracyFor(1000).toFixed(1)}% at 1000 Elo, {typicalAccuracyFor(1800).toFixed(1)}% at 1800 Elo, {typicalAccuracyFor(2200).toFixed(1)}% at 2200 Elo). Short games move less, and one game can move at most {GAME_RATING_SHIFT_LIMIT} Elo. Without the player&apos;s rating, the opponent&apos;s rating is the anchor; with no ratings, the estimate falls back to the accuracy base curve and move adjustments.</li>
                            <li>Ratings are rounded to the nearest 25 and clamped to {MIN_ELO}-{MAX_ELO} Elo. A short game, or a phase with only a few rated moves, is the least reliable.</li>
                            <li>Each game has a confidence badge: low, medium or high. It uses the number of rated moves, the scan depth and how many of your moves were checked again with a larger search. Treat low-confidence games as rough estimates.</li>
                            <li>A Tricky move is a Good move or an Inaccuracy (0.02 to 0.10 expected points lost) that puts the opponent in a hard spot: a sacrifice or a tactical threat such as a fork, pin, skewer, discovered attack or mate threat. Retreats and simple recaptures do not count, and the engine&apos;s best move must not make the same kind of threat. Chess.com also checks whether players at your rating would play the move; this site uses one rule for all ratings.</li>
                            <li>Report scans check every candidate brilliant and sacrifice again with a larger engine search. A game review also checks its key moves: mistakes, misses, blunders and great moves. The deeper rating and evaluation replace the lighter ones. A move counts as book only when the position before it is in the opening book (or it is the first move) and the move stays in the book.</li>
                            <li>A brilliant is a good piece sacrifice, as on Chess.com: the move is the best or nearly the best (at most 0.02 expected points lost), it does not leave you clearly worse, and you were not already completely winning. The offer has to cost at least two pawns of material after the best reply, and an old offer that was not taken does not count twice. A sacrifice does not need a check or an immediate tactic, so quiet sacrifices count. Report scans check every candidate brilliant again with a larger engine search, so a shallow sacrifice blunder does not count as a brilliant.</li>
                            <li>ACPL (average centipawn loss) is the mean drop in engine evaluation on your rated moves, in hundredths of a pawn. Book and forced moves are left out, and a single move loss is capped at 1000 centipawns.</li>
                            <li>Conversion is the share of games won after you reached a 75% win chance. Comeback is the share of points scored after you fell below a 25% win chance.</li>
                            <li>Performance rating is your average opponent rating plus the FIDE score-to-points table. Score vs expectation compares your actual score with the FIDE expected score from pre-game ratings. Both use rated games only.</li>
                            <li>The Chess.com rating trend uses a FIDE-style calculation from your rated results, separate from the estimated playing Elo from move accuracy. It seeds the new-player K-factor count from your Chess.com account game total when it is available, so the same game keeps the same K when you change the report range.</li>
                            <li>Results are saved in this browser after each game. A repeated range, a calendar day or a resumed scan reuses saved analysis instead of searching the same moves again.</li>
                        </ul>
                    </div>
                </div>

                {showSkillStudy ? <SkillStudy currentBandId={skillBandId} /> : ""}
            </div>
        </details>
    )
}
