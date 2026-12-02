import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFile,mkdir } from "node:fs/promises";
import { resolve,join,extname,sep } from "node:path";
import { fileURLToPath } from "node:url";
const require=createRequire(import.meta.url);
const {chromium}=require("playwright"),JSZip=require("jszip");
const root=fileURLToPath(new URL("../dist/",import.meta.url));
const html=await readFile(join(root,"index.html"),"utf8"),store=html.match(/data-store="([^"]+)"/)?.[1];
const repo=store+"-downloader",origin="https://basil-as.github.io",base=`${origin}/${repo}/`,worker=`https://${repo}.basil-as.workers.dev`;
const output=resolve(process.env.UI_SCREENSHOTS||"ui-screenshots");await mkdir(output,{recursive:true});
const pkg="com.example.fixture",appName="Fixture App",versionName="1.2.3",versionCode=123,appId="C1234567";
const app={appId,packageName:pkg,name:appName,developer:"Fixture publisher",versionName,versionCode,size:4096,minSdk:24,description:"A test fixture",store:"appgallery"};
function vi(n){const a=[];let x=BigInt(n);while(x>127n){a.push(Number(x&127n)|128);x>>=7n}a.push(Number(x));return Buffer.from(a)}
function bytes(n,value){const b=Buffer.isBuffer(value)?value:Buffer.from(value);return Buffer.concat([vi((n<<3)|2),vi(b.length),b])}
function int(n,value){return Buffer.concat([vi(n<<3),vi(value)])}
const cat=(...p)=>Buffer.concat(p);
const playDoc=cat(bytes(1,pkg),bytes(5,appName),bytes(6,"Fixture publisher"),bytes(13,bytes(1,cat(int(3,versionCode),bytes(4,versionName)))));
const playDetails=bytes(1,bytes(2,bytes(4,playDoc)));
const playSearch=bytes(11,bytes(2,cat(bytes(1,bytes(1,pkg)),bytes(2,bytes(1,bytes(1,appName))),bytes(3,bytes(14,bytes(1,"Fixture publisher"))))));
const zip=new JSZip();zip.file("AndroidManifest.xml","fixture manifest");const apk=await zip.generateAsync({type:"nodebuffer"});
const playDelivery=bytes(1,bytes(21,bytes(2,cat(int(1,apk.length),bytes(3,"https://play.googleapis.com/download/base.apk"),int(29,versionCode),bytes(15,cat(bytes(1,"config.arm64_v8a"),int(2,apk.length),bytes(5,"https://play.googleapis.com/download/split.apk")))))));
const headers={"access-control-allow-origin":origin,"access-control-allow-headers":"*","access-control-allow-methods":"GET,POST,OPTIONS","cache-control":"no-store"};
const jszipPath=require.resolve("jszip/dist/jszip.min.js");
const types={".html":"text/html; charset=utf-8",".css":"text/css",".js":"application/javascript",".mjs":"application/javascript",".ico":"image/x-icon",".svg":"image/svg+xml"};
async function mock(route){
  const u=new URL(route.request().url()),path=u.pathname;
  if(u.origin===origin&&path.startsWith("/"+repo+"/")){
    const relative=path.slice(repo.length+2)||"index.html",file=resolve(root,relative);
    if(file!==root&&!file.startsWith(root.endsWith(sep)?root:root+sep))return route.abort();
    try{return route.fulfill({status:200,body:await readFile(file),contentType:types[extname(file)]||"application/octet-stream"})}catch{return route.fulfill({status:404,body:"not found"})}
  }
  if(u.hostname==="cdn.jsdelivr.net"&&path.includes("jszip"))return route.fulfill({status:200,body:await readFile(jszipPath),contentType:"application/javascript"});
  if(route.request().method()==="OPTIONS")return route.fulfill({status:204,headers});
  const json=body=>route.fulfill({status:200,headers,contentType:"application/json",body:JSON.stringify(body)});
  const proto=body=>route.fulfill({status:200,headers,contentType:"application/x-protobuf",body});
  if(u.origin===worker||u.hostname==="api.rustore.ru"){
    if(store==="rustore"){
      const row={...app,appId:123,appName,shortDescription:"Fixture",fileSize:apk.length,averageUserRating:4.5,totalRatings:10};
      if(path.includes("suggest"))return json(path.includes("/v1/")?{suggests:[]}:{code:"OK",body:[]});
      if(path.includes("overallInfo"))return json({code:"OK",body:row});
      if(path.endsWith("/apps"))return json({code:"OK",body:{content:[row],totalPages:1}});
      if(path.endsWith("/download-link"))return json({code:"OK",body:{downloadUrls:[{url:"https://cdn.rustore.ru/test.apk",size:apk.length}],versionCode}});
    }
    if(store==="appgallery"){
      if(path.endsWith("/health"))return json({ok:true,store,configured:true});
      if(path.endsWith("/search"))return json({ok:true,apps:[app],complete:true,storefront:"US"});
      if(path.endsWith("/details"))return json({ok:true,app,storefront:"US",downloadAvailable:true});
      if(path.endsWith("/resolve"))return json({ok:true,app,storefront:"US",delivery:{format:"apk",files:[{kind:"base",name:pkg+".apk",url:"https://appdl.dbankcdn.com/fixture.apk",size:apk.length}]}});
    }
    if(store==="google-play"){
      if(path==="/api/health")return json({ok:true,authMode:"direct-google"});
      if(path==="/api/auth")return json({authToken:"fixture-auth",gsfId:"1"});
      if(path.endsWith("/search")||path.endsWith("/searchList"))return proto(playSearch);
      if(path.endsWith("/details"))return proto(playDetails);
      if(path.endsWith("/delivery"))return proto(playDelivery);
      if(path==="/api/download")return route.fulfill({status:200,headers,contentType:"application/vnd.android.package-archive",body:apk});
    }
  }
  if(["cdn.rustore.ru","appdl.dbankcdn.com"].includes(u.hostname))return route.fulfill({status:200,headers,body:apk,contentType:"application/vnd.android.package-archive"});
  return route.abort()
}
const browser=await chromium.launch({headless:true});
const failures=[];
try{
 for(const [name,viewport]of [["desktop",{width:1440,height:1000}],["mobile",{width:390,height:844}]]){
  const context=await browser.newContext({viewport,acceptDownloads:true,permissions:["clipboard-read","clipboard-write"]});
  const page=await context.newPage();page.on("pageerror",e=>failures.push(e.message));await page.route("**/*",mock);
  await page.goto(base);await page.locator("#familyToolsButton").waitFor();
  await page.locator("#familyToolsButton").click();await page.locator("#familyTools").waitFor({state:"visible"});
  await page.locator("#familyApiPanel").getByRole("heading",{name:"Методы"}).waitFor();
  await page.screenshot({path:join(output,name+"-api.png")});
  await page.locator("#familyCliTab").click();await page.locator("#familyCliPanel").getByRole("link",{name:"Скачать download.mjs"}).waitFor();
  const source=await readFile(join(root,"download.mjs"),"utf8");assert.match(source,/await run\(/);assert.match(source,/parsePackages/);
  const scriptDownload=page.waitForEvent("download");await page.locator("#familyCliPanel").getByRole("link",{name:"Скачать download.mjs"}).click();const savedScript=await scriptDownload;assert.equal(savedScript.suggestedFilename(),"download.mjs");assert.equal(await readFile(await savedScript.path(),"utf8"),source);
  await page.screenshot({path:join(output,name+"-script.png")});
  await page.keyboard.press("Escape");assert.equal(await page.locator("#familyTools").isVisible(),false);
  const old=await page.locator("html").getAttribute("data-theme");await page.locator("#familyTheme").click();assert.notEqual(await page.locator("html").getAttribute("data-theme"),old);await page.locator("#familyTheme").click();
  assert.ok(["light","dark"].includes(await page.locator("html").getAttribute("data-theme")));
  await page.locator("#searchInput").fill("Fixture App");await page.locator("#submitSearch").click();
  await page.locator(".app-card").first().waitFor({timeout:20000});assert.match(await page.locator(".app-card").first().innerText(),/Fixture App/);
  await page.locator("#searchInput").fill(pkg);await page.locator("#submitSearch").click();
  await page.locator(".app-card").first().waitFor({timeout:20000});
  if(store==="rustore"){
    await page.locator(".app-card [data-action=download]").first().click();await page.locator("#downloadModal.show .download-list a").waitFor({timeout:15000});
    assert.match(await page.locator("#downloadModal .download-list a").first().getAttribute("href"),/^https:\/\/cdn\.rustore\.ru/);
    await page.keyboard.press("Escape");
  }else if(store==="appgallery"){
    await page.locator("#appCard").getByRole("button",{name:"Получить APK"}).click();await page.locator("#delivery").getByRole("link",{name:"Скачать APK"}).waitFor({timeout:15000});assert.match(await page.locator("#delivery a").getAttribute("href"),/^https:\/\/appdl\.dbankcdn\.com/);
  }else{
    await page.locator("#resolveButton").waitFor({state:"visible",timeout:15000});await page.locator("#resolveButton").click();const btn=page.locator("#variants [data-action=apks]").first();await btn.waitFor({timeout:15000});
    const pending=page.waitForEvent("download");await btn.click();const dl=await pending;assert.match(dl.suggestedFilename(),/\.apks$/);const p=await dl.path();const bundle=await JSZip.loadAsync(await readFile(p));assert.ok(bundle.file("meta.sai_v1.json"));const files=Object.keys(bundle.files).filter(n=>n.endsWith(".apk"));assert.equal(files.length,2);for(const n of files)assert.deepEqual(await bundle.file(n).async("nodebuffer"),apk);
  }
  const other=page.locator(".family-stores a:not([aria-current])").first();assert.match(await other.getAttribute("href"),/package=com\.example\.fixture/);
  await page.screenshot({path:join(output,name+"-result.png"),fullPage:true});
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1),true,`${name}: horizontal overflow`);
  await page.locator("#clearSearch").click();assert.equal(await page.locator("#searchInput").inputValue(),"");await context.close();
  console.log(`PASS ${store} ${name}: API/CLI, theme, search, exact lookup, delivery, navigation and layout`);
 }
 assert.deepEqual(failures,[],"Browser JavaScript errors");
}finally{await browser.close()}
