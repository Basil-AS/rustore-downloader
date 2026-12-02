import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import fs from "node:fs";
import worker from "../worker/site-worker.js";

function frontend(fetch) {
  const values = new Map(), storage = { getItem: k => values.get(k) || null, setItem: (k,v) => values.set(k,v), removeItem: k => values.delete(k) };
  const window = { location: { hostname: "basil-as.github.io" }, fetch };
  vm.runInNewContext(fs.readFileSync(new URL("../api-patch.js", import.meta.url), "utf8"), {
    window, fetch, sessionStorage: storage, localStorage: storage, URL, URLSearchParams,
    Headers, AbortController, AbortSignal, setTimeout, clearTimeout
  });
  return window.RuStoreApi;
}
test("aborted requests cannot return a cached result or contact upstream", async () => {
  let count = 0;
  const api = frontend(async () => { count++; return Response.json({code:"OK",body:{content:[]}}); });
  await api.search("test");
  const ctrl = new AbortController(); ctrl.abort();
  await assert.rejects(api.search("test", 0, 12, ctrl.signal), {name:"AbortError"});
  await assert.rejects(api.suggest("test", ctrl.signal), {name:"AbortError"});
  assert.equal(count, 1);
});
test("same-origin worker preflight is allowed; upstream redirects are rejected", async () => {
  const previous = globalThis.fetch;
  globalThis.fetch = async () => new Response(null, {status:302, headers:{Location:"https://example.invalid/"}});
  try {
    const url = "https://worker.example/api/applicationData/apps";
    const pre = await worker.fetch(new Request(url, {method:"OPTIONS",headers:{Origin:"https://worker.example"}}), {});
    assert.equal(pre.status, 204);
    const res = await worker.fetch(new Request(url), {});
    assert.equal(res.status, 502);
  } finally {globalThis.fetch = previous;}
});
