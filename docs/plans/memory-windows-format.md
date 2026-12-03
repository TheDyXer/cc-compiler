# Plan: format, windows, memory, pointers

Written 2026-12-02. [The same as a page with a mock-up](plan.html) (download it to see it). Stages 1 to 7 are built. Numbers are measured on the real image under Node 24 on one Windows PC;
the working probes are in [`probes/`](probes) (`node docs/plans/probes/probe.mjs` runs them all and checks itself).

## The requests

| # | Request | Stage |
| --- | --- | --- |
| 1 | Resize next to the line numbers | 2 |
| 2, 3 | Resize Watches and Call stack | 2 |
| 4 | Resize and move every window, anywhere | 2 |
| 5 | Resources tab next to Build messages | 3 |
| 6 | Memory use per line: now, and over the whole run. In a table **and** next to the code | 3 |
| 7 | Memory address browser | 4 |
| 8 | What was freed, what was not (click goes to the line), what is garbage: memory no pointer reaches any more **and** values never set | 3 |
| 9 | Pointers tab: click goes to the target; arrows in the code | 4 |
| 10 | Font changer: current font, or VS Code's default | 1 |
| 11 | Formatter (asked as Prettier; decided: clang-format) | 1 |
| 12 | Optimise for mobile. No plan yet | 5 |

Each stage: test version, the owner's OK, live. The Linux image does not change, except for C++ (stage 7). Stages 6 and 7
and the points marked "idea" were ideas first; nothing about them is measured yet.

## Stage 1: font and Format (built)

`src/format.js`, `formatFile()` and `setFont()` in `src/app.js`; tests in `tests/format.test.mjs` and
`node tests/browser.mjs format`. What was found on the way:

- clang-format runs under the page's policy as it is: 26 ms to start, 34 ms for 4,000 lines. 23.1.1 is pinned; 23.1.6 was
  one day old, with the same JavaScript.
- It is 2.57 MB, about 1.08 MB compressed. nginx compresses it only when it is sent as `application/wasm`.
- All styles keep the order of includes, comments and string literals as they are, so only white space changes. A result
  that changes more is refused.
- The example programs are already in the default style (Allman): the test keeps it so.

## Stage 2: windows (built, except point 6)

The code is in `src/dock.js`; how it came out is in [internals](../internals.md). Point 6 moved to stage 6.

1. `dockview-core` (MIT, 8.11.0 looked at; 413 KB, 96 KB compressed, no dependencies), loaded on desktop only. Panels:
   Editor, Watches, Call stack, Console, Build messages. Today's arrangement is the default.
2. Below 820 px nothing changes: the one-column page stays.
3. The layout is kept in the browser. A broken or old one falls back to the default. Reset layout in Options.
4. A drag handle on the line-number column (keyboard too, as `#split` has). Both themes matched through `theme.css`.
5. Moving and resizing also works with the keyboard.
6. Idea: a panel in a browser window of its own. Not tried: the page is cross-origin isolated and its policy is strict.

Done when drag, split, float, close, reopen and reload work, the old browser tests pass unchanged, and Lighthouse
accessibility is still 100.

## Stage 3: Resources (built)

Built with two changes: the tracker is linked in only while Track memory is ticked, and the reachability check has limits
(2,000 blocks, one thread). Point 5's roots also include registers. See [internals](../internals.md).

**Words on screen.** A block is *in use* while the program runs and something points to it, *freed*, or *not freed*
(the program ended, or is paused). A block that is not freed and that no pointer reaches any more gets the extra mark
*no pointer left, since line N*. Do not call it "lost": the first mock-up did, and it read as if every block that
was never freed was meant.

1. **Tracker.** The helper that is already linked into every program also records each `malloc`, `calloc`, `realloc`,
   `free`, `strdup`, `strndup`, `aligned_alloc`, `reallocarray`, `getline`, `asprintf`: operation, address, size and return
   address, into a shared file mapping, so the log survives a crash and can be read while the program is paused
   ([`probes/heap.c`](probes/heap.c); linked with `-Wl,--wrap=...`, put into a response file so the build log stays readable).
   The counter must be atomic (threads). Cap: 200,000 events, then say that the list is cut.
2. **Addresses to lines.** Programs are position-independent: log `__executable_start` once, then
   `addr2line` gets `pc - base - 4` (the call, not the line after it). In a debug session gdb can do it.
3. **Resources tab.** Heap now, peak, total; per line now, total, calls; stack use while paused; process peak after Run
   (`getrusage` in a destructor of the helper). A switch shows "now | total" at the end of the code lines.
4. **Block list** with the words above, plus double free. A click goes to the `malloc` or the `free`.
5. **No pointer left.** At a stop, gdb's Python looks which blocks can still be reached
   ([`probes/scan.py`](probes/scan.py)). The roots are **only** the variables in scope in each frame up to `main`, and `.data`
   and `.bss` from `info files`; heap blocks are searched word by word. Two simpler versions gave wrong answers:
   - the whole stack as roots: a dead loop variable kept a whole list reachable;
   - the whole writable page as roots: musl hands the rest of the data page out as heap.
   A block returned by a function but not assigned yet is only in `x0`: confirm at the next stop before saying anything.
   Visualize can name the line where the last pointer went away. Above 2,000 blocks check only on a pause.
   A plain Run only knows what was not freed.
6. **Values never set.** A separate gcc pass (`-O2 -Wall` and `-O0 -fanalyzer`, output thrown away) while the tab is
   open, shown as "gcc thinks": it misses cases and can be wrong. `-Wall -O0` alone finds the simple ones; `-O2` also
   found an unset sum in a loop and an unset `*p`; `-fanalyzer` adds about 0.1 s.
7. **Looking back.** The log only grows, so a kept stop needs just the number of events at that time.

Done when the numbers match hand-counted programs: a list, realloc, double free, a crash in the middle, recursion,
several files.

## Stage 4: Memory and Pointers (built)

How it came out is in [internals](../internals.md). Both arrow styles of the second sketch were built, as a choice; the heap
structures are the Picture view; one look at a stop takes about 60 ms with everything on.

1. **Memory tab.** 16 bytes a row, hex and text; go to an address, a variable or an expression; stack, heap, globals and
   code from `/proc/PID/maps`; variables and blocks outlined; bytes changed since the last stop in red. Only for now, not
   while looking back.
2. **Pointers tab.** Every pointer in scope in every frame, also inside structs and arrays
   ([`probes/snap.py`](probes/snap.py): one gdb command, gives name, type, address, target and the declaration line). The target
   is named: variable, array element, heap block with its `malloc` line, function, NULL, dangling (freed memory, or a
   function that has returned).
3. **Arrows** from the pointer's line to the target's line. **Open design question**, see ROADMAP.md: they must start and
   end at the text they belong to and stay readable with many pointers; a target out of view or in another file needs
   a label, not an arrow into nothing. Sketch first.

4. Idea: change bytes in the Memory tab by hand (through gdb, only while paused, never while looking back).
5. Idea: draw lists and trees on the heap as boxes, from the same pointer snapshot. Sketch first, as for the arrows.

Done when every kind of target has a test against what gdb itself says.

## Stage 5: phones (built)

Found in Chrome's phone mode: the keys and the status took a third of the screen, the variables were below the code and the
console below them, fields small enough for iOS to zoom, rows too small for a thumb, and sideways the desktop layout. Now one screen.

## Stage 6: small ones (built)

Each is a pull request of its own.

- **Cancel a Build.** Stop does nothing while gcc runs; `build()` in `src/engine-gcc.js` would have to keep its process.
- **Format on save.** A choice in Options, off at first. Save file is the only "save" there is.
- **A panel in a browser window of its own** (from stage 2). Not tried: the page is cross-origin isolated and its policy is strict.
- **More fonts.** Only fonts already on the visitor's computer: the page loads nothing from elsewhere.
- **Docs for Visualize and looking back.** The Help has them; `docs/how-it-works.md` and `docs/internals.md` do not.

## Stage 7: engine (built)

Each is a pull request of its own. Measure before building; say in the pull request what it costs a visitor.

- **Keep one gdb alive between sessions.** Every Debug started a new one (about 1.5 s); now 0.3 s from the second on.
- **Several CPU cores.** unkernel can, `src/vm.js` boots one. Measured 2026-12-02 (Node, one PC): cores alone change nothing
  (a Build of three files 555 ms with 1, 2 or 4; a step 15 to 17 ms), while the start takes 0.25 to 0.35 s longer and 2 to 4
  cores need 100 to 200 MB more. Only together with compiling the files side by side they help, and only projects with
  several files: 2 files 547 to 340 ms, 5 files 1,320 to 475 ms with 4 cores. One file: nothing. Built that way, as a choice in Options.
  C++ (2026-12-03), 1 / 2 / 4 cores: 2 files 3.3 / 3.1 / 2.1 s, 5 files 9.3 / 5.3 / 4.8 s, one file nothing.
- **C++.** The image has no `g++`, so it changes and grows; only the owner publishes an image. Built as a
  second disk instead, so the base image and its visitors are left alone: `g++` and `libstdc++-dev` are 25 MB. Measured there:
  `<iostream>` 6.3 s without and 1.0 s with a precompiled header; with that header as a part, `<vector>`, `<map>` or `<algorithm>` more
  cost 0.6 to 0.7 s each, `<cmath>` 2.5, `<random>` 4.1.

## Measured

| Probe | Result |
| --- | --- |
| 300,000 malloc + free | 0.22 s without the tracker, 0.26 s with it |
| Address to line | 6 of 6 events right |
| Pointer snapshot | 4 ms per stop, 33 ms the first time |
| Reading 4 KB of memory | 2 ms |
| `/proc/PID/maps` and `status` while paused | 10 ms |
| Reachability check, all counts right | 8 to 36 ms for 21 blocks, 42 to 129 ms for 1,001, 0.26 to 0.75 s for 10,001 |
| One debugger step today, with stack and variables | about 63 ms |

In the image: gdb with Python 3.14 (`gdb.MICommand` works), `addr2line`, `gcc -fanalyzer`. Not in it: ASan, UBSan,
Valgrind, strace, clang-format.
