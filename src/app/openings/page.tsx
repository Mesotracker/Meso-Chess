import type { Metadata } from "next"
import Nav from "@/components/nav/nav"
import OpeningExplorer from "@/components/openings/openingExplorer"
import ConfigContextProvider from "@/context/config"

export const metadata: Metadata = {
    title: "Opening Explorer - MESO Chess",
    description: "Sample a Chess.com player's games, see the score for every opening played as White and Black, and get ideas for what to play next.",
}

export default function OpeningsPage() {
    return (
        <ConfigContextProvider>
            <header>
                <Nav />
            </header>
            <main className="flex-1 min-w-0 w-full h-full overflow-y-auto p-3 vertical:p-6">
                <OpeningExplorer />
            </main>
        </ConfigContextProvider>
    )
}
