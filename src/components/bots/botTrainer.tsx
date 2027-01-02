"use client"

import { useEffect, useMemo, useRef, useState } from "react"
import { useRouter } from "next/navigation"
import Image from "next/image"
import { Chess } from "chess.js"
import type { Color, PieceSymbol, Square } from "chess.js"
import DiagnosticBoard from "@/components/diagnostic/diagnosticBoard"
import type { BoardMove } from "@/components/diagnostic/diagnosticBoard"
import { botSpriteSrc } from "./botSprite"
import { DiagnosticEngine, outcomeFromChess } from "@/engine/diagnosticBot"
import {
    BOTS,
    BOT_TIERS,
    DEFAULT_BOT_ID,
    botSearchProfile,
    chooseBotMove,
    findBot,
    tierForRating,
} from "@/engine/botPersonas"
import type { BotMoveEntry, BotPersona } from "@/engine/botPersonas"
import { queueGameReview } from "@/engine/gameReview"
import { invertColor } from "@/engine/stockfish"
import { isInsufficientMaterialDraw } from "@/engine/drawRules"

type GamePhase = "idle" | "starting" | "player" | "bot" | "finished"
type ResultHeader = "1-0" | "0-1" | "1/2-1/2"

interface BotGameOutcome {
    playerResult: "win" | "draw" | "loss"
    reason: string
    resultHeader: ResultHeader
}

function outcomeForGame(chess: Chess, playerColor: Color): BotGameOutcome {
    const outcome = outcomeFromChess(chess, playerColor)
    const resultHeader: ResultHeader = outcome.result === "win"
        ? (playerColor === "w" ? "1-0" : "0-1")
        : outcome.result === "loss"
            ? (playerColor === "w" ? "0-1" : "1-0")
            : "1/2-1/2"

    return { playerResult: outcome.result, reason: outcome.reason, resultHeader }
}

function BotCard(props: { bot: BotPersona, selected: boolean, disabled: boolean, onSelect: () => void }) {
    const { bot, selected, disabled } = props

    return (
        <button
            type="button"
            onClick={props.onSelect}
            disabled={disabled}
            aria-pressed={selected}
            className={`text-left rounded-borderRoundness p-2.5 flex flex-col gap-1.5 border transition-colors ${selected ? "bg-backgroundBoxBoxHighlighted text-black border-transparent" : "bg-backgroundBoxBox hover:bg-backgroundBoxBoxHover text-foreground border-backgroundBoxBox"} ${disabled ? "opacity-60 cursor-not-allowed" : ""}`}
        >
            <div className="flex flex-row items-center gap-2.5">
                <Image
                    draggable={false}
                    src={botSpriteSrc(bot.id)}
                    alt=""
                    width={44}
                    height={44}
                    className={`w-11 h-11 shrink-0 rounded-borderRoundness ${selected ? "ring-2 ring-black/15" : ""}`}
                />
                <div className="min-w-0 flex-1 flex flex-col gap-0.5">
                    <div className="flex flex-row flex-wrap justify-between items-baseline gap-x-2 gap-y-0.5">
                        <span className={`font-extrabold text-sm ${selected ? "text-black" : "text-foreground"}`}>{bot.name}</span>
                        <span className={`text-xs font-extrabold whitespace-nowrap ${selected ? "text-black" : "text-backgroundBoxBoxHighlightedHover"}`}>
                            Elo {bot.displayRating ?? bot.rating}
                        </span>
                    </div>
                    <span className={`text-[11px] font-bold ${selected ? "text-black/75" : "text-foregroundGrey"}`}>{bot.tagline}</span>
                </div>
            </div>
            <span className={`text-xs leading-snug ${selected ? "text-black/80" : "text-foregroundGrey"}`}>{bot.description}</span>
            <div className="flex flex-row flex-wrap gap-1 mt-0.5">
                {bot.tags.map(tag => (
                    <span key={tag} className={`text-[10px] px-1.5 py-0.5 rounded-full font-bold ${selected ? "bg-black/15 text-black" : "bg-backgroundBox text-foregroundGrey"}`}>
                        {tag}
                    </span>
                ))}
            </div>
        </button>
    )
}

export default function BotTrainer() {
    const router = useRouter()

    const [botId, setBotId] = useState(DEFAULT_BOT_ID)
    const [phase, setPhase] = useState<GamePhase>("idle")
    const [playerColor, setPlayerColor] = useState<Color>("w")
    const [fen, setFen] = useState(() => new Chess().fen())
    const [lastMove, setLastMove] = useState<{ from: Square, to: Square } | null>(null)
    const [moves, setMoves] = useState<BotMoveEntry[]>([])
    const [outcome, setOutcome] = useState<BotGameOutcome | null>(null)
    const [error, setError] = useState<string | null>(null)

    const engineRef = useRef<DiagnosticEngine | null>(null)
    const sessionRef = useRef(0)
    const busyRef = useRef(false)
    const chessRef = useRef(new Chess())
    const entriesRef = useRef<BotMoveEntry[]>([])
    const playerColorRef = useRef<Color>("w")

    const bot = findBot(botId)
    const active = phase === "starting" || phase === "player" || phase === "bot"

    useEffect(() => {
        return () => {
            sessionRef.current++
            engineRef.current?.dispose()
            engineRef.current = null
        }
    }, [])

    async function ensureEngine() {
        if (engineRef.current) return engineRef.current
        const engine = new DiagnosticEngine()
        engineRef.current = engine
        try {
            await engine.load()
            return engine
        } catch (loadError) {
            if (engineRef.current === engine) engineRef.current = null
            engine.dispose()
            throw loadError
        }
    }

    function publishMoves() {
        setMoves([...entriesRef.current])
    }

    function finishGame(session: number, gameOutcome: BotGameOutcome) {
        if (session !== sessionRef.current) return

        setMoves([...entriesRef.current])
        setOutcome(gameOutcome)
        setPhase("finished")
        busyRef.current = false
    }

    async function performBotMove(session: number, engine: DiagnosticEngine, chess: Chess, botColor: Color, persona: BotPersona) {
        const profile = botSearchProfile(persona)
        const search = await engine.search(chess.fen(), { nodes: profile.nodes, multipv: profile.multipv })
        if (session !== sessionRef.current) return

        const chosen = chooseBotMove(chess, search.candidates, persona)
        if (!chosen) {
            setError("The engine did not find a move. Start a new game.")
            setPhase("idle")
            return
        }

        let moved
        try {
            moved = chess.move({ from: chosen.from, to: chosen.to, promotion: chosen.promotion })
        } catch {
            const legal = chess.moves({ verbose: true })
            const fallback = legal[0]
            if (!fallback) {
                setError("The engine did not find a legal move. Start a new game.")
                setPhase("idle")
                return
            }
            moved = chess.move({
                from: fallback.from,
                to: fallback.to,
                promotion: fallback.promotion as PieceSymbol | undefined,
            })
        }

        if (!moved) {
            setError("The bot could not move. Start a new game.")
            setPhase("idle")
            return
        }

        setFen(chess.fen())
        setLastMove({ from: moved.from as Square, to: moved.to as Square })
        entriesRef.current.push({ san: moved.san, mover: botColor, isPlayer: false })
        publishMoves()

        if (chess.isGameOver() || isInsufficientMaterialDraw(chess)) {
            finishGame(session, outcomeForGame(chess, playerColorRef.current))
            return
        }

        setPhase("player")
    }

    async function startGame(color: Color) {
        const session = ++sessionRef.current
        busyRef.current = false
        engineRef.current?.stop()

        const persona = findBot(botId)
        setError(null)
        setOutcome(null)
        setLastMove(null)
        setMoves([])
        entriesRef.current = []
        setPlayerColor(color)
        playerColorRef.current = color

        const chess = new Chess()
        chessRef.current = chess
        setFen(chess.fen())
        setPhase("starting")

        try {
            const engine = await ensureEngine()
            if (session !== sessionRef.current) return

            if (color === "w") {
                setPhase("player")
                return
            }

            setPhase("bot")
            await performBotMove(session, engine, chess, invertColor(color), persona)
        } catch (startError) {
            if (session !== sessionRef.current) return
            setPhase("idle")
            setError(startError instanceof Error ? startError.message : "The engine could not start. Reload the page and try again.")
        }
    }

    async function handlePlayerMove(move: BoardMove) {
        if (phase !== "player" || busyRef.current) return
        const engine = engineRef.current
        if (!engine) return

        const session = sessionRef.current
        const chess = chessRef.current
        const color = playerColorRef.current
        if (chess.turn() !== color) return

        busyRef.current = true
        try {
            const piece = chess.get(move.from)
            const needsPromotion = piece?.type === "p" && (move.to[1] === "8" || move.to[1] === "1")
            let moved
            try {
                moved = chess.move({
                    from: move.from,
                    to: move.to,
                    promotion: needsPromotion ? (move.promotion ?? "q") : undefined,
                })
            } catch {
                return
            }
            if (!moved) return

            setFen(chess.fen())
            setLastMove({ from: moved.from as Square, to: moved.to as Square })
            entriesRef.current.push({ san: moved.san, mover: color, isPlayer: true })
            publishMoves()

            if (chess.isGameOver() || isInsufficientMaterialDraw(chess)) {
                finishGame(session, outcomeForGame(chess, color))
                return
            }

            setPhase("bot")
            await performBotMove(session, engine, chess, invertColor(color), findBot(botId))
        } catch (moveError) {
            if (session !== sessionRef.current) return
            setError(moveError instanceof Error ? moveError.message : "The game stopped. Start a new game.")
            setPhase("idle")
        } finally {
            if (session === sessionRef.current) busyRef.current = false
        }
    }

    function resign() {
        if (phase !== "player" && phase !== "bot") return
        sessionRef.current++
        engineRef.current?.stop()
        busyRef.current = false
        const color = playerColorRef.current
        setMoves([...entriesRef.current])
        setOutcome({
            playerResult: "loss",
            reason: "you resigned",
            resultHeader: color === "w" ? "0-1" : "1-0",
        })
        setPhase("finished")
    }

    function selectBot(id: string) {
        if (active) return
        if (id === botId && phase === "idle") return

        sessionRef.current++
        engineRef.current?.stop()
        busyRef.current = false

        setBotId(id)
        setPhase("idle")
        setFen(new Chess().fen())
        setLastMove(null)
        setMoves([])
        setOutcome(null)
        setError(null)
        chessRef.current = new Chess()
        entriesRef.current = []
        setPlayerColor("w")
        playerColorRef.current = "w"
    }

    function exportToReview() {
        if (!entriesRef.current.length) return

        const chess = chessRef.current
        const persona = findBot(botId)
        const color = playerColorRef.current
        const isWhiteBot = color === "b"
        const resultHeader = outcome?.resultHeader ?? "*"
        const now = new Date()
        const date = `${now.getFullYear()}.${String(now.getMonth() + 1).padStart(2, "0")}.${String(now.getDate()).padStart(2, "0")}`

        chess.header("Event", "Meso Chess bot game")
        chess.header("Site", "Meso Chess")
        chess.header("Date", date)
        chess.header("White", isWhiteBot ? persona.name : "You")
        chess.header("Black", isWhiteBot ? "You" : persona.name)
        chess.header("Result", resultHeader)
        if (isWhiteBot) chess.header("WhiteElo", String(persona.rating))
        else chess.header("BlackElo", String(persona.rating))

        queueGameReview(chess.pgn())
        router.push("/")
    }

    const moveRows = useMemo(() => {
        const rows: { number: number, white?: BotMoveEntry, black?: BotMoveEntry }[] = []
        moves.forEach((entry, index) => {
            const moveNumber = Math.floor(index / 2) + 1
            if (index % 2 === 0) {
                rows.push({ number: moveNumber, white: entry })
            } else {
                const last = rows[rows.length - 1]
                if (last && last.number === moveNumber && !last.black) last.black = entry
                else rows.push({ number: moveNumber, black: entry })
            }
        })
        return rows
    }, [moves])

    const statusText = phase === "idle"
        ? `Choose a side to play ${bot.name}.`
        : phase === "starting"
            ? "Loading the light Stockfish engine…"
            : phase === "player"
                ? "Your move."
                : phase === "bot"
                    ? `${bot.name} is thinking…`
                    : outcome
                        ? outcome.playerResult === "win"
                            ? `You won: ${outcome.reason}.`
                            : outcome.playerResult === "draw"
                                ? `Draw: ${outcome.reason}.`
                                : `You lost: ${outcome.reason}.`
                        : "Game over."

    return (
        <div className="w-full flex flex-col gap-4">
            <div className="flex flex-col gap-1">
                <h2 className="text-xl font-extrabold text-foreground">Play bots</h2>
                <p className="text-foregroundGrey max-w-[860px]">
                    Pick a bot with its own Elo and playing style. Every bot uses light Stockfish with its own move preferences: Tal attacks and sacrifices, Fischer plays with high accuracy, and lower-Elo bots make human-like mistakes. After the game, export it to game review.
                </p>
            </div>

            {error ? (
                <div className="bg-lossRed text-white rounded-borderRoundness p-3 font-bold" role="alert">{error}</div>
            ) : null}

            <div className="grid grid-cols-1 vertical:grid-cols-[minmax(0,500px)_minmax(0,1fr)] gap-4 items-start">
                <section className="bg-backgroundBox rounded-borderRoundness p-4 flex flex-col gap-3 min-w-0">
                    <div className="flex flex-row flex-wrap justify-between items-start gap-2">
                        <div className="flex flex-row items-center gap-3 min-w-0 flex-1">
                            <Image
                                draggable={false}
                                src={botSpriteSrc(bot.id)}
                                alt=""
                                width={56}
                                height={56}
                                className="w-14 h-14 shrink-0 rounded-borderRoundness"
                            />
                            <div className="min-w-0">
                                <h2 className="font-extrabold text-lg text-foreground leading-tight">{bot.name}</h2>
                                <p className="text-xs text-foregroundGrey">{bot.title} · {bot.tagline}</p>
                            </div>
                        </div>
                        <span className="bg-backgroundBoxBox rounded-borderRoundness px-2.5 py-1 text-xs font-extrabold text-foreground whitespace-nowrap">
                            Elo {bot.displayRating ?? bot.rating}
                        </span>
                    </div>

                    <DiagnosticBoard
                        fen={fen}
                        playerColor={playerColor}
                        lastMove={lastMove}
                        interactive={phase === "player"}
                        onMove={move => { void handlePlayerMove(move) }}
                    />

                    <div className="flex flex-col gap-2">
                        <p className="text-sm text-foregroundGrey text-center min-h-[20px]" aria-live="polite">{statusText}</p>

                        {phase === "idle" || phase === "starting" ? (
                            <div className="flex flex-row flex-wrap justify-center gap-2">
                                <button
                                    type="button"
                                    onClick={() => { void startGame("w") }}
                                    disabled={phase === "starting"}
                                    className="px-4 py-2 rounded-borderRoundness text-sm font-extrabold bg-backgroundBoxBoxHighlighted hover:bg-backgroundBoxBoxHighlightedHover transition-colors disabled:opacity-60 disabled:cursor-not-allowed"
                                >
                                    Play as White
                                </button>
                                <button
                                    type="button"
                                    onClick={() => { void startGame("b") }}
                                    disabled={phase === "starting"}
                                    className="px-4 py-2 rounded-borderRoundness text-sm font-bold bg-backgroundBoxBox text-foregroundGrey hover:bg-backgroundBoxBoxHover hover:text-foregroundHighlighted transition-colors disabled:opacity-60 disabled:cursor-not-allowed"
                                >
                                    Play as Black
                                </button>
                            </div>
                        ) : null}

                        {phase === "player" || phase === "bot" ? (
                            <div className="flex justify-center">
                                <button
                                    type="button"
                                    onClick={resign}
                                    className="px-3 py-1.5 rounded-borderRoundness bg-backgroundBoxBox text-sm font-bold text-foregroundGrey hover:bg-backgroundBoxBoxHover hover:text-foregroundHighlighted transition-colors"
                                >
                                    Resign
                                </button>
                            </div>
                        ) : null}

                        {phase === "finished" ? (
                            <div className="flex flex-row flex-wrap justify-center gap-2">
                                <button
                                    type="button"
                                    onClick={() => { void startGame("w") }}
                                    className="px-4 py-2 rounded-borderRoundness text-sm font-extrabold bg-backgroundBoxBoxHighlighted hover:bg-backgroundBoxBoxHighlightedHover transition-colors"
                                >
                                    Play again as White
                                </button>
                                <button
                                    type="button"
                                    onClick={() => { void startGame("b") }}
                                    className="px-4 py-2 rounded-borderRoundness text-sm font-bold bg-backgroundBoxBox text-foregroundGrey hover:bg-backgroundBoxBoxHover hover:text-foregroundHighlighted transition-colors"
                                >
                                    Play again as Black
                                </button>
                            </div>
                        ) : null}

                        <div className="flex flex-col gap-1">
                            <button
                                type="button"
                                onClick={exportToReview}
                                disabled={moves.length === 0}
                                className={`h-10 px-4 rounded-borderRoundness text-sm font-extrabold transition-colors disabled:opacity-50 disabled:cursor-not-allowed ${phase === "finished" ? "bg-backgroundBoxBoxHighlighted hover:bg-backgroundBoxBoxHighlightedHover" : "bg-backgroundBoxBox text-foreground hover:bg-backgroundBoxBoxHover hover:text-foregroundHighlighted"}`}
                            >
                                Export to game review
                            </button>
                            <p className="text-[11px] text-foregroundGrey leading-snug text-center">
                                Sends the moves to the analyzer and starts a full game review. It leaves this bot game.
                            </p>
                        </div>
                    </div>
                </section>

                <aside className="flex flex-col gap-3 min-w-0">
                    <section className="bg-backgroundBox rounded-borderRoundness p-4 flex flex-col gap-3 min-w-0">
                        <div className="flex flex-row flex-wrap justify-between items-baseline gap-2">
                            <h2 className="font-extrabold text-lg text-foreground">Choose a bot</h2>
                            <span className="text-xs text-foregroundGrey">{BOTS.length} bots · Elo 250 to 2882</span>
                        </div>
                        <p className="text-xs text-foregroundGrey">
                            {active
                                ? "Finish or resign the game to pick another bot."
                                : "Each bot has its own Elo and playing style. Click a bot to select it."}
                        </p>

                        <div className="max-h-[460px] overflow-y-auto flex flex-col gap-3 pr-1">
                            {BOT_TIERS.map(tier => {
                                const tierBots = BOTS.filter(candidate => tierForRating(candidate.rating) === tier.id)
                                if (!tierBots.length) return null

                                return (
                                    <div key={tier.id} className="flex flex-col gap-2">
                                        <div className="flex flex-row items-baseline justify-between gap-2">
                                            <h3 className="text-xs uppercase tracking-wide font-extrabold text-foreground">{tier.label}</h3>
                                            <span className="text-[11px] text-foregroundGrey">{tier.hint}</span>
                                        </div>
                                        <div className="grid grid-cols-1 reduceNav:grid-cols-2 gap-2">
                                            {tierBots.map(candidate => (
                                                <BotCard
                                                    key={candidate.id}
                                                    bot={candidate}
                                                    selected={candidate.id === botId}
                                                    disabled={active}
                                                    onSelect={() => selectBot(candidate.id)}
                                                />
                                            ))}
                                        </div>
                                    </div>
                                )
                            })}
                        </div>
                    </section>

                    <section className="bg-backgroundBox rounded-borderRoundness p-4 flex flex-col gap-2 min-w-0">
                        <div className="flex flex-row flex-wrap justify-between items-baseline gap-1">
                            <h2 className="font-extrabold text-lg text-foreground">Moves</h2>
                            <span className="text-xs text-foregroundGrey">Your moves are bold</span>
                        </div>
                        {moveRows.length ? (
                            <div className="max-h-[220px] overflow-y-auto flex flex-col gap-1 pr-1">
                                {moveRows.map(row => (
                                    <div key={row.number} className="flex flex-row items-baseline gap-2 text-sm">
                                        <span className="w-9 shrink-0 text-right font-mono text-xs text-foregroundGrey">{row.number}.</span>
                                        <span className="w-24 shrink-0">
                                            {row.white ? (
                                                <span className={row.white.isPlayer ? "font-extrabold text-foreground" : "text-foregroundGrey"}>{row.white.san}</span>
                                            ) : ""}
                                        </span>
                                        <span className="w-24 shrink-0">
                                            {row.black ? (
                                                <span className={row.black.isPlayer ? "font-extrabold text-foreground" : "text-foregroundGrey"}>{row.black.san}</span>
                                            ) : ""}
                                        </span>
                                    </div>
                                ))}
                            </div>
                        ) : (
                            <p className="text-sm text-foregroundGrey">Moves will appear here.</p>
                        )}
                    </section>
                </aside>
            </div>
        </div>
    )
}
