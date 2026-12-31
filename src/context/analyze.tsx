"use client"

import { AllGameArrows } from "@/components/game/game";
import { takeQueuedGameReview } from "@/engine/gameReview";
import { move, moveRating, result, square } from "@/engine/stockfish"
import { createContext, useState, Dispatch, SetStateAction, useRef, useEffect } from 'react'

export type players = {
    name: string;
    elo: string;
}[]

export interface Data {
    format: "pgn" | "fen",
    string: string,
    // Start the loaded FEN straight in sandbox mode.
    sandbox?: boolean,
}

export interface SandboxActions {
    enter: () => void
    exit: () => void
    suggest: () => void
}

export interface Controller {
    back: () => void
    forward: () => void
    first: () => void
    last: () => void
    play: () => void
    pause: () => void
    togglePlay: () => void
}

export interface CustomLine {
    moveNumber: number
    moves: move[]
    arrows: AllGameArrows
}

export interface RetryMoment {
    index: number
    san: string
    rating: moveRating
    label: string
    moveLabel: string
    bestMoveSan: string
}

export interface AnalysisStep {
    current: number
    total: number
}

type pageState = 'default' | 'loading' | 'analyze' | 'analyzeCustom'

type tabs = 'analyze' | 'selectGame' | 'summary' | 'moves'

const EMPTY_STEP: AnalysisStep = { current: 0, total: 0 }

export const AnalyzeContext = createContext<{
    data: [Data, Dispatch<SetStateAction<Data>>],
    pageState: [pageState, Dispatch<SetStateAction<pageState>>],
    game: [move[], Dispatch<SetStateAction<move[]>>],
    players: [players, Dispatch<SetStateAction<players>>],
    moveNumber: [number, Dispatch<SetStateAction<number>>],
    forward: [boolean, Dispatch<SetStateAction<boolean>>],
    animation: [boolean, Dispatch<SetStateAction<boolean>>],
    white: [boolean, Dispatch<SetStateAction<boolean>>],
    playing: [boolean, Dispatch<SetStateAction<boolean>>],
    time: [number, Dispatch<SetStateAction<number>>],
    result: [result, Dispatch<SetStateAction<result>>],
    progress: [number, Dispatch<SetStateAction<number>>],
    analysisStep: [AnalysisStep, Dispatch<SetStateAction<AnalysisStep>>],
    tab: [tabs, Dispatch<SetStateAction<tabs>>],
    analyzeController: [AbortController, Dispatch<SetStateAction<AbortController>>],
    customLine: [CustomLine, Dispatch<SetStateAction<CustomLine>>],
    returnedToNormalGame: [square[]|null, Dispatch<SetStateAction<square[]|null>>]
    analyzingMove: [boolean, Dispatch<SetStateAction<boolean>>],
    sandbox: [boolean, Dispatch<SetStateAction<boolean>>],
    suggesting: [boolean, Dispatch<SetStateAction<boolean>>],
    sandboxActions: React.MutableRefObject<SandboxActions>,
    openingName: [string|null, Dispatch<SetStateAction<string|null>>],
    retryMoment: [RetryMoment|null, Dispatch<SetStateAction<RetryMoment|null>>],
    depth: [number, Dispatch<SetStateAction<number>>]
    gameController: Controller,
}>({
    data: [{format: "fen", string: ""}, () => { }],
    pageState: ["analyze", () => { }],
    game: [[], () => { }],
    players: [[], () => { }],
    moveNumber: [0, () => { }],
    forward: [true, () => { }],
    animation: [false, () => { }],
    white: [true, () => { }],
    playing: [false, () => { }],
    time: [0, () => { }],
    result: ['', () => { }],
    progress: [0, () => { }],
    analysisStep: [EMPTY_STEP, () => { }],
    tab: ['analyze', () => { }],
    analyzeController: [new AbortController(), () => { }],
    customLine: [{ moveNumber: -1, moves: [], arrows: {} }, () => { }],
    returnedToNormalGame: [null, () => { }],
    analyzingMove: [false, () => { }],
    sandbox: [false, () => { }],
    suggesting: [false, () => { }],
    sandboxActions: { current: { enter: () => { }, exit: () => { }, suggest: () => { } } },
    openingName: [null, () => { }],
    retryMoment: [null, () => { }],
    depth: [15, () => { }],
    gameController: { back: () => { }, forward: () => { }, last: () => { }, first: () => { }, play: () => { }, pause: () => { }, togglePlay: () => { } },
})

export default function AnalyzeContextProvider(props: { children: React.ReactNode }) {
    const [data, setData] = useState<Data>({format: "fen", string: ""})
    const [pageState, setPageState] = useState<pageState>('default')
    const [game, setGame] = useState<move[]>([])
    const [players, setPlayers] = useState<players>([{ name: 'White', elo: '?' }, { name: 'Black', elo: '?' }])
    const [moveNumber, setMoveNumber] = useState(0)
    const [forward, setForward] = useState(true)
    const [animation, setAnimation] = useState(true)
    const [white, setWhite] = useState(true)
    const [playing, setPlaying] = useState(false)
    const [time, setTime] = useState(0)
    const [result, setResult] = useState<result>('')
    const [progress, setProgress] = useState(0)
    const [analysisStep, setAnalysisStep] = useState<AnalysisStep>(EMPTY_STEP)
    const [tab, setTab] = useState<tabs>('analyze')
    const [analyzeController, setAnalyzeController] = useState<AbortController>(() => new AbortController())
    const [customLine, setCustomLine] = useState<CustomLine>({ moveNumber: -1, moves: [], arrows: {} })
    const [returnedToNormalGame, setReturnedToNormalGame] = useState<square[]|null>(null)
    const [analyzingMove, setAnalyzingMove] = useState(false)
    const [sandbox, setSandbox] = useState(false)
    const [suggesting, setSuggesting] = useState(false)
    const sandboxActionsRef = useRef<SandboxActions>({ enter: () => { }, exit: () => { }, suggest: () => { } })
    const [openingName, setOpeningName] = useState<string|null>(null)
    const [retryMoment, setRetryMoment] = useState<RetryMoment|null>(null)
    const [depth, setDepth] = useState(15)

    const moveNumberRef = useRef(moveNumber)
    const customLineRef = useRef(customLine)
    const gameLengthRef = useRef(game.length)
    const analyzeControllerRef = useRef(analyzeController)
    const tabRef = useRef(tab)
    const pageStateRef = useRef(pageState)

    useEffect(() => {
        customLineRef.current = customLine
    }, [customLine])

    useEffect(() => {
        moveNumberRef.current = moveNumber
    }, [moveNumber])

    useEffect(() => {
        gameLengthRef.current = game.length
    }, [game.length])

    useEffect(() => {
        analyzeControllerRef.current = analyzeController
    }, [analyzeController])

    useEffect(() => {
        tabRef.current = tab
    }, [tab])

    useEffect(() => {
        pageStateRef.current = pageState
    }, [pageState])

    useEffect(() => {
        return () => analyzeControllerRef.current.abort()
    }, [])

    // A sandbox setup passes its FEN in the URL. Load it once and clean the URL.
    useEffect(() => {
        const params = new URLSearchParams(window.location.search)
        const fen = params.get("sandbox")
        if (!fen) return

        params.delete("sandbox")
        const query = params.toString()
        window.history.replaceState(null, "", `${window.location.pathname}${query ? `?${query}` : ""}`)

        setData({ format: "fen", string: fen, sandbox: true })
    }, [])

    // A bot game can hand a PGN to review. Load it once when the analyzer opens.
    useEffect(() => {
        const pgn = takeQueuedGameReview()
        if (!pgn) return
        setData({ format: "pgn", string: pgn })
    }, [])

    // Moving through the game from game controls opens the Moves tab.
    // A chart jump from Summary can still keep the Summary tab open.
    function showMovesFromSummary() {
        if (pageStateRef.current === 'analyze' && tabRef.current === 'summary') setTab('moves')
    }

    const gameController: Controller = {
        back: () => {
            showMovesFromSummary()
            if (customLineRef.current.moveNumber > 0) {
                setForward(false)
                setAnimation(true)
                setReturnedToNormalGame(null)
                setCustomLine(prev => ({ ...prev, moveNumber: prev.moveNumber - 1 }))
            } else if (customLineRef.current.moveNumber === 0) {
                setForward(false)
                setAnimation(true)
                setReturnedToNormalGame(customLineRef.current.moves[0].movement ?? null)
                setCustomLine({ moveNumber: -1, moves: [], arrows: {} })
            } else if (moveNumberRef.current > 0) {
                setForward(false)
                setAnimation(true)
                setReturnedToNormalGame(null)
                setMoveNumber(prev => prev - 1)
            }
        },
        forward: () => {
            showMovesFromSummary()
            setReturnedToNormalGame(null)
            if (customLineRef.current.moveNumber >= 0) {
                if (customLineRef.current.moveNumber < customLineRef.current.moves.length - 1) {
                    setForward(true)
                    setAnimation(true)
                    setCustomLine(prev => ({ ...prev, moveNumber: prev.moveNumber + 1 }))
                }
                return
            } else if (moveNumberRef.current < gameLengthRef.current - 1) {
                setForward(true)
                setAnimation(true)
                setMoveNumber(prev => prev + 1)
            }
        },
        first: () => {
            showMovesFromSummary()
            if (customLineRef.current.moveNumber >= 0) {
                setAnimation(false)
                setReturnedToNormalGame(customLineRef.current.moves[0].movement ?? null)
                setCustomLine({ moveNumber: -1, moves: [], arrows: {} })
            } else {
                setAnimation(false)
                setReturnedToNormalGame(null)
                setMoveNumber(0)
            }
        },
        last: () => {
            showMovesFromSummary()
            setReturnedToNormalGame(null)
            if (customLineRef.current.moveNumber >= 0) {
                setAnimation(false)
                setCustomLine(prev => ({ ...prev, moveNumber: prev.moves.length - 1 }))
            } else {
                setAnimation(false)
                setMoveNumber(gameLengthRef.current - 1)
            }
        },
        togglePlay: () => {
            setPlaying(prev => !prev)
        },
        play: () => {
            setPlaying(true)
        },
        pause: () => {
            setPlaying(false)
        }
    }

    return (
        <AnalyzeContext.Provider value={{ data: [data, setData], pageState: [pageState, setPageState], game: [game, setGame], players: [players, setPlayers], moveNumber: [moveNumber, setMoveNumber], forward: [forward, setForward], white: [white, setWhite], animation: [animation, setAnimation], playing: [playing, setPlaying], time: [time, setTime], result: [result, setResult], progress: [progress, setProgress], analysisStep: [analysisStep, setAnalysisStep], tab: [tab, setTab], analyzeController: [analyzeController, setAnalyzeController], customLine: [customLine, setCustomLine], returnedToNormalGame: [returnedToNormalGame, setReturnedToNormalGame], analyzingMove: [analyzingMove, setAnalyzingMove], sandbox: [sandbox, setSandbox], suggesting: [suggesting, setSuggesting], sandboxActions: sandboxActionsRef, openingName: [openingName, setOpeningName], retryMoment: [retryMoment, setRetryMoment], depth: [depth, setDepth], gameController }}>
            {props.children}
        </AnalyzeContext.Provider>
    )
}
