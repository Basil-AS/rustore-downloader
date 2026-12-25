// Shared by RuStore, Google Play and AppGallery. Keep this file byte-identical.
export const TRANSPORT_MODES = Object.freeze(["auto", "direct", "worker", "fallback"]);
export const RESILIENCE_VERSION = "2.3.2";

const BASE_COOLDOWN_MS = 15000;
const MAX_COOLDOWN_MS = 60000;
const RETRYABLE_HTTP = new Set([408, 429, 500, 502, 503, 504, 520, 521, 522, 523, 524, 525, 526]);

function safeStorage(kind = "localStorage") {
    try { return globalThis[kind] || null; } catch { return null; }
}

export function normalizeOrigin(value) {
    const raw = String(value || "").trim();
    if (!raw) return null;
    try {
        const url = new URL(raw);
        const isLocal = url.hostname === "localhost" || url.hostname === "127.0.0.1";
        if (url.protocol !== "https:" && !(url.protocol === "http:" && isLocal)) return null;
        if (url.username || url.password) return null;
        return url.origin;
    } catch {
        return null;
    }
}

export function parseOriginList(value) {
    const items = Array.isArray(value)
        ? value
        : String(value || "").split(/[\s,;]+/);
    const seen = new Set();
    const out = [];
    for (const item of items) {
        const origin = normalizeOrigin(item);
        if (origin && !seen.has(origin)) {
            seen.add(origin);
            out.push(origin);
        }
    }
    return out;
}

export function isRetryableStatus(status) {
    return RETRYABLE_HTTP.has(Number(status));
}

export function createCircuitBreaker({ baseMs = BASE_COOLDOWN_MS, maxMs = MAX_COOLDOWN_MS, now = () => Date.now() } = {}) {
    const state = new Map();
    return {
        isOpen(key) {
            const entry = state.get(key);
            return Boolean(entry && entry.until > now());
        },
        recordSuccess(key) {
            state.delete(key);
        },
        recordFailure(key, retryAfterSec = 0) {
            const prev = state.get(key);
            const failures = (prev?.failures || 0) + 1;
            const computed = Math.min(maxMs, baseMs * (2 ** Math.min(failures - 1, 3)));
            const delay = Math.max(computed, Number(retryAfterSec || 0) * 1000);
            state.set(key, { failures, until: now() + delay });
            return delay;
        },
        snapshot() {
            const current = now();
            const out = {};
            for (const [key, entry] of state.entries()) {
                if (entry.until > current) {
                    out[key] = { failures: entry.failures, remainingMs: entry.until - current };
                }
            }
            return out;
        },
        reset(key = null) {
            if (key === null) state.clear();
            else state.delete(key);
        }
    };
}

export function createResilientPool({
    store,
    primaryOrigin,
    sameOrigin = null,
    defaultFallbacks = [],
    storagePrefix = `apk-family:${store}`,
    now = () => Date.now()
}) {
    const breaker = createCircuitBreaker({ now });
    let lastRoute = null;
    let lastLatencyMs = null;
    let memoryMode = null;
    let memoryFallbacks = null;

    function getMode() {
        if (memoryMode) return memoryMode;
        const stored = safeStorage()?.getItem(`${storagePrefix}:mode`) || "";
        return TRANSPORT_MODES.includes(stored) ? stored : "auto";
    }

    function setMode(mode) {
        if (!TRANSPORT_MODES.includes(mode)) throw new Error(`Unknown transport mode: ${mode}`);
        memoryMode = mode;
        try { safeStorage()?.setItem(`${storagePrefix}:mode`, mode); } catch {}
        breaker.reset();
        return mode;
    }

    function getFallbacks() {
        const list = [];
        if (memoryFallbacks) {
            list.push(...memoryFallbacks);
        } else {
            try {
                const raw = safeStorage()?.getItem(`${storagePrefix}:fallbacks`) || "";
                list.push(...parseOriginList(raw));
            } catch {}
        }
        try {
            const urlParam = typeof location !== "undefined" ? new URLSearchParams(location.search).get("worker") : "";
            if (urlParam) list.unshift(...parseOriginList(urlParam));
        } catch {}
        list.push(...parseOriginList(defaultFallbacks));
        return parseOriginList(list);
    }

    function setFallbacks(value) {
        const parsed = parseOriginList(value);
        memoryFallbacks = parsed;
        try {
            if (parsed.length) safeStorage()?.setItem(`${storagePrefix}:fallbacks`, parsed.join("\n"));
            else safeStorage()?.removeItem(`${storagePrefix}:fallbacks`);
        } catch {}
        breaker.reset();
        return parsed;
    }

    function orderedWorkerOrigins() {
        const mode = getMode();
        const fallbacks = getFallbacks();
        const primary = normalizeOrigin(primaryOrigin);
        const local = normalizeOrigin(sameOrigin);
        const raw = mode === "fallback"
            ? [...fallbacks, local, primary]
            : [local, primary, ...fallbacks];
        const unique = parseOriginList(raw);
        const healthy = unique.filter(origin => !breaker.isOpen(origin));
        const cooling = unique.filter(origin => breaker.isOpen(origin));
        // Healthy origins first; cooling origins remain at the tail as last-resort probes.
        return [...healthy, ...cooling];
    }

    function activeOrigin() {
        const ordered = orderedWorkerOrigins();
        if (lastRoute && ordered.includes(lastRoute) && !breaker.isOpen(lastRoute)) return lastRoute;
        return ordered[0] || normalizeOrigin(primaryOrigin);
    }

    function markSuccess(origin, latencyMs = null) {
        breaker.recordSuccess(origin);
        lastRoute = origin;
        if (Number.isFinite(latencyMs)) lastLatencyMs = Math.round(latencyMs);
    }

    function markFailure(origin, retryAfterSec = 0) {
        return breaker.recordFailure(origin, retryAfterSec);
    }

    async function probeOrigins(fetcher = fetch, { path = "/api/health", timeoutMs = 6000 } = {}) {
        const origins = orderedWorkerOrigins();
        return Promise.all(origins.map(async origin => {
            const started = now();
            try {
                const response = await fetcher(`${origin}${path}`, {
                    cache: "no-store",
                    referrerPolicy: "no-referrer",
                    headers: { Accept: "application/json" },
                    signal: AbortSignal.timeout(timeoutMs)
                });
                const latencyMs = Math.max(0, Math.round(now() - started));
                let data = null;
                try { data = await response.json(); } catch {}
                const ok = Boolean(response.ok && data?.ok === true);
                if (ok) markSuccess(origin, latencyMs);
                else if (isRetryableStatus(response.status)) markFailure(origin);
                return { origin, ok, status: response.status, latencyMs, data };
            } catch (error) {
                const latencyMs = Math.max(0, Math.round(now() - started));
                markFailure(origin);
                return { origin, ok: false, status: 0, latencyMs, error: error?.message || String(error) };
            }
        }));
    }

    function getTelemetry() {
        return {
            store,
            resilienceVersion: RESILIENCE_VERSION,
            mode: getMode(),
            primaryOrigin: normalizeOrigin(primaryOrigin),
            activeOrigin: activeOrigin(),
            fallbacks: getFallbacks(),
            lastRoute,
            lastLatencyMs,
            openCircuits: breaker.snapshot()
        };
    }

    return Object.freeze({
        getMode,
        setMode,
        getFallbacks,
        setFallbacks,
        orderedWorkerOrigins,
        activeOrigin,
        markSuccess,
        markFailure,
        isOpen: key => breaker.isOpen(key),
        reset: () => { breaker.reset(); lastRoute = null; lastLatencyMs = null; },
        probeOrigins,
        getTelemetry
    });
}
