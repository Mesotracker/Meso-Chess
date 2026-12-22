const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]

export function formatReportDate(timestamp: number, includeYear = true) {
    const date = new Date(timestamp)
    const day = `${MONTHS[date.getMonth()]} ${date.getDate()}`
    return includeYear ? `${day}, ${date.getFullYear()}` : day
}

export function formatReportDay(timestamp: number) {
    return formatReportDate(timestamp, false)
}

// End is exclusive, so the last covered moment is end - 1.
export function formatReportWindow(start: number, end: number) {
    const endTime = end - 1
    const sameYear = new Date(start).getFullYear() === new Date(endTime).getFullYear()

    return sameYear
        ? `${formatReportDay(start)} – ${formatReportDate(endTime)}`
        : `${formatReportDate(start)} – ${formatReportDate(endTime)}`
}

export function formatReportDayKey(key: string) {
    const [year, month, day] = key.split("-").map(Number)
    return formatReportDate(new Date(year, month - 1, day).getTime())
}

export function capitalize(value: string) {
    if (!value) return value
    return value[0].toUpperCase() + value.substring(1).toLowerCase()
}

// Short time span for a scan estimate, for example "45 s", "2 min" or
// "1 min 20 s".
export function formatTimeRemaining(milliseconds: number) {
    const seconds = Math.max(1, Math.round(milliseconds / 1000))
    if (seconds < 60) return `${seconds} s`

    const minutes = Math.floor(seconds / 60)
    const restSeconds = seconds % 60
    if (minutes < 60) return restSeconds === 0 ? `${minutes} min` : `${minutes} min ${restSeconds} s`

    const hours = Math.floor(minutes / 60)
    const restMinutes = minutes % 60
    return restMinutes === 0 ? `${hours} h` : `${hours} h ${restMinutes} min`
}
