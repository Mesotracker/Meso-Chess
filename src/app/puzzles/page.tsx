import type { Metadata } from "next"
import Nav from "@/components/nav/nav"
import PuzzleBuilder from "@/components/puzzles/puzzleBuilder"
import ConfigContextProvider from "@/context/config"

export const metadata: Metadata = {
    title: "Puzzle Set - MESO Chess",
    description: "Turn a Chess.com player's great moves, brilliants and checkmates, found or missed, into a puzzle set to solve from the newest games or a report's date window.",
}

export default function PuzzlesPage() {
    return (
        <ConfigContextProvider>
            <header>
                <Nav />
            </header>
            <main className="flex-1 min-w-0 w-full h-full overflow-y-auto p-3 vertical:p-6">
                <PuzzleBuilder />
            </main>
        </ConfigContextProvider>
    )
}
