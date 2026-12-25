// Shared by RuStore, Google Play and AppGallery. Keep this file byte-identical.
// Zero-dependency in-browser Stored ZIP / APKS builder and streaming progress widget.
import { formatBytes } from "./family.js";

export const MAX_BROWSER_APKS_BYTES = 512 * 1024 * 1024;
const MAX_FILES = 36;
const enc = new TextEncoder();
const crcTable = Uint32Array.from({ length: 256 }, (_, n) => {
    for (let i = 0; i < 8; i++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
    return n >>> 0;
});

function putUint(view, offset, value, size = 4) {
    if (size === 2) view.setUint16(offset, value, true);
    else view.setUint32(offset, value, true);
}

export async function crc32Blob(blob, signal) {
    let crc = 0xffffffff;
    if (typeof blob.stream === "function") {
        const reader = blob.stream().getReader();
        try {
            while (true) {
                signal?.throwIfAborted();
                const { done, value } = await reader.read();
                if (done) break;
                for (let i = 0; i < value.length; i++) crc = crcTable[(crc ^ value[i]) & 255] ^ (crc >>> 8);
            }
        } finally {
            reader.releaseLock();
        }
    } else {
        const bytes = new Uint8Array(await blob.arrayBuffer());
        for (let i = 0; i < bytes.length; i++) crc = crcTable[(crc ^ bytes[i]) & 255] ^ (crc >>> 8);
    }
    return (crc ^ 0xffffffff) >>> 0;
}

export async function storedZipBlob(files, { signal, onProgress = () => {} } = {}) {
    if (!Array.isArray(files) || !files.length || files.length > MAX_FILES) {
        throw new Error("Некорректное число файлов для APKS");
    }
    const parts = [];
    const central = [];
    const seen = new Set();
    let offset = 0;
    let cdSize = 0;

    for (let i = 0; i < files.length; i++) {
        signal?.throwIfAborted();
        const entry = files[i];
        const name = String(entry?.name || "").trim();
        const blob = entry?.blob instanceof Blob ? entry.blob : new Blob([entry?.blob || ""]);
        const nameBytes = enc.encode(name);
        if (!/^[A-Za-z0-9._-]{1,220}$/.test(name) || seen.has(name)) {
            throw new Error(`Некорректное или дублирующееся имя файла: ${name}`);
        }
        if (blob.size > MAX_BROWSER_APKS_BYTES || offset + blob.size > MAX_BROWSER_APKS_BYTES + 1024 * 1024) {
            throw new Error("Превышен лимит размера APKS для браузера (512 МБ). Используйте CLI.");
        }
        seen.add(name);

        const sum = await crc32Blob(blob, signal);
        const local = new Uint8Array(30 + nameBytes.length);
        const lv = new DataView(local.buffer);
        putUint(lv, 0, 0x04034b50);
        putUint(lv, 4, 20, 2);
        putUint(lv, 14, sum);
        putUint(lv, 18, blob.size);
        putUint(lv, 22, blob.size);
        putUint(lv, 26, nameBytes.length, 2);
        local.set(nameBytes, 30);

        const cd = new Uint8Array(46 + nameBytes.length);
        const cv = new DataView(cd.buffer);
        putUint(cv, 0, 0x02014b50);
        putUint(cv, 4, 20, 2);
        putUint(cv, 6, 20, 2);
        putUint(cv, 16, sum);
        putUint(cv, 20, blob.size);
        putUint(cv, 24, blob.size);
        putUint(cv, 28, nameBytes.length, 2);
        putUint(cv, 42, offset);
        cd.set(nameBytes, 46);

        parts.push(local, blob);
        central.push(cd);
        offset += local.length + blob.size;
        cdSize += cd.length;
        onProgress(i + 1, files.length, name);
    }

    const eocd = new Uint8Array(22);
    const ev = new DataView(eocd.buffer);
    putUint(ev, 0, 0x06054b50);
    putUint(ev, 8, files.length, 2);
    putUint(ev, 10, files.length, 2);
    putUint(ev, 12, cdSize);
    putUint(ev, 16, offset);

    return new Blob([...parts, ...central, eocd], { type: "application/vnd.android.package-archive" });
}

export async function readStreamWithProgress(response, { expectedSize = 0, signal, checkZipMagic = true, onProgress = () => {} } = {}) {
    if (!response?.ok) {
        const err = new Error(`APK HTTP ${response?.status || 0}`);
        err.status = response?.status || 0;
        throw err;
    }
    const headerLength = Number(response.headers?.get?.("content-length") || 0);
    const total = Number.isSafeInteger(expectedSize) && expectedSize > 0
        ? expectedSize
        : (Number.isSafeInteger(headerLength) && headerLength > 0 ? headerLength : 0);

    if (!response.body || typeof response.body.getReader !== "function") {
        const buf = new Uint8Array(await response.arrayBuffer());
        if (checkZipMagic && (buf.length < 4 || buf[0] !== 80 || buf[1] !== 75 || buf[2] !== 3 || buf[3] !== 4)) {
            throw new Error("Файл не является корректным APK (ZIP)");
        }
        onProgress(buf.byteLength, total || buf.byteLength);
        return new Blob([buf], { type: "application/vnd.android.package-archive" });
    }

    const reader = response.body.getReader();
    const chunks = [];
    let received = 0;
    let checkedMagic = false;
    try {
        while (true) {
            signal?.throwIfAborted();
            const { done, value } = await reader.read();
            if (done) break;
            if (!value || !value.byteLength) continue;
            if (checkZipMagic && !checkedMagic && received + value.byteLength >= 4) {
                const probe = new Uint8Array(4);
                let pos = 0;
                for (const prev of chunks) {
                    const take = Math.min(4 - pos, prev.byteLength);
                    probe.set(prev.subarray(0, take), pos);
                    pos += take;
                    if (pos === 4) break;
                }
                if (pos < 4) probe.set(value.subarray(0, 4 - pos), pos);
                if (probe[0] !== 80 || probe[1] !== 75 || probe[2] !== 3 || probe[3] !== 4) {
                    throw new Error("Файл не является корректным APK (ZIP)");
                }
                checkedMagic = true;
            }
            received += value.byteLength;
            if (received > MAX_BROWSER_APKS_BYTES) {
                throw new Error("Размер APK превышает лимит браузера (512 МБ). Используйте CLI.");
            }
            chunks.push(value);
            onProgress(received, total);
        }
    } catch (error) {
        void reader.cancel().catch(() => {});
        throw error;
    } finally {
        reader.releaseLock();
    }

    if (expectedSize > 0 && received !== expectedSize) {
        throw new Error(`Неполный файл APK (${formatBytes(received)} из ${formatBytes(expectedSize)})`);
    }
    return new Blob(chunks, { type: "application/vnd.android.package-archive" });
}

export function triggerBlobDownload(blob, fileName) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = fileName;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
}

export function createProgressWidget(container) {
    const root = document.createElement("div");
    root.className = "family-progress";
    root.hidden = true;
    root.innerHTML = `<div class="family-progress-head"><span class="family-progress-label"></span><span class="family-progress-pct"></span></div><div class="family-progress-track" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0"><div class="family-progress-bar"></div></div><div class="family-progress-meta"></div>`;
    const labelEl = root.querySelector(".family-progress-label");
    const pctEl = root.querySelector(".family-progress-pct");
    const trackEl = root.querySelector(".family-progress-track");
    const barEl = root.querySelector(".family-progress-bar");
    const metaEl = root.querySelector(".family-progress-meta");
    if (container) container.append(root);
    let startedAt = 0;

    return {
        element: root,
        start(label = "Подготовка…") {
            startedAt = performance.now();
            root.hidden = false;
            root.dataset.state = "running";
            labelEl.textContent = label;
            pctEl.textContent = "0%";
            barEl.style.width = "0%";
            trackEl.setAttribute("aria-valuenow", "0");
            metaEl.textContent = "";
        },
        update({ label, loaded = 0, total = 0, percent = null, detail = "" } = {}) {
            root.hidden = false;
            if (label) labelEl.textContent = label;
            const pct = percent !== null
                ? Math.max(0, Math.min(100, Math.round(percent)))
                : (total > 0 ? Math.max(0, Math.min(100, Math.round((loaded / total) * 100))) : null);
            if (pct !== null) {
                pctEl.textContent = `${pct}%`;
                barEl.style.width = `${pct}%`;
                trackEl.setAttribute("aria-valuenow", String(pct));
            } else {
                pctEl.textContent = "…";
            }
            const elapsedSec = Math.max(0.1, (performance.now() - startedAt) / 1000);
            const speed = loaded > 0 ? `${formatBytes(loaded / elapsedSec)}/с` : "";
            const bytesText = total > 0
                ? `${loaded > 0 ? formatBytes(loaded) : "0 Б"} / ${formatBytes(total)}`
                : (loaded > 0 ? formatBytes(loaded) : "");
            metaEl.textContent = [bytesText, speed, detail].filter(Boolean).join(" · ");
        },
        done(label = "Готово", detail = "") {
            root.hidden = false;
            root.dataset.state = "done";
            labelEl.textContent = label;
            pctEl.textContent = "100%";
            barEl.style.width = "100%";
            trackEl.setAttribute("aria-valuenow", "100");
            metaEl.textContent = detail;
        },
        fail(label = "Ошибка", detail = "") {
            root.hidden = false;
            root.dataset.state = "error";
            labelEl.textContent = label;
            pctEl.textContent = "";
            metaEl.textContent = detail;
        },
        hide() {
            root.hidden = true;
        }
    };
}
