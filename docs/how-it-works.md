# How it works

[cc.colombus.fun](https://cc.colombus.fun) is a C compiler and debugger that runs inside a browser tab. This page
follows one program from the editor to its output and explains what happens at each button. It needs no background
beyond having written a C program. [Internals](internals.md) is the second, low-level part: the exact commands,
protocols, file formats and byte layouts.

## The short version

- **No server compiles anything.** The site is a set of plain files. Your browser downloads them once, and from then
  on everything happens on your own computer. Your code is never uploaded.
- **The tab starts a small Linux.** The Linux kernel itself has been compiled to WebAssembly, the format browsers
  run at close to native speed. The project that did this is [unkernel](https://github.com/pithings/unkernel).
- **Inside that Linux run the real tools.** Build runs the real GCC 15. Debug runs the real GDB 16. They are the
  ordinary programs from the Alpine Linux distribution, not rewrites.
- **The page is the part around them.** The editor, the breakpoints, the Watches and Call stack panels and the
  Console are JavaScript written for this site. They turn each button into commands for gcc and gdb, and turn the
  answers into what you see.
- **C++ has a page of its own**, [cc.colombus.fun/cpp](https://cc.colombus.fun/cpp/): the same page with `g++`, its own
  code and its own examples.
- **There is a fallback.** A browser that cannot run the kernel gets a small C interpreter written in JavaScript
  instead. It handles school-size programs and steps through them the way GDB does.

## The pieces

```
your browser tab
|
+-- the page (index.html, app.js)        editor, breakpoints, Watches, Call stack, Console
|     |
|     +-- engine-gcc.js, mi.js           turn a button press into gcc and gdb commands
|     |       |
|     |       v
|     |    a worker thread
|     |       +-- the Linux kernel (WebAssembly, from unkernel)
|     |             +-- Alpine Linux for arm64: gcc, gdb, the C library   <- read from one disk image file
|     |                   +-- your program
|     |
|     +-- engine-lite.js, cc-lite.js     the fallback: a small C interpreter in JavaScript
|
+-- the service worker (sw.js)           keeps what was downloaded, for the next visit and for offline use
```

Both engines offer the page the same set of operations (build, start, resume, stack, variables, watch), so the page
does not care which one is running.

## 1. Opening the page

1. **The editor shows first.** The page itself is small (about 200 KB of scripts and styles). It reads your last
   project from the browser's own storage and shows it before anything large arrives.
2. **The service worker starts.** It is a script the browser keeps running next to the page. Its job comes later:
   keeping the downloads.
3. **The page checks the browser.** The kernel needs a recent WebAssembly feature called JSPI. If the browser lacks
   it, the page says so and switches to the fallback interpreter.
4. **The kernel boots, in a worker.** A worker is a second thread, so a long compile or a program stuck in a loop
   cannot freeze the page. The kernel is one WebAssembly file, and Linux is up a fraction of a second after it
   has arrived.
5. **The disk arrives in pieces.** The Linux file system with gcc and gdb is one 80 MB file, the disk image. It is
   never downloaded whole. The first 22 MB hold exactly what a first Build reads, so they come in one request.
   The next 13 MB hold what the debugger reads, and come in the background. Anything else is fetched only if
   something asks for it.
6. **A warm-up compile runs.** The page compiles a program of one line. That pulls gcc and the linker off the disk,
   so your first Build does not pay for it. Then the chip in the top bar turns green and shows the versions.

A first visit downloads about 25 MB and takes about 11 seconds on a 40 Mbit/s connection. A later visit starts in
under a second, because the service worker kept every piece.

## 2. Build

Build does what a terminal user would do by hand, in three steps.

**The files go into Linux.** The editor's files are written to the folder `/home/user/project` inside the Linux.
Only files that changed since the last Build are written again, and files you deleted are removed.

**gcc runs.** For a project with `main.c` and `week.c` the command is:

```
gcc -g -O0 -fdiagnostics-color=never -Wall -std=gnu17 -fpermissive -fsigned-char -o /tmp/prog main.c week.c /tmp/.cc-stdout.o -lm
```

| Part | Why it is there |
| --- | --- |
| `-g -O0` | Debug information, and no optimising, so every line of yours exists in the program and can be stepped |
| `-Wall` | The usual warnings: unused variables, missing returns and the like |
| `-std=gnu17 -fpermissive -fsigned-char` | Make GCC 15 accept what the older GCC of a school PC accepts (see [below](#why-a-few-answers-differ-from-codeblocks-on-windows)) |
| `main.c week.c` | Every `.c` file of the project. A `.h` file is used where an `#include` names it |
| `/tmp/.cc-stdout.o` | Two lines of C that switch off output buffering, so a prompt shows before `scanf` waits |
| `-lm` | The math library, so `sqrt` and `pow` work without an extra option |

While **Track memory** is ticked in Resources, two more parts stand before `-lm`: `/tmp/.cc-heap.o`, a little C of this
site's own that notes every `malloc` and `free`, and `@/tmp/.cc-wrap`, a file with the linker options that send those
calls through it. Untick it and the program has nothing of that in it.

The four options from `-Wall` to `-fsigned-char` are the defaults of the Options dialog. You can change them there.

**The messages are read.** gcc prints lines such as `main.c:5:12: error: expected ';' before 'return'`. The page
picks out the file, line and kind, lists them under Build messages, and marks the lines in the editor. A click on a
message jumps to its line.

A Build of a small program takes about half a second.

## 3. Run

1. **The program starts on a terminal.** Linux gives it a pseudo-terminal, the same thing a terminal window uses.
   This matters: a program behaves differently when it writes to a terminal than when it writes to a file.
2. **What it prints travels to the Console.** The bytes go from the terminal to the page. A small piece of code
   understands the few control codes text programs use (carriage return, backspace, clear screen), so a progress
   counter that overwrites itself and `system("cls")` both work.
3. **What you type travels back.** A line typed in the Input box is written into the terminal. The program's `scanf`
   reads it, and the terminal echoes it, as a real console does. Ctrl+Z or Ctrl+D ends the input.
4. **The end is reported.** When the program returns, the Console shows `Process returned 0 (0x0)`, the line
   Code::Blocks prints. If it crashes, the page names the signal, for example "Segmentation fault".

A program that prints without end cannot freeze the page: the Console is redrawn at most 30 times a second, and of a
flood only the last part is kept.

## 4. Debug

Debug starts the same program under GDB. The page talks to GDB in GDB/MI, a text protocol GDB offers so that
programs, not people, can drive it.

1. **Your breakpoints are sent.** Each red dot becomes a command such as `-break-insert -f "week.c:5"`.
2. **The program runs until GDB stops it.** GDB then reports why (a breakpoint, the end of a step, a crash) and
   where. The page asks two more questions, "what is the call stack?" and "what are the arguments?", and moves the
   yellow arrow to the line that runs next. GDB lists only the newest 200 calls: endless recursion crashes some
   130,000 calls deep, and listing all of them took minutes.
3. **The panels are filled.** Watches asks GDB for the function's arguments and local variables. A plain number comes
   back as it is. An array, a struct or a pointer is opened through GDB, part by part, up to 100 elements and 3
   levels deep. A value that differs from the one at the previous stop is shown in red: the page remembers the old
   values and compares.
4. **Your own watches are GDB expressions.** `t[i]`, `*p` or `sum / n` is evaluated by GDB itself in the function
   you are looking at, so anything GDB understands works.

Each stepping button is one GDB command:

| Button | GDB command | What it does |
| --- | --- | --- |
| Debug / Continue (F8) | `-exec-run`, later `-exec-continue` | Run to the next breakpoint |
| Next line (F7) | `-exec-next` | Run one line; a call counts as one line |
| Step into (Shift+F7) | `-exec-step` | Run one line, going into a function it calls |
| Step out (Ctrl+F7) | `-exec-finish` | Finish the current function, and report what it returned |
| Pause | `-exec-interrupt` | Stop a running program where it is |
| Stop (Shift+F8) | `kill` | End the program. GDB itself stays, so the next Debug starts in a third of a second |

Because this is GDB, its habits are the real ones. A breakpoint on a `for` line stops once, not on every pass. A
variable that was never set shows whatever was in memory. Step into does not enter `printf`, because the C library
has no source lines to show.

### Looking back, and Visualize

Every stop is kept as it was on screen: the line, the call stack, the variables, what the console showed. After a few
steps a bar under the buttons goes back to earlier stops and forward again. Nothing runs while you look back; Back to
now returns to the program as it is.

Visualize does the stepping for you. It sends GDB one Step into after the other, without stopping for you, and keeps
every stop, up to 1,000. Then you walk through the whole run with the bar. What you see is what GDB said at each line,
not an animation of it.

### Pointers and Memory

Two windows next to Resources, for a paused program:

- **Pointers** lists every pointer GDB can see, in every function up to `main`, also inside structs and blocks, and
  says in words what it points to: a variable, one part of an array, a block from `malloc` with its line, freed memory, the
  characters of a string, a function, NULL, nothing. A click goes there. **Arrows in the code** draws the same at the
  lines, either as wires beside the code or from name to name across it. **Picture** draws the functions and the
  blocks as boxes, so a list looks like a list and a tree like a tree. All of it follows looking back.
- **Memory** shows the bytes: type a variable, an expression or an address. Bytes of variables and blocks are marked and
  named, what the last step changed is red. Two hex digits change a byte, in the real program, through GDB.

One thing no tool can know: when a freed block's place is given out again by the next `malloc`, a pointer that still
holds the old address points to the new block, and that is what Pointers says.

While the program is running or paused the editor is locked. The program GDB is stepping was built from that text,
and editing it would make the arrow point at the wrong lines.

## 5. The disk image

The image is a compressed, read-only file system (the erofs format) that holds a complete small Linux: Alpine Linux
3.24 for arm64 with 64 packages, among them GCC 15.2, GDB 16.3, the musl C library and `make`. The packages are
Alpine's own, unchanged.

Two things make it start fast:

- **It is ordered by first use.** A recording of a real Build and a real Debug session lists which files they open,
  in order. The image stores those files first, in that order. So "what a Build needs" is one continuous stretch
  at the front, which the browser fetches in a single request.
- **It is read lazily.** The kernel asks for a piece of the disk only when a program reads it. Most of the image,
  such as headers and tools your program never uses, is never downloaded.

Whatever the Linux writes (your source files, the compiled program) stays in memory. Reloading the page gives a
fresh Linux. Your code is not lost, because the page keeps it, not the Linux.

## 6. C++

The C++ page is the same page with another disk added to the Linux: `g++` and the C++ library, 25 MB, of which a first
Build reads 19. A visitor of the C page downloads none of it. `.cpp` files are compiled by `g++`, `.c` files by `gcc`, and
the result is linked by `g++`.

**Headers are the slow part of C++.** `#include <iostream>` alone makes the compiler read 33,000 lines, which takes 5
seconds here. GCC has an answer for that, precompiled headers: the result of reading them, kept in a file. The disk
brings `<iostream>` and `<string>` that way, so a program with those builds in a second. For other headers the first
Build takes a little longer, and the Linux then prepares that program's own set in the background. A file that did not
change, and whose headers did not change, is not compiled again at all.

**In the debugger** a `std::vector` shows its elements and a `std::string` its text: GCC ships small scripts for GDB that
know the library's types, and this page turns them on. Step into stays out of the library's headers.

## 7. The second visit, and no internet

Browsers do not keep partial downloads of a big file by themselves. The service worker does it for them: it cuts
what arrives into pieces of 256 KB, stores them, and answers later requests from the stored pieces. It also keeps
the page, its scripts and the kernel.

So after one visit the site works without a network for everything you used before. The Help has a button, "Keep
everything for offline use", that fetches the rest of the image (80 MB in all) and the formatter, so that every header and
tool works offline too.

## 8. When the real compiler cannot run

If the browser lacks JSPI, or the kernel fails to start, the page loads a small C interpreter written in JavaScript
for the first version of this site. It reads the C code itself and runs it line by line. It knows what school
programs use: numbers, arrays, pointers, structs, functions, loops, `printf` and `scanf`, several files. It refuses,
with a clear message, `union`, `long long`, `malloc`, files, `goto`, function pointers and arrays whose size is a
variable.

Its stepping was made to match GDB: recordings of the real GDB on a set of programs say which line each step
stops on, and the interpreter must visit the same lines in the same order.

The chip in the top bar says which engine runs. Adding `?engine=lite` to the address forces the interpreter.

## Why a few answers differ from Code::Blocks on Windows

Your program runs on 64-bit Linux on an arm64 processor, not on Windows on a PC. C leaves some things to the
platform, so four results differ, and each is correct on its own system:

| What | Here | Code::Blocks on Windows |
| --- | --- | --- |
| `sizeof(long)` | 8 | 4 |
| `rand()` | other numbers | the numbers of Microsoft's C library |
| `printf("%.1f", 0.25)` | `0.2` (an exact half goes to the even digit) | `0.3` |
| `f(a(), b())` | `a` is called first | `b` is called first |

In the other direction, three default options keep old habits working that GCC 15 would refuse:

- `-std=gnu17`: GCC 15 defaults to the C23 standard, where `int f();` means "no arguments" and older code stops
  compiling.
- `-fpermissive`: `main()` without a return type, or a call to a function that was not declared, is a warning and
  not an error, as it was before GCC 14.
- `-fsigned-char`: a plain `char` is unsigned on arm64 and signed on a PC. Without this, the classic
  `while ((c = getchar()) != EOF)` with a `char c` would never end.

## What stays on your computer

Everything. The files of the site are downloaded; nothing is sent back. The Linux in the tab has no network at all.
Your project (files, breakpoints, watches, options) is kept in the browser's local storage for this site, and
"Save file" downloads a file to your disk.

The site counts its visitors with [Umami](https://umami.is), an open-source analytics tool that runs on the site's
own server. The page loads its small script from this site's own address, and it reports page views and clicks on
Build, Run and Debug, along with the browser, the screen size and the country. It sets no cookies, and nothing
goes to an outside company. The page loads nothing from other sites.

## How we know it behaves like the real tools

- **Output.** Twenty reference programs and a project of three files were compiled with a real GCC on Windows, and
  what they printed was saved. The site must print the same, apart from the four differences above.
- **Stepping.** GDB's own command line runs inside the same Linux on the same program, with fifty `step` commands.
  The page's Step into must stop on the same lines in the same order.
- **The page.** A headless Chrome clicks through the real site: build errors, keyboard input, breakpoints, an
  endless loop, a flood of output, a crash, the fallback, and a visit with the network switched off.

## Where things are in the code

| File | What it holds |
| --- | --- |
| [`src/app.js`](../src/app.js) | The page: editor, tabs, breakpoints, panels, console, keys |
| [`src/format.js`](../src/format.js) | The Format button: clang-format, fetched on the first use |
| [`src/engine-gcc.js`](../src/engine-gcc.js) | Build with gcc, Run on a terminal, Debug with gdb |
| [`src/mi.js`](../src/mi.js) | Reader for GDB's machine interface |
| [`src/term.js`](../src/term.js) | Terminal bytes to console text |
| [`src/vm.js`](../src/vm.js) | Boots the kernel and puts the gcc engine on it |
| [`src/look.js`](../src/look.js), [`src/pointers.js`](../src/pointers.js), [`src/gdb-look.js`](../src/gdb-look.js) | The Pointers and Memory windows; what a pointer points to, in words; the part that runs inside GDB |
| [`src/heap.js`](../src/heap.js) | What the notes about `malloc` and `free` mean: blocks, memory per line, blocks no pointer reaches |
| [`src/hint.js`](../src/hint.js) | Hints: what a language model on your own computer is told, and how little of its answer is shown |
| [`src/dock.js`](../src/dock.js) | On a wide screen, the windows you can drag, stack, split, float and resize ([Dockview](https://github.com/dockview/dockview)) |
| [`src/engine-lite.js`](../src/engine-lite.js), [`vendor/cc-lite.js`](../vendor/cc-lite.js) | The fallback interpreter and its adapter |
| [`src/sw.js`](../src/sw.js) | The service worker |
| [`image/build.mjs`](../image/build.mjs), [`image/cpp.mjs`](../image/cpp.mjs) | Build the disk image, and the extra one of the C++ page |
| [`build.mjs`](../build.mjs) | Builds the site |
| [`tests/`](../tests) | The tests described above |

Next: [Internals](internals.md).
