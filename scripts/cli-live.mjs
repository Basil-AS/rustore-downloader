// Production smoke: use the actual standalone script; never print signed URLs or auth data.
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import { readFile,writeFile,mkdtemp,readdir,rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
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
   console.log(JSON.stringify({ok:true,store,packageName:pkg,version:result.app.versionName,versionCode:result.app.versionCode,format:result.format,files:result.files.length,zipPrefixVerified:true,storefront:result.storefront}));if(process.env.FULL_CLI_SMOKE==="1"){
     const temp=await mkdtemp(join(tmpdir(),"downloader-family-"));
     try{
       const list=join(temp,"packages.txt"),outDir=join(temp,"apk");await writeFile(list,pkg+"\n");
       execFileSync(process.execPath,["download.mjs","--file",list,"--output",outDir,...args],{stdio:["ignore","inherit","inherit"],timeout:420000});
       assert.equal((await readFile(join(outDir,"failed.txt"),"utf8")).trim(),"");
       async function walk(dir){const entries=await readdir(dir,{withFileTypes:true});const paths=await Promise.all(entries.map(e=>e.isDirectory()?walk(join(dir,e.name)):[join(dir,e.name)]));return paths.flat()}
       const all=await walk(join(outDir,pkg)),manifest=all.find(p=>p.endsWith("/delivery.json"));assert.ok(manifest);const record=JSON.parse(await readFile(manifest,"utf8"));assert.equal(record.app.packageName,pkg);assert.equal(record.zipIntegrity,true);
       const apks=all.filter(p=>p.endsWith(".apk")),archives=all.filter(p=>p.endsWith(".apks"));assert.ok(apks.length);if(record.format==="apks")assert.equal(archives.length,1);
       const sdk=process.env.ANDROID_HOME||process.env.ANDROID_SDK_ROOT;let manifestChecks=0,baseCount=0;
       if(sdk){
         const dirs=(await readdir(join(sdk,"build-tools"))).sort((a,b)=>a.localeCompare(b,undefined,{numeric:true}));
         const aapt=join(sdk,"build-tools",dirs.at(-1),"aapt");
         for(const path of apks){
           const text=execFileSync(aapt,["dump","badging",path],{encoding:"utf8",stdio:["ignore","pipe","pipe"],timeout:60000,maxBuffer:4*1024*1024});
           const line=text.split("\n").find(x=>x.startsWith("package: "))||"";assert.equal(line.match(/\bname='([^']+)'/)?.[1],pkg,"APK manifest package mismatch");if(record.app.versionCode)assert.equal(line.match(/\bversionCode='([^']+)'/)?.[1],String(record.app.versionCode),"APK manifest versionCode mismatch");if(!/\bsplit='[^']+'/.test(line))baseCount++;manifestChecks++;
         }
         if(record.format==="apks")assert.equal(baseCount,1,"APKS must contain one base APK");
       }
       console.log(JSON.stringify({ok:true,store,fullBatch:true,packageName:pkg,apkFiles:apks.length,archives:archives.length,manifestChecks,baseCount}));
     }finally{await rm(temp,{recursive:true,force:true})}
   }
   success=true;break
 }catch(e){const safe=String(e.stderr||e.message||"error").replace(/https?:\/\/[^\s"'<>]+/g,"[URL]").replace(/[\u0000-\u001f\u007f]/g," ").slice(0,350);console.error(JSON.stringify({ok:false,store,packageName:pkg,error:safe}))}
}
if(!success)process.exitCode=1;
