// node build.mjs -> dist/site: the whole static site (page, engines, unkernel's kernel, the disk image).
// The big files get their version in the path, so the server can mark them "never changes" and a new build
// is a new address; the small page files are always checked for a newer copy.
// The two big ones end in .bin: an extension Cloudflare keeps at its edge by default, so they reach visitors
// from Cloudflare and not through the home line (.wasm and .erofs would need a cache rule of the zone).
import { cpSync, mkdirSync, rmSync, existsSync, readFileSync, writeFileSync, statSync } from "node:fs";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("./", import.meta.url));
const site = root + "dist/site/";
const LITE = process.env.CC_LITE;      // a newer build of the fallback interpreter (its own project); vendor/cc-lite.js is used as it is without
const esc = (s) => s.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]));
if (!existsSync(root + "out/cc.erofs")) throw new Error("out/cc.erofs is missing: run `node image/build.mjs`");

rmSync(site, { recursive: true, force: true });
const uk = root + "node_modules/unkernel/";
const version = JSON.parse(readFileSync(uk + "package.json", "utf8")).version;
const image = readFileSync(root + "out/cc.erofs");
const hash = createHash("sha256").update(image).digest("hex").slice(0, 12);
const ukDir = `vendor/unkernel-${version}/`, imgFile = `img/cc-${hash}.bin`, kernelFile = ukDir + "kernel.bin";
mkdirSync(site + ukDir + "_chunks", { recursive: true });
mkdirSync(site + "img", { recursive: true });

// The page's own scripts and styles go into b/<id>/, where <id> is a hash of their content: index.html (never
// cached) names the folder, everything inside may be kept for good. Without this, Cloudflare gives browsers
// an hour to keep a .js file, and a visitor could run an old app.js against a new image for that hour.
const PAGE = ["style.css", "app.js", "term.js", "mi.js", "engine-gcc.js", "engine-lite.js", "examples.js", "vm.js"];
if (LITE && existsSync(LITE)) { mkdirSync(root + "vendor", { recursive: true }); cpSync(LITE, root + "vendor/cc-lite.js"); }      // refresh the copy that travels with this project
// the versions the page shows come from the image's package list (gcc-15.2.0-r5 -> 15.2.0), not from running the tools
const packageList = readFileSync(root + "out/packages.txt", "utf8");
const versionOf = (name) => { const m = new RegExp(`^${name}-(\\d[\\w.]*?)-r\\d+ `, "m").exec(packageList); if (!m) throw new Error(`out/packages.txt has no ${name}`); return m[1]; };
const buildJs = `// written by build.mjs\nexport const IMAGE = ${JSON.stringify("/" + imgFile)};\nexport const UNKERNEL = ${JSON.stringify("/" + ukDir + "web.mjs")};\nexport const KERNEL = ${JSON.stringify("/" + kernelFile)};\nexport const VERSIONS = ${JSON.stringify([versionOf("gcc"), versionOf("gdb")])};\n`;
const parts = [...PAGE.map((f) => readFileSync(root + "src/" + f)), readFileSync(root + "vendor/cc-lite.js"), Buffer.from(buildJs)];
const id = parts.reduce((h, p) => h.update(p), createHash("sha256")).digest("hex").slice(0, 10);
const b = `b/${id}/`;
mkdirSync(site + b, { recursive: true });
for (const f of PAGE) cpSync(root + "src/" + f, site + b + f);
cpSync(root + "vendor/cc-lite.js", site + b + "cc-lite.js");
writeFileSync(site + b + "build.js", buildJs);
for (const f of ["icon.svg", "robots.txt", "sw.js"]) cpSync(root + "src/" + f, site + f);      // sw.js at the root: its reach is the folder it sits in
const html = readFileSync(root + "src/index.html", "utf8");
for (const ref of ['href="style.css"', 'href="app.js"', 'src="app.js"']) if (!html.includes(ref)) throw new Error("index.html no longer has " + ref);
writeFileSync(site + "index.html", html.replace('href="style.css"', `href="${b}style.css"`).replace('href="app.js"', `href="${b}app.js"`).replace('src="app.js"', `src="${b}app.js"`));
// only what the browser entry loads: the SDK, its core chunk and the kernel; and the licence texts that go with them
for (const f of ["dist/web.mjs", "dist/_chunks/core.mjs"]) cpSync(uk + f, site + ukDir + f.slice(5));
cpSync(uk + "dist/unkernel.wasm", site + kernelFile);
for (const f of ["LICENSE", "LICENSE-MIT", "THIRD-PARTY.md"]) cpSync(uk + f, site + ukDir + f + (f.endsWith(".md") ? "" : ".txt"));
writeFileSync(site + imgFile, image);

// licenses.html: the template plus what is really inside the image
const packages = readFileSync(root + "out/packages.txt", "utf8").trim().split("\n").map((l) => /^(\S+) \S+ \{(\S+)\} \((.*)\)/.exec(l)).filter(Boolean);
const rows = packages.map(([, pkg, origin, lic]) => `<tr><td><a href="https://pkgs.alpinelinux.org/packages?name=${encodeURIComponent(origin)}&branch=v3.24&arch=aarch64" rel="noopener">${esc(pkg)}</a></td><td>${esc(lic)}</td></tr>`).join("\n");
writeFileSync(site + "licenses.html", readFileSync(root + "src/licenses.html", "utf8").replace("<!--PACKAGES-->", rows).replaceAll("@UNKERNEL@", version).replaceAll("@UKDIR@", ukDir).replaceAll("@COMMIT@", version.split("-").pop()));
writeFileSync(site + "version.json", JSON.stringify({ built: new Date().toISOString(), page: id, unkernel: version, image: imgFile, bytes: image.length }) + "\n");
console.log(`dist/site built: page ${b}, unkernel ${version}, ${imgFile} ${(image.length / 1048576).toFixed(1)} MiB, ${packages.length} packages listed`);
