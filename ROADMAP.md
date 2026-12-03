# Roadmap

Last change: 2026-12-03. How to work on it: [CONTRIBUTING.md](CONTRIBUTING.md). To take something, open a draft pull request that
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
| 2026-12-02 | Small bugs: comments over several lines, watches and F5 while looking back, the Input line in Visualize, Enter in the options, two open tabs, a top bar that does not move |
| 2026-12-02 | Set-up for contributors: this file, `CONTRIBUTING.md`, `npm run get-image`, `npm run agent-setup` |
| 2026-12-03 | Stage 2, windows: drag, stack, split, float and resize every panel, and the line-number column; the layout is remembered (by oOXenonTitareOo) |
| 2026-12-03 | The known bugs: big local arrays no longer hold up a stop (31 s to 0.1 s), 1,000 kept stops of one no longer fill the memory (130 MB to 3), undo after the windows came late, no jump on a phone while the page loads, the code of another tab is kept and offered. Also found: with GCC, Next line marked no changed values |
| 2026-12-03 | Autocomplete: names that exist at the caret with their types, members, headers; gcc decides (`src/complete.js`). Lite and the C++ page offer the words of the files |
| 2026-12-03 | Stage 3, Resources: memory per line and per block, freed or not, no pointer left, values never set; Track memory switches it on (by oOXenonTitareOo) |
| 2026-12-03 | Stage 4: Memory (browse, change bytes) and Pointers (what every pointer points to; arrows in the code as wires or from name to name; a picture of functions and blocks) |
| 2026-12-03 | Stage 5, phones: one screen, only the keys that matter, variables next to the code, signs above the keyboard, sideways |
| 2026-12-03 | Stage 6: a Build can be cancelled, format on save, more fonts, a panel in a browser window of its own, docs for Visualize and looking back |
| 2026-12-03 | Stage 7: one gdb for all sessions (the next Debug starts in 0.3 s, not 1.5), CPU cores as a choice in Options, C++ at [cc.colombus.fun/cpp](https://cc.colombus.fun/cpp/) |
| 2026-12-03 | Hints: a language model on the visitor's own computer (LM Studio, Ollama) helps to think and does not write the code; an option, off at first (by oOXenonTitareOo) |
| 2026-12-03 | Endless recursion under Debug: its crash shows in about a second, not "The debugger stopped" after 100 to 130; gdb lists the newest 200 calls and the Call stack says there are more. Pointers more than 64 calls deep: a pointer to a call not shown says so, and no wrong end of the stack stays for the run |
| 2026-12-03 | 20 more examples, in groups: C basics, pointers, data structures, three programs with a planted mistake for the debugger and Resources; classes and the standard library on the C++ page |

## Next

Nothing is planned: stages 1 to 7 are done. Ideas are welcome (below). The plan they came from, with all measurements and
probes: [docs/plans/memory-windows-format.md](docs/plans/memory-windows-format.md).

**Open question, owner decides:** "Resize next to the lines" was built as a drag handle on the line-number column. Not
confirmed that it was meant.

## Known bugs

| What | Where |
| --- | --- |
| A big array of arrays: 100 x 100 values are read at every stop, 2 to 3 seconds for `int a[100][100]` | `#node()` in `src/engine-gcc.js` |
| A `char` array above 65,536 bytes shows its first 100 characters one by one, not as text (gdb's `max-value-size`) | `#node()` in `src/engine-gcc.js` |

Not a bug: Next line never finishes on `while (1) { n++; }` in Lite. The real gdb does not come back from that line either.

## Not tested yet

Safari, real phones (their layout is tested in Chrome's phone mode, without a real keyboard and browser bars), Firefox with the windows, Pointers, Memory and C++, macOS and Linux as a development machine.

## Ideas are open

Anyone may propose one, also if it is only a sentence: open an [issue](https://github.com/TheDyXer/cc-compiler/issues)
that says what it is and who it helps. If it fits "Decided" below and the owner says yes, it moves into "Next" and
anyone may build it. No idea is waiting right now: the earlier ones are built.

## Decided, do not reopen without the owner

| Decision | Why |
| --- | --- |
| A real compiler, not an interpreter or a simulation | It is the point of the site: the code runs as GCC and GDB run it. Lite is only the fallback and gets no features of its own |
| clang-format, not Prettier | Prettier has no C support, official or listed plugin (checked 2026-12-02) |
| Dockview for the windows | Full docking was asked for; it has no dependencies and works without a framework |
| No AddressSanitizer or Valgrind | Not in the image; the tracker and gdb's Python do the job without a bigger download |
| Both arrow styles stay, as a choice; off at first | The owner's choice (2026-12-03). The tracker they need is only in programs of visitors who asked |
| C++ is a page and a disk of its own | Visitors of the C page download nothing of it (25 MB) |
| One CPU core unless somebody chooses more | More do nothing for one file, start later and need 100 to 200 MB more (measured) |
| Memory tools need the real GCC | Lite has no `malloc`; its tabs say so |
| No `CLAUDE.md`, `AGENTS.md`, `.claude/` or `.mcp.json` in the repository | A merged pull request must not steer anybody's agent |
| No server-side compiling, no account, no third-party scripts | The promise of the site: the code stays on the visitor's computer |
