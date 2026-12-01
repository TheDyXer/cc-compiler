// tools/md.mjs turns docs/*.md into the site's "How it works" pages.
import test from "node:test";
import assert from "node:assert/strict";
import { md } from "../tools/md.mjs";

test("headings get an id, paragraphs join their lines", () => {
  assert.equal(md("# The `gcc` engine\n\nOne line\nand the next.\n"), '<h1 id="the-gcc-engine">The <code>gcc</code> engine</h1>\n<p>One line and the next.</p>');
  assert.match(md("## 1. Why Code::Blocks differs, here"), /id="1-why-codeblocks-differs-here"/, "the anchor GitHub gives the same heading");
});

test("code blocks keep their text as it is, with < and & made safe", () => {
  assert.equal(md("```\nif (a < b && **p) {\n  [x](y)\n}\n```\n"), "<pre><code>if (a &lt; b &amp;&amp; **p) {\n  [x](y)\n}</code></pre>");
});

test("inline: code is not read as bold, text is made safe", () => {
  assert.equal(md("A **bold** word, `int **p` and a < b."), "<p>A <b>bold</b> word, <code>int **p</code> and a &lt; b.</p>");
  assert.equal(md("**`f()` runs first.** Then **`g`** does."), "<p><b><code>f()</code> runs first.</b> Then <b><code>g</code></b> does.</p>");
});

test("links: code as the text, rel on outside ones, addresses can be rewritten", () => {
  const link = (u) => (u.endsWith(".md") ? u.replace(".md", ".html") : u.startsWith("../") ? "https://example.org/" + u.slice(3) : u);
  assert.equal(md("See [`src/mi.js`](../src/mi.js), [the tour](how.md) and [here](#top).", link),
    '<p>See <a href="https://example.org/src/mi.js" rel="noopener"><code>src/mi.js</code></a>, <a href="how.html">the tour</a> and <a href="#top">here</a>.</p>');
});

test("lists: bullets and numbers, an indented line continues its item", () => {
  assert.equal(md("- one\n- two\n  goes on\n\n1. first\n2. second\n"), "<ul>\n<li>one</li>\n<li>two goes on</li>\n</ul>\n<ol>\n<li>first</li>\n<li>second</li>\n</ol>");
});

test("tables, and a table with a wrong number of cells is refused", () => {
  assert.equal(md("| Key | Does |\n| --- | --- |\n| `F7` | next line |\n"), '<div class="box"><table>\n<tr><th>Key</th><th>Does</th></tr>\n<tr><td><code>F7</code></td><td>next line</td></tr>\n</table></div>');
  assert.throws(() => md("| a | b |\n| --- | --- |\n| `x | y` | z |\n"), /every row needs 2 cells/);
});
