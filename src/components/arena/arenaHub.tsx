"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { useRouter } from "next/navigation"
import Image from "next/image"
import { Chess } from "chess.js"
import type { Color, Square } from "chess.js"
import DiagnosticBoard from "@/components/diagnostic/diagnosticBoard"
import Clock from "@/components/game/clock"
import { botSpriteSrc } from "@/components/bots/botSprite"
import { BOTS, findBot } from "@/engine/botPersonas"
import { queueGameReview } from "@/engine/gameReview"
import {
    ARENA_DURATION_MS,
    ARENA_INITIAL_MS,
    ARENA_PERIOD_MS,
    arenaGamePgn,
    arenaSlotStart,
    arenaStandings,
    fetchArenaState,
    fetchArenaTournament,
    formatArenaClock,
} from "@/engine/arenaCore"
import type { ArenaGame, ArenaState, ArenaTournament, ArenaTournamentMeta } from "@/engine/arenaCore"

type ArenaTab = "live" | "archive"

function formatCountdown(ms: number) {
    const totalSeconds = Math.max(0, Math.ceil(ms / 1000))
    const minutes = Math.floor(totalSeconds / 60)
    const seconds = totalSeconds % 60
    return `${minutes}:${String(seconds).padStart(2, "0")}`
}

function formatTournamentTime(startsAt: number) {
    const start = new Date(startsAt)
    const end = new Date(startsAt + ARENA_DURATION_MS)
    return `${start.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}–${end.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`
}

function resultDetail(game: ArenaGame) {
    if (game.result === "1-0") return game.reason === "timeout" ? "White wins on time" : `White wins by ${game.reason}`
    if (game.result === "0-1") return game.reason === "timeout" ? "Black wins on time" : `Black wins by ${game.reason}`
    return game.reason === "tournament ended" ? "Draw · tournament ended" : `Draw by ${game.reason}`
}

function resultShort(game: ArenaGame) {
    return game.result === "1/2-1/2" ? "½–½" : game.result
}

function BotAvatar(props: { id: string, size: number }) {
    return (
        <Image
            draggable={false}
            src={botSpriteSrc(props.id)}
            alt=""
            width={props.size}
            height={props.size}
            className="shrink-0 rounded-borderRoundness"
            style={{ width: props.size, height: props.size }}
        />
    )
}

function PlayerBar(props: { color: Color, botId: string, rating: number, clockMs: number, activeColor: Color | null }) {
    const { color, botId, rating, clockMs, activeColor } = props
    const bot = findBot(botId)
    const idleColor: Color = color === "w" ? "b" : "w"

    return (
        <div className="flex flex-row items-center justify-between gap-3 bg-backgroundBoxBox rounded-borderRoundness p-2.5">
            <div className="flex flex-row items-center gap-2.5 min-w-0">
                <BotAvatar id={botId} size={40} />
                <div className="min-w-0">
                    <div className="flex flex-row items-baseline gap-2 flex-wrap">
                        <span className="font-extrabold text-foreground truncate">{bot.name}</span>
                        <span className="text-xs font-bold text-foregroundGrey whitespace-nowrap">Elo {Math.round(rating)}</span>
                    </div>
                    <span className="text-[11px] text-foregroundGrey">{color === "w" ? "White" : "Black"} · {bot.title}</span>
                </div>
            </div>
            <Clock white={color === "w"} colorMoving={activeColor ?? idleColor}>{formatArenaClock(clockMs)}</Clock>
        </div>
    )
}

function BoardSkeleton() {
    return (
        <div className="flex flex-col gap-3">
            <div className="bg-backgroundBoxBox rounded-borderRoundness p-2.5 h-[68px] animate-pulse" />
            <div className="w-full max-w-[520px] mx-auto aspect-square bg-backgroundBoxBox rounded-borderRoundness animate-pulse" />
            <div className="bg-backgroundBoxBox rounded-borderRoundness p-2.5 h-[68px] animate-pulse" />
        </div>
    )
}

export default function ArenaHub() {
    const router = useRouter()
    const [now, setNow] = useState<number | null>(null)
    const [state, setState] = useState<ArenaState | null>(null)
    const [loaded, setLoaded] = useState(false)
    const [stateError, setStateError] = useState(false)
    const [tab, setTab] = useState<ArenaTab>("live")
    const [tournaments, setTournaments] = useState<Record<string, ArenaTournament>>({})
    const [tournamentErrorId, setTournamentErrorId] = useState<string | null>(null)
    const [selectedGames, setSelectedGames] = useState<Record<string, string>>({})
    const [flipped, setFlipped] = useState(false)

    const stateRequestRef = useRef<AbortController | null>(null)
    const lastSlotRef = useRef<number | null>(null)
    const autoTabRef = useRef(false)

    useEffect(() => {
        setNow(Date.now())
        const timer = setInterval(() => setNow(Date.now()), 250)
        return () => clearInterval(timer)
    }, [])

    const refreshState = useCallback(async () => {
        stateRequestRef.current?.abort()
        const controller = new AbortController()
        stateRequestRef.current = controller

        try {
            const next = await fetchArenaState(controller.signal)
            if (controller.signal.aborted) return
            setState(next)
            setStateError(false)
        } catch (error) {
            if (controller.signal.aborted) return
            if (error instanceof Error && error.name === "AbortError") return
            setStateError(true)
        } finally {
            if (!controller.signal.aborted) setLoaded(true)
        }
    }, [])

    useEffect(() => {
        void refreshState()
        const timer = setInterval(() => { void refreshState() }, 20_000)
        const onVisible = () => {
            if (document.visibilityState === "visible") void refreshState()
        }
        document.addEventListener("visibilitychange", onVisible)

        return () => {
            clearInterval(timer)
            document.removeEventListener("visibilitychange", onVisible)
            stateRequestRef.current?.abort()
        }
    }, [refreshState])

    const currentSlot = now === null ? null : arenaSlotStart(now)

    useEffect(() => {
        if (currentSlot === null) return
        if (lastSlotRef.current === null) {
            lastSlotRef.current = currentSlot
            return
        }
        if (lastSlotRef.current !== currentSlot) {
            lastSlotRef.current = currentSlot
            void refreshState()
        }
    }, [currentSlot, refreshState])

    const metas = state?.tournaments ?? []

    const liveMeta = useMemo<ArenaTournamentMeta | null>(() => {
        if (currentSlot === null) return null
        return metas.find(meta => meta.startsAt === currentSlot) ?? null
    }, [metas, currentSlot])

    const archiveMeta = useMemo<ArenaTournamentMeta | null>(() => {
        if (now === null) return null
        const ended = metas.filter(meta => meta.endsAt <= now).sort((a, b) => b.startsAt - a.startsAt)
        return ended[0] ?? null
    }, [metas, now])

    useEffect(() => {
        if (autoTabRef.current || now === null || !state) return
        if (!liveMeta && archiveMeta) {
            autoTabRef.current = true
            setTab("archive")
        }
    }, [state, now, liveMeta, archiveMeta])

    const activeMeta = tab === "archive" ? archiveMeta : liveMeta

    useEffect(() => {
        if (!activeMeta || !state) return
        if (tournaments[activeMeta.id]) return

        const controller = new AbortController()
        setTournamentErrorId(null)
        fetchArenaTournament(activeMeta.id, state.updatedAt, controller.signal)
            .then(tournament => {
                if (controller.signal.aborted) return
                setTournaments(previous => previous[activeMeta.id] ? previous : { ...previous, [activeMeta.id]: tournament })
            })
            .catch(error => {
                if (controller.signal.aborted) return
                if (error instanceof Error && error.name === "AbortError") return
                setTournamentErrorId(activeMeta.id)
            })

        return () => controller.abort()
    }, [activeMeta, state, tournaments])

    const tournament = activeMeta ? tournaments[activeMeta.id] ?? null : null
    const elapsed = activeMeta && now !== null
        ? Math.min(ARENA_DURATION_MS, Math.max(0, now - activeMeta.startsAt))
        : 0

    const isLiveNow = liveMeta !== null && now !== null && now >= liveMeta.startsAt && now < liveMeta.endsAt
    const nextStart = currentSlot !== null ? currentSlot + ARENA_PERIOD_MS : null
    const untilNext = nextStart !== null && now !== null ? Math.max(0, nextStart - now) : 0

    const sortedGames = useMemo(() => {
        if (!tournament) return []
        const rank = (game: ArenaGame) => elapsed >= game.startMs && elapsed < game.endMs ? 0 : elapsed < game.startMs ? 1 : 2
        return [...tournament.games].sort((a, b) => {
            const rankA = rank(a)
            const rankB = rank(b)
            if (rankA !== rankB) return rankA - rankB
            if (rankA === 2) return b.endMs - a.endMs || a.id.localeCompare(b.id)
            return a.startMs - b.startMs || a.id.localeCompare(b.id)
        })
    }, [tournament, elapsed])

    const standings = useMemo(() => tournament ? arenaStandings(tournament, elapsed) : [], [tournament, elapsed])
    const standingById = useMemo(() => new Map(standings.map(row => [row.botId, row])), [standings])

    const selectedGameId = activeMeta ? selectedGames[activeMeta.id] : undefined
    const selectedGame = useMemo(() => {
        if (!sortedGames.length) return null
        const chosen = selectedGameId ? sortedGames.find(game => game.id === selectedGameId) : null
        if (chosen) return chosen
        const active = sortedGames.find(game => elapsed >= game.startMs && elapsed < game.endMs)
        const scheduled = sortedGames.find(game => elapsed < game.startMs)
        return active ?? scheduled ?? sortedGames[0]
    }, [sortedGames, selectedGameId, elapsed])

    const visibleCount = useMemo(() => {
        if (!selectedGame) return 0
        let count = 0
        for (const move of selectedGame.moves) {
            if (move.t > elapsed) break
            count++
        }
        return count
    }, [selectedGame, elapsed])

    const visibleMoves = useMemo(() => {
        if (!selectedGame) return []
        return selectedGame.moves.slice(0, visibleCount)
    }, [selectedGame, visibleCount])

    const board = useMemo(() => {
        const chess = new Chess()
        let lastMove: { from: Square, to: Square } | null = null
        for (let i = 0; i < visibleCount; i++) {
            try {
                const moved = chess.move(visibleMoves[i].san)
                lastMove = { from: moved.from as Square, to: moved.to as Square }
            } catch {
                break
            }
        }
        return { fen: chess.fen(), lastMove }
    }, [visibleMoves, visibleCount])

    const clocks = useMemo(() => {
        if (!selectedGame) return { whiteMs: 0, blackMs: 0, active: null as Color | null }

        if (elapsed >= selectedGame.endMs) {
            return { whiteMs: selectedGame.finalWhiteMs, blackMs: selectedGame.finalBlackMs, active: null as Color | null }
        }
        if (elapsed < selectedGame.startMs) {
            return { whiteMs: ARENA_INITIAL_MS, blackMs: ARENA_INITIAL_MS, active: null as Color | null }
        }

        const last = visibleCount > 0 ? visibleMoves[visibleCount - 1] : null
        const whiteMs = last ? last.whiteMs : ARENA_INITIAL_MS
        const blackMs = last ? last.blackMs : ARENA_INITIAL_MS
        const active: Color = visibleCount % 2 === 0 ? "w" : "b"
        const since = elapsed - (last ? last.t : selectedGame.startMs)

        if (active === "w") return { whiteMs: Math.max(0, whiteMs - since), blackMs, active }
        return { whiteMs, blackMs: Math.max(0, blackMs - since), active }
    }, [selectedGame, elapsed, visibleCount, visibleMoves])

    const activeCount = sortedGames.filter(game => elapsed >= game.startMs && elapsed < game.endMs).length
    const finishedCount = sortedGames.filter(game => elapsed >= game.endMs).length
    const queuedCount = sortedGames.length - activeCount - finishedCount

    function selectGame(gameId: string) {
        if (!activeMeta) return
        setSelectedGames(previous => ({ ...previous, [activeMeta.id]: gameId }))
    }

    function analyzeSelectedGame() {
        if (!selectedGame || !tournament) return
        const white = findBot(selectedGame.white)
        const black = findBot(selectedGame.black)
        const whiteElo = tournament.ratingsBefore[selectedGame.white]?.rating ?? white.rating
        const blackElo = tournament.ratingsBefore[selectedGame.black]?.rating ?? black.rating
        const pgn = arenaGamePgn(selectedGame, white.name, black.name, whiteElo, blackElo, tournament.startsAt, visibleCount)
        queueGameReview(pgn)
        router.push("/")
    }

    const selectedStarted = selectedGame ? elapsed >= selectedGame.startMs : false
    const selectedFinished = selectedGame ? elapsed >= selectedGame.endMs : false
    const sideToMove = visibleCount % 2 === 0 ? "White" : "Black"
    const moveNumber = Math.floor(visibleCount / 2) + 1

    let viewerStatus = ""
    if (selectedGame) {
        if (!selectedStarted) viewerStatus = `Starts in ${formatCountdown(selectedGame.startMs - elapsed)}.`
        else if (selectedFinished) viewerStatus = `${resultDetail(selectedGame)}.`
        else viewerStatus = `Move ${moveNumber} · ${sideToMove} to move.`
    }

    const topColor: Color = flipped ? "w" : "b"
    const bottomColor: Color = flipped ? "b" : "w"

    function renderPlayer(game: ArenaGame, color: Color) {
        const botId = color === "w" ? game.white : game.black
        const standing = standingById.get(botId)
        const rating = standing?.rating ?? tournament?.ratingsBefore[botId]?.rating ?? findBot(botId).rating
        const clockMs = color === "w" ? clocks.whiteMs : clocks.blackMs
        return (
            <PlayerBar
                color={color}
                botId={botId}
                rating={rating}
                clockMs={clockMs}
                activeColor={selectedStarted && !selectedFinished ? clocks.active : null}
            />
        )
    }

    return (
        <div className="w-full max-w-[1180px] mx-auto flex flex-col gap-4 py-2">
            <div className="flex flex-col gap-1">
                <h1 className="text-3xl font-extrabold text-foreground">Bot arena</h1>
                <p className="text-foregroundGrey max-w-[900px]">
                    All {BOTS.length} bots play a 5 + 1 blitz arena. A tournament starts at the top of every hour and lasts 30 minutes. Every win, draw and loss changes each bot&apos;s classical Elo.
                </p>
            </div>

            <section className="bg-backgroundBox rounded-borderRoundness p-4 flex flex-col gap-3">
                {now === null || (!loaded && !state) ? (
                    <p className="text-sm text-foregroundGrey">Loading the arena…</p>
                ) : (
                    <>
                        <div className="flex flex-row flex-wrap justify-between items-start gap-3">
                            <div className="flex flex-col gap-1.5 min-w-0">
                                <div className="flex flex-row flex-wrap items-center gap-2">
                                    <h2 className="text-xl font-extrabold text-foreground">Live bot arena</h2>
                                    {isLiveNow ? (
                                        <span className="bg-winGreen text-white text-[11px] font-extrabold uppercase tracking-wide px-2 py-0.5 rounded-full">Live</span>
                                    ) : liveMeta && now !== null && now >= liveMeta.endsAt ? (
                                        <span className="bg-backgroundBoxBox text-foregroundGrey text-[11px] font-extrabold uppercase tracking-wide px-2 py-0.5 rounded-full">Finished</span>
                                    ) : (
                                        <span className="bg-backgroundBoxBox text-foregroundGrey text-[11px] font-extrabold uppercase tracking-wide px-2 py-0.5 rounded-full">Between tournaments</span>
                                    )}
                                </div>
                                <p className="text-sm text-foregroundGrey max-w-[700px]">
                                    5 + 1 time control: 5 minutes for each bot, plus 1 second added after every move. Games start in pairs and every bot joins the pairings.
                                </p>
                                {stateError ? (
                                    <p className="text-xs text-lossRed font-bold">Could not refresh the arena. Showing the last saved data.</p>
                                ) : null}
                            </div>
                            <div className="bg-backgroundBoxBox rounded-borderRoundness px-3 py-2 text-right shrink-0">
                                {isLiveNow && liveMeta && now !== null ? (
                                    <>
                                        <div className="text-[11px] uppercase tracking-wide font-bold text-foregroundGrey">Tournament ends in</div>
                                        <div className="text-xl font-extrabold tabular-nums text-foreground">{formatCountdown(liveMeta.endsAt - now)}</div>
                                        <div className="text-[11px] text-foregroundGrey whitespace-nowrap">{formatTournamentTime(liveMeta.startsAt)}</div>
                                    </>
                                ) : nextStart !== null ? (
                                    <>
                                        <div className="text-[11px] uppercase tracking-wide font-bold text-foregroundGrey">Next tournament starts in</div>
                                        <div className="text-xl font-extrabold tabular-nums text-foreground">{formatCountdown(untilNext)}</div>
                                        <div className="text-[11px] text-foregroundGrey whitespace-nowrap">{formatTournamentTime(nextStart)}</div>
                                    </>
                                ) : null}
                            </div>
                        </div>

                        {isLiveNow && liveMeta && now !== null ? (
                            <div className="w-full h-1.5 bg-backgroundBoxBox rounded-full overflow-hidden" aria-hidden="true">
                                <div className="h-full bg-winGreen" style={{ width: `${Math.min(100, Math.max(0, ((now - liveMeta.startsAt) / ARENA_DURATION_MS) * 100))}%` }} />
                            </div>
                        ) : null}

                        <div role="tablist" aria-label="Arena views" className="flex flex-row flex-wrap gap-2">
                            <button
                                type="button"
                                role="tab"
                                aria-selected={tab === "live"}
                                onClick={() => setTab("live")}
                                className={`px-4 py-2 rounded-borderRoundness text-sm transition-colors ${tab === "live" ? "font-extrabold bg-backgroundBoxBoxHighlighted hover:bg-backgroundBoxBoxHighlightedHover" : "font-bold bg-backgroundBoxBox text-foregroundGrey hover:bg-backgroundBoxBoxHover hover:text-foregroundHighlighted"}`}
                            >
                                Live arena
                            </button>
                            <button
                                type="button"
                                role="tab"
                                aria-selected={tab === "archive"}
                                onClick={() => setTab("archive")}
                                className={`px-4 py-2 rounded-borderRoundness text-sm transition-colors ${tab === "archive" ? "font-extrabold bg-backgroundBoxBoxHighlighted hover:bg-backgroundBoxBoxHighlightedHover" : "font-bold bg-backgroundBoxBox text-foregroundGrey hover:bg-backgroundBoxBoxHover hover:text-foregroundHighlighted"}`}
                            >
                                Archive{archiveMeta && now !== null ? ` · ${formatTournamentTime(archiveMeta.startsAt)}` : ""}
                            </button>
                        </div>
                    </>
                )}
            </section>

            {now !== null && !state && loaded ? (
                <section className="bg-backgroundBox rounded-borderRoundness p-4 flex flex-col gap-2">
                    <h2 className="text-lg font-extrabold text-foreground">No arena data yet</h2>
                    <p className="text-sm text-foregroundGrey max-w-[760px]">
                        The arena data is not available right now. The first tournament starts at the top of an hour. Reload the page after the hour starts, or try again in a moment.
                    </p>
                    <div>
                        <button
                            type="button"
                            onClick={() => { setLoaded(false); void refreshState() }}
                            className="px-4 py-2 rounded-borderRoundness text-sm font-extrabold bg-backgroundBoxBoxHighlighted hover:bg-backgroundBoxBoxHighlightedHover transition-colors"
                        >
                            Reload arena
                        </button>
                    </div>
                </section>
            ) : null}

            {state && now !== null && tab === "live" && !liveMeta ? (
                <section className="bg-backgroundBox rounded-borderRoundness p-4 flex flex-col gap-2">
                    <h2 className="text-lg font-extrabold text-foreground">No live tournament right now</h2>
                    <p className="text-sm text-foregroundGrey">
                        The next tournament starts in {formatCountdown(untilNext)} at the top of the hour.
                        {archiveMeta ? " You can watch the last tournament in the Archive tab." : ""}
                    </p>
                    {archiveMeta ? (
                        <div>
                            <button
                                type="button"
                                onClick={() => setTab("archive")}
                                className="px-4 py-2 rounded-borderRoundness text-sm font-extrabold bg-backgroundBoxBoxHighlighted hover:bg-backgroundBoxBoxHighlightedHover transition-colors"
                            >
                                Open the archive
                            </button>
                        </div>
                    ) : null}
                </section>
            ) : null}

            {state && now !== null && tab === "archive" && !archiveMeta ? (
                <section className="bg-backgroundBox rounded-borderRoundness p-4 flex flex-col gap-2">
                    <h2 className="text-lg font-extrabold text-foreground">The archive is empty</h2>
                    <p className="text-sm text-foregroundGrey">The last finished tournament will be saved here. The next one starts in {formatCountdown(untilNext)}.</p>
                </section>
            ) : null}

            {activeMeta && now !== null ? (
                <div className="grid grid-cols-1 vertical:grid-cols-[minmax(0,1fr)_minmax(0,380px)] gap-4 items-start">
                    <section className="bg-backgroundBox rounded-borderRoundness p-4 flex flex-col gap-3 min-w-0">
                        {!tournament && tournamentErrorId !== activeMeta.id ? (
                            <>
                                <div className="flex flex-row justify-between items-center gap-2">
                                    <h2 className="text-lg font-extrabold text-foreground">{tab === "archive" ? "Archive tournament" : "Live tournament"}</h2>
                                    <span className="text-xs text-foregroundGrey">{formatTournamentTime(activeMeta.startsAt)}</span>
                                </div>
                                <p className="text-sm text-foregroundGrey">Loading games…</p>
                                <BoardSkeleton />
                            </>
                        ) : null}

                        {!tournament && tournamentErrorId === activeMeta.id ? (
                            <div className="flex flex-col gap-2">
                                <h2 className="text-lg font-extrabold text-foreground">Could not load this tournament</h2>
                                <p className="text-sm text-foregroundGrey">The tournament file is missing. Reload the arena to try again.</p>
                            </div>
                        ) : null}

                        {tournament && selectedGame ? (
                            <>
                                <div className="flex flex-row flex-wrap justify-between items-start gap-2">
                                    <div className="min-w-0">
                                        <h2 className="text-lg font-extrabold text-foreground">
                                            {findBot(selectedGame.white).name} vs {findBot(selectedGame.black).name}
                                        </h2>
                                        <p className="text-sm text-foregroundGrey" aria-live="polite">{viewerStatus}</p>
                                    </div>
                                    <div className="flex flex-row flex-wrap items-center gap-2">
                                        <span className={`text-[11px] font-extrabold uppercase tracking-wide px-2 py-1 rounded-full ${elapsed >= selectedGame.startMs && elapsed < selectedGame.endMs ? "bg-winGreen text-white" : "bg-backgroundBoxBox text-foregroundGrey"}`}>
                                            {elapsed < selectedGame.startMs ? "Queued" : elapsed < selectedGame.endMs ? "Live" : resultShort(selectedGame)}
                                        </span>
                                        <button
                                            type="button"
                                            onClick={() => setFlipped(previous => !previous)}
                                            className="px-3 py-1.5 rounded-borderRoundness bg-backgroundBoxBox text-xs font-bold text-foregroundGrey hover:bg-backgroundBoxBoxHover hover:text-foregroundHighlighted transition-colors"
                                        >
                                            Flip board
                                        </button>
                                    </div>
                                </div>

                                <div className="w-full max-w-[540px] mx-auto flex flex-col gap-2">
                                    {renderPlayer(selectedGame, topColor)}
                                    <DiagnosticBoard
                                        fen={board.fen}
                                        playerColor={bottomColor}
                                        lastMove={board.lastMove}
                                        interactive={false}
                                        onMove={() => {}}
                                    />
                                    {renderPlayer(selectedGame, bottomColor)}
                                </div>

                                <div className="flex flex-col gap-1.5">
                                    <div className="flex flex-row justify-between items-baseline gap-2">
                                        <h3 className="font-extrabold text-sm text-foreground">Moves</h3>
                                        <span className="text-xs text-foregroundGrey">{visibleCount} of {selectedGame.moves.length}</span>
                                    </div>
                                    <div className="bg-backgroundBoxBox rounded-borderRoundness p-2.5 max-h-[130px] overflow-y-auto flex flex-col gap-1 text-sm">
                                        {visibleCount === 0 ? (
                                            <span className="text-foregroundGrey">Moves will appear here.</span>
                                        ) : (
                                            Array.from({ length: Math.ceil(visibleCount / 2) }).map((_, rowIndex) => {
                                                const whiteMove = visibleMoves[rowIndex * 2]
                                                const blackMove = visibleMoves[rowIndex * 2 + 1]
                                                return (
                                                    <div key={rowIndex} className="flex flex-row items-baseline gap-2">
                                                        <span className="w-9 shrink-0 text-right font-mono text-xs text-foregroundGrey">{rowIndex + 1}.</span>
                                                        <span className="w-24 shrink-0 font-bold text-foreground">{whiteMove?.san}</span>
                                                        <span className="w-24 shrink-0 font-normal text-foregroundGrey">{blackMove?.san ?? ""}</span>
                                                    </div>
                                                )
                                            })
                                        )}
                                    </div>
                                </div>

                                <div className="flex flex-col gap-1">
                                    <button
                                        type="button"
                                        onClick={analyzeSelectedGame}
                                        disabled={visibleCount === 0}
                                        className="h-10 px-4 rounded-borderRoundness text-sm font-extrabold bg-backgroundBoxBoxHighlighted hover:bg-backgroundBoxBoxHighlightedHover transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                                    >
                                        {selectedFinished ? "Analyze game" : "Analyze game so far"}
                                    </button>
                                    <p className="text-[11px] text-foregroundGrey leading-snug text-center">
                                        Sends the moves to the analyzer and opens game review. It leaves the arena.
                                    </p>
                                </div>
                            </>
                        ) : tournament && !selectedGame ? (
                            <p className="text-sm text-foregroundGrey">This tournament has no games yet.</p>
                        ) : null}
                    </section>

                    <aside className="flex flex-col gap-4 min-w-0">
                        <section className="bg-backgroundBox rounded-borderRoundness p-4 flex flex-col gap-2.5 min-w-0">
                            <div className="flex flex-row flex-wrap justify-between items-baseline gap-2">
                                <h2 className="font-extrabold text-lg text-foreground">Games</h2>
                                <span className="text-xs text-foregroundGrey">
                                    {activeCount} live · {finishedCount} finished{queuedCount > 0 ? ` · ${queuedCount} queued` : ""}
                                </span>
                            </div>
                            {!tournament ? (
                                <p className="text-sm text-foregroundGrey">Loading games…</p>
                            ) : sortedGames.length === 0 ? (
                                <p className="text-sm text-foregroundGrey">No games in this tournament.</p>
                            ) : (
                                <div className="flex flex-col gap-1.5 max-h-[320px] overflow-y-auto pr-1">
                                    {sortedGames.map(game => {
                                        const white = findBot(game.white)
                                        const black = findBot(game.black)
                                        const live = elapsed >= game.startMs && elapsed < game.endMs
                                        const finished = elapsed >= game.endMs
                                        const selected = game.id === selectedGame?.id
                                        const movesShown = game.moves.filter(move => move.t <= elapsed).length
                                        const badge = live ? "Live" : finished ? resultShort(game) : `Starts ${formatCountdown(game.startMs - elapsed)}`

                                        return (
                                            <button
                                                key={game.id}
                                                type="button"
                                                onClick={() => selectGame(game.id)}
                                                aria-pressed={selected}
                                                className={`text-left rounded-borderRoundness p-2 flex flex-col gap-1 border transition-colors ${selected ? "bg-backgroundBoxBoxHighlighted text-black border-transparent" : "bg-backgroundBoxBox hover:bg-backgroundBoxBoxHover text-foreground border-backgroundBoxBox"}`}
                                            >
                                                <div className="flex flex-row items-center justify-between gap-2">
                                                    <div className="flex flex-row items-center gap-1.5 min-w-0">
                                                        <BotAvatar id={white.id} size={22} />
                                                        <span className={`text-xs font-extrabold truncate ${selected ? "text-black" : "text-foreground"}`}>{white.name}</span>
                                                    </div>
                                                    <span className={`text-[10px] font-extrabold uppercase tracking-wide whitespace-nowrap ${selected ? "text-black/75" : live ? "text-winGreen" : "text-foregroundGrey"}`}>{badge}</span>
                                                </div>
                                                <div className="flex flex-row items-center justify-between gap-2">
                                                    <div className="flex flex-row items-center gap-1.5 min-w-0">
                                                        <BotAvatar id={black.id} size={22} />
                                                        <span className={`text-xs font-extrabold truncate ${selected ? "text-black" : "text-foreground"}`}>{black.name}</span>
                                                    </div>
                                                    <span className={`text-[10px] font-bold whitespace-nowrap ${selected ? "text-black/70" : "text-foregroundGrey"}`}>
                                                        {finished ? resultDetail(game) : live ? `${movesShown} moves` : `Board ${game.id.toUpperCase()}`}
                                                    </span>
                                                </div>
                                            </button>
                                        )
                                    })}
                                </div>
                            )}
                        </section>

                        <section className="bg-backgroundBox rounded-borderRoundness p-4 flex flex-col gap-2.5 min-w-0">
                            <div className="flex flex-row flex-wrap justify-between items-baseline gap-2">
                                <h2 className="font-extrabold text-lg text-foreground">Standings</h2>
                                <span className="text-xs text-foregroundGrey">{formatTournamentTime(activeMeta.startsAt)}</span>
                            </div>
                            <div className="grid grid-cols-[1.5rem_minmax(0,1fr)_2.5rem_3.25rem_3.25rem] items-center gap-1.5 px-2 text-[10px] uppercase tracking-wide font-bold text-foregroundGrey">
                                <span>#</span>
                                <span>Bot</span>
                                <span className="text-center">Pts</span>
                                <span className="text-right">Elo</span>
                                <span className="text-right">Change</span>
                            </div>
                            {!tournament ? (
                                <p className="text-sm text-foregroundGrey">Loading standings…</p>
                            ) : (
                                <div className="flex flex-col gap-1 max-h-[360px] overflow-y-auto pr-1">
                                    {standings.map((row, index) => {
                                        const bot = findBot(row.botId)
                                        return (
                                            <div
                                                key={row.botId}
                                                className={`grid grid-cols-[1.5rem_minmax(0,1fr)_2.5rem_3.25rem_3.25rem] items-center gap-1.5 rounded-borderRoundness px-2 py-1.5 text-sm ${index < 3 ? "bg-backgroundBoxBox" : ""}`}
                                            >
                                                <span className="text-xs font-bold text-foregroundGrey">{index + 1}</span>
                                                <div className="flex flex-row items-center gap-1.5 min-w-0">
                                                    <BotAvatar id={row.botId} size={24} />
                                                    <span className="text-xs font-bold text-foreground leading-tight" title={bot.name}>{bot.name}</span>
                                                </div>
                                                <span className="text-center font-extrabold tabular-nums text-foreground" title={`${row.wins} wins, ${row.draws} draws, ${row.losses} losses`}>
                                                    {row.score % 1 === 0 ? row.score : row.score.toFixed(1)}
                                                </span>
                                                <span className="text-right font-extrabold tabular-nums text-foreground">{Math.round(row.rating)}</span>
                                                <span className={`text-right text-xs font-extrabold tabular-nums ${row.change > 0 ? "text-winGreen" : row.change < 0 ? "text-lossRed" : "text-foregroundGrey"}`}>
                                                    {row.change > 0 ? `+${row.change}` : row.change < 0 ? String(row.change) : "0"}
                                                </span>
                                            </div>
                                        )
                                    })}
                                </div>
                            )}
                            <p className="text-[11px] text-foregroundGrey leading-snug">
                                Classical Elo starts at each bot&apos;s rating. K = 40 for a bot&apos;s first 30 games, then K = 20, and K = 10 once it reaches 2400 Elo.
                            </p>
                        </section>
                    </aside>
                </div>
            ) : null}
        </div>
    )
}
