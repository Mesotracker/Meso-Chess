export default function Chart(props: { class?: string, size?: number }) {
    return (
        <svg className={props.class} width={props.size ?? 30} height={props.size ?? 30} viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
            <path d="M3 3h2v16h16v2H3V3zm5 10h3v6H8v-6zm5-5h3v11h-3V8zm5-4h3v15h-3V4z" />
        </svg>
    )
}
