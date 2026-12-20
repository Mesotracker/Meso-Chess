"use client"

import { useEffect } from "react"

const RELOAD_KEY = "meso:isolation-reload"

// Registers a small service worker on static hosts so the page can use
// SharedArrayBuffer and the multi-threaded engine. It reloads the page once
// after the worker takes control, then stops once the page is isolated.
export default function CoiServiceWorker() {
    useEffect(() => {
        if (typeof window === "undefined") return
        if (!("serviceWorker" in navigator)) return
        if (window.crossOriginIsolated) return
        if (typeof SharedArrayBuffer === "function") return
        if (!window.isSecureContext) return

        const basePath = process.env.NEXT_PUBLIC_BASE_PATH ?? ""
        const scriptUrl = `${basePath}/coi-serviceworker.js`
        const scope = `${basePath}/`

        if (sessionStorage.getItem(RELOAD_KEY)) {
            // The reload did not make the page isolated. Remove the worker so
            // the page can keep running with one thread and no reload loop.
            navigator.serviceWorker.getRegistrations()
                .then(registrations => Promise.all(registrations
                    .filter(registration => registration.active?.scriptURL.includes("coi-serviceworker.js"))
                    .map(registration => registration.unregister())))
                .catch(() => { })
            return
        }

        const reloadOnce = () => {
            if (sessionStorage.getItem(RELOAD_KEY)) return

            try {
                sessionStorage.setItem(RELOAD_KEY, "1")
            } catch {
                return
            }

            window.location.reload()
        }

        navigator.serviceWorker.register(scriptUrl, { scope })
            .then(async () => {
                await navigator.serviceWorker.ready

                if (navigator.serviceWorker.controller) {
                    reloadOnce()
                    return
                }

                navigator.serviceWorker.addEventListener("controllerchange", reloadOnce, { once: true })
            })
            .catch(() => { })
    }, [])

    return null
}
