/**
 * Scripts the agent's browser tools run in a page, each a function's source: run as `(${SCRIPT})(args)`. Refs are an
 * attribute a snapshot or a find puts on what it lists (data-agent-ref="e3"), so later tools find the same elements: an
 * element keeps its ref while it's on the page, and a new one gets the next (the count's kept on the page's root).
 */

/**
 * Gives every visible link, button and field a ref (and file inputs, often hidden behind a button of the page's own); with
 * `query`, the ones that match it and the text that does, else the page's text and them, in pages of 40,000 characters and
 * 500 elements.
 */
export const SNAPSHOT = String.raw`({ page, query }) => {
  const TEXT_PAGE = 40000, ELEMENTS_PAGE = 500, FOUND = 20;
  const roleOf = (el) => {
    const role = el.getAttribute("role");
    if (role) return role;
    const tag = el.tagName.toLowerCase();
    if (tag === "a") return "link";
    if (tag === "button" || tag === "summary") return "button";
    if (tag === "select") return "combobox";
    if (tag === "textarea" || el.isContentEditable) return "textbox";
    if (tag !== "input") return tag;
    const type = (el.getAttribute("type") || "text").toLowerCase();
    if (type === "checkbox" || type === "radio" || type === "file") return type;
    return ["button", "submit", "reset", "image"].includes(type) ? "button" : "textbox";
  };
  const clean = (s) => (s || "").replace(/\s+/g, " ").trim().slice(0, 80);
  const nameOf = (el) => clean(el.getAttribute("aria-label") || (el.labels && el.labels[0] && el.labels[0].innerText) || el.getAttribute("placeholder") ||
    el.getAttribute("title") || el.getAttribute("alt") || (el.tagName === "INPUT" ? (el.type === "file" ? "" : el.value) : el.innerText));
  const shown = (el) => {
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== "hidden";
  };
  const describe = (el, ref) => {
    const role = roleOf(el);
    let line = "[" + ref + "] " + role + ' "' + nameOf(el) + '"';
    if (role === "textbox" && "value" in el) line += " value=" + JSON.stringify(el.type === "password" ? "••••" : String(el.value).slice(0, 80));
    if (el.tagName === "SELECT") line += " value=" + JSON.stringify([...el.selectedOptions].map((o) => clean(o.text)).join(", "));
    if ((role === "checkbox" || role === "radio") && (el.checked || el.getAttribute("aria-checked") === "true")) line += " (checked)";
    if (role === "file" && el.files && el.files.length) line += " files=" + JSON.stringify([...el.files].map((f) => f.name).join(", "));
    if (role === "link") line += " -> " + el.getAttribute("href");
    if (el.disabled) line += " (disabled)";
    return line;
  };
  const root = document.documentElement;
  let refs = Number(root.getAttribute("data-agent-refs")) || 0;
  const mark = (el) => {
    let ref = el.getAttribute("data-agent-ref");
    if (!ref) el.setAttribute("data-agent-ref", (ref = "e" + ++refs));
    root.setAttribute("data-agent-refs", String(refs));
    return ref;
  };
  const selector = 'a[href], button, input:not([type=hidden]), textarea, select, summary, [role=button], [role=link], [role=checkbox], [role=radio], ' +
    '[role=switch], [role=tab], [role=menuitem], [role=option], [role=combobox], [contenteditable=""], [contenteditable=true]';
  const lines = [];
  for (const el of document.querySelectorAll(selector)) {
    if (shown(el) || (el.tagName === "INPUT" && el.type === "file")) lines.push(describe(el, mark(el)));
  }
  const at = { url: location.href, title: document.title };
  if (query !== null) {
    const words = query.toLowerCase();
    const found = lines.filter((line) => line.toLowerCase().includes(words));
    // Text in a control is its line's already.
    const seen = new Set();
    const walker = document.createTreeWalker(document.body || root, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const el = node.parentElement;
      if (!el || seen.has(el) || !node.textContent.toLowerCase().includes(words) || el.closest(selector + ", script, style, noscript") || !shown(el)) continue;
      seen.add(el);
      found.push("[" + mark(el) + "] " + el.tagName.toLowerCase() + ' "' + clean(el.innerText) + '"');
    }
    return { ...at, found: found.slice(0, FOUND), more: Math.max(0, found.length - FOUND) };
  }
  const text = (document.body ? document.body.innerText : "").replace(/\n{3,}/g, "\n\n").trim();
  const pages = Math.max(1, Math.ceil(text.length / TEXT_PAGE), Math.ceil(lines.length / ELEMENTS_PAGE));
  const n = Math.min(Math.max(1, page), pages);
  return { ...at, page: n, pages, text: text.slice((n - 1) * TEXT_PAGE, n * TEXT_PAGE), elements: lines.slice((n - 1) * ELEMENTS_PAGE, n * ELEMENTS_PAGE) };
}`;

/** An element's middle, in the page's pixels; scrolled to the middle of the page first, unless `stay`. null if it's gone. */
export const POINT = String.raw`(el, stay) => {
  if (!el) return null;
  if (!stay) el.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
  const r = el.getBoundingClientRect();
  return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
}`;

/** A field focused, with what's in it selected (so typing replaces it); false if it's gone. */
export const FOCUS = String.raw`(el) => {
  if (!el) return false;
  el.scrollIntoView({ block: "center", behavior: "instant" });
  el.focus();
  if (typeof el.select === "function") el.select();
  else if (el.isContentEditable) document.execCommand("selectAll");
  return true;
}`;

/**
 * A select's options chosen (by their values or words, any case: several for a multiple one), or a checkbox, radio or
 * switch set (`value` true or false). What it chose, or its options if none matched; null if it's gone.
 */
export const SELECT = String.raw`(el, value) => {
  if (!el) return null;
  if (el.tagName === "SELECT") {
    const label = (o) => o.text.replace(/\s+/g, " ").trim();
    const wanted = [].concat(value).map((v) => String(v).trim().toLowerCase());
    const options = [...el.options];
    const picked = options.filter((o) => wanted.includes(o.value.toLowerCase()) || wanted.includes(label(o).toLowerCase())).slice(0, el.multiple ? undefined : 1);
    if (picked.length === 0) return { options: options.map(label) };
    for (const o of options) o.selected = picked.includes(o);
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
    return { selected: picked.map(label) };
  }
  const box = el.tagName === "INPUT" && (el.type === "checkbox" || el.type === "radio");
  if (!box && !["checkbox", "radio", "switch"].includes(el.getAttribute("role"))) return { kind: el.tagName.toLowerCase() };
  const checked = () => (box ? el.checked : el.getAttribute("aria-checked") === "true");
  const on = value === true || /^(true|on|yes|checked|1)$/i.test(String(value));
  if (checked() !== on) el.click();
  return { checked: checked() };
}`;

/** Whether the page's text has this in it, in any case. */
export const HAS_TEXT = String.raw`(text) => (document.body ? document.body.innerText : "").toLowerCase().includes(text.toLowerCase())`;

/** The file input an element is, labels, or holds; null if none. */
export const FILE_INPUT = String.raw`(el) => {
  if (!el) return null;
  if (el.matches("input[type=file]")) return el;
  if (el.control && el.control.matches("input[type=file]")) return el.control;
  return el.querySelector("input[type=file]");
}`;
