import {
    getSkillBandRangeLabel,
    SKILL_BONUS_WINDOW_DAYS,
    SKILL_INDEX_FORMULA_TEXT,
    SKILL_LEVEL_BANDS,
    SKILL_WINDOW_DAYS,
} from "@/engine/skillIndex"

export default function SkillStudy(props: { currentBandId?: string }) {
    const { currentBandId } = props

    return (
        <div className="bg-backgroundBoxBox rounded-borderRoundness p-3 flex flex-col gap-3">
            <div className="flex flex-row flex-wrap justify-between items-baseline gap-1">
                <h2 className="font-extrabold text-lg text-foreground">Study: skill index and chess levels</h2>
                <span className="text-xs text-foregroundGrey">How the index maps to chess levels</span>
            </div>

            <div className="bg-backgroundBox rounded-borderRoundness px-3 py-2">
                <code className="text-sm font-bold text-foreground break-words">
                    Skill index = {SKILL_INDEX_FORMULA_TEXT}
                </code>
            </div>

            <ul className="text-xs text-foregroundGrey leading-snug list-disc pl-5 flex flex-col gap-1">
                <li><span className="font-bold text-foreground">Elo</span> is the median estimated game rating in the last {SKILL_WINDOW_DAYS} days.</li>
                <li><span className="font-bold text-foreground">Wins</span> counts the games won in the last {SKILL_WINDOW_DAYS} days. Losses add no win and no penalty; they only enter the Elo median and accuracy average.</li>
                <li><span className="font-bold text-foreground">Mean accuracy</span> is the average accuracy over rated moves in the last {SKILL_WINDOW_DAYS} days, written as a fraction from 0 to 1 (80% = 0.8).</li>
                <li><span className="font-bold text-foreground">Great moves</span> and <span className="font-bold text-foreground">brilliants</span> are totals for the player in the last {SKILL_BONUS_WINDOW_DAYS} days. They are inside the log10 term, multiplied with the squared (Elo × wins × mean accuracy) term, so they raise the index without being squared.</li>
                <li><span className="font-bold text-foreground">Elo cap</span>: playing many games adds wins and bonus moves, so the index slows down as it nears the top of the level that the Elo input supports and never passes into the next band. The trend keeps moving from day to day. Under 900 Elo stays in Novice. 900 can reach Beginner, 1200 Intermediate, 1500 Advanced, 2100 CM, 2300 IM, 2400 GM and 2700 Super GM.</li>
                <li>Each day is recalculated: Elo, wins and accuracy come from the last {SKILL_WINDOW_DAYS} days, and great moves and brilliants come from the last {SKILL_BONUS_WINDOW_DAYS} days of rated games. Old games drop out, so the index does not compound.</li>
                <li>The current index is the newest scored day in the last {SKILL_WINDOW_DAYS} days. The report checks the games before the selected range when the index needs them, so Past day, 7 days and All time show the same index.</li>
                <li>A window with no wins, no great moves or no brilliant moves gives an index of 0, because the formula multiplies by all of them. The trend graph has one point for each day with a scored game. Rest days and days with a score of 0 have no point, so breaks do not drop the graph to 0 and the smooth curve joins scored days directly without flat holds.</li>
            </ul>

            <div className="grid grid-cols-1 gap-2">
                {SKILL_LEVEL_BANDS.map((band, index) => {
                    const current = band.id === currentBandId

                    return (
                        <div key={band.id} className={`rounded-borderRoundness px-3 py-2 flex flex-col gap-1 ${current ? "bg-backgroundBox ring-1 ring-backgroundBoxBoxHighlighted" : "bg-backgroundBox"}`}>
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
                The bands give every level its own colour and an equal arc on the meter. The pointer moves inside the current band by how far the index sits between the band bounds. The formula is strict: a beginner or intermediate month lands in the Beginner to Intermediate bands, a solid club month reaches Advanced, and strong players with many great moves and brilliants reach CM and above. The Elo cap keeps volume from lifting a low-rated player into a title band.
            </p>
        </div>
    )
}
