export type moveRating = "forced" | "critical" | "blunder" | "mistake" | "basic" | "book" | "good" | "best" | "bestFork" | "bestPin" | "great" | "genius" | "tacticalBrilliant" | "terminalBrilliant"

export type ratingGroup = "critical" | "blunder" | "mistake" | "basic" | "book" | "good" | "best" | "great" | "brilliant" | "forced"

export interface RatingMeta {
    label: string,
    group: ratingGroup,
    cssVar: string,
    textClass: string,
    icon: moveRating,
}

export const RATING_ORDER: moveRating[] = [
    "critical",
    "blunder",
    "mistake",
    "basic",
    "book",
    "good",
    "best",
    "bestFork",
    "bestPin",
    "great",
    "genius",
    "tacticalBrilliant",
    "terminalBrilliant",
    "forced",
]

export const RATING_META: Record<moveRating, RatingMeta> = {
    critical: { label: "Critical", group: "critical", cssVar: "--highlightCritical", textClass: "text-highlightCritical", icon: "critical" },
    blunder: { label: "Blunder", group: "blunder", cssVar: "--highlightBlunder", textClass: "text-highlightBlunder", icon: "blunder" },
    mistake: { label: "Mistake", group: "mistake", cssVar: "--highlightMistake", textClass: "text-highlightMistake", icon: "mistake" },
    basic: { label: "Basic", group: "basic", cssVar: "--highlightBasic", textClass: "text-highlightBasic", icon: "basic" },
    book: { label: "Book", group: "book", cssVar: "--highlightBook", textClass: "text-highlightBook", icon: "book" },
    good: { label: "Good", group: "good", cssVar: "--highlightGood", textClass: "text-highlightGood", icon: "good" },
    best: { label: "Best", group: "best", cssVar: "--highlightBest", textClass: "text-highlightBest", icon: "best" },
    bestFork: { label: "Forking Best", group: "best", cssVar: "--highlightBestFork", textClass: "text-highlightBestFork", icon: "bestFork" },
    bestPin: { label: "Pinning Best", group: "best", cssVar: "--highlightBestPin", textClass: "text-highlightBestPin", icon: "bestPin" },
    great: { label: "Great", group: "great", cssVar: "--highlightGreat", textClass: "text-highlightGreat", icon: "great" },
    genius: { label: "Genius", group: "brilliant", cssVar: "--highlightGenius", textClass: "text-highlightGenius", icon: "genius" },
    tacticalBrilliant: { label: "Tactical Brilliant", group: "brilliant", cssVar: "--highlightTacticalBrilliant", textClass: "text-highlightTacticalBrilliant", icon: "tacticalBrilliant" },
    terminalBrilliant: { label: "Terminal Brilliant", group: "brilliant", cssVar: "--highlightTerminalBrilliant", textClass: "text-highlightTerminalBrilliant", icon: "terminalBrilliant" },
    forced: { label: "Forced", group: "forced", cssVar: "--highlightGood", textClass: "", icon: "forced" },
}

export interface SummaryRow {
    id: string,
    label: string,
    members: moveRating[],
    icon: moveRating,
    textClass: string,
    alwaysVisible: boolean,
    parent?: string,
}

export const SUMMARY_ROWS: SummaryRow[] = [
    { id: "critical", label: "Critical", members: ["critical"], icon: "critical", textClass: RATING_META.critical.textClass, alwaysVisible: true },
    { id: "blunder", label: "Blunder", members: ["blunder"], icon: "blunder", textClass: RATING_META.blunder.textClass, alwaysVisible: true },
    { id: "mistake", label: "Mistake", members: ["mistake"], icon: "mistake", textClass: RATING_META.mistake.textClass, alwaysVisible: true },
    { id: "basic", label: "Basic", members: ["basic"], icon: "basic", textClass: RATING_META.basic.textClass, alwaysVisible: true },
    { id: "book", label: "Book", members: ["book"], icon: "book", textClass: RATING_META.book.textClass, alwaysVisible: true },
    { id: "good", label: "Good", members: ["good"], icon: "good", textClass: RATING_META.good.textClass, alwaysVisible: true },
    { id: "best", label: "Best", members: ["best", "bestFork", "bestPin"], icon: "best", textClass: RATING_META.best.textClass, alwaysVisible: true },
    { id: "bestFork", label: "Forking Best", members: ["bestFork"], icon: "bestFork", textClass: RATING_META.bestFork.textClass, alwaysVisible: false, parent: "best" },
    { id: "bestPin", label: "Pinning Best", members: ["bestPin"], icon: "bestPin", textClass: RATING_META.bestPin.textClass, alwaysVisible: false, parent: "best" },
    { id: "great", label: "Great", members: ["great"], icon: "great", textClass: RATING_META.great.textClass, alwaysVisible: true },
    { id: "brilliant", label: "Brilliant", members: ["genius", "tacticalBrilliant", "terminalBrilliant"], icon: "genius", textClass: RATING_META.genius.textClass, alwaysVisible: true },
    { id: "genius", label: "Genius", members: ["genius"], icon: "genius", textClass: RATING_META.genius.textClass, alwaysVisible: false, parent: "brilliant" },
    { id: "tacticalBrilliant", label: "Tactical Brilliant", members: ["tacticalBrilliant"], icon: "tacticalBrilliant", textClass: RATING_META.tacticalBrilliant.textClass, alwaysVisible: false, parent: "brilliant" },
    { id: "terminalBrilliant", label: "Terminal Brilliant", members: ["terminalBrilliant"], icon: "terminalBrilliant", textClass: RATING_META.terminalBrilliant.textClass, alwaysVisible: false, parent: "brilliant" },
    { id: "forced", label: "Forced", members: ["forced"], icon: "forced", textClass: "", alwaysVisible: false },
]

export function getRatingLabel(rating: moveRating) {
    return RATING_META[rating].label
}

export function getRatingCssVar(rating: moveRating) {
    return RATING_META[rating].cssVar
}

export function getRatingTextClass(rating: moveRating) {
    return RATING_META[rating].textClass
}
