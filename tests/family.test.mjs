import { test } from "node:test";
import assert from "node:assert/strict";
import { FAMILY_VERSION, STORES, escapeHtml, formatBytes } from "../js/family.js";

test("shared family navigation and formatting", () => {
    assert.match(FAMILY_VERSION, /^\d+\.\d+\.\d+$/);
    assert.equal(Object.keys(STORES).length, 3);
    for (const url of Object.values(STORES)) assert.equal(new URL(url).origin, "https://basil-as.github.io");
    assert.equal(escapeHtml(`<a x="'">&`), "&lt;a x=&quot;&#039;&quot;&gt;&amp;");
    assert.equal(formatBytes(1024), "1 КБ");
    assert.equal(formatBytes(1572864), "1.5 МБ");
    for (const value of [0, -1, null, NaN, Infinity]) assert.equal(formatBytes(value), "—");
});
