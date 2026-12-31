import type { Metadata } from "next"
import Nav from "@/components/nav/nav"
import BotTrainer from "@/components/bots/botTrainer"
import ConfigContextProvider from "@/context/config"

export const metadata: Metadata = {
    title: "Play Bots - MESO Chess",
    description: "Play chess bots with different Elo levels and playing styles, from Magnus Carlsen and Mikhail Tal to Martin, and export your game to game review.",
}

export default function BotsPage() {
    return (
        <ConfigContextProvider>
            <header>
                <Nav />
            </header>
            <main className="flex-1 min-w-0 w-full h-full overflow-y-auto p-3 vertical:p-6">
                <BotTrainer />
            </main>
        </ConfigContextProvider>
    )
}
