import assert from "node:assert/strict";
import { CLI_FILES } from "../js/family.js";
import { createRequire } from "node:module";
import { readFile,mkdir } from "node:fs/promises";
import { resolve,join,extname,sep } from "node:path";
import { fileURLToPath } from "node:url";
const require=createRequire(import.meta.url);
const {chromium,webkit}=require("playwright"),JSZip=require("jszip");
const root=fileURLToPath(new URL("../dist/",import.meta.url));
const html=await readFile(join(root,"index.html"),"utf8"),store=html.match(/data-store="([^"]+)"/)?.[1];
const repo=store+"-downloader",origin="https://basil-as.github.io",base=`${origin}/${repo}/`,worker=`https://${repo}.basil-as.workers.dev`;
const output=resolve(process.env.UI_SCREENSHOTS||"ui-screenshots");await mkdir(output,{recursive:true});
let multiFixture=false;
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
  if(u.origin===worker||u.hostname==="api.rustore.ru"||u.hostname==="backapi.rustore.ru"){
    if(store==="rustore"){
      if(path==="/api/health")return json({ok:true,store:"rustore"});
      const row={...app,appId:123,appName,shortDescription:"Fixture",fileSize:apk.length,averageUserRating:4.5,totalRatings:10};
      if(path.includes("suggest"))return json(path.includes("/v1/")?{suggests:[]}:{code:"OK",body:[]});
      if(path.includes("overallInfo"))return json({code:"OK",body:row});
      if(path.endsWith("/apps"))return json({code:"OK",body:{content:[row],totalPages:1}});
      if(path.endsWith("/download-link"))return json({code:"OK",body:{downloadUrls:[{url:"https://cdn.rustore.ru/test.apk",size:apk.length},...(multiFixture?[{url:"https://cdn.rustore.ru/split.apk",size:apk.length}]:[])],versionCode}});
    }
    if(store==="appgallery"){
      if(path.endsWith("/health"))return json({ok:true,store,configured:true,capabilities:{regionSelection:true,regionSelectionMode:"server"}});
      const requestedRegion=u.searchParams.get("region")||"auto",regional={requestedRegion,serverRegion:requestedRegion==="auto"?"eu":requestedRegion,storefront:requestedRegion==="cn"?"CN":"US"};
      if(path.endsWith("/search"))return json({ok:true,apps:[app],complete:true,...regional});
      if(path.endsWith("/details"))return json({ok:true,app,...regional,downloadAvailable:true});
      if(path.endsWith("/resolve"))return json({ok:true,app,...regional,delivery:{format:"apk",files:[{kind:"base",name:pkg+".apk",url:"https://appdl.dbankcdn.com/fixture.apk",size:apk.length}]}});
      if(path.endsWith("/download"))return route.fulfill({status:200,headers:{...headers,"content-disposition":`attachment; filename="${pkg}-${versionName}-${versionCode}.apk"`},contentType:"application/vnd.android.package-archive",body:apk});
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
  if(["cdn.rustore.ru","appdl.dbankcdn.com"].includes(u.hostname))return route.fulfill({status:200,headers:{...headers,"content-disposition":'attachment; filename="fixture.apk"'},body:apk,contentType:"application/vnd.android.package-archive"});
  return route.abort()
}
async function checkGeometry(page, label) {
  const values=await page.evaluate(()=>{
    const input=document.querySelector("#searchInput"),button=document.querySelector("#submitSearch"),icon=document.querySelector(".search-icon"),clear=document.querySelector("#clearSearch");
    const rect=e=>{const r=e.getBoundingClientRect();return {x:r.x,y:r.y,w:r.width,h:r.height,right:r.right,cy:r.y+r.height/2}};
    const r=rect(input),b=rect(button),i=rect(icon),c=rect(clear),s=document.querySelector("#searchSuggestions");
    const suggestion=s?(()=>{s.hidden=false;const sr=rect(s);s.hidden=true;return sr})():null;
    return {r,b,i,c,suggestion,overflow:document.documentElement.scrollWidth>innerWidth+1,visible:getComputedStyle(clear).display!=="none",pointer:getComputedStyle(icon).pointerEvents,paddingLeft:parseFloat(getComputedStyle(input).paddingLeft),paddingRight:parseFloat(getComputedStyle(input).paddingRight)};
  });
  const {r,b,i,c,suggestion}=values;
  const near=(a,b,message)=>assert.ok(Math.abs(a-b)<=1,label+": "+message+" ("+a+" vs "+b+")");
  near(r.h,50,"input height");near(b.h,50,"button height");near(r.y,b.y,"button top");near(r.cy,i.cy,"search icon vertical center");near(r.cy,c.cy,"clear icon vertical center");
  assert.ok(values.visible,label+": clear visible");assert.ok(!values.overflow,label+": page overflow");
  assert.equal(values.pointer,"none");assert.ok(i.x>=r.x+8&&i.right<=r.x+values.paddingLeft,label+": search icon within left padding");
  assert.ok(c.x>=r.right-values.paddingRight&&c.right<=r.right-3,label+": clear button within right padding");
  assert.ok(b.x>=r.right+5,label+": button gap");assert.ok(r.w>110,label+": usable input width");
  if(suggestion){near(suggestion.x,r.x,"suggestions left");near(suggestion.w,r.w,"suggestions width");assert.ok(suggestion.y>=r.y+r.h,label+": suggestions below input")}
}
async function geometrySuite(engine,name) {
  const b=await engine.launch({headless:true});
  try {
    const context=await b.newContext({viewport:{width:1440,height:900},colorScheme:"light"});
    const page=await context.newPage();await page.route("**/*",mock);await page.goto(base);
    await page.locator("#familyTools").waitFor({state:"attached"});
    for(const theme of ["light","dark"]){
      if(await page.locator("html").getAttribute("data-theme")!==theme)await page.locator("#familyTheme").click();
      assert.equal(await page.locator("html").getAttribute("data-theme"),theme);
      for(const width of [320,390,560,768,1024,1440]){
        await page.setViewportSize({width,height:900});
        await page.locator("#searchInput").fill(pkg);
        await page.locator("#clearSearch").waitFor({state:"visible"});
        await checkGeometry(page,name+" "+theme+" "+width);
        if(width===390||width===1440)await page.screenshot({path:join(output,name+"-"+theme+"-"+width+"-search.png")});
        await page.locator("#clearSearch").click();assert.equal(await page.locator("#searchInput").inputValue(),"");
      }
    }
    await context.close();console.log("PASS "+store+" "+name+": 12 geometry combinations, 50px controls, centered icons and no overflow");
  }finally{await b.close()}
}

await geometrySuite(chromium,"chromium");
await geometrySuite(webkit,"webkit");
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
  await page.locator("#familyCliTab").click();await page.locator("#familyCliPanel").getByRole("link",{name:"Скачать "+CLI_FILES[store]}).waitFor();
  const source=await readFile(join(root,CLI_FILES[store]),"utf8");assert.match(source,/await run\(/);assert.match(source,/parsePackages/);
  const scriptDownload=page.waitForEvent("download");await page.locator("#familyCliPanel").getByRole("link",{name:"Скачать "+CLI_FILES[store]}).click();const savedScript=await scriptDownload;assert.equal(savedScript.suggestedFilename(),CLI_FILES[store]);assert.equal(await readFile(await savedScript.path(),"utf8"),source);
  await page.screenshot({path:join(output,name+"-script.png")});
  await page.keyboard.press("Escape");assert.equal(await page.locator("#familyTools").isVisible(),false);
  const old=await page.locator("html").getAttribute("data-theme");await page.locator("#familyTheme").click();assert.notEqual(await page.locator("html").getAttribute("data-theme"),old);await page.locator("#familyTheme").click();
  assert.ok(["light","dark"].includes(await page.locator("html").getAttribute("data-theme")));
  await page.locator("#searchInput").fill("Fixture App");await page.locator("#submitSearch").click();
  await page.locator(".app-card").first().waitFor({timeout:20000});assert.match(await page.locator(".app-card").first().innerText(),/Fixture App/);
  await page.locator("#searchInput").fill(pkg);await page.locator("#submitSearch").click();
  await page.locator(`.app-card[data-package="${pkg}"]`).first().waitFor({timeout:20000});
  if(store==="google-play")await page.locator("#resolveButton").waitFor({state:"visible"});
  if(store==="appgallery")await page.locator("#appCard").getByRole("button",{name:"Получить APK"}).waitFor();
  if(store==="rustore"){
    await page.locator(".app-card [data-action=download]").first().click();await page.locator("#downloadModal.show .download-list a").first().waitFor({timeout:15000});
    assert.match(await page.locator("#downloadModal .download-list a").first().getAttribute("href"),/^https:\/\/cdn\.rustore\.ru/);
    const pending=page.waitForEvent("download");await page.locator("#downloadModal .download-list a").first().click();const dl=await pending;assert.match(dl.suggestedFilename(),/\.apk$/);assert.deepEqual(await readFile(await dl.path()),apk);
    await page.keyboard.press("Escape");
    multiFixture=true;
    await page.locator(".app-card [data-action=download]").first().click();
    await page.locator("[data-bundle]").waitFor({timeout:15000});
    const disclosure=page.locator(".family-local-apks");
    await disclosure.locator("summary").click();
    assert.equal(await disclosure.locator("input[type=file]").isVisible(),false);
    assert.equal(await disclosure.locator("[data-pick-apks]").isVisible(),true);
    const geometry=await disclosure.locator("[data-pick-apks]").evaluate(e=>({height:e.getBoundingClientRect().height,radius:getComputedStyle(e).borderRadius,font:getComputedStyle(e).fontSize}));
    assert.ok(geometry.height>=38);assert.equal(geometry.radius,"9px");assert.equal(geometry.font,"13px");
    await page.screenshot({path:join(output,name+"-local-apks.png")});
    await disclosure.locator("input[type=file]").setInputFiles([{name:"base.apk",mimeType:"application/vnd.android.package-archive",buffer:apk},{name:"split.apk",mimeType:"application/vnd.android.package-archive",buffer:apk}]);
    await disclosure.locator("[data-file-selection]").filter({hasText:"Выбрано файлов: 2"}).waitFor();
    await page.locator("[data-bundle-status]").filter({hasText:"использовать"}).waitFor({timeout:10000});
    await page.keyboard.press("Escape");multiFixture=false;
  }else if(store==="appgallery"){
    const selector=page.locator("#appgalleryRegion");
    for(const region of ["ru","cn","asia","eu","auto"]){
      await selector.selectOption(region);
      await page.locator("#appgalleryRegionInfo").filter({hasText:"Страна каталога: "+(region==="cn"?"CN":"US")}).waitFor();
      await page.locator("#appCard").getByRole("button",{name:"Получить APK"}).click();
      const btn=page.locator("#delivery").getByRole("link",{name:"Скачать APK"});await btn.waitFor({timeout:15000});
      const href=new URL(await btn.getAttribute("href"));assert.equal(href.origin,worker);assert.equal(href.pathname,"/api/v1/download");assert.equal(href.searchParams.get("region"),region==="auto"?"eu":region);assert.equal(href.searchParams.get("package"),pkg);
      const pending=page.waitForEvent("download");await btn.click();const dl=await pending;
      assert.match(dl.suggestedFilename(),/\.apk$/);assert.deepEqual(await readFile(await dl.path()),apk);
    }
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
