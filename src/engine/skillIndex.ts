// Skill index for the player report. The formula is fixed by the product
// request: ((ln((elo * wins * meanAccuracy)^2) * greatMoves * brilliants) - 4) * 5.
// It is built from totals over the scanned games. Losses do not subtract wins
// or bonus moves; they only enter the rolling Elo and accuracy averages.

export interface SkillLevelBand {
    id: string,
    label: string,
    shortLabel: string,
    min: number,
    max: number,
    color: string,
    description: string,
}

// Band boundaries are calibrated for report scans: a normal week of club play
// with a few great moves and a brilliant lands around Intermediate/Advanced.
export const SKILL_LEVEL_BANDS: SkillLevelBand[] = [
    { id: "novice", label: "Novice", shortLabel: "Novice", min: 0, max: 250, color: "#9aa0a6", description: "Knows the rules, but misses simple threats and leaves pieces undefended." },
    { id: "beginner", label: "Beginner", shortLabel: "Beginner", min: 250, max: 1000, color: "#5aa9e6", description: "Finds simple tactics and mates. Play still breaks down under pressure." },
    { id: "intermediate", label: "Intermediate", shortLabel: "Intermediate", min: 1000, max: 3000, color: "#5cc98b", description: "Solid tactics and short plans with fewer one-move errors." },
    { id: "advanced", label: "Advanced", shortLabel: "Advanced", min: 3000, max: 8000, color: "#a3d64f", description: "Strong tactics, good endings and steady accuracy across games." },
    { id: "cm", label: "Candidate Master (CM)", shortLabel: "CM", min: 8000, max: 20000, color: "#f2c94c", description: "Tournament strength with accurate play and regular great moves or brilliants." },
    { id: "im", label: "International Master (IM)", shortLabel: "IM", min: 20000, max: 50000, color: "#f2994a", description: "Very strong play with deep calculation and sharp, rare brilliants." },
    { id: "gm", label: "Grandmaster (GM)", shortLabel: "GM", min: 50000, max: 120000, color: "#ef5a5a", description: "Elite level: high Elo, high accuracy and many great and brilliant moves." },
    { id: "super-gm", label: "Super Grandmaster", shortLabel: "Super GM", min: 120000, max: 300000, color: "#c084fc", description: "World-class, near-perfect play with outstanding brilliance." },
]

export const SKILL_DAILY_MIN_DAYS = 5

export const SKILL_INDEX_FORMULA = "ln((Elo × wins × mean accuracy)²) × great moves × brilliants"
export const SKILL_INDEX_FORMULA_TEXT = `(${SKILL_INDEX_FORMULA} − 4) × 5`

export interface SkillInputs {
    elo: number,
    wins: number,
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
    opponent: string,
    url: string,
}

export interface SkillPoint {
    time: number,
    index: number,
    level: SkillLevelBand,
    games: number,
    wins: number,
    elo: number,
    meanAccuracy: number,
    greatMoves: number,
    brilliants: number,
    opponent: string,
    url: string,
}

export interface SkillDailyPoint extends SkillPoint {
    dayKey: string,
    dayStart: number,
    gamesThatDay: number,
}

export interface ReportSkillSummary {
    index: number,
    level: SkillLevelBand,
    inputs: SkillInputs,
    games: number,
    history: SkillPoint[],
    daily: SkillDailyPoint[],
}

export function computeSkillIndex(inputs: SkillInputs) {
    const product = inputs.elo * inputs.wins * inputs.meanAccuracy
    const bonus = inputs.greatMoves * inputs.brilliants

    if (!Number.isFinite(product) || product <= 0) return 0
    if (!Number.isFinite(bonus) || bonus <= 0) return 0

    const raw = (Math.log(product * product) * bonus - 4) * 5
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

interface RunningSkill {
    elos: number[],
    games: number,
    wins: number,
    accuracyWeighted: number,
    ratedMoves: number,
    greatMoves: number,
    brilliants: number,
}

function createRunningSkill(): RunningSkill {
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

function medianElo(values: number[]) {
    if (!values.length) return 0
    const middle = Math.floor(values.length / 2)
    const median = values.length % 2 === 1 ? values[middle] : (values[middle - 1] + values[middle]) / 2
    return Math.round(median / 25) * 25
}

function addSkillGame(state: RunningSkill, game: SkillGameInput) {
    insertSorted(state.elos, game.elo ?? 0)
    state.games++
    if (game.result === "win") state.wins++
    state.accuracyWeighted += (game.accuracy ?? 0) * game.ratedMoves
    state.ratedMoves += game.ratedMoves
    state.greatMoves += game.moveCounts.great ?? 0
    state.brilliants += game.brilliants.total
}

function skillInputs(state: RunningSkill): SkillInputs {
    return {
        elo: medianElo(state.elos),
        wins: state.wins,
        meanAccuracy: state.ratedMoves ? state.accuracyWeighted / state.ratedMoves : 0,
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

export function buildSkillHistory(games: SkillGameInput[]): SkillPoint[] {
    const rated = ratedSkillGames(games)
    const state = createRunningSkill()

    return rated.map(game => {
        addSkillGame(state, game)
        const inputs = skillInputs(state)
        const index = computeSkillIndex(inputs)

        return {
            time: game.endTime,
            index,
            level: getSkillLevelBand(index),
            games: state.games,
            ...inputs,
            opponent: game.opponent,
            url: game.url,
        }
    })
}

// One point per calendar day from the first to the last scanned game. The
// index at each point uses all games finished up to the end of that day.
export function buildSkillDailyHistory(games: SkillGameInput[]): SkillDailyPoint[] {
    const rated = ratedSkillGames(games)
    if (!rated.length) return []

    const first = new Date(rated[0].endTime)
    const last = new Date(rated[rated.length - 1].endTime)
    const start = new Date(first.getFullYear(), first.getMonth(), first.getDate())
    const end = new Date(last.getFullYear(), last.getMonth(), last.getDate()).getTime()
    const state = createRunningSkill()
    const points: SkillDailyPoint[] = []
    let cursor = 0

    for (const date = new Date(start); date.getTime() <= end; date.setDate(date.getDate() + 1)) {
        const dayStart = date.getTime()
        const dayEnd = new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1).getTime()
        let gamesThatDay = 0

        while (cursor < rated.length) {
            const game = rated[cursor]
            if (!game || game.endTime >= dayEnd) break
            addSkillGame(state, game)
            cursor++
            gamesThatDay++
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
            opponent: "",
            url: "",
        })
    }

    return points
}

export function buildSkillSummary(games: SkillGameInput[]): ReportSkillSummary {
    const history = buildSkillHistory(games)
    const last = history[history.length - 1]
    const allDays = buildSkillDailyHistory(games)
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
