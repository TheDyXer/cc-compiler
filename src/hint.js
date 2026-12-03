// Hints from a language model on the visitor's own computer (LM Studio, Ollama: both speak OpenAI's chat protocol).
// It is there to make you think: a few words, never the finished code. Nothing here touches the page.
import { textLines } from "./engine-gcc.js";

const CODE_MAX = 3, TEXT_MAX = 700;      // what one hint may show: lines of code, characters
const RULES = (lang) => `You are a kind ${lang} tutor for beginners. The student must write the code alone; you only help them think.
First compare the code with the task silently: what does it really do, how often does each loop run, what is still missing?
Then say ONE thing: the next small step, in 1 or 2 short sentences of everyday words, like a friend looking over their shoulder. Do not describe the code, the student knows it.
For example: "You divide two int values, so the part after the point is lost. What if one of them was a double?"
Never write the program or a corrected line for them, also when they ask for it. GCC's verdict is always right: never claim an error GCC does not report.
Answer in the language the TASK is written in.`;

/** The address as an origin on this computer; anything else is refused: the code must not leave the computer. */
export function local(address) {
  let u = null;
  try { u = new URL(address.includes("//") ? address : "http://" + address); } catch { /* said below */ }
  if (!u || u.protocol !== "http:" || !["127.0.0.1", "localhost"].includes(u.hostname)) throw new Error("The address has to be on this computer, like http://127.0.0.1:1234");
  return u.origin;
}

/** The names of the chat models the server has, without those Ollama only passes on to its cloud ("gpt-oss:120b-cloud"): the code must not leave the computer. */
export async function models(address, signal) {
  const r = await fetch(local(address) + "/v1/models", { signal });
  if (!r.ok) throw new Error(`the server answered ${r.status}`);
  return ((await r.json()).data || []).map((m) => String(m.id)).filter((id) => !/embed|[:-]cloud$/i.test(id));
}

/** What the model gets. diags: gcc's messages for exactly this code, null: not known. said: the questions and hints so far, as chat messages; the code is only in the newest one. */
export function messages(task, files, diags, question, said = [], lang = "C") {
  const code = files.map((f) => `--- ${f.name}\n${f.text.split("\n").map((l, i) => `${i + 1}  ${l}`).join("\n")}`).join("\n");
  const gcc = diags && (diags.map((d) => `${d.file}:${d.line}: ${d.sev}: ${d.msg}`).join("\n") || "The code compiles. No errors, no warnings.");
  return [{ role: "system", content: RULES(lang) }, ...said.slice(-6),
    { role: "user", content: `CODE SO FAR\n${code}\n\n${gcc ? `GCC'S VERDICT\n${gcc}\n\n` : ""}TASK\n${task || "(not given: guess it from the code)"}\n\n${question ? `QUESTION\n${question}\n\n` : ""}(One short hint in the language of the TASK, no solution.)` }];
}

/** The answer, piece by piece. */
export async function* answer(address, model, messages, signal) {
  const r = await fetch(local(address) + "/v1/chat/completions", { method: "POST", signal, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ model, messages, stream: true, temperature: 0.3 }) });
  if (!r.ok) throw new Error((await r.text()).slice(0, 300) || `the server answered ${r.status}`);
  for await (const line of textLines(r.body)) {
    if (!line.startsWith("data:") || line.includes("[DONE]")) continue;
    const d = JSON.parse(line.slice(5));
    if (d.error) throw new Error(d.error.message || String(d.error));
    yield d.choices?.[0]?.delta?.content || "";
  }
}

// how much program a line holds: its statements, at least one. Those in brackets are none: "for (i = 0; i < n; i++)" is one line
const inner = /\([^()]*\)/g;
const weight = (line) => Math.max(1, (line.replace(/"[^"]*"/g, "").replace(inner, "").replace(inner, "").split(";").length - 1));
// models also write code without a fence: as a list, between backticks, with a comment after every line, all in one line
function looksLikeCode(line) {
  const t = line.replace(/\/\/.*|\/\*.*?(\*\/|$)/g, "").replace(/^[\s>*+-]*(\d+[.):]?\s)?|`/g, "").trim();
  return /^#\s*include\b|[;{}]$|^(else|do)$|^(else\s+)?(if|for|while|switch)\s*\(.*\)$/.test(t) || weight(t) > CODE_MAX;
}

/** What of an answer is shown, also while it is still coming: [{ code, text }], without the model's thinking, and cut
 *  to a hint whatever the model sends. full: there is no use in reading on. */
export function clip(text) {
  const parts = [];
  let fence = false, code = 0, size = 0, full = false;
  for (const line of text.replace(/<think>[\s\S]*?(<\/think>|$)/g, "").trim().split("\n")) {
    if (/^\s*```/.test(line)) { fence = !fence; continue; }
    const isCode = fence || looksLikeCode(line);
    if (isCode && (code += weight(line)) > CODE_MAX) { full = true; break; }
    const last = parts.at(-1), shown = line.slice(0, TEXT_MAX - size);
    if (last && last.code === isCode) last.text += "\n" + shown; else parts.push({ code: isCode, text: shown });
    size += line.length;
    if (size > TEXT_MAX) { full = true; break; }
  }
  return { parts: parts.map((p) => ({ ...p, text: p.code ? p.text : p.text.trim() })).filter((p) => p.text), full };
}
