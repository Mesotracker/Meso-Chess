"use client"

import React, { useEffect, useMemo, useState, useRef, useContext } from "react"

import Board, { drag, gameStartSound } from "./board"
import Clock from "./clock"
import Name from "./name"
import Evaluation from "./evaluation"
import { AnalyzeContext, CustomLine } from "@/context/analyze"
import { createEngineWorker, createReviewPool, formatSquare, getCastle, getEngineSettings, invertColor, materialForWhite, move, openings, parseMove, parsePGNWithPool, parsePosition, prepareStockfish, result, square } from "@/engine/stockfish"
import type { ReviewWorkerPool } from "@/engine/stockfish"
import { Chess, PieceSymbol, WHITE } from "chess.js"
import { wasmSupported, wasmThreadsSupported } from "@/engine/wasmChecks"
import { pushPageWarning, pushPageError } from "@/components/errors/pageErrors"
import { ErrorsContext } from "@/context/errors"
import { maxVertical, navTop } from "../../../tailwind.config"
import { ConfigContext } from "@/context/config"
import GameButtons from "../menu/analysis/gameButtons"
import { fetchReportOpenings } from "@/engine/playerReport"
import { findOpening, getOpeningBookIndex } from "@/engine/openings"
import { getCachedGameReview, rememberRecentReview, saveGameReview } from "@/engine/gameReview"
import { isInsufficientMaterialDraw } from "@/engine/drawRules"

// const NOT_SUPPORTED_WASM_THREADS_WARNING = ['WebAssembly threads not supported', 'The app may run slower. Try updating your browser for better performance.']
const NOT_SUPPORTED_WASM_WARNING = ['WebAssembly not supported', 'The app may run very slow. Try updating your browser for better performance.']

export type arrow = square[]
export interface AllGameArrows { [key: number]: arrow[] }

export function getMoves(game: move[], moveNumber: number, customLine: CustomLine, returnedToNormalGame: square[] | null) {
    const previousMove = (() => {
        if (customLine.moveNumber === 0) {
            return game[moveNumber]
        }
        if (customLine.moveNumber > 0) {
            return customLine.moves[customLine.moveNumber - 1]
        }
        return game[moveNumber - 1]
    })()

    const move = (() => {
        if (customLine.moveNumber >= 0) {
            return customLine.moves[customLine.moveNumber]
        }
        return game[moveNumber]
    })()

    const nextMove = (() => {
        if (customLine.moveNumber >= 0) {
            return customLine.moves[customLine.moveNumber + 1]
        }
        if (returnedToNormalGame) {
            return { ...game[moveNumber], movement: returnedToNormalGame }
        }
        return game[moveNumber + 1]
    })()

    return { previousMove, move, nextMove }
}

function getArrows(arrows: AllGameArrows, moveNumber: number, customLine: CustomLine) {
    if (customLine.moveNumber < 0) {
        return arrows[moveNumber]
    }
    return customLine.arrows[customLine.moveNumber]
}

function getCustomResult(move?: move): result {
    if (!move) return ""

    const chess = new Chess(move.fen)
    const color = move.color

    if (chess.isCheckmate()) return color === WHITE ? "0-1" : "1-0"
    if (chess.isDraw() || isInsufficientMaterialDraw(chess)) return "1/2-1/2"
    return ""
}

export default function Game() {
    const [boardSize, setBoardSize] = useState(750)
    const [gameHeight, setGameHeight] = useState(850)
    const [arrows, setArrows] = useState<AllGameArrows>({0: []})
    const [gap, setGap] = useState(10)
    const [openings, setOpenings] = useState<openings>({ })
    const [drag, setDrag] = useState<drag>({is: false, id: ''})
    const [isNavTop, setIsNavTop] = useState(false)

    const analyzeContext = useContext(AnalyzeContext)
    const errorsContext = useContext(ErrorsContext)
    const configContext = useContext(ConfigContext)

    const [players, setPlayers] = analyzeContext.players
    const [time, setTime] = analyzeContext.time
    const [moveNumber, setMoveNumber] = analyzeContext.moveNumber
    const [game, setGame] = analyzeContext.game
    const [data] = analyzeContext.data
    const [, setPageState] = analyzeContext.pageState
    const [forward, setForward] = analyzeContext.forward
    const [animation, setAnimation] = analyzeContext.animation
    const [white, setWhite] = analyzeContext.white
    const [playing, setPlaying] = analyzeContext.playing
    const [result, setResult] = analyzeContext.result
    const setProgress = analyzeContext.progress[1]
    const [, setAnalysisStep] = analyzeContext.analysisStep
    const [, setOpeningName] = analyzeContext.openingName
    const [, setRetryMoment] = analyzeContext.retryMoment
    const [, setTab] = analyzeContext.tab
    const [analyzeController, setAnalyzeController] = analyzeContext.analyzeController
    const [customLine, setCustomLine] = analyzeContext.customLine
    const [returnedToNormalGame, setReturnedToNormalGame] = analyzeContext.returnedToNormalGame
    const [analyzingMove, setAnalyzingMove] = analyzeContext.analyzingMove
    const [sandbox, setSandbox] = analyzeContext.sandbox
    const [suggesting, setSuggesting] = analyzeContext.suggesting
    const sandboxActions = analyzeContext.sandboxActions
    const [depth] = analyzeContext.depth

    const gameController = analyzeContext.gameController

    const setErrors = errorsContext.errors[1]

    const [boardSounds] = configContext.boardSounds

    const componentRef = useRef<HTMLDivElement>(null)
    const gameRef = useRef<HTMLDivElement>(null)

    const intervalRef = useRef<NodeJS.Timeout>()

    const dragRef = useRef(drag)

    const engineWorkerRef = useRef<Worker | null>(null)
    const engineWaitersRef = useRef<((worker: Worker | null) => void)[]>([])

    const analyzingMoveRef = useRef<boolean>(analyzingMove)

    const sandboxSessionRef = useRef(0)
    const sandboxRef = useRef(sandbox)
    const currentFenRef = useRef<string | undefined>(undefined)

    const { previousMove, move, nextMove } = getMoves(game, moveNumber, customLine, returnedToNormalGame)
    const shownResult = customLine.moveNumber < 0 ? result : getCustomResult(move)

    // Captured pieces and material come straight from the shown position, so
    // moving through the game needs no extra state update and render.
    const captured = useMemo(() => {
        const nextCaptured: { white: PieceSymbol[], black: PieceSymbol[] } = { white: [], black: [] }
        for (let i = 0; i <= moveNumber && i < game.length; i++) {
            const entry = game[i]
            if (entry.capture) nextCaptured[entry.color === 'w' ? 'black' : 'white'].push(entry.capture)
        }
        for (let i = 0; i <= customLine.moveNumber; i++) {
            const entry = customLine.moves[i]
            if (entry?.capture) nextCaptured[entry.color === 'w' ? 'black' : 'white'].push(entry.capture)
        }
        return nextCaptured
    }, [game, moveNumber, customLine.moveNumber, customLine.moves])

    const materialAdvantage = useMemo(() => materialForWhite(move?.fen ?? ""), [move?.fen])

    useEffect(() => {
        analyzingMoveRef.current = analyzingMove
    }, [analyzingMove])

    useEffect(() => {
        sandboxRef.current = sandbox
    }, [sandbox])

    useEffect(() => {
        currentFenRef.current = move?.fen
    }, [move?.fen])

    // The sandbox panel lives in the menu, so it reaches the engine through
    // this ref. Refreshing it after every render keeps its closures current.
    useEffect(() => {
        sandboxActions.current = { enter: enterSandbox, exit: exitSandbox, suggest: suggestSandboxMove }
    })

    useEffect(() => {
        dragRef.current = drag
    }, [drag])

    useEffect(() => {
        const controller = new AbortController()
        let active = true

        fetchReportOpenings(controller.signal)
            .then(book => {
                if (active) setOpenings(book)
            })
            .catch(() => {})

        return () => {
            active = false
            controller.abort()
        }
    }, [])

    function waitForEngine() {
        if (engineWorkerRef.current) return Promise.resolve(engineWorkerRef.current)
        return new Promise<Worker | null>(resolve => {
            engineWaitersRef.current.push(resolve)
        })
    }

    useEffect(() => {
        let cancelled = false
        let started = false
        let stockfish: Worker | null = null
        let errorTimeout: ReturnType<typeof setTimeout> | undefined
        let startTimer: ReturnType<typeof setTimeout> | undefined

        function startEngine() {
            if (cancelled || started) return
            started = true

            if (!wasmThreadsSupported()) {
                if (!wasmSupported()) {
                    // Web Assembly not Supported
                    pushPageWarning(setErrors, NOT_SUPPORTED_WASM_WARNING[0], NOT_SUPPORTED_WASM_WARNING[1])
                }
            }

            engineWorkerRef.current = createEngineWorker(true)

            stockfish = engineWorkerRef.current
            if (!stockfish) return

            const { threads, hash } = getEngineSettings()

            errorTimeout = setTimeout(() => pushPageError(setErrors, 'The browser is having some troubles loading Stockfish', "If the app doesn't work properly try restarting the browser."), 15000)
            prepareStockfish(stockfish, threads, hash)
                .then(() => clearTimeout(errorTimeout))
                .catch(() => {})

            const waiters = engineWaitersRef.current
            engineWaitersRef.current = []
            waiters.forEach(resolve => resolve(stockfish))
        }

        function scheduleStart() {
            startTimer = setTimeout(startEngine, 300)
        }

        if (document.readyState === 'complete') {
            scheduleStart()
        } else {
            window.addEventListener('load', scheduleStart, { once: true })
        }

        return () => {
            cancelled = true
            clearTimeout(startTimer)
            clearTimeout(errorTimeout)
            window.removeEventListener('load', scheduleStart)
            if (stockfish) {
                if (engineWorkerRef.current === stockfish) engineWorkerRef.current = null
                stockfish.terminate()
            }
            const waiters = engineWaitersRef.current
            engineWaitersRef.current = []
            waiters.forEach(resolve => resolve(null))
        }
    }, [])

    useEffect(() => {
        // Do nothing when the animation flag is already off, so this effect
        // does not add a second render for every move.
        setAnimation(previous => previous ? false : previous)
    }, [moveNumber, customLine.moveNumber])

    useEffect(() => {
        clearInterval(intervalRef.current)
        if (playing) {
            function nextMove() {
                gameController.forward()
            }
            nextMove()
            intervalRef.current = setInterval(nextMove, 1000)
        } else {
            clearInterval(intervalRef.current)
        }

        return () => clearInterval(intervalRef.current)
    }, [playing])

    function createArrowsObject(length: number) {
        const newArrows: AllGameArrows = {}
        Array.from({ length }).forEach((_, i) => {
            newArrows[i] = []
        })

        return newArrows
    }

    function cleanArrows() {
        setArrows({ 0: [] })
    }

    function cleanCurrentArrows() {
        if (customLine.moveNumber < 0) {
            setArrows(prev => {return {...prev, [moveNumber]: []}})
        } else {
            setCustomLine(prev => ({ ...prev, arrows: { ...prev.arrows, [prev.moveNumber]: [] } }))
        }
    }

    function pushArrow(currentArrow: arrow) {
        if (customLine.moveNumber < 0) {
            const repeatedIndex = arrows[moveNumber].findIndex(arrow => JSON.stringify(arrow) === JSON.stringify(currentArrow))
            const isRepeated = repeatedIndex !== -1

            const newArrows = [...arrows[moveNumber]]

            if (isRepeated) {
                newArrows.splice(repeatedIndex, 1)
            } else {
                newArrows.push(currentArrow)
            }

            setArrows(prev => {return {...prev, [moveNumber]: newArrows}})
        } else {
            const repeatedIndex = customLine.arrows[customLine.moveNumber].findIndex(arrow => JSON.stringify(arrow) === JSON.stringify(currentArrow))
            const isRepeated = repeatedIndex !== -1

            const newArrows = [...customLine.arrows[customLine.moveNumber]]

            if (isRepeated) {
                newArrows.splice(repeatedIndex, 1)
            } else {
                newArrows.push(currentArrow)
            }

            setCustomLine(prev => ({ ...prev, arrows: { ...prev.arrows, [customLine.moveNumber]: newArrows } }))
        }
    }

    useEffect(() => {
        let lastPressed = 0
        function handleKeyDown(e: KeyboardEvent) {
            if (e.defaultPrevented) return

            const element = e.target
            if (element instanceof Element) {
                // Arrow keys do nothing on a button or a tab, so they still step
                // through the game after a click on one.
                const isArrow = e.key.startsWith('Arrow')
                const interactive = element.closest(isArrow
                    ? 'input, textarea, select, [contenteditable="true"], [role="slider"]'
                    : 'input, textarea, select, button, a, [contenteditable="true"], [role="slider"], [role="tab"], [role="button"]')
                if (interactive) return
            }

            const now = new Date().getTime()
            const minPressInterval = 25

            switch (e.key) {
                case 'ArrowLeft':
                    e.preventDefault()
                    if (dragRef.current.is) return
                    if (now - lastPressed < minPressInterval) return
                    if (analyzingMoveRef.current) return

                    gameController.back()

                    lastPressed = new Date().getTime()
                    break
                case 'ArrowRight':
                    e.preventDefault()
                    if (dragRef.current.is) return
                    if (now - lastPressed < minPressInterval) return
                    if (analyzingMoveRef.current) return

                    gameController.forward()

                    lastPressed = new Date().getTime()
                    break
                case 'ArrowUp':
                    e.preventDefault()
                    if (dragRef.current.is) return
                    if (now - lastPressed < minPressInterval) return
                    if (analyzingMoveRef.current) return

                    gameController.first()

                    lastPressed = new Date().getTime()
                    break
                case 'ArrowDown':
                    e.preventDefault()
                    if (dragRef.current.is) return
                    if (now - lastPressed < minPressInterval) return
                    if (analyzingMoveRef.current) return

                    gameController.last()

                    lastPressed = new Date().getTime()
                    break
                case ' ':
                    e.preventDefault()
                    if (dragRef.current.is) return
                    if (now - lastPressed < minPressInterval) return
                    if (analyzingMoveRef.current) return

                    gameController.togglePlay()

                    lastPressed = new Date().getTime()
                    break
            }
        }

        document.addEventListener('keydown', handleKeyDown)
        return () => document.removeEventListener('keydown', handleKeyDown)
    }, [])

    async function handlePGN(pgn: string, depth: number) {
        const PGN_ERROR = ['Error reading PGN', 'Please, provide a valid PGN.']

        sandboxSessionRef.current++
        setSandbox(false)
        setSuggesting(false)
        setAnalyzingMove(false)
        setPlaying(false)
        setRetryMoment(null)
        setPageState('loading')
        setProgress(0)
        setAnalysisStep({ current: 0, total: 0 })

        if (!pgn.trim()) {
            pushPageError(setErrors, PGN_ERROR[0], PGN_ERROR[1])
            setPageState('default')
            return
        }

        if (!wasmThreadsSupported()) {
            if (!wasmSupported()) {
                pushPageWarning(setErrors, NOT_SUPPORTED_WASM_WARNING[0], NOT_SUPPORTED_WASM_WARNING[1])
            } else {
                // pushPageWarning(setErrors, NOT_SUPPORTED_WASM_THREADS_WARNING[0], NOT_SUPPORTED_WASM_THREADS_WARNING[1])
            }
        }

        const controller = new AbortController()
        const signal = controller.signal
        setAnalyzeController(controller)

        const stockfish = engineWorkerRef.current ?? await waitForEngine()
        if (signal.aborted) {
            setPageState('default')
            return
        }
        if (!stockfish) {
            pushPageError(setErrors, 'Error analyzing game', 'The engine is not ready. Reload the page and try again.')
            setPageState('default')
            return
        }

        let applied = false
        let pool: ReviewWorkerPool | null = null

        try {
            const [bookResult, cached] = await Promise.all([
                fetchReportOpenings(signal).catch(error => {
                    if (signal.aborted) throw error
                    return {} as openings
                }),
                getCachedGameReview(pgn, depth),
            ])

            if (signal.aborted) throw new Error('canceled')

            const book = bookResult
            setOpenings(book)
            setOpeningName(findOpening(pgn, getOpeningBookIndex(book))?.name ?? null)

            if (cached) {
                setTime(cached.metadata.time)
                setPlayers(cached.metadata.players)
                setGame(cached.moves)
                setResult(cached.metadata.result)
                setAnimation(false)
                setArrows(createArrowsObject(cached.moves.length))
                setCustomLine({ moveNumber: -1, moves: [], arrows: {} })
                setReturnedToNormalGame(null)
                setAnalyzingMove(false)
                await rememberRecentReview(pgn, depth, cached.metadata, cached.moves)
                if (signal.aborted) throw new Error('canceled')
                applied = true
                setPageState('analyze')
                return
            }

            // Run the positions on separate single-threaded workers, like the
            // report scan. Parallel tiny searches finish a review faster than
            // one multi-threaded engine that syncs its threads on every move.
            pool = await createReviewPool(stockfish, getEngineSettings(), signal, undefined, true)
            if (signal.aborted) throw new Error('canceled')

            let lastStepUpdate = 0

            const { metadata, moves } = await parsePGNWithPool(
                pool.workers,
                pgn,
                depth,
                book,
                setProgress,
                signal,
                (_entry, index, total) => {
                    const totalMoves = Math.max(0, total - 1)
                    const now = Date.now()
                    if (index >= totalMoves || now - lastStepUpdate >= 100) {
                        lastStepUpdate = now
                        setAnalysisStep({ current: Math.min(index, totalMoves), total: totalMoves })
                    }
                }
            )

            if (signal.aborted) throw new Error('canceled')

            setTime(metadata.time)
            setPlayers(metadata.players)
            setGame(moves)
            setResult(metadata.result)
            setAnimation(false)
            setArrows(createArrowsObject(moves.length))
            setCustomLine({ moveNumber: -1, moves: [], arrows: {} })
            setReturnedToNormalGame(null)
            setAnalyzingMove(false)

            await saveGameReview(pgn, depth, metadata, moves)
            if (signal.aborted) throw new Error('canceled')

            if (boardSounds) setTimeout(() => gameStartSound.play(), 100)
            applied = true
            setPageState('analyze')
        } catch (e: any) {
            const message = e?.message
            if (signal.aborted || message === 'canceled' || e?.name === 'AbortError') {
                stockfish.postMessage('stop')
                setAnalyzeController(new AbortController())
            } else if (message === 'pgn') {
                pushPageError(setErrors, PGN_ERROR[0], PGN_ERROR[1])
            } else {
                pushPageError(setErrors, 'Error analyzing game', 'The game could not be analyzed. Try again.')
                setAnalyzeController(new AbortController())
            }

            setPageState('default')
        } finally {
            pool?.close()
            setProgress(0)
            setAnalysisStep({ current: 0, total: 0 })
            if (applied) setMoveNumber(0)
        }
    }

    async function handleFEN(fen: string, startInSandbox = false) {
        const FEN_ERROR = ['Error reading FEN', 'Please, provide a valid FEN.']
        const controller = new AbortController()
        const signal = controller.signal
        setAnalyzeController(controller)
        setOpeningName(null)
        setRetryMoment(null)
        setAnalysisStep({ current: 0, total: 0 })

        let move
        try {
            move = await new Promise<move>(async (resolve, reject) => {
                sandboxSessionRef.current++
                setSandbox(false)
                setSuggesting(false)
                setRetryMoment(null)

                setPageState('loading')

                setTime(0)
                setPlayers([{ name: 'White', elo: '?' }, { name: 'Black', elo: '?' }])
                setWhite(true)
                setPlaying(false)
                setMoveNumber(0)
                setResult("")
                setProgress(0)
                setCustomLine({ moveNumber: -1, moves: [], arrows: {} })
                setAnalyzingMove(false)
                cleanArrows()

                if (!fen) {
                    const chess = new Chess()
                    const fen = chess.fen()
                    const bestMove = chess.move({ from: "e2", to: "e4" })

                    const move: move = {
                        fen,
                        color: chess.turn(),
                        bestMove: [formatSquare(bestMove.from), formatSquare(bestMove.to)],
                        bestMoveSan: bestMove.san,
                        previousStaticEvals: [["cp", "-30"]]
                    }

                    setGame([move])
                    setPageState('default')
                    return
                }

                const stockfish = engineWorkerRef.current ?? await waitForEngine()
                if (!stockfish) {
                    reject(new Error('canceled'))
                    return
                }

                let chess
                try {
                    chess = new Chess(fen)
                } catch {
                    reject(new Error("fen"))
                    return
                }

                function handleAbort() {
                    reject(new Error('canceled'))
                    signal.removeEventListener('abort', handleAbort)
                }

                const move = await parsePosition(stockfish, chess, depth, signal, handleAbort)

                resolve(move)
            })
        } catch (e: any) {
            switch (e.message) {
                case 'fen':
                    pushPageError(setErrors, FEN_ERROR[0], FEN_ERROR[1])
                    break
                case 'canceled':
                    setAnalyzeController(new AbortController())
                    break
            }

            setPageState('default')
            setAnalysisStep({ current: 0, total: 0 })
            return
        }

        setGame([move])
        setPageState('analyzeCustom')
        setSandbox(startInSandbox)
        if (startInSandbox) setTab('moves')
        setAnalysisStep({ current: 0, total: 0 })
    }

    useEffect(() => {
        const { format, string, sandbox: startInSandbox } = data
        switch (format) {
            case "pgn":
                handlePGN(string, depth)
                break
            case "fen":
                handleFEN(string, Boolean(startInSandbox))
                break
        }
    }, [data])

    useEffect(() => {
        function updateBoardSize() {
            const newGap = window.innerWidth < maxVertical ? 6 : 10
            setGap(newGap)

            const component = componentRef.current
            const statusBar = component?.getElementsByTagName('div')[0]

            const componentHeight = component?.offsetHeight ?? 0
            const statusBarHeight = statusBar?.offsetHeight ?? 0
            const gapHeight = newGap

            const nav = document.getElementsByTagName("nav")[0]
            const navWidth = nav?.offsetWidth ?? 0
            const navHeight = nav?.offsetHeight ?? 0
            const evalWidth = 36
            const menuWidth = 400
            const boardMenuWidth = 17
            const gapWidth = 8
            const paddingWidth = 16

            const isNavTop = window.innerWidth < navTop
            setIsNavTop(isNavTop)

            if (isNavTop) {
                const paddingWidth = 8
                const gameButtonsHeight = 40

                const boardHeight = window.innerHeight - (navHeight + paddingWidth + evalWidth + gapWidth + statusBarHeight + gapWidth + gapWidth + statusBarHeight + gapHeight + gameButtonsHeight + gapHeight + boardMenuWidth + paddingWidth)
                const maxWidth = window.innerWidth - (paddingWidth + paddingWidth)

                const newBoardSize = roundBoardSize(Math.min(boardHeight, maxWidth))

                setBoardSize(newBoardSize)
                setGameHeight(newBoardSize)

                return
            }

            const isVertical = window.innerWidth < maxVertical
            
            if (isVertical) {
                const paddingWidth = 8
                const evalWidth = 28
                const gameButtonsHeight = 69

                const boardHeight = window.innerHeight - ((statusBarHeight * 2) + (gapHeight * 3) + (paddingWidth * 2) + gameButtonsHeight)
                const maxWidth = window.innerWidth - (navWidth + paddingWidth + evalWidth + gapHeight + gapWidth + boardMenuWidth + paddingWidth)

                const newBoardSize = roundBoardSize(Math.min(boardHeight, maxWidth))

                setBoardSize(newBoardSize)
                setGameHeight(newBoardSize + (statusBarHeight * 2) + (gapHeight * 2))

                return
            }

            const boardHeight = componentHeight - ((statusBarHeight * 2) + (gapHeight * 2))
            const maxWidth = window.innerWidth - (navWidth + paddingWidth + evalWidth + gapHeight + gapWidth + boardMenuWidth + gapWidth + menuWidth + paddingWidth)

            const newBoardSize = roundBoardSize(Math.min(boardHeight, maxWidth))

            setBoardSize(newBoardSize)
            setGameHeight(newBoardSize + (statusBarHeight * 2) + (gapHeight * 2))
        }

        updateBoardSize()

        window.addEventListener('resize', updateBoardSize)

        return () => window.removeEventListener('resize', updateBoardSize)
    }, [])

    function roundBoardSize(boardSize: number) {
        return Math.round(boardSize / 8) * 8
    }

    function sliceCustomArrows(arrows: AllGameArrows, moveNumber: number) {
        const newArrows: AllGameArrows = {}
        for (let i = 0; i <= moveNumber; i++) {
            if (!arrows[i]) newArrows[i] = []
            else newArrows[i] = arrows[i]
        }

        return newArrows
    }

    async function analyzeMove(previousFen: string, movement: { from: string, to: string, promotion?: PieceSymbol }, previousStaticEvals: string[][], animation: boolean, previousBestMoveSan?: string) {
        const session = sandboxSessionRef.current
        const chess = new Chess(previousFen)
        const unanalyzedMoveObj = chess.move(movement)

        const unanalyzedMove: move = {
            fen: unanalyzedMoveObj.after,
            movement: [formatSquare(movement.from), formatSquare(movement.to)],
            color: invertColor(unanalyzedMoveObj.color),
            capture: unanalyzedMoveObj.captured,
            castle: getCastle(unanalyzedMoveObj.san),
            san: unanalyzedMoveObj.san,
        }

        setAnimation(animation)
        setForward(true)
        setCustomLine(prev => ({ moveNumber: prev.moveNumber + 1, moves: [...prev.moves.slice(0, prev.moveNumber + 1), unanalyzedMove], arrows: sliceCustomArrows(prev.arrows, prev.moveNumber + 1) }))
        setAnalyzingMove(true)

        if (data.format === "fen") setPageState("analyzeCustom")

        const move = await new Promise<move>(async (resolve, reject) => {
            const signal = analyzeController.signal

            function handleAbort() {
                reject(new Error('canceled'))
                signal.removeEventListener('abort', handleAbort)
            }

            const stockfish = engineWorkerRef.current ?? await waitForEngine()
            if (!stockfish) {
                reject(new Error('canceled'))
                return
            }

            const chess = new Chess(previousFen)
            const move = chess.move(movement)

            const analyzedMovement = await parseMove(stockfish, depth, move, chess, previousStaticEvals, previousBestMoveSan, openings, handleAbort, signal)
            resolve(analyzedMovement)
        })

        // Leaving the sandbox or loading a new game clears the line; a result
        // that arrives afterwards must not put the old line back on the board.
        if (session !== sandboxSessionRef.current) {
            setAnimation(false)
            setAnalyzingMove(false)
            return
        }

        setAnimation(false)
        setAnalyzingMove(false)
        setCustomLine(prev => ({ ...prev, moveNumber: prev.moveNumber, moves: [...prev.moves.slice(0, prev.moveNumber), move] }))
    }

    function enterSandbox() {
        setPlaying(false)
        setAnimation(false)
        setRetryMoment(null)
        setCustomLine({ moveNumber: -1, moves: [], arrows: {} })
        setReturnedToNormalGame(null)
        setSandbox(true)
        setTab('moves')
    }

    function exitSandbox() {
        sandboxSessionRef.current++
        setSandbox(false)
        setSuggesting(false)
        setPlaying(false)
        setAnimation(false)
        setAnalyzingMove(false)
        setRetryMoment(null)
        setCustomLine({ moveNumber: -1, moves: [], arrows: {} })
        setReturnedToNormalGame(null)
    }

    async function suggestSandboxMove() {
        if (!sandboxRef.current || suggesting || analyzingMove) return

        const current = move
        if (!current?.fen) return

        const fen = current.fen
        let chess: Chess
        try {
            chess = new Chess(fen)
        } catch {
            return
        }
        if (chess.isGameOver() || isInsufficientMaterialDraw(chess)) return

        const stockfish = engineWorkerRef.current ?? await waitForEngine()
        if (!stockfish) return

        const session = sandboxSessionRef.current
        setSuggesting(true)

        try {
            const suggestion = await parsePosition(stockfish, new Chess(fen), depth, analyzeController.signal, () => { })

            if (session !== sandboxSessionRef.current || !sandboxRef.current) return
            if (currentFenRef.current !== fen) return
            if (!suggestion.bestMoveSan) return

            const best = chess.move(suggestion.bestMoveSan)
            if (!best) return

            await analyzeMove(fen, { from: best.from, to: best.to, promotion: best.promotion }, current.previousStaticEvals ?? [], true, current.bestMoveSan)
        } catch {
            // A cancelled search leaves the sandbox where it is.
        } finally {
            if (session === sandboxSessionRef.current) setSuggesting(false)
        }
    }

    function formatTime(seconds: number): string {
        const noTime = '--:--'

        const toTwoDigits = (num: number) => {
            return String(num).padStart(2, '0')
        }

        const getMinutes = (seconds: number) => {
            return [Math.floor(seconds / 60), seconds % 60]
        }

        const getHours = (minutes: number) => {
            return Math.ceil(minutes / 60)
        }

        const getDays = (hours: number) => {
            return Math.ceil(hours / 24)
        }

        const [minutes, restSeconds] = getMinutes(seconds)

        if (minutes) {
            const hours = getHours(minutes)
            if (hours > 2) {
                const days = getDays(hours)
                if (days > 2) {
                    return `${days} days`
                }
                return `${hours} ${hours > 1 ? 'hours' : 'hour'}`
            }
            return `${toTwoDigits(minutes)}:${toTwoDigits(restSeconds)}`
        }
        if (restSeconds) return `${toTwoDigits(minutes)}:${toTwoDigits(restSeconds)}`
        return noTime
    }

    return (
    <div className="flex flex-col gap-[6px]">
        <div ref={gameRef} tabIndex={0} style={{ gap: gap }} className="h-full flex navTop:flex-row flex-col outline-none">
            <div style={{ [isNavTop ? "width" : "height"]: gameHeight }} className="flex navTop:flex-row flex-col items-center">
                <Evaluation size={boardSize} navTop={isNavTop} white={white} advantage={analyzingMove ? previousMove?.previousStaticEvals?.[0] ?? ["cp", "0"] : move?.previousStaticEvals?.[0] ?? ['cp', "0"]} whiteMoving={(analyzingMove ? previousMove?.color ?? WHITE : move?.color ?? WHITE) === WHITE} />
            </div>
            <div ref={componentRef} style={{ gap: gap }} className="h-full flex flex-col justify-start">
                <div style={{ width: boardSize }} className="flex flex-row justify-between">
                    <Name materialAdvantage={materialAdvantage} captured={captured[white ? 'black' : 'white']} white={!white}>{`${players[white ? 1 : 0].name} ${players[white ? 1 : 0].elo !== 'NOELO' ? `(${players[white ? 1 : 0].elo})` : ''}`}</Name>
                    <Clock white={!white} colorMoving={game[moveNumber]?.color}>{formatTime(time)}</Clock>
                </div>
                <Board
                    setPlaying={setPlaying}
                    cleanArrows={cleanCurrentArrows}
                    arrows={getArrows(arrows, moveNumber, customLine)}
                    forward={forward}
                    moveRating={move?.moveRating}
                    bestMove={move?.bestMove}
                    previousBestMove={previousMove?.bestMove}
                    move={move?.movement}
                    nextMove={nextMove?.movement}
                    fen={move?.fen}
                    nextFen={nextMove?.fen}
                    boardSize={boardSize}
                    white={white}
                    animation={animation}
                    gameEnded={(moveNumber === game.length - 1 && customLine.moveNumber < 0) || (customLine.moveNumber >= 0 && Boolean(shownResult))}
                    capture={move?.capture}
                    nextCapture={nextMove?.capture}
                    castle={move?.castle}
                    nextCastle={nextMove?.castle}
                    setAnimation={setAnimation}
                    result={shownResult}
                    pushArrow={pushArrow}
                    analyzeMove={analyzeMove}
                    previousStaticEvals={move?.previousStaticEvals}
                    analyzingMove={analyzingMove || suggesting}
                    drag={drag}
                    setDrag={setDrag}
                    bestMoveSan={move?.bestMoveSan}
                />
                <div style={{ width: boardSize }} className="flex flex-row justify-between">
                    <Name materialAdvantage={materialAdvantage} captured={captured[white ? 'white' : 'black']} white={white}>{`${players[white ? 0 : 1].name} ${players[white ? 0 : 1].elo !== 'NOELO' ? `(${players[white ? 0 : 1].elo})` : ''}`}</Name>
                    <Clock white={white} colorMoving={game[moveNumber]?.color}>{formatTime(time)}</Clock>
                </div>
            </div>
        </div>
        <div className="bg-backgroundBox flex-row justify-center rounded-borderRoundness vertical:hidden w-full navTop:flex hidden">
            <div className="max-w-[500px] w-full flex flex-row justify-center">
                <GameButtons />
            </div>
        </div>
    </div>
    )
}