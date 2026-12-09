import { $, dom, state, PACKAGE_RE } from "./common.js";
import { setStatus, emptyState, hideModal, openPreview, updatePreview } from "./render.js";
import { searchApps, getDetails, showDetails, showVersions, showComments, downloadApp, updateSuggestions, screenshots } from "./actions.js?v=20261209-2";

const PACKAGE_PREFIX_RE = /^[a-zA-Z][\w]*(?:\.[\w]+)+\.$/;
const PACKAGE_LIKE_RE = /^[a-zA-Z][\w]*(?:\.[\w]*)+$/;
let suggestionTimer;

function transportReady() {
    return Boolean(window.RuStoreApi?.isConfigured?.());
}

function transportLabel(mode) {
    return ({
        "direct-first": "Авто · напрямую, Worker в резерве",
        "direct-only": "Только напрямую",
        "cloudflare-workers": "Cloudflare Workers",
        "cloudflare-pages": "Cloudflare Pages",
        "github-pages-via-cloudflare": "GitHub Pages + Cloudflare",
        "vercel": "Vercel",
        "same-origin": "Same-origin API",
        "custom-worker": "Cloudflare Worker",
        "corsproxy-key": "CorsProxy"
    })[mode] || mode || "API";
}

let healthGeneration=0;
async function resetStatus() {
    const generation=++healthGeneration;
    if (transportReady()) {
        const mode = window.RuStoreApi.getTransportMode?.();
        if(mode!=="cloudflare-workers"&&mode!=="github-pages-via-cloudflare"){setStatus(`Транспорт: ${transportLabel(mode)}`, "neutral");return;}
        setStatus("Проверка API…", "loading");
        const health=await window.RuStoreApi.health();
        if(generation!==healthGeneration||state.query||dom.searchInput.value.trim())return;
        setStatus(health.ok?"Worker доступен":"Worker недоступен",health.ok?"ok":"error");
    } else {
        setStatus("Нужен API-прокси", "error");
    }
}

function closeSuggestions({ abort = true } = {}) {
    clearTimeout(suggestionTimer);
    if (abort) {
        state.suggestionController?.abort();
        state.suggestionController = null;
    }
    dom.suggestions.hidden = true;
}

function scheduleSuggestions(query, delay = 180) {
    clearTimeout(suggestionTimer);
    if (query.length < 2 || PACKAGE_LIKE_RE.test(query)) {
        closeSuggestions();
        return;
    }
    suggestionTimer = setTimeout(() => {
        if (dom.searchInput.value.trim() !== query || document.activeElement !== dom.searchInput) return;
        updateSuggestions(query);
    }, delay);
}

function submitSearch() {
    ++healthGeneration;
    closeSuggestions();
    const query=dom.searchInput.value.trim();
    if(query.length>=2)void searchApps(query);
}
$("#submitSearch").addEventListener("click",submitSearch);

dom.searchInput.addEventListener("input", () => {
    const query = dom.searchInput.value.trim();
    dom.clearSearch.classList.toggle("hidden", !query);
    clearTimeout(suggestionTimer);
    state.searchController?.abort();
    state.searchController = null;
    state.loading = false;
    dom.loadMore.hidden = true;
    closeSuggestions();

    if (!query) {
        state.query = "";
        closeSuggestions();
        if (transportReady()) {
            emptyState("Введите название приложения", "Можно искать по названию, точному package name или префиксу пакета с точкой на конце.");
        } else {
            emptyState("Нужен серверный транспорт", "GitHub Pages использует подключённый Cloudflare Worker для доступа к RuStore API.");
        }
        resetStatus();
        return;
    }

    // Suggestions are optional; actual search runs only on explicit submit.
    scheduleSuggestions(query);
    emptyState("Готов к поиску", "Нажмите «Найти» или Enter.");
    setStatus("Готов к поиску");
});

dom.searchInput.addEventListener("focus", () => {
    const query = dom.searchInput.value.trim();
    if (query.length >= 2 && !PACKAGE_LIKE_RE.test(query)) scheduleSuggestions(query, 80);
});

dom.searchInput.addEventListener("keydown", event => {
    if (event.key === "Enter") {
        event.preventDefault();
        submitSearch();
    } else if (event.key === "Escape") {
        closeSuggestions();
        dom.searchInput.blur();
    }
});

dom.clearSearch.addEventListener("click", () => {
    dom.searchInput.value = "";
    dom.searchInput.dispatchEvent(new Event("input"));
    dom.searchInput.focus();
});

dom.suggestions.addEventListener("click", event => {
    const button = event.target.closest("[data-suggestion]");
    if (!button) return;
    const exactPackage = button.dataset.suggestionPackage || "";
    const query = exactPackage || button.dataset.suggestion;
    dom.searchInput.value = query;
    dom.clearSearch.classList.remove("hidden");
    closeSuggestions();
    searchApps(query);
});

document.addEventListener("click", async event => {
    if (!event.target.closest(".search-control")) closeSuggestions();

    const example = event.target.closest("[data-example]");
    if (example) {
        dom.searchInput.value = example.dataset.example;
        dom.searchInput.dispatchEvent(new Event("input"));
        submitSearch();
        return;
    }
    const preview = event.target.closest("[data-preview-index]");
    if (preview) {
        const app = await getDetails(preview.dataset.previewPackage);
        openPreview(screenshots(app), Number(preview.dataset.previewIndex || 0));
        return;
    }
    const action = event.target.closest("[data-action]");
    if (!action) return;
    const packageName = action.closest(".app-card")?.dataset.package;
    switch (action.dataset.action) {
        case "retry-search": searchApps(state.query); break;
        case "copy-package":
            try {
                await navigator.clipboard.writeText(packageName);
                action.textContent = "Скопировано";
                setTimeout(() => { action.textContent = packageName; }, 900);
            } catch { window.prompt("Скопируйте package name:", packageName); }
            break;
        case "download": downloadApp(packageName); break;
        case "details": showDetails(packageName); break;
        case "versions": showVersions(packageName); break;
        case "comments": showComments(packageName); break;
    }
});

dom.loadMore.addEventListener("click", () => searchApps(state.query, true));
document.querySelectorAll(".modal-close").forEach(button => button.addEventListener("click", () => hideModal(button.closest(".modal"))));
document.querySelectorAll(".modal").forEach(modal => modal.addEventListener("click", event => { if (event.target === modal) hideModal(modal); }));
$("#prevImage").addEventListener("click", () => { state.imageIndex = Math.max(0, state.imageIndex - 1); updatePreview(); });
$("#nextImage").addEventListener("click", () => { state.imageIndex = Math.min(state.images.length - 1, state.imageIndex + 1); updatePreview(); });
document.addEventListener("keydown", event => {
    if (event.key === "Escape") {
        closeSuggestions();
        document.querySelectorAll(".modal.show").forEach(hideModal);
    }
});
$("#commentsFilterOption").addEventListener("change", event => {
    const packageName = $("#commentsModal").dataset.package;
    if (packageName) showComments(packageName, event.target.value);
});

resetStatus();
if (!transportReady()) {
    emptyState("Нужен серверный транспорт", "Для GitHub Pages должен быть доступен подключённый Cloudflare Worker.");
}

const initialPackage=new URLSearchParams(location.search).get("package");
if(initialPackage&&PACKAGE_RE.test(initialPackage)){dom.searchInput.value=initialPackage;dom.clearSearch.classList.remove("hidden");submitSearch();}
