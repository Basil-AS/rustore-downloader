import { readFile,writeFile } from "node:fs/promises";
const root=new URL("../",import.meta.url);
const html=await readFile(new URL("index.html",root),"utf8"),store=html.match(/data-store="([^"]+)"/)?.[1];
if(!["rustore","google-play","appgallery"].includes(store))throw new Error("Unknown store");
const core=await readFile(new URL("scripts/batch-core.mjs",root),"utf8");
const sources=store==="google-play"?await Promise.all(["api-patch.js","js/play-client.js","js/runtime-fixes.js"].map(async path=>[path,await readFile(new URL(path,root),"utf8")])):[];
const generated=core+"\n// Embedded, exact browser protocol sources (Google Play only).\nconst PLAY_SOURCES = "+JSON.stringify(sources)+";\nawait run("+JSON.stringify(store)+", PLAY_SOURCES);\n";
const path=new URL("download.mjs",root);
if(process.argv.includes("--check")){if(await readFile(path,"utf8")!==generated)throw new Error("download.mjs stale; run node scripts/build-cli.mjs");console.log("Standalone CLI is current")}else await writeFile(path,generated);
