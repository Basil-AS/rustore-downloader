import {cardMarkup as sharedCard,emptyMarkup,loadingMarkup,errorMarkup,setStatus as sharedStatus} from "./family-components.js?v=2.1.0";
import { $, dom, state, escapeHtml, formatFileSize, formatDate, formatNumber, androidVersion } from "./common.js";

export function setStatus(text,kind="neutral"){sharedStatus(dom.apiStatus,text,kind)}
export function emptyState(title,text){dom.results.innerHTML=emptyMarkup(title,text)}
export function loadingState(text){dom.results.innerHTML=loadingMarkup(text)}
export function showError(title,message){dom.results.innerHTML=errorMarkup(title,message)}
export function cardMarkup(app){
 return sharedCard({
  packageName:app.packageName,name:app.appName,iconUrl:app.iconUrl,
  rating:app.averageUserRating,ratingCount:formatNumber(app.totalRatings),
  description:app.shortDescription||"Описание загружается…",
  fields:[["Версия",app.versionName||"—","version"],["Размер",formatFileSize(app.fileSize),"size"],["Android",androidVersion(app.minSdkVersion),"android"],["Обновлено",formatDate(app.appVerUpdatedAt),"updated"]],
  actions:[{id:"download",label:"Скачать APK",primary:true},{id:"details",label:"Описание"},{id:"versions",label:"Версии"},{id:"comments",label:"Отзывы"},{label:"RuStore ↗",href:"https://www.rustore.ru/catalog/app/"+encodeURIComponent(app.packageName)}]
 });
}

export function updateCard(packageName, app) {
    const card = [...document.querySelectorAll(".app-card")].find(node => node.dataset.package === packageName);
    if (!card) return;
    card.querySelector("h3").textContent = app.appName || packageName;
    card.querySelector(".app-description").textContent = app.shortDescription || "Описание отсутствует";
    card.querySelector('[data-field="version"]').textContent = app.versionName || "—";
    card.querySelector('[data-field="size"]').textContent = formatFileSize(app.fileSize);
    card.querySelector('[data-field="android"]').textContent = androidVersion(app.minSdkVersion);
    card.querySelector('[data-field="updated"]').textContent = formatDate(app.appVerUpdatedAt || app.updatedAt);
}

export function showModal(id) {
    const modal = document.getElementById(id);
    modal.classList.remove("hidden");
    modal.classList.add("show");
    document.body.classList.add("modal-open");
}

export function hideModal(modal) {
    modal.classList.add("hidden");
    modal.classList.remove("show");
    if (!document.querySelector(".modal.show")) document.body.classList.remove("modal-open");
}

export function openPreview(urls, index = 0) {
    state.images = urls;
    state.imageIndex = index;
    updatePreview();
    showModal("imagePreviewModal");
}

export function updatePreview() {
    $("#previewImage").src = state.images[state.imageIndex] || "";
    $("#imageProgress").textContent = state.images.length ? `${state.imageIndex + 1} / ${state.images.length}` : "";
    $("#prevImage").hidden = state.imageIndex <= 0;
    $("#nextImage").hidden = state.imageIndex >= state.images.length - 1;
}
