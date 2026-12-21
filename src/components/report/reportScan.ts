import {
    analyzeReportGameCached,
    createReportEngine,
    fetchReportGames,
    fetchReportOpenings,
    fetchReportPriorRatedGames,
    getCachedReportGame,
    ReportError,
} from "@/engine/playerReport"
import type { ReportArchive, ReportGame, ReportRange, ReportWindow } from "@/engine/playerReport"
import {
    createReviewPool,
    getEngineSettings,
    prepareStockfish,
    reportBookNodeBudgetForDepth,
    reportNodeBudgetForDepth,
} from "@/engine/stockfish"
import type { ReviewWorkerPool } from "@/engine/stockfish"

const ENGINE_TIMEOUT = 120000

class EngineStartError extends ReportError { }

export type ReportScanStage = "fetching" | "starting" | "analyzing"

export interface ScanCurrentGame {
    index: number,
    total: number,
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

export interface ReportScanCallbacks {
    onStage?: (stage: ReportScanStage) => void,
    onMessage?: (message: string) => void,
    onProgress?: (percent: number) => void,
    onCurrentGame?: (game: ScanCurrentGame | null) => void,
    onCachedCount?: (count: number) => void,
    onWorker?: (worker: Worker | null) => void,
}

export interface ReportScanResult {
    games: ReportGame[],
    skipped: number,
    skippedDetails: SkippedReportGame[],
    archives: ReportArchive[],
    priorRatedGames: number | null,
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
): Promise<ReportScanResult> {
    let worker: Worker | null = null
    let pool: ReviewWorkerPool | null = null
    let openings: Awaited<ReturnType<typeof fetchReportOpenings>> | null = null
    const skippedList: SkippedReportGame[] = []
    let cachedHits = 0

    async function ensureEngine() {
        if (worker) return

        callbacks.onStage?.("starting")
        callbacks.onMessage?.("Loading the analysis engine…")

        const created = createReportEngine()
        worker = created
        callbacks.onWorker?.(created)

        try {
            const settings = getEngineSettings()
            const cores = navigator.hardwareConcurrency ?? 1
            // Report scans may use a few more threads than a live review.
            const threads = Math.max(1, Math.min(cores, settings.isMobile ? 3 : 4))
            await withTimeout(prepareStockfish(created, threads, settings.hash, signal), ENGINE_TIMEOUT, signal)

            if (signal.aborted) throw new ReportError("Report cancelled.")

            // Searches inside each game run across the same worker pool as the
            // single-game review, so a scan uses every available core.
            // Report scans run many tiny searches. Separate single-threaded
            // workers run several positions at once and keep the scan fast.
            const createdPool = await withTimeout(createReviewPool(created, settings, signal, settings.isMobile ? 3 : 4, true), ENGINE_TIMEOUT, signal)
            pool = createdPool

            if (signal.aborted) {
                createdPool.close()
                throw new ReportError("Report cancelled.")
            }

            openings = await fetchReportOpenings(signal)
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

        const fetched = await fetchReportGames(player, range, signal, callbacks.onMessage, rangeWindow ?? undefined)

        if (!fetched.games.length) {
            return { games: [], skipped: 0, skippedDetails: [], archives: fetched.archives, priorRatedGames: null }
        }

        // Account game count lets the FIDE chart keep the same K-factor
        // across different report ranges.
        const priorRatedGames = await fetchReportPriorRatedGames(player, signal)
        if (signal.aborted) throw new ReportError("Report cancelled.")

        const total = fetched.games.length
        const analyzed: ReportGame[] = []
        // Batch scans use a light node budget and skip review-only work so
        // a report can cover many games quickly.
        const scanOptions = {
            fullNodes: reportNodeBudgetForDepth(depth),
            bookNodes: reportBookNodeBudgetForDepth(depth),
            lite: true,
            reuseEngine: true,
        }
        let lastPercent = -1
        const reportProgress = (value: number) => {
            const percent = Math.min(99, Math.round(value))
            if (percent === lastPercent) return
            lastPercent = percent
            callbacks.onProgress?.(percent)
        }

        callbacks.onStage?.("analyzing")
        callbacks.onMessage?.("Analyzing games…")

        for (let i = 0; i < fetched.games.length; i++) {
            if (signal.aborted) throw new ReportError("Report cancelled.")

            const game = fetched.games[i]
            const opponent = game.white.username.toLowerCase() === player.toLowerCase() ? game.black.username : game.white.username
            callbacks.onCurrentGame?.({
                index: i + 1,
                total,
                opponent,
                endTime: game.end_time * 1000,
            })

            try {
                const cached = await getCachedReportGame(game.url, depth)
                if (signal.aborted) throw new ReportError("Report cancelled.")

                if (cached) {
                    analyzed.push(cached)
                    cachedHits++
                    callbacks.onCachedCount?.(cachedHits)
                    reportProgress(((i + 1) / total) * 100)
                    continue
                }

                await ensureEngine()

                const activeWorker = worker as Worker | null
                const book = openings as Awaited<ReturnType<typeof fetchReportOpenings>> | null
                const activePool = pool as ReviewWorkerPool | null
                if (!activeWorker || !book || !activePool) throw new EngineStartError("The analysis engine did not start. Reload the page and try again.")

                const result = await analyzeReportGameCached(
                    activePool.workers,
                    game,
                    player,
                    depth,
                    book,
                    signal,
                    gameProgress => {
                        reportProgress(((i + Math.min(gameProgress, 100) / 100) / total) * 100)
                    },
                    scanOptions
                )

                analyzed.push(result.game)
                if (result.cached) {
                    cachedHits++
                    callbacks.onCachedCount?.(cachedHits)
                }
            } catch (gameError) {
                if (signal.aborted) throw gameError
                // An engine that cannot start stops the whole scan. Skipping
                // every game in turn would hide the real reason.
                if (gameError instanceof EngineStartError) throw gameError
                skippedList.push({
                    url: game.url,
                    opponent,
                    reason: skipReason(gameError),
                })
            }
        }

        if (!analyzed.length) {
            if (skippedList.length > 0) {
                throw new ReportError(`None of the games in this range could be analyzed. First skipped game: ${skippedList[0].reason}`)
            }
            throw new ReportError(rangeWindow
                ? `None of the games in ${rangeWindow.label ?? "this selection"} could be analyzed. Try another day or week.`
                : "None of the games in this range could be analyzed. Try a different range or player.")
        }

        return {
            games: analyzed,
            skipped: skippedList.length,
            skippedDetails: skippedList,
            archives: fetched.archives,
            priorRatedGames,
        }
    } finally {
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
