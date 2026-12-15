"use client"

import { FormEvent, useEffect, useMemo, useRef, useState } from "react"
import { fetchRecentReportGames, fetchReportOpenings, ReportError } from "@/engine/playerReport"
import { analyzeOpenings, MIN_CONFIDENT_GAMES, OPENING_SAMPLE_SIZES } from "@/engine/openings"
import type { OpeningColor, OpeningExplorerResult, OpeningRecord, OpeningRecommendation, OpeningStat } from "@/engine/openings"
import { formatReportDay } from "@/components/report/format"

type ExploreStatus = "idle" | "fetching" | "reading" | "done" | "empty"

const KIND_META: Record<OpeningRecommendation["kind"], { label: string, className: string }> = {
    keep: { label: "Keep playing", className: "text-winGreen" },
    new: { label: "New idea", className: "text-backgroundBoxBoxHighlightedHover" },
    retry: { label: "Play again", className: "text-highlightGreat" },
    review: { label: "Needs work", className: "text-lossRed" },
}

const DEFAULT_SAMPLE_SIZE = 100

function percent(score: number) {
    return `${Math.round(score * 100)}%`
}

function colorLabel(color: OpeningColor) {
    return color === "w" ? "White" : "Black"
}

function Counter(props: { label: string, value: string | number, detail: string }) {
    return (
        <div className="bg-backgroundBox rounded-borderRoundness p-4 flex flex-col gap-1 min-w-0">
            <span className="text-xs uppercase tracking-wide font-bold text-foregroundGrey">{props.label}</span>
            <span className="text-3xl font-extrabold leading-none text-foreground">{props.value}</span>
            <span className="text-xs text-foregroundGrey leading-snug">{props.detail}</span>
        </div>
    )
}

function ScoreBar(props: { wins: number, draws: number, losses: number, games: number }) {
    const width = (count: number) => `${props.games ? (count / props.games) * 100 : 0}%`

    return (
        <div
            className="flex h-1.5 w-full overflow-hidden rounded-full bg-backgroundBoxDarker"
            title={`${props.wins} wins · ${props.draws} draws · ${props.losses} losses`}
        >
            <span className="bg-winGreen" style={{ width: width(props.wins) }} />
            <span className="bg-foregroundGrey" style={{ width: width(props.draws) }} />
            <span className="bg-lossRed" style={{ width: width(props.losses) }} />
        </div>
    )
}

function OpeningRow(props: { entry: OpeningStat }) {
    const { entry } = props

    return (
        <div className="bg-backgroundBoxBox rounded-borderRoundness p-3 flex flex-col gap-2 min-w-0">
            <div className="flex flex-row flex-wrap justify-between items-baseline gap-2">
                <span className="font-bold text-foreground break-words min-w-0">{entry.name}</span>
                <span className="font-extrabold text-foreground whitespace-nowrap">{percent(entry.score)}</span>
            </div>

            <ScoreBar wins={entry.wins} draws={entry.draws} losses={entry.losses} games={entry.games} />

            <div className="flex flex-row flex-wrap gap-x-2 gap-y-0.5 text-[11px] text-foregroundGrey">
                <span>{entry.games} {entry.games === 1 ? "game" : "games"}</span>
                <span>{entry.wins}W · {entry.draws}D · {entry.losses}L</span>
                {entry.opponentRating !== null ? <span>avg opponent {entry.opponentRating}</span> : ""}
                <span>last {formatReportDay(entry.lastPlayed)}</span>
                <a
                    className="font-bold text-backgroundBoxBoxHighlightedHover hover:underline"
                    href={entry.lastGameUrl}
                    target="_blank"
                    rel="noreferrer"
                >
                    last game ↗
                </a>
                {entry.games < MIN_CONFIDENT_GAMES ? <span className="font-bold text-warning">small sample</span> : ""}
            </div>
        </div>
    )
}

function ColorPanel(props: { color: OpeningColor, stats: OpeningStat[] }) {
    const entries = props.stats.filter(entry => entry.color === props.color)
    const best = entries.find(entry => entry.games >= MIN_CONFIDENT_GAMES) ?? entries[0] ?? null

    return (
        <div className="bg-backgroundBox rounded-borderRoundness p-4 flex flex-col gap-3 min-w-0">
            <div className="flex flex-row flex-wrap justify-between items-baseline gap-1">
                <h2 className="font-extrabold text-lg text-foreground">As {colorLabel(props.color)}</h2>
                <span className="text-xs text-foregroundGrey">
                    {entries.length} {entries.length === 1 ? "line" : "lines"}
                </span>
            </div>

            {best ? (
                <p className="text-xs text-foregroundGrey">
                    {best.games >= MIN_CONFIDENT_GAMES ? "Best score" : "Best score, small sample"}:{" "}
                    <span className="font-bold text-foreground">{best.name}</span>
                    {` · ${percent(best.score)} in ${best.games} ${best.games === 1 ? "game" : "games"}`}
                </p>
            ) : (
                <p className="text-sm text-foregroundGrey">No book opening found in the games as {colorLabel(props.color)}.</p>
            )}

            {entries.length ? (
                <div className="flex flex-col gap-2 max-h-[520px] overflow-y-auto pr-1">
                    {entries.map(entry => <OpeningRow key={`${entry.color}:${entry.name}`} entry={entry} />)}
                </div>
            ) : ""}
        </div>
    )
}

function RecommendationCard(props: { entry: OpeningRecommendation }) {
    const { entry } = props
    const meta = KIND_META[entry.kind]

    return (
        <div className="bg-backgroundBoxBox rounded-borderRoundness p-3 flex flex-col gap-1 min-w-0">
            <div className="flex flex-row flex-wrap items-center gap-x-2 gap-y-0.5">
                <span className={`text-[10px] uppercase tracking-wide font-extrabold ${meta.className}`}>{meta.label}</span>
                <span className="text-[11px] font-bold text-foregroundGrey">{colorLabel(entry.color)}</span>
                {entry.games > 0 ? (
                    <span className="text-[11px] text-foregroundGrey">{percent(entry.score)} in {entry.games} {entry.games === 1 ? "game" : "games"}</span>
                ) : ""}
            </div>
            <span className="font-extrabold text-foreground break-words">{entry.name}</span>
            <p className="text-xs text-foregroundGrey leading-snug">{entry.reason}</p>
        </div>
    )
}

function recordValue(record: OpeningRecord) {
    return record.score === null ? "—" : percent(record.score)
}

function recordDetail(record: OpeningRecord) {
    if (!record.games) return "No games in this sample"
    return `${record.games} ${record.games === 1 ? "game" : "games"} · ${record.wins}W ${record.draws}D ${record.losses}L`
}

export default function OpeningExplorer() {
    const [username, setUsername] = useState("")
    const [sampleSize, setSampleSize] = useState(DEFAULT_SAMPLE_SIZE)
    const [resultUsername, setResultUsername] = useState("")
    const [resultSampleSize, setResultSampleSize] = useState(DEFAULT_SAMPLE_SIZE)
    const [status, setStatus] = useState<ExploreStatus>("idle")
    const [message, setMessage] = useState("")
    const [emptyMessage, setEmptyMessage] = useState("")
    const [error, setError] = useState<string | null>(null)
    const [result, setResult] = useState<OpeningExplorerResult | null>(null)

    const abortRef = useRef<AbortController | null>(null)

    const running = status === "fetching" || status === "reading"
    const uniqueOpenings = useMemo(() => result ? new Set(result.stats.map(entry => entry.name)).size : 0, [result])

    useEffect(() => {
        const savedUsername = localStorage.getItem("reportUsername")
        if (savedUsername) setUsername(savedUsername)

        const savedSample = Number(localStorage.getItem("openingSampleSize"))
        if (OPENING_SAMPLE_SIZES.includes(savedSample)) setSampleSize(savedSample)
    }, [])

    useEffect(() => {
        return () => abortRef.current?.abort()
    }, [])

    function changeSampleSize(size: number) {
        setSampleSize(size)
        localStorage.setItem("openingSampleSize", String(size))
    }

    function cancelExplore() {
        abortRef.current?.abort()
    }

    async function explore(e: FormEvent<HTMLFormElement>) {
        e.preventDefault()

        const player = username.trim()
        if (!player) {
            setError("Enter a Chess.com username.")
            return
        }

        abortRef.current?.abort()
        const controller = new AbortController()
        abortRef.current = controller

        setError(null)
        setEmptyMessage("")
        setResult(null)
        setStatus("fetching")
        setMessage(`Finding the newest ${sampleSize} standard games…`)

        try {
            const previews = await fetchRecentReportGames(player, sampleSize, controller.signal)

            if (controller.signal.aborted) return

            if (!previews.length) {
                setStatus("empty")
                setEmptyMessage("No standard games were found in this player's newest archives. Try another player.")
                return
            }

            localStorage.setItem("reportUsername", player)

            setStatus("reading")
            setMessage(`Reading ${previews.length} games for opening names…`)

            const book = await fetchReportOpenings(controller.signal)

            if (controller.signal.aborted) return

            if (!Object.keys(book).length) {
                throw new ReportError("The opening book could not be loaded. Check your connection and try again.")
            }

            // Let the loading state paint before the local scan starts.
            await new Promise(resolve => setTimeout(resolve, 0))

            const analyzed = analyzeOpenings(previews, book, player)

            if (!analyzed.recognized) {
                setResult(analyzed)
                setStatus("empty")
                setEmptyMessage("These games did not match any line in the opening book. Try a bigger sample or another player.")
                return
            }

            setResult(analyzed)
            setResultUsername(player)
            setResultSampleSize(sampleSize)
            setStatus("done")
        } catch (exploreError) {
            if (controller.signal.aborted) {
                setStatus("idle")
                setMessage("")
                return
            }

            setError(exploreError instanceof ReportError ? exploreError.message : "The openings could not be read. Try again in a moment.")
            setStatus("idle")
        } finally {
            if (abortRef.current === controller) abortRef.current = null
        }
    }

    return (
        <div className="w-full max-w-[1050px] mx-auto flex flex-col gap-4 py-2">
            <div className="flex flex-col gap-1">
                <h1 className="text-3xl font-extrabold text-foreground">Opening explorer</h1>
                <p className="text-foregroundGrey">
                    Sample your Chess.com games and see how each opening scores. Get ideas for what to play next.
                </p>
            </div>

            <form onSubmit={explore} className="bg-backgroundBox rounded-borderRoundness p-4 flex flex-col gap-3">
                <div className="flex flex-col navTop:flex-row gap-2">
                    <div className="flex-1 min-w-0">
                        <label htmlFor="opening-username" className="sr-only">Chess.com username</label>
                        <input
                            id="opening-username"
                            type="text"
                            value={username}
                            onChange={e => setUsername(e.currentTarget.value)}
                            disabled={running}
                            spellCheck={false}
                            autoCapitalize="none"
                            autoComplete="off"
                            placeholder="Chess.com username"
                            className="w-full h-14 px-4 flex items-center transition-colors text-lg font-bold rounded-borderRoundness border-border hover:border-borderHighlighted focus:border-borderHighlighted border-solid border-[1px] bg-backgroundBoxBox outline-none placeholder:text-placeholder placeholder:font-normal disabled:opacity-60"
                        />
                    </div>

                    <select
                        aria-label="Sample size"
                        value={sampleSize}
                        onChange={e => changeSampleSize(Number(e.currentTarget.value))}
                        disabled={running}
                        className="h-14 px-3 rounded-borderRoundness text-sm font-bold bg-backgroundBoxBox border-border hover:border-borderHighlighted focus:border-borderHighlighted border-solid border-[1px] outline-none disabled:opacity-60 disabled:cursor-not-allowed"
                    >
                        {OPENING_SAMPLE_SIZES.map(size => (
                            <option key={size} value={size}>Newest {size} games</option>
                        ))}
                    </select>

                    <button
                        type="submit"
                        disabled={running}
                        className="h-14 px-6 rounded-borderRoundness text-lg font-extrabold bg-backgroundBoxBoxHighlighted hover:bg-backgroundBoxBoxHighlightedHover transition-colors disabled:opacity-60 disabled:cursor-not-allowed whitespace-nowrap"
                    >
                        {running ? "Exploring…" : "Explore openings"}
                    </button>
                </div>

                <p className="text-xs text-foregroundGrey">
                    Uses the opening book that ships with the app, so no engine depth is needed and a sample reads in seconds.
                    Only standard Chess.com games are used. A new idea is another line from an opening you score well with; it is
                    not checked by the engine.
                </p>
            </form>

            {error ? (
                <div className="bg-lossRed text-white rounded-borderRoundness p-3 font-bold" role="alert">{error}</div>
            ) : ""}

            {running ? (
                <div className="bg-backgroundBox rounded-borderRoundness p-4 flex flex-col gap-3">
                    <div className="flex flex-row justify-between items-baseline gap-2">
                        <span className="font-extrabold text-lg">
                            {status === "fetching" ? "Finding games" : "Reading openings"}
                        </span>
                        <button
                            type="button"
                            onClick={cancelExplore}
                            className="px-3 py-1.5 rounded-borderRoundness bg-backgroundBoxBox text-sm font-bold text-foregroundGrey hover:bg-backgroundBoxBoxHover hover:text-foregroundHighlighted transition-colors"
                        >
                            Cancel
                        </button>
                    </div>

                    <div className="h-2 w-full rounded-full bg-backgroundBoxBox overflow-hidden">
                        <div className="h-full w-1/3 bg-backgroundBoxBoxHighlighted animate-pulse" />
                    </div>

                    <span className="text-sm text-foregroundGrey">{message}</span>
                </div>
            ) : ""}

            {status === "empty" ? (
                <div className="bg-backgroundBox rounded-borderRoundness p-6 flex flex-col gap-2 items-center text-center">
                    <span className="font-extrabold text-xl">No openings found</span>
                    <span className="text-sm text-foregroundGrey">{emptyMessage}</span>
                    {result ? (
                        <span className="text-xs text-foregroundGrey">
                            {result.sampled} {result.sampled === 1 ? "game was" : "games were"} sampled.
                        </span>
                    ) : ""}
                </div>
            ) : ""}

            {status === "done" && result ? (
                <div className="flex flex-col gap-4">
                    <div className="flex flex-row flex-wrap justify-between items-end gap-2">
                        <div className="min-w-0">
                            <h2 className="text-2xl font-extrabold text-foreground break-words">{resultUsername}</h2>
                            <p className="text-sm text-foregroundGrey">
                                {result.sampled} standard {(result.sampled === 1 ? "game" : "games")} sampled
                                {" · "}{result.recognized} matched the book
                                {result.unmatched ? ` · ${result.unmatched} not matched` : ""}
                                {` · newest ${resultSampleSize} games`}
                            </p>
                        </div>
                        <a
                            className="text-sm font-bold text-backgroundBoxBoxHighlightedHover hover:underline"
                            target="_blank"
                            rel="noreferrer"
                            href={`https://www.chess.com/member/${encodeURIComponent(resultUsername)}`}
                        >
                            Chess.com profile ↗
                        </a>
                    </div>

                    <div className="grid grid-cols-2 vertical:grid-cols-4 gap-3">
                        <Counter label="Games sampled" value={result.sampled} detail="Newest standard games" />
                        <Counter
                            label="Openings played"
                            value={uniqueOpenings}
                            detail={`${result.stats.filter(entry => entry.color === "w").length} as White · ${result.stats.filter(entry => entry.color === "b").length} as Black`}
                        />
                        <Counter label="As White" value={recordValue(result.records.w)} detail={recordDetail(result.records.w)} />
                        <Counter label="As Black" value={recordValue(result.records.b)} detail={recordDetail(result.records.b)} />
                    </div>

                    <div className="bg-backgroundBox rounded-borderRoundness p-4 flex flex-col gap-3">
                        <div className="flex flex-row flex-wrap justify-between items-baseline gap-1">
                            <h2 className="font-extrabold text-lg text-foreground">What to play next</h2>
                            <span className="text-xs text-foregroundGrey">From your results in this sample</span>
                        </div>

                        {result.recommendations.length ? (
                            <div className="grid grid-cols-1 vertical:grid-cols-2 gap-2">
                                {result.recommendations.map(entry => (
                                    <RecommendationCard key={`${entry.kind}:${entry.color}:${entry.name}`} entry={entry} />
                                ))}
                            </div>
                        ) : (
                            <p className="text-sm text-foregroundGrey">
                                No recommendation yet. Play more games, or sample more games, and explore again.
                            </p>
                        )}
                    </div>

                    <div className="grid grid-cols-1 vertical:grid-cols-2 gap-3">
                        <ColorPanel color="w" stats={result.stats} />
                        <ColorPanel color="b" stats={result.stats} />
                    </div>

                    <p className="text-xs text-foregroundGrey">
                        A line is named at the deepest position that matched the opening book, so it can be more specific than the
                        family name. Lines with 1 or 2 games are marked as a small sample.
                    </p>
                </div>
            ) : ""}
        </div>
    )
}
