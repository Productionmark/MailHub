// MailHub – dashboard: all unread mail, a reading pane, actions and shortcuts.
const { el, t } = MH;
const view = { account: "all", folder: null, q: "" };
const selected = new Set();
let state = { accounts: [], settings: {}, inbox: {} };
let visible = [];          // [{acc, m, key}] in display order
let cursor = -1;           // keyboard position in `visible`
let open = null;           // {acc, m, key, data, markedRead, unread}
let showImages = false;
let checking = false;

const $ = (id) => document.getElementById(id);
const $layout = $("layout"), $nav = $("nav"), $list = $("list"), $alerts = $("alerts");
const $title = $("title"), $subtitle = $("subtitle"), $search = $("search"), $refresh = $("refresh");
const $selectAll = $("selectAll"), $selCount = $("selCount");
const bulkButtons = [...document.querySelectorAll(".bulk-actions button")];
const $pane = $("pane"), $frame = $("pFrame");

// ============================================================================
// Data
// ============================================================================
function allMessages() {
  const out = [];
  for (const acc of state.accounts) {
    const box = state.inbox[acc.id];
    if (!acc.enabled || !box || !box.ok) continue;
    for (const m of box.messages) out.push({ acc, m, key: MH.msgKey(acc.id, m) });
  }
  return out;
}

function computeVisible() {
  const q = view.q.trim().toLowerCase();
  return allMessages()
    .filter(({ acc, m }) => {
      if (view.account !== "all" && acc.id !== view.account) return false;
      if (view.folder && m.folder !== view.folder) return false;
      if (q && !(m.subject + " " + m.fromName + " " + m.fromEmail + " " + m.snippet).toLowerCase().includes(q)) return false;
      return true;
    })
    .sort((a, b) => (b.m.date || "").localeCompare(a.m.date || ""));
}

async function load() {
  state = await MH.getState();
  const keys = new Set(allMessages().map((x) => x.key));
  for (const k of [...selected]) if (!keys.has(k)) selected.delete(k);
  if (view.account !== "all" && !state.accounts.some((a) => a.id === view.account)) setView("all", null, true);
  render();
}

// ============================================================================
// Actions
// ============================================================================
function opText(op, n) {
  return t({ seen: "doneSeen", unseen: "doneUnseen", trash: "doneTrash", spam: "doneSpam", archive: "doneArchive" }[op], n);
}

async function run(op, items) {
  const byAcc = new Map();
  for (const it of items) {
    if (!byAcc.has(it.acc.id)) byAcc.set(it.acc.id, []);
    byAcc.get(it.acc.id).push(it.key);
  }
  let done = 0;
  const errors = [];
  await Promise.all([...byAcc.entries()].map(async ([accountId, keys]) => {
    const r = await browser.runtime.sendMessage({ type: "act", accountId, op, keys });
    if (r && r.ok) {
      done += r.done || keys.length;
      keys.forEach((k) => selected.delete(k));
    } else {
      const acc = state.accounts.find((a) => a.id === accountId);
      errors.push((acc ? acc.label + ": " : "") + (MH.errorText(r)));
    }
  }));
  if (done) MH.toast(opText(op, done));
  for (const e of errors) MH.toast(e, true);
  return done > 0;
}

async function checkNow() {
  if (checking) return;
  checking = true;
  $refresh.disabled = true;
  $refresh.classList.add("spin");
  try {
    await browser.runtime.sendMessage({ type: "refresh" });
  } finally {
    checking = false;
    $refresh.disabled = false;
    $refresh.classList.remove("spin");
  }
}

// ============================================================================
// Rendering: sidebar, header, list
// ============================================================================
function navItem({ label, sub, count, active, onclick, color, openFn, cls, title }) {
  return el("div", { class: "nav-item " + (cls || "") + (active ? " active" : ""), onclick, tabindex: "0", title,
      onkeydown: (e) => { if (e.key === "Enter") onclick(); } },
    color ? el("span", { class: "dot", style: "background:" + color }) : null,
    el("span", { class: "name" }, label, sub ? el("span", { class: "email" }, sub) : null),
    count !== undefined && count !== null && count !== "" ? el("span", { class: "count" }, count) : null,
    openFn ? el("button", { class: "open", title: t("openMailbox"), onclick: (e) => { e.stopPropagation(); openFn(); } }, "↗") : null
  );
}

function renderNav() {
  const total = allMessages().length;
  const items = [navItem({ label: t("allInboxes"), count: total || "", active: view.account === "all", onclick: () => setView("all", null) })];
  for (const acc of state.accounts) {
    const box = state.inbox[acc.id];
    const isActive = view.account === acc.id;
    items.push(navItem({
      cls: "nav-acc" + (acc.enabled ? "" : " paused"),
      label: acc.label,
      sub: acc.email,
      color: MH.color(acc),
      title: acc.enabled ? "" : t("paused"),
      count: !acc.enabled ? "⏸" : box && box.ok ? box.messages.length || "" : box ? "!" : "…",
      active: isActive && !view.folder,
      onclick: () => setView(acc.id, null),
      openFn: () => browser.runtime.sendMessage({ type: "openMailbox", accountId: acc.id }),
    }));
    if (!acc.enabled) continue;
    if (box && box.ok) {
      for (const f of box.folders.filter((f) => f.unread > 0)) {
        items.push(navItem({
          cls: "nav-folder",
          label: (f.role === "inbox" ? "📥 " : f.role === "junk" ? "⚠ " : "📁 ") + MH.niceFolder(f.display),
          count: f.unread,
          active: isActive && view.folder === f.name,
          onclick: () => setView(acc.id, f.name),
        }));
      }
    } else if (box && !box.ok) {
      items.push(el("div", { class: "nav-item nav-folder nav-err" }, t("needsAttention")));
    }
  }
  $nav.replaceChildren(...items);
}

function renderAlerts() {
  const nodes = [];
  for (const acc of state.accounts) {
    const box = state.inbox[acc.id];
    if (acc.enabled && box && !box.ok) {
      nodes.push(el("div", { class: "alert" },
        el("span", {}, el("b", {}, acc.label + ": "), MH.errorText(box)),
        el("a", { class: "btn", href: "accounts.html#" + acc.id }, t("fix"))));
    }
  }
  $alerts.replaceChildren(...nodes);
}

function renderHeader() {
  const acc = state.accounts.find((a) => a.id === view.account);
  if (!acc) $title.textContent = t("allInboxes");
  else if (view.folder) {
    const f = ((state.inbox[acc.id] || {}).folders || []).find((x) => x.name === view.folder);
    $title.textContent = acc.label + " · " + MH.niceFolder(f ? f.display : view.folder);
  } else $title.textContent = acc.label;
  const times = state.accounts.map((a) => state.inbox[a.id] && state.inbox[a.id].checkedAt).filter(Boolean).sort();
  const last = times.length ? MH.timeAgo(times[times.length - 1]) : t("never");
  $subtitle.textContent = t("subtitleLine", [visible.length, last]) + (state.settings.push ? " · ⚡ " + t("instant") : "");
  document.title = (allMessages().length ? "(" + allMessages().length + ") " : "") + "MailHub";
}

function rowActions(item) {
  const one = (op) => (e) => { e.stopPropagation(); run(op, [item]); };
  return el("div", { class: "actions" },
    el("button", { class: "icon", title: t("markRead") + " (r)", onclick: one("seen") }, "✓"),
    el("button", { class: "icon", title: t("archive") + " (e)", onclick: one("archive") }, "⬇"),
    el("button", { class: "icon danger", title: t("delete") + " (#)", onclick: one("trash") }, "🗑"),
    el("button", { class: "icon", title: t("spam") + " (!)", onclick: one("spam") }, "⚠"));
}

function renderList() {
  if (!state.accounts.length) {
    $list.replaceChildren(el("div", { class: "empty" },
      el("div", { class: "big" }, "📬"), el("h3", {}, t("noMailboxesTitle")), el("p", {}, t("noMailboxesText")),
      el("a", { class: "btn primary", href: "accounts.html" }, "+ " + t("addMailbox"))));
    return;
  }
  if (!visible.length) {
    $list.replaceChildren(el("div", { class: "empty" },
      el("div", { class: "big" }, view.q ? "🔍" : "🎉"),
      el("h3", {}, view.q ? t("noSearchResults") : t("allCaughtUp")),
      el("p", {}, view.q ? t("tryAnotherWord") : t("noUnreadHere"))));
    return;
  }
  const rows = visible.map((item, i) => {
    const { acc, m, key } = item;
    const isSel = selected.has(key);
    const pill = m.folderRole === "inbox" ? "pill blue" : m.folderRole === "junk" ? "pill red" : "pill amber";
    return el("div", {
        class: "row" + (isSel ? " selected" : "") + (i === cursor ? " cursor" : "") + (open && open.key === key ? " open" : ""),
        role: "listitem", "data-i": i,
        onclick: () => { cursor = i; openMessage(item); },
      },
      el("input", { type: "checkbox", checked: isSel, "aria-label": t("kbSelect"), onclick: (e) => e.stopPropagation(),
        onchange: (e) => { e.target.checked ? selected.add(key) : selected.delete(key); render(); } }),
      el("span", { class: "bar", style: "background:" + MH.color(acc), title: acc.label }),
      el("div", { class: "from", title: m.fromEmail }, el("b", {}, m.fromName || m.fromEmail || "?"), el("span", { class: "acc" }, acc.label)),
      el("div", { class: "content" }, el("div", { class: "subject" }, m.subject), el("div", { class: "snippet" }, m.snippet || "")),
      el("span", { class: pill + " folder-pill", title: m.folderDisplay }, MH.niceFolder(m.folderDisplay)),
      el("span", { class: "when", title: MH.fullDate(m.date) }, MH.timeAgo(m.date)),
      rowActions(item));
  });
  if (state.accounts.some((a) => state.inbox[a.id] && state.inbox[a.id].truncated)) rows.push(el("div", { class: "more" }, t("truncatedNote")));
  $list.replaceChildren(...rows);
}

function renderBulk() {
  const keys = visible.map((x) => x.key);
  const sel = keys.filter((k) => selected.has(k));
  $selectAll.checked = keys.length > 0 && sel.length === keys.length;
  $selectAll.indeterminate = sel.length > 0 && sel.length < keys.length;
  $selCount.textContent = sel.length ? t("nSelected", sel.length) : t("selectAll");
  bulkButtons.forEach((b) => (b.disabled = !sel.length));
}

function render() {
  visible = computeVisible();
  if (cursor >= visible.length) cursor = visible.length - 1;
  renderNav();
  renderAlerts();
  renderHeader();
  renderBulk();
  renderList();
  renderComposeMenu();
}

function setView(account, folder, silent) {
  view.account = account;
  view.folder = folder;
  cursor = -1;
  if (!silent) render();
}

// ============================================================================
// Reading pane
// ============================================================================
async function openMessage(item) {
  stopListening();
  open = { acc: item.acc, m: item.m, key: item.key, data: null, unread: true, idx: Math.max(0, visible.findIndex((x) => x.key === item.key)) };
  showImages = !!state.settings.loadImages;
  $layout.classList.add("reading");
  $pane.hidden = false;
  $("pSubject").textContent = item.m.subject;
  $("pMeta").replaceChildren(el("div", { class: "loading", style: "grid-column:1/3" }, t("loading")));
  $("pNotice").replaceChildren();
  $("pAttach").replaceChildren();
  $frame.srcdoc = "";
  updatePaneButtons();
  renderList();
  const r = await browser.runtime.sendMessage({ type: "read", accountId: item.acc.id, key: item.key });
  if (!open || open.key !== item.key) return;
  if (!r || !r.ok) {
    $("pMeta").replaceChildren(el("div", { class: "alert", style: "grid-column:1/3" }, MH.errorText(r)));
    return;
  }
  open.data = r;
  if (r.markedRead) open.unread = false;
  renderPane();
}

function closePane() {
  stopListening();
  open = null;
  $pane.hidden = true;
  $layout.classList.remove("reading");
  $frame.srcdoc = "";
  render();
}

function who(list) {
  return (list || []).map((a, i) => [i ? ", " : "", a.name ? el("b", {}, a.name) : null, a.name ? " <" + a.email + ">" : a.email]);
}

function renderPane() {
  const { acc, m, data } = open;
  $("pSubject").textContent = data.subject;
  const meta = [
    el("span", { class: "k" }, t("from")), el("span", { class: "who" }, who(data.from)),
    el("span", { class: "k" }, t("to")), el("span", {}, who(data.to)),
  ];
  if (data.cc && data.cc.length) meta.push(el("span", { class: "k" }, "Cc"), el("span", {}, who(data.cc)));
  meta.push(el("span", { class: "k" }, t("date")), el("span", {}, MH.fullDate(data.date || m.date)));
  meta.push(el("span", { class: "k" }, t("mailbox")), el("span", {},
    el("span", { class: "dot", style: "background:" + MH.color(acc) + ";margin-right:6px" }), acc.label + " · " + MH.niceFolder(m.folderDisplay)));
  $("pMeta").replaceChildren(...meta);
  $("pAttach").replaceChildren(...(data.attachments || []).map((a) =>
    el("span", { class: "chip", title: t("attachmentHint") }, "📎 " + a.name + " · " + fmtSize(a.size))));
  updatePaneButtons();
  renderBody();
}

function fmtSize(n) {
  if (n > 1048576) return (n / 1048576).toFixed(1) + " MB";
  return Math.max(1, Math.round(n / 1024)) + " KB";
}

function escapeHtml(s) {
  return s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
}

function sanitize(html) {
  const doc = new DOMParser().parseFromString(html, "text/html");
  doc.querySelectorAll("script, iframe, frame, frameset, object, embed, applet, meta[http-equiv], base, link[rel=import]").forEach((n) => n.remove());
  let remote = false;
  for (const n of doc.querySelectorAll("*")) {
    for (const attr of [...n.attributes]) {
      const name = attr.name.toLowerCase();
      if (name.startsWith("on")) n.removeAttribute(attr.name);
      else if ((name === "href" || name === "src" || name === "action" || name === "xlink:href") && /^\s*(javascript|vbscript|data:text\/html)/i.test(attr.value)) n.removeAttribute(attr.name);
    }
    if (n.tagName === "IMG" && /^\s*https?:/i.test(n.getAttribute("src") || "")) remote = true;
    if (/url\(\s*['"]?https?:/i.test(n.getAttribute("style") || "")) remote = true;
  }
  if (!remote && /url\(\s*['"]?https?:/i.test([...doc.querySelectorAll("style")].map((s) => s.textContent).join(""))) remote = true;
  return { head: [...doc.head.querySelectorAll("style")].map((s) => s.outerHTML).join(""), body: doc.body ? doc.body.innerHTML : "", remote };
}

function linkify(text) {
  return escapeHtml(text).replace(/\bhttps?:\/\/[^\s<>"']+/g, (u) => '<a href="' + u + '">' + u + "</a>");
}

function renderBody() {
  const d = open.data;
  let head = "", body, remote = false;
  if (d.html) {
    const s = sanitize(d.html);
    head = s.head;
    body = s.body;
    remote = s.remote;
  } else {
    body = '<pre style="white-space:pre-wrap;font:inherit;margin:0">' + linkify(d.text || "") + "</pre>";
  }
  const allow = showImages ? " https: http:" : "";
  const csp = "default-src 'none'; img-src data:" + allow + "; style-src 'unsafe-inline'" + allow + "; font-src data:" + allow + "; media-src data:";
  $frame.srcdoc = '<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="' + csp + '">' +
    '<base target="_blank"><style>html,body{margin:0}body{padding:16px;font:14px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:#111;background:#fff;overflow-wrap:anywhere}img{max-width:100%;height:auto}table{max-width:100%}</style>' +
    head + "</head><body>" + body + "</body></html>";
  const notice = [];
  if (remote && !showImages) {
    notice.push(el("div", { class: "notice" }, "🛡 " + t("imagesBlocked"),
      el("button", { onclick: () => { showImages = true; renderBody(); } }, t("showImages"))));
  }
  if (d.tooBig || d.truncated) notice.push(el("div", { class: "notice" }, t("tooBigNote"),
    el("button", { onclick: () => browser.runtime.sendMessage({ type: "openMessage", accountId: open.acc.id, key: open.key, message: open.m }) }, t("openInWebmail"))));
  $("pNotice").replaceChildren(...notice);
}

$frame.addEventListener("load", () => {
  try {
    const doc = $frame.contentDocument;
    if (!doc || !doc.documentElement) return;
    $frame.style.height = Math.max(200, doc.documentElement.scrollHeight + 4) + "px";
    doc.addEventListener("keydown", onKey);
  } catch (_) {}
});

function updatePaneButtons() {
  if (!open) return;
  $("pRead").textContent = open.unread ? "✓ " + t("markRead") : "✉ " + t("markUnread");
}

async function paneAction(op) {
  if (!open) return;
  const item = { acc: open.acc, key: open.key };
  if (op === "toggleRead") {
    const ok = await run(open.unread ? "seen" : "unseen", [item]);
    if (ok) open.unread = !open.unread;
    updatePaneButtons();
    return;
  }
  const idx = open.idx;
  if (await run(op, [item])) {
    // move on to the next email, like a mail app
    const rest = visible.filter((x) => x.key !== item.key);
    const next = rest[Math.min(idx, rest.length - 1)];
    if (next) {
      setTimeout(() => {
        cursor = visible.findIndex((x) => x.key === next.key);
        openMessage(next);
      }, 50);
    } else closePane();
  }
}

// read aloud ------------------------------------------------------------------
let speaking = false;
function stopListening() {
  if (speaking) speechSynthesis.cancel();
  speaking = false;
  $("pListen").textContent = "🔊";
}
function listen() {
  if (!open || !open.data) return;
  if (speaking) return stopListening();
  const d = open.data;
  let text = d.text;
  if (!text && d.html) text = new DOMParser().parseFromString(d.html, "text/html").body.textContent;
  const sender = (d.from[0] && (d.from[0].name || d.from[0].email)) || "";
  const u = new SpeechSynthesisUtterance(t("speakIntro", [sender, d.subject]) + ". " + (text || "").replace(/\s+/g, " ").slice(0, 4000));
  u.lang = browser.i18n.getUILanguage();
  u.onend = stopListening;
  speaking = true;
  $("pListen").textContent = "⏹";
  speechSynthesis.speak(u);
}

// ============================================================================
// Compose
// ============================================================================
function renderComposeMenu() {
  const menu = $("composeMenu");
  menu.replaceChildren(...state.accounts.map((acc) => el("button", {
    onclick: () => { menu.hidden = true; browser.runtime.sendMessage({ type: "compose", accountId: acc.id }); },
  }, el("span", { class: "dot", style: "background:" + MH.color(acc) }), acc.label + " · " + acc.email)));
}

function compose() {
  if (!state.accounts.length) return;
  const target = state.accounts.find((a) => a.id === view.account);
  if (target || state.accounts.length === 1) {
    browser.runtime.sendMessage({ type: "compose", accountId: (target || state.accounts[0]).id });
    return;
  }
  $("composeMenu").hidden = !$("composeMenu").hidden;
}

// ============================================================================
// Keyboard
// ============================================================================
function moveCursor(d) {
  if (!visible.length) return;
  cursor = Math.max(0, Math.min(visible.length - 1, cursor + d));
  renderList();
  const row = $list.querySelector('[data-i="' + cursor + '"]');
  if (row) row.scrollIntoView({ block: "nearest" });
  if (open) openMessage(visible[cursor]);
}

function targets() {
  const sel = visible.filter((x) => selected.has(x.key));
  if (sel.length) return sel;
  if (open) return [{ acc: open.acc, key: open.key }];
  return cursor >= 0 && visible[cursor] ? [visible[cursor]] : [];
}

async function keyAction(op) {
  const items = targets();
  if (!items.length) return;
  if (open && items.length === 1 && items[0].key === open.key) return paneAction(op === "seen" ? "toggleRead" : op);
  await run(op, items);
}

function onKey(e) {
  if (e.target && /INPUT|TEXTAREA|SELECT/.test(e.target.tagName) && e.target.type !== "checkbox") {
    if (e.key === "Escape") e.target.blur();
    return;
  }
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  const k = e.key;
  const map = {
    j: () => moveCursor(1), ArrowDown: () => moveCursor(1),
    k: () => moveCursor(-1), ArrowUp: () => moveCursor(-1),
    Enter: () => cursor >= 0 && openMessage(visible[cursor]), o: () => cursor >= 0 && openMessage(visible[cursor]),
    x: () => { const it = visible[cursor]; if (it) { selected.has(it.key) ? selected.delete(it.key) : selected.add(it.key); render(); } },
    r: () => keyAction("seen"), e: () => keyAction("archive"), "#": () => keyAction("trash"), Delete: () => keyAction("trash"),
    "!": () => keyAction("spam"), "/": () => $search.focus(), c: () => compose(), "?": () => ($("help").hidden = false),
    Escape: () => { if (!$("help").hidden) $("help").hidden = true; else if (open) closePane(); },
  };
  if (map[k]) {
    e.preventDefault();
    map[k]();
  }
}

// ============================================================================
// Wiring
// ============================================================================
MH.localize();
$search.addEventListener("input", () => { view.q = $search.value; cursor = -1; render(); });
$refresh.addEventListener("click", checkNow);
$selectAll.addEventListener("change", () => {
  visible.forEach((x) => ($selectAll.checked ? selected.add(x.key) : selected.delete(x.key)));
  render();
});
bulkButtons.forEach((b) => b.addEventListener("click", () => {
  const items = visible.filter((x) => selected.has(x.key));
  if (items.length) run(b.dataset.op, items);
}));
$("paneClose").addEventListener("click", closePane);
$("pRead").addEventListener("click", () => paneAction("toggleRead"));
$("pArchive").addEventListener("click", () => paneAction("archive"));
$("pTrash").addEventListener("click", () => paneAction("trash"));
$("pSpam").addEventListener("click", () => paneAction("spam"));
$("pListen").addEventListener("click", listen);
$("pOpen").addEventListener("click", () => open && browser.runtime.sendMessage({ type: "openMessage", accountId: open.acc.id, key: open.key, message: open.m }));
$("composeBtn").addEventListener("click", compose);
$("helpBtn").addEventListener("click", () => ($("help").hidden = false));
$("helpClose").addEventListener("click", () => ($("help").hidden = true));
document.addEventListener("keydown", onKey);
document.addEventListener("click", (e) => { if (!e.target.closest(".compose-wrap")) $("composeMenu").hidden = true; });
browser.storage.onChanged.addListener((changes) => { if (changes.inbox || changes.accounts || changes.settings) load(); });
setInterval(renderHeader, 30000);

(async () => {
  await load();
  const m = location.hash.match(/open=([^&]+)/);
  if (m) {
    const key = decodeURIComponent(m[1]);
    const item = allMessages().find((x) => x.key === key);
    if (item) openMessage(item);
    history.replaceState(null, "", location.pathname);
  }
})();
