import { ConfigContext, defaultUsedRatings, usedRatings } from "@/context/config"
import { useContext, useEffect } from "react"
import { boardThemes } from "./themes"
import { QUEEN, WHITE } from "chess.js"
import PieceSVG from "@/components/svg/piece"
import { RATING_META, RATING_ORDER } from "@/engine/ratings"
import RatingSVG from "@/components/svg/rating"

const OLD_RATINGS = [
    "brilliant",
    "great",
    "best",
    "excellent",
    "good",
    "book",
    "inaccuracy",
    "mistake",
    "miss",
    "blunder",
    "forced",
] as const

const PREVIOUS_RATINGS = [
    "critical",
    "blunder",
    "mistake",
    "basic",
    "book",
    "good",
    "best",
    "bestFork",
    "bestPin",
    "great",
    "genius",
    "tacticalBrilliant",
    "terminalBrilliant",
    "forced",
] as const

// Ratings used before the Tricky label was added. Old saved strings have no
// prefix, so they are read with this list and Tricky starts switched on.
const CURRENT_RATINGS = [
    "critical",
    "blunder",
    "mistake",
    "basic",
    "book",
    "good",
    "best",
    "tactical",
    "great",
    "genius",
    "tacticalBrilliant",
    "terminalBrilliant",
    "forced",
] as const

// The order used before the Chess.com labels came back. "good" then covered
// Excellent moves and "basic" covered Good moves and Inaccuracies.
const V2_PREFIX = "v2:"
const V2_RATINGS = [
    "critical",
    "blunder",
    "mistake",
    "basic",
    "book",
    "good",
    "best",
    "tactical",
    "great",
    "tricky",
    "genius",
    "tacticalBrilliant",
    "terminalBrilliant",
    "forced",
] as const

const SERIALIZED_PREFIX = "v3:"

function fromMergedLabels(old: { mistake: boolean, basic: boolean, good: boolean }) {
    return { mistake: old.mistake, miss: old.mistake, inaccuracy: old.basic, good: old.basic, excellent: old.good }
}

function migrateV2Ratings(serialized: string) {
    const values = serialized.split('')
    if (values.length !== V2_RATINGS.length) throw new Error('Invalid serialized ratings')

    const { basic, good, mistake, ...rest } = Object.fromEntries(
        V2_RATINGS.map((rating, i) => [rating, values[i] === '1'])
    ) as Record<typeof V2_RATINGS[number], boolean>

    return { ...defaultUsedRatings, ...rest, ...fromMergedLabels({ basic, good, mistake }) }
}

function serializeRatings(usedRatings: usedRatings) {
    return SERIALIZED_PREFIX + RATING_ORDER.map(rating => usedRatings[rating] ? 1 : 0).join('')
}

function migrateCurrentRatings(serialized: string) {
    const values = serialized.split('').map(Number)
    const current: Record<typeof CURRENT_RATINGS[number], boolean> = {} as Record<typeof CURRENT_RATINGS[number], boolean>

    CURRENT_RATINGS.forEach((rating, i) => {
        current[rating] = values[i] === 1
    })

    return {
        ...defaultUsedRatings,
        critical: current.critical,
        blunder: current.blunder,
        ...fromMergedLabels(current),
        book: current.book,
        best: current.best,
        tactical: current.tactical,
        great: current.great,
        tricky: true,
        genius: current.genius,
        tacticalBrilliant: current.tacticalBrilliant,
        terminalBrilliant: current.terminalBrilliant,
        forced: current.forced,
    }
}

function migrateOldRatings(serialized: string) {
    const values = serialized.split('').map(Number)
    const old: Record<typeof OLD_RATINGS[number], boolean> = {} as Record<typeof OLD_RATINGS[number], boolean>

    OLD_RATINGS.forEach((rating, i) => {
        old[rating] = values[i] === 1
    })

    return {
        ...defaultUsedRatings,
        critical: true,
        blunder: old.blunder,
        miss: old.miss,
        mistake: old.mistake,
        inaccuracy: old.inaccuracy,
        book: old.book,
        good: old.good,
        excellent: old.excellent,
        best: old.best,
        tactical: old.best,
        great: old.great,
        genius: old.brilliant,
        tacticalBrilliant: old.brilliant,
        terminalBrilliant: old.brilliant,
        forced: old.forced,
    }
}

function unserializeRatings(serialized: string) {
    if (serialized.startsWith(SERIALIZED_PREFIX)) {
        const values = serialized.slice(SERIALIZED_PREFIX.length).split('').map(Number)
        if (values.length !== RATING_ORDER.length || values.some(value => isNaN(value))) throw new Error('Invalid serialized ratings')

        const unserialized: usedRatings = { ...defaultUsedRatings }

        RATING_ORDER.forEach((rating, i) => {
            unserialized[rating] = values[i] === 1
        })

        return unserialized
    }

    if (serialized.startsWith(V2_PREFIX)) return migrateV2Ratings(serialized.slice(V2_PREFIX.length))

    const values = serialized.split('').map(Number)

    if (values.length === CURRENT_RATINGS.length && values.every(value => !isNaN(value))) {
        return migrateCurrentRatings(serialized)
    }

    if (values.length === PREVIOUS_RATINGS.length && values.every(value => !isNaN(value))) {
        return migratePreviousRatings(serialized)
    }

    if (values.length === OLD_RATINGS.length && values.every(value => !isNaN(value))) {
        return migrateOldRatings(serialized)
    }

    throw new Error('Invalid serialized ratings')
}

function migratePreviousRatings(serialized: string) {
    const values = serialized.split('').map(Number)
    const previous: Record<typeof PREVIOUS_RATINGS[number], boolean> = {} as Record<typeof PREVIOUS_RATINGS[number], boolean>

    PREVIOUS_RATINGS.forEach((rating, i) => {
        previous[rating] = values[i] === 1
    })

    return {
        ...defaultUsedRatings,
        critical: previous.critical,
        blunder: previous.blunder,
        ...fromMergedLabels(previous),
        book: previous.book,
        best: previous.best,
        tactical: previous.bestFork || previous.bestPin,
        great: previous.great,
        genius: previous.genius,
        tacticalBrilliant: previous.tacticalBrilliant,
        terminalBrilliant: previous.terminalBrilliant,
        forced: previous.forced,
    }
}

export default function Ratings() {
    const configContext = useContext(ConfigContext)

    const [usedRatings, setUsedRatings] = configContext.usedRatings
    const [boardTheme] = configContext.boardTheme
    const [highlightByRating, setHighlightByRating] = configContext.highlightByRating

    useEffect(() => {
        const serializedUsedRatings = localStorage.getItem('usedRatings')
        if (!serializedUsedRatings) return
        try {
            const usedRatings = unserializeRatings(serializedUsedRatings)
            setUsedRatings(usedRatings)
            localStorage.setItem('usedRatings', serializeRatings(usedRatings))
        } catch {
            localStorage.setItem('usedRatings', serializeRatings(defaultUsedRatings))
            setUsedRatings(defaultUsedRatings)
        }
    }, [])

    useEffect(() => {
        const highlightByRating = localStorage.getItem('highlightByRating')
        if (!highlightByRating) return
        const numberHighlightByRating = Number(highlightByRating)
        if (!isNaN(numberHighlightByRating)) {
            setHighlightByRating(Boolean(numberHighlightByRating))
        } else {
            localStorage.setItem('highlightByRating', '1')
            setHighlightByRating(true)
        }
    }, [])

    function toggleHighlightByRating() {
        const newHighlightByRating = !highlightByRating

        localStorage.setItem('highlightByRating', String(Number(newHighlightByRating)))

        setHighlightByRating(newHighlightByRating)
    }

    return (
        <section>
            <h1 className="block bg-backgroundBoxBox font-bold text-nowrap p-3 text-foreground">Ratings</h1>
            <button onClick={toggleHighlightByRating} type="button" className="flex flex-row gap-2 items-center hover:text-foregroundHighlighted hover:bg-black transition-colors w-full relative p-2">
                <div className="grid grid-cols-2 w-fit">
                    {Array.from({ length: 4 }).map((_, i) => {
                        const isEvenCol = i % 2 === 0
                        const isEvenRow = Math.floor(i / 2) % 2 === 0

                        const squareColor = isEvenCol ? (isEvenRow ? boardThemes[boardTheme].white : boardThemes[boardTheme].black) : (isEvenRow ? boardThemes[boardTheme].black : boardThemes[boardTheme].white)

                        return (
                            <div key={i} style={{ backgroundColor: squareColor }} className="h-5 w-5 relative">
                                {i === 2 || i === 3 ? <div className="w-full h-full absolute top-0 left-0 opacity-50" style={{backgroundColor: highlightByRating ? 'var(--highlightGreat)' : boardThemes[boardTheme].highlight}} /> : null}
                                {i === 3 ? (
                                    <>
                                        <PieceSVG className="absolute z-10 top-0 left-0" piece={QUEEN} size={20} color={WHITE} />
                                        <RatingSVG rating="great" size={12} className="absolute top-0 right-0 translate-x-1/2 translate-y-[-50%]" />
                                    </>
                                ) : null}
                            </div>
                        )
                    })}
                </div>
                <span className="font-bold text-lg">Highlight by rating</span>
                <div style={{backgroundColor: "var(--foreground)", display: highlightByRating ? '' : 'none'}} className="w-3 h-3 rounded-full absolute right-3" />
            </button>
            {RATING_ORDER.map(rating => {
                const meta = RATING_META[rating]

                function toggleRating() {
                    const newUsedRatings = {
                        ...usedRatings,
                        [rating]: !usedRatings[rating]
                    }
                    setUsedRatings(newUsedRatings)
                    localStorage.setItem('usedRatings', serializeRatings(newUsedRatings))
                }

                return (
                    <button onClick={toggleRating} type="button" key={rating} className="flex flex-row gap-2 items-center hover:text-foregroundHighlighted hover:bg-black transition-colors w-full relative p-2">
                        <RatingSVG rating={rating} size={35} className="w-[40px] h-[40px] flex justify-center items-center" />
                        <span className="font-bold text-lg">{meta.label}</span>
                        <div style={{backgroundColor: `var(${meta.cssVar})`, display: usedRatings[rating] ? '' : 'none'}} className="w-3 h-3 rounded-full absolute right-3" />
                    </button>
                )
            })}
        </section>
    )
}
