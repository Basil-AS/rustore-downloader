import test from "node:test";
import assert from "node:assert/strict";
import { createAdapter,fileIdentity,parsePackages,parseCli,secureUrl,validRange } from "../scripts/batch-core.mjs";
const pkg="com.example.app",app={packageName:pkg,name:"Example",versionName:"1.2",versionCode:12,appId:"C1"};
test("batch input, retry file and device profile options",()=>{
  assert.deepEqual(parsePackages("\uFEFFcom.one.app,com.two.app # ignore\ncom.three.app; com.four.app"),["com.one.app","com.two.app","com.three.app","com.four.app"]);
  const r=parseCli(["--file","packages.txt","--output","out","--arch","armv7","--country","ru"]);assert.equal(r.command,"download");assert.deepEqual(r.values.file,["packages.txt"]);assert.equal(r.values.country,"RU");assert.throws(()=>parseCli(["--arch","invalid"]));
});
test("resume identity and content-range prevent mixed downloads",()=>{
  const f={name:"base.apk",url:"https://x.example/a.apk?a=1",size:5,digest:null};assert.notEqual(fileIdentity("rustore",app,f),fileIdentity("rustore",app,{...f,url:"https://x.example/a.apk?a=2"}));
  const d={algorithm:"sha256",hex:"a".repeat(64)};assert.equal(fileIdentity("rustore",app,{...f,digest:d}),fileIdentity("rustore",app,{...f,digest:d,url:"https://x.example/a.apk?a=2"}));
  assert.equal(validRange("bytes 5-9/10",5),true);assert.equal(validRange("bytes 4-9/10",5),false);assert.equal(validRange(null,5),false);
});
test("download URLs are constrained",()=>{assert.throws(()=>secureUrl("https://dbankcloud.com.evil.test/a.apk","appgallery"));assert.throws(()=>secureUrl("http://x.example/a.apk","rustore"));assert.throws(()=>secureUrl("https://127.0.0.1/a.apk","rustore"));assert.throws(()=>secureUrl("https://evil.example/","google-play"));assert.equal(secureUrl("https://appdl.dbankcdn.com/a.apk","appgallery"),"https://appdl.dbankcdn.com/a.apk")});
test("AppGallery normalized result and exact package validation",async()=>{
 const fetcher=async url=>Response.json({ok:true,app,storefront:"US",delivery:{files:[{name:pkg+".apk",url:"https://appdl.dbankcdn.com/x.apk",size:42}]}});
 const a=createAdapter("appgallery",{},[],fetcher);const r=await a.resolve(pkg);assert.equal(r.app.packageName,pkg);assert.equal(r.format,"apk");assert.equal(r.files[0].size,42);await assert.rejects(a.resolve("com.other.app"),/identity mismatch/);
});
test("RuStore download v2 normalizes actual response and never mixes versions",async()=>{
 let calls=[];const fetcher=async(url,init)=>{calls.push([String(url),init.method]);if(String(url).includes("overallInfo"))return Response.json({code:"OK",body:{...app,appId:123,appName:"Example"}});return Response.json({code:"OK",body:{versionCode:12,downloadUrls:[{url:"https://cdn.rustore.ru/base.apk",size:123},{url:"https://cdn.rustore.ru/config.apk",size:5}]}})};
 const r=await createAdapter("rustore",{},[],fetcher).resolve(pkg);assert.equal(r.format,"apks");assert.equal(r.files.length,2);assert.equal(calls[1][1],"POST");assert.match(calls[1][0],/v2\/download-link/);
});

test("AppGallery regional server must be confirmed; storefront is independent",async()=>{
 const fetcher=async url=>{
   assert.equal(new URL(url).searchParams.get("region"),"ru");
   return Response.json({ok:true,app,requestedRegion:"ru",serverRegion:"ru",storefront:"US",delivery:{files:[{name:pkg+".apk",url:"https://appdl.dbankcdn.com/x.apk",size:42}]}});
 };
 assert.equal(parseCli(["--region","RU",pkg]).values.region,"ru");
 assert.throws(()=>parseCli(["--region","arbitrary",pkg]));
 const r=await createAdapter("appgallery",{region:"ru"},[],fetcher).resolve(pkg);
 assert.equal(r.serverRegion,"ru");assert.equal(r.storefront,"US");
 await assert.rejects(createAdapter("appgallery",{region:"cn"},[],async()=>Response.json({ok:true,app,storefront:"US"})).resolve(pkg),/not confirmed/);
});

test("Huawei Russian CDN redirects remain trusted only under exact HTTPS suffix",()=>{
  assert.equal(secureUrl("https://appdl-drcn.dbankcdn.ru/a.apk","appgallery"),"https://appdl-drcn.dbankcdn.ru/a.apk");
  assert.throws(()=>secureUrl("https://dbankcdn.ru.evil.example/a.apk","appgallery"));
  assert.throws(()=>secureUrl("http://appdl-drcn.dbankcdn.ru/a.apk","appgallery"));
});

test("RuStore CLI direct-first, network failover, forced transport",async()=>{
 const calls=[];const mock=async url=>{
   calls.push(new URL(url).hostname);
   if(calls.length===1)throw new TypeError("network");
   return Response.json({code:"OK",body:{...app,appId:123,appName:"Example"}});
 };
 const a=createAdapter("rustore",{},[],mock);
 assert.equal((await a.details(pkg)).packageName,pkg);await a.details(pkg);
 assert.deepEqual(calls,["backapi.rustore.ru","rustore-downloader.basil-as.workers.dev","rustore-downloader.basil-as.workers.dev"]);
 for(const transport of ["direct","worker"]){
   const seen=[];await createAdapter("rustore",{transport},[],async url=>{seen.push(new URL(url).hostname);return Response.json({code:"OK",body:{...app,appId:123}})}).details(pkg);
   assert.deepEqual(seen,[transport==="direct"?"backapi.rustore.ru":"rustore-downloader.basil-as.workers.dev"]);
 }
 assert.throws(()=>parseCli(["--transport","invalid"]));
});
test("CLI does not switch transport on authorization or rate-limit failure",async()=>{
 for(const status of [401,403,404,429]){
  let count=0;const a=createAdapter("rustore",{},[],async()=>{count++;return Response.json({code:"ERROR"},{status})});
  await assert.rejects(a.details(pkg),e=>e.status===status);assert.equal(count,1);
 }
});
test("AppGallery explicit direct mode refuses unbundled runtime instead of contacting Worker",()=>{
 assert.throws(()=>createAdapter("appgallery",{transport:"direct"},[]),/Direct metadata transport is unavailable/);
});
