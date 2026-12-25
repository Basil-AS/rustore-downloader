// Shared by RuStore, Google Play and AppGallery. Keep this file byte-identical.
export const FAMILY_VERSION = "2.2.0";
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
