// Small browser cache for report data. IndexedDB keeps results across reloads.
// A memory map in front makes repeat reads instant and works when IndexedDB
// is not available (for example in tests or private browsing).

const DB_NAME = "meso-chess-cache"
const STORE_NAME = "entries"
const DB_VERSION = 1

interface CacheEntry<T> {
    value: T,
    at: number,
}

const memory = new Map<string, CacheEntry<unknown>>()
let dbPromise: Promise<IDBDatabase | null> | null = null

function openDb(): Promise<IDBDatabase | null> {
    if (dbPromise) return dbPromise
    if (typeof indexedDB === "undefined") {
        dbPromise = Promise.resolve(null)
        return dbPromise
    }

    dbPromise = new Promise(resolve => {
        try {
            const request = indexedDB.open(DB_NAME, DB_VERSION)

            request.onupgradeneeded = () => {
                const db = request.result
                if (!db.objectStoreNames.contains(STORE_NAME)) db.createObjectStore(STORE_NAME)
            }
            request.onsuccess = () => resolve(request.result)
            request.onerror = () => resolve(null)
            request.onblocked = () => resolve(null)
        } catch {
            resolve(null)
        }
    })

    return dbPromise
}

function isFresh(at: number, maxAgeMs?: number) {
    return maxAgeMs === undefined || Date.now() - at <= maxAgeMs
}

export async function cacheGet<T>(key: string, maxAgeMs?: number): Promise<T | null> {
    const local = memory.get(key) as CacheEntry<T> | undefined

    if (local) {
        if (isFresh(local.at, maxAgeMs)) return local.value
        memory.delete(key)
    }

    const db = await openDb()
    if (!db) return null

    return new Promise(resolve => {
        try {
            const request = db.transaction(STORE_NAME, "readonly").objectStore(STORE_NAME).get(key)

            request.onsuccess = () => {
                const entry = request.result as CacheEntry<T> | undefined

                if (!entry || typeof entry.at !== "number") {
                    resolve(null)
                    return
                }

                if (!isFresh(entry.at, maxAgeMs)) {
                    resolve(null)
                    return
                }

                memory.set(key, entry)
                resolve(entry.value)
            }
            request.onerror = () => resolve(null)
        } catch {
            resolve(null)
        }
    })
}

export async function cacheSet<T>(key: string, value: T): Promise<void> {
    const entry: CacheEntry<T> = { value, at: Date.now() }
    memory.set(key, entry)

    const db = await openDb()
    if (!db) return

    return new Promise(resolve => {
        try {
            const transaction = db.transaction(STORE_NAME, "readwrite")
            transaction.objectStore(STORE_NAME).put(entry, key)
            transaction.oncomplete = () => resolve()
            transaction.onerror = () => resolve()
            transaction.onabort = () => resolve()
        } catch {
            resolve()
        }
    })
}

export async function cacheDelete(key: string): Promise<void> {
    memory.delete(key)

    const db = await openDb()
    if (!db) return

    return new Promise(resolve => {
        try {
            const transaction = db.transaction(STORE_NAME, "readwrite")
            transaction.objectStore(STORE_NAME).delete(key)
            transaction.oncomplete = () => resolve()
            transaction.onerror = () => resolve()
            transaction.onabort = () => resolve()
        } catch {
            resolve()
        }
    })
}

export async function cacheGetMany<T>(keys: string[]): Promise<Map<string, T>> {
    const results = new Map<string, T>()
    if (!keys.length) return results

    const missing: string[] = []

    for (const key of keys) {
        const local = memory.get(key) as CacheEntry<T> | undefined
        if (local) results.set(key, local.value)
        else missing.push(key)
    }

    if (!missing.length) return results

    const db = await openDb()
    if (!db) return results

    return new Promise(resolve => {
        try {
            const store = db.transaction(STORE_NAME, "readonly").objectStore(STORE_NAME)
            let remaining = missing.length

            const finish = () => {
                remaining--
                if (remaining <= 0) resolve(results)
            }

            for (const key of missing) {
                const request = store.get(key)

                request.onsuccess = () => {
                    const entry = request.result as CacheEntry<T> | undefined

                    if (entry && typeof entry.at === "number") {
                        memory.set(key, entry)
                        results.set(key, entry.value)
                    }

                    finish()
                }
                request.onerror = finish
            }
        } catch {
            resolve(results)
        }
    })
}

export async function cacheSetMany<T>(entries: { key: string, value: T }[]): Promise<void> {
    if (!entries.length) return

    const at = Date.now()

    for (const entry of entries) {
        memory.set(entry.key, { value: entry.value, at })
    }

    const db = await openDb()
    if (!db) return

    return new Promise(resolve => {
        try {
            const transaction = db.transaction(STORE_NAME, "readwrite")
            const store = transaction.objectStore(STORE_NAME)

            for (const entry of entries) {
                store.put({ value: entry.value, at }, entry.key)
            }

            transaction.oncomplete = () => resolve()
            transaction.onerror = () => resolve()
            transaction.onabort = () => resolve()
        } catch {
            resolve()
        }
    })
}

// Memory-only helper for data that is cheap to fetch and should not persist.
export function clearMemoryCache() {
    memory.clear()
}
