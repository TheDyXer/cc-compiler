// Markdown -> HTML for docs/*.md, so the site's "How it works" pages and the repository show the same text.
// shortcut: only what those documents use (headings, paragraphs, lists of one level, tables, fenced code, and
// `code`, **bold**, [text](url) inside a line); take a real Markdown library when the documents need more.
const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const ITEM = /^(- |\d+\. )/;

/** link(url) may give another address for a link: the site sends ../src/x.js to GitHub and a.md to a.html. */
export function md(src, link = (url) => url) {
  // `code` is taken first at every place, so stars inside it stay stars; ** outside it switches bold on and off
  const span = (s) => {
    let bold = false;
    return s.split(/(`[^`]+`|\*\*)/).map((p, k) => (!(k % 2) ? esc(p) : p === "**" ? ((bold = !bold) ? "<b>" : "</b>") : `<code>${esc(p.slice(1, -1))}</code>`)).join("") + (bold ? "</b>" : "");
  };
  const inline = (s) => s.split(/(\[(?:[^\]`]|`[^`]*`)+\]\([^)\s]+\))/).map((p, k) => {
    if (!(k % 2)) return span(p);
    const m = /^\[(.*)\]\(([^)\s]+)\)$/.exec(p), to = link(m[2]);
    return `<a href="${esc(to)}"${/^https?:/.test(to) ? ' rel="noopener"' : ""}>${span(m[1])}</a>`;
  }).join("");
  // GitHub's rule for a heading's anchor, so one #link works in both places: drop the punctuation, spaces become -
  const slug = (t) => t.toLowerCase().replace(/[^\w\- ]/g, "").replace(/ /g, "-");

  const lines = src.replace(/\r\n/g, "\n").split("\n"), out = [];
  for (let i = 0; i < lines.length;) {
    const l = lines[i];
    let m;
    if (!l.trim()) i++;
    else if (l.startsWith("```")) {
      const code = [];
      for (i++; i < lines.length && !lines[i].startsWith("```"); i++) code.push(lines[i]);
      i++;
      out.push(`<pre><code>${esc(code.join("\n"))}</code></pre>`);
    } else if ((m = /^(#{1,3}) (.*)$/.exec(l))) {
      out.push(`<h${m[1].length} id="${slug(m[2])}">${inline(m[2])}</h${m[1].length}>`);
      i++;
    } else if (l.startsWith("|")) {
      const rows = [];
      for (; i < lines.length && lines[i].startsWith("|"); i++) rows.push(lines[i].trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim()));
      // a | inside a cell would shift the columns without a word: refuse it here
      if (rows.length < 2 || !rows[1].every((c) => /^:?-+:?$/.test(c)) || rows.some((r) => r.length !== rows[0].length)) throw new Error(`table near "${l.slice(0, 60)}": every row needs ${rows[0].length} cells, and a line of dashes under the first`);
      const row = (r, tag) => `<tr>${r.map((c) => `<${tag}>${inline(c)}</${tag}>`).join("")}</tr>`;
      out.push(`<div class="box"><table>\n${row(rows[0], "th")}\n${rows.slice(2).map((r) => row(r, "td")).join("\n")}\n</table></div>`);
    } else if ((m = ITEM.exec(l))) {
      const tag = m[1] === "- " ? "ul" : "ol", items = [];
      // a line that starts with spaces continues the item above it
      for (; i < lines.length && (ITEM.test(lines[i]) || /^ +\S/.test(lines[i])); i++) {
        if (lines[i].startsWith(" ")) items[items.length - 1] += " " + lines[i].trim(); else items.push(lines[i].replace(ITEM, ""));
      }
      out.push(`<${tag}>\n${items.map((t) => `<li>${inline(t)}</li>`).join("\n")}\n</${tag}>`);
    } else {
      const para = [];
      for (; i < lines.length && lines[i].trim() && !/^(#{1,3} |```|\|)/.test(lines[i]) && !ITEM.test(lines[i]); i++) para.push(lines[i].trim());
      out.push(`<p>${inline(para.join(" "))}</p>`);
    }
  }
  return out.join("\n");
}
