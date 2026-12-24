"use client"

import { FormEvent, useEffect, useMemo, useRef, useState } from "react"
import { fetchRecentReportGames, fetchReportGames, fetchReportOpenings, toReportGamePreview, ReportError } from "@/engine/playerReport"
import type { ReportGamePreview } from "@/engine/playerReport"
import { analyzeOpenings, MIN_CONFIDENT_GAMES, OPENING_RANGES, OPENING_SAMPLE_SIZES } from "@/engine/openings"
import type { OpeningColor, OpeningExplorerResult, OpeningRecord, OpeningRecommendation, OpeningStat } from "@/engine/openings"

const TIME_CLASS_FILTERS = ["all", "bullet", "blitz", "rapid", "daily"]
const TIME_CLASS_LABELS: Record<string, string> = { all: "All time classes", bullet: "Bullet", blitz: "Blitz", rapid: "Rapid", daily: "Daily" }
import { formatReportDay } from "@/components/report/format"

type ExploreStatus = "idle" | "fetching" | "reading" | "done" | "empty"

const KIND_META: Record<OpeningRecommendation["kind"], { label: string, className: string }> = {
    keep: { label: "Keep playing", className: "text-winGreen" },
    new: { label: "New idea", className: "text-backgroundBoxBoxHighlightedHover" },
    retry: { label: "Play again", className: "text-highlightGreat" },
    review: { label: "Needs work", className: "text-lossRed" },
}

const DEFAULT_SAMPLE_SIZE = 100
const DEFAULT_TIME_SELECTION = `newest-${DEFAULT_SAMPLE_SIZE}`
const OPENING_DAY_MS = 24 * 60 * 60 * 1000

interface OpeningTimeSelection {
    id: string,
    label: string,
    limit?: number,
    days?: number | null,
}

const OPENING_TIME_SELECTIONS: OpeningTimeSelection[] = [
    ...OPENING_SAMPLE_SIZES.map(size => ({ id: `newest-${size}`, label: `Newest ${size} games`, limit: size })),
    ...OPENING_RANGES.map(range => ({ id: `range-${range.id}`, label: range.label, days: range.days })),
]

function findTimeSelection(id: string) {
    return OPENING_TIME_SELECTIONS.find(option => option.id === id) ?? OPENING_TIME_SELECTIONS[0]
}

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
                {entry.performance !== null ? <span>performance {entry.performance}</span> : ""}
                {entry.confidence ? <span title="Likely range for the true score based on this sample">likely {Math.round(entry.confidence.low * 100)}–{Math.round(entry.confidence.high * 100)}%</span> : ""}
                {entry.recentScore !== null ? <span>last {entry.recentGames}: {percent(entry.recentScore)}</span> : ""}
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

function ColorPanel(props: { color: OpeningColor, entries: OpeningStat[], unit: "line" | "family" }) {
    const { entries } = props
    const best = entries.find(entry => entry.games >= MIN_CONFIDENT_GAMES) ?? entries[0] ?? null

    return (
        <div className="bg-backgroundBox rounded-borderRoundness p-4 flex flex-col gap-3 min-w-0">
            <div className="flex flex-row flex-wrap justify-between items-baseline gap-1">
                <h2 className="font-extrabold text-lg text-foreground">As {colorLabel(props.color)}</h2>
                <span className="text-xs text-foregroundGrey">
                    {entries.length} {props.unit === "line" ? "line" : "family"}{entries.length === 1 ? "" : "s"}
                </span>
            </div>

            {best ? (
                <p className="text-xs text-foregroundGrey">
                    {best.games >= MIN_CONFIDENT_GAMES ? "Best score" : "Best score, small sample"}:{" "}
                    <span className="font-bold text-foreground">{best.name}</span>
                    {` · ${percent(best.score)} in ${best.games} ${best.games === 1 ? "game" : "games"}`}
                </p>
            ) : (
                <p className="text-sm text-foregroundGrey">No book opening found for {colorLabel(props.color)} with these filters.</p>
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
    const [timeSelection, setTimeSelection] = useState(DEFAULT_TIME_SELECTION)
    const [timeClassFilter, setTimeClassFilter] = useState("all")
    const [ratedOnly, setRatedOnly] = useState(false)
    const [groupBy, setGroupBy] = useState<"line" | "family">("line")
    const [resultUsername, setResultUsername] = useState("")
    const [resultTimeLabel, setResultTimeLabel] = useState("")
    const [resultFilters, setResultFilters] = useState({ timeClass: "all", ratedOnly: false })
    const [status, setStatus] = useState<ExploreStatus>("idle")
    const [message, setMessage] = useState("")
    const [emptyMessage, setEmptyMessage] = useState("")
    const [error, setError] = useState<string | null>(null)
    const [result, setResult] = useState<OpeningExplorerResult | null>(null)

    const abortRef = useRef<AbortController | null>(null)
    const analysisRequestRef = useRef(0)
    const previewsRef = useRef<ReportGamePreview[]>([])
    const bookRef = useRef<Awaited<ReturnType<typeof fetchReportOpenings>> | null>(null)

    const running = status === "fetching" || status === "reading"
    const uniqueOpenings = useMemo(() => result ? new Set(result.stats.map(entry => entry.name)).size : 0, [result])

    useEffect(() => {
        const savedUsername = localStorage.getItem("reportUsername")
        if (savedUsername) setUsername(savedUsername)

        const savedSelection = localStorage.getItem("openingTimeSelection")
        if (savedSelection && OPENING_TIME_SELECTIONS.some(option => option.id === savedSelection)) {
            setTimeSelection(savedSelection)
        } else {
            const savedSample = Number(localStorage.getItem("openingSampleSize"))
            if (OPENING_SAMPLE_SIZES.includes(savedSample)) setTimeSelection(`newest-${savedSample}`)
        }
    }, [])

    useEffect(() => {
        return () => abortRef.current?.abort()
    }, [])

    function changeTimeSelection(id: string) {
        setTimeSelection(id)
        localStorage.setItem("openingTimeSelection", id)
    }

    async function applyFilters(nextTimeClass: string, nextRatedOnly: boolean) {
        setTimeClassFilter(nextTimeClass)
        setRatedOnly(nextRatedOnly)

        const previews = previewsRef.current
        const book = bookRef.current
        if (!resultUsername || !previews.length || !book) return

        const request = ++analysisRequestRef.current
        const analyzed = await analyzeOpenings(previews, book, resultUsername, { timeClass: nextTimeClass, ratedOnly: nextRatedOnly })
        if (analysisRequestRef.current !== request) return

        setResult(analyzed)
        setResultFilters({ timeClass: nextTimeClass, ratedOnly: nextRatedOnly })

        if (analyzed.recognized) {
            setStatus("done")
        } else {
            setEmptyMessage("No book opening matched these filters in the current sample. Try another filter or a longer time range.")
            setStatus("empty")
        }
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
        const request = ++analysisRequestRef.current

        setError(null)
        setEmptyMessage("")
        setResult(null)
        setStatus("fetching")
        const selection = findTimeSelection(timeSelection)
        setMessage(selection.limit !== undefined
            ? `Finding the newest ${selection.limit} standard games…`
            : `Finding standard games · ${selection.label}…`)

        try {
            let previews: ReportGamePreview[]

            if (selection.limit !== undefined) {
                previews = await fetchRecentReportGames(player, selection.limit, controller.signal)
            } else {
                const end = Date.now()
                const window = selection.days === null || selection.days === undefined
                    ? undefined
                    : { start: end - selection.days * OPENING_DAY_MS, end }
                const fetched = await fetchReportGames(player, "all", controller.signal, text => setMessage(text), window)
                previews = fetched.games.map(toReportGamePreview)
            }

            if (controller.signal.aborted) return

            if (!previews.length) {
                setStatus("empty")
                setEmptyMessage(`No standard games were found for ${player} in ${selection.label}. Try another time selection or player.`)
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

            previewsRef.current = previews
            bookRef.current = book

            const analyzed = await analyzeOpenings(previews, book, player, { timeClass: timeClassFilter, ratedOnly }, {
                signal: controller.signal,
                onProgress: (done, total) => setMessage(`Reading ${done} of ${total} games for opening names…`),
            })
            if (controller.signal.aborted || analysisRequestRef.current !== request) return

            setResult(analyzed)
            setResultUsername(player)
            setResultTimeLabel(selection.label)
            setResultFilters({ timeClass: timeClassFilter, ratedOnly })

            if (!analyzed.recognized) {
                setStatus("empty")
                setEmptyMessage("These games did not match any line in the opening book. Try a longer time range, another filter or another player.")
                return
            }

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
                        aria-label="Sample size and time range"
                        value={timeSelection}
                        onChange={e => changeTimeSelection(e.currentTarget.value)}
                        disabled={running}
                        className="h-14 px-3 rounded-borderRoundness text-sm font-bold bg-backgroundBoxBox border-border hover:border-borderHighlighted focus:border-borderHighlighted border-solid border-[1px] outline-none disabled:opacity-60 disabled:cursor-not-allowed"
                    >
                        <optgroup label="Newest games">
                            {OPENING_TIME_SELECTIONS.filter(option => option.limit !== undefined).map(option => (
                                <option key={option.id} value={option.id}>{option.label}</option>
                            ))}
                        </optgroup>
                        <optgroup label="Time range">
                            {OPENING_TIME_SELECTIONS.filter(option => option.limit === undefined).map(option => (
                                <option key={option.id} value={option.id}>{option.label}</option>
                            ))}
                        </optgroup>
                    </select>

                    <button
                        type="submit"
                        disabled={running}
                        className="h-14 px-6 rounded-borderRoundness text-lg font-extrabold bg-backgroundBoxBoxHighlighted hover:bg-backgroundBoxBoxHighlightedHover transition-colors disabled:opacity-60 disabled:cursor-not-allowed whitespace-nowrap"
                    >
                        {running ? "Exploring…" : "Explore openings"}
                    </button>
                </div>

                <div className="flex flex-row flex-wrap items-center gap-2">
                    <label className="flex flex-row items-center gap-1.5 text-xs text-foregroundGrey">
                        Time class
                        <select
                            aria-label="Filter by time class"
                            value={timeClassFilter}
                            disabled={running}
                            onChange={event => void applyFilters(event.currentTarget.value, ratedOnly)}
                            className="h-8 rounded-borderRoundness bg-backgroundBoxBox px-2 text-xs font-bold text-foreground outline-none disabled:opacity-60"
                        >
                            {TIME_CLASS_FILTERS.map(option => <option key={option} value={option}>{TIME_CLASS_LABELS[option]}</option>)}
                        </select>
                    </label>
                    <label className="flex flex-row items-center gap-1.5 text-xs text-foregroundGrey">
                        <input
                            type="checkbox"
                            checked={ratedOnly}
                            disabled={running}
                            onChange={event => void applyFilters(timeClassFilter, event.currentTarget.checked)}
                            className="accent-[var(--backgroundBoxBoxHighlighted)]"
                        />
                        Rated games only
                    </label>
                </div>

                <p className="text-xs text-foregroundGrey">
                    Uses the opening book that ships with the app, so no engine depth is needed.
                    Only standard Chess.com games are used. Pick a sample of newest games or a time range up to all time; longer ranges read more games and can take more time.
                    Filters apply to the current sample right away. A new idea is another line from an opening you score well with; it is not checked by the engine.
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
                                {` · ${resultTimeLabel}`}
                                {resultFilters.timeClass !== "all" ? ` · ${TIME_CLASS_LABELS[resultFilters.timeClass]}` : ""}
                                {resultFilters.ratedOnly ? " · rated only" : ""}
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
                        <Counter label="Games sampled" value={result.sampled} detail="Standard games in this time selection" />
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

                    <div className="flex flex-row flex-wrap items-center justify-between gap-2">
                        <span className="text-xs text-foregroundGrey">
                            Confidence is the likely range for the true score. Performance uses the FIDE score table. Recent form is the last 10 games.
                        </span>
                        <div role="group" aria-label="Group openings" className="flex flex-row items-center gap-0.5 rounded-borderRoundness bg-backgroundBoxBox p-0.5">
                            {(["line", "family"] as const).map(option => (
                                <button
                                    key={option}
                                    type="button"
                                    aria-pressed={groupBy === option}
                                    onClick={() => setGroupBy(option)}
                                    className={`px-2.5 py-1 rounded-borderRoundness text-xs font-bold transition-colors ${groupBy === option ? "bg-backgroundBoxBoxHighlighted text-black" : "text-foregroundGrey hover:text-foregroundHighlighted"}`}
                                >
                                    {option === "line" ? "By line" : "By family"}
                                </button>
                            ))}
                        </div>
                    </div>

                    <div className="grid grid-cols-1 vertical:grid-cols-2 gap-3">
                        <ColorPanel color="w" entries={(groupBy === "line" ? result.stats : result.families).filter(entry => entry.color === "w")} unit={groupBy} />
                        <ColorPanel color="b" entries={(groupBy === "line" ? result.stats : result.families).filter(entry => entry.color === "b")} unit={groupBy} />
                    </div>

                    <p className="text-xs text-foregroundGrey">
                        A line is named at the deepest position that matched the opening book, so it can be more specific than the
                        family name. Family totals join lines that share the name before the colon. Lines with 1 or 2 games are marked as a small sample.
                    </p>
                </div>
            ) : ""}
        </div>
    )
}
