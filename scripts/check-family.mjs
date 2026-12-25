import { readFile } from "node:fs/promises";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const repos = { "rustore-downloader": "main", "google-play-downloader": "master", "appgallery-downloader": "master" };
const paths = ["js/family.js", "js/family-transport.js", "js/family-apks.js", "tests/family.test.mjs", "tests/family-transport.test.mjs", "tests/family-apks.test.mjs", "scripts/check-family.mjs", "css/base.css", "css/family.css", "js/family-ui.js", "js/family-components.js", "css/components.css", "tests/family-ui.test.mjs", "scripts/batch-core.mjs", "scripts/build-cli.mjs", "tests/batch.test.mjs", "tests/portable-zip.test.mjs", ".github/workflows/portable-cli.yml", "scripts/ui-smoke.mjs", "scripts/ui-live.mjs", "scripts/ui-production.mjs", "scripts/cli-live.mjs", ".github/workflows/ui-smoke.yml", ".github/workflows/family-drift.yml"];
const remote = process.argv.includes("--remote");
let failed = false;
for (const path of paths) {
    const expected = await readFile(resolve(root, path), "utf8");
    for (const [repo, branch] of Object.entries(repos)) {
        try {
            let actual;
            if (remote) {
                const response = await fetch(`https://raw.githubusercontent.com/Basil-AS/${repo}/${branch}/${path}`, { signal: AbortSignal.timeout(15000), cache: "no-store" });
                if (!response.ok) throw new Error(`HTTP ${response.status}`);
                actual = await response.text();
            } else actual = await readFile(resolve(root, "..", repo, path), "utf8");
            if (actual !== expected) throw new Error("content mismatch");
            console.log(`OK ${repo}/${path}`);
        } catch (error) { failed = true; console.error(`FAIL ${repo}/${path}: ${error.message}`); }
    }
}
if (failed) process.exitCode = 1;
