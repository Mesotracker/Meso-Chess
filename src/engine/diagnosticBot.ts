import { Chess, Color, PieceSymbol, Square } from "chess.js"
import { accuracyToElo, getAccuracyModel, getSkillLevel, groupAccuracy, MIN_RATED_MOVES, typicalAccuracyFor } from "./accuracy"
import type { AccuracyMove, accuracyStateSummary, ratingEventCounts, skillLevel } from "./accuracy"
import { ratingForLoss, winChance } from "./expectedPoints"
import { getRatingLabel } from "./ratings"
import type { moveRating } from "./ratings"
import { createEngineWorker, getEngineSettings, invertColor, prepareStockfish } from "./stockfish"
import { isInsufficientMaterialDraw } from "./drawRules"

// ---------------------------------------------------------------------------
// Engine
// ---------------------------------------------------------------------------

export interface EngineScore {
    kind: "cp" | "mate",
    value: number,
}

export interface DiagnosticCandidate {
    uci: string,
    from: Square,
    to: Square,
    promotion?: PieceSymbol,
    san: string,
    // Score from the side to move. Mate is a distance, cp is centipawns.
    score: EngineScore,
    // Win chance for the side to move, from 0 to 1.
    winChance: number,
    // Pawns for the side to move. Mate counts as ten pawns.
    evalPawns: number,
}

export interface DiagnosticSearchResult {
    candidates: DiagnosticCandidate[],
    best: DiagnosticCandidate | null,
    sideToMove: Color,
}

export interface DiagnosticLine {
    score: EngineScore,
    pv: string[],
}

export const DIAGNOSTIC_INITIAL_RATING = 1000
export const DIAGNOSTIC_MIN_RATING = 400
export const DIAGNOSTIC_MAX_RATING = 2400
export const DIAGNOSTIC_ANALYSIS_NODES = 60_000
const DIAGNOSTIC_PRIOR_WEIGHT = 16
const DIAGNOSTIC_MAX_RATING_WEIGHT = 36
const DIAGNOSTIC_MAX_TEMPERATURE = 0.42
const DIAGNOSTIC_MIN_TEMPERATURE = 0.015

function clamp(value: number, min: number, max: number) {
    return Math.min(Math.max(value, min), max)
}

function scoreToPawns(score: EngineScore) {
    if (score.kind === "mate") return score.value > 0 ? 10 : -10
    // The win-chance curve is only fitted inside ten pawns, so cap the value.
    return clamp(score.value / 100, -10, 10)
}

export function moverEvalPawns(score: EngineScore, sideToMove: Color, mover: Color) {
    if (score.kind === "mate") {
        const delivers = score.value > 0
        const moverDelivers = sideToMove === mover ? delivers : !delivers
        return moverDelivers ? 10 : -10
    }
    const pawns = scoreToPawns(score)
    return sideToMove === mover ? pawns : -pawns
}

export function winChanceForScore(score: EngineScore, sideToMove: Color, mover: Color) {
    if (score.kind === "mate") {
        const delivers = score.value > 0
        const moverDelivers = sideToMove === mover ? delivers : !delivers
        return moverDelivers ? 1 : 0
    }
    return winChance(moverEvalPawns(score, sideToMove, mover))
}

export function whiteEvalFromScore(score: EngineScore, sideToMove: Color) {
    if (score.kind === "mate") {
        const whiteMate = sideToMove === "w" ? score.value : -score.value
        return { whiteEval: whiteMate > 0 ? 10 : -10, mateInWhite: whiteMate }
    }
    return {
        whiteEval: (score.value / 100) * (sideToMove === "w" ? 1 : -1),
        mateInWhite: null as number | null,
    }
}

function parseUci(uci: string) {
    if (!/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(uci)) return null
    return {
        from: uci.slice(0, 2) as Square,
        to: uci.slice(2, 4) as Square,
        promotion: uci.length > 4 ? uci[4] as PieceSymbol : undefined,
    }
}

// Turns the engine's MultiPV lines into the candidate list used by the bot.
// The browser engine and the tournament generator share this parser.
export function diagnosticResultFromLines(fen: string, lines: Map<number, DiagnosticLine>, bestUci: string | null): DiagnosticSearchResult {
    const chess = new Chess(fen)
    const sideToMove = chess.turn()
    const candidates: DiagnosticCandidate[] = []
    const seen = new Set<string>()
    const ordered = Array.from(lines.entries()).sort((a, b) => a[0] - b[0])

    for (const [, line] of ordered) {
        const uci = line.pv[0]
        if (!uci || seen.has(uci)) continue
        const candidate = candidateFromUci(chess, uci, line.score)
        if (!candidate) continue
        seen.add(uci)
        candidates.push(candidate)
    }

    if (!candidates.length && bestUci && bestUci !== "(none)") {
        const fallback = candidateFromUci(chess, bestUci, { kind: "cp", value: 0 })
        if (fallback) candidates.push(fallback)
    }

    return {
        candidates,
        best: candidates[0] ?? null,
        sideToMove,
    }
}

function candidateFromUci(chess: Chess, uci: string, score: EngineScore): DiagnosticCandidate | null {
    const parts = parseUci(uci)
    if (!parts) return null

    const board = new Chess(chess.fen())
    let moved
    try {
        moved = board.move({ from: parts.from, to: parts.to, promotion: parts.promotion })
    } catch {
        return null
    }
    if (!moved) return null

    const sideToMove = chess.turn()
    return {
        uci,
        from: parts.from,
        to: parts.to,
        promotion: parts.promotion,
        san: moved.san,
        score,
        winChance: winChanceForScore(score, sideToMove, sideToMove),
        evalPawns: moverEvalPawns(score, sideToMove, sideToMove),
    }
}

// Small single-worker UCI client for the diagnostic game. Searches are queued,
// so a slow earlier search can never mix its messages with the next one.
export class DiagnosticEngine {
    private worker: Worker | null = null
    private loading: Promise<void> | null = null
    private chain: Promise<unknown> = Promise.resolve()
    private pendingCleanup: (() => void) | null = null

    async load() {
        if (this.loading) return this.loading
        this.loading = this.start()
        try {
            await this.loading
        } catch (error) {
            this.loading = null
            this.dispose()
            throw error
        }
    }

    private async start() {
        if (typeof window === "undefined") throw new Error("The engine runs only in the browser.")
        const worker = createEngineWorker(true)
        this.worker = worker
        const { threads, hash } = getEngineSettings()
        await prepareStockfish(worker, threads, hash)
    }

    dispose() {
        const worker = this.worker
        this.worker = null
        this.loading = null
        this.pendingCleanup?.()
        this.pendingCleanup = null
        try {
            worker?.postMessage("stop")
            worker?.terminate()
        } catch {
            // The worker may already be gone.
        }
    }

    stop() {
        try {
            this.worker?.postMessage("stop")
        } catch {
            // The worker may already be gone.
        }
    }

    search(fen: string, options: { nodes: number, multipv?: number }): Promise<DiagnosticSearchResult> {
        const run = () => this.runSearch(fen, options)
        const result = this.chain.then(run, run)
        this.chain = result.catch(() => {})
        return result
    }

    private runSearch(fen: string, options: { nodes: number, multipv?: number }): Promise<DiagnosticSearchResult> {
        return new Promise((resolve, reject) => {
            const worker = this.worker
            if (!worker) {
                reject(new Error("The engine is not ready."))
                return
            }

            let chess: Chess
            try {
                chess = new Chess(fen)
            } catch {
                reject(new Error("This position cannot be read."))
                return
            }

            const sideToMove = chess.turn()
            const legalMoves = chess.moves({ verbose: true })
            if (!legalMoves.length) {
                resolve({ candidates: [], best: null, sideToMove })
                return
            }

            const multipv = Math.round(clamp(options.multipv ?? 1, 1, 8))
            const nodes = Math.max(1000, Math.round(options.nodes))
            const lines = new Map<number, DiagnosticLine>()
            let done = false

            const detach = () => {
                worker.removeEventListener("message", onMessage)
                worker.removeEventListener("error", onError)
                if (this.pendingCleanup === failPending) this.pendingCleanup = null
            }

            const failPending = () => {
                if (done) return
                done = true
                detach()
                reject(new Error("canceled"))
            }

            const onError = () => {
                if (done) return
                done = true
                detach()
                reject(new Error("The engine failed. Reload the page and try again."))
            }

            const finish = (bestUci: string | null) => {
                if (done) return
                done = true
                detach()
                resolve(diagnosticResultFromLines(fen, lines, bestUci))
            }

            const onMessage = (event: MessageEvent) => {
                if (typeof event.data !== "string") return

                for (const rawLine of event.data.split("\n")) {
                    const line = rawLine.trim()
                    if (!line) continue

                    if (line.startsWith("info ")) {
                        if (line.includes(" upperbound") || line.includes(" lowerbound")) continue
                        const scoreMatch = /(?:^|\s)score (cp|mate) (-?\d+)/.exec(line)
                        const pvMatch = /(?:^|\s)pv (.+)$/.exec(line)
                        if (!scoreMatch || !pvMatch) continue
                        const multipvMatch = /(?:^|\s)multipv (\d+)/.exec(line)
                        const index = multipvMatch ? Number(multipvMatch[1]) : 1
                        lines.set(index, {
                            score: { kind: scoreMatch[1] as "cp" | "mate", value: Number(scoreMatch[2]) },
                            pv: pvMatch[1].trim().split(/\s+/),
                        })
                        continue
                    }

                    if (line.startsWith("bestmove")) {
                        const bestUci = line.split(/\s+/)[1] ?? null
                        finish(bestUci)
                        return
                    }
                }
            }

            this.pendingCleanup = failPending
            worker.addEventListener("message", onMessage)
            worker.addEventListener("error", onError)
            worker.postMessage(`setoption name MultiPV value ${multipv}`)
            worker.postMessage(`position fen ${fen}`)
            worker.postMessage(`go nodes ${nodes}`)
        })
    }
}

// ---------------------------------------------------------------------------
// Bot strength and move choice
// ---------------------------------------------------------------------------

export interface DiagnosticBotProfile {
    rating: number,
    nodes: number,
    multipv: number,
    temperature: number,
}

export function diagnosticProfileForRating(rating: number): DiagnosticBotProfile {
    const safe = Number.isFinite(rating) ? clamp(rating, DIAGNOSTIC_MIN_RATING, DIAGNOSTIC_MAX_RATING) : DIAGNOSTIC_INITIAL_RATING
    const rounded = Math.round(safe / 25) * 25
    const t = (rounded - DIAGNOSTIC_MIN_RATING) / (DIAGNOSTIC_MAX_RATING - DIAGNOSTIC_MIN_RATING)

    // Stronger settings lower the temperature sharply, so high estimated levels
    // defend well and do not give games away. Weaker settings stay noisy.
    return {
        rating: rounded,
        nodes: Math.round(8000 + t * 72000),
        multipv: Math.max(5, Math.min(8, Math.round(5 + t * 3))),
        temperature: DIAGNOSTIC_MIN_TEMPERATURE + (DIAGNOSTIC_MAX_TEMPERATURE - DIAGNOSTIC_MIN_TEMPERATURE) * Math.pow(1 - t, 1.8),
    }
}

// The bot aims for a draw, not a win. Each candidate gets a cost from how far
// its win chance is from 50%. A losing line costs a little more than a winning
// line at the same distance, so the bot does not choose a loss over an equal
// win. It still gives an advantage back instead of trying to win, because a
// move that keeps more than 50% also costs more. Stronger settings lower the
// temperature and make the bot follow the drawing move more closely. Weaker
// settings spread the choice across more candidates.
export function chooseBotMove(candidates: DiagnosticCandidate[], rating: number, random: () => number = Math.random) {
    if (!candidates.length) return null
    if (candidates.length === 1) return candidates[0]

    const profile = diagnosticProfileForRating(rating)
    const costs = candidates.map(candidate => {
        const chance = clamp(candidate.winChance, 0, 1)
        const winning = Math.max(0, chance - 0.5)
        const losing = Math.max(0, 0.5 - chance)
        return winning * 2.0 + losing * 2.2
    })
    const minCost = Math.min(...costs)
    const temperature = Math.max(DIAGNOSTIC_MIN_TEMPERATURE, profile.temperature)
    const weights = costs.map(cost => {
        const weight = Math.exp(-(cost - minCost) / temperature)
        return Number.isFinite(weight) ? weight : 0
    })
    const total = weights.reduce((sum, weight) => sum + weight, 0)
    if (total <= 0) return candidates[0]

    let pick = clamp(random(), 0, 0.999999) * total
    for (let i = 0; i < candidates.length; i++) {
        pick -= weights[i]
        if (pick < 0) return candidates[i]
    }
    return candidates[candidates.length - 1]
}

// ---------------------------------------------------------------------------
// Game record and diagnosis
// ---------------------------------------------------------------------------

export interface DiagnosticMoveEntry extends AccuracyMove {
    // 0 for the starting position, then 1 for the first move.
    ply: number,
    moveNumber: number,
    mover: Color | null,
    isPlayer: boolean,
    san: string,
    fenBefore?: string,
    bestSan?: string | null,
    bestUci?: string | null,
    forced?: boolean,
    // Pawns from the mover's point of view before and after the move.
    evalBeforePawns?: number | null,
    evalAfterPawns?: number | null,
}

export interface DiagnosticOutcome {
    result: "win" | "draw" | "loss",
    reason: string,
}

export interface DiagnosticSkill {
    id: "opening" | "calculation" | "endgame" | "defense" | "conversion" | "consistency",
    label: string,
    score: number | null,
    detail: string,
    advice: string,
    link?: { href: string, label: string },
}

export interface DiagnosticMoment {
    ply: number,
    moveNumber: number,
    mover: Color,
    moveLabel: string,
    san: string,
    rating: moveRating,
    ratingLabel: string,
    pointsLost: number,
    bestSan: string | null,
}

export interface DiagnosticReport {
    playerColor: Color,
    outcome: DiagnosticOutcome | null,
    movesPlayed: number,
    playerMoves: number,
    accuracy: number | null,
    gameRating: number | null,
    level: skillLevel | null,
    typicalAccuracy: number | null,
    acpl: number | null,
    ratedMoves: number,
    moveCounts: Record<string, number>,
    skills: DiagnosticSkill[],
    strengths: DiagnosticSkill[],
    weaknesses: DiagnosticSkill[],
    focus: DiagnosticSkill[],
    moments: DiagnosticMoment[],
    state: accuracyStateSummary,
    summary: string,
    hasEnoughMoves: boolean,
}

export interface DiagnosticLiveStats {
    playerRating: number,
    accuracy: number | null,
    gameRating: number | null,
    ratedMoves: number,
    playerMoves: number,
    moveCounts: Record<string, number>,
}

export function diagnosticMoveRating(pointsLost: number, isBest: boolean, isForced: boolean, checkmate: boolean): moveRating {
    if (checkmate) return "best"
    if (isForced) return "forced"
    if (isBest) return "best"
    return ratingForLoss(pointsLost)
}

export function countPlayerMoveRatings(entries: DiagnosticMoveEntry[], playerColor: Color) {
    const counts: Record<string, number> = {
        best: 0,
        excellent: 0,
        good: 0,
        inaccuracy: 0,
        mistake: 0,
        blunder: 0,
        forced: 0,
    }
    for (const entry of entries) {
        if (!entry.isPlayer || entry.mover !== playerColor || !entry.moveRating) continue
        if (entry.moveRating in counts) counts[entry.moveRating]++
    }
    return counts
}

// Accuracy on a few moves is noisy, so the estimate starts at 1000 and moves
// slowly toward the accuracy-based rating as more rated moves arrive. A
// stronger prior keeps a short hot streak from claiming a high rating, and the
// weight stops growing after a while so one game does not become overconfident.
// The final report uses the same estimate, so the level and the matched bot
// strength agree.
function estimateDiagnosticRating(model: ReturnType<typeof getAccuracyModel>, playerColor: Color): number | null {
    const ratedMoves = model.rated[playerColor]
    if (ratedMoves < MIN_RATED_MOVES) return null

    const events = model.events[playerColor] as ratingEventCounts
    const raw = accuracyToElo(model.total[playerColor], ratedMoves, events)
    if (!Number.isFinite(raw) || raw <= 0) return null

    const weight = Math.min(ratedMoves, DIAGNOSTIC_MAX_RATING_WEIGHT)
    const blended = (DIAGNOSTIC_INITIAL_RATING * DIAGNOSTIC_PRIOR_WEIGHT + raw * weight) / (DIAGNOSTIC_PRIOR_WEIGHT + weight)
    return clamp(Math.round(blended / 25) * 25, DIAGNOSTIC_MIN_RATING, DIAGNOSTIC_MAX_RATING)
}

export function getLiveDiagnosticStats(entries: DiagnosticMoveEntry[], playerColor: Color): DiagnosticLiveStats {
    const model = getAccuracyModel(entries)
    const ratedMoves = model.rated[playerColor]
    const hasRating = ratedMoves >= MIN_RATED_MOVES
    const accuracy = hasRating ? model.total[playerColor] : null
    const estimatedRating = estimateDiagnosticRating(model, playerColor)
    const playerMoves = entries.filter(entry => entry.isPlayer && entry.mover === playerColor).length

    return {
        playerRating: estimatedRating ?? DIAGNOSTIC_INITIAL_RATING,
        accuracy,
        gameRating: estimatedRating,
        ratedMoves,
        playerMoves,
        moveCounts: countPlayerMoveRatings(entries, playerColor),
    }
}

function phaseSummary(model: ReturnType<typeof getAccuracyModel>, phase: "opening" | "middlegame" | "endgame", color: Color) {
    const values = model.phases[phase][color]
    const events = model.phaseEvents[phase][color]
    return {
        moves: values.length,
        accuracy: values.length >= MIN_RATED_MOVES ? groupAccuracy(values) : null,
        mistakes: (events.mistake ?? 0) + (events.miss ?? 0),
        blunders: (events.blunder ?? 0) + (events.critical ?? 0),
    }
}

function notEnoughMovesText(moves: number) {
    return moves > 0
        ? `Only ${moves} rated ${moves === 1 ? "move" : "moves"} in this area. Three are needed for a score.`
        : "This area did not get enough rated moves in this game."
}

function errorCountText(count: number) {
    if (count === 0) return "no mistakes or blunders"
    if (count === 1) return "1 mistake or blunder"
    return `${count} mistakes or blunders`
}

export function buildDiagnosticReport(entries: DiagnosticMoveEntry[], playerColor: Color, outcome: DiagnosticOutcome | null): DiagnosticReport {
    const model = getAccuracyModel(entries)
    const ratedMoves = model.rated[playerColor]
    const hasEnoughMoves = ratedMoves >= MIN_RATED_MOVES
    const accuracy = hasEnoughMoves ? model.total[playerColor] : null
    const gameRating = estimateDiagnosticRating(model, playerColor)
    const level = gameRating !== null ? getSkillLevel(gameRating) : null
    const typicalAccuracy = gameRating !== null ? typicalAccuracyFor(gameRating) : null
    const acpl = hasEnoughMoves ? model.acpl[playerColor] : null
    const moveCounts = countPlayerMoveRatings(entries, playerColor)
    const playerMoves = entries.filter(entry => entry.isPlayer && entry.mover === playerColor).length
    const movesPlayed = Math.ceil(Math.max(0, entries.length - 1) / 2)

    const opening = phaseSummary(model, "opening", playerColor)
    const endgame = phaseSummary(model, "endgame", playerColor)
    const behind = model.state[playerColor].behind
    const ahead = model.state[playerColor].ahead
    const ratedMoveCount = (moveCounts.best ?? 0) + (moveCounts.excellent ?? 0) + (moveCounts.good ?? 0)
        + (moveCounts.inaccuracy ?? 0) + (moveCounts.mistake ?? 0) + (moveCounts.blunder ?? 0)
    const goodMoves = (moveCounts.best ?? 0) + (moveCounts.excellent ?? 0) + (moveCounts.good ?? 0)
    const blunders = (moveCounts.blunder ?? 0)
    const mistakes = (moveCounts.mistake ?? 0)

    const skills: DiagnosticSkill[] = [
        {
            id: "opening",
            label: "Opening",
            score: opening.accuracy !== null ? Math.round(opening.accuracy) : null,
            detail: opening.accuracy !== null
                ? `${opening.moves} rated ${opening.moves === 1 ? "move" : "moves"} · ${errorCountText(opening.mistakes + opening.blunders)}`
                : notEnoughMovesText(opening.moves),
            advice: "Learn one solid opening line for White and one for Black. Review the first 10 moves of this game and note where you left your plan.",
            link: { href: "/openings", label: "Openings explorer" },
        },
        {
            id: "calculation",
            label: "Calculation & tactics",
            score: acpl !== null && ratedMoveCount >= MIN_RATED_MOVES ? Math.round(clamp(100 - acpl / 4, 0, 100)) : null,
            detail: acpl !== null && ratedMoveCount >= MIN_RATED_MOVES
                ? `${acpl.toFixed(0)} average centipawns lost · ${blunders} ${blunders === 1 ? "blunder" : "blunders"}, ${mistakes} ${mistakes === 1 ? "mistake" : "mistakes"}`
                : "Not enough rated moves to measure move quality.",
            advice: "Before every move, check all checks, captures and threats for both sides. Solve short tactics puzzles and replay the moves you missed.",
            link: { href: "/puzzles", label: "Puzzle set" },
        },
        {
            id: "endgame",
            label: "Endgame",
            score: endgame.accuracy !== null ? Math.round(endgame.accuracy) : null,
            detail: endgame.accuracy !== null
                ? `${endgame.moves} rated ${endgame.moves === 1 ? "move" : "moves"} · ${errorCountText(endgame.mistakes + endgame.blunders)}`
                : endgame.moves > 0
                    ? notEnoughMovesText(endgame.moves)
                    : "The game did not reach the endgame.",
            advice: "Practice basic king-and-pawn and rook endgames. Use the Sandbox to test the moves.",
            link: { href: "/sandbox", label: "Sandbox" },
        },
        {
            id: "defense",
            label: "Defense when behind",
            score: behind.accuracy !== null && behind.moves >= MIN_RATED_MOVES ? Math.round(behind.accuracy) : null,
            detail: behind.accuracy !== null && behind.moves >= MIN_RATED_MOVES
                ? `${behind.accuracy.toFixed(0)}% accuracy over ${behind.moves} moves below 35% win chance`
                : behind.moves > 0
                    ? `Only ${behind.moves} ${behind.moves === 1 ? "move" : "moves"} below 35% win chance. Three are needed for a score.`
                    : "Not tested: you never dropped below 35% win chance.",
            advice: "When you are worse, slow down and look for the best defensive move. In your next diagnostic game, focus on staying calm when behind.",
        },
        {
            id: "conversion",
            label: "Finishing when ahead",
            score: ahead.accuracy !== null && ahead.moves >= MIN_RATED_MOVES ? Math.round(ahead.accuracy) : null,
            detail: ahead.accuracy !== null && ahead.moves >= MIN_RATED_MOVES
                ? `${ahead.accuracy.toFixed(0)}% accuracy over ${ahead.moves} moves above 65% win chance`
                : ahead.moves > 0
                    ? `Only ${ahead.moves} ${ahead.moves === 1 ? "move" : "moves"} above 65% win chance. Three are needed for a score.`
                    : "Not tested: you never reached 65% win chance.",
            advice: "When you are ahead, trade pieces when it is safe and watch for counterplay. Check every move for checks, captures and threats.",
        },
        {
            id: "consistency",
            label: "Consistency",
            score: ratedMoveCount >= MIN_RATED_MOVES ? Math.round((100 * goodMoves) / ratedMoveCount) : null,
            detail: ratedMoveCount >= MIN_RATED_MOVES
                ? `${goodMoves} of ${ratedMoveCount} rated moves were good or better`
                : "Not enough rated moves to measure consistency.",
            advice: "Play slower games and make a blunder check before every move. One clean game is better than many fast ones.",
        },
    ]

    const available = skills
        .filter((skill): skill is DiagnosticSkill & { score: number } => skill.score !== null)
        .slice()
        .sort((a, b) => b.score - a.score)
    const spread = available.length > 1 ? available[0].score - available[available.length - 1].score : 0
    const strengths = available.filter(skill => skill.score >= 75).slice(0, 3)
    if (!strengths.length && available.length && spread >= 6 && available[0].score >= 70) strengths.push(available[0])
    const weaknesses = available
        .filter(skill => skill.score < 70)
        .slice()
        .sort((a, b) => a.score - b.score)
        .slice(0, 3)
    const focus = weaknesses.length ? weaknesses : (available.length ? [available[available.length - 1]] : [])

    const moments: DiagnosticMoment[] = entries
        .filter(entry => entry.isPlayer && entry.mover === playerColor && entry.moveRating
            && ["inaccuracy", "mistake", "blunder"].includes(entry.moveRating))
        .slice()
        .sort((a, b) => (b.pointsLost ?? 0) - (a.pointsLost ?? 0))
        .slice(0, 3)
        .map(entry => ({
            ply: entry.ply,
            moveNumber: entry.moveNumber,
            mover: entry.mover as Color,
            moveLabel: `${entry.moveNumber}${entry.mover === "w" ? "." : "..."} ${entry.san}`,
            san: entry.san,
            rating: entry.moveRating as moveRating,
            ratingLabel: getRatingLabel(entry.moveRating as moveRating),
            pointsLost: entry.pointsLost ?? 0,
            bestSan: entry.bestSan ?? null,
        }))

    let outcomeText = "Game finished"
    if (outcome) {
        outcomeText = outcome.result === "win" ? `You won: ${outcome.reason}` : outcome.result === "draw" ? `Draw: ${outcome.reason}` : `You lost: ${outcome.reason}`
    }

    const summary = accuracy !== null && gameRating !== null && level !== null
        ? `${outcomeText} in ${movesPlayed} ${movesPlayed === 1 ? "move" : "moves"}. Accuracy ${accuracy.toFixed(1)}% · estimated rating about ${gameRating} Elo (${level}).`
        : `${outcomeText}. Play at least 3 rated moves to get a full skill read.`

    return {
        playerColor,
        outcome,
        movesPlayed,
        playerMoves,
        accuracy,
        gameRating,
        level,
        typicalAccuracy,
        acpl,
        ratedMoves,
        moveCounts,
        skills,
        strengths,
        weaknesses,
        focus,
        moments,
        state: model.state[playerColor],
        summary,
        hasEnoughMoves,
    }
}

export function outcomeFromChess(chess: Chess, playerColor: Color): DiagnosticOutcome {
    if (chess.isCheckmate()) {
        const winner = invertColor(chess.turn())
        return winner === playerColor
            ? { result: "win", reason: "you checkmated the bot" }
            : { result: "loss", reason: "the bot checkmated you" }
    }
    if (chess.isStalemate()) return { result: "draw", reason: "stalemate" }
    if (isInsufficientMaterialDraw(chess)) return { result: "draw", reason: "insufficient material" }
    if (chess.isThreefoldRepetition()) return { result: "draw", reason: "threefold repetition" }
    if (chess.isDrawByFiftyMoves()) return { result: "draw", reason: "the fifty-move rule" }
    if (chess.isDraw()) return { result: "draw", reason: "the game is drawn" }
    return { result: "draw", reason: "the game ended" }
}
