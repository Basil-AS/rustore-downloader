import { readFile,writeFile } from "node:fs/promises";
import { CLI_FILES } from "../js/family.js";
const root=new URL("../",import.meta.url);
const html=await readFile(new URL("index.html",root),"utf8"),store=html.match(/data-store="([^"]+)"/)?.[1];
if(!["rustore","google-play","appgallery"].includes(store))throw new Error("Unknown store");
const core=await readFile(new URL("scripts/batch-core.mjs",root),"utf8");
const paths=store==="google-play"?["api-patch.js","js/play-client.js","js/runtime-fixes.js"]:store==="appgallery"?["js/family.js","js/common.js","worker/appgallery.js","worker/search-relevance.js","worker/site-worker.js"]:[];
const sources=await Promise.all(paths.map(async path=>[path,await readFile(new URL(path,root),"utf8")]));
const generated=core+"\n// Embedded, exact browser protocol sources (Google Play only).\nconst PLAY_SOURCES = "+JSON.stringify(sources)+";\nawait run("+JSON.stringify(store)+", PLAY_SOURCES);\n";
for(const name of [CLI_FILES[store],"download.mjs"]){
 const path=new URL(name,root);
 if(process.argv.includes("--check")){if(await readFile(path,"utf8")!==generated)throw new Error(name+" stale; run node scripts/build-cli.mjs");}
 else await writeFile(path,generated);
}
console.log("Standalone CLI and compatibility alias are current");
