"use client"

import { useContext, useEffect, useRef, useState } from "react"
import { AnalyzeContext } from "@/context/analyze"

import Lens from "../svg/lens"
import Form from "./analyze/form"
import Loading from "./loading/loading"
import GameButtons from "./analysis/gameButtons"
import Pawn from "../svg/pawn"
import SelectChessComGame from "./analyze/selectChessCom"
import Star from "../svg/star"
import BoardIcon from "../svg/boardIcon"
import Summary from "./analysis/summary/summary"
import Moves from "./analysis/moves/moves"
import getOverallGameComment from "./analysis/moves/overallGameComment"
import SelectLichessOrgGame from "./analyze/selectLichessOrg"
import SandboxPanel from "./analysis/sandboxBar"
import RecentReviews from "./analyze/recentReviews"

export type platform = "chessCom" | "lichessOrg"

export default function Menu() {
    const [username, setUsername] = useState<{platform: platform, username: string}>({platform: "chessCom", username: ""})

    const [selected, select] = useState(0)

    const [overallGameComment, setOverallGameComment] = useState("")

    const analyzeContext = useContext(AnalyzeContext)

    const [tab, setTab] = analyzeContext.tab
    const [pageState] = analyzeContext.pageState
    const [data, setData] = analyzeContext.data
    const [game] = analyzeContext.game
    const [players] = analyzeContext.players
    const [result] = analyzeContext.result
    const [moveNumber, setMoveNumber] = analyzeContext.moveNumber
    const [analyzeController] = analyzeContext.analyzeController
    const [analyzingMove] = analyzeContext.analyzingMove
    const setAnimation = analyzeContext.animation[1]
    const setForward = analyzeContext.forward[1]
    const [customLine, setCustomLine] = analyzeContext.customLine
    const [returnedToNormalGame] = analyzeContext.returnedToNormalGame
    const [depth, setDepth] = analyzeContext.depth
    const [sandbox] = analyzeContext.sandbox
    const [openingName] = analyzeContext.openingName

    const menuRef = useRef<HTMLDivElement>(null)

    useEffect(() => {
        if (pageState === 'default') setTab('analyze')
        if (pageState === 'loading') setTab('analyze')
        if (pageState === 'analyze') setTab('summary')
        switch (pageState) {
            case 'default':
                setTab('analyze')
                break
            case 'loading':
                setTab('analyze')
                break
            case 'analyze':
                setTab('summary')
                break
            case 'analyzeCustom':
                setTab('moves')
                break
        }
    }, [pageState])

    useEffect(() => {
        if (pageState !== "default") return
        if (username.username) {
            setTab('selectGame')
        } else {
            setTab('analyze')
        }
    }, [username])

    const { format } = data

    useEffect(() => {
        const playerNames = players.map(player => player.name) as [ string, string ]
        setOverallGameComment(getOverallGameComment(playerNames, result, game, openingName))
    }, [players, result, game, openingName])

    function stopSelecting() {
        setUsername({platform: 'chessCom', username: ''})
    }

    interface Tab {
        label: string,
        state: typeof tab,
        icon: (className: string) => React.ReactNode,
        show: boolean,
        onClick: () => void
    }

    const tabs: Tab[] = [
        { label: `Analize${pageState === 'analyze' || pageState === 'analyzeCustom' ? ' new' : ''} Game`, state: "analyze", icon: (className: string) => <Lens class={className} size={20} />, show: true, onClick: () => { if (pageState === 'analyze' || pageState === 'analyzeCustom') setData({ format: "fen", string: "" }); if (tab === 'selectGame') stopSelecting() } },
        { label: "Choose Game", state: "selectGame", icon: (className: string) => <Pawn class={className} size={20} />, show: tab === 'selectGame', onClick: () => { } },
        { label: "Summary", state: "summary", icon: (className: string) => <Star class={className} size={20} />, show: pageState === 'analyze' && !sandbox, onClick: () => { } },
        { label: "Moves", state: 'moves', icon: (className: string) => <BoardIcon class={className} size={20} />, show: pageState === 'analyze' || pageState === "analyzeCustom", onClick: () => { } }
    ]

    return (
        <div ref={menuRef} className="vertical:h-full w-full max-w-[500px] pb-8 vertical:pb-0 vertical:min-h-0 navTop:min-h-[600px] min-h-[380px] select-text bg-backgroundBox rounded-borderRoundness flex-grow shrink-0 navTop:shrink vertical:max-w-[500px] vertical:min-w-[400px] flex flex-col gap-4 overflow-hidden">
            <menu className="flex flex-row relative select-none sticky top-0 z-20 bg-backgroundBox">
                {tabs.map((t, i) => {
                    if (!t.show) return

                    const isSelected = tab === t.state
                    return <button role="tab" key={i} onClick={() => { setTab(t.state); t.onClick() }} className={`w-full flex flex-col gap-1 group items-center py-2 text-sm outline-none ${isSelected ? 'text-foreground' : 'bg-backgroundBoxBoxDisabled text-foregroundGrey cursor-pointer transition-colors hover:text-foregroundHighlighted'}`}>{t.icon(isSelected ? "fill-foreground" : "fill-foregroundGrey transition-colors group-hover:fill-foregroundHighlighted")}<span className="mobile:block hidden">{t.label}</span></button>
                })}
            </menu>
            {pageState === 'analyze' || pageState === 'analyzeCustom' ? <div className="px-4"><SandboxPanel /></div> : ''}
            <div className="overflow-y-auto flex-1 min-h-0 flex flex-col">
                {pageState === 'default' && tab === 'analyze' ? <><Form setData={setData} selectGame={(username: string, platform: platform) => { setUsername({platform, username}) }} depth={[depth, setDepth]} selected={[selected, select]} /><RecentReviews /></> : ''}
                {pageState === 'default' && tab === 'selectGame' && username.platform === "chessCom" && username.username ? <SelectChessComGame stopSelecting={stopSelecting} username={username.username} depth={depth} /> : ''}
                {pageState === 'default' && tab === 'selectGame' && username.platform === "lichessOrg" && username.username ? <SelectLichessOrgGame stopSelecting={stopSelecting} username={username.username} depth={depth} /> : ''}

                {pageState === 'loading' && tab === 'analyze' ? <Loading format={format} analyzeController={analyzeController} /> : ''}

                {pageState === 'analyze' && tab === 'summary' ? <Summary setAnimation={setAnimation} setForward={setForward} setMoveNumber={setMoveNumber} moveNumber={moveNumber} players={players} result={result} moves={game} container={menuRef.current as HTMLElement} /> : ''}
                {pageState === 'analyze' && tab === 'moves' ? (
                    sandbox ? (
                        <Moves
                            container={menuRef.current as HTMLElement}
                            moves={[...game.slice(0, moveNumber + 1), ...customLine.moves]}
                            overallGameComment={overallGameComment}
                            moveNumber={moveNumber + 1 + customLine.moveNumber}
                            setMoveNumber={newMoveNumber => setCustomLine(prev => ({ ...prev, moveNumber: Math.min(prev.moves.length - 1, Math.max(-1, newMoveNumber - moveNumber - 1)) }))}
                            analyzingMove={analyzingMove}
                            setAnimation={setAnimation}
                            setForward={setForward}
                            customLine={customLine}
                            returnedToNormalGame={returnedToNormalGame}
                            showKeyMomentNav={false}
                        />
                    ) : (
                        <Moves container={menuRef.current as HTMLElement} moves={game} overallGameComment={overallGameComment} moveNumber={moveNumber} setMoveNumber={setMoveNumber} analyzingMove={analyzingMove} setAnimation={setAnimation} setForward={setForward} customLine={customLine} returnedToNormalGame={returnedToNormalGame} />
                    )
                ) : ''}

                {pageState === 'analyzeCustom' && tab === 'moves' ? <Moves container={menuRef.current as HTMLElement} moves={[game[0], ...customLine.moves]} overallGameComment={overallGameComment} moveNumber={customLine.moveNumber + 1} setMoveNumber={moveNumber => setCustomLine(prev => ({ ...prev, moveNumber: moveNumber - 1 }))} analyzingMove={analyzingMove} setAnimation={setAnimation} setForward={setForward} customLine={customLine} returnedToNormalGame={returnedToNormalGame} showKeyMomentNav={false} /> : ''}
            </div>
            {pageState === 'analyze' || pageState === 'analyzeCustom' ? (
                <div className="flex-col gap-1 pb-1 items-center hidden vertical:flex">
                    <hr className="border-neutral-600 w-[85%]" />
                    <GameButtons />
                </div>
            ) : ''}
        </div>
    )
}