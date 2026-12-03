# Working on cc.colombus.fun

For people and for coding agents. Read this first, then [ROADMAP.md](ROADMAP.md) for what is done, what is next and
what is taken. How the site works is in [README.md](README.md), [docs/how-it-works.md](docs/how-it-works.md) (tour)
and [docs/internals.md](docs/internals.md) (commands, protocols, file formats).

**What it is:** a C compiler and debugger in a browser tab. The real GCC 15 and GDB 16 run on a small Linux
(unkernel, WebAssembly) inside the tab. Static files only; code never leaves the visitor's computer. Browsers that
cannot run it get a small C interpreter instead ("Lite").

## Start

You need Git, Node 24 or newer, and Chrome or Edge (for the browser tests). No WSL, no account, no secrets.

```
git clone https://github.com/TheDyXer/cc-compiler.git
cd cc-compiler
npm ci
npm run get-image            # 105 MB: the disk images of the live site -> out/cc.erofs, out/cpp.erofs
npm test                     # unit tests + the gcc engine on the real images, about 3 minutes
node build.mjs               # the site -> dist/site
node tests/browser.mjs all   # the built site in headless Chrome, about 6 minutes
node tools/serve.mjs         # look at it: http://127.0.0.1:8790/  (?engine=lite for the interpreter)
```

**With a coding agent:** `npm run agent-setup` copies the ready-made set-up (instructions, rules, skills, plugins, browser
tools) from [contributor-setup/](contributor-setup) into your clone. Read it, open your agent in the folder and trust
it. With Claude Code it then offers the plugins; [CLAUDE.template.md](contributor-setup/CLAUDE.template.md) lists what is in it.

**Agent files stay out of the repository.** `CLAUDE.md`, `AGENTS.md`, `.claude/` and `.mcp.json` steer whoever opens the
folder, so they are git-ignored and a check fails every pull request that contains one. Change your own copies as you
like; to suggest a better shared set-up, change `contributor-setup/`.

## Where things are

| Path | What |
| --- | --- |
| `src/index.html`, `src/app.js` | The page: editor, breakpoints, watches, call stack, console, step back, Visualize |
| `src/style.css`, `src/theme.css`, `src/theme.js` | Layout and looks; every colour, light and dark; which of the two |
| `src/engine-gcc.js`, `src/mi.js`, `src/vm.js` | The real gcc and gdb; the reader for gdb's machine interface; booting Linux |
| `src/engine-lite.js`, `vendor/cc-lite.js` | The fallback interpreter (a built file, its source is not in this repository) |
| `src/format.js` | The Format button: clang-format, held to changing white space only |
| `src/dock.js` | The windows of a wide screen (Dockview) |
| `src/look.js`, `src/pointers.js`, `src/gdb-look.js` | Pointers, Memory and the arrows at the code; what a pointer points to (pure functions); the part inside gdb |
| `src/heap.js` | What the heap tracker's log means (Resources); the tracker itself is in `src/engine-gcc.js` |
| `src/hint.js` | Hints from a language model on the visitor's own computer |
| `src/term.js`, `src/sw.js`, `src/examples.js` | Console text, service worker, the example programs |
| `src/doc.html`, `docs/*.md`, `src/licenses.html` | The site's other pages |
| `image/` | Builds the disk images (Alpine + gcc + gdb; the C++ page's extra one). Only needed to change what is inside them |
| `build.mjs` | `src/` -> `dist/site`. Plain copying with hashes in the paths; no bundler |
| `tests/`, `tools/` | Tests; headless Chrome, local server, Markdown, image download |
| `contributor-setup/` | The agent set-up, under names no agent loads by itself |
| `docs/plans/` | Plans for what is next, with measured findings and working probes |

## How work goes

1. **Pick** something in [ROADMAP.md](ROADMAP.md) that is not taken. Claim it with a draft pull request that names it.
   Ideas of your own are welcome: open an issue first, and build it once the owner says yes.
2. **Read before you write.** The plan of a stage holds measured findings; do not redo or contradict them unmeasured.
3. **Ask when it is a matter of taste.** Anything visitors see that the roadmap does not settle: show a picture or
   a sketch in the pull request and wait for the owner's answer before building it.
4. **Branch from `main`, pull request to `main`.** One topic each. Never base a pull request on another one: the
   owner merges at once and in any order. Never push to `main`.
5. **Smallest complete change.** Reuse what is there. No option, layer or dependency nobody asked for.
6. **Test first** for a bug or new logic. Break the code once on purpose to see that the test can fail.
7. **Verify** (below), then run the `pre-merge-check` skill or do what it says by hand.
8. **The owner reviews, merges and deploys.** Say plainly in the pull request what you did not check.

### Verify: a change is done when

- `npm test` and `node tests/browser.mjs all` pass on the final build. Never report a test you did not run.
- Page changes: look at screenshots at 1366x768 and 390x844, light and dark, GCC and `?engine=lite`, and the C++ page (`/cpp/`).
- Page changes: the Lighthouse accessibility score stays 100, and everything works with the keyboard.
- Engine changes: compared with the real tool (`tests/ref` from GCC 13 on Windows, gdb's own command line).

## Rules of this code

- **It stays a real compiler.** A change is only fine if the real GCC builds the program and the real GDB steps it. No
  interpreter or simulator in JavaScript in their place, no canned step-by-step animation, and no feature that works only
  in Lite: Lite is the fallback for browsers that cannot run GCC. Fixes to it are fine; a new feature starts with GCC.
  Pull requests that turn the site into an interpreter page are closed.
- **The real GCC and GDB decide.** Never guess what C or the debugger does; measure it in the guest.
- **Both engines keep one contract** (top of `src/engine-gcc.js`). What Lite cannot do, it says in plain words.
- **Plain ES modules, no framework, no bundler.** A new npm package needs the owner's OK. Pin exact versions.
- **The security policy stays.** No inline scripts, nothing from other sites. The policy in `tools/serve.mjs` is the
  one production uses; a change that needs a wider one is a question for the owner.
- **Old browsers get Lite**, so everything except `vm.js` must run there: no `light-dark()` and the like.
- **A phone is the class `phone` on `<html>`** (`theme.js`), not a media query: a panel in a browser window of its own may be as narrow.
  Its rules are in one place at the end of `style.css`; everything must fit one screen (`node tests/browser.mjs phone`).
- **`/cpp/` is the same page** with `data-lang="cpp"`. What differs is decided in one place each (`CPP` in `app.js`, `.only-c` and `.only-cpp`).
- **Colours live in `src/theme.css`**, both themes, 4.5:1 for text (`node tests/browser.mjs theme` checks it).
- **A new page file goes into `PAGE` in `build.mjs`**, or it is not on the site.
- **Text never becomes part of a command.** File names and gcc options are arguments; expressions go through `miQuote`.
- **The editor line is 21 px** in both `LINE` (app.js) and `--lh` (style.css). Change both or neither.
- **Elements are found once, at the start** (`$` in `app.js`): a window of its own takes them out of the page's document.
- **The top bar is full.** It must stay one row from 1366 px up with the gcc engine, and nothing in it may move when its
  texts change (`node tests/browser.mjs details` checks both).
- **Comments say why**, in one line, and the page speaks plain English.
- **Docs follow the code.** If your change makes a sentence in `docs/` or `README.md` wrong, fix that sentence.
- **Keep it public-safe.** No secrets, no personal data, no local paths, no school worksheets or other people's
  exercises in code, tests, examples or commit messages.
- **Licences.** Code here is MIT (`image/mkfs/` is GPL-2.0-or-later). Anything shipped to visitors must appear in
  `src/licenses.html`.

## Traps (all found the hard way)

- The kernel reads only **zstd** erofs; lz4 and deflate images do not boot.
- A host-mounted file shows its old text for up to a second. Files go in through the guest (`#sync`).
- musl hides a prompt without newline until after `scanf`; every program is linked with a tiny constructor for that.
- gcc 15's defaults reject school code; the default flags are there for a reason. Four results rightly differ from
  Windows (`PLATFORM` in `tests/engine-gcc.test.mjs`).
- In gdb's Python do not `import json` and the like: each module is a file the visitor has to download. An
  `MICommand` can return a dict as it is.
- A panel that Dockview hides or moves is taken out of the page: scroll positions and a text field's undo are gone. The
  code window has the renderer "always" for that reason, the others put their scroll position back.
- One gdb serves every session (`#park` in `engine-gcc.js`): what a session sets in it must hold for the next one too.
- gdb's `-var-list-children` makes a part for every element of an array, also when asked for the first few: 500,000 take half a minute.
- A linked `g++` looks for its headers next to its real place: the driver is copied, the headers are bind-mounted.
- Reading `<iostream>` takes 5 s here. Anything that makes a C++ Build read headers again is felt.
- `gdb` starts in about 1.5 s, one step takes about 60 ms. Anything done at every step is multiplied by 1,000 in
  Visualize.
- The Lite engine answers quick steps synchronously; long loops must yield to the page.
- On Windows, Git Bash heredocs given by an agent may halve backslashes. Write C text with `\n` from a file.
- Chrome's redo loses a line when a scripted replacement in a textarea ends in a newline (`formatFile` in `app.js`).
- `tests/proj/bug.out` and line numbers in the tests belong to the "Find the bug" example; change them together.
- Cloudflare caches `.bin`, `.js` and `.css` by default, not `.mjs` or `.wasm` (the build renames those); hashed folders under `b/` may be kept for good.

## Deploying

Only the owner deploys. A pull request never needs access to the server. To host your own copy: copy `dist/site` to
any static server that answers Range requests and sends the headers of `tools/serve.mjs`.
