"use client"

import { useEffect, useMemo, useRef, useState } from "react"
import { useRouter } from "next/navigation"
import Image from "next/image"
import { Chess } from "chess.js"
import type { Color, Square } from "chess.js"
import DiagnosticBoard from "./diagnosticBoard"
import type { BoardMove } from "./diagnosticBoard"
import DiagnosticReportView from "./diagnosticReport"
import { botSpriteSrc } from "@/components/bots/botSprite"
import {
    buildDiagnosticReport,
    chooseBotMove,
    DIAGNOSTIC_ANALYSIS_NODES,
    DIAGNOSTIC_INITIAL_RATING,
    DiagnosticEngine,
    diagnosticMoveRating,
    diagnosticProfileForRating,
    getLiveDiagnosticStats,
    moverEvalPawns,
    outcomeFromChess,
    whiteEvalFromScore,
    winChanceForScore,
} from "@/engine/diagnosticBot"
import type {
    DiagnosticLiveStats,
    DiagnosticMoveEntry,
    DiagnosticOutcome,
    DiagnosticReport,
    EngineScore,
} from "@/engine/diagnosticBot"
import { MIN_RATED_MOVES, typicalAccuracyFor } from "@/engine/accuracy"
import { queueGameReview } from "@/engine/gameReview"
import { RATING_META, getRatingLabel } from "@/engine/ratings"
import { invertColor } from "@/engine/stockfish"
import { isInsufficientMaterialDraw } from "@/engine/drawRules"

type GamePhase = "idle" | "starting" | "player" | "bot" | "finished"

interface LivePosition {
    score: EngineScore,
    sideToMove: Color,
}

interface PreEval {
    fen: string,
    sideToMove: Color,
    score: EngineScore,
    bestUci: string | null,
    bestSan: string | null,
    legalMoveCount: number,
}

function Metric(props: { label: string, value: React.ReactNode, detail: string }) {
    return (
        <div className="bg-backgroundBoxBox rounded-borderRoundness p-3 flex flex-col gap-1 min-w-0">
            <span className="text-[11px] uppercase tracking-wide font-bold text-foregroundGrey">{props.label}</span>
            <span className="text-2xl font-extrabold leading-none text-foreground">{props.value}</span>
            <span className="text-xs text-foregroundGrey leading-snug">{props.detail}</span>
        </div>
    )
}

function MoveToken(props: { entry: DiagnosticMoveEntry }) {
    const { entry } = props
    const rating = entry.moveRating
    const textClass = entry.isPlayer && rating ? RATING_META[rating].textClass : "text-foreground"
    const title = entry.isPlayer && rating
        ? `${getRatingLabel(rating)}${entry.pointsLost ? ` · lost ${Math.round(entry.pointsLost * 100)}% win chance` : ""}`
        : undefined

    return <span title={title} className={`${textClass} ${entry.isPlayer ? "font-extrabold" : "font-normal"}`}>{entry.san}</span>
}

export default function DiagnosticTrainer() {
    const router = useRouter()
    const [phase, setPhase] = useState<GamePhase>("idle")
    const [playerColor, setPlayerColor] = useState<Color>("w")
    const [fen, setFen] = useState(() => new Chess().fen())
    const [lastMove, setLastMove] = useState<{ from: Square, to: Square } | null>(null)
    const [entries, setEntries] = useState<DiagnosticMoveEntry[]>([])
    const [liveStats, setLiveStats] = useState<DiagnosticLiveStats>(() => getLiveDiagnosticStats([], "w"))
    const [livePosition, setLivePosition] = useState<LivePosition | null>(null)
    const [outcome, setOutcome] = useState<DiagnosticOutcome | null>(null)
    const [report, setReport] = useState<DiagnosticReport | null>(null)
    const [error, setError] = useState<string | null>(null)

    const engineRef = useRef<DiagnosticEngine | null>(null)
    const sessionRef = useRef(0)
    const busyRef = useRef(false)
    const chessRef = useRef<Chess>(new Chess())
    const entriesRef = useRef<DiagnosticMoveEntry[]>([])
    const playerColorRef = useRef<Color>("w")
    const botRatingRef = useRef(DIAGNOSTIC_INITIAL_RATING)
    const preEvalRef = useRef<PreEval | null>(null)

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

    function publishEntries() {
        setEntries([...entriesRef.current])
    }

    function syncLive(color: Color) {
        const stats = getLiveDiagnosticStats(entriesRef.current, color)
        botRatingRef.current = stats.playerRating
        setLiveStats(stats)
        return stats
    }

    async function searchPlayerTurn(engine: DiagnosticEngine): Promise<PreEval | null> {
        const chess = chessRef.current
        if (chess.isGameOver() || isInsufficientMaterialDraw(chess)) return null

        const fenBefore = chess.fen()
        const legalMoveCount = chess.moves().length
        const search = await engine.search(fenBefore, { nodes: DIAGNOSTIC_ANALYSIS_NODES, multipv: 1 })
        const best = search.best
        if (!best) return null

        return {
            fen: fenBefore,
            sideToMove: search.sideToMove,
            score: best.score,
            bestUci: best.uci,
            bestSan: best.san,
            legalMoveCount,
        }
    }

    function finishGame(session: number, gameOutcome: DiagnosticOutcome) {
        if (session !== sessionRef.current) return

        const finalEntries = [...entriesRef.current]
        const color = playerColorRef.current

        setEntries(finalEntries)
        setOutcome(gameOutcome)
        setReport(buildDiagnosticReport(finalEntries, color, gameOutcome))
        setPhase("finished")
        setLivePosition(null)
        preEvalRef.current = null
        syncLive(color)
        busyRef.current = false
    }

    async function startGame(color: Color) {
        const session = ++sessionRef.current
        busyRef.current = false
        engineRef.current?.stop()

        setError(null)
        setReport(null)
        setOutcome(null)
        setLastMove(null)
        setEntries([])
        setLivePosition(null)
        setPlayerColor(color)
        playerColorRef.current = color
        preEvalRef.current = null
        botRatingRef.current = DIAGNOSTIC_INITIAL_RATING

        const chess = new Chess()
        chessRef.current = chess
        entriesRef.current = [{
            ply: 0,
            moveNumber: 0,
            mover: null,
            isPlayer: false,
            san: "",
            color: chess.turn(),
            fen: chess.fen(),
            whiteEval: 0,
            mateInWhite: null,
        }]
        syncLive(color)
        setFen(chess.fen())
        setPhase("starting")

        try {
            const engine = await ensureEngine()
            if (session !== sessionRef.current) return

            if (color === "w") {
                const pre = await searchPlayerTurn(engine)
                if (session !== sessionRef.current) return
                if (!pre) {
                    finishGame(session, outcomeFromChess(chess, color))
                    return
                }
                preEvalRef.current = pre
                setLivePosition({ score: pre.score, sideToMove: pre.sideToMove })
                setPhase("player")
                return
            }

            setPhase("bot")
            const profile = diagnosticProfileForRating(DIAGNOSTIC_INITIAL_RATING)
            const search = await engine.search(chess.fen(), { nodes: profile.nodes, multipv: profile.multipv })
            if (session !== sessionRef.current) return
            await performBotMove(session, engine, chess, invertColor(color), search)
        } catch (startError) {
            if (session !== sessionRef.current) return
            setPhase("idle")
            setError(startError instanceof Error ? startError.message : "The engine could not start. Reload the page and try again.")
        }
    }

    async function performBotMove(session: number, engine: DiagnosticEngine, chess: Chess, botColor: Color, search: Awaited<ReturnType<DiagnosticEngine["search"]>>) {
        let chosen = search.best ? chooseBotMove(search.candidates, botRatingRef.current) : null
        if (!chosen) {
            setError("The engine did not find a move. Start a new game.")
            setPhase("idle")
            return
        }

        const fenBefore = chess.fen()
        let moved
        try {
            moved = chess.move({ from: chosen.from, to: chosen.to, promotion: chosen.promotion })
        } catch {
            chosen = search.candidates.find(candidate => {
                try {
                    const test = new Chess(fenBefore)
                    test.move({ from: candidate.from, to: candidate.to, promotion: candidate.promotion })
                    return true
                } catch {
                    return false
                }
            }) ?? null
            if (!chosen) {
                setError("The engine did not find a legal move. Start a new game.")
                setPhase("idle")
                return
            }
            moved = chess.move({ from: chosen.from, to: chosen.to, promotion: chosen.promotion })
        }

        const fenAfter = chess.fen()
        const botPly = entriesRef.current.length
        setFen(fenAfter)
        setLastMove({ from: moved.from as Square, to: moved.to as Square })

        if (chess.isGameOver() || isInsufficientMaterialDraw(chess)) {
            const botWon = chess.isCheckmate()
            const entry: DiagnosticMoveEntry = {
                ply: botPly,
                moveNumber: Math.ceil(botPly / 2),
                mover: botColor,
                isPlayer: false,
                san: moved.san,
                color: chess.turn(),
                fen: fenAfter,
                whiteEval: botWon ? (botColor === "w" ? 10 : -10) : 0,
                mateInWhite: null,
                moveRating: botWon ? "best" : "good",
                pointsLost: 0,
                checkmate: botWon,
                fenBefore,
                evalBeforePawns: search.best ? moverEvalPawns(search.best.score, search.sideToMove, botColor) : null,
                evalAfterPawns: botWon ? 10 : 0,
            }
            entriesRef.current.push(entry)
            publishEntries()
            finishGame(session, outcomeFromChess(chess, playerColorRef.current))
            return
        }

        const preNext = await searchPlayerTurn(engine)
        if (session !== sessionRef.current) return
        if (!preNext) {
            finishGame(session, outcomeFromChess(chess, playerColorRef.current))
            return
        }

        const { whiteEval, mateInWhite } = whiteEvalFromScore(preNext.score, preNext.sideToMove)
        const botWinBefore = search.best ? winChanceForScore(search.best.score, search.sideToMove, botColor) : 0.5
        const botWinAfter = winChanceForScore(preNext.score, preNext.sideToMove, botColor)
        const entry: DiagnosticMoveEntry = {
            ply: botPly,
            moveNumber: Math.ceil(botPly / 2),
            mover: botColor,
            isPlayer: false,
            san: moved.san,
            color: preNext.sideToMove,
            fen: fenAfter,
            whiteEval,
            mateInWhite,
            moveRating: "good",
            pointsLost: Math.max(0, botWinBefore - botWinAfter),
            fenBefore,
            evalBeforePawns: search.best ? moverEvalPawns(search.best.score, search.sideToMove, botColor) : null,
            evalAfterPawns: moverEvalPawns(preNext.score, preNext.sideToMove, botColor),
        }
        entriesRef.current.push(entry)
        publishEntries()
        syncLive(playerColorRef.current)

        preEvalRef.current = preNext
        setLivePosition({ score: preNext.score, sideToMove: preNext.sideToMove })
        setPhase("player")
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
            let pre = preEvalRef.current && preEvalRef.current.fen === chess.fen() ? preEvalRef.current : null
            if (!pre) {
                pre = await searchPlayerTurn(engine)
                if (session !== sessionRef.current) return
                if (!pre) {
                    finishGame(session, outcomeFromChess(chess, color))
                    return
                }
            }

            const fenBefore = chess.fen()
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

            const fenAfter = chess.fen()
            const movedUci = `${moved.from}${moved.to}${moved.promotion ?? ""}`
            const isBest = pre.bestUci === movedUci
            const isForced = pre.legalMoveCount === 1
            const winBefore = winChanceForScore(pre.score, pre.sideToMove, color)
            const beforePawns = moverEvalPawns(pre.score, pre.sideToMove, color)

            setFen(fenAfter)
            setLastMove({ from: moved.from as Square, to: moved.to as Square })
            setPhase("bot")
            preEvalRef.current = null

            const ply = entriesRef.current.length
            const moveNumber = Math.ceil(ply / 2)

            if (chess.isGameOver() || isInsufficientMaterialDraw(chess)) {
                const checkmate = chess.isCheckmate()
                const winAfter = checkmate ? 1 : 0.5
                const pointsLost = Math.max(0, winBefore - winAfter)
                const rating = diagnosticMoveRating(pointsLost, isBest, isForced, checkmate)
                const { whiteEval, mateInWhite } = checkmate
                    ? { whiteEval: color === "w" ? 10 : -10, mateInWhite: null }
                    : { whiteEval: 0, mateInWhite: null }
                entriesRef.current.push({
                    ply,
                    moveNumber,
                    mover: color,
                    isPlayer: true,
                    san: moved.san,
                    color: chess.turn(),
                    fen: fenAfter,
                    whiteEval,
                    mateInWhite,
                    moveRating: rating,
                    pointsLost,
                    checkmate,
                    forced: isForced,
                    fenBefore,
                    bestSan: pre.bestSan,
                    bestUci: pre.bestUci,
                    evalBeforePawns: beforePawns,
                    evalAfterPawns: checkmate ? 10 : 0,
                })
                publishEntries()
                finishGame(session, outcomeFromChess(chess, color))
                return
            }

            const botColor = invertColor(color)
            const profile = diagnosticProfileForRating(botRatingRef.current)
            const search = await engine.search(fenAfter, { nodes: profile.nodes, multipv: profile.multipv })
            if (session !== sessionRef.current) return
            if (!search.best) {
                setError("The engine did not find a move after your move. Start a new game.")
                setPhase("idle")
                return
            }

            const winAfter = winChanceForScore(search.best.score, search.sideToMove, color)
            const pointsLost = Math.max(0, winBefore - winAfter)
            const rating = diagnosticMoveRating(pointsLost, isBest, isForced, false)
            const { whiteEval, mateInWhite } = whiteEvalFromScore(search.best.score, search.sideToMove)

            entriesRef.current.push({
                ply,
                moveNumber,
                mover: color,
                isPlayer: true,
                san: moved.san,
                color: search.sideToMove,
                fen: fenAfter,
                whiteEval,
                mateInWhite,
                moveRating: rating,
                pointsLost,
                forced: isForced,
                fenBefore,
                bestSan: pre.bestSan,
                bestUci: pre.bestUci,
                evalBeforePawns: beforePawns,
                evalAfterPawns: moverEvalPawns(search.best.score, search.sideToMove, color),
            })
            publishEntries()
            syncLive(color)
            setLivePosition({ score: search.best.score, sideToMove: search.sideToMove })

            await performBotMove(session, engine, chess, botColor, search)
        } catch (moveError) {
            if (session !== sessionRef.current) return
            setError(moveError instanceof Error ? moveError.message : "The game stopped. Start a new game.")
            setPhase("idle")
        } finally {
            if (session === sessionRef.current) busyRef.current = false
        }
    }

    function resign() {
        if (phase !== "player") return
        finishGame(sessionRef.current, { result: "loss", reason: "you resigned" })
    }

    function exportToReview() {
        if (!entriesRef.current.some(entry => entry.mover)) return

        const chess = chessRef.current
        const isWhitePlayer = playerColorRef.current === "w"
        const resultHeader = !outcome
            ? "*"
            : outcome.result === "win"
                ? (isWhitePlayer ? "1-0" : "0-1")
                : outcome.result === "loss"
                    ? (isWhitePlayer ? "0-1" : "1-0")
                    : "1/2-1/2"
        const now = new Date()
        const date = `${now.getFullYear()}.${String(now.getMonth() + 1).padStart(2, "0")}.${String(now.getDate()).padStart(2, "0")}`

        chess.header("Event", "Meso Chess adaptive bot game")
        chess.header("Site", "Meso Chess")
        chess.header("Date", date)
        chess.header("White", isWhitePlayer ? "You" : "Adaptive bot")
        chess.header("Black", isWhitePlayer ? "Adaptive bot" : "You")
        chess.header("Result", resultHeader)
        // The bot matched your estimated level, so its Elo is the best rating
        // anchor for the game review.
        if (isWhitePlayer) chess.header("BlackElo", String(botRatingRef.current))
        else chess.header("WhiteElo", String(botRatingRef.current))

        queueGameReview(chess.pgn())
        router.push("/")
    }

    const botProfile = diagnosticProfileForRating(liveStats.playerRating)
    const liveTypical = typicalAccuracyFor(liveStats.playerRating)
    const accuracyDetail = liveStats.accuracy !== null && liveStats.ratedMoves >= MIN_RATED_MOVES
        ? `Typical at ${liveStats.playerRating} Elo: ${liveTypical.toFixed(1)}%`
        : liveStats.ratedMoves > 0
            ? `${liveStats.ratedMoves} rated ${liveStats.ratedMoves === 1 ? "move" : "moves"}. Three are needed for accuracy.`
            : "Needs at least 3 rated moves."

    let playerWin = 0.5
    let positionValue = "Equal"
    let positionDetail = "Bot target: draw (0.00)"
    if (phase === "finished" && outcome) {
        playerWin = outcome.result === "win" ? 1 : outcome.result === "draw" ? 0.5 : 0
        positionValue = outcome.result === "win" ? "Win" : outcome.result === "draw" ? "Draw" : "Loss"
        positionDetail = outcome.reason
    } else if (livePosition) {
        playerWin = winChanceForScore(livePosition.score, livePosition.sideToMove, playerColor)
        if (livePosition.score.kind === "mate") {
            const mateForPlayer = livePosition.sideToMove === playerColor ? livePosition.score.value : -livePosition.score.value
            positionValue = mateForPlayer > 0 ? `Mate in ${mateForPlayer}` : `Bot mates in ${Math.abs(mateForPlayer)}`
        } else {
            const pawns = moverEvalPawns(livePosition.score, livePosition.sideToMove, playerColor)
            positionValue = Math.abs(pawns) < 0.15 ? "Equal" : `${pawns > 0 ? "+" : ""}${pawns.toFixed(1)}`
            positionDetail = "From your side · bot target: draw (0.00)"
        }
    }

    const barRight = playerWin >= 0.5
    const barWidth = Math.abs(playerWin - 0.5) * 100

    const moveRows = useMemo(() => {
        const rows: { number: number, white?: DiagnosticMoveEntry, black?: DiagnosticMoveEntry }[] = []
        for (const entry of entries) {
            if (!entry.mover) continue
            if (entry.mover === "w") {
                rows.push({ number: entry.moveNumber, white: entry })
            } else {
                const last = rows[rows.length - 1]
                if (last && !last.black && last.number === entry.moveNumber) last.black = entry
                else rows.push({ number: entry.moveNumber, black: entry })
            }
        }
        return rows
    }, [entries])

    const statusText = phase === "idle"
        ? "Choose a side to start a diagnostic game."
        : phase === "starting"
            ? "Loading the light Stockfish engine…"
            : phase === "player"
                ? "Your move. The bot will answer at your estimated level."
                : phase === "bot"
                    ? "Bot is thinking…"
                    : outcome
                        ? `${outcome.result === "win" ? "You won" : outcome.result === "draw" ? "Draw" : "You lost"}: ${outcome.reason}.`
                        : "Game over."

    return (
        <div className="w-full flex flex-col gap-4">
            <div className="flex flex-row items-center gap-3">
                <Image
                    draggable={false}
                    src={botSpriteSrc("adaptive")}
                    alt=""
                    width={52}
                    height={52}
                    className="w-[52px] h-[52px] shrink-0 rounded-borderRoundness"
                />
                <div className="flex flex-col gap-1 min-w-0">
                    <h2 className="text-xl font-extrabold text-foreground">Adaptive bot</h2>
                    <p className="text-foregroundGrey max-w-[860px]">
                        Play a game against a light Stockfish bot that changes its strength to match your estimated level. It does not play to win: it aims for a draw and gives an advantage back. At the end it maps your scores, strengths, weaknesses and what to work on, and you can export the game to game review.
                    </p>
                </div>
            </div>

            {error ? (
                <div className="bg-lossRed text-white rounded-borderRoundness p-3 font-bold" role="alert">{error}</div>
            ) : null}

            <div className="grid grid-cols-1 vertical:grid-cols-[minmax(0,500px)_minmax(0,1fr)] gap-4 items-start">
                <section className="bg-backgroundBox rounded-borderRoundness p-4 flex flex-col gap-3 min-w-0">
                    <div className="flex flex-row flex-wrap justify-between items-baseline gap-2">
                        <span className="font-extrabold text-foreground">You play {playerColor === "w" ? "White" : "Black"}</span>
                        <span className="text-sm font-bold text-foregroundGrey">Bot strength {botProfile.rating}</span>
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

                        {phase === "player" ? (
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
                                disabled={!entries.some(entry => entry.mover)}
                                className={`h-10 px-4 rounded-borderRoundness text-sm font-extrabold transition-colors disabled:opacity-50 disabled:cursor-not-allowed ${phase === "finished" ? "bg-backgroundBoxBoxHighlighted hover:bg-backgroundBoxBoxHighlightedHover" : "bg-backgroundBoxBox text-foreground hover:bg-backgroundBoxBoxHover hover:text-foregroundHighlighted"}`}
                            >
                                Export to game review
                            </button>
                            <p className="text-[11px] text-foregroundGrey leading-snug text-center">
                                Sends the moves to the analyzer and starts a full game review. It leaves this adaptive bot game.
                            </p>
                        </div>
                    </div>
                </section>

                <aside className="flex flex-col gap-3 min-w-0">
                    <section className="bg-backgroundBox rounded-borderRoundness p-4 flex flex-col gap-3 min-w-0">
                        <div className="flex flex-row flex-wrap justify-between items-baseline gap-1">
                            <h2 className="font-extrabold text-lg text-foreground">Live match</h2>
                            <span className="text-xs text-foregroundGrey">Adapts after every move</span>
                        </div>

                        <div className="grid grid-cols-2 gap-2">
                            <Metric
                                label="Your level"
                                value={phase === "idle" ? "—" : liveStats.playerRating}
                                detail={liveStats.ratedMoves >= MIN_RATED_MOVES ? `From ${liveStats.ratedMoves} rated moves in this game` : "Starts at 1000. Updates after 3 rated moves, slowly at first."}
                            />
                            <Metric
                                label="Bot strength"
                                value={botProfile.rating}
                                detail="Copies your level after each move"
                            />
                            <Metric
                                label="Accuracy so far"
                                value={liveStats.accuracy === null ? "—" : `${liveStats.accuracy.toFixed(1)}%`}
                                detail={accuracyDetail}
                            />
                            <Metric
                                label={phase === "finished" ? "Result" : "Position"}
                                value={positionValue}
                                detail={positionDetail}
                            />
                        </div>

                        <div className="flex flex-col gap-1">
                            <div className="relative h-3 w-full rounded-full bg-backgroundBox overflow-hidden">
                                <span
                                    className={`absolute top-0 h-full ${barRight ? "bg-winGreen" : "bg-lossRed"}`}
                                    style={barRight
                                        ? { left: "50%", width: `${barWidth}%` }
                                        : { left: `${playerWin * 100}%`, width: `${barWidth}%` }}
                                />
                                <span className="absolute left-1/2 top-0 h-full w-[1px] bg-foreground opacity-70" />
                            </div>
                            <div className="flex flex-row justify-between text-[11px] text-foregroundGrey">
                                <span>Bot better</span>
                                <span>Draw target</span>
                                <span>You better</span>
                            </div>
                        </div>

                        <p className="text-[11px] text-foregroundGrey leading-snug">
                            The bot uses light Stockfish with a small search and a draw-first move choice. If it gets an advantage, it tries to give it back; if it is worse, it defends toward a draw. Its strength follows your live estimate, so the game stays close.
                        </p>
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
                                        <span className="w-20 shrink-0">{row.white ? <MoveToken entry={row.white} /> : ""}</span>
                                        <span className="w-20 shrink-0">{row.black ? <MoveToken entry={row.black} /> : ""}</span>
                                    </div>
                                ))}
                            </div>
                        ) : (
                            <p className="text-sm text-foregroundGrey">Moves will appear here.</p>
                        )}
                    </section>
                </aside>
            </div>

            {report ? <DiagnosticReportView report={report} /> : null}
        </div>
    )
}
