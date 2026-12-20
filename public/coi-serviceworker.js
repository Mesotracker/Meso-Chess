// Some static hosts, such as GitHub Pages, cannot send the response headers
// that browsers need for shared memory threads. This worker adds those headers
// to page loads and worker scripts so Stockfish can use multiple threads on
// those hosts.
self.addEventListener("install", () => {
    self.skipWaiting()
})

self.addEventListener("activate", event => {
    event.waitUntil(self.clients.claim())
})

self.addEventListener("fetch", event => {
    const request = event.request
    if (request.cache === "only-if-cached" && request.mode !== "same-origin") return

    const url = new URL(request.url)
    if (url.origin !== self.location.origin) return

    const isPage = request.mode === "navigate"
    const isWorker = request.destination === "worker" || request.destination === "sharedworker"
    if (!isPage && !isWorker) return

    event.respondWith(
        fetch(request).then(response => {
            if (response.status === 0 || response.type === "opaqueredirect") return response

            const headers = new Headers(response.headers)
            headers.delete("content-encoding")
            headers.delete("content-length")
            headers.delete("transfer-encoding")
            headers.set("Cross-Origin-Embedder-Policy", "require-corp")
            headers.set("Cross-Origin-Opener-Policy", "same-origin")

            return new Response(response.body, {
                status: response.status,
                statusText: response.statusText,
                headers,
            })
        })
    )
})
