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

const ENGINE_TIMEOUT = 30000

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

        const settings = getEngineSettings()
        const cores = navigator.hardwareConcurrency ?? 1
        // Report scans may use a few more threads than a live review.
        const threads = Math.max(1, Math.min(cores, settings.isMobile ? 3 : 4))
        await withTimeout(prepareStockfish(created, threads, settings.hash), ENGINE_TIMEOUT)

        if (signal.aborted) throw new ReportError("Report cancelled.")

        // Searches inside each game run across the same worker pool as the
        // single-game review, so a scan uses every available core.
        const createdPool = await createReviewPool(created, settings, signal, settings.isMobile ? 3 : 4)
        pool = createdPool

        if (signal.aborted) {
            createdPool.close()
            throw new ReportError("Report cancelled.")
        }

        openings = await fetchReportOpenings(signal)
        callbacks.onStage?.("analyzing")
        callbacks.onMessage?.("Analyzing games…")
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
                if (!activeWorker || !book || !activePool) throw new ReportError("The analysis engine did not start. Reload the page and try again.")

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
                skippedList.push({
                    url: game.url,
                    opponent,
                    reason: gameError instanceof Error ? gameError.message : "The game could not be read.",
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
