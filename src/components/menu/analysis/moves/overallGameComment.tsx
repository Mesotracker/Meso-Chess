import { buildReviewFacts } from "@/engine/gameReview"
import type { move, result } from "@/engine/stockfish"

function escapeHtml(text: string) {
    return text
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;")
}

export default function getOverallGameComment(playerNames: [string, string], result: result, moves: move[] = [], openingName: string | null = null) {
    const facts = buildReviewFacts({
        moves,
        players: [
            { name: playerNames[0], elo: "?" },
            { name: playerNames[1], elo: "?" },
        ],
        result,
        openingName,
    })

    if (!facts.length) {
        const [white, black] = playerNames
        const winner = result === "1-0" ? `${white} won with White.` : result === "0-1" ? `${black} won with Black.` : result === "1/2-1/2" ? "The game ended in a draw." : "Review the moves below to see the key moments."
        return escapeHtml(winner)
    }

    return facts.map(fact => {
        const separator = fact.indexOf(": ")
        if (separator > 0) {
            const label = fact.slice(0, separator)
            const text = fact.slice(separator + 2)
            return `<span style="color: var(--foregroundBlackDark)">${escapeHtml(label)}:</span> ${escapeHtml(text)}`
        }
        return escapeHtml(fact)
    }).join("<br/>")
}
