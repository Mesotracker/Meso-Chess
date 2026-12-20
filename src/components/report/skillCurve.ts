export interface SkillCurvePoint {
    x: number,
    y: number,
}

// Build a smooth curve through the points with a monotone cubic fit (PCHIP).
// The curve passes through every point, never overshoots between them, and
// bends across long gaps such as days without games.
export function buildSmoothSkillPath(coords: SkillCurvePoint[]) {
    if (!coords.length) return ""

    const first = coords[0]
    if (coords.length === 1) return `M ${first.x.toFixed(2)} ${first.y.toFixed(2)}`

    const count = coords.length
    const gaps: number[] = []
    const deltas: number[] = []

    for (let i = 0; i < count - 1; i++) {
        const dx = coords[i + 1].x - coords[i].x
        gaps.push(dx)
        deltas.push(dx === 0 ? 0 : (coords[i + 1].y - coords[i].y) / dx)
    }

    const slopes = new Array<number>(count).fill(0)
    slopes[0] = deltas[0]
    slopes[count - 1] = deltas[count - 2]

    for (let i = 1; i < count - 1; i++) {
        const previous = deltas[i - 1]
        const next = deltas[i]

        if (previous * next <= 0) {
            slopes[i] = 0
            continue
        }

        const weightBefore = 2 * gaps[i] + gaps[i - 1]
        const weightAfter = gaps[i] + 2 * gaps[i - 1]
        slopes[i] = (weightBefore + weightAfter) / (weightBefore / previous + weightAfter / next)
    }

    let path = `M ${first.x.toFixed(2)} ${first.y.toFixed(2)}`

    for (let i = 0; i < count - 1; i++) {
        const start = coords[i]
        const end = coords[i + 1]
        const dx = gaps[i]
        const control1X = start.x + dx / 3
        const control1Y = start.y + (slopes[i] * dx) / 3
        const control2X = end.x - dx / 3
        const control2Y = end.y - (slopes[i + 1] * dx) / 3

        path += ` C ${control1X.toFixed(2)} ${control1Y.toFixed(2)}, ${control2X.toFixed(2)} ${control2Y.toFixed(2)}, ${end.x.toFixed(2)} ${end.y.toFixed(2)}`
    }

    return path
}
