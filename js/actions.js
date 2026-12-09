import { api, PACKAGE_RE, detailsCache, state, dom, $, escapeHtml, formatDate, formatNumber, mergeApp, deduplicateApps } from "./common.js";
import { setStatus, emptyState, loadingState, showError, cardMarkup, showModal } from "./render.js";

const PACKAGE_PREFIX_RE = /^[a-zA-Z][\w]*(?:\.[\w]+)+\.$/;
const PACKAGE_LIKE_RE = /^[a-zA-Z][\w]*(?:\.[\w]*)+$/;
const SEARCH_PAGE_SIZE = 12;
const MAX_VISIBLE_PER_PAGE = SEARCH_PAGE_SIZE;
const PACKAGE_PREFIX_PAGE_SIZE = 50;
const MAX_PACKAGE_PREFIX_PAGES = 12;
const transportNote=()=>api.getLastTransport?.()==="direct"?" · напрямую":api.getLastTransport?.()?" · резервный транспорт":"";

function normalizeSearch(value) {
    return String(value || "").normalize("NFKC").toLocaleLowerCase("ru-RU").trim();
}

function searchTokens(value) {
    return normalizeSearch(value).split(/[^\p{L}\p{N}._-]+/u).filter(token => token.length >= 2);
}

function relevanceScore(app, query) {
    const q = normalizeSearch(query);
    const name = normalizeSearch(app.appName);
    const pkg = normalizeSearch(app.packageName);
    const description = normalizeSearch(app.shortDescription);
    if (!q) return 0;
    if (pkg === q) return 10000;
    if (name === q) return 9500;
    if (name.startsWith(q)) return 8000;
    if (pkg.startsWith(q)) return 7600;
    if (name.includes(q)) return 6500;
    if (pkg.includes(q)) return 6200;

    const tokens = searchTokens(q);
    if (!tokens.length) return 0;
    const nameHits = tokens.filter(token => name.includes(token)).length;
    const packageHits = tokens.filter(token => pkg.includes(token)).length;
    const descriptionHits = tokens.filter(token => description.includes(token)).length;
    if (nameHits === tokens.length) return 5000 + nameHits * 100;
    if (packageHits === tokens.length) return 4600 + packageHits * 100;
    if (nameHits + packageHits === tokens.length) return 4000 + (nameHits + packageHits) * 100;
    if (nameHits || packageHits) return 2500 + nameHits * 200 + packageHits * 150;
    if (descriptionHits === tokens.length) return 1200;
    return 0;
}

function cleanSearchResults(items, query) {
    return deduplicateApps(items)
        .map((app, index) => ({ app, index, score: relevanceScore(app, query) }))
        .filter(item => item.score > 0)
        .sort((a, b) => b.score - a.score || a.index - b.index)
        .slice(0, MAX_VISIBLE_PER_PAGE)
        .map(item => item.app);
}

function visibleCardCount() {
    return dom.results.querySelectorAll(".app-card").length;
}

function sortPackagePrefixApps(items) {
    return deduplicateApps(items).sort((a, b) => {
        const ratingDiff = Number(b.averageUserRating || 0) - Number(a.averageUserRating || 0);
        if (Math.abs(ratingDiff) > 0.05) return ratingDiff;
        return String(a.appName || a.packageName).localeCompare(String(b.appName || b.packageName), "ru");
    });
}

async function searchPackagePrefix(prefix) {
    const controller = state.searchController;
    state.loading = true;
    dom.loadMore.hidden = true;
    const normalizedPrefix = normalizeSearch(prefix);
    setStatus(`Фильтруем ${prefix}*…`, "loading");

    try {
        const signal = controller.signal;
        const matches = [];
        let page = 0;
        let totalPages = 1;

        while (page < totalPages && page < MAX_PACKAGE_PREFIX_PAGES) {
            const response = await api.search(prefix, page, PACKAGE_PREFIX_PAGE_SIZE, signal);
            if (state.query !== prefix || signal.aborted) return;
            if(!Array.isArray(response?.body?.content))throw new Error("RuStore вернул некорректную структуру результатов");
            const content = response.body.content;
            matches.push(...content.filter(item => normalizeSearch(item?.packageName).startsWith(normalizedPrefix)));
            totalPages = Math.max(1, Number(response?.body?.totalPages || 1));
            page += 1;
            if (!content.length) break;
        }

        const apps = sortPackagePrefixApps(matches);
        dom.results.innerHTML = "";
        if (!apps.length) {
            emptyState("Пакеты не найдены", `В результатах RuStore нет приложений с package name, начинающимся на ${prefix}`);
            setStatus("Совпадений по package prefix нет");
            return;
        }

        dom.results.insertAdjacentHTML("beforeend", apps.map(cardMarkup).join(""));
        state.page = page;
        state.totalPages = totalPages;
        const capped = true; // Search candidates are not an exhaustive catalog enumeration.
        setStatus(capped ? `По префиксу: ${formatNumber(apps.length)}+` : `По префиксу: ${formatNumber(apps.length)}`, capped ? "neutral" : "ok");
    } catch (error) {
        if (!controller.signal.aborted && state.searchController === controller && error?.name !== "AbortError") {
            console.error(error);
            showError("Не удалось найти package prefix", `${error.message}. Попробуйте ещё раз.`);
            setStatus("API недоступен", "error");
        }
    } finally {
        if (state.searchController === controller) state.loading = false;
    }
}

async function searchExactPackage(packageName) {
    const controller = state.searchController;
    state.loading = true;
    setStatus("Проверяем package name…", "loading");
    try {
        const response = await api.info(packageName, controller.signal);
        if (controller.signal.aborted || state.searchController !== controller) return;
        const exact = response?.body;
        if (!exact || typeof exact.packageName !== "string") throw new Error("RuStore вернул некорректную карточку приложения");
        if (exact.packageName !== packageName) throw new Error("RuStore вернул другой package name");
        const app = mergeApp(exact, exact);
        detailsCache.set(app.packageName, app);
        dom.results.innerHTML = cardMarkup(app);
        state.totalPages = 1;
        state.page = 1;
        dom.loadMore.hidden = true;
        setStatus("Точное совпадение"+transportNote(), "ok");
    } catch (error) {
        if (controller.signal.aborted || state.searchController !== controller || error?.name === "AbortError") return;
        const message = String(error?.message || error);
        if (error?.status===404 || error?.code==="NOT_FOUND") {
            emptyState("Package не найден", `В RuStore нет точного совпадения для ${packageName}.`);
            setStatus("Точного совпадения нет");
            return;
        }
        console.error(error);
        showError("Не удалось проверить package name", `${message}. Попробуйте ещё раз.`);
        setStatus("API недоступен", "error");
    } finally {
        if (state.searchController === controller) state.loading = false;
    }
}

export async function searchApps(query, append = false) {
    let trimmed = query.trim();
    try {
        const url=new URL(trimmed);
        if(url.protocol==="https:"&&["rustore.ru","www.rustore.ru"].includes(url.hostname)){
            const pkg=url.pathname.match(/^\/catalog\/app\/([^/]+)\/?$/)?.[1];
            if(pkg&&PACKAGE_RE.test(pkg))trimmed=pkg;
        }
    }catch{}
    if (!trimmed || (append && (state.loading || trimmed !== state.query || state.page >= state.totalPages))) return;

    if (!append) {
        state.searchController?.abort();
        state.searchController = new AbortController();
        state.query = trimmed;
        state.page = 0;
        state.totalPages = 0;
        state.loading = false;
        dom.loadMore.hidden = true;

        if (PACKAGE_PREFIX_RE.test(trimmed)) {
            loadingState(`Ищем все пакеты ${trimmed}*…`);
            await searchPackagePrefix(trimmed);
            return;
        }

        if (PACKAGE_RE.test(trimmed)) {
            loadingState("Проверяем точный package name…");
            await searchExactPackage(trimmed);
            return;
        }

        loadingState("Ищем наиболее релевантные приложения…");
    }

    const controller = state.searchController;
    state.loading = true;
    setStatus("Соединение с RuStore…", "loading");
    try {
        const signal = controller.signal;
        const searchResponse = await api.search(trimmed, state.page, SEARCH_PAGE_SIZE, signal);
        if (signal.aborted || state.searchController !== controller || trimmed !== state.query) return;
        if(!Array.isArray(searchResponse?.body?.content))throw new Error("RuStore вернул некорректную структуру результатов");
        const content = searchResponse.body.content;
        let apps = cleanSearchResults(content, trimmed);

        if (append) {
            const existing = new Set([...dom.results.querySelectorAll(".app-card")].map(node => node.dataset.package));
            apps = apps.filter(app => !existing.has(app.packageName));
        } else {
            dom.results.innerHTML = "";
        }

        state.totalPages = Math.max(0, Number(searchResponse?.body?.totalPages) || 0);
        state.page += 1;
        dom.loadMore.hidden = state.page >= state.totalPages;
        if (!apps.length && !append) {
            emptyState("Нет совпадений на этой странице", "Уточните название, введите package name или откройте следующую страницу результатов.");
            setStatus("Результатов нет");
            return;
        }

        if (apps.length) dom.results.insertAdjacentHTML("beforeend", apps.map(cardMarkup).join(""));
        setStatus(`Показано: ${formatNumber(visibleCardCount())}`+transportNote(), "ok");
    } catch (error) {
        if (!controller.signal.aborted && state.searchController === controller && error?.name !== "AbortError") {
            console.error(error);
            showError("Не удалось обратиться к RuStore", `${error.message}. Попробуйте ещё раз.`);
            setStatus("API недоступен", "error");
        }
    } finally {
        if (state.searchController === controller) state.loading = false;
    }
}

export async function getDetails(packageName, {fresh=false}={}) {
    if (!fresh && detailsCache.has(packageName)) return detailsCache.get(packageName);
    const details = (await api.info(packageName)).body;
    if (!details || normalizeSearch(details.packageName) !== normalizeSearch(packageName)) throw new Error("RuStore не вернул точную карточку приложения");
    const app = mergeApp({ packageName }, details);
    detailsCache.set(packageName, app);
    return app;
}

function screenshots(app) {
    return (app.fileUrls || []).slice().sort((a, b) => Number(a.ordinal || 0) - Number(b.ordinal || 0))
        .map(item => item.fileUrl || item.url).filter(Boolean);
}

export async function showDetails(packageName) {
    const content = $("#descriptionContent");
    content.textContent = "Загрузка…";
    showModal("descriptionModal");
    try {
        const app = await getDetails(packageName);
        $("#descriptionModal h2").textContent = app.appName || packageName;
        const images = screenshots(app);
        content.innerHTML = `<p class="full-description">${escapeHtml(app.fullDescription || app.shortDescription || "Описание отсутствует")}</p>${images.length ? `<div class="detail-screenshots">${images.map((url, index) => `<button type="button" data-preview-index="${index}" data-preview-package="${escapeHtml(packageName)}"><img src="${escapeHtml(url)}" alt="Скриншот ${index + 1}" loading="lazy"></button>`).join("")}</div>` : ""}`;
    } catch (error) { content.textContent = error.message; }
}

export async function showVersions(packageName) {
    const content = $("#versionHistory");
    content.innerHTML = '<div class="modal-loading"><span class="spinner"></span> Загрузка…</div>';
    showModal("versionModal");
    try {
        const app = await getDetails(packageName);
        const versions = (await api.versionHistory(app.appId))?.body?.content || [];
        content.innerHTML = versions.length ? versions.map(version => `<article class="version-entry"><strong>${escapeHtml(version.versionName || `Code ${version.versionCode}`)}</strong><time>${formatDate(version.appVerUpdatedAt)}</time><p>${escapeHtml(version.whatsNew || "Без описания изменений")}</p></article>`).join("") : '<p class="modal-note">История версий отсутствует.</p>';
    } catch (error) { content.innerHTML = `<p class="modal-error">${escapeHtml(error.message)}</p>`; }
}

export async function showComments(packageName, sortBy = "NEW_FIRST") {
    const content = $("#appCommentsBody");
    $("#commentsModal").dataset.package = packageName;
    content.innerHTML = '<div class="modal-loading"><span class="spinner"></span> Загрузка…</div>';
    showModal("commentsModal");
    try {
        const comments = (await api.comments(packageName, sortBy))?.body?.content || [];
        content.innerHTML = comments.length ? comments.map(comment => `<article class="comment-entry"><div><strong>${escapeHtml(comment.firstName || "Пользователь")}</strong><span>${"★".repeat(Math.max(0, Math.min(5, Number(comment.appRating) || 0)))}</span></div><time>${formatDate(comment.commentDate)}</time><p>${escapeHtml(comment.commentText || "")}</p>${comment.devResponse ? `<blockquote><strong>Ответ разработчика</strong>${escapeHtml(comment.devResponse)}</blockquote>` : ""}</article>`).join("") : '<p class="modal-note">Отзывов пока нет.</p>';
    } catch (error) { content.innerHTML = `<p class="modal-error">${escapeHtml(error.message)}</p>`; }
}

function safeFileName(value) { return String(value || "app.apk").replace(/[\\/:*?"<>|]/g, "_"); }
function downloadName(entry, index, app) {
    const explicit = entry?.fileName || entry?.name;
    if (explicit && String(explicit).toLowerCase().endsWith(".apk")) return safeFileName(explicit);
    return safeFileName(`${app.packageName}-${app.versionName || app.versionCode || "latest"}${index ? `-${index + 1}` : ""}.apk`);
}

function downloadEntries(response) {
    const body = response?.body;
    const entries = Array.isArray(body?.downloadUrls) ? body.downloadUrls : [];
    const candidates = [...entries, ...(body?.apkUrl ? [{ url: body.apkUrl }] : [])];
    const seen = new Set();
    return candidates.map(entry => typeof entry === "string" ? { url: entry } : entry)
        .filter(entry => {
            try {
                const url = new URL(entry?.url);
                if (url.protocol !== "https:" || url.username || url.password || seen.has(url.href)) return false;
                seen.add(url.href);
                return true;
            } catch { return false; }
        });
}

export async function downloadApp(packageName) {
    const content = $("#downloadResults");
    content.innerHTML = '<div class="modal-loading"><span class="spinner"></span> Получаем ссылки…</div>';
    showModal("downloadModal");
    try {
        const app = await getDetails(packageName,{fresh:true});
        let entries = [];
        try { entries = downloadEntries(await api.downloadV2(app.appId)); }
        catch (error) { if([401,403,429].includes(error.status))throw error; console.warn("RuStore v2 недоступен, используем v1", error?.message); }
        if (!entries.length) entries = downloadEntries(await api.downloadV1(app.appId));
        if (!entries.length) throw new Error("RuStore не вернул ссылку на APK");
        content.innerHTML = `<div class="download-summary"><img src="${escapeHtml(app.iconUrl || "")}" alt=""><div><strong>${escapeHtml(app.appName)}</strong><span>${escapeHtml(app.versionName || "")}</span></div></div><div class="download-list">${entries.map((entry, index) => `<a href="${escapeHtml(entry.url)}" rel="noopener noreferrer" download="${escapeHtml(downloadName(entry, index, app))}"><span>${entries.length === 1 ? "Скачать APK" : `Скачать файл ${index + 1}`}</span><small>${escapeHtml(downloadName(entry, index, app))}</small></a>`).join("")}</div><p class="modal-note">Ссылки временные и ведут напрямую на CDN RuStore.</p>`;
    } catch (error) { content.innerHTML = `<p class="modal-error">${escapeHtml(error.message)}</p>`; }
}

export async function updateSuggestions(query) {
    state.suggestionController?.abort();
    const controller = new AbortController();
    state.suggestionController = controller;
    if (query.length < 2 || PACKAGE_LIKE_RE.test(query)) { dom.suggestions.hidden = true; return; }
    try {
        const response = await api.suggest(query, controller.signal);
        if (controller.signal.aborted || dom.searchInput.value.trim() !== query || document.activeElement !== dom.searchInput) return;
        const raw = response?.body?.content || response?.body || [];
        const seen = new Set();
        const suggestions = (Array.isArray(raw) ? raw : [])
            .map(item => typeof item === "string"
                ? { text: item, packageName: "" }
                : { text: item?.text || item?.suggestion || item?.query || "", packageName: item?.packageName || "" })
            .map(item => ({ text: String(item.text || "").trim(), packageName: String(item.packageName || "").trim() }))
            .filter(item => {
                if (!item.text) return false;
                const key = normalizeSearch(item.packageName || item.text);
                if (seen.has(key)) return false;
                seen.add(key);
                return true;
            })
            .slice(0, 5);
        dom.suggestions.innerHTML = suggestions.map(item => `<button type="button" data-suggestion="${escapeHtml(item.text)}"${item.packageName ? ` data-suggestion-package="${escapeHtml(item.packageName)}"` : ""}>${escapeHtml(item.text)}</button>`).join("");
        dom.suggestions.hidden = !suggestions.length;
    } catch (error) {
        if (state.suggestionController === controller && !controller.signal.aborted && error?.name !== "AbortError") dom.suggestions.hidden = true;
    }
}

export { screenshots };
