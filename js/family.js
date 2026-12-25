// Shared by RuStore, Google Play and AppGallery. Keep this file byte-identical.
export const FAMILY_VERSION = "2.3.2";
export const CLI_FILES = Object.freeze({rustore:"download_rustore.mjs",appgallery:"download_appgallery.mjs","google-play":"download_googleplay.mjs"});
export const STORES = Object.freeze({
    rustore: "https://basil-as.github.io/rustore-downloader/",
    googlePlay: "https://basil-as.github.io/google-play-downloader/",
    appgallery: "https://basil-as.github.io/appgallery-downloader/"
});
export function escapeHtml(value = "") {
    return String(value).replaceAll("&", "&amp;").replaceAll("<", "&lt;")
        .replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#039;");
}
export function formatBytes(bytes) {
    const value = Number(bytes);
    if (!Number.isFinite(value) || value <= 0) return "—";
    const units = ["Б", "КБ", "МБ", "ГБ"];
    const index = Math.max(0, Math.min(Math.floor(Math.log(value) / Math.log(1024)), units.length - 1));
    return `${(value / 1024 ** index).toFixed(index > 1 ? 1 : 0)} ${units[index]}`;
}
export function sanitizeFilePart(value = "") {
    return String(value ?? "").trim().replace(/[\\/:*?"<>|\s]+/g, "_").replace(/[^A-Za-z0-9._-]/g, "_").replace(/_+/g, "_").replace(/^[._-]+|[._-]+$/g, "").slice(0, 80);
}
export function canonicalDownloadName({ packageName, versionName, versionCode, store, arch = "", region = "", ext = "apk" } = {}) {
    const parts = [sanitizeFilePart(packageName) || "app"];
    const vName = sanitizeFilePart(versionName);
    const vCode = sanitizeFilePart(versionCode);
    if (vName) parts.push(vName);
    if (vCode && vCode !== vName) parts.push(vCode);
    if (!vName && !vCode) parts.push("latest");
    const storeSlug = sanitizeFilePart(store);
    if (storeSlug) parts.push(storeSlug);
    const archSlug = sanitizeFilePart(arch);
    if (archSlug) parts.push(archSlug);
    const regSlug = sanitizeFilePart(region);
    if (regSlug && regSlug !== "auto") parts.push(regSlug.toLowerCase());
    const cleanExt = String(ext || "apk").replace(/^\.+/, "").toLowerCase() || "apk";
    return `${parts.join("-")}.${cleanExt}`;
}
const LATIN_LOOKALIKES = Object.freeze({ a:"а", c:"с", e:"е", h:"н", k:"к", m:"м", o:"о", p:"р", t:"т", x:"х", y:"у" });
export function normalizeRuText(value = "") {
    const base = String(value ?? "").normalize("NFKC").toLocaleLowerCase("ru-RU").replaceAll("ё", "е");
    const fixed = base.replace(/[\p{L}\p{N}]+/gu, word =>
        /[а-я]/.test(word) ? word.replace(/[acehkmoptxy]/g, ch => LATIN_LOOKALIKES[ch] || ch) : word
    );
    return fixed.replace(/[«»"'„“”]+/g, " ").replace(/\s+/g, " ").trim();
}
function damerauAtMostOne(a, b) {
    if (a === b) return true;
    const la = a.length, lb = b.length;
    if (Math.abs(la - lb) > 1) return false;
    let i = 0;
    while (i < la && i < lb && a[i] === b[i]) i++;
    if (la === lb) {
        if (i + 1 < la && a[i] === b[i + 1] && a[i + 1] === b[i]) return a.slice(i + 2) === b.slice(i + 2);
        return a.slice(i + 1) === b.slice(i + 1);
    }
    return la > lb ? a.slice(i + 1) === b.slice(i) : a.slice(i) === b.slice(i + 1);
}
export function fuzzyTokenMatch(haystackText, needle) {
    if (!needle) return false;
    if (haystackText.includes(needle)) return true;
    if (needle.length < 4) return false;
    const words = haystackText.split(/[^\p{L}\p{N}]+/u).filter(w => w.length >= 3);
    return words.some(word => damerauAtMostOne(word, needle) || (word.length > needle.length && damerauAtMostOne(word.slice(0, needle.length), needle)));
}
