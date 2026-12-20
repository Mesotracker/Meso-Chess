import type { Metadata } from "next"
import Nav from "@/components/nav/nav"
import PlayerReport from "@/components/report/playerReport"
import ConfigContextProvider from "@/context/config"

export const metadata: Metadata = {
    title: "Player Report - MESO Chess",
    description: "Scan a Chess.com player's games for a skill index, estimated playing Elo, phase ratings, charts and a game list.",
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
