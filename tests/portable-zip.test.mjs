import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp,readFile,writeFile,rm,readdir } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { deflateRawSync } from "node:zlib";
import { execFileSync } from "node:child_process";
import { verifyZip,writeStoredZip,zipCrc32,download } from "../scripts/batch-core.mjs";
const manifest=Buffer.from("fixture Android manifest");
const pkg="com.example.portable";
async function fixture(t){const d=await mkdtemp(join(tmpdir(),"APK test Unicode \u0410\u041f\u041a "));t.after(()=>rm(d,{recursive:true,force:true}));return d}
function deflatedFixture(data){
  const name=Buffer.from("AndroidManifest.xml"),compressed=deflateRawSync(data),crc=zipCrc32(data);
  const local=Buffer.alloc(30);local.writeUInt32LE(0x04034b50);local.writeUInt16LE(20,4);local.writeUInt16LE(8,6);local.writeUInt16LE(8,8);local.writeUInt16LE(name.length,26);
  const desc=Buffer.alloc(16);desc.writeUInt32LE(0x08074b50);desc.writeUInt32LE(crc,4);desc.writeUInt32LE(compressed.length,8);desc.writeUInt32LE(data.length,12);
  const central=Buffer.alloc(46);central.writeUInt32LE(0x02014b50);central.writeUInt16LE(20,4);central.writeUInt16LE(20,6);central.writeUInt16LE(8,8);central.writeUInt16LE(8,10);central.writeUInt32LE(crc,16);central.writeUInt32LE(compressed.length,20);central.writeUInt32LE(data.length,24);central.writeUInt16LE(name.length,28);
  const e=Buffer.alloc(22);e.writeUInt32LE(0x06054b50);e.writeUInt16LE(1,8);e.writeUInt16LE(1,10);e.writeUInt32LE(central.length+name.length,12);e.writeUInt32LE(local.length+name.length+compressed.length+desc.length,16);
  return Buffer.concat([local,name,compressed,desc,central,name,e]);
}
test("CRC32 matches independent standard vector; split updates work",()=>{
  assert.equal(zipCrc32(Buffer.from("123456789")),0xcbf43926);
  assert.equal(zipCrc32(Buffer.from("456789"),zipCrc32(Buffer.from("123"))),0xcbf43926);
});
test("stored, deflated and descriptor APKs; damaged data and missing manifest rejected",async t=>{
  const dir=await fixture(t),p=join(dir,"base.apk");
  await writeStoredZip(p,[{name:"AndroidManifest.xml",data:manifest},{name:"classes.dex",data:Buffer.from("dex")}]);
  const entries=await verifyZip(p,{requireManifest:true});assert.equal(entries.length,2);
  const data=await readFile(p);data[30+"AndroidManifest.xml".length]^=1;await writeFile(p,data);await assert.rejects(verifyZip(p,{requireManifest:true}),/CRC32/);
  const deflated=deflatedFixture(manifest);await writeFile(p,deflated);assert.equal((await verifyZip(p,{requireManifest:true}))[0].size,manifest.length);
  await writeFile(p,deflated.subarray(0,deflated.length-8));await assert.rejects(verifyZip(p),/central directory/);
  const empty=join(dir,"empty.apk");await writeStoredZip(empty,[{name:"classes.dex",data:Buffer.alloc(0)}]);await assert.rejects(verifyZip(empty,{requireManifest:true}),/manifest/i);
});
test("ZIP64 end records and central extra fields are understood",async t=>{
  const dir=await fixture(t),p=join(dir,"zip64.apk"),normal=deflatedFixture(manifest),eo=normal.length-22,off=normal.readUInt32LE(eo+16),central=Buffer.from(normal.subarray(off,off+46)),name=normal.subarray(off+46,eo);
  const extra=Buffer.alloc(28);extra.writeUInt16LE(1);extra.writeUInt16LE(24,2);extra.writeBigUInt64LE(BigInt(manifest.length),4);extra.writeBigUInt64LE(BigInt(central.readUInt32LE(20)),12);extra.writeBigUInt64LE(0n,20);
  central.writeUInt32LE(0xffffffff,20);central.writeUInt32LE(0xffffffff,24);central.writeUInt32LE(0xffffffff,42);central.writeUInt16LE(extra.length,30);
  const length=central.length+name.length+extra.length,z=Buffer.alloc(56),loc=Buffer.alloc(20),end=Buffer.from(normal.subarray(eo));
  z.writeUInt32LE(0x06064b50);z.writeBigUInt64LE(44n,4);z.writeUInt16LE(45,12);z.writeUInt16LE(45,14);z.writeBigUInt64LE(1n,24);z.writeBigUInt64LE(1n,32);z.writeBigUInt64LE(BigInt(length),40);z.writeBigUInt64LE(BigInt(off),48);
  loc.writeUInt32LE(0x07064b50);loc.writeBigUInt64LE(BigInt(off+length),8);loc.writeUInt32LE(1,16);end.writeUInt16LE(0xffff,8);end.writeUInt16LE(0xffff,10);end.writeUInt32LE(0xffffffff,12);end.writeUInt32LE(0xffffffff,16);
  await writeFile(p,Buffer.concat([normal.subarray(0,off),central,name,extra,z,loc,end]));assert.equal((await verifyZip(p,{requireManifest:true}))[0].size,manifest.length);
});
test("download, resume and APKS packaging without PATH tools, Unicode output and repeated execution",async t=>{
  const dir=await fixture(t),apk=deflatedFixture(manifest),out=join(dir,"apk"),url="https://cdn.rustore.ru/base.apk";
  const prevFetch=globalThis.fetch,prevPath=process.env.PATH;process.env.PATH="";
  t.after(()=>{globalThis.fetch=prevFetch;if(prevPath===undefined)delete process.env.PATH;else process.env.PATH=prevPath});
  const app={packageName:pkg,name:"Portable fixture",versionName:"1.2",versionCode:12};
  let requests=0;
  globalThis.fetch=async (u,opts)=>{requests++;const m=String(opts.headers?.Range||"").match(/^bytes=(\d+)-$/);if(m){const offset=Number(m[1]);return new Response(apk.subarray(offset),{status:206,headers:{"Content-Range":"bytes "+offset+"-"+(apk.length-1)+"/"+apk.length}})}return new Response(apk)};
  for(const store of ["rustore","google-play","appgallery"]){
    const base=store==="google-play"?"https://google-play-downloader.basil-as.workers.dev/api/download":store==="appgallery"?"https://appdl.dbankcdn.com/base.apk":url;
    const files=[{name:"base.apk",url:base,size:apk.length,digest:null,kind:"apk"},{name:"config.arm64.apk",url:base+"?split=1",size:apk.length,digest:null,kind:"apk"}];
    const result={store,app,files,format:"apks",arch:store==="google-play"?"arm64-v8a":null,requestedRegion:"auto"};
    const root=join(out,store),folder=join(root,pkg,"1.2-12",...(result.arch?[result.arch]:[]));
    const {mkdir}=await import("node:fs/promises"),{fileIdentity}=await import("../scripts/batch-core.mjs");await mkdir(folder,{recursive:true});
    await writeFile(join(folder,"base.apk.part"),apk.subarray(0,13));await writeFile(join(folder,"base.apk.part.json"),fileIdentity(store,app,files[0]));
    await download({resolve:async()=>result},pkg,root,store);
    assert.deepEqual(await readFile(join(folder,"base.apk")),apk);assert.deepEqual(await readFile(join(folder,"config.arm64.apk")),apk);
    const entries=await verifyZip(join(folder,pkg+"-12.apks"));assert.deepEqual(entries.map(e=>e.name),["base.apk","config.arm64.apk","meta.sai_v1.json"]);
    assert.equal(entries[0].crc,zipCrc32(apk));assert.equal(entries[1].crc,zipCrc32(apk));
    const count=requests;await download({resolve:async()=>result},pkg,root,store);assert.equal(requests,count);
    assert.ok(!(await readdir(folder)).some(n=>n.endsWith(".part")||n.endsWith(".tmp")));
  }
  assert.equal(requests,6);
  const help=execFileSync(process.execPath,["download.mjs","--help"],{encoding:"utf8",env:{...process.env,PATH:""}});assert.match(help,/Windows, macOS, Linux/);
});
