export default function Bot(props: { class: string, size?: number }) {
    return (
        <svg className={props.class} width={`${props.size ?? 28}px`} height={`${props.size ?? 28}px`} viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg">
            <path fillRule="evenodd" clipRule="evenodd" d="M11 2h2v2.2A6 6 0 0 1 18 10v7a3 3 0 0 1-3 3H9a3 3 0 0 1-3-3v-7a6 6 0 0 1 5-5.8V2zm-2 7.5a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3zm6 0a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3zM9 15.5v1.2h6v-1.2H9z" />
        </svg>
    )
}
