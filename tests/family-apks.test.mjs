import test from "node:test";
import assert from "node:assert/strict";
import { storedZipBlob, crc32Blob, readStreamWithProgress } from "../js/family-apks.js";

test("storedZipBlob builds valid Stored ZIP/APKS with meta.sai_v1.json without external dependencies", async () => {
    const fakeApk = new Blob([new Uint8Array([80, 75, 3, 4, 1, 2, 3, 4])]);
    const meta = new Blob([JSON.stringify({ label: "Demo 1.0", version_name: "1.0", version_code: 10 })]);
    const progressSteps = [];
    const archive = await storedZipBlob(
        [
            { name: "base.apk", blob: fakeApk },
            { name: "meta.sai_v1.json", blob: meta }
        ],
        { onProgress: (done, total, name) => progressSteps.push(`${done}/${total}:${name}`) }
    );
    assert.deepEqual(progressSteps, ["1/2:base.apk", "2/2:meta.sai_v1.json"]);
    const bytes = new Uint8Array(await archive.arrayBuffer());
    assert.equal(bytes[0], 80);
    assert.equal(bytes[1], 75);
    assert.equal(bytes[2], 3);
    assert.equal(bytes[3], 4);
    const text = new TextDecoder().decode(bytes);
    assert.ok(text.includes("base.apk"));
    assert.ok(text.includes("meta.sai_v1.json"));
    assert.equal(await crc32Blob(new Blob(["123456789"])), 0xcbf43926);
});

test("readStreamWithProgress validates ZIP magic and reports byte progress", async () => {
    const payload = new Uint8Array([80, 75, 3, 4, 9, 8, 7, 6]);
    const response = new Response(payload, { status: 200, headers: { "Content-Length": String(payload.length) } });
    let lastLoaded = 0;
    let lastTotal = 0;
    const blob = await readStreamWithProgress(response, {
        expectedSize: payload.length,
        onProgress: (loaded, total) => { lastLoaded = loaded; lastTotal = total; }
    });
    assert.equal(blob.size, payload.length);
    assert.equal(lastLoaded, payload.length);
    assert.equal(lastTotal, payload.length);

    const invalid = new Response("<html>not a zip</html>", { status: 200 });
    await assert.rejects(readStreamWithProgress(invalid), /ZIP/);
});
