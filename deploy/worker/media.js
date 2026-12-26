// Media adapter: authenticated uploads use CloudFlare-ImgBed when IMGBED_ORIGIN
// and IMGBED_TOKEN are configured as Worker vars/secrets. Optional legacy
// backends: R2 (MEDIA_R2), or private Hugging Face (HF_TOKEN, HF_DATASET,
// MEDIA_ORIGIN). Without any storage backend, uploads return 503.
const HF_ORIGIN = "https://huggingface.co";
const MAX_FILE_BYTES = 100 * 1024 * 1024;
const MAX_REQUEST_BYTES = MAX_FILE_BYTES + 64 * 1024;

function json(data, status = 200, headers = {}) {
  return Response.json(data, { status, headers: { "Cache-Control": "no-store", ...headers } });
}

const ADMIN_COOKIE = "git_admin";
const ADMIN_TTL_MS = 14 * 24 * 60 * 60 * 1000;
function cookieValue(request) {
  for (const part of (request.headers.get("Cookie") || "").split(";")) {
    const [name, ...value] = part.trim().split("=");
    if (name === ADMIN_COOKIE) return value.join("=");
  }
  return "";
}
function b64urlBytes(text) {
  try { return Uint8Array.from(atob(text.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((text.length + 3) % 4)), c => c.charCodeAt(0)); }
  catch (_) { return null; }
}
function constantTimeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let difference = 0;
  for (let i = 0; i < a.length; i++) difference |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return difference === 0;
}
async function authenticatedAdmin(request, env) {
  const secret = typeof env?.ADMIN_SESSION_SECRET === "string" ? env.ADMIN_SESSION_SECRET : "";
  if (!secret) return false;
  const token = cookieValue(request), split = token.lastIndexOf(".");
  if (split < 1) return false;
  const payload = token.slice(0, split), signature = token.slice(split + 1);
  try {
    const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    const expectedBytes = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payload)));
    const expectedUrlSafe = btoa(String.fromCharCode(...expectedBytes)).split("+").join("-").split("/").join("_").replace(/=+$/g, "");
    if (!constantTimeEqual(signature, expectedUrlSafe)) return false;
    const bytes = b64urlBytes(payload);
    if (!bytes) return false;
    const data = JSON.parse(new TextDecoder().decode(bytes));
    return ["boy", "girl"].includes(data.role) && Number.isInteger(data.exp) && data.exp > Date.now() && data.exp <= Date.now() + ADMIN_TTL_MS + 60_000;
  } catch (_) { return false; }
}
function sameOrigin(request) {
  const origin = request.headers.get("Origin");
  if (!origin) return true;
  try { return new URL(origin).origin === new URL(request.url).origin; }
  catch (_) { return false; }
}

const ALLOWED_UPLOAD_FOLDERS = new Set(["Love/XiangCe", "Love/QingDan", "Love/DianDi", "Love/GuiJi"]);
function sanitizeFolder(input) {
  let folder = String(input || "").trim();
  if (folder.startsWith("/")) folder = folder.slice(1);
  folder = folder.replace(/\\/g, "/");
  return ALLOWED_UPLOAD_FOLDERS.has(folder) ? folder : "";
}
function sanitizeFileName(input) {
  if (typeof input !== "string") return "";
  const name = input.split(/[\\/]/).pop().replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 180);
  return !name || name === "." || name === ".." ? "" : name;
}

const ALLOWED_IMAGE_TYPES = new Set(["image/webp", "image/jpeg", "image/png"]);
function sniffImageType(bytes) {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return "image/png";
  if (bytes.length >= 12 && String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]) === "RIFF"
    && String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11]) === "WEBP") return "image/webp";
  return "";
}

class MediaUploadError extends Error {
  constructor(message, status = 502, code = "media_upload_failed") {
    super(message);
    this.name = "MediaUploadError";
    this.status = status;
    this.code = code;
  }
}

function isLoopbackHost(hostname) {
  return ["localhost", "127.0.0.1", "[::1]"].includes(String(hostname || "").toLowerCase());
}

// IMGBED_ORIGIN is the site origin only (for example https://img.example.com).
// Do not include /upload, /file or credentials in the configured value.
function normalizeImgBedOrigin(value) {
  const text = String(value || "").trim();
  if (!text) return "";
  let url;
  try { url = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`); } catch (_) { return ""; }
  if (url.username || url.password || url.search || url.hash || url.pathname !== "/") return "";
  if (url.protocol !== "https:" && !(url.protocol === "http:" && isLoopbackHost(url.hostname))) return "";
  return url.origin;
}

function extractImgBedSrc(value, depth = 0) {
  if (!value || typeof value !== "object" || depth > 4) return "";
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = extractImgBedSrc(item, depth + 1);
      if (found) return found;
    }
    return "";
  }
  if (typeof value.src === "string" && value.src.trim()) return value.src.trim();
  for (const key of ["data", "result", "files", "file"]) {
    if (key in value) {
      const found = extractImgBedSrc(value[key], depth + 1);
      if (found) return found;
    }
  }
  return "";
}

// Upload through the configured CloudFlare-ImgBed Worker. The upload token is
// sent only to that Worker as a Bearer credential; it is never returned to the
// browser or written into content records. ImgBed owns its own KV/D1 metadata.
async function uploadToImgBed(file, originalName, folder, storageName, type, env, cors) {
  const origin = normalizeImgBedOrigin(env.IMGBED_ORIGIN);
  const token = String(env.IMGBED_TOKEN || "").trim();
  if (!origin || !token) throw new MediaUploadError("ImgBed media storage is not configured", 503, "storage_not_configured");
  const endpoint = new URL("/upload", origin + "/");
  endpoint.searchParams.set("returnFormat", "full");
  endpoint.searchParams.set("responseFormat", "object");
  if (folder) endpoint.searchParams.set("uploadFolder", folder);
  const uploadForm = new FormData();
  uploadForm.append("file", file, storageName);
  let response;
  try {
    response = await fetch(endpoint.href, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
      body: uploadForm,
    });
  } catch (error) {
    const reason = String(error?.message || error).slice(0, 160);
    console.error("imgbed upload network failure", reason);
    throw new MediaUploadError("图床服务暂时无法连接，请检查图床域名或稍后重试", 502, "storage_unavailable");
  }
  const rawBody = await response.text().catch(() => "");
  if (!response.ok) {
    console.error("imgbed upload rejection", response.status, rawBody.slice(0, 240));
    throw new MediaUploadError(`图床拒绝上传（HTTP ${response.status}），请检查上传 Token 的 upload 权限`, 502, "storage_rejected");
  }
  let payload = null;
  try { if (rawBody) payload = JSON.parse(rawBody); } catch (_) { payload = null; }
  const src = extractImgBedSrc(payload);
  if (!src) throw new MediaUploadError("图床返回内容缺少文件地址", 502, "storage_invalid_response");
  let url;
  try { url = new URL(src, origin + "/"); } catch (_) { url = null; }
  if (!url || url.username || url.password || !(url.protocol === "https:" || (url.protocol === "http:" && isLoopbackHost(url.hostname)))) {
    throw new MediaUploadError("图床返回的文件地址无效", 502, "storage_invalid_response");
  }
  return json({ success: true, data: { url: url.href, pathname: url.pathname, name: originalName, type } }, 201, cors);
}

function bytesToBase64(bytes) {
  let binary = "";
  const step = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += step) {
    binary += String.fromCharCode(...bytes.subarray(offset, Math.min(bytes.length, offset + step)));
  }
  return btoa(binary);
}

async function sha256Hex(buffer) {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", buffer));
  return Array.from(digest, b => b.toString(16).padStart(2, "0")).join("");
}

function datasetPath(repo) {
  return `datasets/${repo.split("/").map(encodeURIComponent).join("/")}`;
}

async function hfRequest(step, url, init, expected = null) {
  let response;
  try {
    response = await fetch(url, init);
  } catch (error) {
    const reason = String(error?.message || error).slice(0, 160);
    console.error("media storage network failure", step, reason);
    throw new MediaUploadError(`Media storage unavailable during ${step} (${reason})`, 502, "storage_unavailable");
  }
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    console.error("media storage rejection", step, response.status, detail.slice(0, 240));
    throw new MediaUploadError(`Media storage rejected ${step} [${response.status}]`, 502, "storage_rejected");
  }
  if (expected === "json") {
    try { return await response.json(); }
    catch (_) { throw new MediaUploadError(`Media storage returned an invalid ${step} response`, 502, "storage_invalid_response"); }
  }
  return response;
}

async function uploadLfsBytes(action, buffer, bytes, oid) {
  if (!action || typeof action.href !== "string" || !/^https:\/\//i.test(action.href)) {
    throw new MediaUploadError("Media storage did not provide a valid upload URL", 502, "storage_invalid_response");
  }
  const headers = action.header && typeof action.header === "object" ? action.header : {};
  const chunkSize = Number(headers.chunk_size || 0);
  if (chunkSize > 0) {
    // Storage currently labels parts with zero-padded keys (00001, 00002, ...).
    // Keep the original key for URL lookup and use its integer value for the
    // byte range and completion manifest.
    const partKeys = Object.keys(headers).filter(k => /^[0-9]+$/.test(k)).sort((a, b) => Number(a) - Number(b));
    if (!partKeys.length) throw new MediaUploadError("Media storage did not provide upload parts", 502, "storage_invalid_response");
    const completeParts = [];
    for (const partKey of partKeys) {
      const partNumber = parseInt(partKey, 10);
      const start = (partNumber - 1) * chunkSize, end = Math.min(start + chunkSize, bytes.length);
      const partUrl = headers[partKey];
      if (typeof partUrl !== "string") throw new MediaUploadError("Media storage returned an invalid part URL", 502, "storage_invalid_response");
      const response = await hfRequest("part upload", partUrl, { method: "PUT", body: bytes.subarray(start, end) });
      const etag = response.headers.get("ETag");
      if (!etag) throw new MediaUploadError("Media storage did not return a part checksum", 502, "storage_invalid_response");
      completeParts.push({ partNumber, etag });
    }
    await hfRequest("multipart completion", action.href, {
      method: "POST",
      headers: { Accept: "application/vnd.git-lfs+json", "Content-Type": "application/vnd.git-lfs+json" },
      body: JSON.stringify({ oid, parts: completeParts }),
    });
    return;
  }
  await hfRequest("file transfer", action.href, { method: "PUT", headers, body: buffer });
}

async function registerPublicMedia(env, filePath, metadata) {
  if (!env?.IMGBED_KV || typeof env.IMGBED_KV.put !== "function") {
    // A plain Hugging Face dataset does not need a private catalog. Only bind
    // IMGBED_KV if your own file gateway reads these metadata records.
    return;
  }
  try {
    // The image host resolves /file/<id> through this record. Its value is not
    // used for Hugging Face files; the metadata tells the proxy which private
    // dataset object to stream and which content type to return.
    await env.IMGBED_KV.put(filePath, "", { metadata });
  } catch (error) {
    console.error("media catalog write failed", String(error?.message || error).slice(0, 160));
    throw new MediaUploadError("Media catalog unavailable", 502, "catalog_unavailable");
  }
}

async function handleBasicUpload(request, env, cors) {
  const declaredSize = Number(request.headers.get("Content-Length") || 0);
  if (declaredSize > MAX_REQUEST_BYTES) return json({ error: "Upload exceeds 100 MB limit" }, 413, cors);
  if (!/^multipart\/form-data\b/i.test(request.headers.get("Content-Type") || "")) return json({ error: "Expected multipart/form-data" }, 415, cors);
  let form;
  try { form = await request.formData(); }
  catch (_) { return json({ error: "Invalid multipart upload" }, 400, cors); }
  const file = form.get("file");
  if (!file || typeof file.arrayBuffer !== "function" || typeof file.name !== "string") return json({ error: "Missing file field" }, 400, cors);
  if (file.size < 1) return json({ error: "File is empty" }, 400, cors);
  if (file.size > MAX_FILE_BYTES) return json({ error: "Upload exceeds 100 MB limit" }, 413, cors);
  const originalName = sanitizeFileName(file.name);
  if (!originalName) return json({ error: "Invalid file name" }, 400, cors);
  const type = String(file.type || "").split(";")[0].trim().toLowerCase();
  if (!type || !(type.startsWith("image/") || type.startsWith("video/"))) {
    return json({ error: "Only raster images and videos are supported" }, 415, cors);
  }
  if (type.startsWith("image/")) {
    if (!ALLOWED_IMAGE_TYPES.has(type)) return json({ error: "Only WebP, JPEG or PNG images are supported" }, 415, cors);
    let head = new Uint8Array(0);
    try { head = new Uint8Array(await file.slice(0, 16).arrayBuffer()); } catch (_) { head = new Uint8Array(0); }
    const sniffed = sniffImageType(head);
    if (sniffed && sniffed !== type) return json({ error: "Image content does not match its declared type" }, 415, cors);
    if (!sniffed) return json({ error: "Only WebP, JPEG or PNG images are supported" }, 415, cors);
  }

  const folder = sanitizeFolder(form.get("folder"));
  const extension = (originalName.match(/\.[A-Za-z0-9]{1,8}$/) || [""])[0].toLowerCase();
  // Generated ASCII names avoid path traversal and make public /file URLs safe.
  const storageName = `${Date.now()}_${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}${extension}`;
  const filePath = folder ? `${folder}/${storageName}` : storageName;

  // An explicitly configured ImgBed Worker is the preferred upload backend.
  // R2 and the old Hugging Face adapter remain opt-in fallbacks for older kits.
  const imgbedOrigin = normalizeImgBedOrigin(env.IMGBED_ORIGIN);
  const imgbedToken = String(env.IMGBED_TOKEN || "").trim();
  if (imgbedOrigin || imgbedToken) {
    if (!imgbedOrigin || !imgbedToken) throw new MediaUploadError("ImgBed media storage is not configured", 503, "storage_not_configured");
    return uploadToImgBed(file, originalName, folder, storageName, type, env, cors);
  }

  const r2 = env.MEDIA_R2 && typeof env.MEDIA_R2.put === "function" ? env.MEDIA_R2 : null;
  const token = String(env.HF_TOKEN || "").trim();
  const repo = String(env.HF_DATASET || env.HF_REPO || "").trim();
  if (!r2) {
    if (!token) throw new MediaUploadError("Media storage is not configured", 503, "storage_not_configured");
    if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo)) throw new MediaUploadError("Media storage is not configured", 503, "storage_not_configured");
    const configuredOrigin = String(env.MEDIA_ORIGIN || "").trim().replace(/\/+$/, "");
    if (!/^https?:\/\/[^/\s]+\.+/i.test(configuredOrigin)) {
      throw new MediaUploadError("Media origin is not configured", 503, "storage_not_configured");
    }
  }
  const dataset = r2 ? "" : datasetPath(repo);

  let buffer;
  try { buffer = await file.arrayBuffer(); }
  catch (_) { throw new MediaUploadError("Could not read the uploaded file", 400, "invalid_upload"); }
  const bytes = new Uint8Array(buffer);
  if (r2) {
    try {
      await r2.put(filePath, bytes, { httpMetadata: { contentType: type, cacheControl: "public, max-age=31536000, immutable" } });
    } catch (error) {
      console.error("media storage write failed", String(error?.message || error).slice(0, 180));
      throw new MediaUploadError("Media storage unavailable", 502, "storage_unavailable");
    }
    const encoded = filePath.split("/").map(encodeURIComponent).join("/");
    const configuredOrigin = String(env.MEDIA_ORIGIN || "").trim().replace(/\/+$/, "");
    const url = /^https:\/\/[^/\s]+$/i.test(configuredOrigin) ? `${configuredOrigin}/media/r2/${encoded}` : new URL(`/media/r2/${encoded}`, request.url).href;
    return json({ success: true, data: { url, pathname: new URL(url).pathname, name: originalName, type } }, 201, cors);
  }
  let oid = String(request.headers.get("X-File-SHA256") || "").toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(oid)) oid = await sha256Hex(buffer);
  if (bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b) {
    return json({ error: "Archives and documents cannot be uploaded as media" }, 415, cors);
  }

  const authHeaders = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };
  const sample = bytesToBase64(bytes.subarray(0, Math.min(512, bytes.length)));
  const preupload = await hfRequest("metadata check", `${HF_ORIGIN}/api/${dataset}/preupload/main`, {
    method: "POST", headers: authHeaders, body: JSON.stringify({ files: [{ path: filePath, size: bytes.length, sample }] }),
  }, "json");
  const info = preupload && Array.isArray(preupload.files) ? preupload.files[0] : null;
  if (!info || (info.uploadMode !== "lfs" && info.uploadMode !== "regular")) {
    throw new MediaUploadError("Media storage did not recognize the upload", 502, "storage_invalid_response");
  }

  if (info.uploadMode === "lfs") {
    const batch = await hfRequest("upload preparation", `${HF_ORIGIN}/${dataset}.git/info/lfs/objects/batch`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.git-lfs+json", "Content-Type": "application/vnd.git-lfs+json" },
      body: JSON.stringify({ operation: "upload", transfers: ["basic", "multipart"], hash_algo: "sha_256", ref: { name: "main" }, objects: [{ oid, size: bytes.length }] }),
    }, "json");
    const object = batch && Array.isArray(batch.objects) ? batch.objects[0] : null;
    if (!object) throw new MediaUploadError("Media storage did not return an upload object", 502, "storage_invalid_response");
    if (object.error) throw new MediaUploadError("Media storage could not prepare this file", 502, "storage_rejected");
    if (object.actions && object.actions.upload) await uploadLfsBytes(object.actions.upload, buffer, bytes, oid);
    const commitBody = [
      JSON.stringify({ key: "header", value: { summary: `Upload ${originalName}` } }),
      JSON.stringify({ key: "lfsFile", value: { path: filePath, algo: "sha256", size: bytes.length, oid } }),
    ].join("\n");
    await hfRequest("commit", `${HF_ORIGIN}/api/${dataset}/commit/main`, {
      method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/x-ndjson" }, body: commitBody,
    }, "json");
  } else {
    if (bytes.length > 12 * 1024 * 1024) throw new MediaUploadError("Media storage requires a file that is too large for direct commit", 413, "file_too_large");
    const commitBody = [
      JSON.stringify({ key: "header", value: { summary: `Upload ${originalName}` } }),
      JSON.stringify({ key: "file", value: { path: filePath, content: bytesToBase64(bytes), encoding: "base64" } }),
    ].join("\n");
    await hfRequest("commit", `${HF_ORIGIN}/api/${dataset}/commit/main`, {
      method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/x-ndjson" }, body: commitBody,
    }, "json");
  }

  await registerPublicMedia(env, filePath, {
    FileName: originalName,
    FileType: type,
    FileSize: (bytes.length / (1024 * 1024)).toFixed(2),
    FileSizeBytes: bytes.length,
    UploadIP: request.headers.get("CF-Connecting-IP") || "",
    UploadAddress: "未知",
    ListType: "None",
    TimeStamp: Date.now(),
    Label: "None",
    Directory: folder ? `${folder}/` : "",
    Tags: [],
    Channel: "HuggingFace",
    ChannelName: env.HF_CHANNEL_NAME || "渠道3",
    HfRepo: repo,
    HfIsPrivate: true,
    HfFilePath: filePath,
  });
  const mediaOrigin = String(env.MEDIA_ORIGIN || "").trim().replace(/\/+$/, "");
  const url = `${mediaOrigin}/file/${filePath.split("/").map(encodeURIComponent).join("/")}`;
  return json({ success: true, data: { url, pathname: new URL(url).pathname, name: originalName, type } }, 201, cors);
}

async function serveR2Media(request, env, encodedPath) {
  if (!["GET", "HEAD"].includes(request.method)) return json({ error: "Method not allowed" }, 405, { Allow: "GET, HEAD" });
  if (!env.MEDIA_R2) return json({ error: "Not found" }, 404);
  let key;
  try {
    key = encodedPath.split("/").map(decodeURIComponent).join("/");
  } catch (_) { return json({ error: "Invalid media path" }, 400); }
  const segments = key.split("/");
  if (!key || key.length > 512 || key.startsWith("/") || key.includes("\\") || segments.some(s => !s || s === "." || s === "..") || /[\u0000-\u001f\u007f]/.test(key)) {
    return json({ error: "Invalid media path" }, 400);
  }
  const headers = new Headers();
  if (request.method === "GET" && request.headers.has("Range")) headers.set("Range", request.headers.get("Range"));
  let object;
  try {
    object = request.method === "HEAD" ? await env.MEDIA_R2.head(key) : await env.MEDIA_R2.get(key, headers.has("Range") ? { range: headers } : undefined);
  } catch (_) {
    return json({ error: "Invalid media range" }, 416);
  }
  if (!object) return json({ error: "Not found" }, 404);
  const size = Number(object.size || 0);
  const out = new Headers({
    "Content-Type": (object.httpMetadata && object.httpMetadata.contentType) || "application/octet-stream",
    "Accept-Ranges": "bytes",
    "Cache-Control": "public, max-age=31536000, immutable",
    "ETag": object.httpEtag || "",
    "X-Content-Type-Options": "nosniff",
  });
  if (object.httpMetadata && object.httpMetadata.contentDisposition) out.set("Content-Disposition", object.httpMetadata.contentDisposition);
  if (object.range && typeof object.range.offset === "number") {
    const start = object.range.offset;
    const length = typeof object.range.length === "number" ? object.range.length : Math.max(0, size - start);
    out.set("Content-Range", `bytes ${start}-${start + length - 1}/${size}`);
    out.set("Content-Length", String(length));
    return new Response(request.method === "HEAD" ? null : object.body, { status: 206, headers: out });
  }
  out.set("Content-Length", String(size));
  return new Response(request.method === "HEAD" ? null : object.body, { status: 200, headers: out });
}

/** Authenticated, same-origin upload adapter: ImgBed first, optional legacy R2/HF fallbacks. */
export async function handleMediaUpload(request, env) {
  const url = new URL(request.url);
  if (url.pathname.startsWith("/media/r2/")) return serveR2Media(request, env, url.pathname.slice("/media/r2/".length));
  if (url.pathname !== "/api/media/upload") return null;
  const cors = { "Access-Control-Allow-Origin": new URL(request.url).origin, Vary: "Origin" };
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: { ...cors, "Access-Control-Allow-Methods": "POST, OPTIONS", "Access-Control-Allow-Headers": "Authorization, Content-Type, X-File-SHA256", "Access-Control-Max-Age": "86400" } });
  if (request.method !== "POST") return json({ error: "Method not allowed" }, 405, { ...cors, Allow: "POST, OPTIONS" });
  if (!sameOrigin(request)) return json({ error: "Cross-origin request denied" }, 403, cors);
  if (!await authenticatedAdmin(request, env)) return json({ error: "Unauthorized" }, 401, cors);
  try { return await handleBasicUpload(request, env, cors); }
  catch (error) {
    if (!(error instanceof MediaUploadError)) throw error;
    console.error("media upload failure", error.code, error.message);
    return json({ error: error.message, code: error.code }, error.status, cors);
  }
}
