import type { Metadata } from "next"
import Nav from "@/components/nav/nav"
import FairPlayCheck from "@/components/fairplay/fairPlayCheck"
import ConfigContextProvider from "@/context/config"

export const metadata: Metadata = {
    title: "Cheating Indicator - MESO Chess",
    description: "Scan a Chess.com player's games for signs of engine use, with a fast rating-based cheating score and a list of suspicious games.",
}

export default function FairPlayPage() {
    return (
        <ConfigContextProvider>
            <header>
                <Nav />
            </header>
            <main className="flex-1 min-w-0 w-full h-full overflow-y-auto p-3 vertical:p-6">
                <FairPlayCheck />
            </main>
        </ConfigContextProvider>
    )
}
