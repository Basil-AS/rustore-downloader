#!/usr/bin/env node
// Downloader family: standalone batch client. Generated entry point; shared core is scripts/batch-core.mjs.
import { parseArgs } from "node:util";
import { readFile,writeFile,mkdir,rename,rm,stat,open } from "node:fs/promises";
import { createReadStream,createWriteStream } from "node:fs";
import { createHash,webcrypto } from "node:crypto";
import { resolve,join,basename } from "node:path";
import { spawn,execFileSync } from "node:child_process";
import { pipeline } from "node:stream/promises";
import { Readable } from "node:stream";
import { createContext,runInContext } from "node:vm";
import { setTimeout as sleep } from "node:timers/promises";
export const ORIGINS=Object.freeze({rustore:"https://rustore-downloader.basil-as.workers.dev","google-play":"https://google-play-downloader.basil-as.workers.dev",appgallery:"https://appgallery-downloader.basil-as.workers.dev"});
export const PACKAGE=/^[A-Za-z][A-Za-z0-9_]*(?:\.[A-Za-z][A-Za-z0-9_]*)+$/;
const PREFIX=/^[A-Za-z][A-Za-z0-9_]*(?:\.[A-Za-z][A-Za-z0-9_]*)*\.$/;
const ARCHES=["arm64","armv7","x86_64","x86","tv"];
const ABIS={arm64:"arm64-v8a",armv7:"armeabi-v7a",x86_64:"x86_64",x86:"x86",tv:"tv"};
const sha=s=>createHash("sha256").update(s).digest("hex");
export function parsePackages(s){return String(s).replace(/^\uFEFF/,"").split(/\r?\n/).flatMap(l=>l.split("#",1)[0].split(/[\s,;]+/).filter(Boolean))}
function nonempty(v){return typeof v==="string"&&v.trim()?v.trim():null}
function safeInt(v){const n=Number(v);return Number.isSafeInteger(n)&&n>0?n:null}
function partName(s){const x=String(s??"").replace(/[^A-Za-z0-9._-]/g,"_").slice(0,120);if(!x||x==="."||x==="..")throw new Error("Invalid file or version name");return x}
function safeName(s,extension){const name=partName(s);if(name!==s||!name.toLowerCase().endsWith(extension)||basename(name)!==name)throw new Error("Invalid delivery file name");return name}
export function secureUrl(s,store){
  const u=new URL(s);
  if(u.protocol!=="https:"||u.username||u.password||u.port)throw new Error("Unsafe download URL");
  if(store==="appgallery"&&!["dbankcloud.com","dbankcloud.ru","dbankcloud.cn","dbankcdn.com"].some(d=>u.hostname===d||u.hostname.endsWith("."+d)))throw new Error("Untrusted Huawei CDN");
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
function apiURL(store,path,params){const url=new URL(path,ORIGINS[store]);for(const[k,v]of Object.entries(params||{}))if(v!=null)url.searchParams.set(k,String(v));return url}
async function request(store,path,params={},body,fetcher=fetch){
  const response=await fetcher(apiURL(store,path,params),{method:body===undefined?"GET":"POST",headers:{Accept:"application/json",...(body===undefined?{}:{"Content-Type":"application/json"}),...(store==="rustore"?{ruStoreVerCode:"110802"}:{})},body:body===undefined?undefined:JSON.stringify(body),redirect:"error",signal:AbortSignal.timeout(60000)});
  if(!response.ok){await response.body?.cancel();throw new TransferError(`API HTTP ${response.status}`,response.status,retryAfter(response))}
  const data=await response.json();
  if(store==="rustore"){if(data.code!=="OK"||data.body==null)throw new TransferError("RuStore API: "+String(data.code||"invalid_response"));return data.body}
  if(!data.ok)throw new TransferError("AppGallery API: "+String(data.error?.code||"invalid_response"));
  return data
}
function ruApp(a){return{packageName:a.packageName,name:a.appName||a.name||a.packageName,appId:a.appId,versionName:nonempty(a.versionName),versionCode:safeInt(a.versionCode),size:safeInt(a.fileSize)}}
function gpApp(a){return{packageName:a.package,name:a.title||a.package,appId:a.package,versionName:nonempty(a.version),versionCode:safeInt(a.versionCode),size:null}}
function agApp(a){return{packageName:a.packageName,name:a.name,appId:a.appId,versionName:nonempty(a.versionName),versionCode:safeInt(a.versionCode),size:safeInt(a.size)}}
function confirmApp(app,pkg){if(app.packageName!==pkg)throw new TransferError("Package identity mismatch",409);return app}
function normalizedFile(store,name,url,size,digest,kind="apk"){return{name:safeName(name,kind==="apk"?".apk":".obb"),url:secureUrl(url,store),size:safeInt(size),digest:digestValue(digest),kind}}
function normalizedResult(store,app,files,storefront=null,arch=null){if(!app.versionName&&!app.versionCode)throw new TransferError("No confirmed version",422);if(!files.some(f=>f.kind==="apk"))throw new TransferError("No APK files",422);if(new Set(files.map(f=>f.name)).size!==files.length)throw new Error("Duplicate delivery file names");return{store,app,storefront,arch,files,format:files.filter(f=>f.kind==="apk").length>1?"apks":"apk"}}
function makePlay(sources,opts,fetcher){
  if(!Array.isArray(sources)||sources.length!==3)throw new Error("Google Play runtime is not bundled in this script");
  const storage=()=>{const m=new Map();return{getItem:k=>m.get(k)||null,setItem:(k,v)=>m.set(k,v),removeItem:k=>m.delete(k)}};
  class MutationObserver{observe(){}}
  const ctx=createContext({fetch:fetcher,URL,URLSearchParams,Headers,Request,Response,AbortController,AbortSignal,TextEncoder,TextDecoder,Uint8Array,DOMException,setTimeout,clearTimeout,btoa,atob,crypto:webcrypto,console,MutationObserver,sessionStorage:storage(),localStorage:storage(),location:new URL(ORIGINS["google-play"]),document:{documentElement:{},querySelectorAll:()=>[]}});
  ctx.window=ctx;for(const [name,source]of sources)runInContext(source,ctx,{filename:name});
  ctx.PlayTransport.setProfileOptions({country:opts.country,locale:opts.locale,density:opts.density});
  return{client:ctx.GooglePlayClient,transport:ctx.PlayTransport}
}
export function createAdapter(store,opts={},sources=[],fetcher=fetch){
  const req=(path,params,body)=>request(store,path,params,body,fetcher);
  if(store==="rustore"){
    async function details(pkg){return confirmApp(ruApp(await req("/api/applicationData/overallInfo/"+encodeURIComponent(pkg))),pkg)}
    return {details,async search(q){
      if(PACKAGE.test(q))return[await details(q)];let a=[];const prefix=PREFIX.test(q);
      for(let page=0;page<(prefix?3:1);page++){const r=await req("/api/applicationData/apps",{query:q,pageNumber:page,pageSize:25});const rows=Array.isArray(r.content)?r.content:[];a.push(...rows.map(ruApp));if(!rows.length||page+1>=Number(r.totalPages||1))break}
      return [...new Map(a.filter(x=>PACKAGE.test(x.packageName||"")&&(!prefix||x.packageName.startsWith(q))).map(x=>[x.packageName,x])).values()]
    },async resolve(pkg){
      const app=await details(pkg);if(!app.appId)throw new TransferError("RuStore returned no appId",422);
      const profile={appId:app.appId,firstInstall:true,mobileServices:["GMS","HMS"],supportedAbis:["arm64-v8a","armeabi-v7a","x86_64","x86"],screenDensity:640,supportedLocales:["ru_RU","en_US"],sdkVersion:35,withoutSplits:false,signatureFingerprint:null};
      let d;try{d=await req("/api/applicationData/v2/download-link",{},profile)}catch(e){if(e.status===429||e.status>=500)throw e;d=null}
      let rows=d?.downloadUrls;if(!Array.isArray(rows)||!rows.length){d=await req("/api/applicationData/download-link",{},{appId:app.appId,firstInstall:true});rows=d.downloadUrls}
      if((!Array.isArray(rows)||!rows.length)&&d.apkUrl)rows=[{url:d.apkUrl}];
      if(!Array.isArray(rows)||!rows.length)throw new TransferError("RuStore returned no APK links",422);
      if(app.versionCode&&safeInt(d.versionCode)&&app.versionCode!==safeInt(d.versionCode))throw new TransferError("RuStore version changed; resolve again",409);
      app.versionCode=safeInt(d.versionCode)||app.versionCode;
      return normalizedResult(store,app,rows.map((entry,i)=>{const f=typeof entry==="string"?{url:entry}:entry;return normalizedFile(store,`${pkg}${i?"-"+(i+1):""}.apk`,f.url,f.size,f.sha256||f.hash)}))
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
      async details(pkg){const d=await regional("/api/v1/details",{package:pkg});return {...confirmApp(agApp(d.app),pkg),...meta(d)}},
      async search(q){const d=await regional("/api/v1/search",{q});return d.apps.map(a=>({...agApp(a),...meta(d)}))},
      async resolve(pkg){const d=await regional("/api/v1/resolve",{package:pkg}),app=confirmApp(agApp(d.app),pkg);return {...normalizedResult(store,app,d.delivery.files.map(f=>normalizedFile(store,f.name,f.url,f.size,f.sha256)),d.storefront),...meta(d)}}
    };
  }
  if(store==="google-play"){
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
          const name=partName(f.name||`${pkg}-${i}.apk`);return normalizedFile(store,name,transport.downloadUrl(f,name),f.size,f.sha256||f.sha1);
        });
        for(const [i,f]of (r.delivery.additional||[]).entries()){if(!f.url)continue;const kind=String(f.kind||"asset");const name=`${pkg}-${app.versionCode||"latest"}-${partName(kind)}-${i}.${kind.includes("obb")?"obb":"apk"}`;files.push(normalizedFile(store,name,transport.downloadUrl(f,name),f.size,f.sha256||f.sha1,kind.includes("obb")?"obb":"apk"))}
        return normalizedResult(store,app,files,opts.country||null,ABIS[arch])
      }}
  }
  throw new Error("Unknown store")
}
async function exists(p){try{return(await stat(p)).isFile()}catch(e){if(e.code==="ENOENT")return false;throw e}}
async function fileHash(p,algorithm){const h=createHash(algorithm);for await(const chunk of createReadStream(p))h.update(chunk);return h.digest("hex")}
function runTool(command,args,timeout=120000){return new Promise((ok,fail)=>{const p=spawn(command,args,{stdio:"ignore"});let timer=setTimeout(()=>p.kill("SIGKILL"),timeout);p.on("error",e=>{clearTimeout(timer);fail(e)});p.on("exit",code=>{clearTimeout(timer);code===0?ok():fail(new Error(command+" validation failed"))})})}
async function valid(p,f){
  try{const s=await stat(p);if(!s.isFile()||s.size<=0||(f.size&&s.size!==f.size))return false;
    if(f.digest&&await fileHash(p,f.digest.algorithm)!==f.digest.hex)return false;
    if(f.kind==="apk"){await runTool("unzip",["-tq",p]);const m=execFileSync("unzip",["-p",p,"AndroidManifest.xml"],{stdio:["ignore","pipe","ignore"],maxBuffer:8*1024*1024,timeout:30000});if(!m.length)return false}
    else if(!f.size&&!f.digest)return false;
    return true
  }catch{return false}
}
async function atomic(p,value){const temp=p+".tmp";await writeFile(temp,value,{mode:0o600});await rename(temp,p)}
export function validRange(value,offset){const m=String(value||"").match(/^bytes (\d+)-(\d+)\/(\d+|\*)$/);return Boolean(m&&Number(m[1])===offset&&Number(m[2])>=offset)}
async function openTransfer(store,url,offset){
  for(let i=0;i<6;i++){
    url=secureUrl(url,store);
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
  let response;try{response=await openTransfer(result.store,file.url,offset)}catch(e){if(e.status===416){await rm(part,{force:true});}throw e}
  if(offset&&response.status===206){if(!validRange(response.headers.get("content-range"),offset)){await response.body.cancel();await rm(part,{force:true});throw new TransferError("Incorrect Content-Range")}}
  else if(response.status===200)offset=0;
  else if(response.status===206&&!validRange(response.headers.get("content-range"),0)){await response.body.cancel();throw new TransferError("Incorrect initial Content-Range")}
  await pipeline(Readable.fromWeb(response.body),createWriteStream(part,{flags:offset?"a":"w",mode:0o600}));
  if(!(await valid(part,file))){await rm(part,{force:true});throw new TransferError("APK/file integrity or size mismatch")}
  await rename(part,p);await atomic(verified,key);await rm(identity,{force:true});return p
}
async function archive(result,folder,paths){
  if(result.format!=="apks")return;
  const apk=paths.filter(p=>p.endsWith(".apk")),name=`${result.app.packageName}-${result.app.versionCode||partName(result.app.versionName)}.apks`,out=join(folder,name),temp=join(folder,"."+name+".tmp.zip"),meta=join(folder,"meta.sai_v1.json");
  await writeFile(meta,JSON.stringify({label:result.app.name,version_name:result.app.versionName||"",version_code:result.app.versionCode||0},null,2));
  try{await rm(temp,{force:true});await runTool("zip",["-q","-0","-j",temp,...apk,meta],300000);await runTool("unzip",["-tq",temp],300000);await rename(temp,out);console.log("  APKS",name)}finally{await rm(temp,{force:true});await rm(meta,{force:true})}
}
async function download(adapter,pkg,root,store){
  for(let attempt=0;attempt<4;attempt++){
    try{
      const r=await adapter.resolve(pkg),version=partName(`${r.app.versionName||"version"}${r.app.versionCode?"-"+r.app.versionCode:""}`);
      const folder=join(root,pkg,version,...(r.arch?[r.arch]:[]),...(store==="appgallery"&&r.requestedRegion!=="auto"?[partName(r.requestedRegion)]:[]));await mkdir(folder,{recursive:true});
      const paths=[];for(const f of r.files)paths.push(await transfer(r,f,folder));await archive(r,folder,paths);
      const manifest={...r,files:await Promise.all(r.files.map(async(f,i)=>({name:f.name,size:(await stat(paths[i])).size,sha256:await fileHash(paths[i],"sha256"),kind:f.kind}))),zipIntegrity:true,publisherSignatureVerified:false};
      await atomic(join(folder,"delivery.json"),JSON.stringify(manifest,null,2)+"\n");return
    }catch(e){if(attempt===3||[400,401,404,409,422].includes(e.status))throw e;const delay=Math.max(e.retryAfter||0,Math.min(30,(e.status===429?10:2)*2**attempt));console.warn("  RETRY",cleanError(e),`in ${delay}s`);await sleep(delay*1000)}
  }
}
function help(store){return `APK Downloader / ${store}
Node.js 22+; unzip and zip in PATH.

  node download.mjs [download] PACKAGE [PACKAGE ...] [--output DIR]
  node download.mjs --file packages.txt --output ./apk
  node download.mjs --failed --output ./apk
  node download.mjs search "app name"
  node download.mjs details PACKAGE
  node download.mjs resolve PACKAGE

--file, -f FILE    Read packages (repeatable); # comments, whitespace/comma/semicolon
--output, -o DIR   Output directory (default ./apk)
--failed          Retry packages from output/failed.txt
--arch PROFILE    Google Play: arm64 (default), armv7, x86_64, x86, tv
--country CC      Google Play: RU, DE, US, GB, IN (default automatic)
--region SERVER   AppGallery: auto, eu, ru, cn, asia (server, not account country)
--locale LOCALE   Google Play: default ru-RU
--density DPI     Google Play: optional screen density
--help, -h       Show help

Without packages, read a list from stdin (pipe or paste and EOF).
resolve returns JSON with temporary delivery URLs; do not share or persist them.
APK ZIP/size/hash verification is not independent publisher signature verification.`}
export function parseCli(argv){
  const {values,positionals}=parseArgs({args:argv,allowPositionals:true,options:{help:{type:"boolean",short:"h"},file:{type:"string",short:"f",multiple:true},output:{type:"string",short:"o",default:"apk"},failed:{type:"boolean"},arch:{type:"string",default:"arm64"},country:{type:"string",default:""},region:{type:"string",default:"auto"},locale:{type:"string",default:"ru-RU"},density:{type:"string",default:""}}});
  let command="download",args=[...positionals];if(["download","search","details","resolve"].includes(args[0]))command=args.shift();
  values.region=values.region.toLowerCase();if(!["auto","eu","ru","cn","asia"].includes(values.region))throw new Error("Invalid AppGallery regional server");
  values.country=values.country.toUpperCase();if(!ARCHES.includes(values.arch)||!["","RU","DE","US","GB","IN"].includes(values.country)||!/^[a-z]{2}(?:-[A-Z]{2})?$/.test(values.locale)||!/^$|^\d{2,4}$/.test(values.density))throw new Error("Invalid device profile");
  return{command,args,values}
}
export async function run(store,sources,argv=process.argv.slice(2)){
  try{
    const {command,args,values}=parseCli(argv);
    if(values.help){console.log(help(store));return}
    if(store!=="appgallery"&&values.region!=="auto")throw new Error("--region is specific to AppGallery; Google Play uses --country");
    if(store==="appgallery"&&values.country)throw new Error("AppGallery uses --region (server), not --country");
    const adapter=createAdapter(store,values,sources);
    if(command==="search"){const q=args.join(" ").trim();if(!q||q.length>300)throw new Error("Specify a valid search query");console.log(JSON.stringify(await adapter.search(q),null,2));return}
    if(command==="details"||command==="resolve"){if(args.length!==1||!PACKAGE.test(args[0]))throw new Error("Specify an exact Android package name");console.log(JSON.stringify(await adapter[command](args[0]),null,2));return}
    const root=resolve(values.output),report=join(root,"failed.txt");
    let list=args.flatMap(parsePackages);
    for(const f of values.file||[])list.push(...parsePackages(await readFile(f,"utf8")));
    if(values.failed)list.push(...parsePackages(await readFile(report,"utf8")));
    if(!list.length&&!values.file&&!values.failed){if(process.stdin.isTTY)console.log("Paste package names, then Ctrl-D (EOF):");let chunks=[];for await(const c of process.stdin)chunks.push(c);list.push(...parsePackages(Buffer.concat(chunks).toString("utf8")))}
    list=[...new Set(list)];if(!list.length)throw new Error("No package names");if(list.some(p=>!PACKAGE.test(p)))throw new Error("Invalid Android package name");
    for(const cmd of ["unzip","zip"]){try{execFileSync(cmd,["-v"],{stdio:"ignore",timeout:10000})}catch{throw new Error(cmd+" is required in PATH")}}
    await mkdir(root,{recursive:true});let failed=[],success=0;
    for(const[i,pkg]of list.entries()){
      await atomic(report,[...failed,...list.slice(i)].join("\n")+"\n");console.log(`\n[${i+1}/${list.length}] ${pkg}`);
      try{await download(adapter,pkg,root,store);success++;console.log("  OK",pkg)}catch(e){failed.push(pkg);console.error("  FAILED",cleanError(e))}
      await atomic(report,[...failed,...list.slice(i+1)].join("\n")+((failed.length||i+1<list.length)?"\n":""));
      if(i+1<list.length)await sleep(1000)
    }
    console.log(`Success: ${success}/${list.length}; failed: ${failed.length}; output: ${root}`);if(failed.length)process.exitCode=1
  }catch(e){console.error(cleanError(e));process.exitCode=1}
}

// Embedded, exact browser protocol sources (Google Play only).
const PLAY_SOURCES = [];
await run("rustore", PLAY_SOURCES);
