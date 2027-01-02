import { Chess } from "chess.js"
import { cacheDelete, cacheGet, cacheSet } from "./cache"
import { groupAccuracy, evalToWhiteWinProbability, getAccuracyModel, MIN_RATED_MOVES } from "./accuracy"
import { getRatingLabel } from "./ratings"
import type { move, result } from "./stockfish"
import type { moveRating } from "./ratings"
import { isInsufficientMaterialDraw } from "./drawRules"

export interface ReviewPlayer {
    name: string,
    elo: string,
}

export interface GameMetadata {
    time: number,
    players: ReviewPlayer[],
    result: result,
}

export interface CachedGameReview {
    version: number,
    pgnHash: string,
    depth: number,
    savedAt: number,
    metadata: GameMetadata,
    moves: move[],
}

export interface RecentReview {
    key: string,
    pgn: string,
    depth: number,
    savedAt: number,
    moveCount: number,
    metadata: GameMetadata,
    accuracy: { w: number | null, b: number | null },
}

export interface TurningPoint {
    index: number,
    san: string,
    mover: "w" | "b",
    swing: number,
    rating: moveRating | null,
}

export interface KeyMoment {
    index: number,
    moveNumber: number,
    mover: "w" | "b",
    san: string,
    rating: moveRating,
    swing: number | null,
}

export interface ReviewFactsInput {
    moves: move[],
    players: ReviewPlayer[],
    result?: result,
    openingName?: string | null,
}

export const GAME_REVIEW_VERSION = 11
export const RECENT_REVIEWS_EVENT = "meso:recent-reviews"
export const REVIEW_DEPTHS = [
    { label: "Quick", depth: 12 },
    { label: "Basic", depth: 15 },
    { label: "Deep", depth: 18 },
] as const

const RECENT_KEY = "game-reviews:recent"
const MAX_RECENT_REVIEWS = 10
const PENDING_REVIEW_KEY = "meso:pending-review"

// Bot games send their PGN to the analyzer across a page change.
export function queueGameReview(pgn: string) {
    if (typeof window === "undefined") return
    try {
        sessionStorage.setItem(PENDING_REVIEW_KEY, pgn)
    } catch {
        // The analyzer stays on its empty state if storage is blocked.
    }
}

export function takeQueuedGameReview(): string | null {
    if (typeof window === "undefined") return null
    try {
        const pgn = sessionStorage.getItem(PENDING_REVIEW_KEY)
        if (pgn) sessionStorage.removeItem(PENDING_REVIEW_KEY)
        return pgn
    } catch {
        return null
    }
}

export const KEY_MOMENT_RATINGS: moveRating[] = [
    "critical",
    "blunder",
    "miss",
    "mistake",
    "great",
    "tricky",
    "genius",
    "tacticalBrilliant",
    "terminalBrilliant",
]

export const ERROR_RATINGS: moveRating[] = ["critical", "blunder", "miss", "mistake"]

export function isErrorRating(rating: moveRating | undefined | null) {
    return Boolean(rating && ERROR_RATINGS.includes(rating))
}

// Small, stable text hash so the same PGN gets the same cache key after a reload.
export function hashString(text: string) {
    let h1 = 0xdeadbeef ^ text.length
    let h2 = 0x41c6ce57 ^ text.length

    for (let i = 0; i < text.length; i++) {
        const code = text.charCodeAt(i)
        h1 = Math.imul(h1 ^ code, 2654435761)
        h2 = Math.imul(h2 ^ code, 1597334677)
    }

    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909)
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909)

    return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36)
}

export function normalizePgn(pgn: string) {
    return pgn.replace(/\r\n/g, "\n").trim()
}

export function reviewCacheKey(pgn: string, depth: number) {
    return `game-review:v${GAME_REVIEW_VERSION}:${depth}:${hashString(normalizePgn(pgn))}`
}

export function movePlyLabel(index: number) {
    if (index <= 0) return "Start"
    const number = Math.ceil(index / 2)
    const mover = index % 2 === 1 ? "w" : "b"
    return `${number}${mover === "w" ? "." : "..."}`
}

export function moveRefLabel(index: number, san?: string) {
    if (index <= 0) return "Start position"
    return `${movePlyLabel(index)}${san ? ` ${san}` : ""}`
}

export function getLastBookMoveIndex(moves: move[]) {
    for (let i = moves.length - 1; i >= 1; i--) {
        if (moves[i]?.moveRating === "book") return i
    }
    return -1
}

export function findTurningPoint(moves: move[]): TurningPoint | null {
    let best: TurningPoint | null = null

    for (let index = 1; index < moves.length; index++) {
        const before = moves[index - 1]
        const after = moves[index]
        if (!before || !after) continue

        const beforeChance = evalToWhiteWinProbability(before)
        const afterChance = evalToWhiteWinProbability(after)
        if (beforeChance === null || afterChance === null) continue

        // Points lost leaves out search noise, so a best move is never shown
        // as the turning point.
        const swing = after.pointsLost ?? Math.abs(afterChance - beforeChance)
        if (!best || swing > best.swing) {
            best = {
                index,
                san: after.san ?? "",
                mover: index % 2 === 1 ? "w" : "b",
                swing,
                rating: after.moveRating ?? null,
            }
        }
    }

    return best && best.swing >= 0.1 ? best : null
}

function swingForMove(moves: move[], index: number): number | null {
    const before = moves[index - 1]
    const after = moves[index]
    if (!before || !after) return null

    const beforeChance = evalToWhiteWinProbability(before)
    const afterChance = evalToWhiteWinProbability(after)
    if (beforeChance === null || afterChance === null) return null

    return Math.abs(afterChance - beforeChance)
}

export function getKeyMoments(moves: move[]): KeyMoment[] {
    const moments: KeyMoment[] = []

    for (let index = 1; index < moves.length; index++) {
        const current = moves[index]
        const rating = current?.moveRating
        if (!current?.san || !rating || !KEY_MOMENT_RATINGS.includes(rating)) continue

        moments.push({
            index,
            moveNumber: Math.ceil(index / 2),
            mover: index % 2 === 1 ? "w" : "b",
            san: current.san,
            rating,
            swing: swingForMove(moves, index),
        })
    }

    return moments
}

export function reviewAccuracyFromMoves(moves: move[]) {
    const model = getAccuracyModel(moves)
    return {
        w: model.rated.w >= MIN_RATED_MOVES ? model.total.w : null,
        b: model.rated.b >= MIN_RATED_MOVES ? model.total.b : null,
    }
}

export function buildReviewFacts({ moves, players, result, openingName }: ReviewFactsInput): string[] {
    if (!Array.isArray(moves) || moves.length < 2) return []

    const facts: string[] = []
    const whiteName = players?.[0]?.name || "White"
    const blackName = players?.[1]?.name || "Black"

    if (result === "1-0") facts.push(`${whiteName} won with White.`)
    else if (result === "0-1") facts.push(`${blackName} won with Black.`)
    else if (result === "1/2-1/2") facts.push("The game ended in a draw.")

    const lastBookIndex = getLastBookMoveIndex(moves)
    const firstNonBookIndex = moves.findIndex((entry, index) => index >= 1 && entry?.moveRating && entry.moveRating !== "book")

    if (openingName) {
        let openingFact = `Opening: ${openingName}.`
        if (lastBookIndex >= 1 && firstNonBookIndex > lastBookIndex) {
            openingFact += ` First move outside the book: ${moveRefLabel(firstNonBookIndex, moves[firstNonBookIndex]?.san)}.`
        }
        facts.push(openingFact)
    } else if (lastBookIndex >= 1 && firstNonBookIndex > lastBookIndex) {
        facts.push(`First move outside the book: ${moveRefLabel(firstNonBookIndex, moves[firstNonBookIndex]?.san)}.`)
    }

    const model = getAccuracyModel(moves)
    const whiteAccuracy = model.rated.w >= MIN_RATED_MOVES ? `${model.total.w.toFixed(1)}%` : "not enough moves"
    const blackAccuracy = model.rated.b >= MIN_RATED_MOVES ? `${model.total.b.toFixed(1)}%` : "not enough moves"
    facts.push(`Accuracy: ${whiteName} ${whiteAccuracy}, ${blackName} ${blackAccuracy}.`)

    const turningPoint = findTurningPoint(moves)
    if (turningPoint) {
        const ratingText = turningPoint.rating ? ` (${getRatingLabel(turningPoint.rating).toLowerCase()})` : ""
        facts.push(`Turning point: ${moveRefLabel(turningPoint.index, turningPoint.san)}${ratingText}, ${Math.round(turningPoint.swing * 100)}% win-chance swing.`)
    }

    const phaseNames = [
        { id: "opening", label: "opening" },
        { id: "middlegame", label: "middlegame" },
        { id: "endgame", label: "endgame" },
    ] as const
    const phaseRatings: { text: string, accuracy: number }[] = []

    for (const color of ["w", "b"] as const) {
        for (const phase of phaseNames) {
            const values = model.phases[phase.id][color]
            if (values.length < MIN_RATED_MOVES) continue
            phaseRatings.push({
                text: `${color === "w" ? whiteName : blackName} ${phase.label}`,
                accuracy: groupAccuracy(values),
            })
        }
    }

    if (phaseRatings.length) {
        const strongest = phaseRatings.reduce((best, entry) => entry.accuracy > best.accuracy ? entry : best)
        const weakest = phaseRatings.reduce((worst, entry) => entry.accuracy < worst.accuracy ? entry : worst)
        let phaseFact = `Strongest phase: ${strongest.text} (${strongest.accuracy.toFixed(1)}%).`
        if (weakest !== strongest) phaseFact += ` Weakest phase: ${weakest.text} (${weakest.accuracy.toFixed(1)}%).`
        facts.push(phaseFact)
    }

    const keyMoments = getKeyMoments(moves)
    const errorPriority: Partial<Record<moveRating, number>> = { critical: 3, blunder: 2, miss: 1, mistake: 1 }
    const positivePriority: Partial<Record<moveRating, number>> = { terminalBrilliant: 4, tacticalBrilliant: 3, genius: 2, great: 1 }

    let keyError: KeyMoment | null = null
    let keyBright: KeyMoment | null = null

    for (const moment of keyMoments) {
        if (isErrorRating(moment.rating)) {
            if (!keyError
                || (errorPriority[moment.rating] ?? 0) > (errorPriority[keyError.rating] ?? 0)
                || ((errorPriority[moment.rating] ?? 0) === (errorPriority[keyError.rating] ?? 0) && (moment.swing ?? 0) > (keyError.swing ?? 0))) {
                keyError = moment
            }
        } else if (positivePriority[moment.rating]) {
            if (!keyBright
                || (positivePriority[moment.rating] ?? 0) > (positivePriority[keyBright.rating] ?? 0)
                || ((positivePriority[moment.rating] ?? 0) === (positivePriority[keyBright.rating] ?? 0) && (moment.swing ?? 0) > (keyBright.swing ?? 0))) {
                keyBright = moment
            }
        }
    }

    if (keyError) {
        facts.push(`Key error: ${moveRefLabel(keyError.index, keyError.san)} (${getRatingLabel(keyError.rating).toLowerCase()}).`)
    }
    if (keyBright) {
        facts.push(`Best moment: ${moveRefLabel(keyBright.index, keyBright.san)} (${getRatingLabel(keyBright.rating).toLowerCase()}).`)
    }

    return facts
}

export async function getCachedGameReview(pgn: string, depth: number): Promise<CachedGameReview | null> {
    const cached = await cacheGet<CachedGameReview>(reviewCacheKey(pgn, depth))

    if (!cached
        || cached.version !== GAME_REVIEW_VERSION
        || cached.depth !== depth
        || !Array.isArray(cached.moves)
        || !cached.metadata
        || !Array.isArray(cached.metadata.players)) return null

    return cached
}

export async function saveCachedGameReview(pgn: string, depth: number, metadata: GameMetadata, moves: move[]) {
    const entry: CachedGameReview = {
        version: GAME_REVIEW_VERSION,
        pgnHash: hashString(normalizePgn(pgn)),
        depth,
        savedAt: Date.now(),
        metadata,
        moves,
    }

    await cacheSet(reviewCacheKey(pgn, depth), entry)
}

export async function getRecentReviews(): Promise<RecentReview[]> {
    const stored = await cacheGet<RecentReview[]>(RECENT_KEY)
    if (!Array.isArray(stored)) return []

    return stored.filter(review => review
        && typeof review.key === "string"
        && typeof review.pgn === "string"
        && typeof review.depth === "number"
        && review.metadata
        && Array.isArray(review.metadata.players)).slice(0, MAX_RECENT_REVIEWS)
}

function notifyRecentReviews() {
    if (typeof window !== "undefined") window.dispatchEvent(new Event(RECENT_REVIEWS_EVENT))
}

export async function rememberRecentReview(pgn: string, depth: number, metadata: GameMetadata, moves: move[]) {
    const recent = await getRecentReviews()
    const key = reviewCacheKey(pgn, depth)
    const entry: RecentReview = {
        key,
        pgn,
        depth,
        savedAt: Date.now(),
        moveCount: Math.max(0, Math.ceil((moves.length - 1) / 2)),
        metadata,
        accuracy: reviewAccuracyFromMoves(moves),
    }

    const next = [entry, ...recent.filter(review => review.key !== key)].slice(0, MAX_RECENT_REVIEWS)
    await cacheSet(RECENT_KEY, next)
    notifyRecentReviews()
}

export async function saveGameReview(pgn: string, depth: number, metadata: GameMetadata, moves: move[]) {
    await saveCachedGameReview(pgn, depth, metadata, moves)
    await rememberRecentReview(pgn, depth, metadata, moves)
}

export async function removeRecentReview(key: string) {
    await cacheDelete(key)
    const recent = await getRecentReviews()
    await cacheSet(RECENT_KEY, recent.filter(review => review.key !== key))
    notifyRecentReviews()
}

export async function clearRecentReviews() {
    const recent = await getRecentReviews()
    await Promise.all(recent.map(review => cacheDelete(review.key)))
    await cacheSet(RECENT_KEY, [])
    notifyRecentReviews()
}

function escapeHeaderValue(value: string) {
    return value.replace(/\\/g, "\\\\").replace(/"/g, '\\"')
}

function cleanComment(value: string | undefined) {
    if (!value) return ""
    return value.replace(/[{}]/g, "").replace(/\s+/g, " ").trim()
}

function formatMoveAnnotations(current: move, bestBefore?: string) {
    const annotations: string[] = []

    if (current.mateInWhite !== null && current.mateInWhite !== undefined && current.mateInWhite !== 0) {
        annotations.push(`[%eval #${current.mateInWhite}]`)
    } else if (current.whiteEval !== null && current.whiteEval !== undefined && Number.isFinite(current.whiteEval)) {
        const sign = current.whiteEval < 0 ? "-" : ""
        annotations.push(`[%eval ${sign}${Math.abs(current.whiteEval).toFixed(2)}]`)
    }

    const label = current.moveRating ? getRatingLabel(current.moveRating) : ""
    const comment = cleanComment(current.comment)
    const text = [label, comment].filter(Boolean).join(": ")
    if (text) annotations.push(text)

    if (bestBefore && bestBefore !== current.san && current.moveRating && ["critical", "blunder", "miss", "mistake", "inaccuracy", "good", "excellent", "tricky"].includes(current.moveRating)) {
        annotations.push(`Best was ${bestBefore}`)
    }

    return annotations.length ? `{ ${annotations.join("; ").replace(/[{}]/g, "")} }` : ""
}

export function buildAnnotatedPgn(pgn: string, moves: move[], metadata?: GameMetadata) {
    const headers: { name: string, value: string }[] = []
    const headerPattern = /^\[([A-Za-z0-9_]+)\s+"((?:[^"\\]|\\.)*)"\]\s*$/gm
    let match: RegExpExecArray | null

    while ((match = headerPattern.exec(pgn))) {
        headers.push({ name: match[1], value: match[2] })
    }

    let headerResult = headers.find(header => header.name === "Result")?.value

    if (!headers.length) {
        headers.push(
            { name: "Event", value: "Meso Chess review" },
            { name: "Site", value: "?" },
            { name: "Date", value: "????.??.??" },
            { name: "Round", value: "?" },
            { name: "White", value: metadata?.players?.[0]?.name || "White" },
            { name: "Black", value: metadata?.players?.[1]?.name || "Black" },
        )
    }

    if (!headerResult) {
        headerResult = metadata?.result || "*"
        headers.push({ name: "Result", value: headerResult })
    }

    const body: string[] = []

    for (let index = 1; index < moves.length; index++) {
        const current = moves[index]
        if (!current?.san) continue

        if (index % 2 === 1) body.push(`${Math.ceil(index / 2)}. ${current.san}`)
        else body.push(current.san)

        const annotation = formatMoveAnnotations(current, moves[index - 1]?.bestMoveSan)
        if (annotation) body.push(annotation)
    }

    const headerText = headers.map(header => `[${header.name} "${escapeHeaderValue(header.value)}"]`).join("\n")
    const resultText = metadata?.result || headerResult || "*"
    const moveText = `${body.join(" ")}${body.length ? " " : ""}${resultText}`.trim()

    return `${headerText}\n\n${moveText}\n`
}

export interface SandboxPgnInput {
    sourceFormat: "pgn" | "fen",
    sourcePgn: string,
    baseMoves: move[],
    baseIndex: number,
    sandboxMoves: move[],
    players: ReviewPlayer[],
}

const STANDARD_START_FEN = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1"

function startPositionKey(fen: string) {
    return fen.split(" ").slice(0, 4).join(" ")
}

// Builds one PGN line: the game up to the sandbox start, then the sandbox moves.
export function buildSandboxPgn({ sourceFormat, sourcePgn, baseMoves, baseIndex, sandboxMoves, players }: SandboxPgnInput) {
    let startFen = baseMoves[0]?.fen || STANDARD_START_FEN
    try {
        new Chess(startFen)
    } catch {
        startFen = STANDARD_START_FEN
    }

    const prefix = baseMoves.slice(0, Math.min(baseMoves.length, Math.max(0, baseIndex) + 1))
    const lineMoves = [...prefix, ...sandboxMoves]

    let sandboxResult: result = "*"
    const lastFen = lineMoves[lineMoves.length - 1]?.fen
    if (lastFen) {
        try {
            const finalPosition = new Chess(lastFen)
            if (finalPosition.isCheckmate()) sandboxResult = finalPosition.turn() === "w" ? "0-1" : "1-0"
            else if (finalPosition.isDraw() || isInsufficientMaterialDraw(finalPosition)) sandboxResult = "1/2-1/2"
        } catch {
            sandboxResult = "*"
        }
    }

    const headers: { name: string, value: string }[] = []

    if (sourceFormat === "pgn") {
        const headerPattern = /^\[([A-Za-z0-9_]+)\s+"((?:[^"\\]|\\.)*)"\]\s*$/gm
        let match: RegExpExecArray | null

        while ((match = headerPattern.exec(sourcePgn))) {
            const name = match[1]
            if (name === "Result" || name === "SetUp" || name === "FEN") continue
            headers.push({ name, value: match[2] })
        }
    }

    if (!headers.length) {
        headers.push(
            { name: "Event", value: "Meso Chess sandbox" },
            { name: "Site", value: "?" },
            { name: "Date", value: "????.??.??" },
            { name: "Round", value: "?" },
        )
    }

    if (!headers.some(header => header.name === "White")) {
        headers.push({ name: "White", value: players?.[0]?.name || "White" })
    }
    if (!headers.some(header => header.name === "Black")) {
        headers.push({ name: "Black", value: players?.[1]?.name || "Black" })
    }

    if (startPositionKey(startFen) !== startPositionKey(STANDARD_START_FEN)) {
        headers.push({ name: "SetUp", value: "1" }, { name: "FEN", value: startFen })
    }

    headers.push({ name: "Result", value: sandboxResult })

    const fields = startFen.split(" ")
    const startTurn = fields[1] === "b" ? "b" : "w"
    const startFullMove = Math.max(1, Number.parseInt(fields[5] ?? "1", 10) || 1)

    const body: string[] = []
    let whiteMoveNumber: number | null = null

    for (let index = 1; index < lineMoves.length; index++) {
        const current = lineMoves[index]
        if (!current?.san) continue

        const ply = index - 1
        const isWhite = startTurn === "w" ? ply % 2 === 0 : ply % 2 === 1
        const turnOffset = startTurn === "w" ? ply : ply + 1
        const moveNumber = startFullMove + Math.floor(turnOffset / 2)

        if (isWhite) {
            body.push(`${moveNumber}. ${current.san}`)
            whiteMoveNumber = moveNumber
        } else if (whiteMoveNumber === moveNumber) {
            body.push(current.san)
            whiteMoveNumber = null
        } else {
            body.push(`${moveNumber}... ${current.san}`)
        }

        const annotation = formatMoveAnnotations(current, lineMoves[index - 1]?.bestMoveSan)
        if (annotation) body.push(annotation)
    }

    const headerText = headers.map(header => `[${header.name} "${escapeHeaderValue(header.value)}"]`).join("\n")
    const moveText = `${body.join(" ")}${body.length ? " " : ""}${sandboxResult}`

    return `${headerText}\n\n${moveText}\n`
}
