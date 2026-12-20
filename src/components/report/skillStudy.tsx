import {
    getSkillBandRangeLabel,
    SKILL_INDEX_FORMULA_TEXT,
    SKILL_LEVEL_BANDS,
} from "@/engine/skillIndex"

export default function SkillStudy(props: { currentBandId?: string }) {
    const { currentBandId } = props

    return (
        <div className="bg-backgroundBox rounded-borderRoundness p-4 flex flex-col gap-3">
            <div className="flex flex-row flex-wrap justify-between items-baseline gap-1">
                <h2 className="font-extrabold text-lg text-foreground">Study: skill index and chess levels</h2>
                <span className="text-xs text-foregroundGrey">How the index maps to chess levels</span>
            </div>

            <div className="bg-backgroundBoxBox rounded-borderRoundness px-3 py-2">
                <code className="text-sm font-bold text-foreground break-words">
                    Skill index = {SKILL_INDEX_FORMULA_TEXT}
                </code>
            </div>

            <ul className="text-xs text-foregroundGrey leading-snug list-disc pl-5 flex flex-col gap-1">
                <li><span className="font-bold text-foreground">Elo</span> is the median estimated game rating in the scanned range.</li>
                <li><span className="font-bold text-foreground">Wins</span> counts the games won. A loss adds no win and no penalty to the formula, so it only moves the rolling Elo and accuracy averages.</li>
                <li><span className="font-bold text-foreground">Mean accuracy</span> is the average accuracy over rated moves in the range.</li>
                <li><span className="font-bold text-foreground">Great moves</span> and <span className="font-bold text-foreground">brilliants</span> are totals for the player in the scanned games.</li>
                <li>A range with no wins, no great moves or no brilliant moves gives an index of 0, because the formula multiplies by both bonus counts.</li>
            </ul>

            <div className="grid grid-cols-1 gap-2">
                {SKILL_LEVEL_BANDS.map((band, index) => {
                    const current = band.id === currentBandId

                    return (
                        <div key={band.id} className={`rounded-borderRoundness px-3 py-2 flex flex-col gap-1 ${current ? "bg-backgroundBoxBox ring-1 ring-backgroundBoxBoxHighlighted" : "bg-backgroundBoxBox"}`}>
                            <div className="flex flex-row flex-wrap items-center justify-between gap-2">
                                <span className="inline-flex flex-row items-center gap-2">
                                    <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: band.color }} />
                                    <span className="font-bold text-sm" style={{ color: band.color }}>{band.label}</span>
                                    {current ? <span className="text-[10px] uppercase tracking-wide font-extrabold text-foregroundGrey">Current</span> : ""}
                                </span>
                                <span className="text-xs font-bold text-foreground whitespace-nowrap">Skill index {getSkillBandRangeLabel(index)}</span>
                            </div>
                            <span className="text-xs text-foregroundGrey leading-snug">{band.description}</span>
                        </div>
                    )
                })}
            </div>

            <p className="text-[11px] text-foregroundGrey leading-snug">
                The bands are calibrated for player report scans: a normal week of club play with a few great moves and one brilliant lands around Intermediate to Advanced. Longer scans collect more great and brilliant moves, which moves the same scale upward.
            </p>
        </div>
    )
}
