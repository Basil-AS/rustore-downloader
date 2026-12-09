// Shared by RuStore, Google Play and AppGallery. Keep this file byte-identical.
export const FAMILY_VERSION = "2.1.0";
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
