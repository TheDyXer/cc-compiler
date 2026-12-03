// The Format button: clang-format (WebAssembly, fetched on the first use), held to changing nothing but white space.
// Includes stay in their order, comments and strings stay in one piece.
const KEEP = "SortIncludes: Never, ReflowComments: Never, BreakStringLiterals: false";
// the two school styles: four spaces, and a long line stays one line, as in Code::Blocks
const SCHOOL = `IndentWidth: 4, AccessModifierOffset: -4, ColumnLimit: 0, AllowShortFunctionsOnASingleLine: None, AllowShortEnumsOnASingleLine: false, Cpp11BracedListStyle: false, ${KEEP}`;
export const STYLES = {
  allman: `{BasedOnStyle: LLVM, BreakBeforeBraces: Allman, ${SCHOOL}}`,
  knr: `{BasedOnStyle: LLVM, BreakBeforeBraces: Linux, ${SCHOOL}}`,
  llvm: `{BasedOnStyle: LLVM, ${KEEP}}`,
  google: `{BasedOnStyle: Google, ${KEEP}}`,
};

// a backslash at the end of a line (a macro that goes on) counts as white space: the formatter adds and removes those
const bare = (text) => text.replace(/\\\r?\n|\s/g, "");
export const sameCode = (a, b) => bare(a) === bare(b);

/** Where the code at offset `at` of `from` is in `to`, the same code with other white space. */
export function follow(from, to, at) {
  let n = bare(from.slice(0, at)).length;
  for (const m of to.matchAll(/(\\\r?\n|\s+)|\\|[^\\\s]+/g)) {
    if (m[1]) continue;
    if (n < m[0].length) return m.index + n;
    n -= m[0].length;
  }
  return to.length;
}

let loading = null;
/** The formatter, downloaded once; a failed download is tried again the next time. */
export function load() {
  if (!loading) loading = (async () => {
    const { FORMATTER } = await import("./build.js");
    const [clang, file] = await Promise.all([import(FORMATTER + "clang-format-web.js"), fetch(FORMATTER + "clang-format.bin")]);
    if (!file.ok) throw new Error(`the server answered ${file.status}`);
    await clang.default(await file.arrayBuffer());
    return clang;
  })().catch((e) => { loading = null; throw e; });
  return loading;
}

// "main.c" also for a .h file of a C project: clang-format reads that as C++, where `class` and `new` are not names
export function format(clang, text, style, cpp = false) {
  const out = clang.format(text, cpp ? "main.cpp" : "main.c", STYLES[style]);
  if (!sameCode(text, out)) throw new Error("it would change more than the spacing");
  return out;
}
