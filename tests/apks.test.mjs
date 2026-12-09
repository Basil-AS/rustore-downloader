import test from "node:test";
import assert from "node:assert/strict";
import {storedZip,buildApks,inspectApk,trustedRuStoreCdn} from "../js/apks.js";
const enc=new TextEncoder(),pkg="com.example.app",android="http://schemas.android.com/apk/res/android";
function xml(split="",version=123,packageName=pkg){
 const strings=["manifest","package","split","versionCode",android,packageName,split];
 const rows=strings.map(s=>{const b=enc.encode(s);return Uint8Array.from([s.length,b.length,...b,0])});
 const head=28+4*rows.length,ps=head+rows.reduce((n,r)=>n+r.length,0),pool=new Uint8Array(ps),pv=new DataView(pool.buffer);
 const w=(v,i,n,l=4)=>l===2?v.setUint16(i,n,true):v.setUint32(i,n,true);
 w(pv,0,1,2);w(pv,2,28,2);w(pv,4,ps);w(pv,8,rows.length);w(pv,16,256);w(pv,20,head);
 let p=head;rows.forEach((b,i)=>{w(pv,28+i*4,p-head);pool.set(b,p);p+=b.length});
 const attrs=split?[[0xffffffff,1,5,3,5],[0xffffffff,2,6,3,6],[4,3,0xffffffff,16,version]]:[[0xffffffff,1,5,3,5],[4,3,0xffffffff,16,version]];
 const node=new Uint8Array(36+20*attrs.length),nv=new DataView(node.buffer);
 w(nv,0,0x102,2);w(nv,2,16,2);w(nv,4,node.length);w(nv,16,0xffffffff);w(nv,20,0);w(nv,24,20,2);w(nv,26,20,2);w(nv,28,attrs.length,2);
 attrs.forEach(([ns,name,raw,type,data],i)=>{const a=36+i*20;w(nv,a,ns);w(nv,a+4,name);w(nv,a+8,raw);w(nv,a+12,8,2);node[a+15]=type;w(nv,a+16,data)});
 const root=new Uint8Array(8+pool.length+node.length),rv=new DataView(root.buffer);w(rv,0,3,2);w(rv,2,8,2);w(rv,4,root.length);root.set(pool,8);root.set(node,8+pool.length);return root;
}
async function apk(split="",version=123,p=pkg){return storedZip([{name:"AndroidManifest.xml",blob:new Blob([xml(split,version,p)])}])}
const app={packageName:pkg,appName:"Fixture",versionCode:123,versionName:"1.2.3"};
test("original APKs with one base and distinct compatible splits form an APKS",async()=>{
 const base=await apk(),split=await apk("config.arm64_v8a");
 assert.deepEqual(await inspectApk(base),{packageName:pkg,split:"",versionCode:123});
 const bundle=await buildApks([split,base],app);
 const data=new Uint8Array(await bundle.arrayBuffer()),text=new TextDecoder().decode(data);
 assert.ok(text.includes("base.apk"));assert.ok(text.includes("config.arm64_v8a.apk"));assert.ok(text.includes("meta.sai_v1.json"));
 assert.ok(bundle.size>base.size+split.size);
});
test("reject alternative base APKs, wrong package/version, duplicates and incorrect sizes",async()=>{
 const base=await apk(),split=await apk("config.en");
 await assert.rejects(buildApks([base,base],app),/base APK|повторный/);
 await assert.rejects(buildApks([base,await apk("config.en",124)],app),/версия/);
 await assert.rejects(buildApks([base,await apk("config.en",123,"com.other.app")],app),/пакет/);
 await assert.rejects(buildApks([split,split],app),/повторный/);
 await assert.rejects(buildApks([base,split],app,{expectedSizes:[1,2]}),/размеры/);
 assert.equal(trustedRuStoreCdn("https://static.rustore.ru/a.apk"),true);
 assert.equal(trustedRuStoreCdn("https://static.rustore.ru.evil.example/a.apk"),false);
});
