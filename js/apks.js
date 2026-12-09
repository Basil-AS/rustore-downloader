// Local, uncompressed APKS writer. Original APK bytes are never modified.
export const MAX_APKS_BYTES=512*1024*1024;
const MAX_MANIFEST=2*1024*1024,MAX_FILES=32;
const enc=new TextEncoder(),dec=new TextDecoder();
const table=Uint32Array.from({length:256},(_,n)=>{for(let i=0;i<8;i++)n=n&1?0xedb88320^(n>>>1):n>>>1;return n>>>0});
const dv=b=>new DataView(b.buffer,b.byteOffset,b.byteLength);
const fail=m=>{throw new Error(m)};
async function bytes(blob,offset,length){
  if(offset<0||length<0||offset+length>blob.size)fail("Некорректная структура APK");
  return new Uint8Array(await blob.slice(offset,offset+length).arrayBuffer());
}
async function crc(blob,signal){
  let x=0xffffffff;
  const reader=blob.stream().getReader();
  try{while(true){signal?.throwIfAborted();const {done,value}=await reader.read();if(done)break;for(const b of value)x=table[(x^b)&255]^(x>>>8)}}finally{reader.releaseLock()}
  return (x^0xffffffff)>>>0;
}
async function inflateManifest(data,limit){
  if(typeof DecompressionStream!=="function")fail("Для чтения APK нужен современный браузер или CLI");
  const reader=data.stream().pipeThrough(new DecompressionStream("deflate-raw")).getReader(),chunks=[];
  let size=0;
  try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>limit)fail("Некорректный размер AndroidManifest.xml");chunks.push(value)}}finally{void reader.cancel().catch(()=>{});reader.releaseLock()}
  return new Blob(chunks);
}
async function manifestBlob(apk){
  const tail=await bytes(apk,Math.max(0,apk.size-65557),Math.min(apk.size,65557)),t=dv(tail);
  let e=-1;for(let i=tail.length-22;i>=0;i--)if(t.getUint32(i,true)===0x06054b50&&i+22+t.getUint16(i+20,true)===tail.length){e=i;break}
  if(e<0||t.getUint16(e+4,true)||t.getUint16(e+6,true))fail("APK: отсутствует корректный ZIP каталог");
  const count=t.getUint16(e+10,true),length=t.getUint32(e+12,true),offset=t.getUint32(e+16,true);
  if(!count||count===65535||length>16*1024*1024||offset+length!==apk.size-tail.length+e)fail("APK: неподдерживаемый ZIP каталог");
  const c=await bytes(apk,offset,length),v=dv(c);let pos=0,entry;
  for(let i=0;i<count;i++){
    if(pos+46>c.length||v.getUint32(pos,true)!==0x02014b50)fail("APK: повреждённый каталог");
    const nl=v.getUint16(pos+28,true),xl=v.getUint16(pos+30,true),cl=v.getUint16(pos+32,true),next=pos+46+nl+xl+cl;
    if(next>c.length)fail("APK: повреждённое имя");
    if(dec.decode(c.subarray(pos+46,pos+46+nl))==="AndroidManifest.xml"){
      if(entry)fail("APK: повторный AndroidManifest.xml");
      entry={flags:v.getUint16(pos+8,true),method:v.getUint16(pos+10,true),crc:v.getUint32(pos+16,true),compressed:v.getUint32(pos+20,true),size:v.getUint32(pos+24,true),local:v.getUint32(pos+42,true)};
    }
    pos=next;
  }
  if(pos!==c.length||!entry||!entry.size||entry.size>MAX_MANIFEST||entry.compressed>MAX_MANIFEST||entry.flags&1||![0,8].includes(entry.method))fail("APK: недопустимый AndroidManifest.xml");
  const local=dv(await bytes(apk,entry.local,30));
  if(local.getUint32(0,true)!==0x04034b50||local.getUint16(8,true)!==entry.method)fail("APK: некорректный локальный заголовок");
  const nl=local.getUint16(26,true),xl=local.getUint16(28,true),start=entry.local+30+nl+xl;
  if(dec.decode(await bytes(apk,entry.local+30,nl))!=="AndroidManifest.xml"||start+entry.compressed>offset)fail("APK: неверная запись манифеста");
  let data=apk.slice(start,start+entry.compressed);
  if(entry.method===8)data=await inflateManifest(data,entry.size);
  if(data.size!==entry.size||await crc(data)!==entry.crc)fail("APK: повреждённый манифест");
  return data;
}
const ANDROID="http://schemas.android.com/apk/res/android";
export function parseManifest(input){
  const a=input instanceof Uint8Array?input:new Uint8Array(input),v=dv(a);
  const u16=i=>v.getUint16(i,true),u32=i=>v.getUint32(i,true);
  if(a.length<8||u16(0)!==3||u16(2)!==8||u32(4)!==a.length)fail("APK: манифест не является Android binary XML");
  let strings=null;
  for(let p=8;p<a.length;){
    if(p+8>a.length)fail("APK: обрыв binary XML");
    const type=u16(p),header=u16(p+2),size=u32(p+4),end=p+size;
    if(header<8||size<header||end>a.length)fail("APK: неверный XML chunk");
    if(type===1){
      if(header<28)fail("APK: неверный string pool");
      const count=u32(p+8),styleCount=u32(p+12),utf8=Boolean(u32(p+16)&256),start=p+u32(p+20),styles=u32(p+24),limit=styles?p+styles:end;
      if(count>200000||p+header+4*(count+styleCount)>start||start>limit||limit>end)fail("APK: повреждённый string pool");
      const len8=i=>{if(i>=limit)fail("APK: XML string overflow");const n=a[i++];if(n&128){if(i>=limit)fail("APK: XML string overflow");return [((n&127)<<8)|a[i],i+1]}return[n,i]};
      const len16=i=>{if(i+2>limit)fail("APK: XML string overflow");const n=u16(i);if(n&32768){if(i+4>limit)fail("APK: XML string overflow");return [((n&32767)*65536)+u16(i+2),i+4]}return[n,i+2]};
      const poolOffset=p;
      strings=id=>{
        if(id===0xffffffff)return null;
        if(id>=count)fail("APK: XML string index");
        let i=start+u32(poolOffset+header+4*id),n;
        if(i<start||i>=limit)fail("APK: XML string offset");
        if(utf8){[,i]=len8(i);[n,i]=len8(i);if(i+n>=limit||a[i+n]!==0)fail("APK: XML string overflow");return dec.decode(a.subarray(i,i+n))}
        [n,i]=len16(i);if(i+n*2+2>limit||u16(i+n*2)!==0)fail("APK: XML string overflow");return new TextDecoder("utf-16le").decode(a.subarray(i,i+n*2));
      };
    }else if(type===0x0102){
      if(!strings||header!==16||p+36>end||strings(u32(p+20))!=="manifest")fail("APK: нет корневого manifest");
      const ext=p+16,first=ext+u16(ext+8),stride=u16(ext+10),count=u16(ext+12);
      if(stride<20||first<ext+20||first+count*stride>end)fail("APK: неверные XML атрибуты");
      let packageName=null,split="",versionCode=null,major=0;
      for(let j=0;j<count;j++){
        const i=first+j*stride,ns=strings(u32(i)),name=strings(u32(i+4)),raw=strings(u32(i+8)),type=a[i+15],data=u32(i+16);
        const val=raw??(type===3?strings(data):data);
        if(ns===null&&name==="package")packageName=val;
        if(ns===null&&name==="split")split=val;
        if(ns===ANDROID&&name==="versionCode")versionCode=Number(val);
        if(ns===ANDROID&&name==="versionCodeMajor")major=Number(val);
      }
      const version=major*4294967296+versionCode;
      if(typeof packageName!=="string"||!/^([A-Za-z][A-Za-z0-9_]*\.)+[A-Za-z][A-Za-z0-9_]*$/.test(packageName)||typeof split!=="string"||split&&!/^[A-Za-z0-9_.-]{1,128}$/.test(split)||!Number.isSafeInteger(versionCode)||versionCode<=0||!Number.isSafeInteger(version)||major<0)fail("APK: не подтверждены package/version/split");
      return {packageName,split,versionCode:version};
    }
    p=end;
  }
  fail("APK: не найден manifest");
}
export async function inspectApk(blob){return parseManifest(await (await manifestBlob(blob)).arrayBuffer())}
function put(v,i,n,len=4){if(len===2)v.setUint16(i,n,true);else v.setUint32(i,n,true)}
export async function storedZip(files,{signal,onProgress=()=>{}}={}){
  const parts=[],central=[];let offset=0,cdSize=0;
  if(!files.length||files.length>MAX_FILES+1)fail("Некорректное число файлов");
  const seen=new Set();
  for(let i=0;i<files.length;i++){
    signal?.throwIfAborted();
    const {name,blob}=files[i],n=enc.encode(name);
    if(!/^[A-Za-z0-9._-]{1,220}$/.test(name)||seen.has(name)||blob.size>MAX_APKS_BYTES||offset+blob.size>MAX_APKS_BYTES+65536)fail("Неподдерживаемый размер или имя файла");
    seen.add(name);
    const sum=await crc(blob,signal),local=new Uint8Array(30+n.length),lv=dv(local),c=new Uint8Array(46+n.length),cv=dv(c);
    put(lv,0,0x04034b50);put(lv,4,20,2);put(lv,14,sum);put(lv,18,blob.size);put(lv,22,blob.size);put(lv,26,n.length,2);local.set(n,30);
    put(cv,0,0x02014b50);put(cv,4,20,2);put(cv,6,20,2);put(cv,16,sum);put(cv,20,blob.size);put(cv,24,blob.size);put(cv,28,n.length,2);put(cv,42,offset);c.set(n,46);
    parts.push(local,blob);central.push(c);offset+=local.length+blob.size;cdSize+=c.length;onProgress(i+1,files.length);
  }
  const end=new Uint8Array(22),ev=dv(end);put(ev,0,0x06054b50);put(ev,8,files.length,2);put(ev,10,files.length,2);put(ev,12,cdSize);put(ev,16,offset);
  return new Blob([...parts,...central,end],{type:"application/zip"});
}
export async function buildApks(blobs,app,{expectedSizes=null,signal,onProgress}={}){
  if(!Array.isArray(blobs)||blobs.length<2||blobs.length>MAX_FILES||blobs.reduce((s,b)=>s+b.size,0)>MAX_APKS_BYTES)fail("APKS: максимум 32 APK и 512 МиБ; для больших наборов используйте CLI");
  if(expectedSizes&&expectedSizes.every(n=>Number.isSafeInteger(n)&&n>0)){
    const expected=[...expectedSizes].sort((a,b)=>a-b),actual=blobs.map(b=>b.size).sort((a,b)=>a-b);
    if(expected.length!==actual.length||expected.some((n,i)=>n!==actual[i]))fail("APKS: размеры файлов не совпали с выдачей магазина");
  }
  const files=[],names=new Set();let base=0,version=null;
  for(const blob of blobs){
    signal?.throwIfAborted();
    const m=await inspectApk(blob);
    if(m.packageName!==app.packageName||(app.versionCode&&m.versionCode!==Number(app.versionCode))||(version!==null&&version!==m.versionCode))fail("APKS: пакет или версия файлов различаются");
    version=m.versionCode;if(!m.split)base++;
    const name=m.split?m.split+".apk":"base.apk";
    if(names.has(name))fail("APKS: повторный split или альтернативный base APK");
    names.add(name);files.push({name,blob});
  }
  if(base!==1)fail("APKS: требуется один base APK и совместимые splits");
  files.sort((a,b)=>a.name==="base.apk"?-1:b.name==="base.apk"?1:a.name.localeCompare(b.name));
  files.push({name:"meta.sai_v1.json",blob:new Blob([JSON.stringify({label:app.appName||app.packageName,version_name:app.versionName||"",version_code:version},null,2)])});
  return storedZip(files,{signal,onProgress});
}
export function trustedRuStoreCdn(value){
  try{const u=new URL(value);return u.protocol==="https:"&&!u.port&&!u.username&&!u.password&&["static.rustore.ru","cdn.rustore.ru"].includes(u.hostname)}catch{return false}
}
export async function readApkResponse(response,expectedSize,signal){
  if(!response.ok||!response.body){const e=new Error("APK HTTP "+response.status);e.status=response.status;throw e}
  if(!Number.isSafeInteger(expectedSize)||expectedSize<=0||expectedSize>MAX_APKS_BYTES)fail("Не подтверждён размер APK; используйте CLI");
  const reader=response.body.getReader(),chunks=[];let size=0;
  try{
    while(true){signal?.throwIfAborted();const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>expectedSize)fail("Размер APK превышает выдачу RuStore");chunks.push(value)}
  }finally{void reader.cancel().catch(()=>{});reader.releaseLock()}
  if(size!==expectedSize)fail("APK загружен не полностью");
  return new Blob(chunks,{type:"application/vnd.android.package-archive"});
}
