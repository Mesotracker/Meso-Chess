export type moveRating = "forced" | "critical" | "blunder" | "miss" | "mistake" | "inaccuracy" | "book" | "good" | "excellent" | "best" | "tactical" | "great" | "tricky" | "genius" | "tacticalBrilliant" | "terminalBrilliant"

export type ratingGroup = "critical" | "blunder" | "miss" | "mistake" | "inaccuracy" | "book" | "good" | "excellent" | "best" | "tactical" | "great" | "tricky" | "brilliant" | "forced"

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
    "miss",
    "mistake",
    "inaccuracy",
    "book",
    "good",
    "excellent",
    "best",
    "tactical",
    "great",
    "tricky",
    "genius",
    "tacticalBrilliant",
    "terminalBrilliant",
    "forced",
]

export const RATING_META: Record<moveRating, RatingMeta> = {
    critical: { label: "Critical", group: "critical", cssVar: "--highlightCritical", textClass: "text-highlightCritical", icon: "critical" },
    blunder: { label: "Blunder", group: "blunder", cssVar: "--highlightBlunder", textClass: "text-highlightBlunder", icon: "blunder" },
    mistake: { label: "Mistake", group: "mistake", cssVar: "--highlightMistake", textClass: "text-highlightMistake", icon: "mistake" },
    miss: { label: "Miss", group: "miss", cssVar: "--highlightMiss", textClass: "text-highlightMiss", icon: "miss" },
    inaccuracy: { label: "Inaccuracy", group: "inaccuracy", cssVar: "--highlightInaccuracy", textClass: "text-highlightInaccuracy", icon: "inaccuracy" },
    excellent: { label: "Excellent", group: "excellent", cssVar: "--highlightExcellent", textClass: "text-highlightExcellent", icon: "excellent" },
    book: { label: "Book", group: "book", cssVar: "--highlightBook", textClass: "text-highlightBook", icon: "book" },
    good: { label: "Good", group: "good", cssVar: "--highlightGood", textClass: "text-highlightGood", icon: "good" },
    best: { label: "Best", group: "best", cssVar: "--highlightBest", textClass: "text-highlightBest", icon: "best" },
    tactical: { label: "Tactical", group: "tactical", cssVar: "--highlightTactical", textClass: "text-highlightTactical", icon: "tactical" },
    great: { label: "Great", group: "great", cssVar: "--highlightGreat", textClass: "text-highlightGreat", icon: "great" },
    tricky: { label: "Tricky", group: "tricky", cssVar: "--highlightTricky", textClass: "text-highlightTricky", icon: "tricky" },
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

// The main rows use the Chess.com labels in the Chess.com order. Tactical,
// Critical and the brilliant types are finer labels of this site, so they
// count inside their parent row and show when the table is expanded.
export const SUMMARY_ROWS: SummaryRow[] = [
    { id: "brilliant", label: "Brilliant", members: ["genius", "tacticalBrilliant", "terminalBrilliant"], icon: "genius", textClass: RATING_META.genius.textClass, alwaysVisible: true },
    { id: "genius", label: RATING_META.genius.label, members: ["genius"], icon: "genius", textClass: RATING_META.genius.textClass, alwaysVisible: false, parent: "brilliant" },
    { id: "tacticalBrilliant", label: RATING_META.tacticalBrilliant.label, members: ["tacticalBrilliant"], icon: "tacticalBrilliant", textClass: RATING_META.tacticalBrilliant.textClass, alwaysVisible: false, parent: "brilliant" },
    { id: "terminalBrilliant", label: RATING_META.terminalBrilliant.label, members: ["terminalBrilliant"], icon: "terminalBrilliant", textClass: RATING_META.terminalBrilliant.textClass, alwaysVisible: false, parent: "brilliant" },
    { id: "great", label: RATING_META.great.label, members: ["great"], icon: "great", textClass: RATING_META.great.textClass, alwaysVisible: true },
    { id: "tricky", label: RATING_META.tricky.label, members: ["tricky"], icon: "tricky", textClass: RATING_META.tricky.textClass, alwaysVisible: true },
    { id: "best", label: RATING_META.best.label, members: ["best", "tactical"], icon: "best", textClass: RATING_META.best.textClass, alwaysVisible: true },
    { id: "tactical", label: RATING_META.tactical.label, members: ["tactical"], icon: "tactical", textClass: RATING_META.tactical.textClass, alwaysVisible: false, parent: "best" },
    { id: "excellent", label: RATING_META.excellent.label, members: ["excellent"], icon: "excellent", textClass: RATING_META.excellent.textClass, alwaysVisible: true },
    { id: "good", label: RATING_META.good.label, members: ["good"], icon: "good", textClass: RATING_META.good.textClass, alwaysVisible: true },
    { id: "book", label: RATING_META.book.label, members: ["book"], icon: "book", textClass: RATING_META.book.textClass, alwaysVisible: true },
    { id: "inaccuracy", label: RATING_META.inaccuracy.label, members: ["inaccuracy"], icon: "inaccuracy", textClass: RATING_META.inaccuracy.textClass, alwaysVisible: true },
    { id: "mistake", label: RATING_META.mistake.label, members: ["mistake"], icon: "mistake", textClass: RATING_META.mistake.textClass, alwaysVisible: true },
    { id: "miss", label: RATING_META.miss.label, members: ["miss"], icon: "miss", textClass: RATING_META.miss.textClass, alwaysVisible: true },
    { id: "blunder", label: RATING_META.blunder.label, members: ["blunder", "critical"], icon: "blunder", textClass: RATING_META.blunder.textClass, alwaysVisible: true },
    { id: "critical", label: RATING_META.critical.label, members: ["critical"], icon: "critical", textClass: RATING_META.critical.textClass, alwaysVisible: false, parent: "blunder" },
    { id: "forced", label: RATING_META.forced.label, members: ["forced"], icon: "forced", textClass: RATING_META.forced.textClass, alwaysVisible: false },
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
