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

test("auto mode is Worker-first and falls back to direct RuStore API when Worker fails",async()=>{
 const calls=[];const api=frontend(async(url,init)=>{calls.push(new URL(url).hostname);assert.equal(init.headers.get("ruStoreVerCode"),"110802");return Response.json({code:"OK",body:{packageName:"com.example.app"}})});
 assert.equal((await api.info("com.example.app")).body.packageName,"com.example.app");
 assert.deepEqual(calls,["rustore-downloader.basil-as.workers.dev"]);assert.equal(api.getLastTransport(),"github-pages-cloudflare-api");
 const fbCalls=[];const api2=frontend(async url=>{fbCalls.push(new URL(url).hostname);if(fbCalls.at(-1)==="rustore-downloader.basil-as.workers.dev")throw new TypeError("worker down");return Response.json({code:"OK",body:{content:[]}})});
 await api2.search("one");
 assert.deepEqual(fbCalls,["rustore-downloader.basil-as.workers.dev","backapi.rustore.ru"]);
 assert.equal(api2.getLastTransport(),"direct");
});
test("direct mode tries browser-direct first and automatically falls back to Worker on network error or 403",async()=>{
 const calls=[];const api=frontend(async url=>{calls.push(new URL(url).hostname);if(calls.at(-1)==="backapi.rustore.ru")throw new TypeError("network");return Response.json({code:"OK",body:{content:[]}})});
 api.setTransportPreference("direct");
 await api.search("one");await api.search("two");
 assert.deepEqual(calls,["backapi.rustore.ru","rustore-downloader.basil-as.workers.dev","rustore-downloader.basil-as.workers.dev"]);
 assert.equal(api.getLastTransport(),"github-pages-cloudflare-api");
 const calls403=[];const api403=frontend(async url=>{calls403.push(new URL(url).hostname);if(calls403.at(-1)==="backapi.rustore.ru")return Response.json({code:"FORBIDDEN"},{status:403});return Response.json({code:"OK",body:{packageName:"com.example.app"}})});
 api403.setTransportPreference("direct");
 await api403.info("com.example.app");
 assert.deepEqual(calls403,["backapi.rustore.ru","rustore-downloader.basil-as.workers.dev"]);
});
test("worker 401/403/429 and valid 404 are not retried through another transport",async()=>{
 for(const status of [401,403,429,404]){
  const calls=[];const api=frontend(async url=>{calls.push(url);return Response.json({code:"NOT_FOUND",message:"test"},{status})});
  await assert.rejects(api.info("com.example.app"),e=>e.status===status);
  assert.equal(calls.length,1);
 }
});
test("worker-only mode never contacts direct RuStore API",async()=>{
 const calls=[];const api=frontend(async url=>{calls.push(String(url));throw new TypeError("network")});api.setTransportPreference("worker");
 await assert.rejects(api.info("com.example.app"));
 assert.equal(calls.length,1);assert.match(calls[0],/^https:\/\/rustore-downloader\.basil-as\.workers\.dev\//);
});

test("split relay uses only a verified current RuStore delivery, never a caller URL",async()=>{
 const old=globalThis.fetch,calls=[],pkg="com.example.app",hash="abcdefgh12345678";
 globalThis.fetch=async (input,init)=>{
   const u=new URL(input);calls.push(u.hostname+u.pathname);
   if(u.hostname==="backapi.rustore.ru"&&u.pathname.includes("overallInfo"))return Response.json({code:"OK",body:{appId:123,packageName:pkg,versionCode:12}});
   if(u.hostname==="backapi.rustore.ru")return Response.json({code:"OK",body:{versionCode:12,downloadUrls:[{url:"https://static.rustore.ru/base.apk",hash,size:4},{url:"https://static.rustore.ru/split.apk",hash:"anotherhash12345",size:5}]}});
   assert.equal(u.href,"https://static.rustore.ru/base.apk");return new Response(Uint8Array.from([80,75,3,4]),{headers:{"content-length":"4"}});
 };
 try{
  const path="https://worker.example/api/v1/apks-part?package="+pkg+"&versionCode=12&size=4&hash="+hash+"&url=https://evil.example";
  const request=new Request(path,{headers:{Origin:"https://basil-as.github.io"}});
  const result=await worker.fetch(request,{});assert.equal(result.status,200);assert.deepEqual([...new Uint8Array(await result.arrayBuffer())],[80,75,3,4]);assert.equal(calls.length,3);
  const mismatch=await worker.fetch(new Request(path.replace("versionCode=12","versionCode=13"),{headers:{Origin:"https://basil-as.github.io"}}),{});assert.equal(mismatch.status,409);
  const sameOrigin=await worker.fetch(new Request(path+"&name=com.example.app-1.0-12-rustore.apk"),{});assert.equal(sameOrigin.status,200);assert.match(sameOrigin.headers.get("content-disposition")||"",/com\.example\.app-1\.0-12-rustore\.apk/);
  const denied=await worker.fetch(new Request(path,{headers:{Origin:"https://evil.example"}}),{});assert.equal(denied.status,403);
 }finally{globalThis.fetch=old}
});
