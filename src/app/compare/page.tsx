import type { Metadata } from "next"
import Nav from "@/components/nav/nav"
import RatingCompare from "@/components/report/ratingCompare"
import ConfigContextProvider from "@/context/config"

export const metadata: Metadata = {
    title: "Elo Compare - MESO Chess",
    description: "Compare real Chess.com ratings over time for 2 to 4 players, or rank friends by estimated playing Elo from a brief game scan.",
}

export default function ComparePage() {
    return (
        <ConfigContextProvider>
            <header>
                <Nav />
            </header>
            <main className="flex-1 min-w-0 w-full h-full overflow-y-auto p-3 vertical:p-6">
                <RatingCompare />
            </main>
        </ConfigContextProvider>
    )
}
