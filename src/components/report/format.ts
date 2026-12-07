const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]

export function formatReportDate(timestamp: number, includeYear = true) {
    const date = new Date(timestamp)
    const day = `${MONTHS[date.getMonth()]} ${date.getDate()}`
    return includeYear ? `${day}, ${date.getFullYear()}` : day
}

export function formatReportDay(timestamp: number) {
    return formatReportDate(timestamp, false)
}

export function capitalize(value: string) {
    if (!value) return value
    return value[0].toUpperCase() + value.substring(1).toLowerCase()
}
