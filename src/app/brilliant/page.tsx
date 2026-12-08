import type { Metadata } from "next"
import Nav from "@/components/nav/nav"
import BrilliantFinder from "@/components/brilliant/brilliantFinder"
import ConfigContextProvider from "@/context/config"

export const metadata: Metadata = {
    title: "Brilliant Finder - MESO Chess",
    description: "Scan a Chess.com game at low depth and watch every great move and brilliant appear live, plus the sacrifices and great chances that were missed.",
}

export default function BrilliantFinderPage() {
    return (
        <ConfigContextProvider>
            <header>
                <Nav />
            </header>
            <main className="flex-1 min-w-0 w-full h-full overflow-y-auto p-3 vertical:p-6">
                <BrilliantFinder />
            </main>
        </ConfigContextProvider>
    )
}
