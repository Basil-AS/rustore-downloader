// Production acceptance: the real GitHub Pages HTML/modules and actual Worker.
// No mocked routes, no auth/cookie/temporary URLs in logs.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const {chromium}=createRequire(import.meta.url)("playwright");
const store=process.argv[2]||"rustore",base="https://basil-as.github.io/"+store+"-downloader/";
const cases={
 rustore:[["ru.vkusvill","ru.vkusvill"],["ВкусВилл","ru.vkusvill"],["com.vkontakte.android","com.vkontakte.android"],["ru.tander.magnit","ru.tander.magnit"],["ru.perekrestok.app","ru.perekrestok.app"],["com.icemobile.lenta.prod","com.icemobile.lenta.prod"]],
 "google-play":[["org.mozilla.firefox","org.mozilla.firefox"],["Firefox","org.mozilla.firefox"],["org.videolan.vlc","org.videolan.vlc"],["VLC","org.videolan.vlc"],["com.whatsapp","com.whatsapp"]],
 appgallery:[["com.huawei.health","com.huawei.health"],["Huawei Health","com.huawei.health"],["com.huawei.smarthome","com.huawei.smarthome"],["AI Life","com.huawei.smarthome"]]
};
const browser=await chromium.launch({headless:true}),context=await browser.newContext({acceptDownloads:true});
const page=await context.newPage();page.setDefaultTimeout(45000);
const errors=[],requests=[];
const safe=s=>String(s||"").replace(/https?:\/\/[^\s"'<>]+/g,"[URL]").slice(0,350);
page.on("pageerror",e=>errors.push(safe(e.message)));
page.on("response",r=>{const u=new URL(r.url());if(u.hostname.endsWith(".workers.dev"))requests.push({path:u.pathname,status:r.status(),method:r.request().method()});if(u.origin==="https://basil-as.github.io"&&r.status()>=400)errors.push("asset "+u.pathname+" HTTP "+r.status())});
page.on("requestfailed",r=>{const u=new URL(r.url());if(u.hostname.endsWith(".workers.dev")||u.origin==="https://basil-as.github.io")requests.push({path:u.pathname,failure:r.failure()?.errorText})});
let fail=0;
try{
 await page.goto(base,{waitUntil:"domcontentloaded"});
 await page.locator("#familyToolsButton").waitFor();
 console.log(JSON.stringify({store,stage:"load",status:await page.locator("#apiStatus").innerText(),scripts:await page.locator("script[src]").evaluateAll(a=>a.map(s=>new URL(s.src).pathname)),errors}));
 const region=page.locator("#appgalleryRegion");
 if(store==="appgallery")await region.locator("option").first().waitFor({state:"attached"});
 async function query(q,pkg,profile){
  const before=requests.length,start=Date.now();
  try{
   if(store==="appgallery"&&profile)await region.selectOption(profile);
   if(store==="google-play"&&profile){await page.locator("#country").selectOption(profile);await page.locator("#locale").selectOption("en-US")}
   await page.locator("#searchInput").fill(q);await page.locator("#submitSearch").click();
   await page.locator('.app-card[data-package="'+pkg+'"]').first().waitFor({timeout:45000});
   const card=page.locator('.app-card[data-package="'+pkg+'"]').first();
   assert.ok(await card.isVisible());
   if(q===pkg&&store==="google-play")await page.locator("#resolveButton").waitFor();
   if(q===pkg&&store==="appgallery")await page.locator("#appCard").getByRole("button",{name:"Получить APK"}).waitFor();
   console.log(JSON.stringify({ok:true,store,profile:profile||"default",q,pkg,ms:Date.now()-start,status:await page.locator(store==="appgallery"?"#searchStatus":"#apiStatus").innerText(),requests:requests.slice(before)}));
  }catch(e){fail++;console.log(JSON.stringify({ok:false,store,profile:profile||"default",q,pkg,ms:Date.now()-start,status:await page.locator(store==="appgallery"?"#searchStatus":"#apiStatus").innerText().catch(()=>""),results:safe(await page.locator("#searchResults").innerText().catch(()=>"")),details:safe(await page.locator("#appCard").innerText({timeout:1000}).catch(()=>"")),error:safe(e.message),requests:requests.slice(before)}))}
  await page.locator("#clearSearch").click();
 }
 for(const [q,pkg]of cases[store])await query(q,pkg);
 if(store==="google-play")for(const profile of ["US","RU","DE"])await query("org.mozilla.firefox","org.mozilla.firefox",profile);
 if(store==="appgallery")for(const profile of ["ru","cn","asia","eu"])await query("com.huawei.health","com.huawei.health",profile);
 // Revisit with the SAME browser context (warm local/session cache).
 await page.reload({waitUntil:"domcontentloaded"});await query(...cases[store][0]);
 console.log(JSON.stringify({store,stage:"summary",failed:fail,errors}));
 assert.equal(errors.length,0,"Browser script/asset failures");
 assert.equal(fail,0,"Production search cases");
}finally{await browser.close()}
