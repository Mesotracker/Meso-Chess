"use client"

import { FormEvent, useEffect, useRef, useState } from "react"
import { ReportError, summarizeReport } from "@/engine/playerReport"
import type { ReportConfidence } from "@/engine/playerReport"
import { RATING_TIME_CLASSES } from "@/engine/ratingHistory"
import type { RatingTimeClass } from "@/engine/ratingHistory"
import { scanReportGames } from "./reportScan"

const MIN_FRIENDS = 2
const MAX_FRIENDS = 8
// A short recent sample keeps the scan brief. All friends use the same size.
const SAMPLE_GAMES = 8
const QUICK_DEPTH = 8

type FriendTimeClass = "all" | RatingTimeClass

const TIME_OPTIONS: { id: FriendTimeClass, label: string }[] = [
    { id: "all", label: "All" },
    ...RATING_TIME_CLASSES,
]

interface FriendEntry {
    username: string,
    estimatedElo: number | null,
    eloInterval: { low: number, high: number } | null,
    accuracy: number | null,
    games: number,
    wins: number,
    draws: number,
    losses: number,
    ratedMoves: number,
    latestRating: number | null,
    confidence: ReportConfidence | null,
    error: string | null,
}

interface ScanProgress {
    username: string,
    friendIndex: number,
    friendTotal: number,
    gameIndex: number | null,
    gameTotal: number | null,
    opponent: string | null,
}

function failedEntry(username: string, error: string): FriendEntry {
    return {
        username,
        estimatedElo: null,
        eloInterval: null,
        accuracy: null,
        games: 0,
        wins: 0,
        draws: 0,
        losses: 0,
        ratedMoves: 0,
        latestRating: null,
        confidence: null,
        error,
    }
}

function rankEntries(entries: FriendEntry[]) {
    return entries.slice().sort((a, b) => {
        const aRanked = a.estimatedElo !== null && !a.error
        const bRanked = b.estimatedElo !== null && !b.error
        if (aRanked !== bRanked) return aRanked ? -1 : 1
        if (aRanked && bRanked) {
            const eloDiff = (b.estimatedElo as number) - (a.estimatedElo as number)
            if (eloDiff !== 0) return eloDiff
            const accuracyDiff = (b.accuracy ?? 0) - (a.accuracy ?? 0)
            if (accuracyDiff !== 0) return accuracyDiff
        }
        return 0
    })
}

function timeClassLabel(timeClass: FriendTimeClass) {
    return timeClass === "all" ? "All time categories" : TIME_OPTIONS.find(option => option.id === timeClass)?.label ?? timeClass
}

export default function FriendsLeaderboard() {
    const [names, setNames] = useState<string[]>(["", ""])
    const [timeClass, setTimeClass] = useState<FriendTimeClass>("all")
    const [status, setStatus] = useState<"idle" | "scanning" | "done">("idle")
    const [entries, setEntries] = useState<FriendEntry[]>([])
    const [progress, setProgress] = useState(0)
    const [message, setMessage] = useState("")
    const [current, setCurrent] = useState<ScanProgress | null>(null)
    const [applied, setApplied] = useState<{ timeClass: FriendTimeClass, label: string } | null>(null)
    const [error, setError] = useState<string | null>(null)

    const abortRef = useRef<AbortController | null>(null)
    const workerRef = useRef<Worker | null>(null)

    const running = status === "scanning"

    useEffect(() => {
        return () => {
            abortRef.current?.abort()
            const worker = workerRef.current
            if (!worker) return

            try {
                worker.postMessage("stop")
            } catch { }
        }
    }, [])

    function changeName(index: number, value: string) {
        setNames(previous => previous.map((name, i) => i === index ? value : name))
    }

    function addFriend() {
        setNames(previous => previous.length < MAX_FRIENDS ? [...previous, ""] : previous)
    }

    function removeFriend(index: number) {
        setNames(previous => previous.length > MIN_FRIENDS ? previous.filter((_, i) => i !== index) : previous)
    }

    function cancelScan() {
        abortRef.current?.abort()
        const worker = workerRef.current
        if (worker) {
            try {
                worker.postMessage("stop")
            } catch { }
        }

        setStatus("idle")
        setMessage("")
        setCurrent(null)
        setProgress(0)
    }

    async function startLeaderboard(friends: string[], nextTimeClass: FriendTimeClass) {
        abortRef.current?.abort()
        const controller = new AbortController()
        abortRef.current = controller

        const label = timeClassLabel(nextTimeClass)
        setStatus("scanning")
        setError(null)
        setEntries([])
        setApplied(null)
        setProgress(0)
        setMessage("Fetching recent games…")
        setCurrent(null)

        const results: FriendEntry[] = []

        try {
            for (let index = 0; index < friends.length; index++) {
                if (controller.signal.aborted) return

                const name = friends[index]
                setCurrent({ username: name, friendIndex: index + 1, friendTotal: friends.length, gameIndex: null, gameTotal: null, opponent: null })

                try {
                    const result = await scanReportGames(
                        name,
                        "month",
                        QUICK_DEPTH,
                        null,
                        controller.signal,
                        {
                            onStage: stage => {
                                if (controller.signal.aborted) return
                                if (stage === "fetching") setMessage(`Fetching ${name}'s games…`)
                                else if (stage === "starting") setMessage("Loading the analysis engine…")
                                else setMessage(`Analyzing ${name}'s games…`)
                            },
                            onProgress: percent => {
                                if (controller.signal.aborted) return
                                setProgress(((index + Math.min(99, Math.max(0, percent)) / 100) / friends.length) * 100)
                            },
                            onCurrentGame: game => {
                                if (controller.signal.aborted) return
                                setCurrent(previous => ({
                                    username: name,
                                    friendIndex: index + 1,
                                    friendTotal: friends.length,
                                    gameIndex: game ? game.index : null,
                                    gameTotal: game ? game.total : null,
                                    opponent: game ? game.opponent : previous?.username === name ? previous.opponent : null,
                                }))
                            },
                            onWorker: worker => {
                                workerRef.current = worker
                            },
                        },
                        { timeClass: nextTimeClass, includeSkillWindow: false, recentGames: SAMPLE_GAMES }
                    )

                    if (controller.signal.aborted) return

                    if (!result.games.length) {
                        results.push(failedEntry(name, `No rated standard games found in the last 12 months for ${name}.`))
                    } else {
                        const summary = summarizeReport(result.games)
                        const newest = result.games.reduce((latest, game) => game.endTime > latest.endTime ? game : latest, result.games[0])
                        results.push({
                            username: name,
                            estimatedElo: summary.estimatedElo,
                            eloInterval: summary.eloInterval,
                            accuracy: summary.averageAccuracy,
                            games: result.games.length,
                            wins: summary.record.wins,
                            draws: summary.record.draws,
                            losses: summary.record.losses,
                            ratedMoves: summary.totalRatedMoves,
                            latestRating: newest.playerRating > 0 ? newest.playerRating : null,
                            confidence: summary.confidence,
                            error: summary.estimatedElo === null ? "Not enough rated moves in this sample for an estimate." : null,
                        })
                    }
                } catch (playerError) {
                    if (controller.signal.aborted) return
                    const reason = playerError instanceof ReportError
                        ? playerError.message
                        : "The scan could not finish. Try again in a moment."
                    results.push(failedEntry(name, reason))
                }

                setEntries(rankEntries(results.slice()))
                setProgress(((index + 1) / friends.length) * 100)
            }

            setApplied({ timeClass: nextTimeClass, label })
            setProgress(100)
            setMessage("")
            setCurrent(null)
            setStatus("done")
        } catch (scanError) {
            if (controller.signal.aborted) return
            setError(scanError instanceof ReportError ? scanError.message : "The friends scan could not finish. Try again in a moment.")
            setStatus("idle")
            setMessage("")
            setCurrent(null)
            setProgress(0)
        } finally {
            abortRef.current = null
            workerRef.current = null
        }
    }

    function runLeaderboard(e: FormEvent<HTMLFormElement>) {
        e.preventDefault()
        if (running) return

        const entered = names.map(name => name.trim()).filter(Boolean)
        if (entered.length < MIN_FRIENDS) {
            setError("Enter at least two Chess.com usernames.")
            return
        }

        const seen = new Set<string>()
        for (const name of entered) {
            const key = name.toLowerCase()
            if (seen.has(key)) {
                setError("Each username must be different.")
                return
            }
            seen.add(key)
        }

        setError(null)
        void startLeaderboard(entered, timeClass)
    }

    return (
        <section id="friends-leaderboard" className="flex flex-col gap-3 scroll-mt-4">
            <div className="bg-backgroundBox rounded-borderRoundness p-4 flex flex-col gap-3">
                <div className="flex flex-col gap-0.5">
                    <h2 className="font-extrabold text-lg text-foreground">Compare friends</h2>
                    <p className="text-xs text-foregroundGrey leading-snug">
                        Enter 2 to {MAX_FRIENDS} Chess.com usernames. The site analyzes the newest {SAMPLE_GAMES} rated standard games of each friend and ranks them by estimated playing Elo.
                    </p>
                </div>
                <form onSubmit={runLeaderboard} className="flex flex-col gap-2">
                    <div className="grid grid-cols-1 vertical:grid-cols-2 gap-2">
                        {names.map((name, index) => (
                            <div key={index} className="flex flex-row items-center gap-2 min-w-0">
                                <label htmlFor={`friends-leaderboard-player-${index}`} className="sr-only">Friend {index + 1} Chess.com username</label>
                                <input
                                    id={`friends-leaderboard-player-${index}`}
                                    type="text"
                                    value={name}
                                    onChange={event => changeName(index, event.currentTarget.value)}
                                    disabled={running}
                                    spellCheck={false}
                                    autoCapitalize="none"
                                    autoComplete="off"
                                    placeholder={`Chess.com username${index >= MIN_FRIENDS ? " (optional)" : ""}`}
                                    className="w-full h-11 px-3 flex items-center transition-colors text-sm font-bold rounded-borderRoundness border-border hover:border-borderHighlighted focus:border-borderHighlighted border-solid border-[1px] bg-backgroundBoxBox outline-none placeholder:text-placeholder placeholder:font-normal disabled:opacity-60"
                                />
                                {index >= MIN_FRIENDS ? (
                                    <button
                                        type="button"
                                        onClick={() => removeFriend(index)}
                                        disabled={running}
                                        aria-label={`Remove friend ${index + 1}`}
                                        title="Remove friend"
                                        className="h-11 w-11 min-w-[44px] rounded-borderRoundness bg-backgroundBoxBox text-lg font-extrabold text-foregroundGrey hover:bg-backgroundBoxBoxHover hover:text-foregroundHighlighted transition-colors disabled:opacity-60 disabled:cursor-not-allowed"
                                    >
                                        ×
                                    </button>
                                ) : ""}
                            </div>
                        ))}
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                        <span className="text-xs uppercase tracking-wide font-bold text-foregroundGrey">Time category</span>
                        {TIME_OPTIONS.map(option => {
                            const selected = timeClass === option.id

                            return (
                                <button
                                    key={option.id}
                                    type="button"
                                    disabled={running}
                                    aria-pressed={selected}
                                    onClick={() => setTimeClass(option.id)}
                                    className={`px-3 py-2 rounded-borderRoundness text-sm font-bold transition-colors disabled:opacity-60 disabled:cursor-not-allowed ${selected ? "bg-backgroundBoxBoxHighlighted text-black" : "bg-backgroundBoxBox text-foregroundGrey hover:bg-backgroundBoxBoxHover hover:text-foregroundHighlighted"}`}
                                >
                                    {option.label}
                                </button>
                            )
                        })}
                    </div>
                    <div className="flex flex-row flex-wrap items-center gap-2">
                        {names.length < MAX_FRIENDS ? (
                            <button
                                type="button"
                                onClick={addFriend}
                                disabled={running}
                                className="h-11 px-4 rounded-borderRoundness text-sm font-extrabold bg-backgroundBoxBox text-foregroundGrey hover:bg-backgroundBoxBoxHover hover:text-foregroundHighlighted transition-colors disabled:opacity-60 disabled:cursor-not-allowed whitespace-nowrap"
                            >
                                + Add friend
                            </button>
                        ) : ""}
                        <button
                            type="submit"
                            disabled={running}
                            className="h-11 px-4 rounded-borderRoundness text-sm font-extrabold bg-backgroundBoxBoxHighlighted hover:bg-backgroundBoxBoxHighlightedHover transition-colors disabled:opacity-60 disabled:cursor-not-allowed whitespace-nowrap"
                        >
                            {running ? "Building leaderboard…" : "Compare friends"}
                        </button>
                        <span className="text-xs text-foregroundGrey">Newest {SAMPLE_GAMES} rated games each · quick depth {QUICK_DEPTH} · saved searches are reused</span>
                    </div>
                </form>
            </div>

            {running ? (
                <div className="bg-backgroundBox rounded-borderRoundness p-4 flex flex-col gap-3">
                    <div className="flex flex-row justify-between items-baseline gap-2">
                        <span className="font-extrabold">{current ? `Scanning ${current.username}` : "Scanning friends"}</span>
                        <span className="text-sm font-bold text-foregroundGrey">{Math.floor(progress)}%</span>
                    </div>
                    <div className="h-2 w-full rounded-full bg-backgroundBoxBox overflow-hidden">
                        <div className="h-full bg-backgroundBoxBoxHighlighted transition-[width] duration-150" style={{ width: `${Math.max(1, progress)}%` }} />
                    </div>
                    <div className="flex flex-row flex-wrap justify-between items-center gap-2">
                        <span className="min-w-0 truncate text-sm text-foregroundGrey">
                            {message}
                            {current?.gameIndex && current.gameTotal ? ` · Game ${current.gameIndex} of ${current.gameTotal}` : ""}
                        </span>
                        <button type="button" onClick={cancelScan} className="px-3 py-1.5 rounded-borderRoundness bg-backgroundBoxBox text-sm font-bold text-foregroundGrey hover:bg-backgroundBoxBoxHover hover:text-foregroundHighlighted transition-colors">
                            Cancel
                        </button>
                    </div>
                    {current ? (
                        <span className="text-xs text-foregroundGrey">
                            Friend {current.friendIndex} of {current.friendTotal}{current.opponent ? ` · vs ${current.opponent}` : ""}
                        </span>
                    ) : ""}
                </div>
            ) : ""}

            {error ? (
                <div className="bg-lossRed text-white rounded-borderRoundness p-3 font-bold text-sm" role="alert">{error}</div>
            ) : ""}

            {entries.length ? (
                <div className="bg-backgroundBox rounded-borderRoundness p-4 flex flex-col gap-3">
                    <div className="flex flex-row flex-wrap justify-between items-baseline gap-2">
                        <h3 className="font-extrabold text-lg text-foreground">Friends leaderboard</h3>
                        <span className="text-xs text-foregroundGrey">
                            {applied ? `${applied.label} · newest ${SAMPLE_GAMES} rated games each · quick depth ${QUICK_DEPTH}` : "Updating…"}
                        </span>
                    </div>
                    <div className="overflow-x-auto">
                        <table className="w-full text-sm border-collapse min-w-[600px]">
                            <thead>
                                <tr className="text-left text-foregroundGrey">
                                    <th className="py-2 pr-2 font-bold w-10">#</th>
                                    <th className="py-2 pr-3 font-bold">Friend</th>
                                    <th className="py-2 px-2 font-bold">Estimated playing Elo</th>
                                    <th className="py-2 px-2 font-bold">Avg accuracy</th>
                                    <th className="py-2 px-2 font-bold">Sample</th>
                                    <th className="py-2 pl-2 font-bold">Chess.com rating</th>
                                </tr>
                            </thead>
                            <tbody>
                                {entries.map((entry, index) => {
                                    const ranked = !entry.error && entry.estimatedElo !== null

                                    return (
                                        <tr key={entry.username.toLowerCase()} className={`border-t border-neutral-700 ${ranked && index === 0 ? "bg-backgroundBoxBox" : ""}`}>
                                            <td className="py-2.5 pr-2 align-top">
                                                <span className={`inline-flex h-7 w-7 items-center justify-center rounded-full text-xs font-extrabold ${ranked && index === 0 ? "bg-backgroundBoxBoxHighlighted text-black" : ranked ? "bg-backgroundBoxBox text-foreground" : "text-foregroundGrey"}`}>
                                                    {ranked ? index + 1 : "—"}
                                                </span>
                                            </td>
                                            <td className="py-2.5 pr-3 align-top font-extrabold text-foreground break-words">{entry.username}</td>
                                            {entry.error ? (
                                                <td colSpan={4} className="py-2.5 pl-2 align-top text-xs font-bold text-foregroundGrey">{entry.error}</td>
                                            ) : (
                                                <>
                                                    <td className="py-2.5 px-2 align-top">
                                                        <span className="block font-extrabold text-2xl leading-none text-foreground">{entry.estimatedElo}</span>
                                                        <span className="block text-[11px] text-foregroundGrey leading-snug">
                                                            {entry.eloInterval ? `likely ${entry.eloInterval.low}–${entry.eloInterval.high}` : "small sample"}
                                                        </span>
                                                    </td>
                                                    <td className="py-2.5 px-2 align-top">
                                                        <span className="block font-bold text-foreground leading-tight">{entry.accuracy === null ? "—" : `${entry.accuracy.toFixed(1)}%`}</span>
                                                        <span className="block text-[11px] text-foregroundGrey">{entry.ratedMoves} rated {entry.ratedMoves === 1 ? "move" : "moves"}</span>
                                                    </td>
                                                    <td className="py-2.5 px-2 align-top">
                                                        <span className="block font-bold text-foreground leading-tight">{entry.games} {entry.games === 1 ? "game" : "games"}</span>
                                                        <span className="block text-[11px] text-foregroundGrey">{entry.wins}W · {entry.draws}D · {entry.losses}L</span>
                                                    </td>
                                                    <td className="py-2.5 pl-2 align-top">
                                                        <span className="block font-bold text-foreground leading-tight">{entry.latestRating ?? "—"}</span>
                                                        <span className="block text-[11px] text-foregroundGrey">in newest game</span>
                                                    </td>
                                                </>
                                            )}
                                        </tr>
                                    )
                                })}
                            </tbody>
                        </table>
                    </div>
                    <p className="text-[11px] text-foregroundGrey leading-snug">
                        Estimated playing Elo uses the same Game Rating model as the report: engine move accuracy anchored to each game&apos;s pre-game Chess.com ratings. The board shows the median of the sampled rated games. Small samples are less certain, so check the likely range.
                    </p>
                </div>
            ) : !running ? (
                <p className="text-xs text-foregroundGrey">
                    No leaderboard yet. Enter two or more friends to rank them by estimated playing Elo.
                </p>
            ) : ""}
        </section>
    )
}
