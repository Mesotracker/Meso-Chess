// Skill index for the player report.
// Formula: (log10((elo * wins * meanAccuracy)^2 * greatMoves * brilliants) - 7) * 6.
// The offset and multiplier keep casual and club games low on the scale, while
// many great moves and brilliants still let strong players reach the top bands.
// Great moves and brilliants are inside log10 but outside the square.
// meanAccuracy is a fraction from 0 to 1 (80% = 0.8).
// Win rate, great moves and brilliants are rates per rated game, so a day with
// few games can score as high as a busy day with the same quality. Each rate is
// scaled to SKILL_REFERENCE_GAMES before it goes in the formula, and small
// samples blend toward a typical starting rate, so a low activity day or a
// rare-move gap does not drop the score to 0.
// The wins input also counts win volume: each win in the window adds a bonus
// that grows with the square root of the win count, so a few good wins still
// count when the win rate is low.
// Elo, win rate with the win volume bonus, and mean accuracy use the last
// SKILL_WINDOW_DAYS days. Great
// moves and brilliants use the shorter last SKILL_BONUS_WINDOW_DAYS days. The
// index is recalculated for every day, so old games drop out instead of
// compounding. Every input counts directly in the formula. The score is not
// held under an Elo cap, so the trend keeps moving on every day with a game.
// To prevent heavy swings, the plotted index can move by at most
// SKILL_MAX_PLAY_DAY_SWING points from one play day to the next. Rest days
// keep the last plotted value. The graph has one point for each day with a
// rated game. Rest days have no point, so the curve joins the play days.

export interface SkillLevelBand {
    id: string,
    label: string,
    shortLabel: string,
    min: number,
    max: number,
    color: string,
    description: string,
}

// The formula outputs roughly 0-85. Edges are tuned to real chess levels:
// Novice is new players, Beginner to Intermediate is casual and club play,
// Advanced starts at 35 for strong club play, and the title bands tighten a
// little above it because each step is harder to show across many games.
// Every band keeps its own block: Advanced starts at 35, and Super GM runs
// from 73 to 85.
export const SKILL_LEVEL_BANDS: SkillLevelBand[] = [
    { id: "novice", label: "Novice", shortLabel: "Novice", min: 0, max: 15, color: "#9aa0a6", description: "Knows the rules, but misses simple threats and leaves pieces undefended." },
    { id: "beginner", label: "Beginner", shortLabel: "Beginner", min: 15, max: 25, color: "#5aa9e6", description: "Finds simple tactics and mates. Play still breaks down under pressure." },
    { id: "intermediate", label: "Intermediate", shortLabel: "Intermediate", min: 25, max: 35, color: "#5cc98b", description: "Solid tactics and short plans with fewer one-move errors." },
    { id: "advanced", label: "Advanced", shortLabel: "Advanced", min: 35, max: 46, color: "#a3d64f", description: "Strong tactics, good endings and steady accuracy across games." },
    { id: "cm", label: "Candidate Master (CM)", shortLabel: "CM", min: 46, max: 55, color: "#f2c94c", description: "Tournament strength with accurate play and regular great moves or brilliants." },
    { id: "im", label: "International Master (IM)", shortLabel: "IM", min: 55, max: 64, color: "#f2994a", description: "Very strong play with deep calculation and sharp, rare brilliants." },
    { id: "gm", label: "Grandmaster (GM)", shortLabel: "GM", min: 64, max: 73, color: "#ef5a5a", description: "Elite level: high Elo, high accuracy and many great and brilliant moves." },
    { id: "super-gm", label: "Super Grandmaster", shortLabel: "Super GM", min: 73, max: 85, color: "#c084fc", description: "World-class, near-perfect play with outstanding brilliance." },
]

export const SKILL_DAILY_MIN_DAYS = 5
export const SKILL_WINDOW_DAYS = 30
export const SKILL_BONUS_WINDOW_DAYS = 3
// Largest change in the plotted skill index from one play day to the next.
export const SKILL_MAX_PLAY_DAY_SWING = 4

// Wins, great moves and brilliants are rates per game. The formula multiplies
// them by this reference sample so the index keeps the same 0-85 scale.
export const SKILL_REFERENCE_GAMES = 75

// Small samples blend with these starting rates, so a day with one game or a
// window with no rare move still gets a score instead of 0.
export const SKILL_WIN_PRIOR_RATE = 0.5
export const SKILL_WIN_PRIOR_GAMES = 10
export const SKILL_GREAT_PRIOR_RATE = 0.25
export const SKILL_GREAT_PRIOR_GAMES = 6
export const SKILL_BRILLIANT_PRIOR_RATE = 0.02
export const SKILL_BRILLIANT_PRIOR_GAMES = 6

// Win volume bonus: SKILL_WIN_VOLUME_WEIGHT * sqrt(wins in the window).
export const SKILL_WIN_VOLUME_WEIGHT = 4

export const SKILL_INDEX_FORMULA = "log10((Elo × wins × mean accuracy)² × great moves × brilliants)"
export const SKILL_INDEX_FORMULA_TEXT = `(${SKILL_INDEX_FORMULA} − 7) × 6`

export interface SkillInputs {
    elo: number,
    // Wins divided by rated games in the last SKILL_WINDOW_DAYS days, smoothed.
    winRate: number,
    // Wins in the last SKILL_WINDOW_DAYS days, used for the volume bonus.
    winVolume: number,
    // Mean accuracy as a fraction from 0 to 1 (80% = 0.8).
    meanAccuracy: number,
    // Great moves per rated game in the last SKILL_BONUS_WINDOW_DAYS days, smoothed.
    greatRate: number,
    // Brilliants per rated game in the last SKILL_BONUS_WINDOW_DAYS days, smoothed.
    brilliantRate: number,
}

// Shape of a report game that the skill index needs. Kept structural so this
// module does not depend on the report module at runtime.
export interface SkillGameInput {
    endTime: number,
    result: "win" | "loss" | "draw",
    accuracy: number | null,
    elo: number | null,
    ratedMoves: number,
    moveCounts: { great?: number },
    brilliants: { total: number },
}

// Result of an earlier game in the skill lookback window. Only the result and
// time are needed, so these games are never analyzed by the engine.
export interface SkillLookbackGame {
    endTime: number,
    result: "win" | "loss" | "draw",
}

export interface SkillPoint {
    dayKey: string,
    dayStart: number,
    time: number,
    index: number,
    level: SkillLevelBand,
    // Rated games in the last SKILL_WINDOW_DAYS days.
    games: number,
    gamesThatDay: number,
    // Rated games in the last SKILL_BONUS_WINDOW_DAYS days.
    bonusGames: number,
    // Real totals in the windows, kept for labels and tooltips.
    wins: number,
    greatMoves: number,
    brilliants: number,
    // Formula inputs (smoothed rates) for this day.
    elo: number,
    meanAccuracy: number,
    winRate: number,
    winVolume: number,
    greatRate: number,
    brilliantRate: number,
}

export type SkillDailyPoint = SkillPoint

export interface ReportSkillSummary {
    index: number,
    level: SkillLevelBand,
    inputs: SkillInputs,
    games: number,
    history: SkillPoint[],
    daily: SkillPoint[],
}

function smoothedRate(count: number, games: number, priorRate: number, priorGames: number) {
    return (count + priorRate * priorGames) / (games + priorGames)
}

export function winVolumeBonus(wins: number) {
    return SKILL_WIN_VOLUME_WEIGHT * Math.sqrt(Math.max(0, wins))
}

export function computeSkillIndex(inputs: SkillInputs) {
    const { elo, winRate, winVolume, meanAccuracy, greatRate, brilliantRate } = inputs
    // Scale the rates to the reference sample so the number of games in the
    // window does not change the scale of the formula. The wins input also gets
    // a volume bonus, so a few good wins count even when the win rate is low.
    const wins = winRate * SKILL_REFERENCE_GAMES + winVolumeBonus(winVolume)
    const greatMoves = greatRate * SKILL_REFERENCE_GAMES
    const brilliants = brilliantRate * SKILL_REFERENCE_GAMES
    const values = [elo, wins, meanAccuracy, greatMoves, brilliants]

    if (!values.every(value => Number.isFinite(value))) return 0
    if (elo <= 0 || wins <= 0 || meanAccuracy <= 0 || greatMoves <= 0 || brilliants <= 0) return 0

    const product = elo * wins * meanAccuracy
    if (!Number.isFinite(product) || product <= 0) return 0

    // log10((product)^2 * greatMoves * brilliants), split into logs so the
    // product cannot overflow. Great moves and brilliants sit inside log10
    // but outside the square.
    const logTerm = 2 * Math.log10(product) + Math.log10(greatMoves) + Math.log10(brilliants)
    const raw = (logTerm - 7) * 6
    if (!Number.isFinite(raw)) return 0

    return Math.max(0, raw)
}

export function getSkillLevelBand(index: number): SkillLevelBand {
    const safe = Number.isFinite(index) ? Math.max(0, index) : 0
    return SKILL_LEVEL_BANDS.find(band => safe < band.max) ?? SKILL_LEVEL_BANDS[SKILL_LEVEL_BANDS.length - 1]
}

export interface SkillMeterReading {
    band: SkillLevelBand,
    bandIndex: number,
    withinBand: number,
    fraction: number,
}

// The meter gives every level an equal arc segment. The pointer moves inside
// the current level by how far the index is between its lower and upper bound.
export function getSkillMeterReading(index: number): SkillMeterReading {
    const safe = Number.isFinite(index) ? Math.max(0, index) : 0
    let bandIndex = SKILL_LEVEL_BANDS.findIndex(band => safe < band.max)
    if (bandIndex === -1) bandIndex = SKILL_LEVEL_BANDS.length - 1

    const band = SKILL_LEVEL_BANDS[bandIndex]
    const withinBand = Math.min(1, Math.max(0, (safe - band.min) / Math.max(1, band.max - band.min)))
    const fraction = (bandIndex + withinBand) / SKILL_LEVEL_BANDS.length

    return { band, bandIndex, withinBand, fraction }
}

export function formatSkillIndex(index: number) {
    if (!Number.isFinite(index)) return "0"
    if (Math.abs(index) >= 100) return Math.round(index).toLocaleString("en-US")
    return (Math.round(index * 10) / 10).toLocaleString("en-US", { maximumFractionDigits: 1 })
}

export function formatSkillAxis(value: number) {
    if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`
    if (value >= 10_000) return `${Math.round(value / 1000)}k`
    if (value >= 1000) return `${(value / 1000).toFixed(1)}k`
    return `${Math.round(value)}`
}

export function getSkillBandRangeLabel(bandIndex: number) {
    const band = SKILL_LEVEL_BANDS[bandIndex]
    if (!band) return ""
    const next = SKILL_LEVEL_BANDS[bandIndex + 1]
    return next ? `${formatSkillIndex(band.min)}–${formatSkillIndex(next.min - 1)}` : `${formatSkillIndex(band.min)}+`
}

interface WindowSkillState {
    elos: number[],
    games: number,
    wins: number,
    accuracyWeighted: number,
    ratedMoves: number,
    bonusGames: number,
    greatMoves: number,
    brilliants: number,
}

function createWindowState(): WindowSkillState {
    return { elos: [], games: 0, wins: 0, accuracyWeighted: 0, ratedMoves: 0, bonusGames: 0, greatMoves: 0, brilliants: 0 }
}

function insertSorted(values: number[], value: number) {
    let low = 0
    let high = values.length

    while (low < high) {
        const middle = (low + high) >> 1
        if (values[middle] <= value) low = middle + 1
        else high = middle
    }

    values.splice(low, 0, value)
}

function removeSorted(values: number[], value: number) {
    let low = 0
    let high = values.length

    while (low < high) {
        const middle = (low + high) >> 1
        if (values[middle] < value) low = middle + 1
        else high = middle
    }

    if (values[low] === value) values.splice(low, 1)
}

function medianElo(values: number[]) {
    if (!values.length) return 0
    const middle = Math.floor(values.length / 2)
    const median = values.length % 2 === 1 ? values[middle] : (values[middle - 1] + values[middle]) / 2
    return Math.round(median / 25) * 25
}

function addSkillGame(state: WindowSkillState, game: SkillGameInput) {
    insertSorted(state.elos, game.elo as number)
    state.games++
    state.bonusGames++
    if (game.result === "win") state.wins++
    state.accuracyWeighted += (game.accuracy as number) * game.ratedMoves
    state.ratedMoves += game.ratedMoves
    state.greatMoves += game.moveCounts.great ?? 0
    state.brilliants += game.brilliants.total
}

// Elo, wins and accuracy leave after SKILL_WINDOW_DAYS. Great moves and
// brilliants are removed separately after SKILL_BONUS_WINDOW_DAYS.
function removeBaseSkillGame(state: WindowSkillState, game: SkillGameInput) {
    removeSorted(state.elos, game.elo as number)
    state.games = Math.max(0, state.games - 1)
    if (game.result === "win") state.wins = Math.max(0, state.wins - 1)
    state.accuracyWeighted -= (game.accuracy as number) * game.ratedMoves
    state.ratedMoves = Math.max(0, state.ratedMoves - game.ratedMoves)

    if (state.ratedMoves === 0) state.accuracyWeighted = 0
    if (state.accuracyWeighted < 0 && state.accuracyWeighted > -1e-6) state.accuracyWeighted = 0
}

function removeBonusSkillGame(state: WindowSkillState, game: SkillGameInput) {
    state.bonusGames = Math.max(0, state.bonusGames - 1)
    state.greatMoves = Math.max(0, state.greatMoves - (game.moveCounts.great ?? 0))
    state.brilliants = Math.max(0, state.brilliants - game.brilliants.total)
}

function skillInputs(state: WindowSkillState): SkillInputs {
    const percent = state.ratedMoves > 0 ? state.accuracyWeighted / state.ratedMoves : 0

    return {
        elo: medianElo(state.elos),
        winRate: smoothedRate(state.wins, state.games, SKILL_WIN_PRIOR_RATE, SKILL_WIN_PRIOR_GAMES),
        winVolume: state.wins,
        meanAccuracy: Math.min(1, Math.max(0, percent / 100)),
        greatRate: smoothedRate(state.greatMoves, state.bonusGames, SKILL_GREAT_PRIOR_RATE, SKILL_GREAT_PRIOR_GAMES),
        brilliantRate: smoothedRate(state.brilliants, state.bonusGames, SKILL_BRILLIANT_PRIOR_RATE, SKILL_BRILLIANT_PRIOR_GAMES),
    }
}

function ratedSkillGames<T extends SkillGameInput>(games: T[]) {
    return games
        .filter(game => game.accuracy !== null && game.elo !== null)
        .slice()
        .sort((a, b) => a.endTime - b.endTime)
}

function pad2(value: number) {
    return `${value}`.padStart(2, "0")
}

// Pull a play-day index toward the last plotted index so one session cannot
// move the graph by more than SKILL_MAX_PLAY_DAY_SWING points.
function capSkillSwing(previous: number, next: number) {
    return Math.min(previous + SKILL_MAX_PLAY_DAY_SWING, Math.max(previous - SKILL_MAX_PLAY_DAY_SWING, next))
}

// One point per calendar day from the first rated game to the last. Each point
// is recalculated from the rated games in the rolling windows that end on that
// day: Elo, win rate and accuracy from the last SKILL_WINDOW_DAYS days; great
// moves and brilliants from the last SKILL_BONUS_WINDOW_DAYS days. Raw inputs
// stay unchanged. On a play day the plotted index can move by at most
// SKILL_MAX_PLAY_DAY_SWING points from the last plotted index. Rest days keep
// the last plotted index.
export function buildSkillDailyHistory(games: SkillGameInput[]): SkillPoint[] {
    const rated = ratedSkillGames(games)
    if (!rated.length) return []

    const first = new Date(rated[0].endTime)
    const last = new Date(rated[rated.length - 1].endTime)
    const start = new Date(first.getFullYear(), first.getMonth(), first.getDate())
    const end = new Date(last.getFullYear(), last.getMonth(), last.getDate()).getTime()
    const state = createWindowState()
    const points: SkillPoint[] = []
    let addIndex = 0
    let removeIndex = 0
    let bonusRemoveIndex = 0
    let lastPlottedIndex: number | null = null

    for (const date = new Date(start); date.getTime() <= end; date.setDate(date.getDate() + 1)) {
        const dayStart = date.getTime()
        const dayEnd = new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1).getTime()
        const windowStart = new Date(date.getFullYear(), date.getMonth(), date.getDate() - (SKILL_WINDOW_DAYS - 1)).getTime()
        const bonusWindowStart = new Date(date.getFullYear(), date.getMonth(), date.getDate() - (SKILL_BONUS_WINDOW_DAYS - 1)).getTime()
        let gamesThatDay = 0

        while (addIndex < rated.length) {
            const game = rated[addIndex]
            if (!game || game.endTime >= dayEnd) break
            addSkillGame(state, game)
            if (game.endTime >= dayStart) gamesThatDay++
            addIndex++
        }

        while (removeIndex < addIndex) {
            const game = rated[removeIndex]
            if (!game || game.endTime >= windowStart) break
            removeBaseSkillGame(state, game)
            removeIndex++
        }

        while (bonusRemoveIndex < addIndex) {
            const game = rated[bonusRemoveIndex]
            if (!game || game.endTime >= bonusWindowStart) break
            removeBonusSkillGame(state, game)
            bonusRemoveIndex++
        }

        const inputs = skillInputs(state)
        const rawIndex = computeSkillIndex(inputs)
        let index = rawIndex
        if (gamesThatDay > 0) {
            index = lastPlottedIndex === null ? rawIndex : capSkillSwing(lastPlottedIndex, rawIndex)
            lastPlottedIndex = index
        } else if (lastPlottedIndex !== null) {
            index = lastPlottedIndex
        }

        points.push({
            dayKey: `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`,
            dayStart,
            time: dayStart,
            gamesThatDay,
            games: state.games,
            bonusGames: state.bonusGames,
            wins: state.wins,
            greatMoves: state.greatMoves,
            brilliants: state.brilliants,
            index,
            level: getSkillLevelBand(index),
            ...inputs,
        })
    }

    return points
}

// Days with rated games but no score are left out of the meter. This is rare
// with smoothed rates, but keeps the meter away from a 0 on a weak sample.
function scoredSkillPoints(points: SkillPoint[]) {
    return points.filter(point => point.gamesThatDay > 0 && point.index > 0)
}

// Every day with at least one rated game. Rest days get no point, so the graph
// spans them on the time axis.
function activeSkillPoints(points: SkillPoint[]) {
    return points.filter(point => point.gamesThatDay > 0)
}

// Daily skill points for the graph: one point for each day with rated games.
export function buildSkillHistory(games: SkillGameInput[]): SkillPoint[] {
    return activeSkillPoints(buildSkillDailyHistory(games))
}

// One-day reports do not analyze the earlier games in the 30-day window.
// Instead the analyzed day is the sample: Elo and mean accuracy stay the same,
// win rate counts the real results of the lookback games plus the day, and
// great moves and brilliants assume the earlier games in the bonus window had
// the same rates as the day.
export function buildEstimatedSkillSummary(games: SkillGameInput[], lookback: SkillLookbackGame[]): ReportSkillSummary {
    const rated = ratedSkillGames(games)
    if (!rated.length) return buildSkillSummary(games)

    const latest = rated[rated.length - 1]
    const latestDate = new Date(latest.endTime)
    const dayStart = new Date(latestDate.getFullYear(), latestDate.getMonth(), latestDate.getDate()).getTime()
    const windowStart = new Date(latestDate.getFullYear(), latestDate.getMonth(), latestDate.getDate() - (SKILL_WINDOW_DAYS - 1)).getTime()
    const bonusWindowStart = new Date(latestDate.getFullYear(), latestDate.getMonth(), latestDate.getDate() - (SKILL_BONUS_WINDOW_DAYS - 1)).getTime()

    const dayState = createWindowState()
    for (const game of rated) addSkillGame(dayState, game)
    const dayInputs = skillInputs(dayState)

    const earlier = lookback.filter(game => game.endTime < dayStart)
    const windowGames = earlier.filter(game => game.endTime >= windowStart)
    const bonusLookback = earlier.filter(game => game.endTime >= bonusWindowStart)
    const wins = dayState.wins + windowGames.filter(game => game.result === "win").length
    const baseGames = rated.length + windowGames.length
    const bonusGames = rated.length + bonusLookback.length
    const greatMoves = dayInputs.greatRate * bonusGames
    const brilliants = dayInputs.brilliantRate * bonusGames
    const inputs: SkillInputs = {
        elo: dayInputs.elo,
        winRate: smoothedRate(wins, baseGames, SKILL_WIN_PRIOR_RATE, SKILL_WIN_PRIOR_GAMES),
        winVolume: wins,
        meanAccuracy: dayInputs.meanAccuracy,
        greatRate: smoothedRate(greatMoves, bonusGames, SKILL_GREAT_PRIOR_RATE, SKILL_GREAT_PRIOR_GAMES),
        brilliantRate: smoothedRate(brilliants, bonusGames, SKILL_BRILLIANT_PRIOR_RATE, SKILL_BRILLIANT_PRIOR_GAMES),
    }
    const index = computeSkillIndex(inputs)
    const level = getSkillLevelBand(index)
    const dayKey = `${latestDate.getFullYear()}-${pad2(latestDate.getMonth() + 1)}-${pad2(latestDate.getDate())}`
    const point: SkillPoint = {
        dayKey,
        dayStart,
        time: dayStart,
        index,
        level,
        games: baseGames,
        gamesThatDay: rated.length,
        bonusGames,
        wins,
        greatMoves: Math.round(greatMoves),
        brilliants: Math.round(brilliants),
        elo: inputs.elo,
        meanAccuracy: inputs.meanAccuracy,
        winRate: inputs.winRate,
        winVolume: inputs.winVolume,
        greatRate: inputs.greatRate,
        brilliantRate: inputs.brilliantRate,
    }

    return {
        index,
        level,
        inputs,
        games: baseGames,
        history: index > 0 ? [point] : [],
        daily: [],
    }
}

export function buildSkillSummary(games: SkillGameInput[]): ReportSkillSummary {
    const allDays = buildSkillDailyHistory(games)
    const active = activeSkillPoints(allDays)
    // The meter stays on scored days, so a weak sample does not drop the shown
    // index to 0. The graph shows every day with rated games.
    const scored = scoredSkillPoints(allDays)
    const latest = allDays[allDays.length - 1]
    // The current index uses the newest scored day inside the last
    // SKILL_WINDOW_DAYS days. A scored day older than that is stale, and this
    // keeps the meter the same when a report loads only part of the history.
    const latestDate = latest ? new Date(latest.dayStart) : null
    const recentStart = latestDate
        ? new Date(latestDate.getFullYear(), latestDate.getMonth(), latestDate.getDate() - (SKILL_WINDOW_DAYS - 1)).getTime()
        : 0
    const recent = scored.filter(point => point.dayStart >= recentStart)
    const last = recent[recent.length - 1] ?? latest
    const index = last?.index ?? 0

    return {
        index,
        level: getSkillLevelBand(index),
        inputs: last
            ? { elo: last.elo, winRate: last.winRate, winVolume: last.winVolume, meanAccuracy: last.meanAccuracy, greatRate: last.greatRate, brilliantRate: last.brilliantRate }
            : { elo: 0, winRate: 0, winVolume: 0, meanAccuracy: 0, greatRate: 0, brilliantRate: 0 },
        games: last?.games ?? 0,
        history: active,
        daily: allDays.length >= SKILL_DAILY_MIN_DAYS ? allDays : [],
    }
}
