import type { Metadata } from "next"
import Nav from "@/components/nav/nav"
import BotsHub from "@/components/bots/botsHub"
import ConfigContextProvider from "@/context/config"

export const metadata: Metadata = {
    title: "Bots - MESO Chess",
    description: "Play chess bots with different Elo levels and playing styles, or use the adaptive bot that matches your level and maps your strengths, weaknesses and what to work on.",
}

export default function BotsPage() {
    return (
        <ConfigContextProvider>
            <header>
                <Nav />
            </header>
            <main className="flex-1 min-w-0 w-full h-full overflow-y-auto p-3 vertical:p-6">
                <BotsHub />
            </main>
        </ConfigContextProvider>
    )
}
