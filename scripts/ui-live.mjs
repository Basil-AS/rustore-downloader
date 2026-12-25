// Real browser download from the exact built UI; only static assets are intercepted.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFile,stat } from "node:fs/promises";
import { resolve,join,extname,sep } from "node:path";
import { fileURLToPath } from "node:url";
import { verifyZip } from "./batch-core.mjs";
const require=createRequire(import.meta.url),{chromium}=require("playwright");
const root=fileURLToPath(new URL("../dist/",import.meta.url));
const html=await readFile(join(root,"index.html"),"utf8"),store=html.match(/data-store="([^"]+)"/)?.[1];
const base="https://basil-as.github.io/"+store+"-downloader/";
const pkg={rustore:"ru.vkusvill","google-play":"org.mozilla.firefox",appgallery:"com.huawei.smarthome"}[store];
const types={".html":"text/html; charset=utf-8",".css":"text/css",".js":"application/javascript",".mjs":"application/javascript",".svg":"image/svg+xml",".ico":"image/x-icon"};
const browser=await chromium.launch({headless:true});
try{
  const context=await browser.newContext({acceptDownloads:true,viewport:{width:1440,height:1000}});
  const page=await context.newPage();page.setDefaultTimeout(90000);
  await page.route(base+"**",async route=>{
    const u=new URL(route.request().url()),path=u.pathname.slice(new URL(base).pathname.length)||"index.html",file=resolve(root,path);
    if(!file.startsWith(root.endsWith(sep)?root:root+sep))return route.abort();
    try{return route.fulfill({status:200,body:await readFile(file),contentType:types[extname(file)]||"application/octet-stream"})}catch{return route.fulfill({status:404,body:"not found"})}
  });
  const errors=[];page.on("pageerror",e=>errors.push(String(e.message).replace(/https?:\/\/[^\s"'<>]+/g,"[URL]")));
  await page.goto(base);
  if(store==="appgallery"){
    await page.locator("#appgalleryRegion").waitFor();
    await page.locator("#appgalleryRegion:not([disabled])").waitFor();
    await page.locator("#appgalleryRegion").selectOption("auto");
  }
  await page.locator("#searchInput").fill(pkg);await page.locator("#submitSearch").click();
  let downloads=[];
  async function save(button){
    await button.waitFor({state:"visible"});
    const pending=page.waitForEvent("download",{timeout:180000});
    await button.click();
    const dl=await pending,p=await dl.path(),name=dl.suggestedFilename();
    assert.ok(p,"Browser returned no local file");const bundle=/\.apks$/i.test(name);
    assert.ok(bundle||/\.apk$/i.test(name),"Unexpected extension");
    const entries=await verifyZip(p,{requireManifest:!bundle});
    if(bundle)assert.ok(entries.some(e=>e.name.endsWith(".apk"))&&entries.some(e=>e.name==="meta.sai_v1.json"));
    const bytes=(await stat(p)).size;assert.ok(bytes>1024,"Expected a real application");
    downloads.push({bytes,format:bundle?"apks":"apk",entries:entries.length});
  }
  if(store==="rustore"){
    await page.locator('.app-card[data-package="'+pkg+'"] [data-action="download"]').click();
    const action=page.locator("#downloadModal [data-bundle], #downloadModal > .modal-content > .download-list a, #downloadModal #downloadContent > .download-list a").first();
    await action.waitFor({state:"visible"});
    await save(action);
  }else if(store==="appgallery"){
    await page.locator("#appCard").getByRole("button",{name:"Получить APK"}).click();
    await save(page.locator("#delivery").getByRole("link",{name:"Скачать APK"}));
  }else{
    await page.locator("#appCard").waitFor({state:"visible"});
    await page.locator("#country").selectOption("US");await page.locator("#locale").selectOption("en-US");
    await page.locator("#resolveButton").click();
    await save(page.locator("#variants .archive-actions .button.primary:not([disabled])").first());
  }
  assert.deepEqual(errors,[],"Browser JavaScript errors");
  console.log(JSON.stringify({ok:true,store,packageName:pkg,actualBrowserDownloads:downloads}));
  await context.close();
}catch(error){console.error(String(error?.message||error).replace(/https?:\/\/[^\s"'<>]+/g,"[URL]"));process.exitCode=1}
finally{await browser.close()}
