// Production smoke: use the actual standalone script; never print signed URLs or auth data.
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
const store=(await readFile(new URL("../index.html",import.meta.url),"utf8")).match(/data-store="([^"]+)"/)?.[1];
const sample={rustore:"com.vkontakte.android","google-play":"org.mozilla.firefox",appgallery:"com.huawei.smarthome"}[store];
const profiles=store==="google-play"?[{pkg:sample,args:["--country","US","--locale","en-US"]},{pkg:"org.videolan.vlc",args:["--country","DE","--locale","en-US"]}]:[{pkg:sample,args:[]}];
let success=false;
for(const {pkg,args}of profiles){
 try{
   const json=execFileSync(process.execPath,["download.mjs","resolve",pkg,...args],{encoding:"utf8",stdio:["ignore","pipe","pipe"],timeout:180000,maxBuffer:2*1024*1024});
   const result=JSON.parse(json);assert.equal(result.app.packageName,pkg);assert.ok(result.app.versionName||result.app.versionCode);assert.ok(result.files.length);
   const f=result.files.find(x=>x.kind==="apk");assert.ok(f);
   const response=await fetch(f.url,{headers:{Range:"bytes=0-3"},redirect:"follow",signal:AbortSignal.timeout(60000)});if(!response.ok){
     const u=new URL(f.url),original=u.searchParams.get("url");let upstreamHost=null;
     if(original)try{upstreamHost=new URL(original).hostname}catch{}
     let apiError=null;try{const ct=response.headers.get("content-type")||"";if(ct.includes("json")){const j=await response.json();apiError=String(j.error?.message||j.error||j.message||"").replace(/https?:\/\/[^\s"'<>]+/g,"[URL]").slice(0,200)}else await response.body?.cancel()}catch{}
     throw new Error(`APK CDN HTTP ${response.status}; host=${u.hostname}; upstreamHost=${upstreamHost||"-"}; contentType=${response.headers.get("content-type")||"-"}; ${apiError||""}`)
   }
   const reader=response.body.getReader(),out=[];try{while(out.length<4){const {done,value}=await reader.read();if(done)break;out.push(...value.subarray(0,4-out.length))}}finally{await reader.cancel();reader.releaseLock()}
   assert.deepEqual(out,[80,75,3,4],"APK ZIP magic");
   console.log(JSON.stringify({ok:true,store,packageName:pkg,version:result.app.versionName,versionCode:result.app.versionCode,format:result.format,files:result.files.length,zipPrefixVerified:true,storefront:result.storefront}));success=true;break
 }catch(e){const safe=String(e.stderr||e.message||"error").replace(/https?:\/\/[^\s"'<>]+/g,"[URL]").replace(/[\u0000-\u001f\u007f]/g," ").slice(0,350);console.error(JSON.stringify({ok:false,store,packageName:pkg,error:safe}))}
}
if(!success)process.exitCode=1;
