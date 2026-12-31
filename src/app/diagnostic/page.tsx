import type { Metadata } from "next"
import Nav from "@/components/nav/nav"
import DiagnosticTrainer from "@/components/diagnostic/diagnosticTrainer"
import ConfigContextProvider from "@/context/config"

export const metadata: Metadata = {
    title: "Diagnostic Bot - MESO Chess",
    description: "Play a light Stockfish bot that aims for a draw, matches your estimated level, and maps your scores, strengths, weaknesses and what to work on.",
}

export default function DiagnosticPage() {
    return (
        <ConfigContextProvider>
            <header>
                <Nav />
            </header>
            <main className="flex-1 min-w-0 w-full h-full overflow-y-auto p-3 vertical:p-6">
                <DiagnosticTrainer />
            </main>
        </ConfigContextProvider>
    )
}
