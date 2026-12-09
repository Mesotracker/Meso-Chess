export interface DepthLevel {
    id: string,
    label: string,
    depth: number,
    detail: string,
}

// Batch scans use lower depths than a single-game review so a report or a
// puzzle set can cover several games without waiting for a full analysis.
export const DEPTH_LEVELS: DepthLevel[] = [
    { id: "quick", label: "Quick", depth: 8, detail: "Fastest scan. Best for long ranges." },
    { id: "balanced", label: "Balanced", depth: 12, detail: "Sharper tactics. Takes about twice as long." },
    { id: "deep", label: "Deep", depth: 16, detail: "Slowest scan. Best for a short range or a small set." },
]

export const DEFAULT_DEPTH = 8

export function getDepthLevel(depth: number) {
    return DEPTH_LEVELS.find(level => level.depth === depth) ?? null
}

export function getDepthLabel(depth: number) {
    return getDepthLevel(depth)?.label ?? `Depth ${depth}`
}
