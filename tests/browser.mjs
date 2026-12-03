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
const base = process.env.CC_URL || "http://127.0.0.1:8792/";
// what the disk image costs a visitor: how many requests, how many bytes (local server only)
const img = { n: 0, bytes: 0 }, served = [];
const server = process.env.CC_URL ? null : await serve(8792, { "/": root + "dist/site" }, (path, bytes) => { served.push(path); if (path.startsWith("/img/")) { img.n++; img.bytes += bytes; } });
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
      // 15. a big array in 1,000 kept stops, in and out of a function: what did not change is kept once (was 400 MB),
      //     and a past stop still shows its own values
      const big = "int twice(int x)\n{\n    return 2 * x;\n}\nint main(void)\n{\n    int m[90][90];\n    int a[4] = {0, 0, 0, 0};\n    for (int i = 1; i < 2000; i++)\n    {\n        m[i % 90][3] = twice(i);\n        a[i % 4] = i;\n    }\n    return 0;\n}\n";
      const used = async () => { for (let i = 0; i < 3; i++) await page.send("HeapProfiler.collectGarbage"); return (await page.send("Runtime.getHeapUsage")).result.usedSize / 1048576; };
      const before = await used();
      await page.run(`T.setCode(${JSON.stringify(big)}); T.vis()`);
      await state("/^Visualize kept 1000 steps/", 60000);
      const grown = Math.round(await used() - before);
      log(`1,000 stops with int m[90][90]: ${grown} MB`);
      assert.ok(grown < 40, `${grown} MB`);
      for (const k of [300, 301, 302, 303, 304, 305, 306]) {
        await page.run(`T.slide(${k})`);
        const rows = await page.run("T.rows(2)"), i = +(rows.find((r) => r.startsWith("i=")) || "").slice(2), line = +/line (\d+)/.exec(await page.run("T.state()"))[1];
        if (line === 11) assert.deepEqual(rows.filter((r) => /^.[0-3].=/.test(r)).map((r) => +r.slice(4)).sort((x, y) => x - y), [i - 4, i - 3, i - 2, i - 1], `stop ${k}: ${rows}`);
      }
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

    // 4. the Options box: -Werror turns the unused variable into an error
    await code("int main(void)\n{\n    int unused;\n    return 0;\n}\n");
    await page.run(`T.click("#opts-btn"); document.getElementById("flags").value = "-Wall -Werror"; document.querySelector('#opts button[value="save"]').click()`);
    await page.wait(`!document.getElementById("opts").open`);
    await page.run(`T.key("F9", { ctrlKey: true })`);
    log(await state("/^Build failed/", 15000));
    await page.run(`T.click("#opts-btn"); T.click("#flags-default"); document.querySelector('#opts button[value="save"]').click()`);
    await page.wait(`!document.getElementById("opts").open`);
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
  const STANDARD = "console+build+res | editor | stack | watches+hints";
  const key = async (k, code, modifiers = 0) => { for (const type of ["rawKeyDown", "keyUp"]) await page.send("Input.dispatchKeyEvent", { type, key: k, code: k, windowsVirtualKeyCode: code, modifiers }); };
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
    await page.wait(`document.body.classList.contains("docked") && document.querySelectorAll("#dock .dv-tab").length === 7`, 20000);
    assert.equal(await groups(), STANDARD);
    assert.ok(await width('.dv-tab[data-tab-panel-id="watches"]') > 0);
    await page.shot(`${shots}windows-1-standard.png`);

    await drag('.dv-tab[data-tab-panel-id="watches"]', "#out");
    assert.equal(await groups(), "console+build+res+watches | editor | hints | stack");
    await page.wait(`/"watches"/.test(JSON.stringify(JSON.parse(localStorage.getItem("cc.v1")).layout.dock.grid))`, 3000);      // saved a moment later
    await page.send("Page.reload");
    await page.wait(`document.readyState === "complete" && document.querySelectorAll("#dock .dv-tab").length === 7`, 20000);
    await page.run(HELPERS);
    assert.equal(await groups(), "console+build+res+watches | editor | hints | stack", "the layout outlives a reload");
    log("drag and reload: " + (await groups()));

    // closed windows keep their parts in the page; a failed build opens the build messages again
    await page.run(`T.click("#wins-btn")`);
    await page.run(`for (const id of ["watches", "build"]) document.querySelector('[data-win="' + id + '"]').click()`);
    assert.equal(await groups(), "console+res | editor | hints | stack");
    assert.ok(await page.run(`!!document.getElementById("watch-in") && !!document.getElementById("build")`));
    await page.run(`document.getElementById("wins").close(); T.setCode("int main(void)\\n{\\n    return 0\\n}\\n")`);
    await page.run(`T.key("F9", { ctrlKey: true })`);
    await page.wait(`/^Build failed/.test(T.state())`, 15000);
    assert.equal(await groups(), "console+res+build | editor | hints | stack");
    assert.equal(await page.run(`document.querySelector('.dv-tab[data-tab-panel-id="build"]').getAttribute("aria-selected")`), "true");
    assert.match(await page.run(`document.querySelector('.dv-tab[data-tab-panel-id="build"]').textContent`), /^Build messages \(1\)/);
    await page.run(`T.click("#wins-btn"); document.querySelector('[data-win="watches"]').click(); T.click("#wins-reset")`);
    assert.equal(await groups(), STANDARD);

    // the keyboard on a window's tab: Shift+arrow resizes, Ctrl+Shift+arrow moves
    const w0 = await width('[data-tab-panel-id="watches"]');
    const gw = () => page.run(`document.querySelector('.dv-tab[data-tab-panel-id="watches"]').closest(".dv-groupview").getBoundingClientRect().width`);
    const g0 = await gw();
    await page.run(`document.querySelector('.dv-tab[data-tab-panel-id="watches"]').focus()`);
    await key("ArrowLeft", 37, 8);
    assert.ok(w0 > 0 && (await gw()) < g0, `Shift+Left makes Watches narrower: ${g0} -> ${await gw()}`);
    const APART = "console+build+res | editor | hints | stack | watches";
    const moved = () => page.wait(`document.activeElement.dataset.tabPanelId === "watches"`, 2000);
    await key("ArrowDown", 40, 10);
    assert.equal(await groups(), APART, "it leaves the place it shares with the hints");
    await moved();
    await key("ArrowDown", 40, 10);
    assert.equal(await groups(), "console+build+res | editor | hints | stack+watches", "alone, it joins the next window");
    await moved();
    await key("ArrowUp", 38, 10);
    assert.equal(await groups(), APART, "Ctrl+Shift+Up splits it off again");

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
    assert.equal(await groups(), "console+build+res | editor+watches | hints | stack");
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

    // the width of the line numbers
    const n0 = await width("#gut");
    await page.run(`document.getElementById("gut-grip").focus()`);
    await key("ArrowRight", 39); await key("ArrowRight", 39);
    assert.equal(await width("#gut"), n0 + 16);

    // a phone: the one-column page, every part where index.html has it; then wide again
    await page.size(390, 844, true);
    await page.wait(`!document.body.classList.contains("docked")`, 3000);
    assert.deepEqual(await page.run(`[document.querySelector(".editor-pane").parentElement.id, [...document.querySelector(".side").children].map((c) => c.id).join(" "), [...document.querySelectorAll(".bottom > [role=tabpanel]")].map((c) => c.id).join(" "), document.querySelectorAll(".bottom > [role=tabpanel]:not([hidden])").length, document.getElementById("wins-btn").hidden]`),
      ["app", "watch-panel stack-panel", "console build res hints", 1, true]);
    await page.run(`T.setCode("#include <stdio.h>\\nint main(void)\\n{\\n    printf(\\"narrow\\\\n\\");\\n    return 0;\\n}\\n"); T.key("F9")`);
    await page.wait(`/^narrow\\n/.test(T.out())`, 15000);
    await page.shot(`${shots}windows-3-phone.png`);
    await page.send("Emulation.clearDeviceMetricsOverride");
    await page.wait(`document.body.classList.contains("docked") && document.querySelectorAll("#dock .dv-tab").length === 7`, 5000);
    assert.equal(await groups(), STANDARD);
    assert.match(await page.run("T.out()"), /^narrow\n/, "the console kept its text");
    const bad = page.logs.filter((l) => /^(EXCEPTION|error)/.test(l) && !/favicon|cloudflareinsights|Executing inline script violates|\/u\/m\.js/.test(l));
    assert.deepEqual(bad, []);

    // a slow line: the windows come while somebody is already typing
    await page.send("Network.enable");
    await page.send("Network.setCacheDisabled", { cacheDisabled: true });
    await page.send("Network.setBypassServiceWorker", { bypass: true });
    await page.send("Network.emulateNetworkConditions", { offline: false, latency: 20, downloadThroughput: 150000, uploadThroughput: 150000 });
    await page.send("Page.reload");
    await page.wait(`!document.body.classList.contains("docked") && document.getElementById("src").value.length > 10`, 30000);
    const text = await page.run(`document.getElementById("src").value`);
    await page.run(`document.getElementById("src").focus(); document.getElementById("src").setSelectionRange(20, 20); document.execCommand("insertText", false, "EARLY")`);
    await page.wait(`document.body.classList.contains("docked") && document.querySelectorAll("#dock .dv-tab").length === 7`, 30000);
    assert.equal(await page.run(`document.activeElement.id + "@" + document.getElementById("src").selectionStart`), "src@25", "still typing in the same place");
    const value = () => page.run(`document.getElementById("src").value`);
    assert.equal(await value(), text.slice(0, 20) + "EARLY" + text.slice(20));
    await page.run(`document.execCommand("undo")`);
    assert.equal(await value(), text, "what was typed before the windows came can be undone");
    await page.run(`document.execCommand("redo")`);
    assert.equal(await value(), text.slice(0, 20) + "EARLY" + text.slice(20));
    log("OK");
    return true;
  } catch (e) {
    console.log(`[windows] FAILED: ${e.message}`);
    console.log(page.logs.slice(-12).join("\n"));
    await page.shot(`${shots}windows-FAILED.png`).catch(() => {});
    return false;
  } finally { await page.close().catch(() => {}); }
}

// Two open tabs with different code: the next visit opens the one saved last and offers the other under Examples
async function tabs() {
  const page = await openPage(base + "?engine=lite");
  const kept = (text) => page.wait(`(localStorage.getItem("cc.tabs") || "").includes(${JSON.stringify(text)})`, 5000);
  const other = () => page.run(`[...document.querySelectorAll("#examples optgroup option")].map((o) => o.textContent)`);
  const visit = async () => {          // a new tab, after the others were closed
    await page.run("delete window.T; sessionStorage.clear(); location.reload()").catch(() => {});
    await page.wait("typeof T === 'undefined' && document.readyState === 'complete' && document.getElementById('src')?.value");
    await page.run(HELPERS);
  };
  try {
    await page.wait("document.readyState === 'complete'");
    await page.run(HELPERS);
    await page.run(`T.setCode("int main(void) { return 1; } // first tab\\n")`);
    await kept("first tab");
    // a second one, which starts with a copy of the first: code, session and all
    await page.send("Runtime.evaluate", { expression: `window.W = open("?engine=lite"); true`, userGesture: true });
    await page.wait(`W.document.readyState === "complete" && W.document.getElementById("src")?.value.includes("first tab")`, 20000);
    await new Promise((r) => setTimeout(r, 1500));          // it notices that the first one is open
    await page.run(`{ const s = W.document.getElementById("src"); s.value = "int main(void) { return 2; } // second tab\\n"; s.dispatchEvent(new W.Event("input")); }`);
    await kept("second tab");
    assert.match(await page.run(`localStorage.getItem("cc.tabs")`), /first tab/, "the first tab's code is still there");
    await page.run("W.close()");
    await visit();
    assert.match(await page.run(`document.getElementById("src").value`), /second tab/);
    assert.deepEqual(await other(), ["main.c, 2 lines"]);
    await page.run(`{ const e = document.getElementById("examples"); e.value = e.querySelector("optgroup option").value; e.dispatchEvent(new Event("change")); }`);
    await page.wait(`document.getElementById("ask").open`);
    await page.run(`T.click("#ask-yes")`);
    await page.wait(`document.getElementById("src").value.includes("first tab")`, 3000);
    await kept("first tab");
    await visit();
    assert.deepEqual(await other(), [], "nothing is offered twice");
    // nonsense in the store
    await page.run(`localStorage.setItem("cc.tabs", '[{"id":1},{"id":"x","files":[{"name":"a.c"}]},null]')`);
    await visit();
    assert.deepEqual(await other(), []);
    const bad = page.logs.filter((l) => /^(EXCEPTION|error)/.test(l) && !/favicon|cloudflareinsights|Executing inline script violates|\/u\/m\.js/.test(l));      // u/m.js: the analytics script, only on the real server
    assert.deepEqual(bad, []);
    console.log("[tabs] OK");
    return true;
  } catch (e) {
    console.log(`[tabs] FAILED: ${e.message}`);
    console.log(page.logs.slice(-8).join("\n"));
    return false;
  } finally { await page.close().catch(() => {}); }
}

// Hints: a stand-in for LM Studio or Ollama on this computer, which also sends what it should not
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
  const loaded = async () => { await page.wait(`typeof T === "undefined" && document.readyState === "complete" && document.querySelectorAll("#dock .dv-tab").length === 7`, 20000); await page.run(HELPERS); await page.wait(`T.chip().startsWith("gcc|")`, 90000); };
  try {
    await loaded();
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
    assert.match(await page.run("T.state()"), /^Ready/, "the status line and the keys are left alone");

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
    const front = (id) => page.run(`document.querySelector('.dv-tab[data-tab-panel-id="${id}"]').getAttribute("aria-selected")`);
    await page.run(`document.querySelector('.dv-tab[data-tab-panel-id="hints"]').dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0 }))`);
    assert.equal(await front("hints"), "true");
    await page.run(`T.key("F7")`);
    await page.wait(`/^Paused/.test(T.state())`, 90000);
    assert.equal(await front("watches"), "true");
    await page.run(`T.key("F8", { shiftKey: true })`);
    // a layout from before there were hints keeps its arrangement and gets the new window
    await page.run(`T.click("#wins-btn"); document.querySelector('[data-win="hints"]').click(); document.getElementById("wins").close()`);
    await page.wait(`!JSON.stringify(JSON.parse(localStorage.getItem("cc.v1")).layout).includes('"hints"')`, 3000);
    const n = asked.length;
    await page.run(`for (const s of [sessionStorage, localStorage]) { const p = JSON.parse(s.getItem("cc.v1")); p.layout.v = 2; s.setItem("cc.v1", JSON.stringify(p)); } delete window.T; location.reload()`).catch(() => {});
    await loaded();
    assert.deepEqual(await page.run(`[document.getElementById("hint-task").value, document.getElementById("hint-name").textContent]`), ["Print 7", "tiny"]);
    assert.equal(asked.length, n, "nothing was asked at the start of a visit");

    // the server keeps silent (as while the browser asks for permission): Stop ends the waiting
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
        const on = { sheet: "ink muted red blue amber value c-str c-num hint", paper: "ink blue", gut: "muted ink", band: "band-ink ink", "key-top": "ink muted", "key-foot": "ink muted",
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
  const option = (id, value) => page.run(`new Promise((ok) => { document.getElementById("opts").addEventListener("close", () => ok(), { once: true }); T.click("#opts-btn"); document.getElementById("${id}").value = "${value}"; T.click('#opts button[value="save"]'); })`);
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
  console.log(wrong.length ? `[details] FAILED\n  ${wrong.join("\n  ")}` : "[details] OK");
  return !wrong.length;
}

let ok = true;
if (which === "gcc" || which === "all") ok = (await scenario("gcc", "", "gcc")) && ok;
if (which === "lite" || which === "all") ok = (await scenario("lite", "?engine=lite", "lite")) && ok;
if (which === "rough" || which === "all") ok = (await rough()) && ok;
if (which === "theme" || which === "all") ok = (await theme()) && ok;
if (which === "format" || which === "all") ok = (await formatting()) && ok;
if (which === "details" || which === "all") ok = (await details()) && ok;
if (which === "windows" || which === "all") ok = (await windows()) && ok;
if (which === "tabs" || which === "all") ok = (await tabs()) && ok;
if (server && (which === "hints" || which === "all")) ok = (await hints()) && ok;      // the live site has its own copy of the security policy
if (which === "resources" || which === "all") ok = (await resources()) && ok;
if (which === "history" || which === "all") {
  ok = (await history("history-gcc", "", "gcc")) && ok;
  ok = (await history("history-lite", "?engine=lite", "lite")) && ok;
}
if (server && (which === "offline" || which === "all")) ok = (await offline()) && ok;
server?.close();
console.log(ok ? "BROWSER TESTS OK" : "BROWSER TESTS FAILED");
process.exit(ok ? 0 : 1);
