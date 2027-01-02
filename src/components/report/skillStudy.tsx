import {
    getSkillBandRangeLabel,
    SKILL_BONUS_WINDOW_DAYS,
    SKILL_INDEX_FORMULA_TEXT,
    SKILL_LEVEL_BANDS,
    SKILL_MAX_PLAY_DAY_SWING,
    SKILL_REFERENCE_GAMES,
    SKILL_WINDOW_DAYS,
    SKILL_WIN_VOLUME_WEIGHT,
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
                <li><span className="font-bold text-foreground">Wins</span> combines win rate with win volume. The win rate in the last {SKILL_WINDOW_DAYS} days (wins divided by rated games, blended toward 50% when the sample is small) is scaled to a {SKILL_REFERENCE_GAMES}-game reference. Each win in the last {SKILL_WINDOW_DAYS} days then adds a volume bonus of {SKILL_WIN_VOLUME_WEIGHT} × √wins. The bonus grows slower as wins add up, so a few good wins still count when the win rate is low. Losses and draws count as rated games without a win in the win rate.</li>
                <li><span className="font-bold text-foreground">Mean accuracy</span> is the average accuracy over rated moves in the last {SKILL_WINDOW_DAYS} days, written as a fraction from 0 to 1 (80% = 0.8).</li>
                <li><span className="font-bold text-foreground">Great moves</span> and <span className="font-bold text-foreground">brilliants</span> are rates per rated game in the last {SKILL_BONUS_WINDOW_DAYS} days, blended toward a small typical rate when the sample is small. They are inside the log10 term, multiplied with the squared (Elo × wins × mean accuracy) term, so they raise the index without being squared.</li>
                <li>Win rate, great moves and brilliants are scaled to a {SKILL_REFERENCE_GAMES}-game reference sample before the formula uses them. A rate per game means a day with few games can score as high as a busy day with the same quality, and the win volume bonus adds credit for each win on top.</li>
                <li>Each day is recalculated: Elo, win rate and accuracy come from the last {SKILL_WINDOW_DAYS} days, and great move and brilliant rates come from the last {SKILL_BONUS_WINDOW_DAYS} days of rated games. Old games drop out, so the index does not compound.</li>
                <li>The current index is the newest scored day in the last {SKILL_WINDOW_DAYS} days. A one-day report estimates the window from that day&apos;s games and the win/loss results of earlier games without analyzing them. Longer ranges and All time check the earlier games when the index needs them.</li>
                <li>Smoothed rates keep a day with few games or no rare move from dropping to 0. The trend graph has one point for every day with rated games. Rest days have no point, so the graph joins play days with a smooth curve.</li>
                <li>To prevent heavy swings, the plotted index moves by at most {SKILL_MAX_PLAY_DAY_SWING} points from one play day to the next. Rest days keep the last plotted value.</li>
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
                The bands give every level its own colour and an equal arc on the meter. The pointer moves inside the current band by how far the index sits between the band bounds. As a guide: new players land in Novice, casual and club players in Beginner to Intermediate, strong club play in Advanced (35 and up), and CM and above need tournament-level accuracy with many great moves and brilliants. Each title band above Advanced is a little tighter, because each step is harder to show across many games.
            </p>
        </div>
    )
}
