import { Chess } from "chess.js"
import type { Color, Move, PieceSymbol, Square } from "chess.js"
import type { DiagnosticCandidate } from "./diagnosticBot"
import { EXCELLENT_MAX_LOSS, INACCURACY_MAX_LOSS } from "./expectedPoints"
import { getMoveThreatKinds, isRetreat, isSacrifice } from "./stockfish"
import { PIECE_VALUES } from "./tactics"
import { isInsufficientMaterialDraw } from "./drawRules"

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type BotTier = "Beginner" | "Club" | "Advanced" | "Master" | "Elite"

export interface BotStyle {
    check: number
    capture: number
    sacrifice: number
    kingAttack: number
    queen: number
    center: number
    development: number
    pawn: number
    castle: number
    promotion: number
}

export interface BotPersona {
    id: string
    name: string
    title: string
    // Strength used by the engine. For Mittens this is a real top-level
    // strength, while displayRating shows the joke rating of 1.
    rating: number
    displayRating?: string
    tagline: string
    description: string
    tags: string[]
    style: Partial<BotStyle>
    temperatureScale?: number
    nodesScale?: number
    randomMoveChance?: number
    // Play a Brilliant or Tricky move when one is available, whatever the level is.
    huntsHighlights?: boolean
    // Preferred first moves, keyed by SAN. Use "default" as the fallback.
    openingPlan?: {
        white?: string[]
        black?: Record<string, string[]>
    }
}

export interface BotSearchProfile {
    nodes: number
    multipv: number
    temperature: number
    randomMoveChance: number
}

export interface BotMove {
    from: Square
    to: Square
    promotion?: PieceSymbol
}

export interface BotMoveEntry {
    san: string
    mover: Color
    isPlayer: boolean
}

// ---------------------------------------------------------------------------
// Tiers
// ---------------------------------------------------------------------------

export const BOT_TIERS: { id: BotTier, label: string, hint: string }[] = [
    { id: "Beginner", label: "Beginner", hint: "250–850 Elo" },
    { id: "Club", label: "Club", hint: "1000–1600 Elo" },
    { id: "Advanced", label: "Advanced", hint: "1800–2000 Elo" },
    { id: "Master", label: "Master", hint: "2500–2600 Elo" },
    { id: "Elite", label: "Elite", hint: "2650–2882 Elo" },
]

export function tierForRating(rating: number): BotTier {
    if (rating <= 850) return "Beginner"
    if (rating <= 1600) return "Club"
    if (rating <= 2200) return "Advanced"
    if (rating <= 2600) return "Master"
    return "Elite"
}

// ---------------------------------------------------------------------------
// Playing styles
// ---------------------------------------------------------------------------
// Style weights are dimensionless. A higher weight makes the bot prefer moves
// with that feature. The move choice turns them into a small win-chance bonus
// that scales with the bot's temperature, so a style never makes a strong bot
// ignore a clearly better move.

const POSITIONAL: Partial<BotStyle> = {
    center: 0.38,
    development: 0.45,
    capture: 0.22,
    castle: 0.3,
    pawn: 0.12,
    check: 0.08,
}

const GRINDER: Partial<BotStyle> = {
    center: 0.5,
    development: 0.5,
    capture: 0.32,
    castle: 0.35,
    pawn: 0.2,
    check: 0.08,
    promotion: 0.5,
}

const TACTICAL: Partial<BotStyle> = {
    capture: 0.65,
    check: 0.55,
    kingAttack: 0.45,
    development: 0.25,
    sacrifice: 0.35,
    center: 0.18,
}

const ATTACKER: Partial<BotStyle> = {
    check: 0.7,
    kingAttack: 0.85,
    capture: 0.45,
    sacrifice: 0.65,
    development: 0.22,
    queen: 0.22,
}

const TAL_STYLE: Partial<BotStyle> = {
    check: 0.9,
    kingAttack: 1.15,
    sacrifice: 1.85,
    capture: 0.4,
    development: 0.3,
    center: 0.25,
    queen: 0.2,
    pawn: 0.12,
    promotion: 0.8,
}

const FISCHER_STYLE: Partial<BotStyle> = {
    center: 0.55,
    development: 0.6,
    capture: 0.4,
    castle: 0.35,
    check: 0.15,
    sacrifice: -0.45,
}

const ROMANTIC: Partial<BotStyle> = {
    development: 0.6,
    check: 0.6,
    kingAttack: 0.75,
    sacrifice: 0.9,
    capture: 0.35,
    center: 0.2,
}

const BEGINNER_STYLE: Partial<BotStyle> = {
    capture: 0.7,
    check: 0.6,
    queen: 0.55,
    pawn: 0.25,
    kingAttack: 0.35,
    promotion: 0.8,
}

const QUEEN_HUNTER: Partial<BotStyle> = {
    queen: 1.3,
    check: 0.85,
    kingAttack: 0.7,
    capture: 0.45,
    pawn: 0.2,
}

const COUNTER_STYLE: Partial<BotStyle> = {
    center: 0.35,
    pawn: 0.3,
    queen: 0.2,
    check: 0.2,
    capture: 0.3,
    development: 0.25,
    sacrifice: 0.15,
}

// ---------------------------------------------------------------------------
// Roster
// ---------------------------------------------------------------------------

export const BOTS: BotPersona[] = [
    {
        id: "martin",
        name: "Martin",
        title: "Beginner bot",
        rating: 250,
        tagline: "First steps",
        description: "Plays fast and misses threats. Good for your first wins.",
        tags: ["Beginner", "Random", "Loose pieces"],
        style: BEGINNER_STYLE,
        randomMoveChance: 0.55,
    },
    {
        id: "baby-gotham",
        name: "Baby Gotham",
        title: "Tiny Gotham · 400 Elo",
        rating: 400,
        tagline: "400 Elo, with flashes of genius",
        description: "Plays like a 400 Elo beginner. But when a brilliant or tricky move is on the board, he always plays it.",
        tags: ["400 Elo", "Brilliant hunter", "Tricky"],
        style: { ...BEGINNER_STYLE, check: 0.9, kingAttack: 0.8, sacrifice: 0.6, queen: 0.45 },
        huntsHighlights: true,
    },
    {
        id: "harrymack",
        name: "HarryMack",
        title: "Creator · beatboxer",
        rating: 600,
        tagline: "Playful and unpredictable",
        description: "A mix of simple plans, sudden tricks and regular blunders.",
        tags: ["Creator", "Playful", "Tricky"],
        style: { ...BEGINNER_STYLE, check: 0.8, capture: 0.5, queen: 0.35 },
        randomMoveChance: 0.32,
    },
    {
        id: "iamcristinini",
        name: "IamCristinini",
        title: "Creator · streamer",
        rating: 800,
        tagline: "Cheerful and bold",
        description: "Hunts pieces and checks, but often leaves her own pieces loose.",
        tags: ["Creator", "Bold", "Loose"],
        style: { ...BEGINNER_STYLE, capture: 0.8, check: 0.55 },
        randomMoveChance: 0.24,
    },
    {
        id: "jynxzi",
        name: "Jynxzi",
        title: "Streamer · PogChamps winner",
        rating: 1000,
        tagline: "Aggressive streamer style",
        description: "Likes checks, tricks and active pieces. Still gives chances.",
        tags: ["Streamer", "Aggressive", "Tricks"],
        style: { ...ATTACKER, check: 0.8, kingAttack: 0.75, sacrifice: 0.45, queen: 0.5 },
        randomMoveChance: 0.16,
        temperatureScale: 1.05,
    },
    {
        id: "mrbeast",
        name: "MrBeast",
        title: "Creator",
        rating: 1100,
        tagline: "Direct and aggressive",
        description: "Looks for captures and quick attacks, and keeps the game moving.",
        tags: ["Creator", "Direct", "Aggressive"],
        style: { check: 0.65, kingAttack: 0.65, capture: 0.7, sacrifice: 0.35, development: 0.2 },
        randomMoveChance: 0.13,
    },
    {
        id: "sven",
        name: "Sven",
        title: "Club player",
        rating: 1100,
        tagline: "Calm and practical",
        description: "Develops his pieces, trades when it helps and waits for mistakes.",
        tags: ["Club player", "Solid", "Trades"],
        style: POSITIONAL,
        randomMoveChance: 0.11,
    },
    {
        id: "nelson",
        name: "Nelson",
        title: "Intermediate bot",
        rating: 1200,
        tagline: "Queen hunter",
        description: "Brings the queen out early and hunts for checks, forks and Scholar's Mate ideas.",
        tags: ["Queen hunter", "Checks", "Traps"],
        style: QUEEN_HUNTER,
        randomMoveChance: 0.085,
    },
    {
        id: "isabel",
        name: "Isabel",
        title: "Club player",
        rating: 1600,
        tagline: "Solid and tidy",
        description: "Develops quickly, castles early and looks for small edges.",
        tags: ["Club", "Solid", "Development"],
        style: POSITIONAL,
    },
    {
        id: "wally",
        name: "Wally",
        title: "Advanced bot",
        rating: 1800,
        tagline: "Sharp and improving",
        description: "Spots tactics and punishes loose pieces.",
        tags: ["Advanced", "Tactical", "Punishing"],
        style: TACTICAL,
    },
    {
        id: "agadmator",
        name: "Agadmator",
        title: "Creator · chess historian",
        rating: 2000,
        tagline: "Calm and clear",
        description: "Takes free material, trades when ahead and keeps the position simple.",
        tags: ["Creator", "Calm", "Material"],
        style: { ...POSITIONAL, capture: 0.35, castle: 0.3, check: 0.1 },
    },
    {
        id: "andrea",
        name: "Andrea Botez",
        title: "Creator · BotezLive",
        rating: 2000,
        tagline: "Active and creative",
        description: "Opens the position and goes for the king when she gets a chance.",
        tags: ["Creator", "Active", "Attacking"],
        style: { ...ATTACKER, sacrifice: 0.5 },
    },
    {
        id: "gothamchess",
        name: "GothamChess",
        title: "IM Levy Rozman · creator",
        rating: 2500,
        tagline: "Active and aggressive",
        description: "Sharp openings, initiative and constant tactical pressure.",
        tags: ["IM", "Aggressive", "Initiative"],
        style: { ...ATTACKER, check: 0.8, kingAttack: 0.8, sacrifice: 0.8, capture: 0.5, development: 0.3, center: 0.2 },
    },
    {
        id: "ben-finegold",
        name: "Ben Finegold",
        title: "GM · chess coach",
        rating: 2600,
        tagline: "Old-school and solid",
        description: "Develops quickly, keeps the king safe and punishes careless play.",
        tags: ["GM", "Solid", "King safety"],
        style: { ...POSITIONAL, castle: 0.5, development: 0.55, capture: 0.35, check: 0.12, sacrifice: -0.2 },
        temperatureScale: 0.95,
    },
    {
        id: "paul-morphy",
        name: "Paul Morphy",
        title: "Legend · 19th-century master",
        rating: 2600,
        tagline: "Romantic attacker",
        description: "Fast development, open lines and direct attacks on the king.",
        tags: ["Legend", "Romantic", "Attack"],
        style: ROMANTIC,
    },
    {
        id: "eric-rosen",
        name: "Eric Rosen",
        title: "IM · streamer",
        rating: 2600,
        tagline: "Calm trap master",
        description: "Quiet moves, careful defense and sudden tactics.",
        tags: ["IM", "Calm", "Trap master"],
        style: COUNTER_STYLE,
        temperatureScale: 0.95,
    },
    {
        id: "danya",
        name: "Danya",
        title: "GM Daniel Naroditsky · educator",
        rating: 2650,
        tagline: "Precise and technical",
        description: "Clear plans, strong development and accurate endgames.",
        tags: ["GM", "Precise", "Endgame"],
        style: { ...GRINDER, center: 0.55, development: 0.55, sacrifice: -0.25 },
        temperatureScale: 0.9,
        nodesScale: 1.05,
    },
    {
        id: "mikhail-tal",
        name: "Mikhail Tal",
        title: "World Champion · Magician from Riga",
        rating: 2705,
        tagline: "Aggressive sacrifices",
        description: "Throws pieces at the king for checks, attacks and initiative.",
        tags: ["World Champion", "Sacrifices", "King attack"],
        style: TAL_STYLE,
        temperatureScale: 1.1,
        openingPlan: {
            white: ["e4"],
            black: {
                e4: ["c5"],
                d4: ["Nf6"],
                c4: ["Nf6"],
                Nf3: ["Nf6"],
                default: ["c5", "Nf6"],
            },
        },
    },
    {
        id: "capablanca",
        name: "José Raúl Capablanca",
        title: "World Champion · chess machine",
        rating: 2725,
        tagline: "Simple and clean",
        description: "Good structure, easy trades and accurate endgames. Few risks.",
        tags: ["World Champion", "Positional", "Endgame"],
        style: { ...GRINDER, sacrifice: -0.5, check: 0.05, capture: 0.35 },
        temperatureScale: 0.9,
    },
    {
        id: "judit-polgar",
        name: "Judit Polgár",
        title: "GM · attacking legend",
        rating: 2735,
        tagline: "Attacking chess",
        description: "Opens lines, hunts the king and punishes weak moves.",
        tags: ["GM", "Attacking", "Tactical"],
        style: { ...ATTACKER, check: 0.85, kingAttack: 0.95, sacrifice: 0.85 },
        temperatureScale: 1.0,
    },
    {
        id: "bobby-fischer",
        name: "Bobby Fischer",
        title: "World Champion · 11th champion",
        rating: 2780,
        tagline: "Extreme accuracy",
        description: "Precise preparation, clean development and very few errors.",
        tags: ["World Champion", "Accuracy", "Preparation"],
        style: FISCHER_STYLE,
        temperatureScale: 0.9,
    },
    {
        id: "mittens",
        name: "Mittens",
        title: "Cat bot · real strength near 2800",
        rating: 2800,
        displayRating: "1 (joke)",
        tagline: "Quiet positional grinder",
        description: "Grinds you down with positional pressure. The 1 Elo rating is a joke.",
        tags: ["Cat", "Positional", "Grinder"],
        style: { ...GRINDER, sacrifice: -0.3 },
        temperatureScale: 0.85,
        randomMoveChance: 0,
    },
    {
        id: "hikaru",
        name: "Hikaru Nakamura",
        title: "GM · speed chess king",
        rating: 2820,
        tagline: "Fast and sharp",
        description: "Active pieces, quick tactics and small edges in dynamic positions.",
        tags: ["GM", "Tactical", "Fast"],
        style: { ...TACTICAL, check: 0.7, capture: 0.75, development: 0.35, sacrifice: 0.35 },
        temperatureScale: 0.85,
    },
    {
        id: "kasparov",
        name: "Garry Kasparov",
        title: "World Champion · 13th champion",
        rating: 2850,
        tagline: "Deep preparation and attack",
        description: "Presses every small edge and attacks with deep preparation.",
        tags: ["World Champion", "Aggressive", "Prepared"],
        style: { ...ATTACKER, check: 0.75, kingAttack: 0.85, sacrifice: 0.7, development: 0.3, center: 0.25 },
        temperatureScale: 0.85,
    },
    {
        id: "magnus-carlsen",
        name: "Magnus Carlsen",
        title: "GM · World Champion",
        rating: 2882,
        tagline: "Universal grinder",
        description: "Presses small edges for a long time and is very hard to beat.",
        tags: ["GM", "Positional", "Grinder"],
        style: { ...GRINDER, center: 0.55, development: 0.5, sacrifice: -0.35 },
        temperatureScale: 0.85,
        nodesScale: 1.08,
    },
]

export const DEFAULT_BOT_ID = "magnus-carlsen"

export function findBot(id: string): BotPersona {
    return BOTS.find(bot => bot.id === id) ?? BOTS[0]
}

// ---------------------------------------------------------------------------
// Strength profile
// ---------------------------------------------------------------------------

interface LevelPoint {
    rating: number
    nodes: number
    temperature: number
    random: number
}

// Nodes and randomness follow the bot's Elo. Low levels search less and play
// more random legal moves. High levels search deeper and almost never blunder.
const LEVEL_TABLE: LevelPoint[] = [
    { rating: 250, nodes: 1200, temperature: 0.95, random: 0.55 },
    { rating: 600, nodes: 2200, temperature: 0.75, random: 0.32 },
    { rating: 800, nodes: 3200, temperature: 0.62, random: 0.24 },
    { rating: 1000, nodes: 4500, temperature: 0.5, random: 0.16 },
    { rating: 1100, nodes: 6000, temperature: 0.44, random: 0.13 },
    { rating: 1300, nodes: 9000, temperature: 0.36, random: 0.085 },
    { rating: 1600, nodes: 16000, temperature: 0.25, random: 0.045 },
    { rating: 1800, nodes: 22000, temperature: 0.2, random: 0.025 },
    { rating: 2000, nodes: 30000, temperature: 0.15, random: 0.012 },
    { rating: 2400, nodes: 48000, temperature: 0.09, random: 0.003 },
    { rating: 2600, nodes: 64000, temperature: 0.026, random: 0 },
    { rating: 2700, nodes: 72000, temperature: 0.016, random: 0 },
    { rating: 2800, nodes: 84000, temperature: 0.01, random: 0 },
    { rating: 2900, nodes: 96000, temperature: 0.007, random: 0 },
]

function clamp(value: number, min: number, max: number) {
    return Math.min(Math.max(value, min), max)
}

function lerp(low: number, high: number, t: number) {
    return low + (high - low) * t
}

function baseProfile(rating: number) {
    const safe = clamp(rating, LEVEL_TABLE[0].rating, LEVEL_TABLE[LEVEL_TABLE.length - 1].rating)
    const first = LEVEL_TABLE[0]
    const last = LEVEL_TABLE[LEVEL_TABLE.length - 1]

    if (safe <= first.rating) return first
    if (safe >= last.rating) return last

    for (let i = 0; i < LEVEL_TABLE.length - 1; i++) {
        const low = LEVEL_TABLE[i]
        const high = LEVEL_TABLE[i + 1]
        if (safe > high.rating) continue

        const t = (safe - low.rating) / (high.rating - low.rating)
        return {
            rating: safe,
            nodes: lerp(low.nodes, high.nodes, t),
            temperature: lerp(low.temperature, high.temperature, t),
            random: lerp(low.random, high.random, t),
        }
    }

    return last
}

export function botSearchProfile(bot: BotPersona): BotSearchProfile {
    const base = baseProfile(bot.rating)
    // Keep a small floor so the top bots still use their own temperature scale
    // to set their search noise.
    const temperature = Math.max(0.004, base.temperature * (bot.temperatureScale ?? 1))
    const nodes = clamp(Math.round((base.nodes * (bot.nodesScale ?? 1)) / 500) * 500, 1000, 120000)
    const randomMoveChance = clamp(bot.randomMoveChance ?? base.random, 0, 0.85)
    const multipv = bot.rating >= 2600 ? 8 : bot.rating >= 2000 ? 7 : bot.rating >= 1300 ? 6 : 5

    return { nodes, multipv, temperature, randomMoveChance }
}

// ---------------------------------------------------------------------------
// Style features
// ---------------------------------------------------------------------------

const EMPTY_FEATURES: BotStyle = {
    check: 0,
    capture: 0,
    sacrifice: 0,
    kingAttack: 0,
    queen: 0,
    center: 0,
    development: 0,
    pawn: 0,
    castle: 0,
    promotion: 0,
}

function coordinates(square: Square): [number, number] {
    return [square.charCodeAt(0) - 97, Number(square[1]) - 1]
}

function findKing(chess: Chess, color: Color) {
    for (const row of chess.board()) {
        for (const piece of row) {
            if (piece && piece.type === "k" && piece.color === color) return piece.square as Square
        }
    }
    return null
}

function moveFeatures(position: Chess, candidate: DiagnosticCandidate): BotStyle {
    const mover = position.turn()
    const opponent: Color = mover === "w" ? "b" : "w"
    const piece = position.get(candidate.from)
    const captured = position.get(candidate.to)

    const after = new Chess(position.fen())
    let san = candidate.san
    try {
        const moved = after.move({ from: candidate.from, to: candidate.to, promotion: candidate.promotion })
        if (moved?.san) san = moved.san
    } catch {
        return EMPTY_FEATURES
    }

    const movedValue = piece ? PIECE_VALUES[piece.type] : 0
    const capturedValue = captured ? PIECE_VALUES[captured.type] : 0
    const attacked = after.attackers(candidate.to, opponent).length > 0
    const defended = after.attackers(candidate.to, mover).length > 0

    // A sacrifice offers a piece: the moved piece is attacked and it is worth
    // more than the piece it took. A defended piece counts less than a free one.
    let sacrifice = 0
    if (attacked && piece && piece.type !== "k" && movedValue > capturedValue) {
        sacrifice = clamp((movedValue - capturedValue) / 4, 0, 2.5)
        if (defended) sacrifice *= 0.4
    }

    const [toFile, toRank] = coordinates(candidate.to)
    const enemyKing = findKing(after, opponent)
    let kingAttack = 0
    if (enemyKing) {
        const [kingFile, kingRank] = coordinates(enemyKing)
        const distance = Math.max(Math.abs(kingFile - toFile), Math.abs(kingRank - toRank))
        if (distance <= 1) kingAttack = 1
        else if (distance <= 2) kingAttack = 0.7
        else if (distance <= 3) kingAttack = 0.35
    }

    const givesCheck = after.isCheck() ? 1 : 0
    const fromRank = Number(candidate.from[1]) - 1
    const pieceType = piece?.type
    const develops = (pieceType === "n" || pieceType === "b") &&
        ((mover === "w" && fromRank === 0) || (mover === "b" && fromRank === 7))
    const center = toFile >= 2 && toFile <= 5 && toRank >= 1 && toRank <= 5 ? 1 : 0

    return {
        check: givesCheck,
        capture: captured ? 1 : 0,
        sacrifice,
        kingAttack: givesCheck ? Math.max(kingAttack, 0.5) : kingAttack,
        queen: pieceType === "q" ? 1 : 0,
        center,
        development: develops ? 1 : 0,
        pawn: pieceType === "p" ? 1 : 0,
        castle: san.startsWith("O-O") ? 1 : 0,
        promotion: candidate.promotion ? 1 : 0,
    }
}

// ---------------------------------------------------------------------------
// Move choice
// ---------------------------------------------------------------------------

function pickRandomLegal(legal: Move[], random: () => number): BotMove | null {
    if (!legal.length) return null
    const pick = legal[Math.min(legal.length - 1, Math.floor(clamp(random(), 0, 0.999999) * legal.length))]
    return { from: pick.from, to: pick.to, promotion: pick.promotion as PieceSymbol | undefined }
}

function candidateMove(candidate: DiagnosticCandidate): BotMove {
    return { from: candidate.from, to: candidate.to, promotion: candidate.promotion }
}

function findLegalMove(legal: Move[], candidate: DiagnosticCandidate) {
    return legal.find(move => move.from === candidate.from
        && move.to === candidate.to
        && (move.promotion ?? undefined) === (candidate.promotion ?? undefined))
}

function materialBalance(position: Chess, color: Color) {
    let balance = 0
    for (const row of position.board()) {
        for (const piece of row) {
            if (!piece || piece.type === "k") continue
            balance += piece.color === color ? PIECE_VALUES[piece.type] : -PIECE_VALUES[piece.type]
        }
    }
    return balance
}

// Uses the same rules as the game review: a Brilliant is a sound sacrifice
// that is best or nearly best, and a Tricky move is a slightly worse move
// (Good or Inaccuracy) that makes a threat the best move does not make.
// Baby Gotham plays the best Brilliant, or else the best Tricky move.
function findHighlightMove(position: Chess, candidates: DiagnosticCandidate[], legal: Move[]): DiagnosticCandidate | null {
    if (!candidates.length) return null

    const best = candidates.reduce((top, candidate) => candidate.winChance > top.winChance ? candidate : top, candidates[0])
    const bestChance = clamp(best.winChance, 0, 1)
    const bestMove = findLegalMove(legal, best)
    if (!bestMove) return null

    const bestIsMate = best.score.kind === "mate"
    const bestKinds = getMoveThreatKinds(bestMove, isSacrifice(bestMove))
    const beforeMaterial = materialBalance(position, position.turn())

    let bestBrilliant: DiagnosticCandidate | null = null
    let bestTricky: DiagnosticCandidate | null = null

    for (const candidate of candidates) {
        const move = findLegalMove(legal, candidate)
        if (!move) continue

        const chance = clamp(candidate.winChance, 0, 1)
        const loss = Math.max(0, bestChance - chance)
        const candidateIsMate = candidate.score.kind === "mate"
        const sacrifice = isSacrifice(move)

        if (sacrifice) {
            const nearBest = loss <= EXCELLENT_MAX_LOSS
            const terminalBrilliant = candidateIsMate && candidate.score.value > 0
            const soundBrilliant = !candidateIsMate
                && !bestIsMate
                && candidate.evalPawns >= -0.8
                && best.evalPawns < 6
                && beforeMaterial < 8

            if (nearBest && (terminalBrilliant || soundBrilliant)) {
                if (!bestBrilliant || chance > clamp(bestBrilliant.winChance, 0, 1)) bestBrilliant = candidate
                continue
            }
        }

        if (
            !candidateIsMate
            && !bestIsMate
            && loss > EXCELLENT_MAX_LOSS
            && loss <= INACCURACY_MAX_LOSS
            && !isRetreat(move)
        ) {
            const threatKinds = getMoveThreatKinds(move, sacrifice)
            if (threatKinds.size && !Array.from(threatKinds).some(kind => bestKinds.has(kind))) {
                if (!bestTricky || chance > clamp(bestTricky.winChance, 0, 1)) bestTricky = candidate
            }
        }
    }

    return bestBrilliant ?? bestTricky
}

// Engine scores stop at ten pawns in the win-chance curve. For move choice we
// also keep the raw score so a winning bot does not treat every winning move
// as equal. Mates are far above any normal score, and a faster mate is better.
function moveStrength(candidate: DiagnosticCandidate) {
    const { kind, value } = candidate.score
    if (kind === "mate") {
        const distance = Math.max(1, Math.abs(value))
        const bonus = 1 / (distance + 1)
        return value > 0 ? 100 + bonus : -100 - bonus
    }
    return clamp(value / 100, -60, 60)
}

function nonPawnMaterial(position: Chess) {
    let total = 0
    for (const row of position.board()) {
        for (const piece of row) {
            if (!piece || piece.type === "p" || piece.type === "k") continue
            total += PIECE_VALUES[piece.type]
        }
    }
    return total
}

function movesPassedPawn(position: Chess, candidate: DiagnosticCandidate) {
    const piece = position.get(candidate.from)
    if (!piece || piece.type !== "p") return false

    const direction = piece.color === "w" ? 1 : -1
    const fromFile = candidate.from.charCodeAt(0) - 97
    const fromRank = Number(candidate.from[1])

    for (const row of position.board()) {
        for (const other of row) {
            if (!other || other.type !== "p" || other.color === piece.color) continue
            if (other.square === candidate.to) continue
            const file = other.square.charCodeAt(0) - 97
            const rank = Number(other.square[1])
            if (Math.abs(file - fromFile) <= 1 && (rank - fromRank) * direction > 0) return false
        }
    }

    return true
}

function openingChoices(position: Chess, bot: BotPersona) {
    const plan = bot.openingPlan
    if (!plan) return null

    const history = position.history()
    if (position.turn() === "w" && history.length === 0) return plan.white ?? null
    if (position.turn() === "b" && history.length === 1 && plan.black) {
        return plan.black[history[0]] ?? plan.black.default ?? null
    }

    return null
}

function historyCopy(position: Chess) {
    if (position.history().length < 4) return null
    try {
        const copy = new Chess()
        copy.loadPgn(position.pgn())
        return copy
    } catch {
        return null
    }
}

// A move that makes threefold repetition, the fifty-move rule or insufficient
// material ends the game as a draw. Treat it as a draw, not as the engine score.
function moveDrawsByRule(base: Chess | null, candidate: DiagnosticCandidate) {
    if (!base) return false

    let moved = false
    try {
        const result = base.move({ from: candidate.from, to: candidate.to, promotion: candidate.promotion })
        if (!result) return false
        moved = true
        if (base.isCheckmate()) return false
        return base.isThreefoldRepetition() || base.isDrawByFiftyMoves() || isInsufficientMaterialDraw(base)
    } catch {
        return false
    } finally {
        if (moved) base.undo()
    }
}

export function chooseBotMove(
    position: Chess,
    candidates: DiagnosticCandidate[],
    bot: BotPersona,
    random: () => number = Math.random,
): BotMove | null {
    const profile = botSearchProfile(bot)
    const legalMoves = position.moves({ verbose: true })
    if (!legalMoves.length) return null

    const opening = openingChoices(position, bot)
    if (opening?.length) {
        const preferred = candidates.filter(candidate => opening.includes(candidate.san))
        if (preferred.length === 1) return candidateMove(preferred[0])
        if (preferred.length > 1) candidates = preferred
    }

    if (bot.huntsHighlights && candidates.length) {
        const highlight = findHighlightMove(position, candidates, legalMoves)
        if (highlight) return candidateMove(highlight)
    }

    if (random() < profile.randomMoveChance) {
        return pickRandomLegal(legalMoves, random)
    }

    if (!candidates.length) {
        return pickRandomLegal(legalMoves, random)
    }

    if (candidates.length === 1) {
        return candidateMove(candidates[0])
    }

    const base = historyCopy(position)
    const endgame = nonPawnMaterial(position) <= 13
    const evaluated = candidates.map(candidate => {
        const draws = moveDrawsByRule(base, candidate)
        const isWinningMate = !draws && candidate.score.kind === "mate" && candidate.score.value > 0
        return {
            candidate,
            draws,
            isWinningMate,
            chance: draws ? 0.5 : clamp(candidate.winChance, 0, 1),
            strength: draws ? 0 : moveStrength(candidate),
            features: moveFeatures(position, candidate),
        }
    })

    // A forced mate is always the goal. Play the fastest mate.
    const mating = evaluated.filter(item => item.isWinningMate)
    if (mating.length) {
        const fastest = Math.min(...mating.map(item => item.candidate.score.value))
        const best = mating.find(item => item.candidate.score.value === fastest)
        if (best) return candidateMove(best.candidate)
    }

    const bestChance = Math.max(...evaluated.map(item => item.chance))
    const bestStrength = Math.max(...evaluated.map(item => item.strength))
    const clearlyWinning = bestChance >= 0.88 || bestStrength >= 5
    const temperature = Math.max(0.01, profile.temperature)

    const costs = evaluated.map(item => {
        const { candidate, chance, strength, features } = item
        const chanceLoss = Math.max(0, bestChance - chance)
        const evalLoss = Math.max(0, bestStrength - strength)
        const loss = chanceLoss + evalLoss * 0.05

        let styleScore = 0
        for (const key of Object.keys(bot.style) as (keyof BotStyle)[]) {
            styleScore += (bot.style[key] ?? 0) * features[key]
        }

        let bonus = styleScore * temperature
        // Style only matters between reasonable moves. A move that gives away
        // a win chance or material, or a clearly losing position, gets little
        // or no style bonus. The clamp keeps one strong feature from taking over.
        if (clearlyWinning) bonus *= 0.25
        if (loss > 0.12) bonus *= 0.3
        if (chance < 0.3) bonus *= 0.2
        if (endgame && clearlyWinning && movesPassedPawn(position, candidate)) {
            bonus += 0.5 * temperature
        }
        bonus = clamp(bonus, -2 * temperature, 3 * temperature)

        return loss - bonus
    })

    const minCost = Math.min(...costs)
    const weights = costs.map(cost => Math.exp(-(cost - minCost) / temperature))
    const total = weights.reduce((sum, weight) => sum + weight, 0)
    if (!Number.isFinite(total) || total <= 0) return candidateMove(evaluated[0].candidate)

    let pick = clamp(random(), 0, 0.999999) * total
    for (let i = 0; i < evaluated.length; i++) {
        pick -= weights[i]
        if (pick < 0) return candidateMove(evaluated[i].candidate)
    }
    return candidateMove(evaluated[evaluated.length - 1].candidate)
}

// ---------------------------------------------------------------------------
// Resignation and draw agreement
// ---------------------------------------------------------------------------

// Bots do not fight on in hopeless positions and do not grind out long, even
// games forever. Both decisions use the engine win chance of the side to move,
// so they match the position on the board.
export const RESIGN_WIN_CHANCE = 0.06
export const RESIGN_MIN_PLIES = 20
export const RESIGN_CHANCE = 0.03
export const DRAW_AGREEMENT_MIN_PLIES = 80
export const DRAW_AGREEMENT_MIN_CHANCE = 0.42
export const DRAW_AGREEMENT_MAX_CHANCE = 0.58
export const DRAW_AGREEMENT_CHANCE = 0.08

// The losing side sometimes resigns once its best move leaves it with almost
// no winning chances.
export function shouldResign(winChance: number, plies: number, random: () => number = Math.random): boolean {
    if (plies < RESIGN_MIN_PLIES) return false
    return winChance <= RESIGN_WIN_CHANCE && random() < RESIGN_CHANCE
}

// In a long game that is still even, the side to move sometimes offers a draw
// and the other side agrees.
export function shouldAgreeDraw(winChance: number, plies: number, random: () => number = Math.random): boolean {
    if (plies < DRAW_AGREEMENT_MIN_PLIES) return false
    if (winChance < DRAW_AGREEMENT_MIN_CHANCE || winChance > DRAW_AGREEMENT_MAX_CHANCE) return false
    return random() < DRAW_AGREEMENT_CHANCE
}
