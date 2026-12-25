const RUSTORE_ORIGIN = "https://backapi.rustore.ru";
const FALLBACK_VERSION_CODE = "110802";
const ALLOWED_CORS_ORIGINS = new Set([
  "https://basil-as.github.io",
  "http://localhost:8080", "http://localhost:8000",
  "http://127.0.0.1:8080", "http://127.0.0.1:8000"
]);

const ALLOWED_PATHS = [
  /^\/rustore-info\/new-version$/,
  /^\/applicationData\/apps$/,
  /^\/search\/suggest$/,
  /^\/applicationData\/overallInfo\/[A-Za-z0-9._-]+$/,
  /^\/applicationData\/allAppVersionWhatsNew\/\d+$/,
  /^\/applicationData\/(?:v2\/)?download-link$/,
  /^\/comment\/comment$/
];

function corsHeaders(request) {
  const origin = request.headers.get("Origin") || "";
  if (!origin || (!ALLOWED_CORS_ORIGINS.has(origin) && origin !== new URL(request.url).origin)) return null;
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
    "Access-Control-Allow-Headers": "Accept,Content-Type,ruStoreVerCode",
    "Access-Control-Max-Age": "86400",
    "Vary": "Origin"
  };
}

function applyCors(headers, cors) {
  if (!cors) return;
  Object.entries(cors).forEach(([key, value]) => headers.set(key, value));
}

function jsonError(message, status, cors = null) {
  const headers = new Headers({
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff"
  });
  applyCors(headers, cors);
  return new Response(JSON.stringify({ code: "ERROR", message }), { status, headers });
}

// Restricted binary fallback for a *specific* part of a current public
// RuStore split delivery. Never accept a caller-supplied upstream URL.
const MAX_PART_BYTES=512*1024*1024;
function trustedPartUrl(value){
  try{const u=new URL(value);return u.protocol==="https:"&&!u.username&&!u.password&&!u.port&&["static.rustore.ru","cdn.rustore.ru"].includes(u.hostname)}catch{return false}
}
async function relaySplitPart(request,incoming,cors){
  const origin=request.headers.get("Origin")||"";
  if((origin&&!cors)||request.method!=="GET")return jsonError("Origin or method not allowed",403,cors);
  const pkg=incoming.searchParams.get("package")||"",version=Number(incoming.searchParams.get("versionCode")),size=Number(incoming.searchParams.get("size")),hash=incoming.searchParams.get("hash")||"";
  const rawName=String(incoming.searchParams.get("name")||"").trim();
  const safeFile=rawName?rawName.replace(/[^A-Za-z0-9._-]/g,"_").slice(0,160):"";
  if(!/^([A-Za-z][A-Za-z0-9_]*\.)+[A-Za-z][A-Za-z0-9_]*$/.test(pkg)||pkg.length>255||!Number.isSafeInteger(version)||version<=0||!Number.isSafeInteger(size)||size<=0||size>MAX_PART_BYTES||!/^[A-Za-z0-9+/_=-]{8,128}$/.test(hash))return jsonError("Invalid split identity",400,cors);
  try{
    const headers={Accept:"application/json",ruStoreVerCode:FALLBACK_VERSION_CODE};
    const get=async(path,body)=>{
      const r=await fetch(RUSTORE_ORIGIN+path,{method:body?"POST":"GET",headers:{...headers,...(body?{"Content-Type":"application/json"}:{})},body:body?JSON.stringify(body):undefined,redirect:"manual",signal:AbortSignal.timeout(15000)});
      if(r.status>=300&&r.status<400){void r.body?.cancel().catch(()=>{});throw new Error("Unexpected RuStore redirect")}
      if(!r.ok){const e=new Error("RuStore API HTTP "+r.status);e.status=r.status;void r.body?.cancel().catch(()=>{});throw e}
      const d=await r.json();if(d?.code!=="OK"||!d.body)throw new Error("RuStore did not confirm delivery");
      return d.body;
    };
    const app=await get("/applicationData/overallInfo/"+encodeURIComponent(pkg));
    if(app.packageName!==pkg||!app.appId||app.versionCode&&Number(app.versionCode)!==version)return jsonError("App version or identity changed",409,cors);
    const d=await get("/applicationData/v2/download-link",{appId:app.appId,firstInstall:true,mobileServices:["GMS","HMS"],supportedAbis:["arm64-v8a","armeabi-v7a","x86_64","x86"],screenDensity:640,supportedLocales:["ru_RU","en_US"],sdkVersion:35,withoutSplits:false,signatureFingerprint:null});
    const rows=d.downloadUrls;
    if(Number(d.versionCode)!==version||!Array.isArray(rows)||rows.length<1||rows.length>32||rows.some(f=>!trustedPartUrl(f?.url)||!Number.isSafeInteger(Number(f.size))||Number(f.size)<=0)||rows.reduce((n,f)=>n+Number(f.size),0)>MAX_PART_BYTES)return jsonError("Split delivery changed or exceeds browser limit",409,cors);
    const matches=rows.filter(f=>String(f.hash??f.sha256??"")===hash&&Number(f.size)===size);
    if(matches.length!==1)return jsonError("Split identity no longer matches",409,cors);
    let url=matches[0].url,upstream;
    const signal=AbortSignal.timeout(600000);
    for(let i=0;i<5;i++){
      if(!trustedPartUrl(url))return jsonError("Unexpected RuStore CDN",502,cors);
      upstream=await fetch(url,{headers:{Accept:"application/vnd.android.package-archive"},redirect:"manual",signal});
      if(![301,302,303,307,308].includes(upstream.status))break;
      const location=upstream.headers.get("location");void upstream.body?.cancel().catch(()=>{});
      if(!location||i===4)return jsonError("CDN redirect failed",502,cors);
      url=new URL(location,url).href;
    }
    if(!upstream?.ok||upstream.status!==200||!upstream.body){void upstream?.body?.cancel().catch(()=>{});return jsonError("RuStore CDN unavailable",upstream?.status>=400&&upstream.status<500?upstream.status:502,cors)}
    const length=upstream.headers.get("content-length");
    if(length&&Number(length)!==size){void upstream.body.cancel().catch(()=>{});return jsonError("CDN size mismatch",409,cors)}
    let count=0;
    const stream=upstream.body.pipeThrough(new TransformStream({transform(chunk,controller){count+=chunk.byteLength;if(count>size)throw new Error("CDN size mismatch");controller.enqueue(chunk)},flush(){if(count!==size)throw new Error("Incomplete APK")}}));
    const respHeaders={"Content-Type":"application/vnd.android.package-archive","Content-Length":String(size),"Cache-Control":"no-store","X-Content-Type-Options":"nosniff",...cors};
    if(safeFile&&safeFile.toLowerCase().endsWith(".apk"))respHeaders["Content-Disposition"]=`attachment; filename="${safeFile}"`;
    return new Response(stream,{headers:respHeaders});
  }catch(e){return jsonError("RuStore split delivery unavailable",[401,403,404,429].includes(e.status)?e.status:502,cors)}
}
async function handleApi(request) {
  const cors = corsHeaders(request);
  const origin = request.headers.get("Origin") || "";

  if (request.method === "OPTIONS") {
    if (origin && !cors) return jsonError("Origin not allowed", 403);
    return new Response(null, { status: 204, headers: cors || {} });
  }

  if (origin && !cors && new URL(request.url).origin !== origin) {
    return jsonError("Origin not allowed", 403);
  }

  if (!["GET", "POST"].includes(request.method)) {
    return jsonError("Method not allowed", 405, cors);
  }

  const incoming = new URL(request.url);
  if(incoming.pathname==="/api/v1/apks-part")return relaySplitPart(request,incoming,cors);
  if(incoming.pathname==="/api/health"&&request.method==="GET"){const headers=new Headers({"Content-Type":"application/json","Cache-Control":"no-store"});applyCors(headers,cors);return new Response(JSON.stringify({ok:true,store:"rustore",upstreamChecked:false,splitPartFallback:true,transportRevision:"direct-first-v1",resilienceVersion:"2.3.2"}),{headers});}
  const upstreamPath = incoming.pathname.slice(4) || "/";
  if (!ALLOWED_PATHS.some(pattern => pattern.test(upstreamPath))) {
    return jsonError("Endpoint not allowed", 403, cors);
  }

  const target = new URL(`${upstreamPath}${incoming.search}`, RUSTORE_ORIGIN);
  const requestedVersion = request.headers.get("ruStoreVerCode") || "";
  const versionCode = /^\d{4,9}$/.test(requestedVersion)
    ? requestedVersion
    : FALLBACK_VERSION_CODE;

  const headers = new Headers({
    Accept: "application/json",
    ruStoreVerCode: versionCode
  });
  const contentType = request.headers.get("Content-Type");
  if (contentType) headers.set("Content-Type", contentType);

  const requestBody = request.method === "POST" ? await request.arrayBuffer() : undefined;
  const maxAttempts = request.method === "GET" || /download-link$/.test(upstreamPath) ? 2 : 1;
  let upstream;
  let timedOut = false;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    try {
      upstream = await fetch(target.toString(), {
        method: request.method,
        headers,
        body: requestBody,
        redirect: "manual",
        signal: AbortSignal.timeout(15000)
      });
      if ([502, 503, 504].includes(upstream.status) && attempt < maxAttempts - 1) {
        void upstream.body?.cancel().catch(() => {});
        await new Promise(resolve => setTimeout(resolve, 350));
        continue;
      }
      break;
    } catch (error) {
      timedOut = error?.name === "TimeoutError" || error?.name === "AbortError";
      if (attempt < maxAttempts - 1) {
        await new Promise(resolve => setTimeout(resolve, 350));
        continue;
      }
      return jsonError(timedOut ? "RuStore API timeout" : "RuStore API unavailable", timedOut ? 504 : 502, cors);
    }
  }

  if (upstream.status >= 300 && upstream.status < 400) return jsonError("Unexpected RuStore redirect", 502, cors);
  const responseHeaders = new Headers();
  responseHeaders.set(
    "Content-Type",
    upstream.headers.get("Content-Type") || "application/json; charset=utf-8"
  );
  responseHeaders.set(
    "Cache-Control",
    "no-store"
  );
  responseHeaders.set("X-Content-Type-Options", "nosniff");
  applyCors(responseHeaders, cors);

  return new Response(upstream.body, {
    status: upstream.status,
    statusText: upstream.statusText,
    headers: responseHeaders
  });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/api" || url.pathname.startsWith("/api/")) {
      return handleApi(request);
    }
    return env.ASSETS.fetch(request);
  }
};
