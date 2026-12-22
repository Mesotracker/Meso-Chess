// Skill index for the player report.
// Formula: (log10((elo * wins * meanAccuracy)^2 * greatMoves * brilliants) - 7) * 6.
// The offset and multiplier keep casual and club games low on the scale, while
// many great moves and brilliants still let strong players reach the top bands.
// Great moves and brilliants are inside log10 but outside the square.
// meanAccuracy is a fraction from 0 to 1 (80% = 0.8). Losses add no wins and
// no penalty to the formula; they only enter the Elo median and accuracy.
// Elo, wins and mean accuracy use the last SKILL_WINDOW_DAYS days. Great moves
// and brilliants use the shorter last SKILL_BONUS_WINDOW_DAYS days. The index
// is recalculated for every day, so old games drop out instead of compounding.
// Many games add wins, great moves and brilliants, so the result is held under
// the level that the median game Elo supports. A low-rated player who plays a
// lot cannot reach a title band above their play. The cap compresses the raw
// score smoothly instead of clamping it to one value, so the trend keeps moving
// on every day with a scored game.
// The graph has one point for each day with a scored game. Rest days and days
// with a score of 0 are left out, so breaks do not drop the graph to 0 and the
// curve never holds a flat line across empty days.

export interface SkillLevelBand {
    id: string,
    label: string,
    shortLabel: string,
    min: number,
    max: number,
    color: string,
    description: string,
}

// The formula outputs roughly 0-80. Band boundaries are calibrated for report
// windows: a casual or intermediate month lands around Beginner to Intermediate,
// a solid club month reaches Advanced, and strong players with many great moves
// and brilliants reach CM and above.
export const SKILL_LEVEL_BANDS: SkillLevelBand[] = [
    { id: "novice", label: "Novice", shortLabel: "Novice", min: 0, max: 10, color: "#9aa0a6", description: "Knows the rules, but misses simple threats and leaves pieces undefended." },
    { id: "beginner", label: "Beginner", shortLabel: "Beginner", min: 10, max: 20, color: "#5aa9e6", description: "Finds simple tactics and mates. Play still breaks down under pressure." },
    { id: "intermediate", label: "Intermediate", shortLabel: "Intermediate", min: 20, max: 30, color: "#5cc98b", description: "Solid tactics and short plans with fewer one-move errors." },
    { id: "advanced", label: "Advanced", shortLabel: "Advanced", min: 30, max: 40, color: "#a3d64f", description: "Strong tactics, good endings and steady accuracy across games." },
    { id: "cm", label: "Candidate Master (CM)", shortLabel: "CM", min: 40, max: 50, color: "#f2c94c", description: "Tournament strength with accurate play and regular great moves or brilliants." },
    { id: "im", label: "International Master (IM)", shortLabel: "IM", min: 50, max: 60, color: "#f2994a", description: "Very strong play with deep calculation and sharp, rare brilliants." },
    { id: "gm", label: "Grandmaster (GM)", shortLabel: "GM", min: 60, max: 70, color: "#ef5a5a", description: "Elite level: high Elo, high accuracy and many great and brilliant moves." },
    { id: "super-gm", label: "Super Grandmaster", shortLabel: "Super GM", min: 70, max: 80, color: "#c084fc", description: "World-class, near-perfect play with outstanding brilliance." },
]

export const SKILL_DAILY_MIN_DAYS = 5
export const SKILL_WINDOW_DAYS = 30
export const SKILL_BONUS_WINDOW_DAYS = 3

export const SKILL_INDEX_FORMULA = "log10((Elo × wins × mean accuracy)² × great moves × brilliants)"
export const SKILL_INDEX_FORMULA_TEXT = `(${SKILL_INDEX_FORMULA} − 7) × 6`

export interface SkillInputs {
    elo: number,
    wins: number,
    // Mean accuracy as a fraction from 0 to 1 (80% = 0.8).
    meanAccuracy: number,
    greatMoves: number,
    brilliants: number,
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

export interface SkillPoint {
    dayKey: string,
    dayStart: number,
    time: number,
    index: number,
    level: SkillLevelBand,
    games: number,
    gamesThatDay: number,
    wins: number,
    elo: number,
    meanAccuracy: number,
    greatMoves: number,
    brilliants: number,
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

// Highest index allowed by the median game Elo. Each band needs a level of
// play that matches its chess title. The values are the next band's bottom, so
// the cap keeps the index inside the band that the Elo supports.
function eloIndexCeiling(elo: number) {
    if (elo >= 2700) return 80
    if (elo >= 2400) return 70
    if (elo >= 2300) return 60
    if (elo >= 2100) return 50
    if (elo >= 1500) return 40
    if (elo >= 1200) return 30
    if (elo >= 900) return 20
    return 10
}

export function computeSkillIndex(inputs: SkillInputs) {
    const { elo, wins, meanAccuracy, greatMoves, brilliants } = inputs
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

    return cappedSkillIndex(raw, elo)
}

// Hold the raw score under the top of the band that the Elo supports. Stop
// just below the next band so the level never passes the Elo cap. Above a
// knee, compress the excess toward the limit with a long tail, so a high-volume
// player who sits over the cap still shows daily movement instead of one flat
// clamped value.
function cappedSkillIndex(raw: number, elo: number) {
    if (raw <= 0) return 0

    const limit = eloIndexCeiling(elo) - 0.1
    const headroom = Math.min(limit * 0.6, 10)
    const knee = limit - headroom

    if (raw <= knee) return raw

    const compressed = limit - headroom * Math.exp(-(raw - knee) / 30)
    return Math.max(0, Math.min(compressed, limit))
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
    greatMoves: number,
    brilliants: number,
}

function createWindowState(): WindowSkillState {
    return { elos: [], games: 0, wins: 0, accuracyWeighted: 0, ratedMoves: 0, greatMoves: 0, brilliants: 0 }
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
    state.greatMoves = Math.max(0, state.greatMoves - (game.moveCounts.great ?? 0))
    state.brilliants = Math.max(0, state.brilliants - game.brilliants.total)
}

function skillInputs(state: WindowSkillState): SkillInputs {
    const percent = state.ratedMoves > 0 ? state.accuracyWeighted / state.ratedMoves : 0

    return {
        elo: medianElo(state.elos),
        wins: state.wins,
        meanAccuracy: Math.min(1, Math.max(0, percent / 100)),
        greatMoves: state.greatMoves,
        brilliants: state.brilliants,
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

// One point per calendar day from the first rated game to the last. Each point
// is recalculated from the rated games in the rolling windows that end on that
// day: Elo, wins and accuracy from the last SKILL_WINDOW_DAYS days; great moves
// and brilliants from the last SKILL_BONUS_WINDOW_DAYS days.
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
        const index = computeSkillIndex(inputs)

        points.push({
            dayKey: `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`,
            dayStart,
            time: dayStart,
            gamesThatDay,
            games: state.games,
            index,
            level: getSkillLevelBand(index),
            ...inputs,
        })
    }

    return points
}

// A break empties the 3-day bonus window, and a day without a scored game or
// with a score of 0 would make the graph plunge and jump back. The graph uses
// only scored days, and the smooth curve joins them directly.
function scoredSkillPoints(points: SkillPoint[]) {
    return points.filter(point => point.gamesThatDay > 0 && point.index > 0)
}

// Scored skill points for the graph: one point for each day with a rated game
// and a score above 0. Rest days are left out, so there is no held flat line.
export function buildSkillHistory(games: SkillGameInput[]): SkillPoint[] {
    return scoredSkillPoints(buildSkillDailyHistory(games))
}

export function buildSkillSummary(games: SkillGameInput[]): ReportSkillSummary {
    const allDays = buildSkillDailyHistory(games)
    // Keep the graph on scored days, so a break or a day without bonus moves
    // does not drop the graph to 0.
    const scored = scoredSkillPoints(allDays)
    const history = scored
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
            ? { elo: last.elo, wins: last.wins, meanAccuracy: last.meanAccuracy, greatMoves: last.greatMoves, brilliants: last.brilliants }
            : { elo: 0, wins: 0, meanAccuracy: 0, greatMoves: 0, brilliants: 0 },
        games: last?.games ?? 0,
        history,
        daily: allDays.length >= SKILL_DAILY_MIN_DAYS ? allDays : [],
    }
}
