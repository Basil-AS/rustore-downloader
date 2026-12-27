(() => {
    "use strict";

    const RUSTORE_ORIGIN = "https://backapi.rustore.ru";
    const PUBLIC_WEB_ORIGIN = "https://api.rustore.ru";
    const CLOUDFLARE_WORKER_ORIGIN = "https://rustore-downloader.basil-as.workers.dev";
    const CORSPROXY_ORIGIN = "https://corsproxy.io/";
    const FALLBACK_VERSION_CODE = "110802";
    const VERSION_CACHE_KEY = "rustore:version-code:v8";
    const RESPONSE_CACHE_PREFIX = "rustore:response:v10:";
    const DEFAULT_TIMEOUT_MS = 20000;
    const DIRECT_TIMEOUT_MS = 4000;
    const DIRECT_COOLDOWN_MS = 30000;
    const directCooldown = new Map();
    let lastTransport = null;
    const NO_TRANSPORT_MESSAGE = "Для доступа к RuStore API нужен серверный транспорт. Используйте Cloudflare Workers/Pages, Vercel или укажите CorsProxy API key.";

    function readSessionCache(key) {
        try {
            const raw = sessionStorage.getItem(key);
            if (!raw) return null;
            const entry = JSON.parse(raw);
            if (!entry || Date.now() > entry.expiresAt) {
                sessionStorage.removeItem(key);
                return null;
            }
            return entry.value;
        } catch { return null; }
    }

    function writeSessionCache(key, value, ttlMs) {
        try { sessionStorage.setItem(key, JSON.stringify({ value, expiresAt: Date.now() + ttlMs })); }
        catch {}
    }

    function combineSignals(...signals) {
        const active = signals.filter(Boolean);
        if (active.length === 0) return undefined;
        if (active.length === 1) return active[0];
        if (typeof AbortSignal.any === "function") return AbortSignal.any(active);
        const controller = new AbortController();
        const abort = () => controller.abort();
        active.forEach(signal => signal.aborted ? abort() : signal.addEventListener("abort", abort, { once: true }));
        return controller.signal;
    }

    function getStoredValue(key) {
        try { return localStorage.getItem(key) || ""; }
        catch { return ""; }
    }

    function currentHostname() {
        const direct = String(window.location?.hostname || "").trim();
        if (direct) return direct;
        try { return new URL(String(window.location?.href || "")).hostname; }
        catch { return ""; }
    }

    function customProxyTemplate() { return window.RUSTORE_PROXY_URL || getStoredValue("rustoreProxyUrl"); }
    function corsProxyKey() { return window.RUSTORE_CORSPROXY_KEY || getStoredValue("rustoreCorsProxyKey"); }

    function sameOriginPlatform() {
        if (window.RUSTORE_USE_SAME_ORIGIN_PROXY) return "same-origin";
        const hostname = currentHostname();
        if (hostname.endsWith(".workers.dev")) return "cloudflare-workers";
        if (hostname.endsWith(".pages.dev")) return "cloudflare-pages";
        if (hostname.endsWith(".vercel.app")) return "vercel";
        return "";
    }

    function isGitHubPages() { return currentHostname() === "basil-as.github.io"; }
    function canUseSameOriginProxy() { return Boolean(sameOriginPlatform()); }

    function customProxyUrl(template, targetUrl) {
        return template.includes("{url}")
            ? template.replace("{url}", encodeURIComponent(targetUrl))
            : `${template}${template.includes("?") ? "&" : "?"}url=${encodeURIComponent(targetUrl)}`;
    }

    function apiPathFromTarget(targetUrl) {
        const target = new URL(targetUrl);
        return `/api${target.pathname}${target.search}`;
    }

    const workerCooldown = new Map();
    const RETRYABLE_WORKER_HTTP = new Set([408, 500, 502, 503, 504, 520, 521, 522, 523, 524, 525, 526]);
    let memoryFallbacks = null;

    function normalizeOrigin(value) {
        const raw = String(value || "").trim();
        if (!raw) return null;
        try {
            const u = new URL(raw);
            const local = u.hostname === "localhost" || u.hostname === "127.0.0.1";
            if ((u.protocol !== "https:" && !(u.protocol === "http:" && local)) || u.username || u.password) return null;
            return u.origin;
        } catch { return null; }
    }
    function parseOriginList(value) {
        const items = Array.isArray(value) ? value : String(value || "").split(/[\s,;]+/);
        const out = [];
        for (const item of items) {
            const origin = normalizeOrigin(item);
            if (origin && !out.includes(origin)) out.push(origin);
        }
        return out;
    }
    function getFallbackOrigins() {
        const list = [];
        if (memoryFallbacks) list.push(...memoryFallbacks);
        else list.push(...parseOriginList(getStoredValue("apk-family:rustore:fallbacks")));
        try {
            const param = new URLSearchParams(window.location?.search || "").get("worker");
            if (param) list.unshift(...parseOriginList(param));
        } catch {}
        if (Array.isArray(window.RUSTORE_FALLBACK_WORKERS)) list.push(...parseOriginList(window.RUSTORE_FALLBACK_WORKERS));
        return parseOriginList(list);
    }
    function setFallbackOrigins(value) {
        const parsed = parseOriginList(value);
        memoryFallbacks = parsed;
        try {
            if (parsed.length) localStorage.setItem("apk-family:rustore:fallbacks", parsed.join("\n"));
            else localStorage.removeItem("apk-family:rustore:fallbacks");
        } catch {}
        workerCooldown.clear();
        return parsed;
    }

    function transportPreference() {
        const mode=getStoredValue("rustore:transport")||getStoredValue("apk-family:rustore:mode");
        return ["direct","worker","fallback"].includes(mode)?mode:"auto";
    }
    function getTransportMode() {
        const pref = transportPreference();
        if (pref === "direct") return "direct-first";
        if (pref === "fallback" && getFallbackOrigins().length) return "fallback-worker";
        const platform = sameOriginPlatform();
        if (platform) return platform;
        if (isGitHubPages()) return "github-pages-via-cloudflare";
        if (customProxyTemplate()) return "custom-worker";
        if (corsProxyKey()) return "corsproxy-key";
        return "direct-first";
    }

    function transportCandidates(targetUrl, versionCode, method) {
        const target = new URL(targetUrl);
        if (target.origin !== RUSTORE_ORIGIN) throw new Error("Untrusted RuStore API origin");
        const preference = transportPreference();
        const group = method + " " + target.pathname.replace(/(\/(?:overallInfo|allAppVersionWhatsNew))\/[^/]+$/, "$1/:id");
        const directCandidate = { name: "direct", url: target.href, forwardVersionHeader: true, group };
        const apiPath = apiPathFromTarget(targetUrl);
        const workerList = [];
        const fallbacks = getFallbackOrigins();
        if (preference === "fallback") {
            for (const origin of fallbacks) workerList.push({ name: `fallback-worker:${origin}`, origin, url: `${origin}${apiPath}`, forwardVersionHeader: true });
        }
        if (canUseSameOriginProxy()) workerList.push({ name: "same-origin-api", origin: "same-origin", url: apiPath, forwardVersionHeader: true });
        if (isGitHubPages() || currentHostname() === "localhost" || currentHostname() === "127.0.0.1") {
            workerList.push({ name: "github-pages-cloudflare-api", origin: CLOUDFLARE_WORKER_ORIGIN, url: `${CLOUDFLARE_WORKER_ORIGIN}${apiPath}`, forwardVersionHeader: true });
        }
        if (preference !== "fallback") {
            for (const origin of fallbacks) {
                if (!workerList.some(item => item.origin === origin)) {
                    workerList.push({ name: `fallback-worker:${origin}`, origin, url: `${origin}${apiPath}`, forwardVersionHeader: true });
                }
            }
        }
        const healthyWorkers = workerList.filter(item => !(workerCooldown.get(item.origin) > Date.now()));
        const coolingWorkers = workerList.filter(item => workerCooldown.get(item.origin) > Date.now());
        const orderedWorkers = [...healthyWorkers, ...coolingWorkers];

        const custom = customProxyTemplate();
        const extras = [];
        if (custom) extras.push({ name: "custom-worker", url: customProxyUrl(custom, targetUrl), forwardVersionHeader: false });

        const key = corsProxyKey();
        if (key) {
            const proxy = new URL(CORSPROXY_ORIGIN);
            proxy.searchParams.set("key", key);
            proxy.searchParams.set("url", targetUrl);
            proxy.searchParams.append("reqHeaders", `ruStoreVerCode:${versionCode}`);
            proxy.searchParams.append("reqHeaders", "Accept:application/json");
            extras.push({ name: "corsproxy-key", url: proxy.toString(), forwardVersionHeader: false });
        }

        const candidates = [];
        const allowDirect = preference !== "worker";
        const directHealthy = !(directCooldown.get(group) > Date.now());
        if (preference === "direct") {
            // Browser-first with automatic fallback to Worker if direct fails
            if (directHealthy) candidates.push(directCandidate);
            candidates.push(...orderedWorkers, ...extras);
            if (!directHealthy) candidates.push(directCandidate);
        } else {
            // Worker-first (auto / worker / fallback) with automatic fallback to direct browser API if Workers fail
            candidates.push(...orderedWorkers, ...extras);
            if (allowDirect) candidates.push(directCandidate);
        }
        return candidates;
    }

    async function rawProxyFetch(targetUrl, init = {}, { versionCode = FALLBACK_VERSION_CODE, timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
        const safeInit = init || {};
        safeInit.signal?.throwIfAborted();
        const candidates = transportCandidates(targetUrl, versionCode, String(safeInit.method || "GET").toUpperCase());
        if (candidates.length === 0) throw new Error(NO_TRANSPORT_MESSAGE);
        let lastError;

        for (let idx = 0; idx < candidates.length; idx++) {
            const candidate = candidates[idx];
            const hasMore = idx < candidates.length - 1;
            safeInit.signal?.throwIfAborted();
            const timeoutController = new AbortController();
            const timeout = setTimeout(() => timeoutController.abort(), candidate.name === "direct" ? Math.min(timeoutMs, DIRECT_TIMEOUT_MS) : timeoutMs);
            try {
                const headers = new Headers(safeInit.headers || {});
                if (!headers.has("Accept")) headers.set("Accept", "application/json");
                if (candidate.forwardVersionHeader) headers.set("ruStoreVerCode", versionCode);
                const response = await fetch(candidate.url, {
                    ...safeInit,
                    headers,
                    cache: "no-store",
                    signal: combineSignals(safeInit.signal, timeoutController.signal),
                    referrerPolicy: "no-referrer",
                    credentials: "omit"
                });
                if (RETRYABLE_WORKER_HTTP.has(response.status) || (candidate.name === "direct" && response.status === 403 && hasMore)) {
                    void response.body?.cancel().catch(() => {});
                    lastError = new Error(`${candidate.name}: HTTP ${response.status}`);
                    lastError.status = response.status;
                    if (candidate.group) directCooldown.set(candidate.group, Date.now() + DIRECT_COOLDOWN_MS);
                    if (candidate.origin) workerCooldown.set(candidate.origin, Date.now() + DIRECT_COOLDOWN_MS);
                    continue;
                }
                if ([401, 403, 429].includes(response.status)) {
                    void response.body?.cancel().catch(() => {});
                    const error = new Error(`RuStore HTTP ${response.status}`);
                    error.status = response.status; throw error;
                }
                const body=await response.text();
                let data;
                try{data=JSON.parse(body)}catch{
                    const error=new Error("RuStore вернул некорректный JSON");
                    error.status=response.ok?502:response.status;throw error;
                }
                if(!data||typeof data!=="object"||Array.isArray(data)){
                    const error=new Error("RuStore вернул некорректную структуру ответа");
                    error.status=response.ok?502:response.status;throw error;
                }
                safeInit.signal?.throwIfAborted();
                lastTransport=candidate.name;
                if(candidate.group)directCooldown.delete(candidate.group);
                if(candidate.origin)workerCooldown.delete(candidate.origin);
                return {response,data};
            } catch (error) {
                if (safeInit.signal?.aborted || (error.status&&error.status<500&&error.status!==408)) throw error;
                if(candidate.group)directCooldown.set(candidate.group,Date.now()+DIRECT_COOLDOWN_MS);
                if(candidate.origin)workerCooldown.set(candidate.origin,Date.now()+DIRECT_COOLDOWN_MS);
                lastError = timeoutController.signal.aborted
                    ? new Error(`${candidate.name}: превышено время ожидания`)
                    : error;
            } finally { clearTimeout(timeout); }
        }
        throw lastError || new Error("RuStore API недоступен");
    }

    async function getVersionCode() {
        const cached = readSessionCache(VERSION_CACHE_KEY);
        if (cached) return cached;
        writeSessionCache(VERSION_CACHE_KEY, FALLBACK_VERSION_CODE, 6 * 60 * 60 * 1000);
        return FALLBACK_VERSION_CODE;
    }

    async function request(path, init = {}, options = {}) {
        init?.signal?.throwIfAborted();
        const method = String(init?.method || "GET").toUpperCase();
        const targetUrl = path.startsWith("http") ? path : `${RUSTORE_ORIGIN}${path}`;
        const cacheTtlMs = method === "GET" ? (options.cacheTtlMs ?? 5 * 60 * 1000) : 0;
        const cacheKey = `${RESPONSE_CACHE_PREFIX}${targetUrl}`;
        if (cacheTtlMs > 0 && !options.skipCache) {
            const cached = readSessionCache(cacheKey);
            if (cached) return cached;
        }

        const versionCode = await getVersionCode();
        let lastError;
        const attempts = options.attempts ?? 1;
        for (let attempt = 0; attempt < attempts; attempt += 1) {
            init?.signal?.throwIfAborted();
            try {
                const {response,data} = await rawProxyFetch(targetUrl, init, { versionCode, timeoutMs: options.timeoutMs || DEFAULT_TIMEOUT_MS });
                init?.signal?.throwIfAborted();
                if (!response.ok) {
                    const error = new Error(`HTTP ${response.status}: ${data?.message || data?.error?.message || "ошибка запроса"}`);
                    error.status = response.status;
                    throw error;
                }
                if(!data || typeof data!=="object" || Array.isArray(data))throw new Error("RuStore вернул некорректную структуру ответа");
                if (data.code && data.code !== "OK") { const error=new Error(data.message || `RuStore API: ${data.code}`);error.code=String(data.code);if(["NOT_FOUND","APP_NOT_FOUND"].includes(error.code)){error.code="NOT_FOUND";error.status=404;}throw error; }
                if (cacheTtlMs > 0 && data.body!=null && (!Array.isArray(data.body?.content)||data.body.content.length>0)) writeSessionCache(cacheKey, data, cacheTtlMs);
                return data;
            } catch (error) {
                if (init?.signal?.aborted || error?.name === "AbortError") throw error;
                lastError = error;
                if (String(error?.message || "").includes("нужен серверный транспорт")) break;
                if (error.status && error.status < 500) break;
                if (attempt + 1 < attempts) await new Promise(resolve => setTimeout(resolve, 450));
            }
        }
        throw lastError || new Error("RuStore API недоступен");
    }

    async function publicSuggest(query, signal) {
        signal?.throwIfAborted();
        const params = new URLSearchParams({ query });
        const url = `${PUBLIC_WEB_ORIGIN}/v1/showcase/web/search/suggests?${params}`;
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 8000);
        try {
            const response = await fetch(url, { headers: { Accept: "application/json" }, signal: combineSignals(signal, controller.signal), referrerPolicy: "no-referrer" });
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            const data = await response.json();
            return { code: "OK", body: data?.suggests || [] };
        } finally { clearTimeout(timeout); }
    }

    async function probeOrigins() {
        const origins = parseOriginList([
            ...(canUseSameOriginProxy() && window.location?.origin ? [window.location.origin] : []),
            CLOUDFLARE_WORKER_ORIGIN,
            ...getFallbackOrigins()
        ]);
        return Promise.all(origins.map(async origin => {
            const started = Date.now();
            try {
                const r = await fetch(`${origin}/api/health`, { cache: "no-store", signal: AbortSignal.timeout(8000) });
                const latencyMs = Date.now() - started;
                let d = null; try { d = await r.json(); } catch {}
                const ok = Boolean(r.ok && d?.ok === true);
                if (ok) workerCooldown.delete(origin);
                else if (RETRYABLE_WORKER_HTTP.has(r.status)) workerCooldown.set(origin, Date.now() + DIRECT_COOLDOWN_MS);
                return { origin, ok, status: r.status, latencyMs, data: d };
            } catch (error) {
                workerCooldown.set(origin, Date.now() + DIRECT_COOLDOWN_MS);
                return { origin, ok: false, status: 0, latencyMs: Date.now() - started, error: error?.message || String(error) };
            }
        }));
    }

    const api = {
        getVersionCode,
        getTransportMode,
        getLastTransport:()=>lastTransport,
        getFallbackOrigins,
        setFallbackOrigins,
        probeOrigins,
        setTransportPreference(value){
            if(!["auto","direct","worker","fallback"].includes(value))throw new Error("Unknown transport");
            try { localStorage.setItem("rustore:transport",value); localStorage.setItem("apk-family:rustore:mode",value); } catch {}
            directCooldown.clear();workerCooldown.clear();lastTransport=null;
        },
        async health(){
            const targets = canUseSameOriginProxy()
                ? ["/api/health", ...getFallbackOrigins().map(o => `${o}/api/health`)]
                : [`${CLOUDFLARE_WORKER_ORIGIN}/api/health`, ...getFallbackOrigins().map(o => `${o}/api/health`)];
            for (const url of targets) {
                try {
                    const r = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(8000) });
                    const d = await r.json();
                    if (r.ok && d.ok === true) return { ok: true, activeUrl: url };
                } catch {}
            }
            return { ok: false };
        },
        isConfigured: () => getTransportMode() !== "unconfigured",
        search(query, pageNumber = 0, pageSize = 12, signal) {
            const params = new URLSearchParams({ pageNumber: String(pageNumber), pageSize: String(pageSize), query });
            return request(`/applicationData/apps?${params}`, { signal }, { cacheTtlMs: 0 });
        },
        async suggest(query, signal) {
            try { return await publicSuggest(query, signal); }
            catch {
                signal?.throwIfAborted();
                const params = new URLSearchParams({ query });
                return request(`/search/suggest?${params}`, { signal }, { cacheTtlMs: 10 * 60 * 1000 });
            }
        },
        info(packageName, signal) { return request(`/applicationData/overallInfo/${encodeURIComponent(packageName)}`, { signal }, { cacheTtlMs: 0 }); },
        versionHistory(appId, signal) { return request(`/applicationData/allAppVersionWhatsNew/${encodeURIComponent(appId)}`, { signal }, { cacheTtlMs: 15 * 60 * 1000 }); },
        comments(packageName, sortBy = "NEW_FIRST", pageNumber = 0, pageSize = 20, signal) {
            const params = new URLSearchParams({ packageName, sortBy, pageNumber: String(pageNumber), pageSize: String(pageSize) });
            return request(`/comment/comment?${params}`, { signal }, { cacheTtlMs: 3 * 60 * 1000 });
        },
        downloadV2(appId, signal) {
            return request("/applicationData/v2/download-link", {
                method: "POST",
                signal,
                headers: { "Content-Type": "application/json; charset=utf-8" },
                body: JSON.stringify({ appId, firstInstall: true, mobileServices: ["GMS", "HMS"], supportedAbis: ["arm64-v8a", "armeabi-v7a", "x86_64", "x86"], screenDensity: 640, supportedLocales: ["ru_RU", "en_US"], sdkVersion: 35, withoutSplits: false, signatureFingerprint: null })
            }, { attempts: 2, timeoutMs: 25000 });
        },
        downloadV1(appId, signal) {
            return request("/applicationData/download-link", {
                method: "POST",
                signal,
                headers: { "Content-Type": "application/json; charset=utf-8" },
                body: JSON.stringify({ appId, firstInstall: true })
            }, { attempts: 2, timeoutMs: 25000 });
        }
    };

    window.ApkFamilyTransport = Object.freeze({
        getMode: transportPreference,
        setMode: value => api.setTransportPreference(value),
        getFallbacks: getFallbackOrigins,
        setFallbacks: setFallbackOrigins,
        probeOrigins,
        reset: () => { directCooldown.clear(); workerCooldown.clear(); lastTransport = null; }
    });
    window.RuStoreApi = Object.freeze(api);
})();
