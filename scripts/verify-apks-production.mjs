// Real deployed browser/APKS acceptance; no signed URLs in logs.
import assert from "node:assert/strict";
import {createRequire} from "node:module";
import {execFileSync} from "node:child_process";
import {readFile,mkdtemp,readdir,rm,stat,access} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {verifyZip} from "./batch-core.mjs";
const {chromium}=createRequire(import.meta.url)("playwright");
const base="https://basil-as.github.io/rustore-downloader/",worker="https://rustore-downloader.basil-as.workers.dev",pkg="com.vkontakte.android";
let deployed=false;
for(let i=0;i<36;i++){
 try{
   const [h,ui]=await Promise.all([fetch(worker+"/api/health",{cache:"no-store",signal:AbortSignal.timeout(8000)}),fetch(base+"?acceptance="+Date.now(),{cache:"no-store",signal:AbortSignal.timeout(8000)})]);
   if((await h.json()).transportRevision==="direct-first-v1"&&(await ui.text()).includes("20261209-2")){deployed=true;break}
 }catch{}
 await new Promise(r=>setTimeout(r,5000));
}
assert.ok(deployed,"New UI and Worker must be deployed before testing");
const tmp=await mkdtemp(join(tmpdir(),"rustore-split-")),browser=await chromium.launch({headless:true});
try{
 const ctx=await browser.newContext({acceptDownloads:true});
 const page=await ctx.newPage(),routes={directApi:0,cdn:0,workerParts:0,workerApi:0},errors=[];
 page.on("pageerror",e=>errors.push(String(e.message).replace(/https?:\/\/\S+/g,"[URL]")));
 page.on("response",r=>{const u=new URL(r.url());if(u.hostname==="backapi.rustore.ru")routes.directApi++;if(u.hostname==="static.rustore.ru")routes.cdn++;if(u.origin===worker){if(u.pathname==="/api/v1/apks-part")routes.workerParts++;else if(u.pathname.startsWith("/api/"))routes.workerApi++}});
 await page.goto(base+"?package="+pkg,{waitUntil:"domcontentloaded"});
 await page.locator('.app-card[data-package="'+pkg+'"] [data-action="download"]').click({timeout:60000});
 const bundle=page.locator("[data-bundle]");
 await bundle.waitFor({timeout:60000});
 const count=await page.locator("#downloadModal .download-list a").count();assert.ok(count>=2,"Expected a real split delivery");
 const pending=page.waitForEvent("download",{timeout:300000});
 await bundle.click();
 const dl=await pending;assert.match(dl.suggestedFilename(),/\.apks$/);
 const path=join(tmp,"vk.apks");await dl.saveAs(path);
 const entries=await verifyZip(path,{hashEntries:true});
 assert.equal(entries.filter(e=>e.name.endsWith(".apk")).length,count);
 assert.ok(entries.some(e=>e.name==="base.apk")&&entries.some(e=>e.name==="meta.sai_v1.json"));
 execFileSync("unzip",["-q",path,"-d",join(tmp,"parts")]);
 const metadata=JSON.parse(await readFile(join(tmp,"parts","meta.sai_v1.json"),"utf8"));
 const root=join(process.env.ANDROID_HOME||process.env.ANDROID_SDK_ROOT||"/usr/local/lib/android/sdk","build-tools"),versions=(await readdir(root)).sort((a,b)=>b.localeCompare(a,undefined,{numeric:true}));
 let tools;
 for(const v of versions){try{await access(join(root,v,"aapt"));await access(join(root,v,"apksigner"));tools=join(root,v);break}catch{}}
 assert.ok(tools,"Android build tools required");
 let signer=null,bases=0;
 for(const e of entries.filter(e=>e.name.endsWith(".apk"))){
   const apk=join(tmp,"parts",e.name);
   const badging=execFileSync(join(tools,"aapt"),["dump","badging",apk],{encoding:"utf8",maxBuffer:8*1024*1024});
   const line=badging.split("\n").find(x=>x.startsWith("package: "))||"";
   assert.equal(line.match(/\bname='([^']+)'/)?.[1],pkg);assert.equal(line.match(/\bversionCode='([^']+)'/)?.[1],String(metadata.version_code));
   if(!/\bsplit='[^']+'/.test(line))bases++;
   const signature=execFileSync(join(tools,"apksigner"),["verify","--print-certs",apk],{encoding:"utf8",maxBuffer:1024*1024});
   const certs=[...signature.matchAll(/Signer #\d+ certificate SHA-256 digest:\s*([a-f0-9]+)/ig)].map(x=>x[1]).sort();
   assert.ok(certs.length);if(signer)assert.deepEqual(certs,signer);else signer=certs;
 }
 assert.equal(bases,1);assert.deepEqual(errors,[]);
 console.log(JSON.stringify({ok:true,store:"rustore",packageName:pkg,versionCode:metadata.version_code,apkFiles:count,bytes:(await stat(path)).size,oneBase:true,zipIntegrity:true,publisherSignaturesMatch:true,routes}));
 await ctx.close();
}finally{await browser.close();await rm(tmp,{recursive:true,force:true})}
