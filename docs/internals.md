# Internals

The low-level companion to [How it works](how-it-works.md): the layers under a running program, the exact commands
and protocols, the file formats, and the reasons behind the choices that look odd. Everything here is taken from the
code; each section names the file to read.

## 1. The stack under your program

From the outside in:

| Layer | What it is |
| --- | --- |
| Browser tab | The page: plain ES modules, no framework, no build step beyond copying |
| Worker thread | Hosts the kernel, so the page's thread stays free |
| WebAssembly module | The Linux 7.3 kernel, built by [unkernel](https://github.com/pithings/unkernel) for its `arch/wasm` port |
| kwemu | An aarch64 (arm64) processor, written in Zig and linked into the kernel. It runs user programs |
| User space | Alpine Linux 3.24 for aarch64: busybox, the musl C library, and the packages `gcc`, `musl-dev`, `gdb`, `make` |
| The tools | `gcc` with `cc1`, `as` and `ld`; `gdb`, which controls your program through the kernel's `ptrace` |
| Your program | An aarch64 ELF file at `/tmp/prog` |

Three properties of unkernel make the rest possible:

- **The kernel is real.** It is Linux compiled to WebAssembly, with a real memory manager (page tables, `fork`,
  copy-on-write, signals). Nothing reimplements system calls in JavaScript. That is why `gdb` works unchanged: it
  needs `ptrace`, pseudo-terminals, signals and `/proc`, and gets the kernel's own.
- **User programs are unmodified arm64 binaries.** kwemu decodes blocks of guest code once into compact operations
  and runs those; hot blocks go through a second tier that compiles them to WebAssembly modules at run time. So
  Alpine's ordinary arm64 packages run as they are, and `gcc` here produces arm64 code.
- **A system call is cheap.** When a program makes one, kwemu returns into the kernel, which handles it as native
  WebAssembly. There is no emulated trap and no emulated kernel mode. The kernel switches between tasks with JSPI
  (`WebAssembly.Suspending`), which gives it real stacks it can suspend and resume. This is the browser feature the
  site depends on.

The cost is in pure computation: arm64 code runs on an emulated processor. unkernel measures its interpreter at
about 250 to 300 million guest instructions per second under Node, and real workloads 1.6 to 2.3 times as fast with
the second tier. A compile of a small program takes 0.3 to 0.6 s here. The kernel has no hardware breakpoints, so
GDB uses software ones.

## 2. Booting the guest

[`src/vm.js`](../src/vm.js) is loaded only when the page wants the real compiler, so the editor shows before the
megabytes arrive. It calls:

```js
createKernel({ worker: true, kernel: "<kernel.bin>", distro: "<img/cc-HASH.bin>", memoryMiB: 512, memoryFallbackMiB: [384, 256] })
```

- **`checkSupport()` runs first.** Without JSPI it reports "not supported"; the error is marked `unsupported`, and the
  page falls back to the interpreter without offering a reload.
- **512 MiB of guest memory**, with 384 and 256 as fallbacks for browsers (phones) that refuse the larger block.
- **The C++ page** adds a second disk (`disks: [{ kind: "http", url: "<img/cpp-HASH.bin>", readOnly: true, prefetch }]`)
  and asks for 768 MiB (section 5).
- **CPU cores** are a choice in Options: 1, 2 or 4 (`cpus`; unkernel then boots its SMP kernel, each CPU in a thread of its
  own). More than one lets a program's threads really run at the same time, and the engine compiles the files of a
  project side by side (`gcc -c` each, then a link). It costs 0.1 to 0.5 s at the start and 100 to 200 MB per tab, and
  does nothing for one file, so it is off by default. Measured (Node, one PC), 1 / 2 / 4 cores: C, 2 files 0.60 / 0.37 /
  0.48 s; C++, 2 files 3.3 / 3.1 / 2.1 s; C++, 5 files 9.3 / 5.3 / 4.8 s.
- **No network device and no other disk.** The root file system is an overlay: the image below,
  read-only, and memory above. Whatever the guest writes lives in RAM and is gone on reload.
- **`vm.exited`** resolves when the kernel ends under the page (a trap in the guest, the tab out of memory). The page
  then says so and keeps the editor usable.

The server must send `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp`
(cross-origin isolation, so page and worker may share memory), answer HTTP Range requests, and allow WebAssembly in
its content security policy. The site's policy is in [`tools/serve.mjs`](../tools/serve.mjs), which serves the same
headers for local testing: `script-src 'self' 'wasm-unsafe-eval' blob:` and `worker-src 'self' blob:`, everything
else same-origin, no frames, no forms.

## 3. Reaching into the guest

The engine uses three calls of unkernel's API. Programs run as the user `user`.

| Call | What it gives | Used for |
| --- | --- | --- |
| `vm.exec(file, args, { cwd, input })` | Runs on pipes; resolves with `stdout`, `stderr`, `exitCode` | `gcc`; writing the source files |
| `vm.spawn(file, args, { cwd })` | Runs on a pseudo-terminal: an `output` stream, `write()`, `kill()`, `ended`, and its number `pts` | Running the program; the debugged program's terminal |
| `vm.spawn(file, args, { pty: false })` | Runs on pipes as three byte streams | `gdb` |

**Source files** reach the guest through the guest itself ([`src/engine-gcc.js`](../src/engine-gcc.js), `#sync`):

```
sh -c 'cat > "$0"' main.c            with the file's text on standard input, in /home/user/project
sh -c 'mkdir -p "$0" && cd "$0" && rm -f -- "$@"' /home/user/project old.c
```

A file name is always an argument, never part of the script text, so a name cannot inject a command. The engine
remembers the text it last wrote per file and writes only what changed. A host-mounted folder would be simpler, but
a mounted file can show its old text for up to a second, and gcc would compile the previous version.

## 4. Build

`gcc` gets its options as separate arguments, never through a shell:

```
gcc -g -O0 -fdiagnostics-color=never  <your options>  -o /tmp/prog  <every .c file>  /tmp/.cc-stdout.o  -lm
```

- **Your options come after the fixed ones**, so `-O2` or `-std=c23` in the Options dialog win.
- **`/tmp/.cc-stdout.o`** is compiled once per boot from two lines of C: a constructor that calls
  `setvbuf(stdout, 0, _IONBF, 0)`. musl keeps a line without its newline in a buffer even on a terminal, so the
  prompt of `printf("Number: "); scanf(...)` would appear only after the answer. A Windows console shows it at
  once, and so does this.
- **With Track memory ticked** `/tmp/.cc-heap.o  @/tmp/.cc-wrap` stand before `-lm`: the heap tracker (below), compiled
  the first time it is asked for. The second is a gcc response file with `-Wl,--wrap=malloc,--wrap=calloc,…`, so the
  command in the build log stays readable. Off by default: a plain program stays only the visitor's code, and a step
  of the debugger costs nothing more.
- **The warm-up.** Creating the engine compiles that object and links an empty `main`. This reads `gcc`, `cc1`,
  `as`, `ld` and the C library from the image before the first Build. `gdb` is not touched: its files are fetched
  when it is first used.

### The heap tracker (Resources)

The program's calls to `malloc`, `calloc`, `realloc`, `free`, `strdup`, `strndup`, `aligned_alloc`, `reallocarray`,
`getline` and `asprintf` go to wrappers in `/tmp/.cc-heap.o` (`ld --wrap`). Each wrapper calls the real function and
appends an event to `/tmp/.cc-heap`, a file the program maps with `MAP_SHARED`: the events survive a crash and can be
read while the program is paused.

- **Layout.** A header of four 64-bit words (number of events, the program's load address `__executable_start`, its
  peak memory in KB from `getrusage` in a destructor, the capacity), then events of four words: op (1 a block of
  `size` bytes at `addr`, 2 `addr` given back), addr, size, and the return address of the call. The counter is
  atomic; after 200,000 events the rest is only counted. `realloc` is "given back" plus "a new block".
- **Lines.** Programs are position-independent, so a call's line is `addr2line` of `pc - load address - 4` (the
  call, not the instruction after it; the load address is noted as 0 in a `-no-pie` program). After the program ended the engine reads the file once (`od` and `head`)
  and asks `addr2line` for every distinct address. While paused, gdb answers instead (below).
- **A program's own `getline`** (K&R's, with other arguments) is called with its arguments untouched: the wrapper
  compares `__real_getline` with the C library's `getline` from `dlsym(RTLD_NEXT)`. Not `RTLD_DEFAULT`: the linker exports
  a function of the program that a library has too, so that finds the program's own.
- **A child process** (`fork`) stops noting: its `free` is of its own copy, not a second one.
- **Paused: `-cc-heap FROM MAX`**, an MI command written in gdb's Python (`HEAP_PY_SOURCE`, sourced when gdb
  starts). It returns the events from FROM on with their lines (`gdb.find_pc_line`), the stack in use (from main's
  frame to the innermost one), and which live blocks no pointer reaches. The roots are only the variables in scope
  in each frame up to `main`, the registers `x19` to `x28` of every frame but the innermost, and the program's `.data`
  and `.bss`; from there the heap blocks are searched. The registers are where an unfinished expression keeps a call's
  result while the next call runs (`mk(1, mk(2, 0, 0), mk(3, 0, 0))`); at a stop the innermost frame stands between two
  statements, where what is left in them is old. Taking the whole stack kept dead loop variables alive, and the whole
  writable page of `.data` is partly heap in musl. Memory is not looked at word by word: all block addresses share their
  upper five bytes, and `bytes.find` looks for those. The check is skipped above 2,000 live blocks, with several
  threads (their stacks would be roots too), and more than 200 calls deep (`main` is out of reach); the tab then says so, and a block that lost its pointer meanwhile has no
  "since". It imports nothing: each Python module is a file the visitor would download.
- **The page** (`src/heap.js`) turns the events into blocks and lines, and says "no pointer left" only after two
  checks in a row: a block a function just returned is only in a register until the line stores it. A kept stop
  stores its number of events and its checks, so looking back needs nothing more.
- **Values never set** are gcc's own warnings from two extra passes (`-O2 -Wall` and `-O0 -fanalyzer`, output to
  `/dev/null`), run after a Build while the Resources tab is open. They can miss a case and can be wrong.

### Cancelling

Stop during a Build aborts the `exec` (`AbortSignal`), and the engine answers `cancelled`. That ends gcc's driver only, so
`cc1`, `as` and `ld` in the project's folder are ended by name, and the next Build waits for that. Writing the project's files is queued, so a cancelled Build and the next one cannot cross.

`parseDiagnostics` reads three shapes of message:

| Shape | Example |
| --- | --- |
| Compiler, with a position | `main.c:5:12: error: expected ';' before 'return'` |
| Linker, with a line (it knows it thanks to `-g`) | `ld: /home/user/project/main.c:4:(.text+0x18): undefined reference to 'twice'` |
| Driver or linker without a position | `gcc: fatal error: cannot execute 'cc1'` |

In C++ an error is often reported inside a library header. The line of the project that caused it stands above it
(`main.cpp:9:14:   required from here`), and that is where the message points.

If gcc failed and no line matched, the last line of its output becomes the error, so a failure is never silent.

## 5. C++

[`image/cpp.mjs`](../image/cpp.mjs) builds a second erofs image from the packages `g++` and `libstdc++-dev`, of the very
version of the gcc in the base image. Order: `cc1plus`, the driver, the precompiled `<iostream>`, the headers of common
programs (`image/hot-cpp.txt`), the rest. The page asks for the first 19 MiB in one request; the driver, the headers and
the libraries follow on demand. In the guest, once per boot and as root (`CPP_SETUP`): mount `/dev/wdb` on `/opt/cpp`,
bind its headers to `/usr/include/c++`, link `cc1plus` and the libraries into place, and copy the `g++` driver (a link
would make it look for its headers next to its real place).

- **Build.** One `g++ -c` or `gcc -c` per file, then a link by `g++`. A `-std` option meant for the other language is left out.
- **Precompiled headers.** A file's leading `#include <...>` lines (`leadingIncludes`, also through the project's own headers as
  far as they begin with includes) are a set. The largest precompiled set that is part of it is put in front with
  `-include`; the file's own lines then find these headers read. Same headers, nothing more: a name without its include
  stays an error. `iostream` and `string` come with the disk, for the default options. After a Build whose set was not
  covered, `nice -n 19 g++ -x c++-header` makes it, and at most three are kept in the guest.
- **Unchanged files** are not compiled again when the project's texts are all an object can depend on (`pure`): every
  quoted include is one of the project's headers, and nobody uses `__DATE__`, `__TIME__` or `#embed`. What gcc said about
  them is said again.
- **The heap tracker** links a second object with weak `operator new` and `delete` in all their forms. Weak, so a
  program's own win; in the executable, so `libstdc++.so` calls them too and a string it makes and takes away is in the log.
- **gdb** gets `-enable-pretty-printing` and the printers of `gcc-gdb` (in the base image), and `skip -gfi` for
  `/usr/include/c++`. A value of the library is a *dynamic* variable object: it has no `numchild`, only `has_more`, and a map
  gives key, value, key, value. gdb puts the members of a class under `public` and `private`; they are shown without.

## 6. Run

`vm.spawn("/tmp/prog", [], { cwd })` starts the program on a pseudo-terminal. The terminal's line discipline does
what a console does: it echoes typed characters, turns `\n` into `\r\n`, and turns Ctrl+C into SIGINT.

- **Output.** A loop copies the terminal's stream to the page. Every 8 ms it yields to the event loop. Meanwhile
  nobody reads, the terminal's buffer fills and the program blocks in `write`, so an endless printer is slowed to
  what the page can show instead of starving it.
- **Input.** The Input box writes its line to the terminal. Ctrl+Z and Ctrl+D write byte 4 (end of file); Pause
  writes byte 3 (Ctrl+C), which ends a program that does not catch SIGINT.
- **The end.** `ended` resolves with `{ type: "exit", code }` or `{ type: "signal", signal }`. The engine maps signal
  numbers to names and meanings (11 is SIGSEGV, "Segmentation fault").

On the page side ([`src/app.js`](../src/app.js), `output`), text is collected and drawn at most every 33 ms. If
more than 400 000 characters wait, only the last 300 000 are kept.

## 7. The console

[`src/term.js`](../src/term.js) turns terminal bytes into lines of text. It is a line-oriented view, not a full
terminal emulator:

| Input | Effect |
| --- | --- |
| `\n` | The current line is finished |
| `\r`, backspace | The cursor moves; later text overwrites |
| Tab | Spaces to the next multiple of 8 |
| `ESC [ 2 J`, `ESC [ 3 J`, `ESC c` | The console is cleared (this is what `clear` and `system("cls")` send) |
| `ESC [ K`, `ESC [ n G` | Erase in line, move to column n |
| Other escape sequences, colours, the window title | Dropped |

A sequence cut in two by the end of a chunk is held back until the rest arrives. There is no cursor addressing, so
full-screen programs (ncurses) do not draw.

## 8. Debug

A debug session is three processes in the guest:

```
sh -c "trap '' INT; exec sleep 2147483647"   on a pseudo-terminal: it only holds /dev/pts/N open
gdb -q -nx --interpreter=mi3                 on pipes: the command channel
/tmp/prog                                    started by gdb, with /dev/pts/N as its terminal
```

The program needs a terminal of its own, apart from GDB's command channel, so that its output and GDB's answers
never mix. The holder process ignores SIGINT, so a Ctrl+C typed for the program cannot take the terminal away.

**One gdb serves every session**: it takes a second to start, and 47 MB stay in use. After a session it is parked: `kill`
(with `-exec-interrupt` first while the program runs), `-break-delete`, and it waits for the next one. One that does
not answer within two seconds is thrown away. `maint set bfd-sharing off` keeps it from taking a new program of the same
size and second for the old one.

**Setup**, once per gdb, and from `-file-exec-and-symbols` on once per session:

```
-gdb-set mi-async on              lets the engine interrupt a running program
-gdb-set confirm off
-gdb-set debuginfod enabled off
-gdb-set startup-with-shell off
-environment-cd /home/user/project
-file-exec-and-symbols /tmp/prog
-inferior-tty-set /dev/pts/N
-break-insert -f "week.c:5"       one per breakpoint; -f keeps a line GDB cannot place yet as pending
-exec-run                         or -exec-run --start, to stop on the first line of main
```

**Commands and answers.** Every command goes out with a number in front (`12-exec-next`). GDB's result record
carries the same number (`12^running`), which settles that command's promise. Records without a number are events;
the only one the engine acts on is `*stopped`. Stops are handled one after the other through a promise queue.

**What a stop does** (`#stopped`):

1. `reason` starting with `exited`: the session ends. The terminal is drained first, so everything the program
   printed arrives before "exited". GDB gives the exit code in octal.
2. A SIGINT stop that the engine itself asked for (to place a breakpoint) is swallowed.
3. Otherwise the engine asks `-stack-list-frames` and `-stack-list-arguments --simple-values`, and cuts the stack at
   `main`: what starts `main` is not the programmer's business. GDB lists only the newest 200 calls (`set backtrace
   limit`, once per GDB): each costs about 2 ms of every stop, and endless recursion crashes some 130,000 calls deep,
   where the whole list took GDB minutes. The same limit holds for the Python below. A cut list ends in `{ more: true }`,
   and the Call stack panel says that there are more.
4. If no frame is in the project's own files and it is neither a crash nor a Pause, the program stepped out of its
   code (past the end of `main`): `-exec-continue`, as GDB's own `next` does.
5. A Pause that lands before `main` is reached (the loader is still running; not a cut list) sets a temporary breakpoint on `main`
   and continues, so the person who pressed Pause sees a line.
6. Otherwise the page gets `paused` with file, line, function, the index of the first frame in the project's code
   and the reason: `breakpoint`, `step` or `pause`. After a step out it also gets the function's return value. A
   signal other than SIGINT gives `error` with the same position, and the variables stay readable.

**Breakpoints while running.** GDB cannot place a breakpoint in a running program. The engine sends
`-exec-interrupt`, applies the change, and continues. The interrupt is repeated every 700 ms until the stop
arrives: in the first moments of a session GDB is busy starting the program, and an interrupt sent then is lost.

**Variables** (`vars`, `watch`):

- `-stack-list-variables --simple-values` lists arguments and locals of a frame. A plain value is used as it is.
- Anything with parts (array, struct, pointer) is opened with a variable object: `-var-create`, then
  `-var-list-children --all-values`, recursively, at most 100 children per node and 3 levels deep, then
  `-var-delete`. GDB makes an object for every element of an array, whatever range it is asked for (`int a[500000]`:
  31 s), so of an array above 100 elements a variable object of its start is opened instead: `(a)[0]@100`. Not for a
  watch with a call, `++`, `--` or an assignment in it: working it out twice would do it twice.
- A `char` array is shown as text, by asking `-data-evaluate-expression` for it. A `char *` already shows its text.
- A watch is the same tree, built for the expression you typed, in the frame you selected. When `-var-create`
  fails it only says "unable to create variable object", so the expression is evaluated plainly once more to get
  the real reason, for example `No symbol "x" in current context.`

**Pointers** (`look()`, [`src/gdb-look.js`](../src/gdb-look.js)): an MI command in gdb's Python, sourced once per session when one of
the two windows or the arrows first ask. `-cc-look 60 TRACKED` returns every frame up to `main` (at most 64) with its variables and their
addresses, every pointer in them (through structs and arrays, 3 deep, 100 elements), what each points to, and, when memory is
tracked, the insides of up to 60 live blocks that pointers lead to, read with the type of the pointer.

- **What it points to** is looked up in this order: NULL, a function, a variable and the part of it (`t[1]`, `s.next`; the
  pointer's own type decides where to stop), just past the end of an array, the stack, below the stack (a function that has
  returned), the program's data or a string literal, the stack of a call further out than the frames shown, readable, not
  readable. Where `main`'s frame begins is taken only from `main` itself; until it has been among the frames, the stack is
  taken to be the 8 MB it can be here. Blocks, also freed ones, are named on the page
  from the tracker's log ([`src/pointers.js`](../src/pointers.js)).
- **Not set yet.** A variable whose line comes later than the current one is skipped, as is one whose own line is about to run:
  the pc is the first address of that line. In a caller, whose line holds the call under way, only a `for` counts as set.
- **Arrows**: a tag at the end of the pointer's line, one colour and one wire per target in a lane right of all code it
  passes, a filled tag at the target; or a box around both names and a curve. Only inside one file, and for recursion only
  the innermost call.

**Memory**: `place()` turns what was typed into an address (a pointer or array means what it points to, any other
variable where it is), `-data-read-memory-bytes` page by page, because gdb gives nothing at all when the first byte cannot be
read, `-data-write-memory-bytes`, and `/proc/PID/maps`.

**Stale answers.** A counter is raised at every start and stop. Each callback carries the value it was created
with, and one that arrives for an older session changes nothing. That is what makes Stop safe while GDB is still
starting.

## 9. Reading GDB/MI

[`src/mi.js`](../src/mi.js) parses one line into an object. The first character after the optional number gives the
kind:

| Prefix | Kind | Example |
| --- | --- | --- |
| `^` | Result of a command | `7^done,value="14"` |
| `*` | Execution state changed | `*stopped,reason="breakpoint-hit",frame={...}` |
| `=` | Notification | `=thread-group-exited,id="i1",exit-code="0"` |
| `~` `@` `&` | Console, target and log text | `~"5\t    int best = t[0];\n"` |
| `+` | Status | rarely seen |

Details that matter:

- **Values** are strings, tuples `{name=value,...}` or lists `[...]`. A list of `name=value` keeps only the values,
  so `stack=[frame={..},frame={..}]` becomes an array of frames.
- **Non-ASCII text** arrives as octal escapes, one per byte (`\303\241` for `á`). The reader collects the bytes and
  decodes them as UTF-8.
- **Broken input throws** instead of guessing; the engine skips such a line and keeps the session.
- **`miQuote`** wraps an expression as one MI argument. A line break inside it becomes a space, so a pasted watch
  cannot smuggle a second command to GDB.

## 10. The engine contract

Both engines have the same shape (top of [`src/engine-gcc.js`](../src/engine-gcc.js)):

```
build(files, flags)  -> { ok, diags: [{ file, line, col, sev, msg }], log, cancelled }      cancel() ends it early
start(mode, bps)        mode: "run", "continue" (debug to the first breakpoint), "step" (debug, stop at main)
resume(mode)            "continue", "next", "step", "out"
pause()  stop()  input(text)  eof()  setBreakpoints(bps)
stack()  -> [{ fn, args, file, line }]
vars(i)  -> { args, locals }           i: index of the frame
watch(text, i) -> node                 node: { name, type, value, kids } or { name, error }
heap() -> { events, cut, lost, stack, rss } or null      the heap tracker (section 4); without it, and in Lite: null
look() -> snapshot or null             every pointer and the variables around it (section 8); Lite: none
place(text, i)  memory(addr, n)  poke(addr, bytes)  maps()      the Memory window; Lite: none
unset(files, flags) -> diags or null   gcc's guesses about values never set; Lite: null
on.output(text)   on.state({ state: "running" or "paused" or "exited" or "error", ... })
```

None of it touches the page, so the same file runs under Node in the tests.

## 11. The page

[`src/app.js`](../src/app.js), plain DOM code:

- **The editor** is a `<textarea>` with transparent text over a `<pre>` that shows the same text highlighted by one
  regular expression (comments, strings, preprocessor lines, types, keywords, numbers). The gutter is one `<div>`
  per line; a click toggles a breakpoint.
- **Breakpoints follow their code.** When lines are added or removed above a breakpoint, its line number moves by
  the same amount.
- **Format** ([`src/format.js`](../src/format.js)) runs clang-format on the open file. The result is taken only if it
  differs from the text in white space alone (a `\` at a line end counts as white space). So a place in the old text
  is found in the new one by counting the other characters before it; breakpoints and the caret move that way, also
  on undo and redo. The text goes in like typed text, so one undo brings the old one back.
- **The font** is the CSS variable `--mono`. The width of one character is measured again after a change, because the
  page works out with it where the caret is.
- **State** is one JSON object under the key `cc.v1`, written 250 ms after the last change to `sessionStorage` (so each
  open tab gets its own code back after a reload) and to `localStorage` (what a new visit opens). `tab` is the tab's
  name. A tab about to save over another tab's code in `localStorage` first moves that into the list `cc.v1.others` (at
  most five, examples left out), and a new visit offers what is there from tabs that are closed. An open tab holds a
  Web Lock of its name; a second tab with that name (a duplicated one) takes a new name:

```
{ files: [{ name, text }], cur, bps: [{ file, line }], watches: ["t[i]"], flags, bottom, gut, layout, memo, track, task, tab, when }
```

  The C++ page has its own, `cc.cpp.v1`. What Options holds besides the gcc options is apart from it, under `cc.options`, written at once: a second open tab saves its own
  project over this one, and must not bring the old font back.

- **A window in a browser window of its own** (Dockview's popout, `popout.html`) takes its elements out of the page's document, so
  the page finds its elements once, at the start. The theme, the font and the debugger's keys follow (`newWindow`).
- **A phone** is a screen up to 820 px wide, or a touched one up to 480 px high. `theme.js` says so before anything is drawn (class
  `phone` on `<html>`), and all its rules are in one place at the end of `style.css`. The page then is one screen: code
  above, one panel below. While somebody types, `visualViewport` says what the keyboard leaves (`--vh`).
- **Changed values in red.** The page works out the values of the last kept stop again, keyed by their path in the
  tree, and marks the ones that differ now.
- **Kept stops.** A kept stop holds the values it showed. What is the same as when that variable was last kept is that
  same object (`once()`), so 1,000 stops of a big array are not 1,000 copies of it. Nothing may change a kept value.
- **Late answers.** Each refresh of the panels raises a counter; an answer from the engine that belongs to an older
  stop is dropped.

### Hints

Hints sends a task and the code to a language model on the visitor's own computer. LM Studio and Ollama both speak
OpenAI's protocol: `GET /v1/models`, then `POST /v1/chat/completions` with the answer as a stream. [`src/hint.js`](../src/hint.js)
has everything but the panel. It is an option, off at first: until it is ticked in Options nothing on the page shows it and
nothing is asked of a model.

- **It must not write the program.** The instructions say so, and `clip()` makes sure: of any answer the page shows at
  most three statements or lines of code and 700 characters, and then stops the model. A short correction can still get through.
- **GCC speaks first.** The page compiles the code quietly before it asks, and the model gets GCC's messages, or that there
  are none. Without that a small model (7B) kept inventing syntax errors.
- **The address has to be on this computer** (`local()`), whatever is stored or typed, and models that
  Ollama passes on to its cloud (`…-cloud`) are not offered. The answer goes into the page as text,
  never as HTML.
- **The server has to allow the page** (CORS): a switch in LM Studio, `OLLAMA_ORIGINS` for Ollama. From a site on the
  internet the browser also asks the visitor once. `fetch` reports all of this, and a server that is off, as one and the
  same error, so the page names all the causes.

## 12. The disk image

[`image/build.mjs`](../image/build.mjs) builds `out/cc.erofs` in three steps.

**1. Stage.** unkernel's stock Alpine image is booted in Node. Inside it, Alpine's own `apk` installs
`gcc musl-dev gdb make` into a copy of the root; manual pages and Python's test suite are removed; the list of
installed packages is saved (it feeds the licence page and the version shown in the top bar). The root is written
as a tar file in a chosen order: all directories, then the "hot" files in the order of
[`image/hot-boot.txt`](../image/hot-boot.txt), [`hot-gcc.txt`](../image/hot-gcc.txt) and
[`hot-gdb.txt`](../image/hot-gdb.txt), then the rest by name.

**2. Pack.** `mkfs.erofs` 1.9.4, built with zstd and unkernel's layout patch
([`image/mkfs/`](../image/mkfs)), packs the tar:

| Option | Effect |
| --- | --- |
| `-zzstd,level=15` | zstd is the only compression this kernel reads |
| `-C131072 -Efragments` | 128 KiB clusters, small tails packed together |
| `--sort=tar` | File data in the tar's order, which is the order of first use |
| `--nofrag-first=N` | The first N (hot) files keep their tails next to them |
| `--MZ --MZ-front=K` | All inodes and directories in one zone, placed before the data |

**3. Measure and write the header.** The new image is booted with a disk that notes every read, and driven through
a Build and a Debug session. The engine that does this is the site's own. The reads show how far into the image
each goes without a gap: currently 21.3 MiB for a Build and 34.3 MiB with a Debug. Rounded up, these go into
unkernel's distro header in the image's first 1024 bytes, which erofs leaves free:

| Offset | Size | Content |
| --- | --- | --- |
| 0 | 8 | `KWDISTRO` |
| 8 | 4 | Version, 1 |
| 12 | 4 | Header length, 136 |
| 16 | 8 | Image size in bytes |
| 24 | 8 | Prefetch: fetch this much in one request at boot (22 MiB) |
| 32 | 32 | Distro name, `alpine` |
| 64 | 64 | Image id |
| 128 | 8 | End of the background fetch (35 MiB) |

Numbers are little-endian. The loader reads the image over HTTP Range requests in units of 256 KiB.

**The hot lists** are recorded, not written by hand. [`image/trace.mjs`](../image/trace.mjs) runs the engine's own
commands under `strace` inside the guest and keeps every file opened, in order of first use. They hold paths, not
offsets, so they stay valid when the image is rebuilt. If a later image reads much outside the front, the build
prints a warning to record them again.

## 13. The service worker

[`src/sw.js`](../src/sw.js) handles only GET requests to the site's own origin, and whatever fails in it falls back
to the plain network.

| Request | Policy | Why |
| --- | --- | --- |
| `/img/cc-HASH.bin` and `/img/cpp-HASH.bin` with a `Range` header | Answered from stored 256 KiB chunks when all are there; otherwise from the network, storing a copy | Browsers do not cache partial answers themselves |
| `/b/HASH/...`, `/vendor/unkernel-VERSION/...` | Cache first, kept for good | The version is in the path, so the content never changes |
| The page, `version.json`, the icon, other pages | Network first, the stored copy when the network fails | Always the newest page online, a working page offline |

**Chunks.** A stored chunk is a cache entry with the key `PATH?chunk=N`. For a request, the worker checks that every
chunk from `floor(start / 262144)` to `floor(end / 262144)` is stored, joins them as blobs, slices out the exact
range and answers `206 Partial Content` with a correct `Content-Range`. When the answer comes from the network, the
body is split with `tee()`: one branch streams to the page as it arrives, the other is cut at chunk boundaries and
stored. Only whole chunks are stored. Chunks of an image that is no longer the site's are deleted.

**"Keep everything for offline use"** is a message from the page, `{ type: "keep-all", path, size }`. The worker
fetches the missing parts in steps of 4 MiB and posts progress back. The page itself loads the formatter, which puts
it into the store too.

## 14. The site build and its addresses

[`build.mjs`](../build.mjs) writes `dist/site`. Addresses carry their version, so caching can be absolute:

| Address | Content | Caching |
| --- | --- | --- |
| `/index.html`, `/sw.js`, `/version.json` | The page shell, the worker, what is live | Always checked |
| `/b/HASH/` | The page's scripts and styles; HASH is over their content. clang-format has a folder of its own | For good |
| `/cpp/` | The C++ page: `index.html` with `data-lang="cpp"` and its own title | Always checked |
| `/img/cc-HASH.bin`, `/img/cpp-HASH.bin` | The disk images; HASH is over their bytes | For good |
| `/vendor/unkernel-VERSION/` | unkernel's loader and `kernel.bin` (the WebAssembly kernel) | For good |

Two more addresses are not files of the build: `/u/m.js` and `/u/api/m`. The web server passes them to a
self-hosted [Umami](https://umami.is) (the analytics: its tracker script, and the address the script reports to).
They sit under the site's own origin so the content security policy and cross-origin isolation allow them, and the
service worker leaves them alone. The page reports clicks on Build, Run and Debug through `count()` in
[`src/app.js`](../src/app.js); where the script is missing (a copy of the site, a blocker, offline) nothing happens.

`index.html` is rewritten to point into `/b/HASH/`, so a visitor can never run an old script against a new image.
The big files end in `.bin`, and unkernel's two `.mjs` files in `.js`, because Cloudflare keeps those extensions at
its edge by default. The pages you are reading are made by the same build from `docs/*.md` ([`tools/md.mjs`](../tools/md.mjs)).

## 15. The fallback interpreter

[`vendor/cc-lite.js`](../vendor/cc-lite.js) is one file with four parts:

- **Lexer and preprocessor**: tokens, `#include` of the project's own headers, `#define`, `#if`.
- **Parser and type checker**, in one pass, as C allows: a recursive-descent parser that builds a tree, checks types
  and produces the build messages.
- **Runtime.** Memory is one `ArrayBuffer` read through a `DataView`, laid out like a small process: read-only data
  from `0x404000`, globals from `0x420000` (1 MB), then the stack, growing down from `0x61FF30`. Pointers are
  addresses into it, so `&x`, `*p`, pointer arithmetic and arrays behave as in C. The stack starts filled with
  garbage (the same garbage every run), so an unset variable looks unset.
- **C library**: `printf` and `scanf` families, strings, `math.h`, written against the outputs of the real GCC.

**Execution.** The tree is walked by generator functions. Each C call runs as its own generator on an explicit
stack, not nested inside its caller, so recursion goes as deep as the emulated stack allows. A generator yields
when the debugger must stop, when input is wanted, or when a time slice of 25 ms is over; the adapter
([`src/engine-lite.js`](../src/engine-lite.js)) then calls `pump()` again from a timer, which keeps the page alive.

**Stepping** follows GDB's rules for which line a step stops on (a `for` line, a call spread over several lines, a
closing brace). They were measured on the real GDB and are held by recorded traces.

## 16. What a hostile program can do

The code you run is your own, but the limits are worth stating:

- **It runs inside the guest**, and the guest has no network device and no way into the page. Even root in that
  Linux can only change a file system that lives in memory and is gone on reload. It cannot reach the internet or
  the page's storage.
- **It can use the tab's CPU and up to 512 MiB of memory (768 on the C++ page).** Stop ends it. If the guest itself dies, the page says so
  and asks for a reload.
- **Text that crosses a boundary is never spliced into a command.** File names are process arguments, gcc options
  are an argument list, watch expressions go through `miQuote`.
- **It can write the heap tracker's log itself** (`/tmp/.cc-heap` or `__cc_heap`). Then Resources shows wrong numbers,
  for that program only: the page reads the log as numbers and escapes every name it shows.
- **The page loads nothing from other sites.** The content security policy allows scripts and styles only from the site's
  own origin, and connections only there and to the visitor's own computer (`http://127.0.0.1`, `http://localhost`), for
  Hints. Nothing is sent there before somebody ticks Hints in Options and presses Hint or opens its settings.

## 17. The tests

| Test | Compares with |
| --- | --- |
| [`tests/engine-gcc.test.mjs`](../tests/engine-gcc.test.mjs) | The engine in Node on the real image: output against a real GCC 13 on Windows ([`tests/ref`](../tests/ref), [`tests/proj`](../tests/proj)), stepping against GDB's command line in the same guest |
| [`tests/engine-cpp.test.mjs`](../tests/engine-cpp.test.mjs) | The same for C++, with the extra disk |
| [`tests/pointers.test.mjs`](../tests/pointers.test.mjs) | What is drawn of the pointers, from hand-made snapshots |
| [`tests/mi.test.mjs`](../tests/mi.test.mjs), [`tests/term.test.mjs`](../tests/term.test.mjs), [`tests/md.test.mjs`](../tests/md.test.mjs), [`tests/heap.test.mjs`](../tests/heap.test.mjs), [`tests/hint.test.mjs`](../tests/hint.test.mjs) | Fixed inputs for the MI reader, the console, the Markdown step, the meaning of the heap log (counted by hand) and what is shown of a hint |
| [`tests/browser.mjs`](../tests/browser.mjs) | The built site in headless Chrome: both engines, endless loops, an output flood, a crash, a failed download, a visit with the server shut down, the windows, Resources, Pointers and Memory, a phone, and the C++ page |

The four results that rightly differ between this arm64 Linux and an x86 Windows are written down as `PLATFORM` in
the engine test, with the reason for each.

## 18. Known limits

- **One program at a time.**
- **No full-screen terminal programs**: the console has no cursor addressing.
- **A freed place that is given out again** counts as the new block for every pointer that still holds its address.
- **C++** needs the real compiler: the interpreter knows C only. `<bits/stdc++.h>` works, but its first Build takes half a
  minute. Step into does not enter a comparison that a library function like `std::sort` calls; a breakpoint does.
- **The interpreter** refuses `union`, `long long`, `malloc`, files, `goto`, function pointers and arrays whose
  size is a variable.
- **A trap in the WebAssembly kernel ends the session.** The page keeps your code; a reload starts a new Linux.

Back to [How it works](how-it-works.md).
