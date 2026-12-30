"use client"

import { FormEvent, useEffect, useRef, useState } from "react"
import {
    createReportEngine,
    fetchRecentReportGames,
    fetchReportOpenings,
    ReportError,
} from "@/engine/playerReport"
import type { ReportGamePreview } from "@/engine/playerReport"
import { BRILLIANT_FINDER_DEPTH, getCachedBrilliantScan, runBrilliantScan, saveCachedBrilliantScan } from "@/engine/brilliantFinder"
import type { BrilliantEvent } from "@/engine/brilliantFinder"
import { prepareStockfish } from "@/engine/stockfish"
import { getRatingLabel } from "@/engine/ratings"
import { getAproxMemory } from "@/engine/wasmChecks"
import RatingSVG from "@/components/svg/rating"
import { capitalize, formatReportDate } from "@/components/report/format"

const RECENT_GAME_LIMIT = 12
const ENGINE_TIMEOUT = 30000

type ScanStatus = "idle" | "scanning" | "done" | "cancelled"

function withTimeout<T>(promise: Promise<T>, milliseconds: number) {
    return new Promise<T>((resolve, reject) => {
        const timer = setTimeout(() => reject(new ReportError("The analysis engine took too long to start. Reload the page and try again.")), milliseconds)

        promise.then(value => {
            clearTimeout(timer)
            resolve(value)
        }, error => {
            clearTimeout(timer)
            reject(error)
        })
    })
}

function formatPawns(value: number) {
    return `${value >= 0 ? "+" : ""}${value.toFixed(1)}`
}

function isMissed(event: BrilliantEvent) {
    return event.kind === "missedGreat" || event.kind === "missedBrilliant"
}

function eventTextClass(event: BrilliantEvent) {
    if (event.kind === "great" || event.kind === "missedGreat") return "text-highlightGreat"
    return "text-highlightGenius"
}

function EventCard(props: { event: BrilliantEvent }) {
    const { event } = props

    return (
        <div className={`rounded-borderRoundness p-3 flex flex-row gap-3 ${isMissed(event) ? "bg-backgroundBoxBox" : "bg-backgroundBox"}`}>
            <div className="pt-0.5">
                <RatingSVG rating={event.rating} size={30} />
            </div>
            <div className="min-w-0 flex flex-col gap-1">
                <div className="flex flex-row flex-wrap items-baseline gap-x-2 gap-y-0.5">
                    <span className="font-extrabold text-foreground">
                        {event.moveNumber}{event.color === "w" ? "." : "..."} {event.san}
                    </span>
                    <span className={`text-[11px] uppercase tracking-wide font-extrabold ${eventTextClass(event)}`}>{event.label}</span>
                    <span className="text-xs text-foregroundGrey">{event.color === "w" ? "White" : "Black"}</span>
                    {event.evalPawns !== null ? <span className="text-xs font-bold text-foregroundGrey" title="Evaluation from the mover's point of view">{formatPawns(event.evalPawns)}</span> : ""}
                </div>
                {isMissed(event) && event.bestSan ? (
                    <p className="text-xs font-bold text-foreground">
                        Missed move: {event.bestSan}
                        <span className="font-normal text-foregroundGrey"> · your move {event.san} was {event.playedRating ? getRatingLabel(event.playedRating) : "average"}</span>
                    </p>
                ) : ""}
                <p className="text-xs text-foregroundGrey leading-snug">{event.comment}</p>
            </div>
        </div>
    )
}

function Counter(props: { label: string, value: number | string, className: string }) {
    return (
        <div className="bg-backgroundBoxBox rounded-borderRoundness px-3 py-2 flex flex-col gap-0.5 min-w-0">
            <span className="text-[11px] uppercase tracking-wide font-bold text-foregroundGrey truncate">{props.label}</span>
            <span className={`text-2xl font-extrabold leading-none ${props.className}`}>{props.value}</span>
        </div>
    )
}

export default function BrilliantFinder() {
    const [username, setUsername] = useState("")
    const [games, setGames] = useState<ReportGamePreview[]>([])
    const [gamesLoading, setGamesLoading] = useState(false)
    const [gamesError, setGamesError] = useState<string | null>(null)
    const [selected, setSelected] = useState<ReportGamePreview | null>(null)
    const [status, setStatus] = useState<ScanStatus>("idle")
    const [events, setEvents] = useState<BrilliantEvent[]>([])
    const [progress, setProgress] = useState(0)
    const [scannedPlies, setScannedPlies] = useState(0)
    const [totalPlies, setTotalPlies] = useState(0)
    const [elapsed, setElapsed] = useState(0)
    const [fromCache, setFromCache] = useState(false)
    const [scanError, setScanError] = useState<string | null>(null)

    const gamesAbortRef = useRef<AbortController | null>(null)
    const scanAbortRef = useRef<AbortController | null>(null)
    const workerRef = useRef<Worker | null>(null)
    const startedAtRef = useRef(0)

    const scanning = status === "scanning"

    useEffect(() => {
        const savedUsername = localStorage.getItem("reportUsername")
        if (savedUsername) setUsername(savedUsername)
    }, [])

    useEffect(() => {
        return () => {
            gamesAbortRef.current?.abort()
            scanAbortRef.current?.abort()
            workerRef.current?.terminate()
        }
    }, [])

    useEffect(() => {
        if (!scanning) return

        const timer = setInterval(() => setElapsed(Date.now() - startedAtRef.current), 200)
        return () => clearInterval(timer)
    }, [scanning])

    async function loadGames(e: FormEvent<HTMLFormElement>) {
        e.preventDefault()

        const player = username.trim()
        if (!player) {
            setGamesError("Enter a Chess.com username.")
            return
        }

        gamesAbortRef.current?.abort()
        const controller = new AbortController()
        gamesAbortRef.current = controller

        setGamesLoading(true)
        setGamesError(null)
        setGames([])

        try {
            const recent = await fetchRecentReportGames(player, RECENT_GAME_LIMIT, controller.signal)
            if (controller.signal.aborted) return

            localStorage.setItem("reportUsername", player)
            setGames(recent)
            if (!recent.length) setGamesError("No standard games found in this player's newest archives.")
        } catch (error) {
            if (controller.signal.aborted) return
            setGamesError(error instanceof ReportError ? error.message : "Could not load recent games. Try again in a moment.")
        } finally {
            if (!controller.signal.aborted) setGamesLoading(false)
        }
    }

    async function scan(game: ReportGamePreview) {
        if (scanning) return

        scanAbortRef.current?.abort()
        const controller = new AbortController()
        scanAbortRef.current = controller

        setSelected(game)
        setEvents([])
        setProgress(0)
        setScannedPlies(0)
        setTotalPlies(0)
        setElapsed(0)
        setFromCache(false)
        setScanError(null)
        setStatus("scanning")

        startedAtRef.current = Date.now()
        let worker: Worker | null = null

        try {
            const cached = await getCachedBrilliantScan(game.url, BRILLIANT_FINDER_DEPTH)
            if (controller.signal.aborted) return

            if (cached) {
                setEvents(cached.events)
                setProgress(100)
                setScannedPlies(cached.totalMoves)
                setTotalPlies(cached.totalMoves)
                setElapsed(cached.elapsedMs)
                setFromCache(true)
                setStatus("done")
                return
            }

            worker = createReportEngine()
            workerRef.current = worker

            const isMobile = /android|iphone|ipad|ipod/i.test(navigator.userAgent)
            const hash = Math.min(isMobile ? 32 : 64, Math.max(16, Math.floor(getAproxMemory() / 16)))
            await withTimeout(prepareStockfish(worker, 1, hash), ENGINE_TIMEOUT)

            if (controller.signal.aborted) throw new ReportError("Scan cancelled.")

            const openings = await fetchReportOpenings(controller.signal)
            const result = await runBrilliantScan({
                worker,
                pgn: game.pgn,
                openings,
                signal: controller.signal,
                onEvent: event => setEvents(previous => [event, ...previous]),
                onProgress: update => {
                    setProgress(update.percent)
                    setScannedPlies(update.ply)
                    setTotalPlies(update.total)
                },
            })

            if (controller.signal.aborted) throw new ReportError("Scan cancelled.")

            void saveCachedBrilliantScan(game.url, BRILLIANT_FINDER_DEPTH, result)

            setProgress(100)
            setScannedPlies(result.totalMoves)
            setTotalPlies(result.totalMoves)
            setElapsed(result.elapsedMs)
            setStatus("done")
        } catch (error) {
            if (controller.signal.aborted) {
                setStatus("cancelled")
                return
            }

            setScanError(error instanceof ReportError ? error.message : "The scan could not be finished. Try again in a moment.")
            setStatus("idle")
        } finally {
            scanAbortRef.current = null
            workerRef.current = null

            if (worker) {
                try {
                    worker.postMessage("quit")
                } catch { }

                worker.terminate()
            }
        }
    }

    function cancelScan() {
        scanAbortRef.current?.abort()

        const worker = workerRef.current
        if (!worker) return

        try {
            worker.postMessage("stop")
        } catch { }
    }

    const found = events.filter(event => !isMissed(event))
    const missed = events.filter(isMissed)
    const greats = events.filter(event => event.kind === "great").length
    const brilliants = events.filter(event => event.kind === "brilliant").length
    const foundPer100 = totalPlies > 0 ? (found.length / totalPlies) * 100 : null
    const missedPer100 = totalPlies > 0 ? (missed.length / totalPlies) * 100 : null

    return (
        <div className="w-full max-w-[1050px] mx-auto flex flex-col gap-4 py-2">
            <div className="flex flex-col gap-1">
                <h1 className="text-3xl font-extrabold text-foreground">Brilliant finder</h1>
                <p className="text-foregroundGrey">
                    Scan a single Chess.com game at low depth and watch every great move and brilliant appear live, together with the sacrifices and unpunished mistakes that were missed.
                </p>
            </div>

            <form onSubmit={loadGames} className="bg-backgroundBox rounded-borderRoundness p-4 flex flex-col gap-3">
                <div className="flex flex-col navTop:flex-row gap-2">
                    <div className="flex-1 min-w-0">
                        <label htmlFor="finder-username" className="sr-only">Chess.com username</label>
                        <input
                            id="finder-username"
                            type="text"
                            value={username}
                            onChange={e => setUsername(e.currentTarget.value)}
                            disabled={gamesLoading || scanning}
                            spellCheck={false}
                            autoCapitalize="none"
                            autoComplete="off"
                            placeholder="Chess.com username"
                            className="w-full h-14 px-4 flex items-center transition-colors text-lg font-bold rounded-borderRoundness border-border hover:border-borderHighlighted focus:border-borderHighlighted border-solid border-[1px] bg-backgroundBoxBox outline-none placeholder:text-placeholder placeholder:font-normal disabled:opacity-60"
                        />
                    </div>
                    <button
                        type="submit"
                        disabled={gamesLoading || scanning}
                        className="h-14 px-6 rounded-borderRoundness text-lg font-extrabold bg-backgroundBoxBoxHighlighted hover:bg-backgroundBoxBoxHighlightedHover transition-colors disabled:opacity-60 disabled:cursor-not-allowed whitespace-nowrap"
                    >
                        {gamesLoading ? "Loading…" : "Find recent games"}
                    </button>
                </div>

                <p className="text-xs text-foregroundGrey">
                    Loads the newest standard games from the player&apos;s latest Chess.com archive. The scan runs at depth {BRILLIANT_FINDER_DEPTH}: fast enough to follow a whole game live, but a quick look rather than a full review.
                </p>
            </form>

            {gamesError ? (
                <div className="bg-lossRed text-white rounded-borderRoundness p-3 font-bold" role="alert">{gamesError}</div>
            ) : ""}

            {scanError ? (
                <div className="bg-lossRed text-white rounded-borderRoundness p-3 font-bold" role="alert">{scanError}</div>
            ) : ""}

            {gamesLoading ? (
                <div className="bg-backgroundBox rounded-borderRoundness p-4 flex flex-col gap-2">
                    <span className="font-extrabold text-lg">Finding games</span>
                    <div className="h-2 w-full rounded-full bg-backgroundBoxBox overflow-hidden">
                        <div className="h-full w-[12%] bg-backgroundBoxBoxHighlighted animate-pulse" />
                    </div>
                </div>
            ) : ""}

            {games.length ? (
                <div className="bg-backgroundBox rounded-borderRoundness p-4 flex flex-col gap-2">
                    <div className="flex flex-row flex-wrap justify-between items-baseline gap-1">
                        <h2 className="font-extrabold text-lg text-foreground">Pick a game</h2>
                        <span className="text-xs text-foregroundGrey">Newest first · {games.length} games</span>
                    </div>
                    <div className="max-h-[360px] overflow-auto flex flex-col gap-1 pr-1">
                        {games.map(game => {
                            const isSelected = selected?.url === game.url && (scanning || status === "done" || status === "cancelled")

                            return (
                                <button
                                    key={game.url}
                                    type="button"
                                    disabled={scanning}
                                    onClick={() => void scan(game)}
                                    aria-pressed={isSelected}
                                    className={`w-full text-left rounded-borderRoundness px-3 py-2 flex flex-row flex-wrap items-center gap-x-3 gap-y-1 transition-colors disabled:cursor-not-allowed ${isSelected ? "bg-backgroundBoxBoxHover ring-1 ring-backgroundBoxBoxHighlighted" : "bg-backgroundBoxBox hover:bg-backgroundBoxBoxHover"} ${scanning && !isSelected ? "opacity-60" : ""}`}
                                >
                                    <span className="text-xs font-bold text-foregroundGrey w-[92px] shrink-0">{formatReportDate(game.endTime)}</span>
                                    <span className="font-bold text-foreground min-w-0 flex-1 truncate">
                                        {game.white.name} <span className="text-foregroundGrey font-normal">({game.white.rating})</span>
                                        <span className="text-foregroundGrey font-normal"> vs </span>
                                        {game.black.name} <span className="text-foregroundGrey font-normal">({game.black.rating})</span>
                                    </span>
                                    <span className="text-xs text-foregroundGrey">{capitalize(game.timeClass)}</span>
                                    <span className="text-xs font-extrabold text-backgroundBoxBoxHighlightedHover whitespace-nowrap">
                                        {isSelected && scanning ? "Scanning…" : "Find brilliants →"}
                                    </span>
                                </button>
                            )
                        })}
                    </div>
                </div>
            ) : ""}

            {selected && status !== "idle" ? (
                <div className="flex flex-col gap-3">
                    <div className="bg-backgroundBox rounded-borderRoundness p-4 flex flex-col gap-3">
                        <div className="flex flex-row flex-wrap justify-between items-start gap-2">
                            <div className="min-w-0">
                                <h2 className="font-extrabold text-xl text-foreground break-words">
                                    {selected.white.name} vs {selected.black.name}
                                </h2>
                                <p className="text-sm text-foregroundGrey">
                                    {formatReportDate(selected.endTime)} · {capitalize(selected.timeClass)} · {selected.rated ? "Rated" : "Unrated"}
                                </p>
                            </div>
                            <div className="flex flex-row items-center gap-2">
                                {scanning ? (
                                    <>
                                        <span className="h-2.5 w-2.5 rounded-full bg-backgroundBoxBoxHighlighted animate-pulse" />
                                        <span className="text-sm font-extrabold text-foreground">Live scan</span>
                                    </>
                                ) : (
                                    <span className="text-sm font-extrabold text-foreground">{status === "cancelled" ? "Scan cancelled" : fromCache ? "Saved scan" : "Scan complete"}</span>
                                )}
                            </div>
                        </div>

                        <div className="h-2 w-full rounded-full bg-backgroundBoxBox overflow-hidden">
                            <div
                                className="h-full bg-backgroundBoxBoxHighlighted transition-[width] duration-150"
                                style={{ width: `${Math.max(1, progress)}%` }}
                            />
                        </div>

                        <div className="flex flex-row flex-wrap justify-between gap-2 text-xs text-foregroundGrey">
                            <span>
                                {scanning
                                    ? totalPlies ? `Move ${Math.min(scannedPlies, totalPlies)} of ${totalPlies}` : "Reading the game…"
                                    : status === "cancelled"
                                        ? `${Math.min(scannedPlies, totalPlies)} of ${totalPlies || "?"} moves scanned before cancelling`
                                        : fromCache
                                            ? `${totalPlies} moves · saved scan at depth ${BRILLIANT_FINDER_DEPTH}`
                                            : `${totalPlies} moves scanned in ${(elapsed / 1000).toFixed(1)}s at depth ${BRILLIANT_FINDER_DEPTH}`}
                            </span>
                            <span>{Math.floor(progress)}%</span>
                        </div>

                        <div className="grid grid-cols-2 navTop:grid-cols-4 gap-2">
                            <Counter label="Great" value={greats} className="text-highlightGreat" />
                            <Counter label="Brilliant" value={brilliants} className="text-highlightGenius" />
                            <Counter label="Missed" value={missed.length} className="text-foreground" />
                            <Counter label="Moves seen" value={totalPlies ? Math.min(scannedPlies, totalPlies) : "—"} className="text-foreground" />
                        </div>
                        <div className="flex flex-row flex-wrap gap-x-4 gap-y-1 text-xs text-foregroundGrey">
                            <span>Found per 100 moves: <span className="font-bold text-foreground">{foundPer100 === null ? "—" : foundPer100.toFixed(1)}</span></span>
                            <span>Missed per 100 moves: <span className="font-bold text-foreground">{missedPer100 === null ? "—" : missedPer100.toFixed(1)}</span></span>
                            <span>This game: {capitalize(selected.timeClass)} · {selected.rated ? "Rated" : "Unrated"}</span>
                        </div>

                        {scanning ? (
                            <div className="flex flex-row justify-end">
                                <button type="button" onClick={cancelScan} className="px-3 py-1.5 rounded-borderRoundness bg-backgroundBoxBox text-sm font-bold text-foregroundGrey hover:bg-backgroundBoxBoxHover hover:text-foregroundHighlighted transition-colors">
                                    Cancel scan
                                </button>
                            </div>
                        ) : ""}
                    </div>

                    <div className="grid grid-cols-1 vertical:grid-cols-2 gap-3">
                        <section className="bg-backgroundBox rounded-borderRoundness p-4 flex flex-col gap-2" aria-live="polite">
                            <div className="flex flex-row flex-wrap justify-between items-baseline gap-1">
                                <h2 className="font-extrabold text-lg text-foreground">Great & brilliant</h2>
                                <span className="text-xs text-foregroundGrey">{found.length} found</span>
                            </div>
                            {found.length ? (
                                <div className="flex flex-col gap-2 max-h-[520px] overflow-auto pr-1">
                                    {found.map(event => <EventCard key={event.id} event={event} />)}
                                </div>
                            ) : (
                                <div className="h-[130px] rounded-borderRoundness bg-backgroundBoxBox flex items-center justify-center text-sm text-foregroundGrey text-center px-4">
                                    {scanning ? "Watching every move for a great or brilliant…" : "No great or brilliant moves in this game."}
                                </div>
                            )}
                        </section>

                        <section className="bg-backgroundBox rounded-borderRoundness p-4 flex flex-col gap-2" aria-live="polite">
                            <div className="flex flex-row flex-wrap justify-between items-baseline gap-1">
                                <h2 className="font-extrabold text-lg text-foreground">Missed chances</h2>
                                <span className="text-xs text-foregroundGrey">{missed.length} missed</span>
                            </div>
                            {missed.length ? (
                                <div className="flex flex-col gap-2 max-h-[520px] overflow-auto pr-1">
                                    {missed.map(event => <EventCard key={event.id} event={event} />)}
                                </div>
                            ) : (
                                <div className="h-[130px] rounded-borderRoundness bg-backgroundBoxBox flex items-center justify-center text-sm text-foregroundGrey text-center px-4">
                                    {scanning ? "Watching for sacrifices and unpunished mistakes…" : "Nothing missed here."}
                                </div>
                            )}
                        </section>
                    </div>
                </div>
            ) : ""}

            <div className="bg-backgroundBox rounded-borderRoundness p-4 flex flex-col gap-1">
                <h2 className="font-extrabold text-foreground">How to read this</h2>
                <p className="text-xs text-foregroundGrey leading-relaxed">
                    A &ldquo;great&rdquo; move punishes an opponent error, while a brilliant is a sound sacrifice or a forced-mate finish. A missed chance appears only when the move actually played was rated Inaccuracy or worse and the engine&apos;s top move was a sound sacrifice (missed brilliant) or punished an error (missed great). If a move was rated Best, Excellent or Good, it is never called missed. Low depth keeps the scan fast, so treat the list as a highlight reel, not a full review.
                </p>
            </div>
        </div>
    )
}
