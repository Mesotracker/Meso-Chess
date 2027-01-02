export default function Trophy(props: { class: string, size?: number }) {
    return (
        <svg className={props.class} width={`${props.size ?? 28}px`} height={`${props.size ?? 28}px`} viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg">
            <path fillRule="evenodd" clipRule="evenodd" d="M6 3h12v2h2a1 1 0 0 1 1 1v2a4 4 0 0 1-4 4h-.4A6 6 0 0 1 13 15v1h2a1 1 0 0 1 1 1v2h2v2H6v-2h2v-2a1 1 0 0 1 1-1h2v-3a6 6 0 0 1-3.6-3H7a4 4 0 0 1-4-4V6a1 1 0 0 1 1-1h2V3zm0 4H5v1a2 2 0 0 0 1 1.7V7zm12 0v2.7A2 2 0 0 0 19 8V7h-1zM8 5v4.5a4 4 0 0 0 8 0V5H8z" />
        </svg>
    )
}
