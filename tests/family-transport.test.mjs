import test from "node:test";
import assert from "node:assert/strict";
import {
    TRANSPORT_MODES,
    normalizeOrigin,
    parseOriginList,
    isRetryableStatus,
    createCircuitBreaker,
    createResilientPool
} from "../js/family-transport.js";

test("normalizeOrigin and parseOriginList accept only safe HTTPS or localhost origins", () => {
    assert.equal(normalizeOrigin("https://mirror.example.workers.dev/api/health"), "https://mirror.example.workers.dev");
    assert.equal(normalizeOrigin("http://localhost:8787/test"), "http://localhost:8787");
    assert.equal(normalizeOrigin("http://127.0.0.1:8080"), "http://127.0.0.1:8080");
    assert.equal(normalizeOrigin("http://evil.example.com"), null);
    assert.equal(normalizeOrigin("javascript:alert(1)"), null);
    assert.equal(normalizeOrigin("https://user:pass@example.com"), null);
    assert.deepEqual(
        parseOriginList("https://a.workers.dev, https://b.workers.dev/\nhttp://insecure.test https://a.workers.dev"),
        ["https://a.workers.dev", "https://b.workers.dev"]
    );
});

test("circuit breaker backs off exponentially and resets on success", () => {
    let clock = 1000;
    const breaker = createCircuitBreaker({ baseMs: 10000, maxMs: 60000, now: () => clock });
    assert.equal(breaker.isOpen("https://a.workers.dev"), false);

    assert.equal(breaker.recordFailure("https://a.workers.dev"), 10000);
    assert.equal(breaker.isOpen("https://a.workers.dev"), true);
    clock += 10001;
    assert.equal(breaker.isOpen("https://a.workers.dev"), false);

    assert.equal(breaker.recordFailure("https://a.workers.dev"), 20000);
    assert.equal(breaker.snapshot()["https://a.workers.dev"].failures, 2);

    breaker.recordSuccess("https://a.workers.dev");
    assert.equal(breaker.isOpen("https://a.workers.dev"), false);
    assert.deepEqual(breaker.snapshot(), {});
});

test("resilient pool orders origins by mode and shifts failing origins to tail", () => {
    let clock = 5000;
    const pool = createResilientPool({
        store: "test-store",
        primaryOrigin: "https://primary.workers.dev",
        defaultFallbacks: ["https://backup-1.workers.dev", "https://backup-2.workers.dev"],
        now: () => clock
    });

    assert.deepEqual(TRANSPORT_MODES, ["auto", "direct", "worker", "fallback"]);
    assert.deepEqual(pool.orderedWorkerOrigins(), [
        "https://primary.workers.dev",
        "https://backup-1.workers.dev",
        "https://backup-2.workers.dev"
    ]);

    pool.markFailure("https://primary.workers.dev");
    assert.deepEqual(pool.orderedWorkerOrigins(), [
        "https://backup-1.workers.dev",
        "https://backup-2.workers.dev",
        "https://primary.workers.dev"
    ]);
    assert.equal(pool.activeOrigin(), "https://backup-1.workers.dev");

    pool.setMode("fallback");
    assert.deepEqual(pool.orderedWorkerOrigins(), [
        "https://backup-1.workers.dev",
        "https://backup-2.workers.dev",
        "https://primary.workers.dev"
    ]);

    pool.markSuccess("https://backup-2.workers.dev", 42);
    assert.equal(pool.activeOrigin(), "https://backup-2.workers.dev");
    assert.equal(pool.getTelemetry().lastLatencyMs, 42);
    assert.equal(isRetryableStatus(503), true);
    assert.equal(isRetryableStatus(522), true);
    assert.equal(isRetryableStatus(404), false);
});

test("probeOrigins checks all origins and updates health state", async () => {
    const pool = createResilientPool({
        store: "probe-store",
        primaryOrigin: "https://primary.workers.dev",
        defaultFallbacks: ["https://backup.workers.dev"]
    });
    const fakeFetch = async url => {
        if (String(url).startsWith("https://primary.workers.dev")) {
            return new Response(JSON.stringify({ ok: false }), { status: 503 });
        }
        return new Response(JSON.stringify({ ok: true, store: "probe-store" }), { status: 200 });
    };
    const results = await pool.probeOrigins(fakeFetch);
    assert.equal(results.length, 2);
    assert.equal(results[0].ok, false);
    assert.equal(results[0].status, 503);
    assert.equal(results[1].ok, true);
    assert.equal(pool.activeOrigin(), "https://backup.workers.dev");
});
