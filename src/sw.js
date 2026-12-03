// Service worker of cc.colombus.fun. Two jobs:
//   1. Keep what was downloaded. The disk image is read in pieces (HTTP Range), and a browser's own cache does
//      not keep such answers, so without this every visit would fetch the same 22 MB again. Here each piece is
//      stored as fixed 256 KiB chunks (the loader's own unit) and a later request is answered from them.
//   2. Work without a network after a visit: the page, its scripts and the kernel are kept too.
// Everything it touches is a GET to this site. Whatever goes wrong in here falls back to the plain network.
const VERSION = "v1";
const SHELL = `cc-shell-${VERSION}`, CHUNKS = `cc-image-${VERSION}`;
const CHUNK = 262144;
const IMAGE = /^\/img\/(cc|cpp)-[0-9a-f]+\.bin$/;      // the base image, and the C++ page's extra one
const kind = (path) => IMAGE.exec(path)?.[1];
const FIXED = /^\/(b\/[0-9a-f]+\/|vendor\/unkernel-[^/]+\/)/;      // the version is in the path: what is stored never goes stale

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil((async () => {
  for (const name of await caches.keys()) if (name.startsWith("cc-") && name !== SHELL && name !== CHUNKS) await caches.delete(name);
  await self.clients.claim();
})()));

const chunkKey = (path, i) => `${path}?chunk=${i}`;
// which chunks are stored: asked once per image, then kept in memory, so a 22 MB request does not mean 88 look-ups
const have = new Map();
async function stored(path) {
  if (!have.has(path)) {
    const cache = await caches.open(CHUNKS), set = new Set();
    for (const req of await cache.keys()) {
      const u = new URL(req.url);
      // chunks of an image that is no longer the site's are of no use to anyone
      if (u.pathname !== path) { if (kind(u.pathname) === kind(path)) await cache.delete(req); } else set.add(+u.searchParams.get("chunk"));
    }
    have.set(path, set);
  }
  return have.get(path);
}

async function image(request, url) {
  const m = /^bytes=(\d+)-(\d+)$/.exec(request.headers.get("Range") || "");
  if (!m) return fetch(request);                                   // a whole-file or open-ended request: not ours to split
  const start = +m[1], end = +m[2], path = url.pathname;
  const first = Math.floor(start / CHUNK), last = Math.floor(end / CHUNK);
  const set = await stored(path), cache = await caches.open(CHUNKS);
  let all = true;
  for (let i = first; i <= last && all; i++) all = set.has(i);
  if (all) {
    const parts = [];
    let total = 0, type = "application/octet-stream";
    for (let i = first; i <= last; i++) {
      const hit = await cache.match(chunkKey(path, i));
      if (!hit) { set.delete(i); return fromNetwork(request, path, start, end, set, cache); }      // the browser dropped it meanwhile
      total = +hit.headers.get("X-Total") || total;
      type = hit.headers.get("Content-Type") || type;
      parts.push(await hit.blob());
    }
    const body = new Blob(parts).slice(start - first * CHUNK, end + 1 - first * CHUNK);
    if (body.size === end - start + 1) {
      return new Response(body, { status: 206, statusText: "Partial Content", headers: {
        "Content-Type": type, "Content-Length": String(body.size), "Content-Range": `bytes ${start}-${end}/${total || "*"}`, "Accept-Ranges": "bytes",
        "Cross-Origin-Resource-Policy": "same-origin", "Cache-Control": "public, max-age=31536000, immutable", "X-From": "cc-chunks",
      } });
    }
  }
  return fromNetwork(request, path, start, end, set, cache);
}

// the network's answer goes to the page as it arrives; a copy is cut into chunks and stored on the side
async function fromNetwork(request, path, start, end, set, cache) {
  const response = await fetch(request);
  const range = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(response.headers.get("Content-Range") || "");
  if (response.status !== 206 || !range || +range[1] !== start || !response.body) return response;
  const total = +range[3], type = response.headers.get("Content-Type") || "application/octet-stream";
  const [toPage, toStore] = response.body.tee();
  (async () => {
    const reader = toStore.getReader();
    let at = start, buf = [], bufLen = 0;       // `at`: the offset of the first byte in buf
    const put = async (bytes, i) => {
      await cache.put(chunkKey(path, i), new Response(bytes, { headers: { "Content-Type": type, "X-Total": String(total) } }));
      set.add(i);
    };
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buf.push(value); bufLen += value.length;
      // a chunk is stored only whole: skip to the next boundary, then cut full chunks (the last one of the file may be short)
      for (;;) {
        const skip = (CHUNK - (at % CHUNK)) % CHUNK;
        const need = skip + Math.min(CHUNK, total - (at + skip));
        if (bufLen < need || need <= skip) break;
        const flat = new Uint8Array(bufLen);
        let o = 0;
        for (const b of buf) { flat.set(b, o); o += b.length; }
        await put(flat.slice(skip, need), (at + skip) / CHUNK);
        const rest = flat.subarray(need);
        buf = rest.length ? [rest] : []; bufLen = rest.length; at += need;
      }
    }
  })().catch(() => {});       // storage full or the download cut short: the page has its bytes, the next visit fetches again
  return new Response(toPage, { status: 206, statusText: response.statusText, headers: response.headers });
}

// kept for good once seen
async function fixed(request) {
  const cache = await caches.open(SHELL);
  const hit = await cache.match(request);
  if (hit) return hit;
  const response = await fetch(request);
  if (response.status === 200) cache.put(request, response.clone()).catch(() => {});
  return response;
}

// the page itself and the few files next to it: the network's copy when there is one, the kept copy when not
async function fresh(request) {
  const cache = await caches.open(SHELL);
  try {
    const response = await fetch(request);
    if (response.status === 200) cache.put(request, response.clone()).catch(() => {});
    return response;
  } catch (e) {
    const hit = await cache.match(request, { ignoreSearch: true });
    if (hit) return hit;
    throw e;
  }
}

self.addEventListener("fetch", (event) => {
  const request = event.request, url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin) return;
  const handler = IMAGE.test(url.pathname) ? image(request, url) : FIXED.test(url.pathname) ? fixed(request)
    : request.mode === "navigate" || /^\/(icon\.svg|licenses\.html|popout\.html|version\.json)?$/.test(url.pathname) ? fresh(request) : null;
  if (handler) event.respondWith(handler.catch(() => fetch(request)));
});

// "Keep everything for offline use": the page asks, we fetch every chunk that is missing, and report as we go
self.addEventListener("message", (event) => {
  const { type, path, size } = event.data || {};
  if (type !== "keep-all" || !IMAGE.test(path || "") || !(size > 0)) return;
  const tell = (m) => event.source && event.source.postMessage(Object.assign({ type: "keep-all" }, m));
  event.waitUntil((async () => {
    const set = await stored(path), cache = await caches.open(CHUNKS), count = Math.ceil(size / CHUNK);
    const STEP = 16;      // 4 MiB per request
    for (let i = 0; i < count; i += STEP) {
      let missing = false;
      for (let k = i; k < Math.min(i + STEP, count) && !missing; k++) missing = !set.has(k);
      if (missing) {
        const start = i * CHUNK, end = Math.min((i + STEP) * CHUNK, size) - 1;
        const response = await fromNetwork(new Request(path, { headers: { Range: `bytes=${start}-${end}` } }), path, start, end, set, cache);
        if (response.status !== 206) throw new Error(`the server answered ${response.status}`);
        await response.arrayBuffer();
        for (let wait = 0; wait < 100 && !set.has(Math.min(i + STEP, count) - 1); wait++) await new Promise((r) => setTimeout(r, 50));      // the storing side finishes a moment later
      }
      tell({ done: Math.min(i + STEP, count), of: count });
    }
    tell({ done: count, of: count, finished: true });
  })().catch((e) => tell({ error: String(e && e.message || e) })));
});
