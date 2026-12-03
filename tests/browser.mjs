// Drives the built site (dist/site) in headless Chrome, like a person would: node tests/browser.mjs [gcc|lite|all]
// Not part of `npm test` (it needs Chrome and takes a while). Screenshots land in out/shots.
import { createServer } from "node:http";
import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { serve } from "../tools/serve.mjs";
import { openPage } from "../tools/chrome.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const shots = root + "out/shots/";
mkdirSync(shots, { recursive: true });
const which = process.argv[2] || "all";
// what the disk image costs a visitor: how many requests, how many bytes (local server only)
const img = { n: 0, bytes: 0 }, served = [];
const server = process.env.CC_URL ? null : await serve(0, { "/": root + "dist/site" }, (path, bytes) => { served.push(path); if (path.startsWith("/img/")) { img.n++; img.bytes += bytes; } });
const base = process.env.CC_URL || `http://127.0.0.1:${server.address().port}/`;      // a free port: two runs do not get in each other's way
const imgCost = () => `image: ${img.n} requests, ${(img.bytes / 1048576).toFixed(1)} MB`;

// small helpers that live in the page
const HELPERS = `window.T = {
  q: (s) => document.querySelector(s),
  state: () => document.getElementById("state").textContent,
  out: () => document.getElementById("out").textContent,
  chip: () => document.getElementById("engine").dataset.kind + "|" + document.getElementById("engine").textContent,
  key: (k, o = {}) => document.dispatchEvent(new KeyboardEvent("keydown", Object.assign({ key: k, bubbles: true, cancelable: true }, o))),
  click: (s) => { const e = document.querySelector(s); if (!e) throw new Error("no element " + s); e.click(); },
  example: (id) => { const s = document.getElementById("examples"); s.value = id; s.dispatchEvent(new Event("change")); },
  type: (text) => { const i = document.getElementById("in"); i.value = text; document.getElementById("in-form").requestSubmit(); },
  rows: (n) => [...document.querySelectorAll(".grp:nth-of-type(" + n + ") .row")].map((r) => r.querySelector(".n").textContent + "=" + r.querySelector(".v").textContent),
  chg: () => [...document.querySelectorAll("#tree .row.chg .n")].map((n) => n.textContent),
  stack: () => [...document.querySelectorAll("#stack .fr b")].map((b) => b.textContent),
  tab: (name) => { const t = [...document.querySelectorAll(".tab .nm")].find((x) => x.textContent === name); if (!t) throw new Error("no tab " + name); t.click(); },
  bp: (line) => document.querySelector('#lines .ln[data-l="' + line + '"]').click(),
  setCode: (text) => { const s = document.getElementById("src"); s.value = text; s.dispatchEvent(new Event("input")); },
  msgs: () => [...document.querySelectorAll("#build .msg")].map((m) => m.querySelector(".where").textContent + " " + m.querySelector(".sev").textContent + " " + m.querySelector(".what").textContent),
  hist: () => ({ shown: !document.getElementById("hist").hidden, at: document.getElementById("h-at").textContent }),
  back: () => document.getElementById("h-back").click(),
  fwd: () => document.getElementById("h-fwd").click(),
  now: () => document.getElementById("h-now").click(),
  vis: () => document.querySelector('.key[data-act="visual"]').click(),
  slide: (v) => { const p = document.getElementById("h-pos"); p.value = String(v); p.dispatchEvent(new Event("input")); return +p.max; },
}; true`;

async function scenario(name, query, engineKind) {
  const t0 = Date.now();
  const page = await openPage(base + query);
  const log = (m) => console.log(`[${name} ${((Date.now() - t0) / 1000).toFixed(1)}s] ${m}`);
  const state = (re, ms = 30000) => page.wait(`${re}.test(T.state()) && T.state()`, ms);
  try {
    await page.wait("document.readyState === 'complete'");
    await page.run(HELPERS);
    const chip = await page.wait(`T.chip().startsWith("${engineKind}|") && T.chip()`, 90000);
    log("engine ready: " + chip + (server ? " | " + imgCost() : ""));
    if (server) assert.ok(!served.some((p) => /^\/img\/cpp-/.test(p)), "the C page downloads nothing of C++");
    await page.shot(`${shots}${name}-1-ready.png`);

    // 1. Run the first example
    await page.run(`T.key("F9")`);
    log(await state("/^Finished/"));
    let out = await page.run("T.out()");
    assert.match(out, /Hello, world!\n1 squared is 1\n[\s\S]*5 squared is 25\n\nProcess returned 0 \(0x0\)\n$/);

    // 2. The debugger on the "find the bug" example
    await page.run(`T.example("bug")`);
    await page.wait(`document.getElementById("ask").open`);
    await page.run(`T.click("#ask-yes")`);
    await page.wait(`document.querySelectorAll(".tab .nm").length === 3`);
    await page.run(`T.tab("week.c"); T.bp(24)`);
    await page.run(`T.key("F8")`);
    log(await state("/^Paused in coldest\\(\\), week\\.c line 24 \\(breakpoint\\)/"));
    await page.wait(`T.rows(1).length >= 2 && T.rows(2).length >= 2`, 10000);
    const args = await page.run("T.rows(1)"), locals = await page.run("T.rows(2)");
    log("args " + args.join(" ") + " | locals " + locals.join(" ") + " | stack " + (await page.run("T.stack()")).join(" < "));
    assert.ok(args.includes("n=7") && /^t=/.test(args[0]), args.join(","));
    assert.ok(locals.includes("best=14") && locals.includes("i=1"), locals.join(","));
    assert.deepEqual(await page.run("T.stack()"), ["coldest", "main"]);
    await page.shot(`${shots}${name}-2-paused.png`);
    // a watch, then Next line, then Step out with the returned value
    await page.run(`document.getElementById("watch-in").value = "t[i] - best"; document.getElementById("watch-form").requestSubmit()`);
    await page.wait(`T.rows(3).some((r) => r === "t[i] - best=3")`, 10000);
    await page.run(`T.key("F7")`);
    log(await state("/^Paused in coldest\\(\\), week\\.c line 22/"));
    await page.run(`T.click("#clear-bp")`);          // or Step out would stop at the breakpoint in the loop again
    await page.run(`T.key("F7", { ctrlKey: true })`);
    const ret = await state("/^Paused in main\\(\\), main\\.c line 14/");
    log(ret + (server ? " | " + imgCost() : ""));
    if (engineKind === "gcc") assert.match(ret, /coldest\(\) returned 14/);
    await page.run(`T.key("F8", { shiftKey: true })`);
    await state("/^Stopped/");

    // 3. Keyboard input
    await page.run(`T.example("input")`);
    await page.wait(`document.getElementById("ask").open`);
    await page.run(`T.click("#ask-yes")`);
    await page.wait(`document.querySelectorAll(".tab .nm").length === 1`);
    await page.run(`T.key("F9")`);
    await page.wait(`/Your name: $/.test(T.out())`, 20000);
    await page.run(`T.type("Ada")`);
    await page.wait(`/How many numbers, Ada\\? $/.test(T.out())`, 10000);
    await page.run(`T.type("2")`);
    await page.wait(`/Number 1: $/.test(T.out())`, 10000);
    await page.run(`T.type("3")`);
    await page.wait(`/Number 2: $/.test(T.out())`, 10000);
    await page.run(`T.type("4.5")`);
    log(await state("/^Finished/"));
    out = await page.run("T.out()");
    assert.match(out, /Your name: Ada\nHow many numbers, Ada\? 2\nNumber 1: 3\nNumber 2: 4\.5\nAverage: 3\.75\n/);
    await page.shot(`${shots}${name}-3-input.png`);

    // 4. A build error is listed and its line is marked
    await page.run(`T.setCode('#include <stdio.h>\\nint main(void)\\n{\\n    printf("x")\\n    return 0;\\n}\\n')`);
    await page.run(`T.key("F9", { ctrlKey: true })`);
    log(await state("/^Build failed: 1 error/"));
    const msgs = await page.run("T.msgs()");
    log("messages: " + msgs.join(" || "));
    assert.ok(msgs.some((m) => /^main\.c:[45] error /.test(m)), msgs.join("|"));
    assert.ok(await page.run(`!!document.querySelector("#lines .ln.error")`));
    await page.shot(`${shots}${name}-4-error.png`);

    // 5. Phone width
    await page.size(390, 844, true);
    await page.run(`T.example("hello")`);
    await page.wait(`document.getElementById("ask").open`);
    await page.run(`T.click("#ask-yes")`);
    await state("/^Ready$/");          // the question is closed and the example is in
    await page.run(`T.key("F9")`);
    log(await state("/^Finished/"));
    await page.shot(`${shots}${name}-5-phone.png`);
    // on the live site Cloudflare adds two scripts of its own to the page (analytics beacon, bot check); the site's
    // content policy blocks both on purpose, and Chrome reports each block as an error
    const bad = page.logs.filter((l) => /^(EXCEPTION|error)/.test(l) && !/favicon|cloudflareinsights|Executing inline script violates|\/u\/m\.js/.test(l));      // u/m.js: the analytics script, only on the real server
    assert.deepEqual(bad, [], "nothing went wrong in the page's console");
    log("OK");
    return true;
  } catch (e) {
    console.log(`[${name}] FAILED: ${e.message}`);
    console.log("state:", await page.run("typeof T === 'object' ? T.state() + ' || chip ' + T.chip() : document.title").catch(() => "?"));
    console.log("console:", JSON.stringify(await page.run("typeof T === 'object' ? T.out().slice(-400) : ''").catch(() => "?")));
    console.log(page.logs.slice(-12).join("\n"));
    await page.shot(`${shots}${name}-FAILED.png`).catch(() => {});
    return false;
  } finally { await page.close(); }
}

// Looking back: every stop is kept, the bar goes back and forth, and the history outlives the program.
async function history(name, query, engineKind) {
  const t0 = Date.now();
  const page = await openPage(base + query);
  const log = (m) => console.log(`[${name} ${((Date.now() - t0) / 1000).toFixed(1)}s] ${m}`);
  const state = (re, ms = 30000) => page.wait(`${re}.test(T.state()) && T.state()`, ms);
  // the n-th stop is kept once its values are on screen
  const stopN = async (n, ms = 20000) => { await page.wait(`T.hist().at === "stop ${n} of ${n}"`, ms); return { state: await page.run("T.state()"), rows: await page.run("T.rows(2)") }; };
  const seen = async () => ({ state: await page.run("T.state()"), rows: await page.run("T.rows(2)") });
  try {
    await page.wait("document.readyState === 'complete'");
    await page.run(HELPERS);
    await page.wait(`T.chip().startsWith("${engineKind}|")`, 90000);

    // 1. four stops in coldest(), then back two, forward one, back to now
    await page.run(`T.example("bug")`);
    await page.wait(`document.getElementById("ask").open`);
    await page.run(`T.click("#ask-yes")`);
    await page.wait(`document.querySelectorAll(".tab .nm").length === 3`);
    await page.run(`T.tab("week.c"); T.bp(24); T.key("F8")`);
    const s = [null, await stopN(1, 90000)];          // the first Debug of a visit fetches gdb (slow over the internet)
    assert.match(s[1].state, /^Paused in coldest\(\), week\.c line 24 \(breakpoint\)/);
    for (let n = 2; n <= 4; n++) { await page.run(`T.key("F7")`); s[n] = await stopN(n); }
    log("stops: " + s.slice(1).map((x) => x.state.replace(/^Paused in coldest\(\), week\.c /, "")).join(" | "));
    assert.equal((await page.run("T.hist()")).shown, true);
    await page.run("T.back(); T.back()");
    assert.deepEqual(await seen(), { state: "Looking back: " + s[2].state, rows: s[2].rows });
    assert.equal((await page.run("T.hist()")).at, "stop 2 of 4");
    await page.run("T.fwd()");
    assert.deepEqual(await seen(), { state: "Looking back: " + s[3].state, rows: s[3].rows });
    await page.run("T.now()");
    assert.deepEqual(await seen(), s[4]);

    // 2. while looking back, Next line goes forward through what was kept; at now it runs the program again
    await page.run(`T.back(); T.key("F7")`);
    assert.deepEqual(await seen(), s[4]);
    assert.equal((await page.run("T.hist()")).at, "stop 4 of 4");
    await page.run(`T.key("F7")`);
    s[5] = await stopN(5);
    assert.notEqual(s[5].state, s[4].state);

    // 3. Stop while looking back: the console is the whole run plus [stopped], not the past moment
    await page.run(`T.back(); T.key("F8", { shiftKey: true })`);
    await state("/^Stopped/");
    const out = await page.run("T.out()");
    assert.match(out, /^Warmest: 24\n[\s\S]*\n\[stopped\]\n$/);

    // 4. the history outlives the program; an edit clears it and leaves no arrow on the code
    assert.equal((await page.run("T.hist()")).shown, true);
    await page.run("T.back()");
    assert.equal(await page.run("T.state()"), "Looking back: " + s[5].state);
    assert.ok(!(await page.run("T.out()")).includes("[stopped]"), "the console shows that moment, before the Stop");
    await page.run(`T.setCode("int main(void)\\n{\\n    return 0;\\n}\\n")`);
    assert.equal((await page.run("T.hist()")).shown, false);
    assert.equal(await page.run(`document.getElementById("pc").style.display`), "none");

    // 5. Visualize keeps every line of a whole run; the slider shows the console as it was at each step
    const example = async (id, files) => {
      await page.run(`T.example("${id}")`);
      await page.wait(`document.getElementById("ask").open`);
      await page.run(`T.click("#ask-yes")`);
      await page.wait(`document.querySelectorAll(".tab .nm").length === ${files}`);
      await state("/^Ready$/");
    };
    await example("hello", 1);
    await page.run("T.vis()");
    log("Visualize hello: " + (await state("/^Finished/", 60000)));
    const full = await page.run("T.out()");
    assert.match(full, /Hello, world!\n1 squared is 1\n[\s\S]*5 squared is 25\n\nProcess returned 0 \(0x0\)\n$/);
    assert.equal((await page.run("T.hist()")).at, "end");
    const max = await page.run("T.slide(0)");
    log(`kept ${max} steps`);
    assert.ok(max > 10, "every line was kept");
    assert.match(await page.run("T.state()"), /^Looking back: Paused in main\(\), main\.c line \d+/);
    assert.equal(await page.run("T.out()"), "");
    await page.run(`T.slide(${Math.floor(max / 2)})`);
    const mid = await page.run("T.out()");
    assert.ok(mid.length > 0 && mid.length < full.length && full.startsWith(mid), JSON.stringify(mid));
    await page.run("T.now()");
    assert.equal(await page.run("T.out()"), full);

    // 6. input during Visualize: the recording waits for it, then goes on to the end
    // between two kept steps the program is paused and the Input line is off, as for a person: type once it is on
    const answer = async (prompt, text) => {
      await page.wait(`${prompt}.test(T.out()) && !document.getElementById("in").disabled`, 60000);
      await page.run(`T.type(${JSON.stringify(text)})`);
    };
    await example("input", 1);
    await page.run("T.vis()");
    await answer("/Your name: $/", "Ada");
    await answer("/How many numbers, Ada\\? $/", "2");
    await answer("/Number 1: $/", "3");
    await answer("/Number 2: $/", "4.5");
    log("Visualize with input: " + (await state("/^Finished/", 60000)));
    assert.match(await page.run("T.out()"), /Your name: Ada\nHow many numbers, Ada\? 2\nNumber 1: 3\nNumber 2: 4\.5\nAverage: 3\.75\n/);

    if (engineKind === "gcc") {          // the Lite interpreter has no Pause key, and the crash text below is gcc's
      // 7. a loop that never ends: Pause ends the recording and the program stays paused, also inside a one-line loop
      for (const loop of ["int main(void)\n{\n    volatile long n = 0;\n    while (1)\n    {\n        n++;\n    }\n    return 0;\n}\n", "int main(void)\n{\n    for (;;);\n}\n"]) {
        await page.run(`T.setCode(${JSON.stringify(loop)}); T.vis()`);
        await state("/^Visualize/", 30000);
        await new Promise((r) => setTimeout(r, 2000));
        await page.run(`T.click('.key[data-act="pause"]')`);
        const p = await state("/^Paused in main\\(\\)/", 10000);
        await new Promise((r) => setTimeout(r, 1500));
        assert.equal(await page.run("T.state()"), p, "the recording ended at the Pause");
        log(`Pause during Visualize: ${p} (${(await page.run("T.hist()")).at})`);
        await page.run("T.back()");
        assert.match(await page.run("T.state()"), /^Looking back: /);
        await page.run(`T.key("F8", { shiftKey: true })`);
        await state("/^Stopped/", 5000);
      }
      // 8. a crash ends the recording on the crashing line, and Back still works
      await page.run(`T.setCode(${JSON.stringify('#include <string.h>\nint main(void)\n{\n    char *p = 0;\n    strcpy(p, "boom");\n    return 0;\n}\n')}); T.vis()`);
      log("Visualize a crash: " + (await state("/^Crashed in .*main\\.c line 5/", 30000)));
      await page.wait(`!document.getElementById("h-back").disabled`, 5000);      // its values are in
      await page.run("T.back()");
      assert.match(await page.run("T.state()"), /^Looking back: /);
      await page.run(`T.key("F8", { shiftKey: true })`);
      await state("/^Stopped/", 5000);
    }

    // ---- what the review found ----
    const loop = "int main(void)\n{\n    volatile long n = 0;\n    while (1)\n    {\n        n++;\n    }\n    return 0;\n}\n";
    // 9. the bar works after a Build, and Open files over a tab clears the history
    await example("bug", 3);
    await page.run(`T.tab("week.c"); T.bp(24); T.key("F8")`);
    await stopN(1);
    await page.run(`T.key("F7")`);
    await stopN(2);
    await page.run(`T.key("F9", { ctrlKey: true })`);
    await state("/^Build finished/");
    assert.equal(await page.run(`document.getElementById("h-back").disabled`), false, "Back works after a Build");
    await page.run(`T.click("#clear-bp")`);
    await page.run(`const dt = new DataTransfer(); dt.items.add(new File(["int main(void)\\n{\\n    return 1;\\n}\\n"], "week.c")); const i = document.getElementById("open-in"); i.files = dt.files; i.dispatchEvent(new Event("change"))`);
    await page.wait(`document.getElementById("hist").hidden`, 5000);

    // 10. a screen reader hears Visualize once, the slider says which stop, focus stays in the bar
    await example("hello", 1);
    await page.run(`window.SAID = []; new MutationObserver(() => SAID.push(T.state())).observe(document.getElementById("state"), { childList: true, characterData: true, subtree: true }); T.vis()`);
    await state("/^Finished/", 60000);
    const seq = (await page.run("SAID")).filter((t, i, a) => t !== a[i - 1]);
    assert.equal(seq.filter((t) => /^Visualize/.test(t)).length, 1, JSON.stringify(seq.slice(0, 8)));
    assert.ok(!seq.some((t) => /^(Paused|Running)/.test(t)), JSON.stringify(seq.slice(0, 8)));
    assert.equal(await page.run(`document.getElementById("h-pos").getAttribute("aria-valuetext")`), (await page.run("T.hist()")).at);
    assert.ok(await page.run(`!!document.querySelector("#h-back [aria-hidden]") && !!document.querySelector("#h-fwd [aria-hidden]")`), "the arrows are not read out");
    await page.run(`T.back(); document.getElementById("h-now").focus(); T.now()`);
    assert.equal(await page.run("document.activeElement.id"), "h-pos", "focus stays in the bar when its button turns off");

    if (engineKind === "gcc") {
      // 11. Pause right after a stop, before its values arrive: the recording ends there and the keys come back
      await page.run(`T.setCode(${JSON.stringify(loop)})`);
      await page.run(`window.STOPS = 0; window.PZ = new MutationObserver(() => { if (document.getElementById("pc").style.display === "none" || !document.getElementById("in").disabled) return; if (++STOPS === 3) { PZ.disconnect(); T.click('.key[data-act="pause"]'); } }); PZ.observe(document.getElementById("pc"), { attributes: true }); T.vis()`);
      const p11 = await state("/^Paused in main\\(\\)/", 15000);
      await new Promise((r) => setTimeout(r, 1000));
      assert.equal(await page.run("T.state()"), p11, "the recording ended at the Pause");
      assert.equal(await page.run(`document.querySelector('.key[data-act="next"]').disabled`), false, "the keys work again");
      await page.run(`T.key("F8", { shiftKey: true })`);
      await state("/^Stopped/", 5000);

      // 12. Back while a stop's values are still on their way: ignored, and the history stays right
      await example("bug", 3);
      await page.run(`T.tab("week.c"); T.bp(24); T.key("F8")`);
      await stopN(1);
      await page.run(`T.key("F7")`);
      const r2 = await stopN(2);
      await page.run(`window.BK = new MutationObserver(() => { if (document.getElementById("pc").style.display === "none") return; BK.disconnect(); T.back(); }); BK.observe(document.getElementById("pc"), { attributes: true }); T.key("F7")`);
      await stopN(3);
      const r3 = await seen();
      assert.ok(!/^Looking back/.test(r3.state), r3.state);
      const pcLine = await page.run(`Math.round(parseFloat(/translateY\\(([-\\d.]+)px\\)/.exec(document.getElementById("pc").style.transform)[1]) / 21) + 1`);
      assert.equal(pcLine, +/line (\d+)/.exec(r3.state)[1], "the arrow is on the line the status names");
      await page.run("T.back()");
      assert.deepEqual(await seen(), { state: "Looking back: " + r2.state, rows: r2.rows });
      await page.run(`T.key("F8", { shiftKey: true })`);
      await state("/^Stopped/", 5000);
      await page.run(`T.click("#clear-bp")`);

      // 13. a line number clicked while Visualize steps over a slow line: the breakpoint waits for the end of the
      //     recording, and no step is skipped
      await example("hello", 1);
      await page.run(`T.setCode(${JSON.stringify("#include <unistd.h>\nint main(void)\n{\n    int a = 1;\n    usleep(800000);\n    a = 2;\n    a = 3;\n    a = 4;\n    return a;\n}\n")})`);
      await page.run("T.vis()");
      await state("/^Finished/", 60000);
      const n0 = await page.run(`+document.getElementById("h-pos").max`);
      await page.run("T.vis()");
      await page.wait(`T.hist().at === "2 steps kept"`, 30000);       // stopped on the usleep line: the next step takes 0.8 s
      await new Promise((r) => setTimeout(r, 300));
      await page.run("T.bp(8)");
      await state("/^Finished/", 60000);
      assert.equal(await page.run(`+document.getElementById("h-pos").max`), n0, `as many steps as without the click (${n0})`);
      await page.run(`T.click("#clear-bp")`);
    } else {
      // 14. Lite runs a quick step at once, inside the call: Visualize must still give the page a turn now and then
      //     (it draws, and Stop is heard). Also the 1,000-step limit.
      const quick = "int main(void)\n{\n    long s = 0;\n    for (int i = 0; i < 100000; i++)\n    {\n        s += i;\n    }\n    return 0;\n}\n";
      await page.run(`T.setCode(${JSON.stringify(quick)}); window.BEAT = [performance.now()]; window.HB = setInterval(() => BEAT.push(performance.now()), 5); T.vis()`);
      await state("/^Visualize kept 1000 steps/", 30000);
      const gap = await page.run(`clearInterval(HB); BEAT.push(performance.now()); Math.round(Math.max(...BEAT.slice(1).map((t, i) => t - BEAT[i])))`);
      log(`Lite Visualize: 1,000 quick steps; the page's longest freeze was ${gap} ms`);
      assert.ok(gap < 150, `${gap} ms`);
      assert.equal((await page.run("T.hist()")).at, "stop 1000 of 1000");
      await page.run(`T.key("F8", { shiftKey: true })`);
      await state("/^Stopped/", 10000);
    }
    // 15. what changed since the stop before is marked: at each stop, and the same when looking back
    await page.run(`T.setCode(${JSON.stringify("int main(void)\n{\n    int a = 1;\n    int b = 2;\n    int t[3] = {0, 0, 0};\n    a = 5;\n    t[1] = 6;\n    b = 7;\n    return a + b + t[1];\n}\n")})`);
    await page.run(`document.getElementById("watch-in").value = "b * 2"; document.getElementById("watch-form").requestSubmit(); T.key("F7")`);
    await stopN(1, 90000);
    const marked = [await page.run("T.chg()")];
    let n15 = 1;          // gcc stops once more at the start, on the {
    while (!/line 9$/.test(await page.run("T.state()"))) { await page.run(`T.key("F7")`); await stopN(++n15); marked.push(await page.run("T.chg()")); }
    assert.deepEqual(marked[0], [], "nothing is marked at the first stop");
    assert.deepEqual(marked.slice(-3).map((m) => m.map((n) => n.replace(/[^a-z0-9]/g, ""))), [["a"], ["t", "1"], ["b", "b2"]], JSON.stringify(marked));
    for (let n = n15 - 1; n >= 1; n--) { await page.run("T.back()"); assert.deepEqual(await page.run("T.chg()"), marked[n - 1], `looking back at stop ${n}`); }
    await page.run("T.now()");
    assert.deepEqual(await page.run("T.chg()"), marked[n15 - 1]);
    await page.run(`T.key("F8", { shiftKey: true }); document.querySelector("#tree [data-rm]").click()`);

    // 16. 1,000 stops of a big array are kept without 1,000 copies of it, also when every second stop is in another function
    if (engineKind === "lite") {
      const used = async () => { for (let i = 0; i < 3; i++) await page.send("HeapProfiler.collectGarbage"); return (await page.send("Runtime.getHeapUsage")).result.usedSize / 1048576; };
      await page.run(`T.setCode(${JSON.stringify("int one(int v)\n{\n    return v + 1;\n}\nint main(void)\n{\n    int a[50][50];\n    int i, j;\n    for (i = 0; i < 50; i++)\n        for (j = 0; j < 50; j++)\n            a[i][j] = one(i);\n    return 0;\n}\n")})`);
      const before = await used();
      await page.run("T.vis()");
      await state("/^Visualize kept 1000 steps/", 60000);
      const grown = Math.round(await used() - before);
      log(`1,000 stops with int a[50][50]: ${grown} MB`);
      assert.ok(grown < 25, `${grown} MB`);       // 2,500 values x 1,000 stops were about 130 MB
      // and each stop still shows its own values
      const cell = (step) => page.run(`T.slide(${step}); T.rows(2).find((r) => r.startsWith("a="))`);
      assert.equal(await cell(0) === await cell(999), false);
      await page.run(`T.key("F8", { shiftKey: true })`);
      await state("/^Stopped/", 10000);
    }
    log("OK");
    return true;
  } catch (e) {
    console.log(`[${name}] FAILED: ${e.message}`);
    console.log("state:", await page.run("typeof T === 'object' ? T.state() + ' || chip ' + T.chip() : document.title").catch(() => "?"));
    console.log("console:", JSON.stringify(await page.run("typeof T === 'object' ? T.out().slice(-300) : ''").catch(() => "?")));
    console.log(page.logs.slice(-10).join("\n"));
    await page.shot(`${shots}${name}-FAILED.png`).catch(() => {});
    return false;
  } finally { await page.close().catch(() => {}); }
}

// What a public page meets: programs that never end, programs that print without end, a crash, and the
// compiler's files not arriving at all.
async function rough() {
  const name = "rough", t0 = Date.now();
  const log = (m) => console.log(`[${name} ${((Date.now() - t0) / 1000).toFixed(1)}s] ${m}`);
  let page = await openPage(base);
  const state = (re, ms = 30000) => page.wait(`${re}.test(T.state()) && T.state()`, ms);
  const code = (text) => page.run(`T.setCode(${JSON.stringify(text)})`);
  // the page must answer while the program runs: a round trip through its event loop, in ms
  const lag = () => page.run(`new Promise((ok) => { const a = performance.now(); setTimeout(() => ok(Math.round(performance.now() - a)), 0); })`);
  try {
    await page.wait("document.readyState === 'complete'");
    await page.run(HELPERS);
    await page.wait(`T.chip().startsWith("gcc|")`, 120000);

    // 1. prints without end: the console keeps up, Stop works at once
    await code('#include <stdio.h>\nint main(void)\n{\n    long n = 0;\n    while (1)\n    {\n        printf("line %ld\\n", n++);\n    }\n    return 0;\n}\n');
    await page.run(`T.key("F9")`);
    await state("/^Running/");                               // the engine's own word that the program is up
    await new Promise((r) => setTimeout(r, 2500));
    const flood = await page.run("T.out().length"), late = await lag();
    log(`output flood: ${flood} characters on screen after 2.5 s, page answers in ${late} ms`);
    assert.ok(flood > 1000 && flood <= 310000, "the console shows the output and keeps its size bounded");
    assert.ok(late < 400, `the page stays usable under a flood (${late} ms)`);
    await page.run(`T.key("F8", { shiftKey: true })`);
    log(await state("/^Stopped/", 5000));

    // 2. never ends, prints nothing: Stop works; under the debugger Pause shows the line
    await code("int main(void)\n{\n    volatile long n = 0;\n    while (1)\n    {\n        n++;\n    }\n    return 0;\n}\n");
    await page.run(`T.key("F9")`);
    await state("/^Running/");
    await new Promise((r) => setTimeout(r, 1500));
    assert.ok((await lag()) < 400, "the page stays usable while the program spins");
    await page.run(`T.key("F8", { shiftKey: true })`);
    log("spinning program: " + (await state("/^Stopped/", 5000)));
    await page.run(`T.key("F8")`);
    await state("/^(Starting the debugger|Running)/");
    await page.run(`T.click('.key[data-act="pause"]')`);          // at once, while gdb is still starting the program: the Pause must hold
    // so early the program is still being loaded: gdb then goes on to main's first line (line 3) and stops there
    const early = await state("/^Paused in main\\(\\), main\\.c line 3/", 60000);
    log("Pause at the start: " + early);
    await page.run(`T.key("F8")`);
    await state("/^Running/");
    await new Promise((r) => setTimeout(r, 1200));
    await page.run(`T.click('.key[data-act="pause"]')`);          // and in the middle of the loop
    const paused = await state("/^Paused in main\\(\\), main\\.c line [4-7] \\(paused\\)/", 15000);
    await page.wait(`T.rows(2).some((r) => /^n=[1-9]/.test(r))`, 5000);
    log(paused + " | " + (await page.run("T.rows(2)")).join(" "));
    // a breakpoint set while it runs is hit after Continue
    await page.run(`T.bp(6); T.key("F8")`);
    log(await state("/^Paused in main\\(\\), main\\.c line 6 \\(breakpoint\\)/", 10000));
    await page.run(`T.key("F8", { shiftKey: true })`);
    await state("/^Stopped/", 5000);
    await page.run(`T.click("#clear-bp")`);

    // 3. a crash: Run names the signal, Debug stops on the line
    await code("#include <string.h>\nint main(void)\n{\n    char *p = 0;\n    strcpy(p, \"boom\");\n    return 0;\n}\n");
    await page.run(`T.key("F9")`);
    log(await state("/^Crashed: Segmentation fault/", 15000));
    await page.run(`T.key("F8")`);
    const crash = await state("/^Crashed in /", 15000);
    log(crash);
    assert.match(crash, /main\.c line 5: Segmentation fault$/);     // inside strcpy, shown at the caller's line
    assert.ok(await page.run(`document.getElementById("pc").dataset.kind`), "the line is marked");
    await page.run(`T.key("F8", { shiftKey: true })`);
    // endless recursion: Debug stops at the crash in seconds; the call stack lists the newest calls and says so
    await code("int f(int n)\n{\n    return f(n + 1) + n;\n}\nint main(void)\n{\n    return f(0);\n}\n");
    await page.run(`T.key("F8")`);
    log(await state("/^Crashed in f\\(\\), main\\.c line [1-3]/", 30000));
    await page.wait(`T.stack().length === 200`, 10000);
    assert.equal(await page.run(`document.querySelector("#stack li:last-child").textContent`), "… and more calls before these: only the newest 200 are listed.");
    await page.run(`T.key("F8", { shiftKey: true })`);

    // 4. the Options box: -Werror turns the unused variable into an error
    await code("int main(void)\n{\n    int unused;\n    return 0;\n}\n");
    await page.run(`T.click("#opts-btn"); document.getElementById("flags").value = "-Wall -Werror"; document.querySelector('#opts button[value="save"]').click()`);
    await state("/^Options saved/", 5000);
    await page.run(`T.key("F9", { ctrlKey: true })`);
    log(await state("/^Build failed/", 15000));
    await page.run(`T.click("#opts-btn"); T.click("#flags-default"); document.querySelector('#opts button[value="save"]').click()`);
    await state("/^Options saved/", 5000);
    await page.run(`T.key("F9", { ctrlKey: true })`);
    log(await state("/^Build finished with 1 warning/", 15000));

    // 5. what the user typed is still there after a reload, and the second start is quick
    const again = Date.now();
    await page.run("location.reload()");
    await page.wait("document.readyState === 'complete' && typeof T === 'undefined'");
    await page.run(HELPERS);
    await page.wait(`T.chip().startsWith("gcc|")`, 60000);
    log(`reload: compiler ready again after ${((Date.now() - again) / 1000).toFixed(1)} s`);
    assert.match(await page.run(`document.getElementById("src").value`), /int unused;/);
    await page.close();

    // 6. the kernel never arrives: the page says so and goes on with the small interpreter
    page = await openPage("about:blank");
    await page.send("Network.enable");
    await page.send("Network.setBlockedURLs", { urls: ["*kernel.bin*"] });
    await page.send("Page.navigate", { url: base });
    await page.wait("document.readyState === 'complete' && !!document.getElementById('engine')");
    await page.run(HELPERS);
    await page.wait(`T.chip().startsWith("lite|")`, 60000);
    const said = await page.run(`document.getElementById("notice").hidden ? "" : document.getElementById("notice-text").textContent`);
    log("fallback: " + said.slice(0, 110) + "…");
    assert.match(said, /^The full compiler could not start: .* small built-in C interpreter/);
    await page.run(`T.example("hello")`);
    await page.wait(`document.getElementById("ask").open`);
    await page.run(`T.click("#ask-yes")`);
    await state("/^Ready$/");
    await page.run(`T.key("F9")`);
    log(await state("/^Finished/"));
    assert.match(await page.run("T.out()"), /5 squared is 25/);
    log("OK");
    return true;
  } catch (e) {
    console.log(`[${name}] FAILED: ${e.message}`);
    console.log("state:", await page.run("typeof T === 'object' ? T.state() + ' || chip ' + T.chip() : document.title").catch(() => "?"));
    console.log("console:", JSON.stringify(await page.run("typeof T === 'object' ? T.out().slice(-300) : ''").catch(() => "?")));
    console.log(page.logs.slice(-10).join("\n"));
    await page.shot(`${shots}${name}-FAILED.png`).catch(() => {});
    return false;
  } finally { await page.close().catch(() => {}); }
}

// The service worker: a second visit downloads nothing of the image again, and with the server gone the page
// still opens, builds, runs and debugs. Local server only (it is shut down half way), so it runs last.
async function offline() {
  const name = "offline", t0 = Date.now();
  const log = (m) => console.log(`[${name} ${((Date.now() - t0) / 1000).toFixed(1)}s] ${m}`);
  const page = await openPage(base);
  const state = (re, ms = 30000) => page.wait(`${re}.test(T.state()) && T.state()`, ms);
  const visit = async () => {
    await page.send("Page.navigate", { url: base });
    await page.wait("document.readyState === 'complete' && typeof T === 'undefined' && !!document.getElementById('engine')");
    await page.run(HELPERS);
    await page.wait(`T.chip().startsWith("gcc|")`, 60000);
  };
  // Run, then Debug to a breakpoint in square() and Stop: everything a normal session reads from the image
  const use = async () => {
    await page.run(`T.example("hello")`);
    await page.wait(`document.getElementById("ask").open`);
    await page.run(`T.click("#ask-yes")`);
    await state("/^Ready$/");
    await page.run(`T.key("F9")`);
    await state("/^Finished/");
    assert.match(await page.run("T.out()"), /5 squared is 25/);
    await page.run(`T.bp(5); T.key("F8")`);
    await state("/^Paused in square\\(\\), main\\.c line 5 \\(breakpoint\\)/", 60000);
    await page.wait(`T.rows(1).includes("n=1")`, 10000);
    await page.run(`T.key("F8", { shiftKey: true })`);
    await state("/^Stopped/");
    await page.run(`T.click("#clear-bp")`);
  };
  try {
    await page.wait("document.readyState === 'complete'");
    await page.run(HELPERS);
    await page.wait(`T.chip().startsWith("gcc|")`, 120000);
    assert.ok(await page.run("!!navigator.serviceWorker.controller"), "the service worker took over before the compiler started");
    await use();
    const first = { ...img };
    log(`first visit: ${imgCost()}`);

    const again = Date.now();
    await visit();
    const ready = Date.now() - again;
    await use();
    log(`second visit: compiler ready after ${(ready / 1000).toFixed(1)} s; ${img.n - first.n} more image requests (${((img.bytes - first.bytes) / 1048576).toFixed(1)} MB)`);
    assert.equal(img.n - first.n, 0, "a second visit takes the image from what the first one kept");

    // keep everything, then pull the plug
    await page.run(`T.click("#help-btn"); T.click("#offline-btn")`);
    const done = await page.wait(`/^(Done|That did not work|This browser)/.test(document.getElementById("offline-say").textContent) && document.getElementById("offline-say").textContent`, 180000);
    log(`keep everything: ${done} (${imgCost()})`);
    assert.match(done, /^Done/);
    server.closeAllConnections();
    await new Promise((r) => server.close(r));
    const refused = await fetch(base).then(() => false, () => true);
    assert.ok(refused, "the server is really gone");

    await visit();
    log("the page opened and the compiler started with the server gone");
    await use();
    await page.run(`T.setCode("int main(void){return 0;}"); T.click("#format-btn")`);
    log("offline: " + (await state("/formatted|formatter could not/")));
    assert.equal(await page.run(`document.getElementById("src").value`), "int main(void)\n{\n    return 0;\n}");
    // headers and a library nothing has touched before: they come from the kept image
    await page.run(`T.setCode(${JSON.stringify('#include <math.h>\n#include <stdio.h>\n#include <stdlib.h>\n#include <string.h>\n#include <time.h>\nint main(void)\n{\n    char *s = malloc(16);\n    strcpy(s, "offline");\n    printf("%s %.3f %d\\n", s, sqrt(2.0), (int)(time(NULL) > 0));\n    free(s);\n    return 0;\n}\n')})`);
    await page.run(`T.key("F9")`);
    log("offline: " + (await state("/^(Finished|Build failed|Crashed)/", 30000)));
    assert.match(await page.run("T.out()"), /offline 1\.414 1\n/);
    const bad = page.logs.filter((l) => /^(EXCEPTION|error)/.test(l) && !/favicon|ERR_CONNECTION_REFUSED|Failed to load resource/.test(l));
    assert.deepEqual(bad, []);
    log("OK");
    return true;
  } catch (e) {
    console.log(`[${name}] FAILED: ${e.message}`);
    console.log("state:", await page.run("typeof T === 'object' ? T.state() + ' || chip ' + T.chip() : document.title + ' ' + location.href").catch(() => "?"));
    console.log("console:", JSON.stringify(await page.run("typeof T === 'object' ? T.out().slice(-300) : ''").catch(() => "?")));
    console.log(page.logs.slice(-12).join("\n"));
    await page.shot(`${shots}${name}-FAILED.png`).catch(() => {});
    return false;
  } finally { await page.close().catch(() => {}); }
}

// Windows on a wide screen (Dockview): drag, keep after a reload, close and open again, reset, keyboard; the
// one-column page below 821 px gets every part back
async function windows() {
  const page = await openPage(base + "?engine=lite");
  const log = (m) => console.log(`[windows] ${m}`);
  const groups = () => page.run(`[...document.querySelectorAll("#dock .dv-groupview")].map((g) => [...g.querySelectorAll(".dv-tab")].map((t) => t.dataset.tabPanelId).join("+")).sort().join(" | ")`);
  const STANDARD = "console+build+res+ptrs+mem | editor | stack | watches";
  const drawn = () => page.run("new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(() => ok())))");      // Dockview lays out a frame later
  const key = async (k, code, modifiers = 0) => { for (const type of ["rawKeyDown", "keyUp"]) await page.send("Input.dispatchKeyEvent", { type, key: k, code: k, windowsVirtualKeyCode: code, modifiers }); await drawn(); };
  const width = (sel) => page.run(`document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect().width`);
  // a drag as the browser sends it: Dockview reads the events, not the mouse
  const drag = (from, to) => page.run(`(() => {
    const a = document.querySelector(${JSON.stringify(from)}), b = document.querySelector(${JSON.stringify(to)}), r = b.getBoundingClientRect(), dataTransfer = new DataTransfer();
    const ev = (el, type) => el.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer, clientX: r.x + r.width / 2, clientY: r.y + r.height / 2 }));
    ev(a, "dragstart"); ev(b, "dragenter"); ev(b, "dragover"); ev(b, "drop"); ev(a, "dragend");
  })()`);
  try {
    await page.wait("document.readyState === 'complete'");
    await page.run(HELPERS);
    await page.wait(`document.body.classList.contains("docked") && document.querySelectorAll("#dock .dv-tab").length === 8`, 20000);
    assert.equal(await groups(), STANDARD);
    assert.ok(await width('.dv-tab[data-tab-panel-id="watches"]') > 0);
    assert.deepEqual(await page.run(`[...document.querySelectorAll(".dv-default-tab-action")].filter((x) => !x.checkVisibility()).map((x) => x.closest(".dv-tab").dataset.tabPanelId)`), ["editor"], "only the code cannot be closed");
    await page.shot(`${shots}windows-1-standard.png`);

    await drag('.dv-tab[data-tab-panel-id="watches"]', "#out");
    assert.equal(await groups(), "console+build+res+ptrs+mem+watches | editor | stack");
    await page.wait(`/"watches"/.test(JSON.stringify(JSON.parse(localStorage.getItem("cc.v1")).layout.dock.grid))`, 3000);      // saved a moment later
    await page.send("Page.reload");
    await page.wait(`document.readyState === "complete" && document.querySelectorAll("#dock .dv-tab").length === 8`, 20000);
    await page.run(HELPERS);
    assert.equal(await groups(), "console+build+res+ptrs+mem+watches | editor | stack", "the layout outlives a reload");
    log("drag and reload: " + (await groups()));

    // closed windows keep their parts in the page; a failed build opens the build messages again
    await page.run(`T.click("#wins-btn")`);
    await page.run(`for (const id of ["watches", "build"]) document.querySelector('[data-win="' + id + '"]').click()`);
    assert.equal(await groups(), "console+res+ptrs+mem | editor | stack");
    assert.ok(await page.run(`!!document.getElementById("watch-in") && !!document.getElementById("build")`));
    await page.run(`document.getElementById("wins").close(); T.setCode("int main(void)\\n{\\n    return 0\\n}\\n")`);
    await page.run(`T.key("F9", { ctrlKey: true })`);
    await page.wait(`/^Build failed/.test(T.state())`, 15000);
    assert.equal(await groups(), "console+res+ptrs+mem+build | editor | stack");
    assert.equal(await page.run(`document.querySelector('.dv-tab[data-tab-panel-id="build"]').getAttribute("aria-selected")`), "true");
    assert.match(await page.run(`document.querySelector('.dv-tab[data-tab-panel-id="build"]').textContent`), /^Build messages \(1\)/);
    await page.run(`T.click("#wins-btn"); document.querySelector('[data-win="watches"]').click(); T.click("#wins-reset")`);
    await drawn();
    assert.equal(await groups(), STANDARD);

    // the keyboard on a window's tab: Shift+arrow resizes, Ctrl+Shift+arrow moves
    const w0 = await width('[data-tab-panel-id="watches"]');
    const gw = () => page.run(`document.querySelector('.dv-tab[data-tab-panel-id="watches"]').closest(".dv-groupview").getBoundingClientRect().width`);
    const g0 = await gw();
    await page.run(`document.querySelector('.dv-tab[data-tab-panel-id="watches"]').focus()`);
    await key("ArrowLeft", 37, 8);
    assert.ok(w0 > 0 && (await gw()) < g0, `Shift+Left makes Watches narrower: ${g0} -> ${await gw()}`);
    await key("ArrowDown", 40, 10);
    assert.equal(await groups(), "console+build+res+ptrs+mem | editor | stack+watches");
    await page.wait(`document.activeElement.dataset.tabPanelId === "watches"`, 2000);
    await key("ArrowUp", 38, 10);
    assert.equal(await groups(), STANDARD, "Ctrl+Shift+Up splits it off again");

    // a narrow code window, however wide the screen: the file names and every button stay on it
    const cut = () => page.run(`(() => { const of = (e) => e.getBoundingClientRect(), pane = of(document.querySelector(".editor-pane")), tabs = of(document.getElementById("tabs")); return [...document.querySelectorAll(".tabs .tab.on, #add, .tools > *")].filter((e) => e.checkVisibility() && e.type !== "file").filter((e) => { const r = of(e), end = e.matches(".on") ? Math.min(tabs.right, pane.right) : pane.right; return r.left < pane.left - 1 || r.right > end + 1; }).map((e) => e.id || e.textContent); })()`);
    for (const [w, presses] of [[1366, 0], [1366, 14], [1024, 0], [1024, 14]]) {
      await page.size(w, 768);
      await page.run(`T.click("#wins-btn"); T.click("#wins-reset")`);
      await drawn();
      await page.run(`document.querySelector('.dv-tab[data-tab-panel-id="editor"]').focus()`);
      for (let i = 0; i < presses; i++) await key("ArrowLeft", 37, 8);
      const pane = Math.round(await width(".editor-pane"));
      assert.deepEqual(await cut(), [], `a code window of ${pane} px on a screen of ${w}`);
      assert.ok(await page.run(`(() => { const box = document.getElementById("tabs"), more = [1, 2, 3, 4].map(() => box.firstElementChild.cloneNode(true)); box.append(...more); const n = box.clientWidth; more.forEach((m) => m.remove()); return n; })()`) >= 178, "five files: room for about three of them");
      if (presses) assert.ok(pane < 700, `${pane} px is narrow`);
    }
    await page.shot(`${shots}windows-narrow-code.png`);
    await page.send("Emulation.clearDeviceMetricsOverride");
    await page.run(`T.click("#wins-btn"); T.click("#wins-reset")`);
    assert.equal(await groups(), STANDARD);

    // Shift and a press on a tab: the window floats, with its content, and comes back with Put every window back
    const [tx, ty] = await page.run(`(() => { const r = document.querySelector('.dv-tab[data-tab-panel-id="stack"]').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`);
    for (const type of ["mousePressed", "mouseReleased"]) await page.send("Input.dispatchMouseEvent", { type, x: tx, y: ty, button: "left", clickCount: 1, modifiers: 8 });
    await page.wait(`(() => { const s = document.getElementById("stack"); return !!s.closest(".dv-resize-container") && s.offsetHeight > 0; })()`, 3000);
    await page.shot(`${shots}windows-2-float.png`);
    await page.run(`T.click("#wins-btn"); T.click("#wins-reset")`);
    assert.equal(await page.run(`!!document.getElementById("stack").closest(".dv-resize-container")`), false);

    // another window on top of the code: a build message and a breakpoint bring the code back in front
    const codeShown = (want) => page.wait(`document.getElementById("src").checkVisibility({ visibilityProperty: true }) === ${want}`, 2000);      // Dockview moves it one frame later
    const toFront = (id) => page.run(`document.querySelector('.dv-tab[data-tab-panel-id="${id}"]').dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0 }))`);
    await drag('.dv-tab[data-tab-panel-id="watches"]', "#src");
    assert.equal(await groups(), "console+build+res+ptrs+mem | editor+watches | stack");
    await codeShown(false);
    await page.run(`document.querySelector("#build [data-d]").click()`);
    await codeShown(true);
    await page.run(`T.setCode("#include <stdio.h>\\nint main(void)\\n{\\n    for (int i = 0; i < 200; i++)\\n        printf(\\"%d\\\\n\\", i);\\n    return 0;\\n}\\n"); T.bp(6)`);
    await toFront("watches");
    await codeShown(false);
    await page.run(`T.key("F8")`);
    await page.wait(`/^Paused/.test(T.state())`, 15000);
    await codeShown(true);
    await page.run(`T.key("F8")`);
    await page.wait(`/^Finished/.test(T.state())`, 15000);

    // a window keeps its place while another one is in front, and the code its undo when it is moved
    const top = () => page.run(`document.getElementById("out").scrollTop`);
    const t0 = await top();
    await toFront("build");
    await page.wait(`document.getElementById("out").offsetParent === null`, 2000);
    await toFront("console");
    await page.wait(`document.getElementById("out").offsetParent !== null`, 2000);
    assert.ok(t0 > 1000 && (await top()) === t0, `the console stays where it was: ${t0} -> ${await top()}`);
    await page.run(`document.getElementById("src").focus(); document.getElementById("src").setSelectionRange(5, 5)`);
    await page.send("Input.insertText", { text: "QQQ" });
    await drag('.dv-tab[data-tab-panel-id="editor"]', "#stack");
    assert.doesNotMatch(await groups(), /editor\+watches/, "the code is somewhere else now");
    await page.run(`document.getElementById("src").focus(); document.execCommand("undo")`);
    assert.equal(await page.run(`document.getElementById("src").value.includes("QQQ")`), false, "undo still works");
    await page.run(`T.click("#wins-btn"); T.click("#wins-reset")`);

    // a window of its own in the browser: it works there, follows the theme and the keys, and comes back when that window closes
    await page.run(`window.POPS = []; { const o = window.open; window.open = (...a) => { const w = o.apply(window, a); POPS.push(w); return w; }; }`);
    const asClick = (js) => page.send("Runtime.evaluate", { expression: js, userGesture: true, awaitPromise: true, returnByValue: true });
    await page.run(`T.setCode("#include <stdio.h>\\nint main(void)\\n{\\n    int a = 5;\\n    printf(\\"%d\\\\n\\", a);\\n    return 0;\\n}\\n"); T.click("#clear-bp"); T.bp(5); T.click("#wins-btn")`);
    await asClick(`document.querySelector('[data-pop="watches"]').click()`);
    await page.wait(`POPS.length === 1 && POPS[0].document.getElementById("tree")?.offsetHeight > 0`, 5000);
    await page.run(`document.getElementById("wins").close()`);
    const pop = (js) => page.run(`((d) => ${js})(POPS[0].document)`);
    assert.equal(await page.run(`document.getElementById("tree")`), null, "it is in the other window now");
    assert.ok(await pop(`d.getElementById("watch-form").getBoundingClientRect().bottom > d.defaultView.innerHeight - 4`), "and fills it");
    const look = () => pop(`[getComputedStyle(d.getElementById("tree")).backgroundColor, d.documentElement.dataset.theme || "light"].join()`);
    const light = await look();
    await page.run(`T.click("#theme-btn")`);
    await page.wait(`POPS[0].document.documentElement.dataset.theme === document.documentElement.dataset.theme`, 2000);
    assert.notEqual(await look(), light, "the theme follows");
    await page.run(`T.click("#theme-btn")`);
    await pop(`d.dispatchEvent(new KeyboardEvent("keydown", { key: "F8", bubbles: true, cancelable: true }))`);      // a debugger key pressed there
    await page.wait(`/^Paused/.test(T.state())`, 15000);
    await page.wait(`/5/.test(POPS[0].document.querySelector(".row .v")?.textContent)`, 5000);
    await pop(`{ d.getElementById("watch-in").value = "a * 2"; d.getElementById("watch-form").requestSubmit(); }`);
    await page.wait(`[...POPS[0].document.querySelectorAll(".row .v")].some((v) => v.textContent === "10")`, 5000);
    const kept = await page.run(`JSON.stringify(JSON.parse(localStorage.getItem("cc.v1")).layout)`);
    assert.doesNotMatch(kept, /popoutGroups":\[\{/, "the kept layout has the window inside the page");
    await page.run(`POPS[0].close()`);
    await page.wait(`document.getElementById("tree")?.offsetHeight > 0`, 5000);
    assert.equal(await groups(), STANDARD);
    await page.run(`T.key("F8", { shiftKey: true })`);
    // a browser that blocks the window: it says so, and nothing moved
    await page.run(`window.open = () => null; T.click("#wins-btn")`);
    await asClick(`document.querySelector('[data-pop="stack"]').click()`);
    await page.wait(`/blocked/.test(T.state())`, 5000);
    await page.run(`document.getElementById("wins").close()`);
    assert.equal(await groups(), STANDARD);
    assert.ok(await page.run(`document.getElementById("stack").offsetHeight > 0`));

    // the width of the line numbers
    const n0 = await width("#gut");
    await page.run(`document.getElementById("gut-grip").focus()`);
    await key("ArrowRight", 39); await key("ArrowRight", 39);
    assert.equal(await width("#gut"), n0 + 16);

    // a phone: the one-column page, every part where index.html has it; then wide again
    await page.size(390, 844, true);
    await page.wait(`!document.body.classList.contains("docked")`, 3000);
    assert.deepEqual(await page.run(`[document.querySelector(".editor-pane").parentElement.id, document.getElementById("side").parentElement.className + ": " + [...document.querySelector(".side").children].map((c) => c.id).join(" "), [...document.querySelectorAll(".bottom > [role=tabpanel]")].map((c) => c.id).join(" "), document.querySelectorAll(".bottom > [role=tabpanel]:not([hidden])").length, document.getElementById("wins-btn").hidden]`),
      ["app", "bottom: watch-panel stack-panel", "console build res ptrs mem hints", 1, true]);
    await page.run(`T.setCode("#include <stdio.h>\\nint main(void)\\n{\\n    printf(\\"narrow\\\\n\\");\\n    return 0;\\n}\\n"); T.key("F9")`);
    await page.wait(`/^narrow\\n/.test(T.out())`, 15000);
    await page.shot(`${shots}windows-3-phone.png`);
    await page.send("Emulation.clearDeviceMetricsOverride");
    await page.wait(`document.body.classList.contains("docked") && document.querySelectorAll("#dock .dv-tab").length === 8`, 5000);
    assert.equal(await groups(), STANDARD);
    assert.match(await page.run("T.out()"), /^narrow\n/, "the console kept its text");
    const bad = page.logs.filter((l) => /^(EXCEPTION|error)/.test(l) && !/failed to create popout|favicon|cloudflareinsights|Executing inline script violates|\/u\/m\.js/.test(l));
    assert.deepEqual(bad, []);

    // a slow line: the windows come while somebody is already typing
    await page.send("Network.enable");
    await page.send("Network.setCacheDisabled", { cacheDisabled: true });
    await page.send("Network.setBypassServiceWorker", { bypass: true });
    await page.send("Network.emulateNetworkConditions", { offline: false, latency: 20, downloadThroughput: 150000, uploadThroughput: 150000 });
    await page.send("Page.reload");
    await page.wait(`!document.body.classList.contains("docked") && document.getElementById("src").value.length > 10`, 30000);
    const value = () => page.run(`document.getElementById("src").value`), opened = await value();
    await page.run(`document.getElementById("src").focus(); document.getElementById("src").setSelectionRange(17, 17)`);
    await page.send("Input.insertText", { text: "abc" });
    const typed = await value();
    assert.equal(typed, opened.slice(0, 17) + "abc" + opened.slice(17));
    await page.wait(`document.body.classList.contains("docked") && document.querySelectorAll("#dock .dv-tab").length === 8`, 30000);
    const at = () => page.run(`document.activeElement.id + "@" + document.getElementById("src").selectionStart`);
    await page.wait(`document.activeElement.id === "src"`, 3000);
    assert.equal(await at(), "src@20", "still typing in the same place");
    await page.send("Network.emulateNetworkConditions", { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
    // what was typed before the windows came can be undone, and done again; also after the other moves of the code
    const undoAndRedo = async (when) => {
      assert.equal(await value(), typed, when);
      await page.run(`document.getElementById("src").focus(); document.execCommand("undo")`);
      assert.equal(await value(), opened, "undo " + when);
      await page.run(`document.execCommand("redo")`);
      assert.equal(await value(), typed, "redo " + when);
      assert.equal(await page.run(`document.getElementById("hl").textContent`), typed + "\n", "the text on screen " + when);
    };
    await undoAndRedo("after the windows came");
    await page.run(HELPERS);
    await page.run(`T.click("#wins-btn"); T.click("#wins-reset")`);
    await new Promise((r) => setTimeout(r, 300));
    await undoAndRedo("after a reset of the windows");
    await page.size(700, 700);
    await page.wait(`!document.body.classList.contains("docked")`, 3000);
    await new Promise((r) => setTimeout(r, 300));
    await undoAndRedo("after the window got narrow");
    // and the move is not an edit: breakpoints and kept stops stay
    await page.wait(`T.chip().startsWith("lite|")`, 30000);
    await page.run(`T.setCode(${JSON.stringify("int main(void)\n{\n    int a = 1;\n    a = 2;\n    return a;\n}\n")}); T.bp(4); T.key("F8")`);
    await page.wait(`T.hist().at === "stop 1 of 1"`, 10000);
    await page.run(`T.key("F8", { shiftKey: true })`);
    await page.size(1366, 768);
    await page.wait(`document.body.classList.contains("docked")`, 3000);
    await new Promise((r) => setTimeout(r, 300));
    assert.equal(await page.run(`T.hist().shown + " " + T.hist().at + " " + [...document.querySelectorAll("#lines .bp")].map((e) => e.dataset.l)`), "true end 4");
    log("OK");
    return true;
  } catch (e) {
    console.log(`[windows] FAILED: ${e.message}`);
    console.log(page.logs.slice(-12).join("\n"));
    await page.shot(`${shots}windows-FAILED.png`).catch(() => {});
    return false;
  } finally { await page.close().catch(() => {}); }
}

// Hints: an option, off at first. A stand-in for LM Studio or Ollama on this computer, which also sends what it should not
async function hints() {
  const asked = [];
  let reply = "", closed = 0;
  const llm = createServer((req, res) => {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Headers", "content-type");
    if (req.method === "OPTIONS") return void res.end();
    if (req.url === "/v1/models") { asked.push("models"); if (reply === "silent") return; return void res.end(JSON.stringify({ data: [{ id: "text-embedding-x" }, { id: "tiny" }, { id: "big" }] })); }
    let body = "";
    req.on("data", (d) => { body += d; }).on("end", async () => {
      asked.push(JSON.parse(body));
      if (reply === "error") { res.statusCode = 400; return void res.end("the context is too small"); }
      res.on("close", () => { closed++; });
      for (let i = 0; i < reply.length && !res.destroyed; i += 7) { res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: reply.slice(i, i + 7) } }] })}\n\n`); await new Promise((r) => setTimeout(r, 5)); }
      res.end("data: [DONE]\n\n");
    });
  });
  await new Promise((ok) => llm.listen(0, "127.0.0.1", ok));
  const at = `http://127.0.0.1:${llm.address().port}`;
  const page = await openPage(base);
  const ask = async (question = "") => {
    await page.run(`document.getElementById("hint-q").value = ${JSON.stringify(question)}; T.click("#hint-go")`);
    await page.wait(`document.getElementById("hint-go").textContent === "Hint"`, 20000);
    return page.run(`document.querySelector("#hint-log > div:last-child")?.innerText || ""`);
  };
  const says = () => page.run(`document.getElementById("hint-say").textContent`);
  const address = (a) => page.run(`{ const i = document.getElementById("hint-at"); i.value = ${JSON.stringify(a)}; i.dispatchEvent(new Event("change")); }`);
  const loaded = async (n) => { await page.wait(`typeof T === "undefined" && document.readyState === "complete" && document.querySelectorAll("#dock .dv-tab").length === ${n}`, 20000); await page.run(HELPERS); await page.wait(`T.chip().startsWith("gcc|")`, 90000); };
  try {
    // off: nothing on the page shows it, and the window cannot be opened
    const option = (on) => page.run(`new Promise((ok) => { document.getElementById("opts").addEventListener("close", () => ok(), { once: true }); T.click("#opts-btn"); document.getElementById("hints-on").checked = ${on}; document.querySelector('#opts button[value="save"]').click(); })`);
    const tabs = () => page.run(`[...document.querySelectorAll("#dock .dv-tab")].map((e) => e.dataset.tabPanelId).join(" ")`);
    const seen = () => page.run(`(() => { T.click("#wins-btn"); const w = !!document.querySelector('[data-win="hints"]'); document.getElementById("wins").close(); T.click("#help-btn"); const h = document.getElementById("hint-help").checkVisibility(); document.getElementById("help").close(); return [w, h, document.getElementById("hint-go").checkVisibility()]; })()`);
    const front = (id) => page.run(`document.querySelector('.dv-tab[data-tab-panel-id="${id}"]').getAttribute("aria-selected")`);
    await loaded(8);
    assert.deepEqual(await seen(), [false, false, false]);
    await page.run(`T.click("#opts-btn")`);
    assert.equal(await page.run(`document.getElementById("hints-on").checked`), false);
    await page.shot(`${shots}hints-option.png`);
    await page.run(`document.getElementById("opts").close()`);
    await option(true);
    await page.wait(`document.querySelectorAll("#dock .dv-tab").length === 9`, 3000);
    assert.deepEqual(await seen(), [true, true, true]);
    assert.equal(await front("hints"), "true");
    assert.deepEqual(asked, [], "switching it on asks nothing");
    await page.run(`T.setCode("int main(void)\\n{\\n    int unused;\\n    return 0;\\n}\\n"); { const t = document.getElementById("hint-task"); t.value = "Print 7"; t.dispatchEvent(new Event("input")); }`);
    await address("http://192.168.0.9:1234");
    await page.wait(`/on this computer/.test(document.getElementById("hint-say").textContent)`, 3000);
    await address(at);
    await page.wait(`document.getElementById("hint-name").textContent === "tiny"`, 5000);
    assert.deepEqual(asked, ["models"]);

    // a hint: the model gets the task, the code and what gcc says about it, without a Build by hand
    reply = "Look at line 3: <img src=x onerror=alert(1)> is `unused` needed?";
    assert.equal(await ask(), "Look at line 3: <img src=x onerror=alert(1)> is unused needed?");
    assert.equal(await page.run(`document.querySelectorAll("#hint-log img").length`), 0, "the answer is text, never HTML");
    const got = asked.at(-1);
    assert.deepEqual([got.model, got.stream, got.messages.length], ["tiny", true, 2]);
    assert.match(got.messages[1].content, /3 {6}int unused;[\s\S]*main\.c:3: warning: unused variable[\s\S]*TASK\nPrint 7/);
    assert.equal(await page.run("T.state()"), "Options saved", "the status line and the keys are left alone");

    // a whole program: three lines of it, and the model is stopped
    reply = "Sure!\n```c\n#include <stdio.h>\nint main(void)\n{\n    printf(\"7\");\n    return 0;\n}\n```\n" + "and more ".repeat(500);
    const cut = await ask("write it for me");
    assert.match(cut, /^Sure!\s*#include <stdio\.h>\nint main\(void\)\n\{\s*Cut here/);
    await new Promise((r) => setTimeout(r, 300));
    assert.equal(closed, 2, "the server heard that nobody reads on");
    assert.deepEqual(asked.at(-1).messages.map((m) => m.role), ["system", "user", "assistant", "user"]);

    // Stop keeps what came so far; an error of the server is shown in its words
    reply = "word ".repeat(120);
    await page.run(`T.click("#hint-go")`);
    await page.wait(`/word word/.test(document.querySelector("#hint-log > div:last-child").innerText)`, 5000);
    await page.run(`T.click("#hint-go")`);
    await page.wait(`document.getElementById("hint-go").textContent === "Hint"`, 5000);
    assert.equal(await says(), "");
    reply = "error";
    await ask();
    assert.equal(await says(), "the context is too small");
    await page.shot(`${shots}hints.png`);

    // the debugger brings the watches to the front; the task and the model are kept; a visit asks the LLM nothing by itself
    await page.run(`document.querySelector('.dv-tab[data-tab-panel-id="hints"]').dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0 }))`);
    assert.equal(await front("hints"), "true");
    await page.run(`T.key("F7")`);
    await page.wait(`/^Paused/.test(T.state())`, 90000);
    assert.equal(await front("watches"), "true");
    await page.run(`T.key("F8", { shiftKey: true })`);
    // a layout kept with the window in it: the next visit has it; switched off it is gone, and from the kept layout too
    await page.wait(`JSON.stringify(JSON.parse(localStorage.getItem("cc.v1")).layout || "").includes('"hints"')`, 3000);
    const n = asked.length, reload = (before = "") => page.run(`${before}; delete window.T; location.reload()`).catch(() => {});
    await reload();
    await loaded(9);
    assert.deepEqual(await page.run(`[document.getElementById("hint-task").value, document.getElementById("hint-name").textContent]`), ["Print 7", "tiny"]);
    await reload(`localStorage.setItem("cc.options", JSON.stringify({ ...JSON.parse(localStorage.getItem("cc.options")), hints: false }))`);
    await loaded(8);
    assert.deepEqual(await seen(), [false, false, false]);
    assert.ok(!(await tabs()).includes("hints"), await tabs());
    await option(true);
    await page.wait(`document.querySelectorAll("#dock .dv-tab").length === 9`, 3000);
    await option(false);
    await page.wait(`document.querySelectorAll("#dock .dv-tab").length === 8`, 3000);
    await page.run(`T.click("#wins-btn"); T.click("#wins-reset")`);
    assert.ok(!(await tabs()).includes("hints"), "Put every window back does not bring it");
    await option(true);
    await page.wait(`document.querySelectorAll("#dock .dv-tab").length === 9`, 3000);
    assert.equal(asked.length, n, "nothing was asked meanwhile");

    // a window that shares its place with the watches and is not the hints: the debugger leaves it in front
    await page.run(`T.click("#wins-btn"); document.querySelector('[data-win="hints"]').click(); document.getElementById("wins").close()`);
    await page.run(`(() => { const a = document.querySelector('.dv-tab[data-tab-panel-id="watches"]'), b = document.getElementById("out"), r = b.getBoundingClientRect(), dataTransfer = new DataTransfer(); for (const [el, type] of [[a, "dragstart"], [b, "dragenter"], [b, "dragover"], [b, "drop"], [a, "dragend"]]) el.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer, clientX: r.x + r.width / 2, clientY: r.y + r.height / 2 })); })()`);
    assert.equal(await page.run(`document.querySelector('.dv-tab[data-tab-panel-id="watches"]').closest(".dv-groupview") === document.querySelector('.dv-tab[data-tab-panel-id="console"]').closest(".dv-groupview")`), true, "watches and console share a place");
    await page.run(`T.key("F7")`);
    await page.wait(`/^Paused/.test(T.state())`, 90000);
    assert.equal(await front("console"), "true", "the console stays in front");
    await page.run(`T.key("F8", { shiftKey: true }); T.click("#wins-btn"); T.click("#wins-reset")`);
    await page.run(`document.querySelector('.dv-tab[data-tab-panel-id="hints"]').dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0 }))`);

    // Stop while gcc is still at it: gcc ends, nothing is sent, the status line says nothing
    reply = "Look at `x`.";
    await ask();
    const before = asked.length;
    await page.run(`T.setCode("int main(void)\\n{\\n    return 0;\\n}\\n"); document.getElementById("hint-q").value = "why?"; T.click("#hint-go"); T.click("#hint-go")`);
    await page.wait(`document.getElementById("hint-go").textContent === "Hint"`, 10000);
    assert.deepEqual([await says(), asked.length], ["", before]);
    assert.equal(await page.run(`document.getElementById("hint-q").value`), "why?", "the question is still there to send");
    await page.run(`document.getElementById("hint-q").value = ""`);
    // a new project ends the hints of the old one, and the model (which would think for 7 seconds here)
    reply = "<think>" + "hmm ".repeat(2500);
    const hinted = () => asked.filter((a) => a !== "models").length, sent = hinted(), ended = closed;
    await page.run(`T.click("#hint-go")`);
    for (let i = 0; i < 100 && hinted() === sent; i++) await new Promise((r) => setTimeout(r, 100));
    assert.equal(hinted(), sent + 1);
    await page.run(`T.click("#new-btn"); document.getElementById("ask").returnValue = ""; T.click("#ask-yes")`);
    await page.wait(`document.getElementById("hint-log").children.length === 1 && document.getElementById("hint-go").textContent === "Hint"`, 5000);
    assert.deepEqual(await page.run(`[document.getElementById("hint-task").value, document.getElementById("hint-say").textContent]`), ["", ""]);
    await new Promise((r) => setTimeout(r, 500));
    assert.equal(closed, ended + 1, "the server heard it");
    // on a phone it is a tab like the others
    await page.size(390, 844, true);
    await page.wait(`!document.body.classList.contains("docked")`, 5000);
    await page.run(`T.click("#tab-hints")`);
    assert.deepEqual(await page.run(`[document.documentElement.scrollWidth <= innerWidth, document.getElementById("hint-go").checkVisibility(), ["hint-task", "hint-q"].every((id) => parseFloat(getComputedStyle(document.getElementById(id)).fontSize) >= 16 || !matchMedia("(pointer: coarse)").matches)]`), [true, true, true]);
    await page.shot(`${shots}hints-phone.png`);
    await option(false);
    assert.deepEqual(await page.run(`[document.getElementById("tab-hints").checkVisibility(), document.getElementById("hints").checkVisibility(), document.getElementById("tab-console").getAttribute("aria-selected")]`), [false, false, "true"]);
    await option(true);
    await page.send("Emulation.clearDeviceMetricsOverride");
    await page.wait(`document.body.classList.contains("docked") && document.querySelectorAll("#dock .dv-tab").length === 9`, 5000);

    // the server keeps silent (as while the browser asks for permission): Stop ends the waiting
    await reload();
    await loaded(9);
    reply = "silent";
    await page.run(`T.click("#hint-go")`);
    await new Promise((r) => setTimeout(r, 300));
    assert.equal(await page.run(`document.getElementById("hint-go").textContent`), "Stop");
    await page.run(`T.click("#hint-go")`);
    await page.wait(`document.getElementById("hint-go").textContent === "Hint"`, 2000);
    assert.equal(await says(), "");

    // the server is off
    llm.closeAllConnections();
    await new Promise((r) => llm.close(r));
    await ask();
    assert.match(await says(), /No answer from http:\/\/127\.0\.0\.1:\d+\. Is the server/);
    const bad = page.logs.filter((l) => /^(EXCEPTION|error)/.test(l) && !/favicon|\/u\/m\.js|status of 400|ERR_CONNECTION_REFUSED/.test(l));
    assert.deepEqual(bad, []);
    console.log("[hints] OK");
    return true;
  } catch (e) {
    console.log(`[hints] FAILED: ${e.message}`);
    console.log("say:", await says().catch(() => "?"), "| log:", await page.run(`document.getElementById("hint-log").innerText.slice(-300)`).catch(() => "?"));
    console.log(page.logs.slice(-8).join("\n"));
    await page.shot(`${shots}hints-FAILED.png`).catch(() => {});
    return false;
  } finally { llm.closeAllConnections(); llm.close(); await page.close().catch(() => {}); }
}

// (Dockview shows a tab on a press of the mouse button, not on a click.)
// Resources: what a program got with malloc, per line and per block, after a Run and while stepping; the numbers at
// the code lines; gcc's guess about a value never set; looking back. Counted by hand: a node is 16 bytes.
async function resources() {
  const page = await openPage(base);
  const log = (m) => console.log(`[resources] ${m}`);
  const state = (re, ms = 30000) => page.wait(`${re}.test(T.state()) && T.state()`, ms);
  const res = () => page.run(`document.getElementById("res-body").innerText`);
  const showRes = () => page.run(`document.querySelector('.dv-tab[data-tab-panel-id="res"]').dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0 }))`);      // Run and Debug bring the console to the front
  const SRC = ["#include <stdio.h>", "#include <stdlib.h>", "#include <string.h>", "struct node { int v; struct node *next; };", "int main(void)", "{",
    "    struct node *list = NULL;", "    for (int i = 0; i < 3; i++) {", "        struct node *n = malloc(sizeof *n);", "        n->v = i; n->next = list; list = n;", "    }",
    '    char *s = strdup("left");', "    s = NULL;", "    int x;", '    printf("%d %d\\n", list->v, x);', "    free(list);", "    return s != 0;", "}", ""].join("\n");
  try {
    await page.wait("document.readyState === 'complete'");
    await page.run(HELPERS);
    await page.wait(`T.chip().startsWith("gcc|")`, 90000);
    await page.run(`T.setCode(${JSON.stringify(SRC)}); document.querySelector('.dv-tab[data-tab-panel-id="res"]').dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0 }))`);
    await page.wait(`/Tick Track memory/.test(document.getElementById("res-body").innerText)`, 5000);
    await page.run(`T.key("F9")`);
    await state("/^Finished/");
    assert.doesNotMatch(await page.run(`document.getElementById("build").textContent`), /cc-heap/, "nothing is added to the program until it is asked for");
    await showRes();
    await page.run(`T.click("#track")`);
    await page.wait(`/Run or debug the program/.test(document.getElementById("res-body").innerText)`, 5000);
    await page.run(`T.key("F9")`);
    await state("/^(Building|Running)/");
    log(await state("/^Finished/"));
    assert.match(await page.run(`document.getElementById("build").textContent`), /cc-heap/);
    await showRes();
    await page.wait(`/In use now\\s+37 B in 3 blocks/.test(document.getElementById("res-body").innerText)`, 10000);
    let r = await res();
    assert.match(r, /Total\s+53 B in 4 calls/);
    assert.match(r, /Whole program, most at once\s+\d/);
    assert.match(r, /main\.c line 9\s+32 B\s+48 B\s+3/);
    assert.match(r, /main\.c line 12\s+5 B\s+5 B\s+1/);
    assert.equal((r.match(/not freed/g) || []).length, 3);
    assert.match(r, /freed, main\.c line 16/);
    assert.match(await page.wait(`(() => { const t = document.getElementById("res-body").innerText; return /gcc found none|main\\.c line 15/.test(t) && t; })()`, 20000), /main\.c line 15 'x' is used uninitialized/);
    assert.deepEqual(await page.run(`[...document.querySelectorAll("#memo span")].map((s) => s.textContent)`), ["32 B in use", "5 B in use"]);
    await page.shot(`${shots}resources-1-run.png`);

    // stepping past s = NULL: two checks in a row find the string with no pointer left
    await page.run(`T.bp(13); T.key("F8")`);
    await page.wait(`T.hist().at === "stop 1 of 1"`, 90000);
    for (const n of [2, 3]) { await page.run(`T.key("F7")`); await page.wait(`T.hist().at === "stop ${n} of ${n}"`, 20000); }
    log(await page.run("T.state()"));
    await showRes();
    r = await res();
    assert.match(r, /not freed: no pointer left, since main\.c line 13/);
    assert.match(r, /Stack in use\s+\d+ B/);
    assert.equal((r.match(/\tin use$/gm) || []).length, 3, r);
    await page.shot(`${shots}resources-2-lost.png`);
    // looking back at the first stop: the string still had its pointer then
    await page.run("T.back(); T.back()");
    assert.doesNotMatch(await res(), /no pointer left/);
    await page.run("T.now()");
    // a click on a line goes there
    await page.run(`document.querySelector('#res-body .jump[data-l="12"]').click()`);
    assert.equal(await page.run(`(() => { const t = document.getElementById("src"); return t.value.slice(t.selectionStart, t.selectionEnd).trim(); })()`), `char *s = strdup("left");`);
    await page.run(`T.key("F8", { shiftKey: true })`);
    // remembered; and off again
    await page.wait(`JSON.parse(localStorage.getItem("cc.v1")).track === true`, 3000);
    await showRes();
    await page.run(`T.click("#track"); T.key("F9")`);
    await state("/^(Building|Running)/");
    await state("/^Finished/");
    assert.doesNotMatch(await page.run(`document.getElementById("build").textContent`), /cc-heap/);
    assert.equal(await page.run(`document.getElementById("memo").textContent`), "", "no numbers of an older run at the code lines");
    const bad = page.logs.filter((l) => /^(EXCEPTION|error)/.test(l) && !/favicon|cloudflareinsights|Executing inline script violates|\/u\/m\.js/.test(l));
    assert.deepEqual(bad, []);
  } catch (e) {
    console.log(`[resources] FAILED: ${e.message}`);
    console.log("state:", await page.run("T.state()").catch(() => "?"), "| res:", JSON.stringify(await res().catch(() => "?")).slice(0, 600));
    console.log(page.logs.slice(-12).join("\n"));
    await page.shot(`${shots}resources-FAILED.png`).catch(() => {});
    await page.close().catch(() => {});
    return false;
  }
  await page.close().catch(() => {});
  // Lite says what it cannot do
  const lite = await openPage(base + "?engine=lite");
  try {
    await lite.wait(`document.getElementById("engine").dataset.kind === "lite"`, 20000);
    await lite.run(`document.querySelector('.dv-tab[data-tab-panel-id="res"]').dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0 }))`);
    await lite.wait(`/need the real GCC/.test(document.getElementById("res-body").innerText)`, 5000);
    log("OK");
    return true;
  } catch (e) { console.log(`[resources] FAILED (lite): ${e.message}`); return false; } finally { await lite.close().catch(() => {}); }
}

// dark mode: follows the system, the button overrides it and is remembered on every page, and text stays readable
async function theme() {
  const page = await openPage(base + "?engine=lite");
  const system = (value) => page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value }] });
  const go = async (path) => { await page.send("Page.navigate", { url: base + path }); await page.wait(`location.href.endsWith(${JSON.stringify(path)}) && document.readyState === "complete"`); };
  const is = (t) => page.wait(`document.documentElement.dataset.theme === "${t}"`, 3000);
  const click = () => page.run(`document.getElementById("theme-btn").click()`);
  const pressed = () => page.run(`document.getElementById("theme-btn").getAttribute("aria-pressed")`);
  const kept = () => page.run(`localStorage.getItem("cc.theme")`);
  try {
    await page.wait("document.readyState === 'complete'");
    await system("light"); await is("light");
    await system("dark"); await is("dark");                                   // no reload needed
    assert.equal(await pressed(), "true");
    await click(); await is("light");
    assert.deepEqual([await kept(), await pressed()], ["light", "false"]);
    for (const p of ["how-it-works.html", "licenses.html", "?engine=lite"]) { await go(p); await is("light"); }
    await click(); await is("dark");
    assert.equal(await kept(), null);                                         // the same as the system: follows it again
    await system("light"); await is("light");
    // every colour that has text on it, 4.5:1 or better, in both themes
    for (const t of ["light", "dark"]) {
      await system(t); await is(t);
      const low = await page.run(`(() => {
        const css = getComputedStyle(document.documentElement);
        const lum = (n) => { const h = css.getPropertyValue("--" + n).trim(); if (!/^#[0-9a-f]{6}$/i.test(h)) throw new Error("--" + n + " is " + h);
          return [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((c) => c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4).reduce((a, c, i) => a + c * [.2126, .7152, .0722][i], 0); };
        const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + .05) / (y + .05); };
        const on = { sheet: "ink muted red blue amber value c-str c-num hint p1 p2 p3 p4 p5 p6", paper: "ink blue", gut: "muted ink", band: "band-ink ink", "key-top": "ink muted", "key-foot": "ink muted",
          "wash-pc": "on-pc notice-ink ink c-str c-num amber", "wash-crash": "on-crash ink", "wash-frame": "on-frame ink", "wash-go": "on-go", "wash-on": "ink muted", "con-bg": "con-ink" };
        return Object.entries(on).flatMap(([bg, fgs]) => fgs.split(" ").map((fg) => [fg + " on " + bg, ratio(fg, bg)])).filter(([, r]) => r < 4.5).map(([n, r]) => n + " " + r.toFixed(2));
      })()`);
      assert.deepEqual(low, [], t);
    }
    console.log("[theme] OK");
    return true;
  } catch (e) {
    console.log(`[theme] FAILED: ${e.message}`);
    return false;
  } finally { await page.close().catch(() => {}); }
}

// the Format button (what it does to code: tests/format.test.mjs) and the font
async function formatting() {
  const page = await openPage(base + "?engine=lite");
  const state = (re) => page.wait(`${re}.test(T.state()) && T.state()`, 20000);
  const src = () => page.run(`document.getElementById("src").value`);
  const bps = () => page.run(`[...document.querySelectorAll("#lines .ln.bp")].map((e) => +e.dataset.l)`);
  const press = () => page.run(`T.click("#format-btn")`);
  const keys = () => page.run(`document.getElementById("src").dispatchEvent(new KeyboardEvent("keydown", { key: "F", code: "KeyF", shiftKey: true, altKey: true, bubbles: true, cancelable: true }))`);
  const edit = (what, arg) => page.run(`document.getElementById("src").focus(); document.execCommand("${what}", false, ${JSON.stringify(arg ?? null)})`);
  // makes a choice in Options and saves
  const option = (id, value) => page.run(`new Promise((ok) => { document.getElementById("opts").addEventListener("close", () => ok(), { once: true }); T.click("#opts-btn"); { const e = document.getElementById("${id}"); if (e.type === "checkbox") e.checked = ${value === true}; else e.value = "${value}"; } T.click('#opts button[value="save"]'); })`);
  const MESSY = `#include <stdio.h>\nint main(void){int i;\nfor(i=0;i<3;i++){\nprintf("%d ",i);}\n\nreturn 0;}\n`;
  const TIDY = `#include <stdio.h>\nint main(void)\n{\n    int i;\n    for (i = 0; i < 3; i++)\n    {\n        printf("%d ", i);\n    }\n\n    return 0;\n}\n`;
  const KNR = `#include <stdio.h>\nint main(void)\n{\n    int i;\n    for (i = 0; i < 3; i++) {\n        printf("%d ", i);\n    }\n\n    return 0;\n}\n`;
  const ran = async () => { await page.run(`T.key("F9")`); await state("/^Finished/"); return page.run("T.out()"); };
  try {
    await page.wait("document.readyState === 'complete'");
    await page.run(HELPERS);
    await page.wait(`T.chip().startsWith("lite|")`);
    assert.ok(!served.some((p) => /clang-format/.test(p)), "the formatter is not part of a visit that does not use it");
    await page.run(`T.setCode(${JSON.stringify(MESSY)}); T.bp(4); T.bp(6)`);
    const before = await ran();
    // the download fails: it says so, and the next press tries again
    const net = (latency) => page.send("Network.emulateNetworkConditions", { offline: false, latency, downloadThroughput: -1, uploadThroughput: -1 });
    await page.send("Network.enable");
    await page.send("Network.setBlockedURLs", { urls: ["*clang-format*"] });
    await press();
    await state("/^The formatter could not be loaded/");
    await page.send("Network.setBlockedURLs", { urls: [] });
    // the code is edited while the download runs: the edit is left alone
    await net(500);
    await press();
    await page.run(`T.setCode(${JSON.stringify(MESSY + "// mine\n")})`);
    await state("/^Ready$/");
    assert.equal(await src(), MESSY + "// mine\n");
    await net(0);
    await page.run(`T.setCode(${JSON.stringify(MESSY)})`);
    const caret = MESSY.indexOf("return");
    await page.run(`document.getElementById("src").setSelectionRange(${caret}, ${caret})`);
    await press();
    await state("/^main\\.c formatted/");
    assert.equal(await src(), TIDY);
    assert.equal(await page.run(`document.getElementById("hl").textContent`), TIDY + "\n");
    assert.deepEqual(await bps(), [7, 10], "breakpoints stay on their code");
    assert.equal(await page.run(`document.getElementById("src").selectionStart`), TIDY.indexOf("return"), "so does the caret");
    assert.equal(await ran(), before);
    await press();
    await state("/^main\\.c is already formatted/");
    // one undo, one redo
    await edit("undo");
    assert.equal(await src(), MESSY);
    assert.deepEqual(await bps(), [4, 6]);
    await edit("redo");
    assert.equal(await src(), TIDY);
    assert.deepEqual(await bps(), [7, 10]);
    // typing moves breakpoints as it always did: a new line above both
    await page.run(`document.getElementById("src").setSelectionRange(0, 0)`);
    await edit("insertText", "\n");
    assert.deepEqual(await bps(), [8, 11]);
    await edit("undo");
    assert.deepEqual(await bps(), [7, 10]);
    // another style, from the keyboard
    await option("style", "knr");
    await state("/^Options saved/");
    await keys();
    await state("/^main\\.c formatted/");
    assert.equal(await src(), KNR);
    if (server) assert.equal(served.filter((p) => p.endsWith("clang-format.bin")).length, 1, "downloaded once");
    // not while a program runs, and not in a text file
    await page.run(`T.click("#clear-bp"); T.setCode(${JSON.stringify(MESSY)}); T.bp(4); T.key("F8")`);
    await state("/^Paused/");
    assert.ok(await page.run(`document.getElementById("format-btn").disabled`));
    await keys();
    assert.equal(await src(), MESSY);
    assert.match(await page.run("T.state()"), /^Paused/);
    await page.run(`T.key("F8", { shiftKey: true })`);
    await state("/^Stopped/");
    await page.run(`T.click("#add")`);
    await page.run(`{ const n = document.querySelector(".rn"); n.value = "data.txt"; n.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); }`);
    await page.run(`T.setCode("1  2\\n3")`);
    await press();
    await state("/^Format is for \\.c and \\.h files/");
    assert.equal(await src(), "1  2\n3");
    await page.run(`T.tab("main.c")`);
    // the font: every layer of the editor, the caret's arithmetic, and the next visit
    const font = (id) => page.run(`getComputedStyle(document.getElementById("${id}")).fontFamily`);
    const first = await font("src");
    const project = await page.run(`localStorage.getItem("cc.v1")`);
    await option("font", "vscode");
    const second = await font("src");
    assert.match(second, /^Consolas, Menlo, Monaco, "Droid Sans Mono"/);
    for (const id of ["hl", "gut", "out", "tree"]) assert.equal(await font(id), second, id);
    // a long line with the caret far inside: that place must be what is on screen
    const caretInView = () => page.run(`(() => {
      const s = document.getElementById("src"), ed = document.getElementById("ed"), r = document.createRange();
      T.setCode("x".repeat(3000)); s.focus(); s.setSelectionRange(2500, 2500); s.dispatchEvent(new KeyboardEvent("keyup", { key: "End" }));
      r.setStart(document.getElementById("hl").firstChild, 2500); r.collapse(true);
      const x = r.getBoundingClientRect().left - ed.getBoundingClientRect().left;
      return x > document.getElementById("gut").offsetWidth && x < ed.clientWidth;
    })()`);
    assert.ok(await caretInView(), "the caret is kept in view with the new font");
    const reload = async () => {
      await page.run("delete window.T; location.reload()").catch(() => {});
      await page.wait("typeof T === 'undefined' && document.readyState === 'complete'");
      await page.run(HELPERS);
      await page.wait(`T.chip().startsWith("lite|")`);
    };
    const kept = async (f, style, why) => {
      assert.equal(await font("src"), f, why);
      await page.run(`T.click("#opts-btn")`);
      assert.deepEqual(await page.run(`[document.getElementById("font").value, document.getElementById("style").value]`), [f === second ? "vscode" : "", style], why);
      await page.run(`document.getElementById("opts").close("")`);
    };
    await option("style", "google");
    await reload();          // at once
    await kept(second, "google", "kept for the next visit");
    assert.ok(await caretInView(), "also after a reload");
    await page.run(`localStorage.setItem("cc.v1", ${JSON.stringify(project)})`);          // what another open tab does when it saves
    await reload();
    await kept(second, "google", "not undone by another tab");
    await page.run(`T.click("#new-btn"); T.click("#ask-yes")`);
    await state("/^Ready$/");
    await reload();
    await kept(second, "google", "a new project keeps both");
    // more fonts: the ones this computer has are offered, and one is used
    const more = await page.run(`[...document.getElementById("font").options].map((o) => o.value)`);
    assert.ok(more.includes("Courier New") && !more.includes("SF Mono") || process.platform !== "win32", more.join(", "));
    await option("font", "Courier New");
    assert.equal(await font("src"), '"Courier New", monospace');
    await reload();
    assert.equal(await font("src"), '"Courier New", monospace', "kept for the next visit");
    // format on save: off at first, then the saved file and the editor are formatted
    const saved = async () => { await page.run(`window.SAVED = null; HTMLAnchorElement.prototype.click = function () { fetch(this.href).then((r) => r.text()).then((t) => { window.SAVED = [this.download, t]; }); }; T.setCode(${JSON.stringify(MESSY)}); T.click("#save-btn")`); return page.wait("window.SAVED"); };
    await option("style", "allman");
    assert.deepEqual(await saved(), ["main.c", MESSY]);
    await option("onsave", true);
    assert.deepEqual(await saved(), ["main.c", TIDY]);
    assert.equal(await src(), TIDY);
    await reload();
    assert.deepEqual(await saved(), ["main.c", TIDY], "kept for the next visit");
    await option("onsave", false);
    assert.deepEqual(await saved(), ["main.c", MESSY]);
    await option("font", "");
    await option("style", "llvm");
    await reload();
    await kept(first, "llvm", "changed again");
    await page.run(`localStorage.setItem("cc.options", '{"font":"x","style":"toString"}')`);
    await reload();
    await kept(first, "allman", "nonsense in the store falls back to the standard");
    await page.run(`localStorage.setItem("cc.options", "nonsense")`);
    await reload();
    await kept(first, "allman", "also when it is not readable at all");
    const bad = page.logs.filter((l) => /^(EXCEPTION|error)/.test(l) && !/favicon|cloudflareinsights|Executing inline script violates|\/u\/m\.js|ERR_BLOCKED_BY_CLIENT/.test(l));      // the blocked one is ours, see above
    assert.deepEqual(bad, []);
    console.log("[format] OK");
    return true;
  } catch (e) {
    console.log(`[format] FAILED: ${e.message}`);
    console.log("state:", await page.run("typeof T === 'object' ? T.state() : document.title").catch(() => "?"), page.logs.slice(-5));
    return false;
  } finally { await page.close().catch(() => {}); }
}

// small things that were wrong once; every one is checked, also after the first failure
async function details() {
  const page = await openPage(base + "?engine=lite");
  const wrong = [];
  const check = async (what, fn) => { try { await fn(); } catch (e) { wrong.push(`${what}: ${e.message}`); } };
  const state = (re, ms = 10000) => page.wait(`${re}.test(T.state()) && T.state()`, ms);
  const key = async (key, windowsVirtualKeyCode, text) => { for (const type of ["keyDown", "keyUp"]) await page.send("Input.dispatchKeyEvent", { type, key, code: key, windowsVirtualKeyCode, text: type === "keyDown" ? text : undefined }); };
  const ready = async () => { await page.wait("document.readyState === 'complete' && typeof T === 'undefined'"); await page.run(HELPERS); await page.wait(`T.chip().startsWith("lite|")`); };
  const COUNT = "#include <stdio.h>\nint main(void)\n{\n    int x = 1;\n    x = 2;\n    x = 3;\n    x = 4;\n    return 0;\n}\n";
  try {
    await ready();
    await check("a comment over several lines is one comment", async () => {
      await page.run(`T.setCode("int a; /* one\\n   int two;\\n*/ int b; // three\\nint c; /* open\\nint d;")`);
      assert.deepEqual(await page.run(`[...document.querySelectorAll("#hl i.c")].map((i) => i.textContent)`), ["/* one\n   int two;\n*/", "// three", "/* open\nint d;"]);
    });
    await check("a watch added while looking back has its value at now", async () => {
      await page.run(`T.setCode(${JSON.stringify(COUNT)}); T.key("F7")`);
      await state("/line 4/");
      for (const line of [5, 6, 7]) { await page.run(`T.key("F7")`); await state(`/line ${line}/`); }
      await page.wait(`T.hist().at === "stop 4 of 4"`);
      await page.run(`T.back(); document.getElementById("watch-in").value = "x * 10"; document.getElementById("watch-form").requestSubmit()`);
      assert.deepEqual(await page.run("T.rows(3)"), ["x * 10="], "nothing is known about it back then");
      await page.run("T.now()");
      await page.wait(`T.rows(3)[0] === "x * 10=30"`, 3000);
    });
    await check("F5 while looking back does what a click on the line number does", async () => {
      await page.run("T.back()");
      const says = await state("/^Looking back/");
      await page.run(`T.bp(5)`);
      assert.equal(await page.run("T.state()"), says);
      const at = COUNT.indexOf("x = 4");
      await page.wait(`document.getElementById("src").focus(), document.activeElement.id === "src"`, 5000);      // the code cannot have the focus in the frame in which the windows come
      await page.run(`{ const s = document.getElementById("src"); s.focus(); s.setSelectionRange(${at}, ${at}); } T.key("F5")`);
      assert.equal(await page.run("T.state()"), says);
      assert.deepEqual(await page.run(`[...document.querySelectorAll("#lines .ln.bp")].map((e) => +e.dataset.l)`), [5, 7]);
    });
    await page.run(`T.key("F8", { shiftKey: true })`);
    await state("/^Stopped/");
    await check("Enter in the gcc options saves them, Cancel and closing do not", async () => {
      await page.run(`document.body.dataset.engine = "gcc"; T.click("#opts-btn"); document.getElementById("flags").value = "-Wextra"; document.getElementById("flags").focus()`);
      await key("Enter", 13, "\r");
      await state("/^Options saved/", 3000);
      const closed = (how) => page.run(`new Promise((ok) => { const o = document.getElementById("opts"); T.click("#opts-btn"); document.getElementById("flags").value = "-Werror"; o.addEventListener("close", () => ok(T.click("#opts-btn") || document.getElementById("flags").value), { once: true }); ${how}; })`);
      assert.equal(await closed(`[...o.querySelectorAll("button")].find((b) => b.textContent === "Cancel").click()`), "-Wextra", "Cancel");
      await page.run(`document.getElementById("opts").close("")`);
      assert.equal(await closed("o.close()"), "-Wextra", "closed without an answer, after a Save");
    });
    await page.run(`document.getElementById("opts").close(""); document.body.dataset.engine = "lite"`);
    await check("two tabs: a reload brings back the code of that tab", async () => {
      const second = `window.TAB2`;
      const type = (w, t) => page.run(`{ const s = ${w}.document.getElementById("src"); s.value = ${JSON.stringify(t)}; s.dispatchEvent(new ${w}.Event("input")); } new Promise((ok) => setTimeout(ok, 500))`);      // the save is 250 ms behind
      await page.send("Runtime.evaluate", { expression: `window.TAB2 = window.open("/?engine=lite")`, userGesture: true });
      await page.wait(`${second} && ${second}.document.getElementById("engine")?.dataset.kind === "lite"`);
      await type("window", "int one;\n");
      await type(second, "int two;\n");
      await page.run("delete window.T; location.reload()").catch(() => {});
      await ready();
      assert.equal(await page.run(`document.getElementById("src").value`), "int one;\n");
      // a new visit, in a tab of its own, opens what was saved last
      await page.run(`sessionStorage.clear(); window.SAVE = null; true`);
      await page.run("delete window.T; location.reload()").catch(() => {});
      await ready();
      assert.equal(await page.run(`document.getElementById("src").value`), "int two;\n");
    });
    await check("nothing in the top bar moves when the status or the engine's name changes", async () => {
      const TEXTS = ["Ready", "Ready. Press Run (F9), or click a line number and press Debug (F8)", "Paused in coldest(), week.c line 24 (breakpoint)", "Visualize: keeping every step. If the program asks for input, type it below"];
      const bad = [];
      for (const w of [830, 1000, 1180, 1280, 1350, 1366, 1400, 1420, 1440, 1500, 1536, 1561, 1570, 1600, 1920]) {
        await page.size(w, 800);
        const seen = await page.run(`(() => { const out = new Set(); document.body.dataset.engine = "gcc";
          for (const chip of ["Starting…", "Starting the compiler…", "GCC 15.2.0 · GDB 16.3"]) for (const t of ${JSON.stringify(TEXTS)}) {
            document.getElementById("engine").textContent = chip; document.getElementById("state").textContent = t;
            out.add(document.querySelector(".bar").offsetHeight + " high, status at " + Math.round(document.getElementById("state").getBoundingClientRect().left) + ", Help at " + Math.round(document.getElementById("help-btn").getBoundingClientRect().left));
          } return [...out]; })()`);
        if (seen.length > 1) bad.push(`${w}: ${seen.join(" / ")}`);
        if (w >= 1366 && !seen[0].startsWith("60 ")) bad.push(`${w}: more than one row: ${seen[0]}`);
      }
      assert.deepEqual(bad, []);
    });
  } catch (e) { wrong.push(e.message); } finally { await page.close().catch(() => {}); }
  const gcc = await openPage(base);
  try {
    await gcc.wait("document.readyState === 'complete'");
    await gcc.run(HELPERS);
    await gcc.wait(`T.chip().startsWith("gcc|")`, 90000);
    await check("Stop cancels a Build", async () => {
      await gcc.run(`T.setCode(${JSON.stringify("#define A(x) x+x+x+x+x+x+x+x\n#define B(x) A(A(x))\n#define C(x) B(B(x))\nint main(void)\n{\n    volatile int v = 1;\n    return C(C(v));\n}\n")}); T.key("F9")`);
      await gcc.wait(`T.state() === "Building…" && !document.querySelector('.key[data-act="stop"]').disabled`);
      await new Promise((r) => setTimeout(r, 700));
      const t = Date.now();
      await gcc.run(`T.key("F8", { shiftKey: true })`);
      await gcc.wait(`T.state() === "Build cancelled"`, 5000);
      assert.ok(Date.now() - t < 1500, `${Date.now() - t} ms`);
      assert.ok(await gcc.run(`document.querySelector('.key[data-act="stop"]').disabled && !document.getElementById("src").readOnly`));
      await gcc.run(`T.setCode("int main(void) { return 4; }\\n"); T.key("F9")`);
      await gcc.wait(`/returned 4$/.test(T.state())`, 20000);
    });
    await check("CPU cores: a choice in Options, kept, with the same results", async () => {
      const cores = '#include <stdio.h>\n#include <unistd.h>\nint main(void)\n{\n    printf("cores %ld\\n", sysconf(_SC_NPROCESSORS_ONLN));\n    return 0;\n}\n';
      await gcc.run(`T.setCode(${JSON.stringify(cores)}); T.key("F9")`);
      await gcc.wait(`/^Finished/.test(T.state()) && T.out().includes("cores 1")`, 20000);
      for (const n of [2, 1]) {
        await gcc.run(`T.click("#opts-btn"); document.getElementById("cpus").value = "${n}"; window.OLD = true; document.querySelector('#opts button[value="save"]').click()`).catch(() => {});
        await gcc.wait("typeof OLD === 'undefined' && document.readyState === 'complete'");      // it saves first
        await gcc.run(HELPERS);
        await gcc.wait(`T.chip().startsWith("gcc|")`, 90000);
        assert.equal(await gcc.run(`document.getElementById("src").value`), cores, "the code is still there");
        await gcc.run(`T.key("F9")`);
        await gcc.wait(`/^Finished/.test(T.state()) && T.out().includes("cores ${n}")`, 20000);
        await gcc.run(`T.bp(5); T.key("F8")`);
        await gcc.wait(`/^Paused in main/.test(T.state())`, 30000);
        await gcc.run(`T.key("F8", { shiftKey: true }); T.bp(5)`);
        await gcc.wait(`T.state() === "Stopped"`);
      }
    });
    await check("Visualize at an input call: the Input line has the keyboard", async () => {
      await gcc.run(`T.setCode(${JSON.stringify('#include <stdio.h>\nint main(void)\n{\n    int x = 0;\n    scanf("%d", &x);\n    printf("<%d>", x);\n    return 0;\n}\n')}); T.vis()`);
      await gcc.wait(`document.activeElement.id === "in"`, 60000);
      for (const [k, c, t] of [["7", 55, "7"], ["Enter", 13, "\r"]]) await gcc.send("Input.dispatchKeyEvent", { type: "keyDown", key: k, windowsVirtualKeyCode: c, text: t });
      await gcc.wait(`/^Finished/.test(T.state())`, 30000);
      assert.match(await gcc.run("T.out()"), /<7>/);
      // not away from somebody who is typing a watch
      await gcc.run(`T.vis()`);
      await gcc.wait(`T.hist().shown`, 30000);
      await gcc.run(`document.getElementById("watch-in").focus()`);
      await new Promise((r) => setTimeout(r, 3000));
      assert.equal(await gcc.run("document.activeElement.id"), "watch-in");
    });
  } catch (e) { wrong.push(e.message); } finally { await gcc.close().catch(() => {}); }
  // each open tab has its own code; a new visit opens the newest and offers what a closed tab left
  const chrome = await openPage(base + "robots.txt");          // a page of the site without the app: it sees which locks are held
  let open = 0;
  try {
    const locks = () => chrome.wait(`navigator.locks.query().then((q) => q.held.filter((l) => l.name.startsWith("cc.tab.")).length === ${open})`, 10000);      // one per open tab; a closed one lets go a moment later
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const visit = async () => {
      const t = await chrome.tab(base + "?engine=lite");
      const start = async () => { await t.wait("document.readyState === 'complete' && document.getElementById('src')?.value.length > 10 && typeof T === 'undefined'"); await t.run(HELPERS); await t.wait(`T.chip().startsWith("lite|")`); await sleep(300); };
      await start();
      open++;
      await locks();
      const code = () => t.run(`document.getElementById("src").value`), int = async () => /\w+$/.exec(await code())[0];
      return { ...t, int, close: async () => { await t.close(); open--; await locks(); }, offer: () => t.run(`document.getElementById("notice").hidden ? "" : document.getElementById("notice-text").textContent`),
        edit: async (v) => { await t.send("Page.bringToFront"); await t.run(`T.setCode(${JSON.stringify(project(v))})`); await t.wait(`sessionStorage.getItem("cc.v1")?.includes(${JSON.stringify(project(v))})`, 5000); },
        press: async (id) => { await t.send("Page.bringToFront"); await t.run(`T.click("${id}")`); await sleep(500); },
        reload: async () => { await t.send("Page.bringToFront"); await t.send("Page.reload"); await sleep(300); await start(); } };
    };
    const project = (v) => `int main(void) { return 0; } // ${v}`;
    let a, b, c;
    await check("one tab after the other: the code goes on, and nothing is offered", async () => {
      for (const v of ["n1", "n2", "n3"]) {
        a = await visit();
        assert.equal(await a.offer(), "", v);
        if (v !== "n1") assert.equal(await a.int(), v === "n2" ? "n1" : "n2");
        await a.edit(v);
        await a.close();
      }
    });
    await check("two tabs: the one saved last opens, the other's code is offered and comes with its breakpoints", async () => {
      a = await visit(); await a.edit("a1");
      b = await visit();
      assert.equal(await b.int(), "a1", "a new tab opens the newest code");
      await b.edit("b1"); await b.run("T.bp(1)"); await sleep(500);
      await a.edit("a2");
      await a.reload(); await b.reload();
      assert.deepEqual([await a.int(), await b.int()], ["a2", "b1"], "each keeps its own over a reload");
      c = await visit();
      assert.deepEqual([await c.int(), await c.offer()], ["a2", ""], "nothing is offered while its tab is open");
      await c.close(); await a.close(); await b.close();
      c = await visit();
      assert.equal(await c.int(), "a2");
      assert.match(await c.offer(), /^The code of another tab is kept too: main\.c \(last changed \d+ \w+,? \d\d:\d\d\)$/);
      await c.press("#notice-do");
      assert.deepEqual([await c.int(), await c.run(`[...document.querySelectorAll("#lines .bp")].map((x) => x.dataset.l).join()`)], ["b1", "1"]);
      assert.notEqual(await c.offer(), "", "now the first one is the other one");
      await c.press("#notice-do");
      assert.equal(await c.int(), "a2");
      await c.press("#notice-do");
      await c.reload();
      assert.equal(await c.int(), "b1");
      await c.close();
      c = await visit();
      assert.equal(await c.int(), "b1");
      assert.notEqual(await c.offer(), "");
    });
    await check("the other code is not opened while a program runs, and goes only when asked", async () => {
      await c.run(`T.key("F7")`);
      await c.wait(`T.hist().shown || /^Paused/.test(T.state())`, 5000);
      await c.press("#notice-do");
      assert.equal(await c.int(), "b1");
      assert.match(await c.run("T.state()"), /Press Stop first/);
      await c.run(`T.key("F8", { shiftKey: true })`);
      await c.press("#notice-x");
      assert.equal(await c.offer(), "");
      await c.close();
      c = await visit();
      assert.notEqual(await c.offer(), "", "closing the message keeps the code");
      await c.press("#notice-del"); await c.press("#ask button:not(#ask-yes)");
      assert.notEqual(await c.offer(), "");
      await c.press("#notice-del"); await c.press("#ask-yes");
      assert.equal(await c.offer(), "");
      await c.close();
      c = await visit();
      assert.deepEqual([await c.int(), await c.offer()], ["b1", ""]);
    });
    await check("a tab that saves before it changes the code it came with does not lose the other tab's", async () => {
      await c.edit("x1");
      b = await visit();
      assert.equal(await b.int(), "x1");
      await b.run("T.bp(1)"); await sleep(1500);
      await b.edit("y1");
      await c.close(); await b.close();
      c = await visit();
      assert.equal(await c.int(), "y1");
      assert.notEqual(await c.offer(), "");
      await c.press("#notice-do");
      assert.equal(await c.int(), "x1");
      await c.press("#notice-del"); await c.press("#ask-yes");
      assert.equal(await c.offer(), "");
    });
    await check("an untouched example is not offered; a duplicated tab counts as a tab of its own", async () => {
      b = await visit();
      await b.run(`T.example("hello"); T.click("#ask-yes")`); await sleep(1500);
      await c.edit("c2"); await b.close();
      a = await visit();
      assert.deepEqual([await a.int(), await a.offer()], ["c2", ""]);
      await a.run(`sessionStorage.setItem("cc.v1", ${JSON.stringify("")} + localStorage.getItem("cc.v1"))`);      // what "Duplicate tab" does
      await a.reload();
      await a.edit("a3"); await c.edit("c3"); await c.close(); await a.close();
      c = await visit();
      assert.equal(await c.int(), "c3");
      assert.notEqual(await c.offer(), "");
      await c.press("#notice-do");
      assert.equal(await c.int(), "a3");
      const bad = c.logs.filter((l) => /^(EXCEPTION|error)/.test(l) && !/favicon|cloudflareinsights|Executing inline script violates|\/u\/m\.js/.test(l));
      assert.deepEqual(bad, []);
    });
  } catch (e) { wrong.push(e.message); } finally { await chrome.close().catch(() => {}); }
  // a first visit on a slow line: what the script puts in has its place already (Chrome's layout shift score; 0.1 is "good")
  for (const [w, h, query] of server ? [[390, 844, ""], [360, 640, ""], [820, 1100, ""], [390, 844, "?engine=lite"]] : []) {
    const phone = await openPage("about:blank");
    try {
      await phone.size(w, h, true);
      await phone.send("Network.enable");
      await phone.send("Network.emulateNetworkConditions", { offline: false, latency: 300, downloadThroughput: 150000, uploadThroughput: 90000 });
      await phone.send("Page.addScriptToEvaluateOnNewDocument", { source: `window.SHIFT = []; new PerformanceObserver((l) => { for (const e of l.getEntries()) SHIFT.push([e.value, ...e.sources.map((x) => x.node && (x.node.id || x.node.className || x.node.nodeName))]); }).observe({ type: "layout-shift", buffered: true })` });
      await phone.send("Page.navigate", { url: base + query });
      await phone.wait(`document.getElementById("src")?.value.length > 10`, 30000);
      await phone.send("Network.emulateNetworkConditions", { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
      await phone.wait(`/^(gcc|lite)$/.test(document.getElementById("engine").dataset.kind)`, 60000);
      await new Promise((r) => setTimeout(r, 300));
      await phone.shot(`${shots}phone-${w}${query ? "-lite" : ""}.png`);
      const shift = JSON.parse(await phone.run("JSON.stringify(SHIFT)")), sum = shift.reduce((t, x) => t + x[0], 0);
      await check(`${w}x${h}${query} stays still while it loads`, async () => assert.ok(sum < 0.03, `${sum.toFixed(3)} ${JSON.stringify(shift)}`));
    } catch (e) { wrong.push(e.message); } finally { await phone.close().catch(() => {}); }
  }
  console.log(wrong.length ? `[details] FAILED\n  ${wrong.join("\n  ")}` : "[details] OK");
  return !wrong.length;
}

// Pointers (list, arrows at the code, picture) and Memory. What they say is tested in engine-gcc.test.mjs and pointers.test.mjs.
async function pointing() {
  const page = await openPage(base, { width: 1500, height: 950 });
  const log = (m) => console.log(`[pointers] ${m}`);
  const state = (re, ms = 30000) => page.wait(`${re}.test(T.state()) && T.state()`, ms);
  const toFront = async (id) => { await page.run(`document.querySelector('.dv-tab[data-tab-panel-id="${id}"]').dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0 }))`); await page.wait(`document.getElementById("${id}").offsetParent !== null`, 3000); };
  const tags = () => page.run(`[...document.querySelectorAll("#tags .ptag")].map((b) => b.dataset.line + " " + b.textContent)`);
  const CODE = `#include <stdio.h>
#include <stdlib.h>
struct node { int value; struct node *next; };
int sum(struct node *head)
{
    int total = 0;
    for (struct node *p = head; p != NULL; p = p->next)
        total += p->value;
    return total;
}
int main(void)
{
    int t[3] = {4, 8, 15};
    int *mid = &t[1], *none = NULL;
    struct node *list = malloc(sizeof *list);
    list->value = 1;
    list->next = malloc(sizeof *list);
    list->next->value = 2;
    list->next->next = NULL;
    t[0] = sum(list);
    free(list->next);
    free(list);
    return *mid;
}
`;
  try {
    await page.wait("document.readyState === 'complete'");
    await page.run(HELPERS);
    await page.wait(`T.chip().startsWith("gcc|")`, 90000);
    await page.run(`T.setCode(${JSON.stringify(CODE)}); T.bp(8)`);
    // off at first: a stop draws nothing and asks gdb nothing
    await page.run(`T.key("F8")`);
    await state("/^Paused in sum\\(\\), main\\.c line 8/");
    await page.wait(`T.rows(2).length >= 2`, 5000);
    assert.deepEqual(await tags(), []);
    // opened while paused: the list is there without a new stop; no malloc lines yet
    await toFront("ptrs");
    await page.wait(`document.querySelectorAll("#ptrs-body tr[data-k]").length >= 5`, 8000);
    assert.match(await page.run(`document.getElementById("ptrs-body").textContent`), /Tick Track memory/);
    await page.run(`T.click('#arrows input[value="wires"]')`);
    assert.ok(await page.run(`document.getElementById("track").checked`), "arrows track memory too");
    await page.run(`T.key("F8", { shiftKey: true })`);
    await state("/^Stopped/");
    assert.deepEqual(await tags(), []);
    await page.run(`T.key("F8")`);
    await state("/^Paused in sum\\(\\), main\\.c line 8/");
    await page.wait(`document.querySelectorAll("#tags .ptag").length >= 6`, 8000);
    assert.deepEqual((await tags()).sort(), ["13 t[1] ◂ mid", "14 mid → t[1]", "14 none → NULL", "15 16 B block ◂ p, head, list", "15 list → 16 B block", "4 head → 16 B block", "7 p → 16 B block"].sort());
    // geometry: every tag right of its code, none on another; each arrow ends at its filled tag; wires pass no code they cross
    const geo = await page.run(`(() => {
      const box = (e) => e.getBoundingClientRect(), T0 = [...document.querySelectorAll("#tags .ptag")], bad = [];
      for (const [i, a] of T0.entries()) { const A = box(a); for (const b of T0.slice(i + 1)) { const B = box(b); if (A.left < B.right && B.left < A.right && A.top < B.bottom && B.top < A.bottom) bad.push(a.textContent + " on " + b.textContent); } }
      const r = document.createRange(), lines = document.getElementById("hl").textContent.split("\\n"), w = document.createTreeWalker(document.getElementById("hl"), NodeFilter.SHOW_TEXT);
      const right = new Map(); let line = 1, n; while ((n = w.nextNode())) { for (let k = 0; k < n.data.length; k++) { if (n.data[k] === "\\n") { line++; continue; } if (n.data[k] === " ") continue; r.setStart(n, k); r.setEnd(n, k + 1); right.set(line, Math.max(right.get(line) || 0, r.getBoundingClientRect().right)); } }
      for (const a of T0) if (box(a).left < right.get(+a.dataset.line)) bad.push(a.textContent + " on the code");
      for (const g of document.querySelectorAll("#tags g")) {
        const to = T0.find((a) => a.dataset.k === g.dataset.k && a.classList.contains("to")), tip = box(g.querySelector(".tip")), B = box(to);
        if (Math.abs(tip.left - B.right) > 3 || tip.top < B.top - 2 || tip.bottom > B.bottom + 2) bad.push("the tip of " + to.textContent + " is at " + tip.left + ", the tag ends at " + B.right);
        const W = g.querySelector(".w"), len = W.getTotalLength(), m = W.getScreenCTM();
        for (let d = 0; d < len; d += 3) { const q = W.getPointAtLength(d).matrixTransform(m), l = Math.floor((q.y - box(document.getElementById("src")).top - 8) / 21) + 1; if (q.x < (right.get(l) || 0)) { bad.push("a wire of " + to.textContent + " crosses the code of line " + l); break; } }
      }
      return { bad, wires: document.querySelectorAll("#tags g").length };
    })()`);
    assert.deepEqual(geo, { bad: [], wires: 2 });
    // one target alone under the mouse; a click goes to the target
    await page.run(`document.querySelector('#tags .ptag[data-line="14"]').dispatchEvent(new MouseEvent("mouseover", { bubbles: true }))`);
    assert.deepEqual(await page.run(`[document.querySelectorAll("#tags .ptag.dim").length, document.querySelectorAll("#tags .ptag:not(.dim)").length]`), [5, 2]);
    await page.run(`document.querySelector('#tags .ptag[data-line="14"]').dispatchEvent(new MouseEvent("mouseout", { bubbles: true }))`);
    assert.equal(await page.run(`document.querySelectorAll(".dim").length`), 0);
    await page.run(`[...document.querySelectorAll("#tags .ptag")].find((b) => b.textContent.startsWith("mid")).click()`);
    assert.equal(await page.run(`document.getElementById("src").value.slice(document.getElementById("src").selectionStart).split("\\n")[0].trim()`), "int t[3] = {4, 8, 15};");
    // the other style: from name to name; every arrow begins and ends at the box of a name
    await toFront("ptrs");
    await page.run(`T.click('#arrows input[value="names"]')`);
    const names = await page.run(`(() => {
      const r = document.createRange(), hl = document.getElementById("hl"), box = (e) => e.getBoundingClientRect(), text = [];
      for (const m of document.querySelectorAll("#tags rect")) { const b = box(m), e = document.caretPositionFromPoint ? null : null, T0 = []; const w = document.createTreeWalker(hl, NodeFilter.SHOW_TEXT); let n; while ((n = w.nextNode())) for (let k = 0; k < n.data.length; k++) { r.setStart(n, k); r.setEnd(n, k + 1); const c = r.getBoundingClientRect(), x = (c.left + c.right) / 2, y = (c.top + c.bottom) / 2; if (n.data[k] !== "\\n" && x > b.left && x < b.right && y > b.top && y < b.bottom) T0.push(n.data[k]); } text.push(T0.join("")); }
      return { boxes: text.sort(), arrows: document.querySelectorAll("#tags g").length, tags: [...document.querySelectorAll("#tags .ptag")].map((x) => x.textContent) };
    })()`);
    assert.deepEqual(names, { boxes: ["head", "list", "malloc", "mid", "p", "t"], arrows: 4, tags: ["none → NULL"] });
    await page.shot(`${shots}pointers-4-names.png`);
    await page.run(`T.click('#arrows input[value="wires"]')`);
    assert.equal(await page.run(`document.querySelectorAll("#tags .ptag").length`), 7);
    // the list
    const rows = () => page.run(`[...document.querySelectorAll("#ptrs-body tr[data-k]")].map((r) => [...r.cells].map((c) => c.textContent).join(" | "))`);
    assert.deepEqual(await rows(), ["p | 16 B block, main.c line 15 | struct node * | sum()", "head | 16 B block, main.c line 15 | struct node * | sum()", "mid | t[1], main.c line 13 | int * | main()",
      "none | NULL | int * | main()", "list | 16 B block, main.c line 15 | struct node * | main()", "next | 16 B block, main.c line 17 | struct node * | the 16 B block", "next | NULL | struct node * | the 16 B block"]);
    await page.shot(`${shots}pointers-1-list.png`);
    // the picture follows the steps and looking back
    await page.run(`document.querySelector('#ptr-view input[value="pic"]').click()`);
    const boxes = () => page.run(`[...document.querySelectorAll(".pbox")].map((b) => b.querySelector("b").textContent + ": " + [...b.querySelectorAll(".pv")].map((v) => v.firstChild.textContent + (v.querySelector("u") ? " ->" : "=" + v.querySelector("em").textContent)).join(", "))`);
    const PIC = ["sum(): p ->, head ->, total=0", "main(): t={4, 8, 15}, mid ->, none=NULL, list ->", "16 B, line 15: value=1, next ->", "16 B, line 17: value=2, next=NULL"];
    assert.deepEqual(await boxes(), PIC);
    assert.equal(await page.run(`document.querySelectorAll(".pic g").length`), 5);
    await page.shot(`${shots}pointers-2-picture.png`);
    await page.run(`T.key("F8")`);
    await page.wait(`T.hist().at === "stop 2 of 2" && document.querySelector(".pbox")?.textContent.includes("total1")`, 8000);
    await page.run("T.back()");
    assert.deepEqual(await boxes(), PIC, "looking back shows that moment");
    assert.equal(await page.run(`document.querySelectorAll("#tags .ptag").length`), 7);
    await page.run("T.now()");
    assert.match((await boxes())[0], /total=1$/);
    // memory
    await toFront("mem");
    await page.wait(`document.querySelectorAll(".memt td[data-k]").length === 256`, 8000);
    const go = async (t) => { await page.run(`document.getElementById("mem-at").value = ${JSON.stringify(t)}; document.getElementById("mem-form").requestSubmit()`); await page.wait(`document.querySelectorAll('.memt td[data-k][tabindex="0"]').length === 1`, 5000); await new Promise((r) => setTimeout(r, 250)); };
    await go("&total");
    const cell = () => page.run(`document.querySelector('.memt td[tabindex="0"]').textContent`);
    assert.equal(await cell(), "01");
    assert.match(await page.run(`document.querySelector('.memt td[tabindex="0"]').title`), /^total: int, byte 0$/);
    assert.ok((await page.run(`document.querySelector('.memt td[tabindex="0"]').closest("tr").textContent`)).includes("total"));
    // two hex digits change the byte: the watches, and the program, see it
    const type = async (k) => page.run(`document.querySelector('.memt td[tabindex="0"]').dispatchEvent(new KeyboardEvent("keydown", { key: "${k}", bubbles: true, cancelable: true }))`);
    await page.run(`document.querySelector('.memt td[tabindex="0"]').focus()`);
    await type("2"); await type("a");
    await page.wait(`T.rows(2).includes("total=42")`, 5000);
    await page.wait(`document.querySelector('.memt td[tabindex="0"]').textContent === "00"`, 5000);      // on to the next byte
    assert.equal(await page.run(`document.activeElement.dataset.k !== undefined`), true, "the keyboard stays in the table");
    await page.run(`T.key("F7")`);
    await state("/^Paused in sum\\(\\), main\\.c line 7/");
    await page.wait(`T.rows(2).includes("total=44")`, 5000);
    await page.wait(`document.querySelectorAll(".memt td.chg").length > 0`, 5000);
    assert.deepEqual(await page.run(`[...document.querySelectorAll(".memt td.chg")].map((c) => c.title.split(":")[0])`), ["total"], "what the step changed is marked");
    await go("nosuch");
    await state('/No symbol "nosuch"/');
    await page.run(`{ const s = document.getElementById("mem-go"); s.value = "heap"; s.dispatchEvent(new Event("change")); }`);
    await page.wait(`document.querySelector(".memt")?.textContent.includes("16 B block, line 15")`, 5000);
    await page.run(`{ const s = document.getElementById("mem-go"); s.value = "code"; s.dispatchEvent(new Event("change")); }`);
    await page.wait(`/holds code/.test(document.getElementById("mem-body").textContent)`, 5000);
    await page.shot(`${shots}pointers-3-memory.png`);
    await page.run("T.back()");
    assert.match(await page.run(`document.getElementById("mem-body").textContent`), /as it is now/);
    await page.run("T.now()");
    await page.wait(`document.querySelectorAll(".memt td[data-k]").length === 256`, 5000);
    // Visualize with everything on ends, and the end clears the code
    await page.run(`T.key("F8", { shiftKey: true })`);
    await state("/^Stopped/");
    await page.run(`T.click("#clear-bp"); T.vis()`);
    await state("/^Finished/", 60000);
    assert.deepEqual(await tags(), []);
    await page.run("T.back()");
    await page.wait(`document.querySelectorAll("#tags .ptag").length > 0`, 3000);
    // kept for the next visit; a layout from before these windows gets them
    await page.run(`new Promise((r) => setTimeout(r, 400))`);
    await page.run(`(() => { const s = JSON.parse(localStorage.getItem("cc.v1")); const d = s.layout && s.layout.dock; if (d) { s.layout.v = 2; const strip = (n) => { if (Array.isArray(n.data)) n.data.forEach(strip); else if (n.data) { n.data.views = n.data.views.filter((v) => v !== "ptrs" && v !== "mem"); if (!n.data.views.includes(n.data.activeView)) n.data.activeView = n.data.views[0]; } }; strip(d.grid.root); delete d.panels.ptrs; delete d.panels.mem; } for (const st of [localStorage, sessionStorage]) st.setItem("cc.v1", JSON.stringify(s)); window.LAY = !!d; })()`);
    assert.ok(await page.run("window.LAY"), "there was a saved layout");
    await page.run("delete window.T; location.reload()").catch(() => {});
    await page.wait("typeof T === 'undefined' && document.readyState === 'complete'");
    await page.run(HELPERS);
    await page.wait(`document.querySelectorAll("#dock .dv-tab").length === 8`, 20000);
    assert.deepEqual(await page.run(`[document.querySelector("#arrows input:checked").value, document.querySelector('#ptr-view input:checked').value, document.getElementById("track").checked]`), ["wires", "pic", true]);
    const bad = page.logs.filter((l) => /^(EXCEPTION|error)/.test(l) && !/favicon|cloudflareinsights|Executing inline script violates|\/u\/m\.js/.test(l));
    assert.deepEqual(bad, []);
    log("OK");
    return true;
  } catch (e) {
    console.log(`[pointers] FAILED: ${e.message}`);
    console.log("state:", await page.run("typeof T === 'object' ? T.state() : document.title").catch(() => "?"), page.logs.slice(-8).join("\n"));
    await page.shot(`${shots}pointers-FAILED.png`).catch(() => {});
    return false;
  } finally { await page.close().catch(() => {}); }
}

// the C++ page: cc.colombus.fun/cpp/
async function cpp() {
  const page = await openPage(base + "?engine=lite");
  const t0 = Date.now(), log = (m) => console.log(`[cpp ${((Date.now() - t0) / 1000).toFixed(1)}s] ${m}`);
  const state = (re, ms = 60000) => page.wait(`${re}.test(T.state()) && T.state()`, ms);
  const ready = async () => { await page.wait("typeof T === 'undefined' && document.readyState === 'complete'"); await page.run(HELPERS); await page.wait(`T.chip().startsWith("gcc|")`, 120000); };
  const of = (re) => served.filter((p) => re.test(p)).length;
  try {
    // the C page says once that there is a C++ page
    await page.wait("document.readyState === 'complete'");
    await page.run(HELPERS);
    assert.ok(await page.run(`document.getElementById("newcomer").checkVisibility()`), "a first visit is told");
    await page.run(`T.click("#newcomer-x")`);
    await new Promise((r) => setTimeout(r, 400));
    await page.run("delete window.T; location.reload()").catch(() => {});
    await page.wait("typeof T === 'undefined' && document.readyState === 'complete'");
    await page.run(HELPERS);
    assert.equal(await page.run(`document.getElementById("newcomer").hidden`), true, "once");
    // Language in Options leads to the other page; each has its own code
    await page.run(`T.setCode("int c_code;\\n")`);
    await page.run(`T.click("#opts-btn"); document.getElementById("lang").value = "cpp"; delete window.T; document.querySelector('#opts button[value="save"]').click()`).catch(() => {});
    await page.wait(`location.pathname === "/cpp/"`, 10000);
    await ready();
    log("ready: " + (await page.run("T.chip()")) + (server ? `, ${of(/^\/img\/cpp-/)} requests for the C++ image` : ""));
    assert.deepEqual(await page.run(`[document.title.slice(0, 19), document.querySelector("h1").firstChild.data.trim(), document.querySelector(".tab .nm").textContent, document.getElementById("newcomer").hidden]`), ["c++: a C++ compiler", "C++", "main.cpp", true]);
    await page.size(1366, 768);
    assert.equal(await page.run(`document.querySelector(".bar").offsetHeight`), 60, "the top bar is one row on a laptop");
    const t = Date.now();
    await page.run(`T.key("F9")`);
    await state("/^Finished/");
    assert.match(await page.run("T.out()"), /^Hello, world!\n1 squared is 1\n[\s\S]*5 squared is 25\n/);
    log(`the first Build and Run took ${Date.now() - t} ms`);
    await page.shot(`${shots}cpp-1-run.png`);
    // a class, a vector and a string in the debugger
    const code = `#include <iostream>
#include <string>
#include <vector>

class Counter
{
public:
    void add(int n) { total += n; }
    int total = 0;
};

int main()
{
    std::vector<int> v = {3, 1, 2};
    std::string name = "sum";
    Counter c;
    for (int x : v)
        c.add(x);
    int *p = new int(c.total);
    std::cout << name << " " << *p << std::endl;
    delete p;
    return 0;
}
`;
    await page.run(`T.setCode(${JSON.stringify(code)}); T.bp(17); T.key("F8")`);
    await state("/^Paused in main\\(\\), main\\.cpp line 17/");
    await page.wait(`T.rows(2).length > 3`, 8000);
    const rows = await page.run("T.rows(2)");
    assert.ok(rows.includes('name="sum"') && rows.includes("[0]=3") && rows.includes("[2]=2") && rows.includes("total=0"), rows.join(" "));
    assert.ok(!rows.some((r) => /^(public|private|_vptr)/.test(r)), rows.join(" "));
    await page.run(`T.click("#clear-bp"); T.bp(18); T.key("F8", { shiftKey: true })`);
    await state("/^Stopped/");
    // arrows know new
    await page.run(`T.click("#clear-bp"); T.bp(20); T.click('#arrows input[value="wires"]'); T.key("F8")`);
    await state("/^Paused in main\\(\\), main\\.cpp line 20/");
    await page.wait(`[...document.querySelectorAll("#tags .ptag")].some((b) => b.textContent === "4 B block ◂ p")`, 8000);
    await page.shot(`${shots}cpp-2-debug.png`);
    await page.run(`T.key("F8")`);
    await state("/^Finished/");
    assert.match(await page.run("T.out()"), /sum 6\n/);
    // Visualize stays in the program's own lines
    await page.run(`T.click("#clear-bp"); T.click('#arrows input[value=""]'); T.vis()`);
    await state("/^Finished/", 120000);
    const n = await page.run(`T.hist().at && document.getElementById("h-pos").max`);
    assert.ok(n > 10 && n < 60, `${n} steps`);
    // an error inside a template points to the program's line; the editor knows C++ words and files
    await page.run(`T.setCode("#include <algorithm>\\n#include <list>\\nint main()\\n{\\n    std::list<int> l;\\n    std::sort(l.begin(), l.end());\\n}\\n"); T.key("F9", { ctrlKey: true })`);
    await state("/^Build failed.* in main\\.cpp, line 6/");
    await page.run(`T.setCode("class A{public:int x;};\\nint main(){auto a=A();return a.x;}\\n"); T.click("#format-btn")`);
    await state("/^main\\.cpp formatted/");
    assert.equal(await page.run(`document.getElementById("src").value`), "class A\n{\npublic:\n    int x;\n};\nint main()\n{\n    auto a = A();\n    return a.x;\n}\n");
    assert.deepEqual(await page.run(`["class", "public", "auto"].map((w) => [...document.querySelectorAll("#hl i")].some((i) => i.textContent === w))`), [true, true, true]);
    assert.equal(await page.run(`document.getElementById("hl").textContent === document.getElementById("src").value + "\\n"`), true);
    await page.run(`T.click("#add")`);
    assert.equal(await page.run(`document.querySelector(".rn").value`), "file1.cpp");
    await page.run(`document.querySelector(".rn").blur()`);
    // the next visit downloads nothing again
    await page.run(`new Promise((r) => setTimeout(r, 400))`);
    const before = [of(/^\/img\//), img.bytes];
    await page.run("delete window.T; location.reload()").catch(() => {});
    await ready();
    await page.run(`T.example("shapes")`);
    await page.wait(`document.getElementById("ask").open`);
    await page.run(`T.click("#ask-yes")`);
    await page.wait(`document.querySelectorAll(".tab .nm").length === 3`);
    await page.run(`T.key("F9")`);
    await state("/^Finished/");
    assert.match(await page.run("T.out()"), /Together: 10\.1416/);
    if (server) log(`second visit: ${of(/^\/img\//) - before[0]} more image requests`);
    // the C page still has its code
    await page.send("Page.navigate", { url: base + "?engine=lite" });
    await page.wait(`location.pathname === "/" && document.getElementById("src")?.value === "int c_code;\\n"`, 20000);
    const bad = page.logs.filter((l) => /^(EXCEPTION|error)/.test(l) && !/favicon|cloudflareinsights|Executing inline script violates|\/u\/m\.js/.test(l));
    assert.deepEqual(bad, []);
    log("OK");
    return true;
  } catch (e) {
    console.log(`[cpp] FAILED: ${e.message}`);
    console.log("state:", await page.run("typeof T === 'object' ? T.state() + ' | ' + T.chip() : document.title").catch(() => "?"), page.logs.slice(-8).join("\n"));
    await page.shot(`${shots}cpp-FAILED.png`).catch(() => {});
    return false;
  } finally { await page.close().catch(() => {}); }
}

// a phone: one screen without page scrolling, the panel that matters, the signs above the keyboard, sideways. What a real phone's own
// keyboard and browser bars do cannot be tested here
async function phone() {
  const page = await openPage(base);
  const log = (m) => console.log(`[phone] ${m}`);
  const state = (re, ms = 60000) => page.wait(`${re}.test(T.state()) && T.state()`, ms);
  const shown = (sel) => page.run(`[...document.querySelectorAll(${JSON.stringify(sel)})].filter((e) => e.checkVisibility()).map((e) => e.dataset.act || e.id || e.textContent.trim())`);
  const keys = () => shown(".key");
  const tab = () => page.run(`document.querySelector('.btabs [aria-selected="true"]').id`);
  // nothing beyond the screen, all parts on it, no field that makes iOS zoom, nothing too small for a thumb
  const fits = async (when) => assert.deepEqual(await page.run(`(() => {
    const bad = [], W = innerWidth, H = innerHeight, of = (id) => document.getElementById(id).getBoundingClientRect();
    if (document.documentElement.scrollWidth > W || document.documentElement.scrollHeight > H || scrollY) bad.push("the page scrolls: " + document.documentElement.scrollWidth + "x" + document.documentElement.scrollHeight + " in " + W + "x" + H);
    for (const e of document.querySelectorAll(".bar, .editor-pane, .bottom")) { const r = e.getBoundingClientRect(); if (r.height && (r.left < 0 || r.right > W + 1 || r.bottom > H + 1 || r.top < 0)) bad.push(e.className + " is not on the screen"); }
    if (document.getElementById("ed").clientHeight < 100) bad.push("only " + document.getElementById("ed").clientHeight + " px of code");
    for (const e of document.querySelectorAll(".keys .key, .btabs button, .tools > *, #watch-in, #in, #help-btn")) if (e.checkVisibility() && e.type !== "file") { const r = e.getBoundingClientRect(); if (r.height < 28) bad.push((e.id || e.textContent) + " is " + r.height + " high"); }
    for (const e of document.querySelectorAll("input:not([type=checkbox], [type=radio], [type=range], [type=file]), textarea, select")) if (e.checkVisibility() && parseFloat(getComputedStyle(e).fontSize) < 16) bad.push(e.id + " has " + getComputedStyle(e).fontSize);
    const kr = [...document.querySelectorAll(".keys .key")].filter((k) => k.checkVisibility()).map((k) => k.getBoundingClientRect()); if (new Set(kr.map((r) => r.top)).size > 1) bad.push("the keys take several rows"); if (kr.some((r) => r.right > W + 1)) bad.push("a key is off the screen");
    return bad; })()`), [], when);
  const reload = async () => { await page.run("delete window.T; location.reload()").catch(() => {}); await page.wait("typeof T === 'undefined' && document.readyState === 'complete'"); await page.run(HELPERS); await page.wait(`T.chip().startsWith("gcc|")`, 90000); };
  try {
    await page.send("Emulation.setTouchEmulationEnabled", { enabled: true });
    await page.size(390, 844, true);
    await page.wait("document.readyState === 'complete'");
    await page.run(HELPERS);
    await reload();
    for (const [w, h] of [[320, 568], [360, 640], [390, 844], [768, 1024], [820, 1180]]) { await page.size(w, h, true); await new Promise((r) => setTimeout(r, 250)); await fits(`${w}x${h}`); }
    await page.size(390, 844, true);
    assert.deepEqual(await keys(), ["build", "run", "visual", "debug"]);
    await page.run(`T.key("F9")`);
    await state("/^Finished/");
    assert.equal(await tab(), "tab-console");
    // stepping: the variables come up by themselves, next to the code; a tab somebody picks stays
    await page.run(`T.bp(14); T.key("F8")`);
    await state("/^Paused in main\\(\\), main\\.c line 14/");
    await page.wait(`document.querySelector('.btabs [aria-selected="true"]').id === "tab-side" && T.rows(2).includes("i=1")`, 5000);
    assert.deepEqual(await keys(), ["debug", "next", "step", "out", "stop"]);
    assert.equal(await page.run(`document.querySelector('.key[data-act="debug"] span').innerText.trim()`), "Continue");
    await fits("paused");
    await page.shot(`${shots}phone-1-paused.png`);
    const lineShown = () => page.run(`(() => { const m = document.getElementById("mark").getBoundingClientRect(), e = document.getElementById("ed").getBoundingClientRect(); return m.top >= e.top && m.bottom <= e.bottom; })()`);
    assert.ok(await lineShown(), "the line that runs next is in view");
    await page.run(`T.click("#tab-console"); T.key("F7")`);
    await page.wait(`!/line 14/.test(T.state()) && /^Paused/.test(T.state())`, 8000);
    assert.equal(await tab(), "tab-console", "picked by hand: it stays");
    for (const id of ["tab-res", "tab-ptrs", "tab-mem", "tab-build", "tab-side"]) { await page.run(`T.click("#${id}")`); await new Promise((r) => setTimeout(r, 400)); await fits(id); assert.deepEqual(await shown(".bottom > [role=tabpanel], .bottom > .side"), [await page.run(`document.getElementById("${id}").getAttribute("aria-controls")`)]); }
    await page.run(`T.key("F8", { shiftKey: true })`);
    await state("/^Stopped/");
    // the next run starts with the console and brings the variables again; a program that asks shows the console with its Input line
    await page.run(`T.click("#clear-bp"); T.setCode(${JSON.stringify('#include <stdio.h>\nint main(void)\n{\n    int x = 0;\n    scanf("%d", &x);\n    printf("<%d>", x);\n    return 0;\n}\n')}); T.bp(5); T.key("F8")`);
    await state("/^Paused in main\\(\\), main\\.c line 5/");
    await page.wait(`document.querySelector('.btabs [aria-selected="true"]').id === "tab-side"`, 3000);
    await page.run(`T.key("F7")`);
    await page.wait(`document.querySelector('.btabs [aria-selected="true"]').id === "tab-console" && !document.getElementById("in").disabled`, 5000);
    await page.run(`T.type("7")`);
    await state("/^Paused in main\\(\\), main\\.c line 6/");
    await page.wait(`document.querySelector('.btabs [aria-selected="true"]').id === "tab-side"`, 3000);
    await page.run(`T.key("F8")`);
    await state("/^Finished/");
    // the grip between code and panel
    const h0 = await page.run(`document.querySelector(".bottom").offsetHeight`);
    const [gx, gy] = await page.run(`(() => { const r = document.getElementById("split").getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`);
    for (const [type, y] of [["touchStart", gy], ["touchMove", gy - 60], ["touchMove", gy - 100]]) await page.send("Input.dispatchTouchEvent", { type, touchPoints: [{ x: gx, y }] });
    await page.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    assert.ok(Math.abs((await page.run(`document.querySelector(".bottom").offsetHeight`)) - h0 - 100) < 4, "dragging the grip makes the panel higher");
    // the keyboard is up for the code: it has the room, and the signs are there. (Headless Chrome has no keyboard: the screen gets shorter instead)
    await page.run(`document.getElementById("src").focus(); document.getElementById("src").setSelectionRange(0, 0)`);
    await page.size(390, 500, true);
    await page.wait(`document.body.classList.contains("typing")`, 3000);
    assert.deepEqual(await shown(".bottom, .split, .syms"), ["syms"]);
    await page.run(`[...document.querySelectorAll("#syms button")].find((b) => b.textContent === "{").click(); [...document.querySelectorAll("#syms button")].find((b) => b.textContent === "←").click(); document.querySelector("#syms button").click()`);
    assert.equal(await page.run(`document.getElementById("src").value.slice(0, 6)`), "    {#");
    await page.run(`document.execCommand("undo"); document.execCommand("undo")`);
    assert.equal(await page.run(`document.getElementById("src").value.slice(0, 2)`), "#i", "what they type can be undone");
    await page.shot(`${shots}phone-2-typing.png`);
    await page.run(`document.getElementById("src").blur()`);
    await page.wait(`!document.body.classList.contains("typing")`, 3000);
    await page.size(390, 844, true);
    // sideways: code and panel next to each other, in one screen; no Dockview for a thumb
    await page.size(844, 390, true);
    await page.wait(`!document.body.classList.contains("docked") && innerWidth === 844`, 3000);
    await page.run(`T.key("F8")`);
    await state("/^Paused in main\\(\\), main\\.c line 5/");
    await new Promise((r) => setTimeout(r, 400));
    await fits("sideways");
    assert.ok(await page.run(`document.querySelector(".bottom").getBoundingClientRect().left > document.getElementById("ed").getBoundingClientRect().right - 2`));
    await page.shot(`${shots}phone-3-sideways.png`);
    await page.run(`T.key("F8", { shiftKey: true })`);
    // dialogs fit, and a tablet or computer gets the windows
    await page.size(360, 640, true);
    for (const id of ["help", "opts"]) { await page.run(`T.click("#${id}-btn")`); assert.deepEqual(await page.run(`(() => { const r = document.getElementById("${id}").getBoundingClientRect(); return [r.left >= 0, r.right <= innerWidth, r.top >= 0, r.bottom <= innerHeight]; })()`), [true, true, true, true], id); await page.run(`document.getElementById("${id}").close()`); }
    await page.send("Emulation.setTouchEmulationEnabled", { enabled: false });
    await page.size(1366, 768);
    await page.wait(`document.body.classList.contains("docked")`, 5000);
    const bad = page.logs.filter((l) => /^(EXCEPTION|error)/.test(l) && !/favicon|cloudflareinsights|Executing inline script violates|\/u\/m\.js/.test(l));
    assert.deepEqual(bad, []);
    log("OK");
    return true;
  } catch (e) {
    console.log(`[phone] FAILED: ${e.message}`);
    console.log("state:", await page.run("typeof T === 'object' ? T.state() + ' | ' + innerWidth + 'x' + innerHeight : document.title").catch(() => "?"), page.logs.slice(-6).join("\n"));
    await page.shot(`${shots}phone-FAILED.png`).catch(() => {});
    return false;
  } finally { await page.close().catch(() => {}); }
}

// the list of suggestions: typed with real keys, in the gcc engine and in Lite
async function complete(name, query, engineKind) {
  const cpp = name === "complete-cpp";
  const page = await openPage(base + query), wrong = [];
  const check = async (what, f) => { try { await f(); console.log(`[${name}] ${what}`); } catch (e) { wrong.push(`${what}: ${e.message}`); } };
  const KEYS = { Enter: 13, Tab: 9, Escape: 27, ArrowDown: 40, ArrowUp: 38, ArrowLeft: 37, Backspace: 8, " ": 32 };
  const press = async (key, mod = 0) => {
    const printable = key.length === 1 && !mod, code = KEYS[key] ?? key.toUpperCase().charCodeAt(0);
    const ev = { key, code: key === " " ? "Space" : undefined, windowsVirtualKeyCode: printable && /[^A-Za-z0-9 ]/.test(key) ? 0 : code, modifiers: mod };
    await page.send("Input.dispatchKeyEvent", { type: "keyDown", ...ev, ...(printable ? { text: key } : key === "Enter" ? { text: "\r" } : {}) });
    await page.send("Input.dispatchKeyEvent", { type: "keyUp", ...ev });
  };
  const type = async (text) => { for (const ch of text) await press(ch); };
  const list = () => page.run(`document.getElementById("sug").hidden ? null : [...document.querySelectorAll("#sug [role=option]")].map((r) => r.querySelector("b").textContent)`);
  const hint = (w) => page.run(`[...document.querySelectorAll("#sug [role=option]")].filter((r) => r.querySelector("b").textContent === ${JSON.stringify(w)}).map((r) => r.querySelector("span").textContent)[0] ?? null`);
  const has = (w, ms = 15000) => page.wait(`!document.getElementById("sug").hidden && [...document.querySelectorAll("#sug b")].some((b) => b.textContent === ${JSON.stringify(w)})`, ms);
  const gone = () => page.wait(`document.getElementById("sug").hidden`, 3000);
  const value = () => page.run("document.getElementById('src').value");
  // the code with the caret at |
  const start = (code) => page.run(`(() => { const s = document.getElementById("src"), c = ${JSON.stringify(code)}, at = c.indexOf("|"); T.setCode(c.replace("|", "")); s.focus(); s.setSelectionRange(at, at); })()`);
  const NODE = '#include <stdio.h>\ntypedef struct node { int value; struct node *next; } Node;\nint main(void)\n{\n    Node *head = NULL;\n    int counter = 0;\n    { int hidden = 1; }\n    |\n    return 0;\n}\n';
  try {
    await page.wait("document.readyState === 'complete'");
    await page.run(HELPERS);
    await page.wait(`T.chip().startsWith("${engineKind}|")`, 90000);
    // the code moves into its window once, a frame after that comes: a key pressed in between goes nowhere
    await page.wait(`document.querySelector("#dock .dv-dockview")`, 20000);
    await page.run("new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(1))))");
    await check("two letters open the list, Enter takes the first, one undo brings the letters back", async () => {
      await start(NODE);
      await type("c");
      await new Promise((r) => setTimeout(r, 1200));
      assert.equal(await list(), null, "one letter");
      await type("ou");
      await has("counter");
      await press("Enter");
      await gone();
      assert.match(await value(), /\n    counter\n    return/);
      await press("z", 2);
      assert.match(await value(), /\n    cou\n    return/);
    });
    await check("the arrows choose, Tab takes; Esc closes; without the list Tab and Enter are themselves again", async () => {
      await start(NODE);
      await type("co");
      await has("const");
      const all = await list();
      await press("ArrowDown"); await press("ArrowDown"); await press("ArrowUp");
      const id = await page.run("document.getElementById('src').getAttribute('aria-activedescendant')");
      assert.equal(await page.run(`document.getElementById(${JSON.stringify(id)}).querySelector("b").textContent`), all[1]);
      await press("Tab");
      assert.ok((await value()).includes("    " + all[1] + "\n"), all[1]);
      await type(" co");
      await has("const");
      await press("Escape");
      await gone();
      await press("Enter");
      assert.match(await value(), / co\n    \n/);
      await press("Tab");
      assert.match(await value(), / co\n        \n/);
      assert.equal(await page.run("document.activeElement.id"), "src");
    });
    await check("a word typed to its end: Enter is a new line; nothing in comments and strings; a click and an arrow close", async () => {
      await start(NODE);
      await type("con");
      await has("continue");
      await type("st");
      await press("Enter");
      assert.match(await value(), /\n    const\n    \n/);
      for (const text of ["// cou", "\"cou"]) { await start(NODE); await type(text); await new Promise((r) => setTimeout(r, 900)); assert.equal(await list(), null, text); }
      await start(NODE);
      await type("cou");
      await has("counter");
      await press("ArrowLeft");
      await gone();
      await start(NODE);
      await press(" ", 2);          // Ctrl+Space, with nothing typed
      await has("counter");
      await page.run(`document.getElementById("src").dispatchEvent(new PointerEvent("pointerdown"))`);
      await gone();
      await start(NODE.replace("|", "cou|nt"));
      await press(" ", 2);          // in a word: all of it is replaced
      await has("counter");
      await press("Enter");
      assert.match(await value(), /\n    counter\n/);
    });
    await check("a phone's keyboard, which composes words, and a tap", async () => {
      await start(NODE);
      for (const text of ["c", "co", "cou"]) await page.send("Input.imeSetComposition", { text, selectionStart: text.length, selectionEnd: text.length });
      await has("counter");
      await page.run(`[...document.querySelectorAll("#sug [role=option]")].find((r) => r.textContent.startsWith("counter")).click()`);
      assert.match(await value(), /\n    counter\n/);
    });
    if (cpp) {
      await check("C++: the words of the files, keywords, headers; no member is made up by the C compiler", async () => {
        await start("#include <io|\nclass Parking { int places; };\nint main() { }\n");
        await type("s");
        await has("iostream");
        await start("#include <iostream>\nclass Parking { int places; };\nint main()\n{\n    |\n}\n");
        await type("Par");
        await has("Parking");
        await press("Escape");
        await type("k; name");
        await has("namespace");
        await page.shot(shots + name + ".png");
      });
    } else if (engineKind === "gcc") {
      await check("gcc decides: types, scope, members, headers", async () => {
        await start(NODE);
        await type("hi");
        await new Promise((r) => setTimeout(r, 2500));
        assert.equal(await list(), null, "hidden is not in scope here");
        await start(NODE);
        await type("he");
        await has("head");
        await page.wait(`[...document.querySelectorAll("#sug span")].some((s) => s.textContent === "Node *")`, 15000);
        await press("Enter");
        await type("->");
        await has("next");
        assert.deepEqual(await list(), ["next", "value"]);
        assert.equal(await hint("value"), "int");
        await page.shot(shots + name + "-members.png");
        await type("va");
        await has("value");
        await press("Tab");
        assert.match(await value(), /\n    head->value\n/);
        await start(NODE);
        await type("pri");
        await has("printf");
        assert.equal(await hint("printf"), "int (const char *, ...)");
        await page.shot(shots + name + "-header.png");
        await start("#include <std|\nint main(void) { return 0; }\n");
        await type("i");
        await has("stdio.h");
      });
      await check("typing at speed, then Build: the list is in nobody's way", async () => {
        await start(NODE);
        await type('printf("%d", counter);');
        await new Promise((r) => setTimeout(r, 1500));
        assert.equal(await list(), null);
        assert.match(await value(), /    printf\("%d", counter\);\n/);
        await type("cou");
        await page.run(`T.setCode(document.getElementById("src").value.replace("cou\\n", "\\n")); T.key("F9")`);
        await page.wait(`/^Finished/.test(T.state())`, 30000);
        assert.match(await page.run("T.out()"), /^0/);
        assert.equal(await list(), null);
      });
      await check("a debugged program: no list while the code is locked", async () => {
        await page.run(`T.key("F7", { shiftKey: true })`);
        await page.wait(`/^Paused/.test(T.state())`, 60000);
        await page.run(`document.getElementById("src").focus()`);
        await press(" ", 2);
        await new Promise((r) => setTimeout(r, 1000));
        assert.equal(await list(), null);
        await page.run(`T.key("F8", { shiftKey: true })`);
        await page.wait(`/^Stopped/.test(T.state())`);
      });
      await check("the list stays inside the code window: at the bottom, at the right, on a phone", async () => {
        const inside = () => page.run(`(() => { const a = document.getElementById("sug").getBoundingClientRect(), b = document.getElementById("ed").getBoundingClientRect(); return a.top >= b.top - 1 && a.bottom <= b.bottom + 1 && a.left >= b.left - 1 && a.right <= b.right + 1 && a.height > 20 ? "" : JSON.stringify([a, b]); })()`);
        const many = "int main(void) { int counter;\n" + "    counter++;\n".repeat(60);
        for (const [w, h, phone] of [[1366, 768, false], [390, 844, true]]) {
          await page.size(w, h, phone);
          await new Promise((r) => setTimeout(r, 800));
          await start(many + "    |\n}\n");
          await type("cou");
          await has("counter");
          assert.equal(await inside(), "", `bottom, ${w}`);
          await start("int main(void) { int counter;\n" + " ".repeat(200) + "|\n}\n");
          await type("cou");
          await has("counter");
          assert.equal(await inside(), "", `right, ${w}`);
          await page.shot(`${shots}${name}-${w}.png`);
        }
        await page.run(`document.querySelector("#sug [role=option]").click()`);          // a tap
        assert.match(await value(), / counter\n/);
        await page.size(1366, 768);
      });
    } else {
      await check("Lite: the words of the files and of C", async () => {
        await start(NODE);
        await type("hi");
        await has("hidden");
      });
    }
    const errors = page.logs.filter((l) => /EXCEPTION|^error|suggestions/.test(l) && !/favicon|cloudflareinsights|Executing inline script violates|.u.m[.]js/.test(l));
    if (errors.length) wrong.push("console: " + errors.join(" | "));
  } catch (e) { wrong.push(e.message); } finally { await page.close().catch(() => {}); }
  console.log(wrong.length ? `[${name}] FAILED\n  ${wrong.join("\n  ")}` : `[${name}] OK`);
  return !wrong.length;
}

let ok = true;
if (which === "gcc" || which === "all") ok = (await scenario("gcc", "", "gcc")) && ok;
if (which === "lite" || which === "all") ok = (await scenario("lite", "?engine=lite", "lite")) && ok;
if (which === "rough" || which === "all") ok = (await rough()) && ok;
if (which === "theme" || which === "all") ok = (await theme()) && ok;
if (which === "format" || which === "all") ok = (await formatting()) && ok;
if (which === "details" || which === "all") ok = (await details()) && ok;
if (which === "complete" || which === "all") {
  ok = (await complete("complete-gcc", "", "gcc")) && ok;
  ok = (await complete("complete-lite", "?engine=lite", "lite")) && ok;
  ok = (await complete("complete-cpp", "cpp/", "gcc")) && ok;
}
if (which === "windows" || which === "all") ok = (await windows()) && ok;
if (server && (which === "hints" || which === "all")) ok = (await hints()) && ok;
if (which === "resources" || which === "all") ok = (await resources()) && ok;
if (which === "pointers" || which === "all") ok = (await pointing()) && ok;
if (which === "phone" || which === "all") ok = (await phone()) && ok;
if (which === "cpp" || which === "all") ok = (await cpp()) && ok;
if (which === "history" || which === "all") {
  ok = (await history("history-gcc", "", "gcc")) && ok;
  ok = (await history("history-lite", "?engine=lite", "lite")) && ok;
}
if (server && (which === "offline" || which === "all")) ok = (await offline()) && ok;
server?.close();
console.log(ok ? "BROWSER TESTS OK" : "BROWSER TESTS FAILED");
process.exit(ok ? 0 : 1);
