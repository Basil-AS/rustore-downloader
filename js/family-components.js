// Shared visual components. Store adapters provide data and actions, not CSS.
import { escapeHtml as esc } from "./family.js";
export function safeHttps(value){
  try{const u=new URL(value);return u.protocol==="https:"&&!u.username&&!u.password&&!u.port?u.href:null}catch{return null}
}
export function setStatus(node,text,kind="neutral"){node.textContent=text;node.dataset.kind=kind;}
export function emptyMarkup(title,message=""){
  return '<div class="empty-state"><div class="empty-state-icon">APK</div><h3>'+esc(title)+'</h3><p>'+esc(message)+'</p></div>';
}
export function loadingMarkup(message="Ищем приложения…"){
  return '<div class="loading-state"><span class="spinner" aria-hidden="true"></span><strong>'+esc(message)+'</strong></div>';
}
export function errorMarkup(title,message="",retry=true){
  return '<div class="error-state"><strong>'+esc(title)+'</strong><p>'+esc(message)+'</p>'+(retry?'<button class="button ghost" type="button" data-action="retry-search">Повторить</button>':'')+'</div>';
}
export function actionMarkup(action){
  const cls=action.primary?"download-btn":"text-action";
  if(action.href){const url=safeHttps(action.href);return url?'<a class="'+cls+'" href="'+esc(url)+'" target="_blank" rel="noopener noreferrer">'+esc(action.label)+'</a>':"";}
  return '<button class="'+cls+'" type="button" data-action="'+esc(action.id||"select-app")+'">'+esc(action.label)+'</button>';
}
export function cardMarkup(app){
  const pkg=esc(app.packageName||""),src=safeHttps(app.iconUrl),icon=src?'<img class="app-icon" src="'+esc(src)+'" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer">':'<div class="app-icon app-icon-placeholder">APK</div>';
  const rating=Number(app.rating),ratingBlock=app.rating!=null&&Number.isFinite(rating)?'<div class="rating-row"><span class="stars" aria-label="Рейтинг '+Math.max(0,Math.min(5,rating)).toFixed(1)+' из 5">'+("★".repeat(Math.round(Math.max(0,Math.min(5,rating)))))+("☆".repeat(5-Math.round(Math.max(0,Math.min(5,rating)))))+'</span><span>'+rating.toFixed(1)+'</span>'+(app.ratingCount!=null?'<small>'+esc(app.ratingCount)+' оценок</small>':'')+'</div>':'';
  const fields=(app.fields||[]).map(([label,value,id])=>'<div><dt>'+esc(label)+'</dt><dd'+(id?' data-field="'+esc(id)+'"':'')+'>'+esc(value??"—")+'</dd></div>').join("");
  return '<article class="app-card" data-package="'+pkg+'"><div class="app-card-head">'+icon+'<div class="app-title-wrap"><h3>'+esc(app.name||app.packageName||"Приложение")+'</h3><button class="package-copy" type="button" data-action="copy-package" title="Скопировать package name">'+pkg+'</button>'+(app.developer?'<p class="developer">'+esc(app.developer)+'</p>':'')+ratingBlock+'</div></div><p class="app-description">'+esc(app.description||"Описание отсутствует")+'</p>'+(fields?'<dl class="app-meta">'+fields+'</dl>':'')+'<div class="app-actions">'+(app.actions||[]).map(actionMarkup).join("")+'</div></article>';
}
export function localApksMarkup(){
  return '<details class="family-disclosure family-local-apks"><summary>Собрать из уже скачанных APK</summary><div class="family-disclosure-body"><div class="family-file-picker"><input type="file" accept=".apk,application/vnd.android.package-archive" multiple data-local-apks hidden tabindex="-1" aria-label="APK-файлы для локальной сборки"><button class="button ghost" type="button" data-pick-apks>Выбрать APK</button><span class="family-file-selection" data-file-selection role="status">Файлы не выбраны</span></div><p class="modal-note">Файлы не отправляются на сервер.</p></div></details>';
}
export function bindFilePicker(root,onFiles){
  const input=root.querySelector("[data-local-apks]"),button=root.querySelector("[data-pick-apks]"),status=root.querySelector("[data-file-selection]");
  if(!input||!button||!status)throw new Error("File picker is incomplete");
  button.addEventListener("click",()=>input.click());
  input.addEventListener("change",()=>{
    const files=Array.from(input.files||[]);
    input.value="";
    if(!files.length)return;
    status.textContent=files.length===1?files[0].name:"Выбрано файлов: "+files.length;
    onFiles(files);
  });
}
