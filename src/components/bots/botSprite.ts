export function botSpriteSrc(id: string) {
    return `${process.env.NEXT_PUBLIC_BASE_PATH ?? ""}/images/bots/${id}.svg`
}
