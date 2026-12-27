import { STORES, CLI_FILES, FAMILY_VERSION } from "./family.js";
export const CONFIG = Object.freeze({
  rustore:{name:"RuStore",repo:"rustore-downloader",branch:"main",sample:"com.vkontakte.android",api:"https://rustore-downloader.basil-as.workers.dev",routes:[["GET /api/health","Проверка backend и resilienceVersion"],["GET /api/applicationData/apps","Поиск: query, pageNumber, pageSize"],["GET /api/applicationData/overallInfo/{package}","Карточка по точному package name"],["POST /api/applicationData/v2/download-link","Получение APK по appId и профилю устройства"],["POST /api/applicationData/download-link","Резервный метод v1"],["GET /api/v1/apks-part","Резервный поток проверенного split APK"]],note:"JSON: code и body. Для v2 передаются ABI, SDK и параметры устройства; временные URL возвращаются в body.downloadUrls. Клиент поддерживает direct-first и автоматический failover на Worker-зеркала (v2.2.0).",example:"curl -fsS 'https://rustore-downloader.basil-as.workers.dev/api/health'\ncurl -fsSG 'https://rustore-downloader.basil-as.workers.dev/api/applicationData/apps' --data-urlencode 'query=VK' --data 'pageNumber=0' --data 'pageSize=12'\ncurl -fsS 'https://rustore-downloader.basil-as.workers.dev/api/applicationData/overallInfo/com.vkontakte.android'"},
  "google-play":{name:"Google Play",repo:"google-play-downloader",branch:"master",sample:"org.mozilla.firefox",api:"https://google-play-downloader.basil-as.workers.dev",routes:[["GET /api/health","Проверка backend, authMode и resilienceVersion"],["POST /api/auth","Сессия для device profile (?mode=anonymous — резерв)"],["GET /api/fdfe/search?q=…","Поиск, protobuf"],["GET /api/fdfe/details?doc=…","Метаданные, protobuf"],["GET /api/fdfe/delivery?doc=…","Выдача APK, protobuf"],["GET /api/download","Поток файла через Worker"]],note:"FDFE использует protobuf, сессию и device profile. Для интеграции используйте готовый CLI: он поддерживает multi-worker failover (--fallback-worker), direct CDN и сборку APKS. Не публикуйте токены и временные ссылки.",example:"curl -fsS 'https://google-play-downloader.basil-as.workers.dev/api/health'\nnode download_googleplay.mjs health\nnode download_googleplay.mjs search 'Firefox'\nnode download_googleplay.mjs resolve org.mozilla.firefox --arch arm64"},
  appgallery:{name:"AppGallery",repo:"appgallery-downloader",branch:"master",sample:"com.huawei.smarthome",api:"https://appgallery-downloader.basil-as.workers.dev",routes:[["GET /api/health","Проверка backend, familyVersion и resilienceVersion"],["GET /api/v1/search?q=…","Название, пакет, префикс или C-ID"],["GET /api/v1/details?package=…","Метаданные"],["GET /api/v1/resolve?package=…","Оригинальная CDN-ссылка на APK"],["GET /api/v1/download?id=…","Редирект на подтверждённый CDN Huawei"]],note:"JSON: ok, store, app, storefront, delivery.files. Для search/details/resolve: region=auto|eu|ru|cn|asia выбирает сервер (в auto при сбое срабатывает региональный failover eu→asia). ABI, HAP и split-доставка не поддерживаются.",example:"curl -fsS 'https://appgallery-downloader.basil-as.workers.dev/api/health'\ncurl -fsSG 'https://appgallery-downloader.basil-as.workers.dev/api/v1/search' --data-urlencode 'q=AI Life'\ncurl -fsSG 'https://appgallery-downloader.basil-as.workers.dev/api/v1/resolve' --data-urlencode 'package=com.huawei.smarthome' --data 'region=cn'"}
});
const PACKAGE=/^[A-Za-z][A-Za-z0-9_]*(?:\.[A-Za-z][A-Za-z0-9_]*)+$/;
const make=(tag,txt,cls)=>{const el=document.createElement(tag);if(txt!=null)el.textContent=txt;if(cls)el.className=cls;return el};
const button=(txt,fn,cls="family-btn")=>{const el=make("button",txt,cls);el.type="button";el.addEventListener("click",fn);return el};
const link=(txt,href,cls="family-btn")=>{const el=make("a",txt,cls);el.href=href;return el};
function code(text){const box=make("div",null,"family-code"),pre=make("pre",text);const copy=button("Копировать",async()=>{try{await navigator.clipboard.writeText(text);copy.textContent="Скопировано";setTimeout(()=>copy.textContent="Копировать",1200)}catch{const sel=getSelection(),range=document.createRange();range.selectNodeContents(pre);sel.removeAllRanges();sel.addRange(range);copy.textContent="Выделено"}});box.append(pre,copy);return box}
function dialog(config){
  const cliFile=CLI_FILES[config.repo.replace(/-downloader$/,"")];
  const d=make("dialog",null,"family-dialog");d.id="familyTools";d.setAttribute("aria-labelledby","familyToolsTitle");
  const h=make("header"),title=make("h2","API и скрипты");title.id="familyToolsTitle";const close=button("Закрыть",()=>d.close());h.append(title,close);
  const tabs=make("div",null,"family-tabs");tabs.setAttribute("role","tablist");const api=make("section",null,"family-dialog-panel"),cli=make("section",null,"family-dialog-panel"),net=make("section",null,"family-dialog-panel");api.id="familyApiPanel";cli.id="familyCliPanel";net.id="familyTransportPanel";
  api.setAttribute("role","tabpanel");cli.setAttribute("role","tabpanel");net.setAttribute("role","tabpanel");
  const switchTab=which=>{for(const [id,b,p] of [["api",apiTab,api],["cli",cliTab,cli],["net",netTab,net]]){b.setAttribute("aria-selected",String(id===which));p.hidden=id!==which;b.tabIndex=id===which?0:-1}};
  const apiTab=button("API",()=>switchTab("api")),cliTab=button("Пакетная загрузка",()=>switchTab("cli")),netTab=button("Транспорт и резерв",()=>switchTab("net"));
  const tabOrder=[apiTab,cliTab,netTab];
  for(const [b,p,id] of [[apiTab,api,"familyApiTab"],[cliTab,cli,"familyCliTab"],[netTab,net,"familyTransportTab"]]){b.id=id;b.setAttribute("role","tab");b.setAttribute("aria-controls",p.id);p.setAttribute("aria-labelledby",id);b.addEventListener("keydown",e=>{if(["ArrowLeft","ArrowRight","Home","End"].includes(e.key)){e.preventDefault();const idx=tabOrder.indexOf(b);const next=e.key==="Home"?tabOrder[0]:e.key==="End"?tabOrder[tabOrder.length-1]:tabOrder[(idx+(e.key==="ArrowRight"?1:-1)+tabOrder.length)%tabOrder.length];next.click();next.focus()}})}
  tabs.append(apiTab,cliTab,netTab);api.append(make("h3","Базовый адрес"),code(config.api),make("h3","Методы"));const dl=make("dl");for(const [path,desc] of config.routes)dl.append(make("dt",path),make("dd",desc));api.append(dl,make("p",config.note),make("h3","Примеры"),code(config.example));const docs=link("Документация GitHub",`https://github.com/Basil-AS/${config.repo}#readme`);docs.target="_blank";docs.rel="noopener noreferrer";api.append(docs);
  cli.append(make("h3","Скрипт загрузки"),make("p",`Только Node.js 22+. Windows, macOS и Linux. Файл ${cliFile} самодостаточен: не нужны zip, unzip, Git Bash или npm-пакеты.`));const actions=make("div",null,"family-dialog-actions"),download=link("Скачать "+cliFile,cliFile,"button primary");download.download=cliFile;const downloadStatus=make("p","");downloadStatus.setAttribute("role","status");download.addEventListener("click",async event=>{event.preventDefault();if(download.getAttribute("aria-busy")==="true")return;download.setAttribute("aria-busy","true");downloadStatus.textContent="";try{const response=await fetch(download.href,{cache:"no-cache",credentials:"same-origin"});if(!response.ok)throw new Error("HTTP "+response.status);const text=await response.text();if(!text.startsWith("#!/usr/bin/env node")||!text.includes("await run("))throw new Error("Неверный файл скрипта");const url=URL.createObjectURL(new Blob([text],{type:"application/octet-stream"}));const a=document.createElement("a");a.href=url;a.download=cliFile;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),15000);downloadStatus.textContent="Файл подготовлен."}catch{downloadStatus.textContent="Не удалось загрузить файл. Повторите или откройте исходный код."}finally{download.removeAttribute("aria-busy")}});const source=link("Исходный код",`https://github.com/Basil-AS/${config.repo}/blob/${config.branch}/scripts/batch-core.mjs`);source.target="_blank";source.rel="noopener noreferrer";actions.append(download,source);cli.append(actions,downloadStatus,make("h3","Один пакет"),code(`node ${cliFile} ${config.sample}`),make("h3","Список пакетов"),code(`echo ${config.sample} > packages.txt\nnode ${cliFile} --file packages.txt\nnode ${cliFile} --failed`),make("h3","Поиск и JSON"),code(`node ${cliFile} search "${config.name}"\nnode ${cliFile} resolve ${config.sample}\nnode ${cliFile} health\nnode ${cliFile} --help`));
  if(config.repo==="google-play-downloader")cli.append(make("h3","Профиль Google Play"),code(`node ${cliFile} ${config.sample} --arch arm64 --country US --locale en-US`));
  if(config.repo==="appgallery-downloader")cli.append(make("h3","Региональный сервер AppGallery"),code(`node ${cliFile} ${config.sample} --region cn`),make("p","Выбор сервера: auto, eu, ru, cn, asia. Фактический storefront определяется Huawei; для повторной загрузки используйте тот же --region."));
  const list=make("ul");for(const txt of ["Пакеты через пробел, запятую, точку с запятой или новую строку; комментарии #.","По умолчанию: один APK или APKS в текущем каталоге, пакет и версия в имени файла. --output DIR меняет каталог. --keep-files сохраняет отдельные APK и метаданные.","Временный файл, возобновление при подтверждённой идентичности, повторные попытки, контроль ZIP и размера.","--fallback-worker URL задаёт резервные Worker-зеркала для автоматического переключения; failed-<store>.txt остаётся только при ошибках."])list.append(make("li",txt));cli.append(list);
  const storeKey=config.repo.replace(/-downloader$/,"");
  const modeOptions=[
    ["auto","Авто (Worker → резерв → браузер)"],
    ["direct","Браузер → Worker (при сбое)"],
    ["worker","Только Worker"],
    ["fallback","Зеркала первыми"]
  ];
  const quickModes=[
    ["auto","Авто","Worker → зеркала → браузер (автоадаптация)",'<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M13 2 4 14h7l-1 8 9-12h-7l1-8Z" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>'],
    ["direct","Браузер","Сначала напрямую в браузере, при сбое — Worker (удобно без VPN в РФ)",'<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><circle cx="12" cy="12" r="9" stroke="currentColor" stroke-width="1.8"/><path d="M3 12h18M12 3a14.5 14.5 0 0 0 0 18M12 3a14.5 14.5 0 0 1 0 18" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>'],
    ["worker","Worker","Только Cloudflare Worker и резервные зеркала",'<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><rect x="3" y="4" width="18" height="6" rx="2" stroke="currentColor" stroke-width="1.8"/><rect x="3" y="14" width="18" height="6" rx="2" stroke="currentColor" stroke-width="1.8"/><path d="M7 7h.01M7 17h.01" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>']
  ];
  const slidersSvg='<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M4 7h10M18 7h2M4 17h2M10 17h10" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><circle cx="16" cy="7" r="2" stroke="currentColor" stroke-width="1.8"/><circle cx="8" cy="17" r="2" stroke="currentColor" stroke-width="1.8"/></svg>';
  const infoSvg='<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><circle cx="12" cy="12" r="9" stroke="currentColor" stroke-width="1.8"/><path d="M12 11v5M12 8h.01" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>';
  const modeSelect=make("select",null,"family-transport-select");modeSelect.id="familyTransportMode";modeSelect.setAttribute("aria-label","Режим транспорта");
  for(const [val,label] of modeOptions){const opt=make("option",label);opt.value=val;modeSelect.append(opt)}
  const fallbackInput=make("textarea",null,"family-transport-textarea");fallbackInput.id="familyFallbackOrigins";fallbackInput.setAttribute("aria-label","Резервные Worker-зеркала (HTTPS)");fallbackInput.rows=3;fallbackInput.placeholder="https://mirror-1.workers.dev\nhttps://mirror-2.workers.dev";
  const netStatus=make("pre","Нажмите «Проверить узлы» для диагностики.","family-probe-log");netStatus.id="familyTransportStatus";
  const readCtrl=()=>globalThis.ApkFamilyTransport||null;
  const readMode=()=>{const ctrl=readCtrl();if(ctrl?.getMode)return ctrl.getMode()||"auto";try{return localStorage.getItem(`apk-family:${storeKey}:mode`)||"auto"}catch{return"auto"}};
  const modeNoteText={
    auto:"Cloudflare Worker · автооткат при сбое",
    direct:"Браузер → Worker при сбое (удобно без VPN)",
    worker:"Только Cloudflare Worker + зеркала",
    fallback:"Резервные зеркала первыми → Worker"
  };
  const syncQuickBar=activeMode=>{
    for(const b of document.querySelectorAll(".family-mode-seg")){
      const isCurrent=b.dataset.mode===activeMode;
      b.setAttribute("aria-pressed",String(isCurrent));
      b.classList.toggle("is-active",isCurrent);
    }
    const cfg=document.querySelector(".family-mode-cfg");
    if(cfg){
      const hasMirrors=Boolean(readCtrl()?.getFallbacks?.()?.length);
      cfg.classList.toggle("is-accent",activeMode==="fallback"||hasMirrors);
    }
    const note=document.querySelector("#familyModeNote");
    if(note&&note.dataset.state!=="warn"){
      note.textContent=modeNoteText[activeMode]||modeNoteText.auto;
    }
  };
  const applyMode=(nextMode,fallbacksText)=>{
    const ctrl=readCtrl();
    if(ctrl){
      ctrl.setMode?.(nextMode);
      if(fallbacksText!=null)ctrl.setFallbacks?.(fallbacksText);
      if(storeKey==="rustore"&&window.RuStoreApi?.setTransportPreference){window.RuStoreApi.setTransportPreference(nextMode)}
    }else{
      try{
        localStorage.setItem(`apk-family:${storeKey}:mode`,nextMode);
        if(fallbacksText!=null)localStorage.setItem(`apk-family:${storeKey}:fallbacks`,String(fallbacksText).trim());
      }catch{}
    }
    modeSelect.value=nextMode;
    syncQuickBar(nextMode);
  };
  const syncNetUi=()=>{const ctrl=readCtrl();const cur=readMode();modeSelect.value=cur;syncQuickBar(cur);if(!ctrl){try{fallbackInput.value=localStorage.getItem(`apk-family:${storeKey}:fallbacks`)||""}catch{}return}fallbackInput.value=(ctrl.getFallbacks?.()||[]).join("\n")};
  const saveNet=()=>{applyMode(modeSelect.value,fallbackInput.value);netStatus.textContent=`Сохранено: режим=${modeSelect.value}`};
  const probeNet=async()=>{netStatus.textContent="Проверка узлов…";const ctrl=readCtrl();if(ctrl?.probeOrigins){const rows=await ctrl.probeOrigins();netStatus.textContent=rows.map(r=>`${r.ok?"OK":"FAIL"} ${r.origin} (HTTP ${r.status||0}, ${r.latencyMs}ms)`).join("\n")||"Нет узлов";return}const started=Date.now();try{const r=await fetch(config.api+"/api/health",{cache:"no-store",signal:AbortSignal.timeout(6000)});netStatus.textContent=`${r.ok?"OK":"FAIL"} ${config.api} (HTTP ${r.status}, ${Date.now()-started}ms)`}catch{netStatus.textContent=`FAIL ${config.api} (unreachable)`}};
  const resetNet=()=>{readCtrl()?.reset?.();netStatus.textContent="Кэш маршрутов и circuit breaker сброшены."};
  const netActions=make("div",null,"family-dialog-actions");
  netActions.append(button("Сохранить",saveNet,"button primary"),button("Проверить узлы",probeNet,"family-btn"),button("Сбросить кэш",resetNet,"family-btn"));
  const cfHint=make("div",null,"family-net-hint");
  cfHint.innerHTML=`${infoSvg}<span>Серверные узлы работают на Cloudflare Workers и без VPN из РФ могут открываться нестабильно. В режиме «Авто» при недоступности Worker клиент автоматически переходит на резервные зеркала или прямой доступ из браузера.</span>`;
  net.append(make("h3","Режим отказоустойчивости"),make("p","По умолчанию используется Cloudflare Worker с автоматическим откатом на резервные зеркала и прямой доступ. В режиме «Браузер» сначала пробуется прямой запрос, а при любом сбое сразу подключается Worker."),modeSelect,cfHint,make("h3","Резервные Worker-зеркала (HTTPS)"),fallbackInput,netActions,netStatus);
  netTab.addEventListener("click",syncNetUi);
  d.append(h,tabs,api,cli,net);document.body.append(d);switchTab("api");d.addEventListener("click",e=>{if(e.target===d){const rect=d.getBoundingClientRect();if(e.clientX<rect.left||e.clientX>rect.right||e.clientY<rect.top||e.clientY>rect.bottom)d.close()}});
  d._openTransport=()=>{switchTab("net");syncNetUi();if(!d.open)d.showModal()};
  d._applyMode=applyMode;d._readMode=readMode;d._quickModes=quickModes;d._slidersSvg=slidersSvg;d._syncQuickBar=syncQuickBar;
  return d
}
export function initFamily(){
  const root=document.documentElement,store=root.dataset.store,config=CONFIG[store];if(!config)return;
  const theme=document.querySelector("#familyTheme"),media=matchMedia("(prefers-color-scheme: dark)");let pref="auto";try{pref=localStorage.getItem("apk-family-theme")||"auto"}catch{}
  const apply=()=>{const mode=pref==="auto"?(media.matches?"dark":"light"):pref;root.dataset.theme=mode;theme.textContent=mode==="dark"?"☀":"☾";theme.setAttribute("aria-label",`Тема: ${pref==="auto"?"системная":pref==="dark"?"тёмная":"светлая"}. Переключить`);theme.title=theme.getAttribute("aria-label")};
  if(!["auto","light","dark"].includes(pref))pref="auto";apply();theme.addEventListener("click",()=>{pref=root.dataset.theme==="dark"?"light":"dark";try{localStorage.setItem("apk-family-theme",pref)}catch{}apply()});media.addEventListener("change",apply);
  const d=dialog(config),trigger=document.querySelector("#familyToolsButton");trigger.addEventListener("click",()=>d.showModal());d.addEventListener("close",()=>trigger.focus());
  const titleBar=document.querySelector(".family-title");
  if(titleBar&&!titleBar.querySelector(".family-mode-wrap")){
    const wrap=make("div",null,"family-mode-wrap");
    const bar=make("div",null,"family-mode-bar");bar.setAttribute("role","group");bar.setAttribute("aria-label","Режим подключения");
    for(const [val,label,tip,svg] of d._quickModes){
      const b=make("button",null,"family-mode-seg");b.type="button";b.dataset.mode=val;b.title=tip;
      b.innerHTML=`${svg}<span>${label}</span>`;
      b.addEventListener("click",()=>d._applyMode(val));
      bar.append(b);
    }
    const sep=make("span",null,"family-mode-sep");sep.setAttribute("aria-hidden","true");
    const cfgBtn=make("button",null,"family-mode-cfg");cfgBtn.type="button";
    cfgBtn.innerHTML=d._slidersSvg;
    cfgBtn.setAttribute("aria-label","Настроить резервные зеркала и проверить узлы");
    cfgBtn.title="Зеркала и диагностика (Cloudflare без VPN в РФ может требовать резерв)";
    cfgBtn.addEventListener("click",()=>d._openTransport());
    bar.append(sep,cfgBtn);
    const note=make("span","Cloudflare Worker · автооткат при сбое","family-mode-note");
    note.id="familyModeNote";
    wrap.append(bar,note);
    titleBar.append(wrap);
    d._syncQuickBar(d._readMode());
    // Lightweight passive check: if Cloudflare Worker is blocked/unreachable (e.g. RF without VPN), adapt immediately and inform cleanly.
    const ctrl=globalThis.ApkFamilyTransport;
    if(ctrl?.probeOrigins&&d._readMode()==="auto"){
      ctrl.probeOrigins().then(rows=>{
        const ok=rows.find(r=>r.ok);
        if(!ok){
          note.textContent=store==="rustore"
            ?"Worker недоступен (возможна блокировка Cloudflare без VPN) — автопереход на браузер"
            :"Cloudflare Worker недоступен — нужен VPN или зеркало (⚙)";
          note.dataset.state="warn";
        }
      }).catch(()=>{});
    }
  }
  const footer=document.querySelector(".site-footer p");
  if(footer&&!footer.querySelector(".family-version-badge,.footer-version")){
    const badge=make("span",`v${FAMILY_VERSION}`,"family-version-badge");
    badge.title=`APK Downloader Family v${FAMILY_VERSION}`;
    footer.append(" ",badge);
  }
  const input=document.querySelector("#searchInput");
  document.addEventListener("error",event=>{const img=event.target;if(img instanceof HTMLImageElement&&img.classList.contains("app-icon"))img.replaceWith(make("div","APK","app-icon app-icon-placeholder"))},true);
  let selected="";
  const updateLinks=()=>{const pkg=PACKAGE.test(input.value.trim())?input.value.trim():selected;for(const a of document.querySelectorAll(".family-stores a")){const u=new URL(a.dataset.base);if(PACKAGE.test(pkg)&&a.getAttribute("aria-current")!=="page")u.searchParams.set("package",pkg);a.href=u.href}if(store==="appgallery")document.querySelector("#clearSearch").classList.toggle("hidden",!input.value)};
  input.addEventListener("input",()=>{selected="";updateLinks()});document.addEventListener("click",e=>{const card=e.target.closest(".app-card[data-package]");if(card&&e.target.closest(".download-btn"))selected=card.dataset.package||"";if(e.target.closest("#clearSearch"))selected="";queueMicrotask(updateLinks)});updateLinks();
  // Each store owns its submit handler and URL-package bootstrap. The shared UI must not issue API requests.
  document.addEventListener("keydown",e=>{if(e.key==="/"&&!e.ctrlKey&&!e.metaKey&&!e.altKey&&!d.open&&!e.target.closest("input,textarea,select,button,[contenteditable=true]")){e.preventDefault();input.focus()}});
}
if(typeof document!=="undefined")initFamily();
