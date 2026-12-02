// The Format button's logic with the real clang-format: only white space may change, and lines are found again.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import * as clang from "@wasm-fmt/clang-format";
import { STYLES, format, sameCode, follow } from "../src/format.js";
import { EXAMPLES } from "../src/examples.js";

const MESSY = String.raw`#include <stdlib.h>
#include <stdio.h>
#define SWAP(a,b) do{int t=a;a=b;b=t;}while(0)
struct node{int v;struct node*next;};
char* s="a   b"; //a   comment
int class(int new){return new;}
enum{RED,GREEN=2};
int main(void){int t[2]={1,2};
for(int i=0;i<2;i++){if(t[i]>1)printf("%d\n",t[i]);}
return 0;}
`;
const ALLMAN = String.raw`#include <stdlib.h>
#include <stdio.h>
#define SWAP(a, b) \
    do             \
    {              \
        int t = a; \
        a = b;     \
        b = t;     \
    } while (0)
struct node
{
    int v;
    struct node *next;
};
char *s = "a   b"; //a   comment
int class(int new)
{
    return new;
}
enum
{
    RED,
    GREEN = 2
};
int main(void)
{
    int t[2] = { 1, 2 };
    for (int i = 0; i < 2; i++)
    {
        if (t[i] > 1)
            printf("%d\n", t[i]);
    }
    return 0;
}
`;

test("Allman, the style of Code::Blocks", () => assert.equal(format(clang, MESSY, "allman"), ALLMAN));

test("K&R: the brace of a function on its own line, the others not", () => {
  const out = format(clang, MESSY, "knr");
  assert.match(out, /^int main\(void\)\n\{$/m);
  assert.match(out, /^ {4}for \(int i = 0; i < 2; i\+\+\) \{$/m);
  assert.match(out, /^enum \{\n {4}RED,\n {4}GREEN = 2\n\};$/m);
});

test("LLVM and Google: two spaces, the star where each of them puts it", () => {
  assert.match(format(clang, MESSY, "llvm"), /^int main\(void\) \{\n {2}int t\[2\] = \{1, 2\};$/m);
  assert.match(format(clang, MESSY, "llvm"), /^char \*s = /m);
  assert.match(format(clang, MESSY, "google"), /^char\* s = /m);
});

test("the example programs are in the default style already", () => {
  for (const x of EXAMPLES) for (const f of x.files) assert.equal(format(clang, f.text, "allman"), f.text, `${x.id} ${f.name}`);
});

test("every style changes white space only, and a second time changes nothing", () => {
  const dir = new URL("./ref/", import.meta.url);
  const texts = [MESSY, ...readdirSync(dir).filter((n) => n.endsWith(".c")).map((n) => readFileSync(new URL(n, dir), "utf8").replace(/\r\n/g, "\n"))];
  assert.ok(texts.length > 15);
  for (const t of texts) for (const style of Object.keys(STYLES)) {
    const once = format(clang, t, style);
    assert.ok(sameCode(t, once), style);
    assert.equal(format(clang, once, style), once, style);
  }
});

test("code with mistakes in it is never damaged", () => {
  for (const t of ["int main( {  printf(\"x\n", "}}}} int x", "int main()\n{\n   printf(\"a\n   b\", 1,2);\n", "#define A(x \\\n", "/* not closed\nint a;\n"]) {
    assert.ok(sameCode(t, format(clang, t, "allman")), JSON.stringify(t));
  }
});

test("a formatter that changes more than white space is refused", () => {
  const bad = { format: (t) => t.replace("1", "2") };
  assert.throws(() => format(bad, "int a = 1;\n", "allman"), /more than the spacing/);
});

test("sameCode", () => {
  assert.ok(sameCode("int  a ;\n", "int a;"));
  assert.ok(sameCode("#define A \\\n  1\n", "#define A 1\n"));
  assert.ok(!sameCode("int a;", "int b;"));
});

test("follow: the same place in the other text", () => {
  const line = (text, n) => text.split("\n")[n - 1].trim();
  const startOf = (text, n) => text.split("\n").slice(0, n - 1).join("\n").length + (n > 1 ? 1 : 0);
  const lineAt = (text, at) => text.slice(0, at).split("\n").length;
  const go = (from, to, n) => line(to, lineAt(to, follow(from, to, startOf(from, n))));
  assert.equal(go(MESSY, ALLMAN, 6), "int class(int new)");
  assert.equal(go(MESSY, ALLMAN, 8), "int main(void)");
  assert.equal(go(MESSY, ALLMAN, 9), "for (int i = 0; i < 2; i++)");
  assert.equal(go(MESSY, ALLMAN, 10), "return 0;");
  assert.equal(go(ALLMAN, MESSY, 29), "for(int i=0;i<2;i++){if(t[i]>1)printf(\"%d\\n\",t[i]);}");      // a line inside goes to the line that holds it
  assert.equal(follow("a\n\n", "a", 3), 1);      // after the last character: the end
  assert.equal(follow("", "", 0), 0);
});
