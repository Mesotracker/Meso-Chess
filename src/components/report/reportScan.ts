import {
    analyzeReportGame,
    createReportEngine,
    fetchRecentRatedReportGames,
    fetchReportGames,
    fetchReportOpenings,
    fetchReportPriorRatedGames,
    reportTerminationForPlayer,
    REPORT_RANGES,
    ReportError,
} from "@/engine/playerReport"
import type { ChessComGame, ReportArchive, ReportGame, ReportRange, ReportWindow } from "@/engine/playerReport"
import { SKILL_WINDOW_DAYS } from "@/engine/skillIndex"
import type { SkillLookbackGame } from "@/engine/skillIndex"
import {
    createReviewPool,
    MAX_POOL_WORKERS,
    getEngineSettings,
    prepareStockfish,
    reportBookNodeBudgetForDepth,
    reportNodeBudgetForDepth,
    reportVerifyNodeBudgetForDepth,
    SearchCacheMissError,
} from "@/engine/stockfish"
import type { ReviewWorkerPool } from "@/engine/stockfish"

const ENGINE_TIMEOUT = 120000
const DAY_MS = 24 * 60 * 60 * 1000

class EngineStartError extends ReportError { }

export type ReportScanStage = "fetching" | "starting" | "analyzing"

export interface ScanCurrentGame {
    index: number,
    total: number,
    // Games in the selected report range. The scan can be larger than this
    // when earlier games are needed for the rolling 30-day skill window.
    reportTotal: number,
    inReportRange: boolean,
    opponent: string,
    endTime: number,
}

export interface SkippedReportGame {
    url: string,
    opponent: string,
    reason: string,
}

export interface ReportScanWindow extends ReportWindow {
    label?: string,
}

export interface ReportScanOptions {
    // The skill index needs games before the selected range. Other callers,
    // such as the cheating check, can skip that extra work.
    includeSkillWindow?: boolean,
    // Limit the scan to one time class, such as "blitz". "all" or a missing
    // value keeps every time class.
    timeClass?: string,
    // Analyze only the newest rated standard games, up to this many. Used by
    // the friends leaderboard for a short, consistent sample.
    recentGames?: number,
}

export interface ReportScanCallbacks {
    onStage?: (stage: ReportScanStage) => void,
    onMessage?: (message: string) => void,
    onProgress?: (percent: number) => void,
    onTimeRemaining?: (milliseconds: number | null) => void,
    onCurrentGame?: (game: ScanCurrentGame | null) => void,
    onCachedCount?: (count: number) => void,
    onWorker?: (worker: Worker | null) => void,
}

export interface ReportScanResult {
    games: ReportGame[],
    skillGames: ReportGame[],
    skipped: number,
    skippedDetails: SkippedReportGame[],
    archives: ReportArchive[],
    priorRatedGames: number | null,
    // Present on one-day scans. Earlier games are only counted by result, not
    // analyzed, and the skill summary estimates the window from the day.
    skillLookback?: SkillLookbackGame[],
}

function withTimeout<T>(promise: Promise<T>, milliseconds: number, signal: AbortSignal) {
    return new Promise<T>((resolve, reject) => {
        let settled = false

        function finish(action: () => void) {
            if (settled) return
            settled = true
            clearTimeout(timer)
            signal.removeEventListener("abort", handleAbort)
            action()
        }

        function handleAbort() {
            finish(() => reject(new ReportError("Report cancelled.")))
        }

        const timer = setTimeout(() => finish(() => reject(
            new EngineStartError("The analysis engine took too long to start. Check your connection and try again.")
        )), milliseconds)

        if (signal.aborted) {
            handleAbort()
            return
        }

        signal.addEventListener("abort", handleAbort)

        promise.then(value => finish(() => resolve(value)), error => finish(() => reject(error)))
    })
}

function skipReason(error: unknown) {
    const message = error instanceof Error ? error.message : ""
    if (!message) return "The game could not be read."
    if (message === "pgn") return "The game record (PGN) could not be read."
    if (/invalid move in pgn/i.test(message)) return "The game record (PGN) contains an invalid move."
    return message
}

function resultForPlayer(game: ChessComGame, player: string): "win" | "loss" | "draw" {
    const isWhite = game.white.username.trim().toLowerCase() === player
    const playerSide = isWhite ? game.white : game.black
    const opponent = isWhite ? game.black : game.white
    if (playerSide.result === "win") return "win"
    if (opponent.result === "win") return "loss"
    return "draw"
}

// Fetch and analyze every standard game for one player in a range. The report
// and the compare section share this path, so both use the same light scan
// options, worker pool and saved game analysis.
export async function scanReportGames(
    player: string,
    range: ReportRange,
    depth: number,
    rangeWindow: ReportScanWindow | null,
    signal: AbortSignal,
    callbacks: ReportScanCallbacks = {},
    options: ReportScanOptions = {},
): Promise<ReportScanResult> {
    let worker: Worker | null = null
    let pool: ReviewWorkerPool | null = null
    let openings: Awaited<ReturnType<typeof fetchReportOpenings>> | null = null
    const skippedList: SkippedReportGame[] = []
    let cachedHits = 0
    let lastProgress = 0
    let sampleProgress = 0
    let sampleAt = Date.now()
    let progressRate: number | null = null
    let etaTimer: ReturnType<typeof setInterval> | null = null
    const engineSettings = getEngineSettings()
    const mobile = engineSettings.isMobile

    // Percent of the scan per millisecond, learned from real analysis moves.
    // Progress jumps from saved games are left out.
    function emitTimeRemaining() {
        if (progressRate === null || progressRate <= 0 || lastProgress <= 0) {
            callbacks.onTimeRemaining?.(null)
            return
        }

        const remainingMs = Math.max(0, 100 - lastProgress) / progressRate
        callbacks.onTimeRemaining?.(Number.isFinite(remainingMs) ? remainingMs : null)
    }

    function resetEtaClock() {
        sampleProgress = lastProgress
        sampleAt = Date.now()
    }

    function startEtaClock() {
        if (etaTimer !== null) return
        etaTimer = setInterval(emitTimeRemaining, 1000)
    }

    async function ensureEngine() {
        if (worker) return

        callbacks.onStage?.("starting")
        callbacks.onMessage?.("Loading the analysis engine…")

        const created = createReportEngine()
        worker = created
        callbacks.onWorker?.(created)

        try {
            const settings = engineSettings
            const cores = navigator.hardwareConcurrency ?? 1
            // Report scans may use a few more threads than a live review.
            const threads = Math.max(1, Math.min(cores, settings.isMobile ? 3 : 4))
            await withTimeout(prepareStockfish(created, threads, settings.hash, signal), ENGINE_TIMEOUT, signal)

            if (signal.aborted) throw new ReportError("Report cancelled.")

            // Searches inside each game run across the same worker pool as the
            // single-game review, so a scan uses every available core.
            // Report scans run many tiny searches. Separate single-threaded
            // workers run several positions at once and keep the scan fast.
            // Phones have several cores. Use up to four single-threaded
            // workers so a mobile scan runs positions in parallel.
            const poolLimit = settings.isMobile ? 4 : Math.min(MAX_POOL_WORKERS, Math.max(4, cores - 1))
            const createdPool = await withTimeout(createReviewPool(created, settings, signal, poolLimit, true), ENGINE_TIMEOUT, signal)
            pool = createdPool

            if (signal.aborted) {
                createdPool.close()
                throw new ReportError("Report cancelled.")
            }

            // Engine start is not part of the game analysis pace.
            resetEtaClock()
            callbacks.onStage?.("analyzing")
            callbacks.onMessage?.("Analyzing games…")
        } catch (error) {
            // Never keep a dead worker for the next game: stop this scan with a
            // start error, and let a retry create a fresh worker.
            try {
                created.postMessage("quit")
            } catch { }
            created.terminate()
            worker = null
            pool = null
            callbacks.onWorker?.(null)

            if (signal.aborted) throw new ReportError("Report cancelled.")
            if (error instanceof EngineStartError) throw error
            const detail = error instanceof Error && error.message && error.message !== "canceled" && error.message !== "cancelled"
                ? error.message
                : "The analysis engine did not start. Reload the page and try again."
            throw new EngineStartError(detail)
        }
    }

    try {
        callbacks.onStage?.("fetching")
        callbacks.onMessage?.("Fetching game archives…")

        const wantedTimeClass = options.timeClass && options.timeClass !== "all" ? options.timeClass : null
        const matchesTimeClass = (game: ChessComGame) => !wantedTimeClass || game.time_class === wantedTimeClass
        const recentLimit = options.recentGames && options.recentGames > 0 ? Math.floor(options.recentGames) : null
        const fetched: { games: ChessComGame[], archives: ReportArchive[] } = recentLimit
            ? { games: await fetchRecentRatedReportGames(player, recentLimit, wantedTimeClass, signal), archives: [] }
            : await fetchReportGames(player, range, signal, callbacks.onMessage, rangeWindow ?? undefined)
        const fetchedGames = recentLimit ? fetched.games : fetched.games.filter(matchesTimeClass)

        if (!fetchedGames.length) {
            return { games: [], skillGames: [], skipped: 0, skippedDetails: [], archives: fetched.archives, priorRatedGames: null }
        }

        // The skill index needs the SKILL_WINDOW_DAYS days that end at the
        // newest game in the scan. Fetch only that window before the range, so
        // Past day, 7 days, All time and a picked calendar day or week show the
        // same index for that day without scanning extra days of older games.
        // A calendar slice keeps only its own games in the report list; the
        // lookback games feed the skill index.
        const withSkillWindow = options.includeSkillWindow !== false && !recentLimit
        const allTime = range === "all" && !rangeWindow
        // A one-day report estimates the skill window from its own games and
        // the win/loss results of earlier games, so it skips analyzing them.
        const singleDay = Boolean(withSkillWindow && !allTime && (
            rangeWindow
                ? rangeWindow.end - rangeWindow.start <= 26 * 60 * 60 * 1000
                : range === "day"
        ))
        // The account game count is independent of the game fetch, so get it
        // while the lookback months load.
        const priorRatedPromise = recentLimit ? Promise.resolve(null) : fetchReportPriorRatedGames(player, signal).catch(() => null)
        const newestEnd = fetchedGames[0].end_time * 1000
        const rangeDays = rangeWindow
            ? Math.max(1, Math.ceil((rangeWindow.end - rangeWindow.start) / DAY_MS))
            : REPORT_RANGES.find(option => option.id === range)?.days ?? SKILL_WINDOW_DAYS
        const skillStart = (rangeWindow ? rangeWindow.end : newestEnd) - (SKILL_WINDOW_DAYS + 2) * DAY_MS
        const scopeStart = rangeWindow ? rangeWindow.start : Date.now() - rangeDays * DAY_MS
        const extraEnd = rangeWindow ? rangeWindow.start : Math.min(Date.now(), scopeStart + DAY_MS)
        let extraGames: ChessComGame[] = []

        if (!allTime && withSkillWindow) {
            try {
                const extra = await fetchReportGames(player, range, signal, undefined, {
                    start: skillStart,
                    end: extraEnd,
                })
                extraGames = extra.games.filter(matchesTimeClass)
            } catch (error) {
                if (signal.aborted) throw error
                // The selected range still works when older months cannot load.
            }
        }

        // Analyze each game once, newest first. Report games and skill window
        // games can overlap; the URL keeps them unique.
        const targetByUrl = new Map<string, ChessComGame>()
        if (!singleDay) {
            for (const game of extraGames) targetByUrl.set(game.url, game)
        }
        for (const game of fetchedGames) targetByUrl.set(game.url, game)
        const targets = Array.from(targetByUrl.values()).sort((a, b) => b.end_time - a.end_time)
        const reportUrls = new Set(fetchedGames.map(game => game.url))
        const playerKey = player.trim().toLowerCase()
        const skillLookback: SkillLookbackGame[] | undefined = singleDay
            ? extraGames
                .filter(game => !reportUrls.has(game.url))
                .map(game => ({ endTime: game.end_time * 1000, result: resultForPlayer(game, playerKey) }))
            : undefined

        // Account game count lets the FIDE chart keep the same K-factor
        // across different report ranges.
        const priorRatedGames = await priorRatedPromise
        if (signal.aborted) throw new ReportError("Report cancelled.")

        const total = targets.length
        const analyzedByUrl = new Map<string, ReportGame>()
        // Batch scans use a light node budget and skip review-only work so
        // a report can cover many games quickly.
        const scanOptions = {
            fullNodes: reportNodeBudgetForDepth(depth, mobile),
            bookNodes: reportBookNodeBudgetForDepth(depth, mobile),
            verifyNodes: reportVerifyNodeBudgetForDepth(depth, mobile),
            lite: true,
            reuseEngine: true,
            mobile,
        }
        let lastPercent = -1
        const reportProgress = (value: number, savedGame = false) => {
            const percent = Math.min(99, Math.round(value))
            if (percent === lastPercent) return

            const now = Date.now()
            lastPercent = percent
            lastProgress = percent

            if (savedGame) {
                // Saved games move the bar at once. Leave those jumps out so
                // the estimate follows the speed of the real analysis.
                sampleProgress = percent
                sampleAt = now
            } else {
                const deltaPercent = percent - sampleProgress
                const deltaMs = now - sampleAt
                if (deltaPercent > 0 && deltaMs > 0) {
                    const rate = deltaPercent / deltaMs
                    progressRate = progressRate === null ? rate : progressRate * 0.7 + rate * 0.3
                    sampleProgress = percent
                    sampleAt = now
                }
            }

            callbacks.onProgress?.(percent)
            emitTimeRemaining()
        }

        callbacks.onStage?.("analyzing")
        callbacks.onMessage?.("Analyzing games…")
        resetEtaClock()
        startEtaClock()

        const book = await fetchReportOpenings(signal)
        if (signal.aborted) throw new ReportError("Report cancelled.")
        openings = book

        for (let i = 0; i < targets.length; i++) {
            if (signal.aborted) throw new ReportError("Report cancelled.")

            const game = targets[i]
            const opponent = game.white.username.toLowerCase() === player.toLowerCase() ? game.black.username : game.white.username

            // Rebuild the game from saved engine searches without starting the
            // engine. Move labels, ratings and skill stats use the current
            // code, so rule updates show up without a full scan.
            try {
                const fromSaved = await analyzeReportGame(
                    [],
                    game,
                    player,
                    depth,
                    book,
                    signal,
                    undefined,
                    { ...scanOptions, cacheOnly: true }
                )

                analyzedByUrl.set(game.url, { ...fromSaved, termination: reportTerminationForPlayer(game, player) })
                cachedHits++
                callbacks.onCachedCount?.(cachedHits)
                reportProgress(((i + 1) / total) * 100, true)
                continue
            } catch (cacheError) {
                if (signal.aborted) throw cacheError
                if (!(cacheError instanceof SearchCacheMissError)) {
                    if (reportUrls.has(game.url)) {
                        skippedList.push({
                            url: game.url,
                            opponent,
                            reason: skipReason(cacheError),
                        })
                    }
                    continue
                }
            }

            callbacks.onCurrentGame?.({
                index: i + 1,
                total,
                reportTotal: fetchedGames.length,
                inReportRange: reportUrls.has(game.url),
                opponent,
                endTime: game.end_time * 1000,
            })

            try {
                await ensureEngine()

                const activeWorker = worker as Worker | null
                const activeBook = openings as Awaited<ReturnType<typeof fetchReportOpenings>> | null
                const activePool = pool as ReviewWorkerPool | null
                if (!activeWorker || !activeBook || !activePool) throw new EngineStartError("The analysis engine did not start. Reload the page and try again.")

                const analyzed = await analyzeReportGame(
                    activePool.workers,
                    game,
                    player,
                    depth,
                    activeBook,
                    signal,
                    gameProgress => {
                        reportProgress(((i + Math.min(gameProgress, 100) / 100) / total) * 100)
                    },
                    scanOptions
                )

                analyzedByUrl.set(game.url, { ...analyzed, termination: reportTerminationForPlayer(game, player) })
            } catch (gameError) {
                if (signal.aborted) throw gameError
                // An engine that cannot start stops the whole scan. Skipping
                // every game in turn would hide the real reason.
                if (gameError instanceof EngineStartError) throw gameError
                // Only games in the selected range count as skipped games of
                // this report. Extra skill window games are optional context.
                if (reportUrls.has(game.url)) {
                    skippedList.push({
                        url: game.url,
                        opponent,
                        reason: skipReason(gameError),
                    })
                }
            }
        }

        const reportGames: ReportGame[] = []
        for (const game of fetchedGames) {
            const analyzedGame = analyzedByUrl.get(game.url)
            if (analyzedGame) reportGames.push(analyzedGame)
        }

        if (!reportGames.length) {
            if (skippedList.length > 0) {
                throw new ReportError(`None of the games in this range could be analyzed. First skipped game: ${skippedList[0].reason}`)
            }
            throw new ReportError(rangeWindow
                ? `None of the games in ${rangeWindow.label ?? "this selection"} could be analyzed. Try another day or week.`
                : "None of the games in this range could be analyzed. Try a different range or player.")
        }

        const skillGames: ReportGame[] = []
        for (const game of targets) {
            if (!allTime && withSkillWindow && game.end_time * 1000 < skillStart) continue
            const analyzedGame = analyzedByUrl.get(game.url)
            if (analyzedGame) skillGames.push(analyzedGame)
        }

        return {
            games: reportGames,
            skillGames,
            skipped: skippedList.length,
            skippedDetails: skippedList,
            archives: fetched.archives,
            priorRatedGames,
            skillLookback,
        }
    } finally {
        if (etaTimer !== null) {
            clearInterval(etaTimer)
            etaTimer = null
        }
        callbacks.onTimeRemaining?.(null)
        callbacks.onCurrentGame?.(null)
        callbacks.onWorker?.(null)

        const activePool = pool as ReviewWorkerPool | null
        if (activePool) {
            try {
                activePool.close()
            } catch {
                // The pool may already be gone.
            }
        }

        const activeWorker = worker as Worker | null
        if (activeWorker) {
            try {
                activeWorker.postMessage("quit")
            } catch { }

            activeWorker.terminate()
        }
    }
}
