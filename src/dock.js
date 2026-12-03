// The desktop layout (Dockview): every window can be dragged by its tab onto another one (stacked) or to an edge
// (split), floated (Shift+drag, or the tab's right-click menu), closed, resized by the lines between windows, and, all
// but the code, put into a browser window of its own (popout.html).
// The windows are the page's own elements. Shown, one sits in its Dockview panel; hidden or closed, it waits on a
// hidden shelf, so the rest of the page always finds it by its id.
export const TITLES = { editor: "Code", watches: "Watches", stack: "Call stack", console: "Console", build: "Build messages", res: "Resources", ptrs: "Pointers", mem: "Memory", hints: "Hints" };
const PART = { editor: ".editor-pane", watches: "#watch-panel", stack: "#stack-panel", console: "#console", build: "#build", res: "#res", ptrs: "#ptrs", mem: "#mem", hints: "#hints" };
// where a closed window opens again: next to the first of these that is open (the code always is)
const HOME = {
  watches: [["hints", "within"], ["stack", "above"], ["editor", "right"]], hints: [["watches", "within"], ["stack", "above"], ["editor", "right"]], stack: [["watches", "below"], ["editor", "right"]],
  console: [["build", "within"], ["res", "within"], ["editor", "below"]], build: [["console", "within"], ["res", "within"], ["editor", "below"]],
  res: [["build", "within"], ["console", "within"], ["editor", "below"]],
  ptrs: [["res", "within"], ["build", "within"], ["console", "within"], ["editor", "below"]],
  mem: [["ptrs", "within"], ["res", "within"], ["build", "within"], ["console", "within"], ["editor", "below"]],
};
const LAYOUT = 3;      // a saved layout of another number is not used, but one of the number before, which lacks these:
const NEW = ["ptrs", "mem"];

/** DV: Dockview's global. root: its box. shelf: a hidden box. saved: what onChange last got. onWindow(w): a browser
 *  window of its own opened. has(id): is there such a window for this visitor (Hints is an option). Returns the controls. */
export function startDock(DV, root, shelf, saved, bottom, onChange, onWindow, has) {
  const nodes = Object.fromEntries(Object.entries(PART).map(([id, sel]) => [id, document.querySelector(sel)]));
  const titles = { ...TITLES };      // as the page last named them: "Build messages (3)"
  let quiet = true;      // nothing is saved while a layout is put together
  const api = DV.createDockview(root, {
    theme: { ...DV.themeLight, className: "dockview-theme-light" },      // its colours come from theme.css, see style.css
    popoutUrl: "/popout.html",
    getTabContextMenuItems: ({ panel }) => (panel.id === "editor" ? ["float", "maximize"] : ["float", "popout", "maximize", "separator", "close"]),
    createComponent: ({ name }) => {
      const el = document.createElement("div"), node = nodes[name];
      if (!node) throw new Error(`no window called ${name}`);
      el.className = "part";
      // the code stays in the page when it is moved or behind another window (renderer "always"): else its undo is gone
      if (name === "editor") { el.append(node); return { element: el, init() {} }; }
      const park = () => { if (!el.isConnected && node.parentNode === el) shelf.append(node); };
      const at = new Map();      // the others are taken out of the page, which forgets how far they were scrolled
      el.addEventListener("scroll", (e) => at.set(e.target, [e.target.scrollLeft, e.target.scrollTop]), true);
      return { element: el, init() {}, onShow() { el.append(node); for (const [n, [x, y]] of at) n.scrollTo(x, y); }, onHide: park, dispose: park };
    },
  });

  function standard() {
    api.clear();
    const add = (id, position, more) => api.addPanel({ id, component: id, title: titles[id], position, ...more });
    add("editor", undefined, { renderer: "always" });
    add("watches", { referencePanel: "editor", direction: "right" }, { initialWidth: Math.round(Math.min(380, Math.max(260, innerWidth * 0.27))) });
    if (has("hints")) add("hints", { referencePanel: "watches", direction: "within" }, { inactive: true });
    add("stack", { referencePanel: "watches", direction: "below" }, { initialHeight: Math.round(root.clientHeight * 0.3) });
    add("console", { referencePanel: "editor", direction: "below" }, { initialHeight: bottom });
    add("build", { referencePanel: "console", direction: "within" }, { inactive: true });
    for (const id of ["res", ...NEW]) add(id, { referencePanel: "console", direction: "within" }, { inactive: true });
  }
  function restore(s) {
    quiet = true;
    try {
      if (!s || (s.v !== LAYOUT && s.v !== LAYOUT - 1)) throw new Error("no saved layout");
      api.fromJSON(s.dock);
      if (s.v !== LAYOUT) for (const id of NEW) place(id, { inactive: true });
      if (!has("hints")) api.getPanel("hints")?.api.close();
      if (!api.getPanel("editor")) throw new Error("the saved layout has no code window");
    } catch { standard(); }
    quiet = false;
  }
  restore(saved);
  // while a window is out, the layout from before is the one to come back to: a page that loads may not open windows
  const changed = api.onDidLayoutChange(() => { if (!quiet && !api.getPopouts().length) onChange({ v: LAYOUT, dock: api.toJSON() }); });
  api.onDidAddPopoutGroup((p) => onWindow(p.window));

  function place(id, more) {
    const [ref, direction] = HOME[id].find(([r]) => api.getPanel(r));
    return api.addPanel({ id, component: id, title: titles[id], position: { referencePanel: ref, direction }, ...more });
  }
  function open(id) { (api.getPanel(id) || place(id)).api.setActive(); }

  // the keyboard, on a window's tab (Tab reaches it): Shift+arrows resize, Ctrl+Shift+arrows move
  root.addEventListener("keydown", (e) => {
    const tab = e.target.closest?.(".dv-tab"), panel = tab && api.getPanel(tab.dataset.tabPanelId);
    if (!panel) return;
    if (panel.id === "editor" && (e.key === "Delete" || e.key === "Backspace")) { e.stopPropagation(); return; }      // the code window stays
    const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (!d || !e.shiftKey || e.altKey || e.metaKey) return;
    e.preventDefault();
    e.stopPropagation();          // before Dockview's own arrow keys, which would go to the next tab
    const g = panel.group;
    if (!e.ctrlKey) g.api.setSize(d[0] ? { width: g.api.width + 24 * d[0] } : { height: g.api.height + 24 * d[1] });
    else {
      move(panel, d);
      requestAnimationFrame(() => root.querySelector(`.dv-tab[data-tab-panel-id="${panel.id}"]`)?.focus());
    }
  }, true);
  // a window that shares its place splits off to that side; one alone joins the nearest window that way
  function move(panel, [dx, dy]) {
    const g = panel.group;
    if (g.panels.length > 1) return panel.api.moveTo({ group: g, position: dx < 0 ? "left" : dx > 0 ? "right" : dy < 0 ? "top" : "bottom" });
    const mid = (el) => { const r = el.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; };
    const [x, y] = mid(g.element);
    let best = null, far = Infinity;
    for (const o of api.groups) {
      const [ox, oy] = mid(o.element), dist = Math.hypot(ox - x, oy - y);
      if (o !== g && (ox - x) * dx + (oy - y) * dy > 0 && dist < far) { best = o; far = dist; }
    }
    if (best) panel.api.moveTo({ group: best, position: "center" });
  }

  return {
    open,
    show: (id) => { if (!api.getPanel(id)?.api.isVisible) open(id); },      // in front, if another window hides it
    /** In front again, if the window `by` hides it. */
    uncover: (id, by) => { const p = api.getPanel(id), q = api.getPanel(by); if (p && q && p.group === q.group && q.api.isVisible) p.api.setActive(); },
    isOpen: (id) => !!api.getPanel(id),
    /** Into a browser window of its own; resolves to false when the browser does not let it. */
    pop: (id) => { if (!api.getPanel(id)) open(id); return api.addPopoutGroup(api.getPanel(id)); },
    close: (id) => api.getPanel(id)?.api.close(),
    title: (id, text) => { titles[id] = text; api.getPanel(id)?.api.setTitle(text); },
    reset: () => { restore(null); onChange(null); },
    end() { changed.dispose(); shelf.append(...Object.values(nodes)); api.dispose(); },      // the parts first, or they go with it
  };
}
