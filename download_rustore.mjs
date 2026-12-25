#!/usr/bin/env node
// Downloader family: standalone batch client. Generated entry point; shared core is scripts/batch-core.mjs.
import { parseArgs } from "node:util";
import { readFile,writeFile,mkdir,rename,rm,rmdir,stat,lstat,open } from "node:fs/promises";
import { createReadStream,createWriteStream } from "node:fs";
import { createHash,webcrypto } from "node:crypto";
import { resolve,join,basename } from "node:path";
import * as zlib from "node:zlib";
import { pipeline } from "node:stream/promises";
import { Readable, Writable } from "node:stream";
import { createContext,runInContext } from "node:vm";
import { setTimeout as sleep } from "node:timers/promises";
export const ORIGINS=Object.freeze({rustore:"https://rustore-downloader.basil-as.workers.dev","google-play":"https://google-play-downloader.basil-as.workers.dev",appgallery:"https://appgallery-downloader.basil-as.workers.dev"});
export const PACKAGE=/^[A-Za-z][A-Za-z0-9_]*(?:\.[A-Za-z][A-Za-z0-9_]*)+$/;
const PREFIX=/^[A-Za-z][A-Za-z0-9_]*(?:\.[A-Za-z][A-Za-z0-9_]*)*\.$/;
const ARCHES=["arm64","armv7","x86_64","x86","tv"];
const ABIS={arm64:"arm64-v8a",armv7:"armeabi-v7a",x86_64:"x86_64",x86:"x86",tv:"tv"};
const sha=s=>createHash("sha256").update(s).digest("hex");
export function parsePackages(s){return String(s).replace(/^\uFEFF/,"").split(/\r?\n/).flatMap(l=>l.split("#",1)[0].split(/[\s,;]+/).filter(Boolean))}
const AG_ID=/^C\d{1,20}$/;
function appGalleryIdentifier(input){
  const value=String(input).trim();
  if(PACKAGE.test(value))return {package:value};
  if(AG_ID.test(value.toUpperCase()))return {id:value.toUpperCase()};
  if(/^https:\/\//i.test(value)){
    const u=new URL(value);
    if(u.username||u.password||u.port||!["appgallery.huawei.com","appgallery.cloud.huawei.com","appgallery.huawei.ru"].includes(u.hostname))throw new Error("Untrusted AppGallery link");
    const path=u.hash.startsWith("#/")?u.hash.slice(1).split("?")[0]:u.pathname;
    const id=path.match(/^\/(?:app|appdl|outGoingApp|marketshare\/app)\/(C\d{1,20})\/?$/i)?.[1];
    if(id)return {id:id.toUpperCase()};
    const pkg=path==="/app/detail"?u.searchParams.get("id"):u.searchParams.get("pkgName");
    if(["/appDetail","/app/detail"].includes(path)&&PACKAGE.test(pkg||""))return {package:pkg};
  }
  throw new Error("Specify an exact Android package, AppGallery C-ID or HTTPS link");
}
function confirmIdentifier(store,app,input){
  if(store!=="appgallery")return confirmApp(app,input);
  const q=appGalleryIdentifier(input);
  if(!PACKAGE.test(app.packageName||"")||(q.id?app.appId!==q.id:app.packageName!==q.package))throw new TransferError("AppGallery identity mismatch",409);
  return app;
}
function storeInputs(store,source){
  if(store!=="appgallery")return parsePackages(source);
  const out=[];
  for(const line of String(source).replace(/^\uFEFF/,"").split(/\r?\n/)){
    for(const token of line.split(/[\s,;]+/).filter(Boolean)){
      if(token.startsWith("#"))break;
      const isLink=/^https:\/\//i.test(token);
      const value=isLink?token:token.split("#",1)[0];
      if(value){const q=appGalleryIdentifier(value);out.push(q.id||q.package);}
      if(!isLink&&token.includes("#"))break;
    }
  }
  return out;
}
function nonempty(v){return typeof v==="string"&&v.trim()?v.trim():null}
function safeInt(v){const n=Number(v);return Number.isSafeInteger(n)&&n>0?n:null}
function partName(s){const x=String(s??"").replace(/[^A-Za-z0-9._-]/g,"_").slice(0,120);if(!x||x==="."||x==="..")throw new Error("Invalid file or version name");return x}
function safeName(s,extension){const name=partName(s);if(name!==s||!name.toLowerCase().endsWith(extension)||basename(name)!==name)throw new Error("Invalid delivery file name");return name}
function trustedGoogleCdn(s,redirect=false){
  try{const u=new URL(s),h=u.hostname;
    return u.protocol==="https:"&&!u.username&&!u.password&&!u.port&&(
      h==="play.googleapis.com"||h==="android.clients.google.com"||h.endsWith(".googleusercontent.com")||
      (redirect&&(h.endsWith(".gvt1.com")||h==="dl.google.com"||h==="dl-ssl.google.com")));
  }catch{return false;}
}
function publicGoogleFile(f,opts){return opts.transport!=="worker"&&!f.cookies?.length&&trustedGoogleCdn(f.url)?f.url:null;}
export function secureUrl(s,store){
  const u=new URL(s);
  if(u.protocol!=="https:"||u.username||u.password||u.port)throw new Error("Unsafe download URL");
  if(store==="appgallery"&&!["dbankcloud.com","dbankcloud.ru","dbankcloud.cn","dbankcdn.com","dbankcdn.ru"].some(d=>u.hostname===d||u.hostname.endsWith("."+d)))throw new Error("Untrusted Huawei CDN");
  if(store==="google-play"&&u.origin!==ORIGINS["google-play"])throw new Error("Untrusted Google Play download transport");
  if(store==="rustore"&&(!u.hostname.includes(".")||/^[\d.]+$/.test(u.hostname)||u.hostname==="localhost"||/\.(local|internal|localhost)$/.test(u.hostname)))throw new Error("Invalid RuStore download host");
  return u.href
}
function digestValue(value){
  if(typeof value!=="string")return null;
  const v=value.trim();if(/^[a-f\d]{64}$/i.test(v))return {algorithm:"sha256",hex:v.toLowerCase()};
  if(/^[a-f\d]{40}$/i.test(v))return {algorithm:"sha1",hex:v.toLowerCase()};
  if(/^[A-Za-z0-9_+/-]+={0,2}$/.test(v)){
    const b=Buffer.from(v,"base64");if(b.length===32||b.length===20)return{algorithm:b.length===32?"sha256":"sha1",hex:b.toString("hex")}
  }
  return null
}
export function fileIdentity(store,app,file){return sha(JSON.stringify([store,app.packageName,app.versionName,app.versionCode,file.name,file.size,file.digest||sha(file.url)]))}
export class TransferError extends Error{constructor(message,status=0,retryAfter=0){super(message);this.status=status;this.retryAfter=retryAfter}}
function retryAfter(r){const value=r.headers.get("retry-after");if(!value)return 0;const n=Number(value);return Number.isFinite(n)?Math.min(120,Math.max(0,n)):Math.min(120,Math.max(0,(Date.parse(value)-Date.now())/1000||0))}
function cleanError(e){return String(e?.message||e).replace(/https?:\/\/[^\s"'<>]+/g,"[URL]").replace(/[\u0000-\u001f\u007f]/g," ").slice(0,400)}
function apiURL(store,path,params,origin=ORIGINS[store]){const url=new URL(path,origin);for(const[k,v]of Object.entries(params||{}))if(v!=null)url.searchParams.set(k,String(v));return url}
const TRANSPORTS=["auto","direct","worker","fallback"];
const transportError=e=>!e.status||[408,500,502,503,504,520,521,522,523,524,525,526].includes(e.status);
function normalizeWorkerOrigin(value){
  const raw=String(value||"").trim();if(!raw)return null;
  try{const u=new URL(raw);const local=u.hostname==="localhost"||u.hostname==="127.0.0.1";if((u.protocol!=="https:"&&!(u.protocol==="http:"&&local))||u.username||u.password)return null;return u.origin}catch{return null}
}
export function workerOriginsFor(store,opts={}){
  const primary=normalizeWorkerOrigin(opts.worker)||ORIGINS[store];
  const envList=String(process.env.APK_FAMILY_FALLBACK_WORKERS||"").split(/[\s,;]+/);
  const cliList=(Array.isArray(opts["fallback-worker"])?opts["fallback-worker"]:[opts["fallback-worker"]]).flatMap(v=>String(v||"").split(/[\s,;]+/));
  const fallbacks=[...new Set([...cliList,...envList].map(normalizeWorkerOrigin).filter(Boolean))].filter(o=>o!==primary);
  return opts.transport==="fallback"?[...fallbacks,primary]:[primary,...fallbacks];
}
async function request(store,path,params={},body,fetcher=fetch,{direct=false,local=null,origin=ORIGINS[store]}={}){
  const url=apiURL(store,path,params,origin);
  if(direct&&store==="rustore"){url.hostname="backapi.rustore.ru";url.pathname=url.pathname.slice(4);}
  let response;
  try{
    response=await (local?local(url):fetcher(url,{method:body===undefined?"GET":"POST",headers:{Accept:"application/json",...(body===undefined?{}:{"Content-Type":"application/json"}),...(store==="rustore"?{ruStoreVerCode:"110802"}:{})},body:body===undefined?undefined:JSON.stringify(body),redirect:"error",signal:AbortSignal.timeout(direct?15000:60000)}));
  }catch{throw new TransferError("Store API connection failed",502);}
  let data;
  try{data=await response.json()}catch{throw new TransferError("Store API invalid JSON (HTTP "+response.status+")",response.ok?502:response.status,retryAfter(response))}
  if(!response.ok){
    if(store==="appgallery")throw new TransferError("AppGallery "+(data?.error?.code||"HTTP "+response.status)+": "+(data?.error?.message||"API request failed"),response.status,retryAfter(response));
    throw new TransferError("RuStore API HTTP "+response.status,response.status,retryAfter(response));
  }
  if(store==="rustore"){
    if(data?.code!=="OK"||data.body==null)throw new TransferError("RuStore API: "+String(data?.code||"invalid_response"),["NOT_FOUND","APP_NOT_FOUND"].includes(data?.code)?404:422);
    return data.body;
  }
  if(!data?.ok)throw new TransferError("AppGallery API: "+String(data?.error?.code||"invalid_response"),422);
  return data
}
const AG_MODULES=["js/family.js","js/common.js","worker/appgallery.js","worker/search-relevance.js","worker/site-worker.js"];
async function localAppGallery(sources,fetcher){
  const sourceMap=new Map(sources),urls=new Map();
  for(const name of AG_MODULES){
    const original=sourceMap.get(name);
    if(typeof original!=="string")throw new Error("Local AppGallery runtime is not bundled");
    let source=original;
    for(const [dep,url]of urls){
      const relative=dep.startsWith("js/")?(name.startsWith("js/")?"./"+dep.slice(3):"../"+dep):"./"+dep.split("/").at(-1);
      source=source.replaceAll('from "'+relative+'"','from "'+url+'"');
    }
    source=source.replaceAll("console.info(","console.warn(");
    urls.set(name,"data:text/javascript;base64,"+Buffer.from(source).toString("base64"));
  }
  const {createClient}=await import(urls.get("worker/appgallery.js"));
  const {createWorker}=await import(urls.get("worker/site-worker.js"));
  return createWorker(null,(region,opts)=>createClient(fetcher,{region,...opts}));
}
function makeStoreRequest(store,opts,sources,fetcher){
  const mode=opts.transport||"auto";
  if(!TRANSPORTS.includes(mode))throw new Error("Invalid transport");
  const directAvailable=store==="rustore"||store==="appgallery"&&AG_MODULES.every(p=>sources.some(x=>x[0]===p));
  const cooldown=new Map();
  const originCooldown=new Map();
  const origins=workerOriginsFor(store,opts);
  let localPromise;
  if(mode==="direct"&&!directAvailable)throw new Error("Direct metadata transport is unavailable for this store");
  return async(path,params,body)=>{
    const key=(body===undefined?"GET ":"POST ")+path.replace(/(\/overallInfo|\/allAppVersionWhatsNew)\/[^/]+$/,"$1/:id");
    if((mode==="auto"||mode==="direct")&&directAvailable&&(mode==="direct"||!(cooldown.get(key)>Date.now()))){
      try{
        const local=store==="appgallery"?async url=>(await (localPromise??=localAppGallery(sources,fetcher))).fetch(new Request(url)):null;
        const data=await request(store,path,params,body,fetcher,{direct:true,local});
        cooldown.delete(key);return data;
      }catch(e){
        if(mode==="direct"||!transportError(e))throw e;
        cooldown.set(key,Date.now()+30000);
        console.warn("  Direct API unavailable; using configured Worker");
      }
    }
    const ordered=[...origins.filter(o=>!(originCooldown.get(o)>Date.now())),...origins.filter(o=>originCooldown.get(o)>Date.now())];
    let lastError;
    for(let i=0;i<ordered.length;i++){
      const origin=ordered[i];
      try{
        const data=await request(store,path,params,body,fetcher,{origin});
        originCooldown.delete(origin);return data;
      }catch(e){
        lastError=e;
        if(!transportError(e)||i===ordered.length-1)throw e;
        originCooldown.set(origin,Date.now()+30000);
        console.warn(`  Worker ${origin} unavailable; failing over to next mirror`);
      }
    }
    throw lastError||new TransferError("All configured Workers unavailable",502);
  };
}
function ruApp(a){return{packageName:a.packageName,name:a.appName||a.name||a.packageName,appId:a.appId,versionName:nonempty(a.versionName),versionCode:safeInt(a.versionCode),size:safeInt(a.fileSize)}}
function gpApp(a){return{packageName:a.package,name:a.title||a.package,appId:a.package,versionName:nonempty(a.version),versionCode:safeInt(a.versionCode),size:null}}
function agApp(a){return{packageName:a.packageName,name:a.name,appId:a.appId,versionName:nonempty(a.versionName),versionCode:safeInt(a.versionCode),size:safeInt(a.size)}}
function confirmApp(app,pkg){if(app.packageName!==pkg)throw new TransferError("Package identity mismatch",409);return app}
function normalizedFile(store,name,url,size,digest,kind="apk"){return{name:safeName(name,kind==="apk"?".apk":".obb"),url:secureUrl(url,store),size:safeInt(size),digest:digestValue(digest),kind}}
function normalizedResult(store,app,files,storefront=null,arch=null){if(!app.versionName&&!app.versionCode)throw new TransferError("No confirmed version",422);if(!files.some(f=>f.kind==="apk"))throw new TransferError("No APK files",422);if(new Set(files.map(f=>f.name)).size!==files.length)throw new Error("Duplicate delivery file names");return{store,app,storefront,arch,files,format:files.filter(f=>f.kind==="apk").length>1?"apks":"apk"}}
function makePlay(sources,opts,fetcher){
  if(!Array.isArray(sources)||sources.length!==3)throw new Error("Google Play runtime is not bundled in this script");
  const origins=workerOriginsFor("google-play",opts);
  const storage=()=>{const m=new Map();return{getItem:k=>m.get(k)||null,setItem:(k,v)=>m.set(k,v),removeItem:k=>m.delete(k)}};
  class MutationObserver{observe(){}}
  const ctx=createContext({fetch:fetcher,URL,URLSearchParams,Headers,Request,Response,AbortController,AbortSignal,TextEncoder,TextDecoder,Uint8Array,DOMException,setTimeout,clearTimeout,btoa,atob,crypto:webcrypto,console,MutationObserver,sessionStorage:storage(),localStorage:storage(),location:new URL(origins[0]),document:{documentElement:{},querySelectorAll:()=>[]}});
  ctx.window=ctx;ctx.PLAY_FALLBACK_WORKERS=origins.slice(1);
  for(const [name,source]of sources)runInContext(source,ctx,{filename:name});
  ctx.PlayTransport.setProfileOptions({country:opts.country,locale:opts.locale,density:opts.density});
  if(ctx.PlayTransport.setFallbackOrigins&&origins.length>1)ctx.PlayTransport.setFallbackOrigins(origins.slice(1));
  return{client:ctx.GooglePlayClient,transport:ctx.PlayTransport}
}
export function createAdapter(store,opts={},sources=[],fetcher=fetch){
  const req=store==="google-play"?null:makeStoreRequest(store,opts,sources,fetcher);
  if(store==="rustore"){
    async function details(pkg){return confirmApp(ruApp(await req("/api/applicationData/overallInfo/"+encodeURIComponent(pkg))),pkg)}
    return {details,async search(q){
      if(PACKAGE.test(q))return[await details(q)];let a=[];const prefix=PREFIX.test(q);
      for(let page=0;page<(prefix?3:1);page++){const r=await req("/api/applicationData/apps",{query:q,pageNumber:page,pageSize:25});const rows=Array.isArray(r.content)?r.content:[];a.push(...rows.map(ruApp));if(!rows.length||page+1>=Number(r.totalPages||1))break}
      return [...new Map(a.filter(x=>PACKAGE.test(x.packageName||"")&&(!prefix||x.packageName.startsWith(q))).map(x=>[x.packageName,x])).values()]
    },async resolve(pkg){
      const app=await details(pkg);if(!app.appId)throw new TransferError("RuStore returned no appId",422);
      const profile={appId:app.appId,firstInstall:true,mobileServices:["GMS","HMS"],supportedAbis:["arm64-v8a","armeabi-v7a","x86_64","x86"],screenDensity:640,supportedLocales:["ru_RU","en_US"],sdkVersion:35,withoutSplits:false,signatureFingerprint:null};
      let d;try{d=await req("/api/applicationData/v2/download-link",{},profile)}catch(e){if([401,403,429].includes(e.status)||e.status>=500)throw e;d=null}
      let rows=d?.downloadUrls;
      if((!Array.isArray(rows)||!rows.length)&&d?.apkUrl)rows=[{url:d.apkUrl}];
      if(!Array.isArray(rows)||!rows.length){d=await req("/api/applicationData/download-link",{},{appId:app.appId,firstInstall:true});rows=d.downloadUrls}
      if((!Array.isArray(rows)||!rows.length)&&d.apkUrl)rows=[{url:d.apkUrl}];
      if(!Array.isArray(rows)||!rows.length)throw new TransferError("RuStore returned no APK links",422);
      if(app.versionCode&&safeInt(d.versionCode)&&app.versionCode!==safeInt(d.versionCode))throw new TransferError("RuStore version changed; resolve again",409);
      app.versionCode=safeInt(d.versionCode)||app.versionCode;
      const entries=[...new Map(rows.map(entry=>{const f=typeof entry==="string"?{url:entry}:entry;return [secureUrl(f.url,store),f]})).values()];
      return normalizedResult(store,app,entries.map((f,i)=>normalizedFile(store,`${pkg}${i?"-"+(i+1):""}.apk`,f.url,f.size,f.sha256||f.hash)))
    }}
  }
  if(store==="appgallery"){
    const region=(opts.region||"auto").toLowerCase();
    if(!["auto","eu","ru","cn","asia"].includes(region))throw new Error("Invalid AppGallery regional server");
    async function regional(path,params){
      const d=await req(path,{...params,...(region==="auto"?{}:{region})});
      if(region!=="auto"&&(d.requestedRegion!==region||d.serverRegion!==region))throw new TransferError("AppGallery regional server was not confirmed",409);
      return d;
    }
    const meta=d=>({requestedRegion:d.requestedRegion||region,serverRegion:d.serverRegion||null,storefront:d.storefront||null});
    return {
      async details(pkg){const d=await regional("/api/v1/details",appGalleryIdentifier(pkg));return {...confirmIdentifier(store,agApp(d.app),pkg),...meta(d)}},
      async search(q){const d=await regional("/api/v1/search",{q});return d.apps.map(a=>({...agApp(a),...meta(d)}))},
      async resolve(pkg){const d=await regional("/api/v1/resolve",appGalleryIdentifier(pkg)),app=confirmIdentifier(store,agApp(d.app),pkg);return {...normalizedResult(store,app,d.delivery.files.map(f=>normalizedFile(store,f.name,f.url,f.size,f.sha256)),d.storefront),...meta(d)}}
    };
  }
  if(store==="google-play"){
    if(opts.transport==="direct")throw new Error("Google Play metadata requires the configured authorization transport; use auto for direct CDN where available");
    const {client,transport}=makePlay(sources,opts,fetcher);
    const config=()=>({country:opts.country||"",locale:opts.locale||"ru-RU",density:opts.density||"",signal:AbortSignal.timeout(120000)});
    const arch=opts.arch||"arm64";
    return {async details(pkg){return confirmApp(gpApp((await client.details(pkg,arch,config())).app),pkg)},
      async search(q){if(PACKAGE.test(q))return [confirmApp(gpApp((await client.details(q,arch,config())).app),q)];const prefix=PREFIX.test(q),search=prefix?q.replace(/\.$/,"").split(".").at(-1):q;return (await client.search(search,arch,config())).map(gpApp).filter(a=>!prefix||a.packageName.startsWith(q))},
      async resolve(pkg){
        const {app:pre}=await client.details(pkg,arch,config());confirmApp(gpApp(pre),pkg);
        const price=String(pre.formattedAmount||"").trim();if(price&&!/^(?:free|бесплатно|gratuit|kostenlos|0(?:[.,]0+)?(?:\s*[A-Z]{3})?)$/i.test(price))throw new TransferError("Paid or unrecognized offer; automatic acquisition disabled",422);
        const r=await client.resolve(pkg,arch,config()),app=confirmApp(gpApp(r.app),pkg);
        if(app.versionCode&&safeInt(r.delivery.versionCode)&&app.versionCode!==safeInt(r.delivery.versionCode))throw new TransferError("Google Play version mismatch",409);
        app.versionCode=safeInt(r.delivery.versionCode)||app.versionCode;
        const files=[r.delivery.base,...(r.delivery.splits||[])].filter(f=>f?.url).map((f,i)=>{
          const name=partName(f.name||`${pkg}-${i}.apk`);const out=normalizedFile(store,name,transport.downloadUrl(f,name),f.size,f.sha256||f.sha1);
          const directUrl=publicGoogleFile(f,opts);return directUrl?{...out,directUrl}:out;
        });
        for(const [i,f]of (r.delivery.additional||[]).entries()){if(!f.url)continue;const kind=String(f.kind||"asset");const name=`${pkg}-${app.versionCode||"latest"}-${partName(kind)}-${i}.${kind.includes("obb")?"obb":"apk"}`;files.push(normalizedFile(store,name,transport.downloadUrl(f,name),f.size,f.sha256||f.sha1,kind.includes("obb")?"obb":"apk"))}
        return normalizedResult(store,app,files,opts.country||null,ABIS[arch])
      }}
  }
  throw new Error("Unknown store")
}
async function exists(p){try{return(await stat(p)).isFile()}catch(e){if(e.code==="ENOENT")return false;throw e}}
async function fileHash(p,algorithm){const h=createHash(algorithm);for await(const chunk of createReadStream(p))h.update(chunk);return h.digest("hex")}
// Portable ZIP/APK validation and stored APKS writer. No subprocesses or external packages.
// Read central directory (including ZIP64); APK signing blocks between data and directory are allowed.
const ZIP32=0xffffffff, ZIP16=0xffff, ZIP_LIMIT=64*1024**3, ZIP_ENTRIES=200000, ZIP_DIRECTORY_LIMIT=128*1024**2;
const crcTable=Uint32Array.from({length:256},(_,i)=>{let n=i;for(let j=0;j<8;j++)n=(n>>>1)^((n&1)?0xedb88320:0);return n>>>0});
export function zipCrc32(chunk,previous=0){
  if(typeof zlib.crc32==="function")return zlib.crc32(chunk,previous);
  let c=(previous^ZIP32)>>>0;for(const b of chunk)c=(crcTable[(c^b)&255]^(c>>>8))>>>0;return(c^ZIP32)>>>0;
}
function zipCheck(ok,message){if(!ok)throw new Error("Invalid ZIP: "+message)}
function zip64Number(b,p){zipCheck(p+8<=b.length,"truncated ZIP64 value");const n=b.readBigUInt64LE(p);zipCheck(n<=BigInt(Number.MAX_SAFE_INTEGER),"ZIP64 value too large");return Number(n)}
async function zipRead(fd,offset,length,limit){
  zipCheck(Number.isSafeInteger(offset)&&Number.isSafeInteger(length)&&offset>=0&&length>=0&&offset+length<=limit,"record out of bounds");
  const b=Buffer.alloc(length);let n=0;while(n<length){const r=await fd.read(b,n,length-n,offset+n);zipCheck(r.bytesRead>0,"truncated file");n+=r.bytesRead}return b;
}
function zipExtra64(extra,fields){
  if(!fields.some(Boolean))return [];
  for(let i=0;i+4<=extra.length;){const id=extra.readUInt16LE(i),size=extra.readUInt16LE(i+2);i+=4;zipCheck(i+size<=extra.length,"truncated extra field");if(id===1){const x=extra.subarray(i,i+size);let p=0;return fields.map(needed=>{if(!needed)return null;const n=zip64Number(x,p);p+=8;return n})}i+=size}
  throw new Error("Invalid ZIP: missing ZIP64 extra field");
}
async function scanZip(path,requireManifest,hashEntries){
  const fd=await open(path,"r");
  try{
    const {size}=await fd.stat();zipCheck(size>=22&&size<=ZIP_LIMIT,"unsupported file size");
    const tailOffset=Math.max(0,size-65557),tail=await zipRead(fd,tailOffset,size-tailOffset,size);
    let at=-1;
    for(let i=tail.length-22;i>=0;i--){if(tail.readUInt32LE(i)===0x06054b50&&i+22+tail.readUInt16LE(i+20)===tail.length){at=i;break}}
    zipCheck(at>=0,"missing end of central directory");const e=tail.subarray(at),eoff=tailOffset+at;
    zipCheck(e.readUInt16LE(4)===0&&e.readUInt16LE(6)===0,"multi-disk archive");
    let count=e.readUInt16LE(10),centralSize=e.readUInt32LE(12),centralOffset=e.readUInt32LE(16),centralEnd=eoff;
    if(count===ZIP16||centralSize===ZIP32||centralOffset===ZIP32){
      const loc=await zipRead(fd,eoff-20,20,size);
      zipCheck(loc.readUInt32LE(0)===0x07064b50&&loc.readUInt32LE(4)===0&&loc.readUInt32LE(16)===1,"invalid ZIP64 locator");
      const p=zip64Number(loc,8),z=await zipRead(fd,p,56,size);
      zipCheck(z.readUInt32LE(0)===0x06064b50&&zip64Number(z,4)>=44&&p+12+zip64Number(z,4)===eoff-20,"invalid ZIP64 end record");
      zipCheck(z.readUInt32LE(16)===0&&z.readUInt32LE(20)===0,"multi-disk ZIP64");
      count=zip64Number(z,32);zipCheck(zip64Number(z,24)===count,"inconsistent ZIP64 entry count");
      centralSize=zip64Number(z,40);centralOffset=zip64Number(z,48);centralEnd=p;
    }else zipCheck(e.readUInt16LE(8)===count,"inconsistent entry count");
    zipCheck(count<=ZIP_ENTRIES&&centralSize<=ZIP_DIRECTORY_LIMIT&&centralOffset+centralSize===centralEnd,"central directory bounds or entry limit");
    let cursor=centralOffset,total=0,manifest=false;const entries=[],names=new Set();
    for(let i=0;i<count;i++){
      const c=await zipRead(fd,cursor,46,centralEnd);zipCheck(c.readUInt32LE(0)===0x02014b50,"bad central header");
      const flags=c.readUInt16LE(8),method=c.readUInt16LE(10),crc=c.readUInt32LE(16),nl=c.readUInt16LE(28),xl=c.readUInt16LE(30),cl=c.readUInt16LE(32);
      zipCheck(!(flags&0x2041)&&(method===0||method===8)&&c.readUInt16LE(34)===0,"encrypted, multi-disk or unsupported compression");
      let compressed=c.readUInt32LE(20),plain=c.readUInt32LE(24),local=c.readUInt32LE(42);
      const data=await zipRead(fd,cursor+46,nl+xl+cl,centralEnd);cursor+=46+data.length;
      const name=data.subarray(0,nl),key=name.toString("hex");
      zipCheck(nl>0&&!name.includes(0)&&!names.has(key),"empty or duplicate entry");names.add(key);
      const z=zipExtra64(data.subarray(nl,nl+xl),[plain===ZIP32,compressed===ZIP32,local===ZIP32]);
      plain=z[0]??plain;compressed=z[1]??compressed;local=z[2]??local;
      total+=plain;zipCheck(total<=ZIP_LIMIT&&(method!==0||plain===compressed),"uncompressed size limit or stored size mismatch");
      const l=await zipRead(fd,local,30,centralOffset);
      zipCheck(l.readUInt32LE(0)===0x04034b50&&l.readUInt16LE(6)===flags&&l.readUInt16LE(8)===method,"local header mismatch");
      const ln=l.readUInt16LE(26),lx=l.readUInt16LE(28),localData=await zipRead(fd,local+30,ln+lx,centralOffset);
      zipCheck(localData.subarray(0,ln).equals(name),"local filename mismatch");
      if(!(flags&8)){
        let lc=l.readUInt32LE(18),lp=l.readUInt32LE(22);
        const zz=zipExtra64(localData.subarray(ln),[lp===ZIP32,lc===ZIP32]);lp=zz[0]??lp;lc=zz[1]??lc;
        zipCheck(l.readUInt32LE(14)===crc&&lc===compressed&&lp===plain,"local CRC or size mismatch");
      }
      const start=local+30+ln+lx,end=start+compressed;
      zipCheck(end<=centralOffset,"entry data out of bounds");
      if(name.equals(Buffer.from("AndroidManifest.xml"))&&plain>0)manifest=true;
      entries.push({name:name.toString("utf8"),local,start,end,compressed,plain,method,crc});
    }
    zipCheck(cursor===centralEnd,"central directory size mismatch");
    entries.sort((a,b)=>a.local-b.local);
    for(let i=1;i<entries.length;i++)zipCheck(entries[i-1].end<=entries[i].local,"overlapping entries");
    if(requireManifest)zipCheck(manifest,"AndroidManifest.xml missing or empty");
    for(const entry of entries){
      let bytes=0,crc=0;const hashes=hashEntries?{sha1:createHash("sha1"),sha256:createHash("sha256")}:null;
      const sink=new Writable({write(chunk,enc,done){bytes+=chunk.length;if(bytes>entry.plain)return done(new Error("Invalid ZIP: uncompressed size exceeded"));crc=zipCrc32(chunk,crc);if(hashes)for(const h of Object.values(hashes))h.update(chunk);done()}});
      const source=entry.compressed?createReadStream(path,{start:entry.start,end:entry.end-1}):Readable.from([]);
      if(entry.method===8){const inflate=zlib.createInflateRaw();await pipeline(source,inflate,sink);zipCheck(inflate.bytesWritten===entry.compressed,"compressed size mismatch")}
      else await pipeline(source,sink);
      zipCheck(bytes===entry.plain&&crc===entry.crc,"CRC32 or uncompressed size mismatch");
      if(hashes)for(const [algorithm,h] of Object.entries(hashes))entry[algorithm]=h.digest("hex");
    }
    return entries.map(({name,plain,crc,sha1,sha256})=>({name,size:plain,crc,...(hashEntries?{sha1,sha256}:{})}));
  }finally{await fd.close()}
}
export async function verifyZip(path,{requireManifest=false,hashEntries=false}={}){return scanZip(path,requireManifest,hashEntries)}
function put64(b,p,n){b.writeBigUInt64LE(BigInt(n),p)}
function extra64(values){if(!values.length)return Buffer.alloc(0);const b=Buffer.alloc(4+8*values.length);b.writeUInt16LE(1);b.writeUInt16LE(8*values.length,2);values.forEach((v,i)=>put64(b,4+8*i,v));return b}
export async function writeStoredZip(path,files){
  zipCheck(files.length>0&&files.length<=ZIP_ENTRIES,"entry count limit");
  const fd=await open(path,"wx");let offset=0,success=false;const central=[],names=new Set();
  async function write(b){let p=0;while(p<b.length){const r=await fd.write(b,p,b.length-p,offset);zipCheck(r.bytesWritten>0,"write failed");p+=r.bytesWritten;offset+=r.bytesWritten;zipCheck(offset<=ZIP_LIMIT,"archive size limit")}}
  try{
    for(const file of files){
      const name=Buffer.from(file.name,"utf8");zipCheck(name.length>0&&name.length<=ZIP16&&!file.name.includes("/")&&!file.name.includes("\\")&&!file.name.includes("\0")&&file.name!=="."&&file.name!==".."&&!names.has(file.name),"unsafe or duplicate output entry");names.add(file.name);
      const memory=Buffer.isBuffer(file.data)?file.data:null,source=()=>memory?Readable.from([memory]):createReadStream(file.path);
      let size=0,crc=0;for await(const chunk of source()){size+=chunk.length;zipCheck(size<=ZIP_LIMIT,"entry size limit");crc=zipCrc32(chunk,crc)}
      const local=offset,large=size>=ZIP32,far=local>=ZIP32,lx=extra64(large?[size,size]:[]),cx=extra64([...(large?[size,size]:[]),...(far?[local]:[])]);
      const l=Buffer.alloc(30);l.writeUInt32LE(0x04034b50);l.writeUInt16LE(large?45:20,4);l.writeUInt16LE(0x800,6);l.writeUInt16LE(33,12);l.writeUInt32LE(crc,14);l.writeUInt32LE(large?ZIP32:size,18);l.writeUInt32LE(large?ZIP32:size,22);l.writeUInt16LE(name.length,26);l.writeUInt16LE(lx.length,28);
      await write(l);await write(name);await write(lx);
      let actual=0,actualCrc=0;for await(const chunk of source()){actual+=chunk.length;actualCrc=zipCrc32(chunk,actualCrc);await write(chunk)}zipCheck(actual===size&&actualCrc===crc,"input changed during packaging");
      const c=Buffer.alloc(46);c.writeUInt32LE(0x02014b50);c.writeUInt16LE(45,4);c.writeUInt16LE(large||far?45:20,6);c.writeUInt16LE(0x800,8);c.writeUInt16LE(33,14);c.writeUInt32LE(crc,16);c.writeUInt32LE(large?ZIP32:size,20);c.writeUInt32LE(large?ZIP32:size,24);c.writeUInt16LE(name.length,28);c.writeUInt16LE(cx.length,30);c.writeUInt32LE(far?ZIP32:local,42);central.push(c,name,cx);
    }
    const start=offset;for(const b of central)await write(b);zipCheck(offset-start<=ZIP_DIRECTORY_LIMIT,"central directory size limit");const length=offset-start,count=files.length,large=count>=ZIP16||start>=ZIP32||length>=ZIP32;
    if(large){
      const p=offset,z=Buffer.alloc(56);z.writeUInt32LE(0x06064b50);put64(z,4,44);z.writeUInt16LE(45,12);z.writeUInt16LE(45,14);put64(z,24,count);put64(z,32,count);put64(z,40,length);put64(z,48,start);await write(z);
      const loc=Buffer.alloc(20);loc.writeUInt32LE(0x07064b50);put64(loc,8,p);loc.writeUInt32LE(1,16);await write(loc);
    }
    const e=Buffer.alloc(22);e.writeUInt32LE(0x06054b50);e.writeUInt16LE(large?ZIP16:count,8);e.writeUInt16LE(large?ZIP16:count,10);e.writeUInt32LE(large?ZIP32:length,12);e.writeUInt32LE(large?ZIP32:start,16);await write(e);success=true;
  }finally{await fd.close();if(!success)await rm(path,{force:true})}
}
async function valid(p,f){
  try{const s=await stat(p);if(!s.isFile()||s.size<=0||(f.size&&s.size!==f.size))return false;
    if(f.digest&&await fileHash(p,f.digest.algorithm)!==f.digest.hex)return false;
    if(f.kind==="apk")await verifyZip(p,{requireManifest:true});
    else if(!f.size&&!f.digest)return false;
    return true
  }catch{return false}
}
async function atomic(p,value){const temp=p+"."+webcrypto.randomUUID()+".tmp";try{await writeFile(temp,value,{mode:0o600,flag:"wx"});await rename(temp,p)}finally{await rm(temp,{force:true})}}
export function validRange(value,offset){const m=String(value||"").match(/^bytes (\d+)-(\d+)\/(\d+|\*)$/);return Boolean(m&&Number(m[1])===offset&&Number(m[2])>=offset)}
async function openTransfer(store,url,offset,{googleDirect=false}={}){
  for(let i=0;i<6;i++){
    if(googleDirect){if(store!=="google-play"||!trustedGoogleCdn(url,i>0))throw new TransferError("Untrusted Google CDN redirect",409);}
    else url=secureUrl(url,store);
    let response;try{response=await fetch(url,{headers:offset?{Range:`bytes=${offset}-`}:{},redirect:"manual",signal:AbortSignal.timeout(1800000)})}catch{throw new TransferError("Download connection failed")}
    if([301,302,303,307,308].includes(response.status)){const loc=response.headers.get("location");await response.body?.cancel();if(!loc)throw new TransferError("Invalid redirect");url=new URL(loc,url).href;continue}
    if(!response.ok||!response.body){await response.body?.cancel();throw new TransferError(`Download HTTP ${response.status}`,response.status,retryAfter(response))}
    return response
  }
  throw new TransferError("Too many download redirects")
}
async function transfer(result,file,folder){
  const p=join(folder,file.name),part=p+".part",identity=part+".json",key=fileIdentity(result.store,result.app,file),verified=p+".verified.json";
  if(await exists(p)&&await readFile(verified,"utf8").catch(()=>"")===key&&await valid(p,file)){console.log("  SKIP",file.name);return p}
  if(await readFile(identity,"utf8").catch(()=>"")!==key)await rm(part,{force:true});await atomic(identity,key);
  let offset=await exists(part)?(await stat(part)).size:0;
  if(file.size&&offset>=file.size){if(await valid(part,file)){await rename(part,p);await atomic(verified,key);await rm(identity,{force:true});return p}await rm(part,{force:true});offset=0}
  console.log("  GET",file.name,offset?`(resume ${offset} bytes)`:"");
  let response;
  try{
    if(file.directUrl&&result.store==="google-play"){
      try{response=await openTransfer(result.store,file.directUrl,offset,{googleDirect:true});}
      catch(e){if(!transportError(e))throw e;console.warn("  Direct CDN unavailable; using configured delivery transport");}
    }
    if(!response)response=await openTransfer(result.store,file.url,offset);
  }catch(e){if(e.status===416){await rm(part,{force:true});}throw e}
  if(offset&&response.status===206){if(!validRange(response.headers.get("content-range"),offset)){await response.body.cancel();await rm(part,{force:true});throw new TransferError("Incorrect Content-Range")}}
  else if(response.status===200)offset=0;
  else if(response.status===206&&!validRange(response.headers.get("content-range"),0)){await response.body.cancel();throw new TransferError("Incorrect initial Content-Range")}
  await pipeline(Readable.fromWeb(response.body),createWriteStream(part,{flags:offset?"a":"w",mode:0o600}));
  if(!(await valid(part,file))){await rm(part,{force:true});throw new TransferError("APK/file integrity or size mismatch")}
  await rename(part,p);await atomic(verified,key);await rm(identity,{force:true});return p
}
function bundleMetadata(result){
  return Buffer.from(JSON.stringify({label:result.app.name,version_name:result.app.versionName||"",version_code:result.app.versionCode||0},null,2));
}
async function archive(result,folder,paths){
  if(result.format!=="apks")return null;
  const apk=paths.filter((p,i)=>result.files[i].kind==="apk"),out=join(folder,"bundle.apks"),temp=join(folder,"bundle."+webcrypto.randomUUID()+".tmp");
  try{
    await writeStoredZip(temp,[...apk.map(path=>({name:basename(path),path})),{name:"meta.sai_v1.json",data:bundleMetadata(result)}]);
    const entries=await verifyZip(temp);
    if(entries.length!==apk.length+1||!entries.some(e=>e.name==="meta.sai_v1.json"))throw new Error("Incomplete APKS");
    await rename(temp,out);return out;
  }finally{await rm(temp,{force:true})}
}
export function outputStem(result,opts={}){
  const app=result.app,version=(app.versionName||"version")+(app.versionCode?"-"+app.versionCode:"");
  const profile=result.store==="google-play"?[result.arch||"arm64-v8a",opts.country||result.storefront||"auto",opts.locale||"ru-RU",opts.density||"default"]:
    result.store==="appgallery"?[result.requestedRegion||"auto",result.storefront||"unknown"]:[];
  const raw=[app.packageName,version,result.store,...profile].join("-");
  const clean=raw.replace(/[^A-Za-z0-9._-]/g,"_").replace(/^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?=\.)/i,"_$1");
  return clean===raw&&clean.length<=180?clean:clean.slice(0,160)+"-"+sha(raw).slice(0,16);
}
export function outputPaths(result,root,opts={}){
  const stem=outputStem(result,opts),workRoot=join(root,".apk-downloader-work");
  return {stem,workRoot,folder:opts["keep-files"]?join(root,stem+".parts"):join(workRoot,sha(stem)),final:join(root,stem+"."+result.format)};
}
async function checkedDirectory(path){
  await mkdir(path,{recursive:true});
  if(!(await lstat(path)).isDirectory())throw new TransferError("Work directory must not be a symbolic link",400);
}
async function removeEmpty(path){try{await rmdir(path)}catch(e){if(!["ENOENT","ENOTEMPTY","EEXIST"].includes(e.code))throw e}}
async function existingOutputMatches(path,result){
  // Without an upstream content hash, filename/version and CRC alone cannot establish identity.
  try{
    if(!await exists(path))return false;
    const files=result.files.filter(f=>f.kind==="apk");
    if(!files.every(f=>f.digest))return false;
    if(result.format==="apk")return valid(path,files[0]);
    const entries=await verifyZip(path,{hashEntries:true});
    if(entries.length!==files.length+1)return false;
    const meta=entries.find(e=>e.name==="meta.sai_v1.json");
    if(!meta||meta.sha256!==sha(bundleMetadata(result)))return false;
    return files.every(f=>{const entry=entries.find(e=>e.name===f.name);return entry&&(!f.size||entry.size===f.size)&&entry[f.digest.algorithm]===f.digest.hex});
  }catch{return false}
}
export async function download(adapter,pkg,root,store,opts={}){
  for(let attempt=0;attempt<4;attempt++){
    try{
      const r=await adapter.resolve(pkg);confirmIdentifier(store,r.app,pkg);
      const {stem,workRoot,folder,final}=outputPaths(r,root,opts),extra=r.files.filter(f=>f.kind!=="apk");
      if(!opts["keep-files"]&&extra.length===0&&await existingOutputMatches(final,r)){
        console.log("  SKIP",basename(final));return final;
      }
      if(!opts["keep-files"])await checkedDirectory(workRoot);
      await checkedDirectory(folder);
      const paths=[];for(const f of r.files)paths.push(await transfer(r,f,folder));
      const bundle=await archive(r,folder,paths),primary=bundle||paths[r.files.findIndex(f=>f.kind==="apk")];
      if(!primary)throw new Error("No final APK/APKS");
      if(opts["keep-files"]){
        const kept=bundle?join(folder,stem+".apks"):primary;
        if(bundle)await rename(bundle,kept);
        const manifest={...r,files:await Promise.all(r.files.map(async(f,i)=>({name:f.name,size:(await stat(paths[i])).size,sha256:await fileHash(paths[i],"sha256"),kind:f.kind}))),zipIntegrity:true,publisherSignatureVerified:false};
        await atomic(join(folder,"delivery.json"),JSON.stringify(manifest,null,2)+"\n");
        console.log("  SAVED",kept);return kept;
      }
      // Required non-APK assets must not be discarded. Keep them separately with the same profile.
      for(const f of extra){
        const i=r.files.indexOf(f),source=paths[i],target=join(root,stem+"-"+f.name),tmp=join(folder,"asset-"+webcrypto.randomUUID()+".tmp");
        try{await pipeline(createReadStream(source),createWriteStream(tmp,{flags:"wx"}));await rename(tmp,target)}finally{await rm(tmp,{force:true})}
      }
      // Publish only verified artifacts. Failed/interrupted transfers remain resumable.
      await rename(primary,final);
      await rm(folder,{recursive:true,force:true});await removeEmpty(workRoot);
      console.log("  SAVED",basename(final));return final;
    }catch(e){if(attempt===3||[400,401,403,404,409,422].includes(e.status))throw e;const delay=Math.max(e.retryAfter||0,Math.min(30,(e.status===429?10:2)*2**attempt));console.warn("  RETRY",cleanError(e),"in "+delay+"s");await sleep(delay*1000)}
  }
}
function help(store){const filename=store==="google-play"?"download_googleplay.mjs":`download_${store}.mjs`;return `APK Downloader / ${store}
Node.js 22+ only. Windows, macOS, Linux; no external ZIP tools or npm packages.

  node ${filename} [download] PACKAGE [PACKAGE ...] [--output DIR]
  node ${filename} --file packages.txt
  node ${filename} --failed
  node ${filename} search "app name"
  node ${filename} details PACKAGE
  node ${filename} resolve PACKAGE
  node ${filename} health [--fallback-worker URL]

--file, -f FILE        Read packages (repeatable); # comments, whitespace/comma/semicolon
--output, -o DIR       Output directory (default: current working directory)
--failed               Retry packages from failed-<store>.txt (only present for pending/failed work)
--keep-files           Keep individual APKs and metadata in a .parts folder (opt-in)
--transport MODE       auto (direct-first), direct (no Worker), worker (forced), fallback (mirrors first)
--worker URL           Override primary Worker origin (HTTPS or localhost)
--fallback-worker URL  Fallback Worker mirror(s) (repeatable or comma-separated; env APK_FAMILY_FALLBACK_WORKERS)
--arch PROFILE         Google Play: arm64 (default), armv7, x86_64, x86, tv
--country CC           Google Play: RU, DE, US, GB, IN (default automatic)
--region SERVER        AppGallery: auto, eu, ru, cn, asia (server, not account country)
AppGallery also accepts C-IDs and official HTTPS links for details, resolve and download.
--locale LOCALE        Google Play: default ru-RU
--density DPI          Google Play: optional screen density
--help, -h             Show help

Default: one final APK or APKS per package/version/store/profile directly in the current directory. Required OBB assets remain separate. Completed work files are removed; existing legacy directories are not modified.
Without packages, read a list from stdin (pipe or paste and EOF).
resolve returns JSON with temporary delivery URLs; do not share or persist them.
APK ZIP/size/hash verification is not independent publisher signature verification.`}
export function parseCli(argv){
  const {values,positionals}=parseArgs({args:argv,allowPositionals:true,options:{help:{type:"boolean",short:"h"},file:{type:"string",short:"f",multiple:true},output:{type:"string",short:"o",default:"."},failed:{type:"boolean"},"keep-files":{type:"boolean"},transport:{type:"string",default:"auto"},worker:{type:"string",default:""},"fallback-worker":{type:"string",multiple:true},arch:{type:"string",default:"arm64"},country:{type:"string",default:""},region:{type:"string",default:"auto"},locale:{type:"string",default:"ru-RU"},density:{type:"string",default:""}}});
  let command="download",args=[...positionals];if(["download","search","details","resolve","health"].includes(args[0]))command=args.shift();
  if(!TRANSPORTS.includes(values.transport))throw new Error("Invalid transport: use auto, direct, worker or fallback");
  if(values.worker&&!normalizeWorkerOrigin(values.worker))throw new Error("Invalid --worker origin (must be HTTPS or localhost)");
  values.region=values.region.toLowerCase();if(!["auto","eu","ru","cn","asia"].includes(values.region))throw new Error("Invalid AppGallery regional server");
  values.country=values.country.toUpperCase();if(!ARCHES.includes(values.arch)||!["","RU","DE","US","GB","IN"].includes(values.country)||!/^[a-z]{2}(?:-[A-Z]{2})?$/.test(values.locale)||!/^$|^\d{2,4}$/.test(values.density))throw new Error("Invalid device profile");
  return{command,args,values}
}
async function checkHealth(store,values,fetcher=fetch){
  const origins=workerOriginsFor(store,values);
  const probes=await Promise.all(origins.map(async origin=>{
    const started=Date.now();
    try{
      const r=await fetcher(`${origin}/api/health`,{headers:{Accept:"application/json"},signal:AbortSignal.timeout(8000)});
      const latencyMs=Date.now()-started;
      let data=null;try{data=await r.json()}catch{}
      return {origin,ok:Boolean(r.ok&&data?.ok===true),status:r.status,latencyMs,data};
    }catch(e){
      return {origin,ok:false,status:0,latencyMs:Date.now()-started,error:cleanError(e)};
    }
  }));
  const healthy=probes.find(p=>p.ok);
  return {store,transport:values.transport,ok:Boolean(healthy),activeOrigin:healthy?.origin||null,probes};
}
export async function run(store,sources,argv=process.argv.slice(2),adapterOverride=null){
  try{
    const {command,args,values}=parseCli(argv);
    if(values.help){console.log(help(store));return}
    if(command==="health"){const report=await checkHealth(store,values);console.log(JSON.stringify(report,null,2));if(!report.ok)process.exitCode=1;return}
    if(store!=="appgallery"&&values.region!=="auto")throw new Error("--region is specific to AppGallery; Google Play uses --country");
    if(store==="appgallery"&&values.country)throw new Error("AppGallery uses --region (server), not --country");
    const adapter=adapterOverride||createAdapter(store,values,sources);
    if(command==="search"){const q=args.join(" ").trim();if(!q||q.length>300)throw new Error("Specify a valid search query");console.log(JSON.stringify(await adapter.search(q),null,2));return}
    if(command==="details"||command==="resolve"){if(args.length!==1)throw new Error("Specify one exact app identifier");if(store==="appgallery")appGalleryIdentifier(args[0]);else if(!PACKAGE.test(args[0]))throw new Error("Specify an exact Android package name");console.log(JSON.stringify(await adapter[command](args[0]),null,2));return}
    const root=resolve(values.output),report=join(root,"failed-"+store+".txt");
    let list=args.flatMap(arg=>storeInputs(store,arg));
    for(const f of values.file||[])list.push(...storeInputs(store,await readFile(f,"utf8")));
    const previous=await readFile(report,"utf8").catch(e=>{if(e.code==="ENOENT")return "";throw e});
    const prior=storeInputs(store,previous);
    if(prior.some(p=>!PACKAGE.test(p)&&!(store==="appgallery"&&AG_ID.test(p))))throw new Error("Existing failure report is not a package list; use another --output directory");
    if(values.failed){list.push(...prior);if(!list.length){console.log("No failed packages.");return}}
    if(!list.length&&!values.file&&!values.failed){if(process.stdin.isTTY)console.log("Paste package names, then "+(process.platform==="win32"?"Ctrl-Z, Enter":"Ctrl-D")+" (EOF):");let chunks=[];for await(const c of process.stdin)chunks.push(c);list.push(...storeInputs(store,Buffer.concat(chunks).toString("utf8")))}
    list=[...new Set(list)];if(!list.length)throw new Error("No package names");if(list.some(p=>!PACKAGE.test(p)&&!(store==="appgallery"&&AG_ID.test(p))))throw new Error("Invalid app identifier");
    await mkdir(root,{recursive:true});let failed=[...new Set(prior.filter(p=>!list.includes(p)))],success=0;
    async function savePending(pending){if(pending.length)await atomic(report,[...new Set(pending)].join("\n")+"\n");else await rm(report,{force:true})}
    for(const[i,pkg]of list.entries()){
      await savePending([...failed,...list.slice(i)]);console.log(`\n[${i+1}/${list.length}] ${pkg}`);
      try{await download(adapter,pkg,root,store,values);success++;console.log("  OK",pkg)}catch(e){failed.push(pkg);console.error("  FAILED",cleanError(e))}
      await savePending([...failed,...list.slice(i+1)]);
      if(i+1<list.length)await sleep(1000)
    }
    console.log(`Success: ${success}/${list.length}; failed: ${list.length-success}; output: ${root}`);if(success!==list.length)process.exitCode=1
  }catch(e){console.error(cleanError(e));process.exitCode=1}
}

// Embedded, exact browser protocol sources (Google Play only).
const PLAY_SOURCES = [];
await run("rustore", PLAY_SOURCES);
