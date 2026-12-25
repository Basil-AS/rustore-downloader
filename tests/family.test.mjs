import { test } from "node:test";
import assert from "node:assert/strict";
import { FAMILY_VERSION, STORES, escapeHtml, formatBytes, canonicalDownloadName, normalizeRuText, fuzzyTokenMatch } from "../js/family.js";

test("shared family navigation and formatting", () => {
    assert.match(FAMILY_VERSION, /^\d+\.\d+\.\d+$/);
    assert.equal(Object.keys(STORES).length, 3);
    for (const url of Object.values(STORES)) assert.equal(new URL(url).origin, "https://basil-as.github.io");
    assert.equal(escapeHtml(`<a x="'">&`), "&lt;a x=&quot;&#039;&quot;&gt;&amp;");
    assert.equal(formatBytes(1024), "1 КБ");
    assert.equal(formatBytes(1572864), "1.5 МБ");
    for (const value of [0, -1, null, NaN, Infinity]) assert.equal(formatBytes(value), "—");
    assert.equal(
        canonicalDownloadName({ packageName: "com.vkontakte.android", versionName: "10.3", versionCode: 63229, store: "rustore", ext: "apks" }),
        "com.vkontakte.android-10.3-63229-rustore.apks"
    );
    assert.equal(
        canonicalDownloadName({ packageName: "org.mozilla.firefox", versionName: "162.0.2", versionCode: 2016202823, store: "google-play", arch: "arm64", ext: "apks" }),
        "org.mozilla.firefox-162.0.2-2016202823-google-play-arm64.apks"
    );
    assert.equal(
        canonicalDownloadName({ packageName: "com.huawei.smarthome", versionName: "17.0.5.313", versionCode: 2021705313, store: "appgallery", region: "cn", ext: "apk" }),
        "com.huawei.smarthome-17.0.5.313-2021705313-appgallery-cn.apk"
    );
    assert.equal(normalizeRuText("Перекрёсток «Доставка»"), "перекресток доставка");
    assert.equal(normalizeRuText("Пeрeкресток"), "перекресток");
    assert.equal(fuzzyTokenMatch(normalizeRuText("Перекрёсток доставка продуктов"), "перекресток"), true);
    assert.equal(fuzzyTokenMatch(normalizeRuText("Перекрёсток доставка продуктов"), "перекрестак"), true);
    assert.equal(fuzzyTokenMatch(normalizeRuText("ВКонтакте: чаты"), "вконтаке"), true);
    assert.equal(fuzzyTokenMatch(normalizeRuText("ВКонтакте: чаты"), "телеграм"), false);
});
