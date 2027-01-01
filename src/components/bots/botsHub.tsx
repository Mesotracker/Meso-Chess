"use client"

import { useState } from "react"
import BotTrainer from "./botTrainer"
import DiagnosticTrainer from "@/components/diagnostic/diagnosticTrainer"

type BotSection = "play" | "adaptive"

const SECTIONS: { id: BotSection, label: string }[] = [
    { id: "play", label: "Play bots" },
    { id: "adaptive", label: "Adaptive bot" },
]

export default function BotsHub() {
    const [section, setSection] = useState<BotSection>("play")

    return (
        <div className="w-full max-w-[1180px] mx-auto flex flex-col gap-4 py-2">
            <div className="flex flex-col gap-2">
                <h1 className="text-3xl font-extrabold text-foreground">Bots</h1>
                <p className="text-foregroundGrey max-w-[860px]">
                    Play a bot with its own Elo and playing style, or open the adaptive bot to test your level. The adaptive bot matches its strength to you during the game and gives a skill report at the end.
                </p>
                <div role="tablist" aria-label="Bot sections" className="flex flex-row flex-wrap gap-2">
                    {SECTIONS.map(item => {
                        const selected = section === item.id

                        return (
                            <button
                                key={item.id}
                                type="button"
                                role="tab"
                                aria-selected={selected}
                                onClick={() => setSection(item.id)}
                                className={`px-4 py-2 rounded-borderRoundness text-sm transition-colors ${selected ? "font-extrabold bg-backgroundBoxBoxHighlighted hover:bg-backgroundBoxBoxHighlightedHover" : "font-bold bg-backgroundBoxBox text-foregroundGrey hover:bg-backgroundBoxBoxHover hover:text-foregroundHighlighted"}`}
                            >
                                {item.label}
                            </button>
                        )
                    })}
                </div>
            </div>

            <div className={section === "play" ? "" : "hidden"}>
                <BotTrainer />
            </div>
            <div className={section === "adaptive" ? "" : "hidden"}>
                <DiagnosticTrainer />
            </div>
        </div>
    )
}
