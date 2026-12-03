# cc.colombus.fun

A C and C++ compiler and debugger that runs in a browser tab. The real GCC builds the program and the real GDB steps it,
on a small Linux that [unkernel](https://github.com/pithings/unkernel) boots inside the tab (WebAssembly). The site
is static files only; nothing runs on a server and the code never leaves the visitor's computer.

Live: https://cc.colombus.fun (since 2026-12-01), C++: https://cc.colombus.fun/cpp/ (since 2026-12-03).

**How it works**, in two parts: [the tour](docs/how-it-works.md) follows a program from the editor to its output,
and [Internals](docs/internals.md) has the commands, protocols and file formats. The site shows the same two texts
as pages (`build.mjs` renders `docs/*.md`).

## How it fits together

```
index.html + b/<hash>/app.js      the page: editor, breakpoints, watches, call stack, console
        |
        +-- vm.js -> unkernel (vendor/unkernel-<version>/) boots img/cc-<hash>.bin in a worker; the C++ page adds img/cpp-<hash>.bin
        |             engine-gcc.js: Build = gcc, Run = the program on a terminal, Debug = gdb through GDB/MI (mi.js)
        |
        +-- engine-lite.js -> cc-lite.js: a small C interpreter, used when the browser cannot run the kernel
        |
        +-- format.js -> clang-format, fetched the first time Format is pressed
        |
        +-- sw.js  keeps the downloaded pieces of the image (256 KiB chunks) and the page for later visits and offline
```

Both engines answer to the same contract (top of `src/engine-gcc.js`), so the page does not care which one runs.

## Contributing

This is a compiler, not an interpreter page: a contribution is only fine if the real GCC and GDB keep doing the work
(the rule is in [CONTRIBUTING.md](CONTRIBUTING.md#rules-of-this-code)).

People and coding agents: start with [CONTRIBUTING.md](CONTRIBUTING.md) (set-up, rules, how to verify) and
[ROADMAP.md](ROADMAP.md) (done, next, known bugs). `npm run agent-setup` gives a coding agent the same set-up.

## Commands

| Command | What it does |
| --- | --- |
| `npm run get-image` | Downloads the live site's two disk images to `out/`, so nothing has to be built for the tests |
| `npm test` | Unit tests, and the gcc engine against the real images in Node (needs `out/cc.erofs` and `out/cpp.erofs`) |
| `node image/build.mjs` | Builds `out/cc.erofs` (about 3 minutes, needs internet and WSL: see below) |
| `node image/cpp.mjs` | Builds `out/cpp.erofs`, the C++ page's extra disk, for the gcc that is in `out/cc.erofs` (about 2 minutes) |
| `node image/trace.mjs` | Records `image/hot-gcc.txt` and `hot-gdb.txt` again (after a package change) |
| `node build.mjs` | Builds the site into `dist/site` |
| `node tests/browser.mjs all` | Drives `dist/site` in headless Chrome: both engines, C++, a phone, rough cases, offline |
| `CC_URL=https://cc.colombus.fun/ node tests/browser.mjs all` | The same against the live site (the offline part is skipped) |
| `node tools/serve.mjs` | Serves `dist/site` on http://127.0.0.1:8790/ for a look |

A change is done when `npm test` and both browser runs pass.

To host it, copy `dist/site` to any static web server that answers Range requests and sends the headers
`tools/serve.mjs` sends (cross-origin isolation, and the content security policy if you want one).

## The disk image

`image/build.mjs` does three things:

1. Boots unkernel's stock Alpine in Node, copies its root, adds `gcc musl-dev gdb make` with Alpine's own `apk`,
   adds `image/rootfs` (`cls`, `pause`), and writes a tar with the files a boot, a first Build and a first Debug
   read (`image/hot-*.txt`) at the front.
2. Packs the tar with `mkfs.erofs` 1.9.4 + unkernel's layout patch, built by `image/mkfs/build-mkfs.sh` in WSL.
   The kernel reads only **zstd** erofs (lz4 fails with ENOMEM, deflate is off), and no packaged mkfs.erofs has zstd.
   It downloads three source archives (checked against pinned SHA-256); where WSL cannot reach kernel.org, put
   them into `out/tools/dl` by hand.
3. Boots the new image with a disk that notes every read, runs a Build and a Debug, and writes unkernel's distro
   header: fetch the first 22 MiB at once, the next 13 MiB in the background.

## Things that are the way they are for a reason

- **Files reach the guest through `sh -c 'cat > "$0"'`**, not a host mount: a mounted file shows its old text for
  up to a second, and gcc then compiles yesterday's code.
- **Every program is linked with a tiny constructor that makes stdout unbuffered.** Alpine's C library (musl) does
  not show `printf("Number: ")` before `scanf` otherwise. The heap tracker is linked in only while Track memory is ticked.
- **Default gcc options are `-Wall -std=gnu17 -fpermissive -fsigned-char`**, so gcc 15 accepts what the gcc of a
  school PC accepts. The user can change them (Options).
- **The two big files end in `.bin`**: Cloudflare caches that extension at its edge by default; for `.wasm` or
  `.erofs` it would need a cache rule in the zone. For the same reason unkernel's two `.mjs` files are served as `.js`.
- **The page's scripts live in `b/<hash>/`**: Cloudflare lets browsers keep a `.js` for an hour whatever the server
  says, and a visitor must not run an old script against a new image.
- **Reference points**: `tests/ref` and `tests/proj` hold what real GCC 13 on Windows prints for the same programs;
  the four places where 64-bit Linux rightly differs are listed as `PLATFORM` in `tests/engine-gcc.test.mjs` and in
  the page's Help. The stepping test compares the engine with gdb's own command line.
- **The tests' project of several files is the site's own "Find the bug" example** (`src/examples.js`), and the image
  scripts warm up with it too. When that example changes, make `tests/proj/bug.out` again with a real GCC and
  check the line numbers in `tests/engine-gcc.test.mjs`.

## Licences

This repository's own code is under the MIT license (`LICENSE`), except `image/mkfs/`, which is adapted from
unkernel and is GPL-2.0-or-later (`image/mkfs/LICENSE`).

What the built site ships is not in this repository and keeps its own licences: the kernel is GPL-2.0, and each
package in the images has its own; `licenses.html` (generated from `image/packages.txt` and `image/cpp.json`) lists them with the places to
get the source.

`vendor/cc-lite.js` is the built file of the fallback interpreter (written for the first version of this site, MIT
like the rest). `CC_LITE=path/to/cc.js node build.mjs` replaces it with a newer build.
