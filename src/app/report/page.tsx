import type { Metadata } from "next"
import Nav from "@/components/nav/nav"
import PlayerReport from "@/components/report/playerReport"
import ConfigContextProvider from "@/context/config"

export const metadata: Metadata = {
    title: "Player Report - MESO Chess",
    description: "Scan a Chess.com player's games for a skill index over time with a color-coded chess level meter, a day-by-day skill graph, a FIDE-style Elo over time with a 3-month projection, a strengths-and-weaknesses radar, a move-type breakdown, brilliant moves, opening, middlegame and endgame ratings, time-class breakdowns, their best game and an estimated playing Elo.",
}

export default function ReportPage() {
    return (
        <ConfigContextProvider>
            <header>
                <Nav />
            </header>
            <main className="flex-1 min-w-0 w-full h-full overflow-y-auto p-3 vertical:p-6">
                <PlayerReport />
            </main>
        </ConfigContextProvider>
    )
}
