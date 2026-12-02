import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { CONFIG } from "../js/family-ui.js";
test("family UI has identical navigation, API and standalone CLI entry",async()=>{
  const html=await readFile(new URL("../index.html",import.meta.url),"utf8");
  const store=html.match(/data-store="([^"]+)"/)?.[1];assert.ok(CONFIG[store]);
  for(const id of ["familyTheme","familyToolsButton","searchInput","submitSearch","apiStatus","searchResults"])assert.equal((html.match(new RegExp(`id="${id}"`,"g"))||[]).length,1,id);
  assert.match(html,/css\/family\.css/);assert.match(html,/js\/family-ui\.js/);
  assert.equal((html.match(/aria-current="page"/g)||[]).length,1);
  for(const cfg of Object.values(CONFIG)){assert.ok(html.includes(`https://basil-as.github.io/${cfg.repo}/`));assert.ok(cfg.routes.length>=4);assert.match(cfg.example,/curl/)}
  assert.doesNotMatch(html,/Open-source web tool|class="trust-row"|class="info-grid"|class="hero-orb/);
});

test("search controls use one common layout, not legacy store styles",async()=>{
 const root=new URL("../",import.meta.url);
 const css=await readFile(new URL("css/family.css",root),"utf8");
 assert.match(css,/--search-height:50px/);
 assert.match(css,/grid-template-rows:var\(--search-height\)/);
 assert.match(css,/\.search-icon\{grid-area:1\/1;position:static;transform:none/);
 for(const path of ["css/base.css","css/components.css"]){
  const legacy=await readFile(new URL(path,root),"utf8");
  assert.doesNotMatch(legacy,/\.search-control|\.search-icon|\.clear-search|#searchInput|#submitSearch/);
 }
});
