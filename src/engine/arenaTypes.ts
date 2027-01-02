export type ArenaResult = "1-0" | "0-1" | "1/2-1/2"

export interface ArenaMove {
    san: string
    // Milliseconds from the start of the tournament when the move was played.
    t: number
    // Clocks after the move and its increment.
    whiteMs: number
    blackMs: number
}

export interface ArenaGameElo {
    whiteBefore: number
    whiteAfter: number
    blackBefore: number
    blackAfter: number
    whiteK: number
    blackK: number
}

export interface ArenaGame {
    id: string
    white: string
    black: string
    // Times are milliseconds from the start of the tournament.
    startMs: number
    endMs: number
    moves: ArenaMove[]
    result: ArenaResult
    reason: string
    finalWhiteMs: number
    finalBlackMs: number
    elo: ArenaGameElo
}

export interface ArenaRatingState {
    rating: number
    games: number
    peak: number
    wins: number
    draws: number
    losses: number
}

export interface ArenaTournament {
    version: number
    id: string
    startsAt: number
    endsAt: number
    generatedAt: number
    timeControl: { initialMs: number, incrementMs: number }
    ratingsBefore: Record<string, ArenaRatingState>
    ratingsAfter: Record<string, ArenaRatingState>
    games: ArenaGame[]
}

export interface ArenaTournamentMeta {
    id: string
    startsAt: number
    endsAt: number
}

export interface ArenaState {
    version: number
    updatedAt: number
    ratings: Record<string, ArenaRatingState>
    tournaments: ArenaTournamentMeta[]
}

export interface ArenaStanding {
    botId: string
    ratingBefore: number
    rating: number
    change: number
    games: number
    wins: number
    draws: number
    losses: number
    score: number
}
