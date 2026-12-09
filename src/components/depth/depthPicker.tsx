"use client"

import { DEPTH_LEVELS } from "@/engine/depth"

export default function DepthPicker(props: {
    value: number,
    onChange: (depth: number) => void,
    disabled?: boolean,
    label?: string,
}) {
    return (
        <div className="flex flex-row flex-wrap items-center gap-2">
            <span className="text-xs uppercase tracking-wide font-bold text-foregroundGrey">{props.label ?? "Scan depth"}</span>
            <div className="flex flex-row flex-wrap gap-1.5">
                {DEPTH_LEVELS.map(level => {
                    const selected = props.value === level.depth

                    return (
                        <button
                            key={level.id}
                            type="button"
                            title={`${level.detail} Depth ${level.depth}.`}
                            aria-pressed={selected}
                            disabled={props.disabled}
                            onClick={() => props.onChange(level.depth)}
                            className={`px-2.5 py-1.5 rounded-borderRoundness text-xs font-bold transition-colors disabled:opacity-60 disabled:cursor-not-allowed ${selected ? "bg-backgroundBoxBoxHighlighted text-black" : "bg-backgroundBoxBox text-foregroundGrey hover:bg-backgroundBoxBoxHover hover:text-foregroundHighlighted"}`}
                        >
                            {level.label} <span className={selected ? "opacity-70" : "opacity-60"}>d{level.depth}</span>
                        </button>
                    )
                })}
            </div>
        </div>
    )
}
