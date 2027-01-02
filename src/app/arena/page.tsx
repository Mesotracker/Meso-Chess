import type { Metadata } from "next"
import Nav from "@/components/nav/nav"
import ArenaHub from "@/components/arena/arenaHub"
import ConfigContextProvider from "@/context/config"

export const metadata: Metadata = {
    title: "Bot Arena - MESO Chess",
    description: "Watch all MESO Chess bots play a live 5 + 1 blitz arena every hour, follow their classical Elo ratings and analyze the games.",
}

export default function ArenaPage() {
    return (
        <ConfigContextProvider>
            <header>
                <Nav />
            </header>
            <main className="flex-1 min-w-0 w-full h-full overflow-y-auto p-3 vertical:p-6">
                <ArenaHub />
            </main>
        </ConfigContextProvider>
    )
}
