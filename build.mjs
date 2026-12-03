// node build.mjs -> dist/site: the whole static site (page, engines, unkernel's kernel, the disk image).
// The big files get their version in the path, so the server can mark them "never changes" and a new build
// is a new address; the small page files are always checked for a newer copy.
// The two big ones end in .bin: an extension Cloudflare keeps at its edge by default, so they reach visitors
// from Cloudflare and not through the home line (.wasm and .erofs would need a cache rule of the zone).
import { cpSync, mkdirSync, rmSync, existsSync, readFileSync, writeFileSync, statSync } from "node:fs";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { md } from "./tools/md.mjs";

const root = fileURLToPath(new URL("./", import.meta.url));
const site = root + "dist/site/";
const LITE = process.env.CC_LITE;      // a newer build of the fallback interpreter (its own project); vendor/cc-lite.js is used as it is without
const esc = (s) => s.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]));
for (const f of ["cc", "cpp"]) if (!existsSync(root + `out/${f}.erofs`)) throw new Error(`out/${f}.erofs is missing: run \`npm run get-image\` (or \`node image/${f === "cc" ? "build" : "cpp"}.mjs\` to build it)`);

rmSync(site, { recursive: true, force: true });
const uk = root + "node_modules/unkernel/";
const version = JSON.parse(readFileSync(uk + "package.json", "utf8")).version;
const image = readFileSync(root + "out/cc.erofs");
const hash = createHash("sha256").update(image).digest("hex").slice(0, 12);
const cppImage = readFileSync(root + "out/cpp.erofs"), cppJson = JSON.parse(readFileSync(root + "image/cpp.json", "utf8"));      // the C++ page's extra disk
const cppFile = `img/cpp-${createHash("sha256").update(cppImage).digest("hex").slice(0, 12)}.bin`;
const ukDir = `vendor/unkernel-${version}/`, imgFile = `img/cc-${hash}.bin`, kernelFile = ukDir + "kernel.bin";
mkdirSync(site + ukDir + "_chunks", { recursive: true });
mkdirSync(site + "img", { recursive: true });

// The page's own scripts and styles go into b/<id>/, where <id> is a hash of their content: index.html (never
// cached) names the folder, everything inside may be kept for good. Without this, Cloudflare gives browsers
// an hour to keep a .js file, and a visitor could run an old app.js against a new image for that hour.
const PAGE = ["theme.css", "theme.js", "style.css", "app.js", "term.js", "format.js", "mi.js", "engine-gcc.js", "engine-lite.js", "examples.js", "vm.js", "dock.js", "heap.js", "gdb-look.js", "pointers.js", "look.js", "complete.js"];
// the window layout of the desktop page (dock.js): this build carries its own styles, the page loads it on a wide screen only
const dv = root + "node_modules/dockview-core/";
const dvVersion = JSON.parse(readFileSync(dv + "package.json", "utf8")).version;
if (LITE && existsSync(LITE)) { mkdirSync(root + "vendor", { recursive: true }); cpSync(LITE, root + "vendor/cc-lite.js"); }      // refresh the copy that travels with this project
// clang-format for the Format button, in a folder of its own: a new page does not mean downloading it again. The .bin name: see above
const cf = root + "node_modules/@wasm-fmt/clang-format/";
const CF = { "clang-format.bin": "clang-format.wasm", "clang-format-web.js": "clang-format-web.js", "clang-format-binding.js": "clang-format-binding.js", "clang-format.js": "clang-format.js", "LICENSE.txt": "LICENSE" };
const cfDir = `b/${Object.values(CF).reduce((h, f) => h.update(readFileSync(cf + f)), createHash("sha256")).digest("hex").slice(0, 10)}/`;
mkdirSync(site + cfDir, { recursive: true });
for (const [to, from] of Object.entries(CF)) cpSync(cf + from, site + cfDir + to);
cpSync(root + "vendor/LICENSE-LLVM.txt", site + cfDir + "LICENSE-LLVM.txt");
const cfVersion = JSON.parse(readFileSync(cf + "package.json", "utf8")).version;
// the versions the page shows come from the image's package list (gcc-15.2.0-r5 -> 15.2.0), not from running the tools
const packageList = readFileSync(root + "image/packages.txt", "utf8");
const versionOf = (name) => { const m = new RegExp(`^${name}-(\\d[\\w.]*?)-r\\d+ `, "m").exec(packageList); if (!m) throw new Error(`image/packages.txt has no ${name}`); return m[1]; };
const buildJs = `// written by build.mjs\nexport const IMAGE = ${JSON.stringify("/" + imgFile)};\nexport const UNKERNEL = ${JSON.stringify("/" + ukDir + "web.js")};\nexport const KERNEL = ${JSON.stringify("/" + kernelFile)};\nexport const VERSIONS = ${JSON.stringify([versionOf("gcc"), versionOf("gdb")])};\nexport const CPP_IMAGE = ${JSON.stringify("/" + cppFile)};\nexport const CPP_PREFETCH = ${cppJson.prefetch};\nexport const FORMATTER = ${JSON.stringify("/" + cfDir)};\n`;
const parts = [...PAGE.map((f) => readFileSync(root + "src/" + f)), readFileSync(root + "vendor/cc-lite.js"), readFileSync(dv + "dist/dockview-core.min.js"), Buffer.from(buildJs)];
const id = parts.reduce((h, p) => h.update(p), createHash("sha256")).digest("hex").slice(0, 10);
const b = `b/${id}/`;
mkdirSync(site + b, { recursive: true });
for (const f of PAGE) cpSync(root + "src/" + f, site + b + f);
cpSync(root + "vendor/cc-lite.js", site + b + "cc-lite.js");
cpSync(dv + "dist/dockview-core.min.js", site + b + "dockview-core.min.js");
cpSync(dv + "LICENCE.md", site + b + "dockview-LICENCE.txt");
writeFileSync(site + b + "build.js", buildJs);
for (const f of ["icon.svg", "robots.txt", "sw.js", "popout.html"]) cpSync(root + "src/" + f, site + f);      // sw.js at the root: its reach is the folder it sits in
// a page of src/, with the named references pointed into b/<id>/
const page = (file, ...refs) => refs.reduce((html, ref) => {
  if (!html.includes(ref)) throw new Error(`${file} no longer has ${ref}`);
  return html.replace(ref, ref.replace('"', `"/${b}`));
}, readFileSync(root + "src/" + file, "utf8"));
const THEME = ['href="theme.css"', 'src="theme.js"'];
const index = page("index.html", ...THEME, 'href="style.css"', 'href="app.js"', 'src="app.js"');
writeFileSync(site + "index.html", index);
// the C++ page is the same page, told so (data-lang), with its own words for search engines
const CPP = [
  ['<html lang="en">', '<html lang="en" data-lang="cpp">'], ["<title>cc: a C compiler and debugger in your browser", "<title>c++: a C++ compiler and debugger in your browser"],
  ['content="Write, run and step through C programs', 'content="Write, run and step through C++ programs'], ['href="https://cc.colombus.fun/">', 'href="https://cc.colombus.fun/cpp/">'],
  ['og:title" content="cc: a C compiler', 'og:title" content="c++: a C++ compiler'], ["<h1>cc <span>C compiler", "<h1>c++ <span>C++ compiler"],
];
mkdirSync(site + "cpp", { recursive: true });
writeFileSync(site + "cpp/index.html", CPP.reduce((html, [from, to]) => { if (!html.includes(from)) throw new Error(`index.html no longer has ${from}`); return html.replace(from, to); }, index));
// only what the browser entry loads: the SDK, its core chunk and the kernel; and the licence texts that go with them
// the two scripts as .js: Cloudflare keeps that extension at its edge by default, a .mjs comes through the home line for every new visitor
const sdk = readFileSync(uk + "dist/web.mjs", "utf8"), core = '"./_chunks/core.mjs"';
if (!sdk.includes(core)) throw new Error(`unkernel's web.mjs no longer imports ${core}`);
writeFileSync(site + ukDir + "web.js", sdk.replaceAll(core, '"./_chunks/core.js"'));
cpSync(uk + "dist/_chunks/core.mjs", site + ukDir + "_chunks/core.js");
cpSync(uk + "dist/unkernel.wasm", site + kernelFile);
for (const f of ["LICENSE", "LICENSE-MIT", "THIRD-PARTY.md"]) cpSync(uk + f, site + ukDir + f + (f.endsWith(".md") ? "" : ".txt"));
writeFileSync(site + imgFile, image);
writeFileSync(site + cppFile, cppImage);

// licenses.html: the template plus what is really inside the image
const packages = [...packageList.trim().split("\n"), ...cppJson.packages].map((l) => /^(\S+) \S+ \{(\S+)\} \((.*)\)/.exec(l)).filter(Boolean);
const rows = packages.map(([, pkg, origin, lic]) => `<tr><td><a href="https://pkgs.alpinelinux.org/packages?name=${encodeURIComponent(origin)}&branch=v3.24&arch=aarch64" rel="noopener">${esc(pkg)}</a></td><td>${esc(lic)}</td></tr>`).join("\n");
writeFileSync(site + "licenses.html", page("licenses.html", ...THEME).replace("<!--PACKAGES-->", rows).replaceAll("@UNKERNEL@", version).replaceAll("@UKDIR@", ukDir).replaceAll("@CF@", cfVersion).replaceAll("@CFDIR@", cfDir).replaceAll("@COMMIT@", version.split("-").pop()).replaceAll("@DOCKVIEW@", dvVersion).replaceAll("@DVDIR@", b));
// "How it works": docs/*.md is the one text. The repository shows it as Markdown, the site as these two pages.
const REPO = "https://github.com/TheDyXer/cc-compiler";
const DOCS = {
  "how-it-works": "What happens in the browser tab when you press Build, Run or Debug on cc.colombus.fun: a small Linux, the real GCC and GDB, and the page around them.",
  internals: "The low-level side of cc.colombus.fun: the Linux kernel as WebAssembly, the commands sent to gcc and gdb, the disk image format and the service worker.",
};
const docPage = page("doc.html", ...THEME);
for (const [name, desc] of Object.entries(DOCS)) {
  const body = md(readFileSync(root + `docs/${name}.md`, "utf8"), (url) => {
    if (/^[\w-]+\.md(#.*)?$/.test(url)) return url.replace(".md", ".html");      // the other document
    if (!url.startsWith("../")) return url;
    if (!existsSync(root + url.slice(3))) throw new Error(`docs/${name}.md links to ${url}, which is not in the repository`);
    return `${REPO}/blob/main/${url.slice(3)}`;                                    // a file of the repository
  });
  for (const [, id] of body.matchAll(/href="#([^"]+)"/g)) if (!body.includes(`id="${id}"`)) throw new Error(`docs/${name}.md links to #${id}, which no heading has`);
  const title = /<h1[^>]*>(.*?)<\/h1>/.exec(body)[1];
  writeFileSync(site + name + ".html", docPage.replace("@TITLE@", title).replace("@DESC@", desc).replace(`href="${name}.html"`, `href="${name}.html" aria-current="page"`).replace("@BODY@", () => body));
}
writeFileSync(site + "version.json", JSON.stringify({ built: new Date().toISOString(), page: id, unkernel: version, image: imgFile, bytes: image.length, cpp: { image: cppFile, bytes: cppImage.length } }) + "\n");
console.log(`dist/site built: page ${b}, unkernel ${version}, ${imgFile} ${(image.length / 1048576).toFixed(1)} MiB, ${packages.length} packages listed`);
