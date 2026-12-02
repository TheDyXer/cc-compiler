# Roadmap

Last change: 2026-12-02. How to work on it: [CONTRIBUTING.md](CONTRIBUTING.md). To take something, open a draft pull request that
names it; until then it is free.

## Done

| Date | What |
| --- | --- |
| 2026-12-01 | The site: real GCC 15 and GDB 16 in the tab; build messages, console with input, breakpoints, watches, call stack, several files, examples. Lite interpreter as fallback |
| 2026-12-01 | First visit about 22 MB in one request; return visits from the service worker; "Keep everything for offline use" |
| 2026-12-01 | [How it works](docs/how-it-works.md) and [Internals](docs/internals.md), in the repository and on the site |
| 2026-12-01 | Visitor counting (self-hosted Umami), and `#offline` in the address |
| 2026-12-02 | Step back: every debugger stop is kept, a bar goes back and forth. Visualize: the whole run, line by line |
| 2026-12-02 | Dark mode: follows the system, a button switches it, all pages |
| 2026-12-02 | Stage 1: Format button (clang-format, Shift+Alt+F, four styles) and font choice, both remembered in the browser |
| 2026-12-02 | Set-up for contributors: this file, `CONTRIBUTING.md`, `npm run get-image`, `npm run agent-setup` |

## Next

The plan with all measurements, task lists and probes: [docs/plans/memory-windows-format.md](docs/plans/memory-windows-format.md).
The stages can be done in any order, except that 4 builds on 3.

| Stage | What | Size | Taken by |
| --- | --- | --- | --- |
| 2 | Windows: resize every panel and the line-number column; drag, split, stack and float panels (Dockview); panels in separate browser windows | large | free |
| 3 | Resources tab: memory per line (now and whole run), in a table and next to the code; what was freed, what was not, what no pointer reaches any more; values never set | large | free |
| 4 | Memory tab (browse addresses, edit memory by hand). Pointers tab with arrows in the code; heap structures drawn as boxes | medium | free |
| 5 | Phones: optimise the site for mobile. Today there is a one-column page below 820 px that has never been tried on a real phone. Not in the plan file yet: start with a list of what is wrong on a real phone | not estimated | free |
| 6 | Small ones, each on its own: cancel a Build; format on save; more fonts; docs for Visualize and looking back | small each | free |
| 7 | Engine, each on its own: keep one gdb alive between sessions; several CPU cores; C++ | not estimated | free |

**Open questions, owner decides before the part is built:**

- Stage 4, the arrows: the first sketch was rejected (arrows ended in empty space and it was not clear what pointed
  where). Make a new sketch and get an OK before writing code.
- Stage 2, "resize next to the lines": read as a drag handle on the line-number column. Not confirmed.

## Known bugs

| What | Where |
| --- | --- |
| From the second line of a `/* */` comment on, text is coloured as code | `HL` in `src/app.js` |
| A watch added while looking back is empty at "now" until the next stop | `src/app.js`, looking back |
| F5 and a click on a line number behave differently while looking back | `src/app.js` |
| Big arrays times 1,000 kept stops can use hundreds of MB | `keep()` in `src/app.js` |
| Visualize at a `scanf` does not focus the Input line (gcc engine) | `src/app.js` |
| Lite: Next line never finishes on `while (1) { n++; }` | Lite's source, not in this repository |
| Two open tabs: each saves its whole project over the other's, so the code of the tab that saved first is gone after a reload | `save()` in `src/app.js` |
| Top bar takes two rows around 1420 and 1570 px with a long status text, and goes from one row to two while the page loads around 1350 px | `src/style.css` |

## Not tested yet

Firefox, Safari, real phones, macOS and Linux as a development machine.

## Ideas are open

Anyone may propose one, also if it is only a sentence: open an [issue](https://github.com/TheDyXer/cc-compiler/issues)
that says what it is and who it helps. If it fits "Decided" below and the owner says yes, it moves into "Next" and
anyone may build it. No idea is waiting right now: the earlier ones are in stages 2, 4, 6 and 7.

## Decided, do not reopen without the owner

| Decision | Why |
| --- | --- |
| A real compiler, not an interpreter or a simulation | It is the point of the site: the code runs as GCC and GDB run it. Lite is only the fallback and gets no features of its own |
| clang-format, not Prettier | Prettier has no C support, official or listed plugin (checked 2026-12-02) |
| Dockview for the windows | Full docking was asked for; it has no dependencies and works without a framework |
| No AddressSanitizer or Valgrind | Not in the image; the tracker and gdb's Python do the job without a bigger download |
| Memory tools need the real GCC | Lite has no `malloc`; its tabs say so |
| No `CLAUDE.md`, `AGENTS.md`, `.claude/` or `.mcp.json` in the repository | A merged pull request must not steer anybody's agent |
| No server-side compiling, no account, no third-party scripts | The promise of the site: the code stays on the visitor's computer |
