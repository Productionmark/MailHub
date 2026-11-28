// MailHub – accounts & settings page.
const { el, t } = MH;
const $ = (id) => document.getElementById(id);

let state = { accounts: [], settings: MH.DEFAULT_SETTINGS, inbox: {} };
let helperOk = false;
let editing = null;   // account being edited, or null when adding
let draft = null;     // {provider, color, detectSource}

// ============================================================================
// Helper status + download
// ============================================================================
async function helperDownloadInfo() {
  const info = await browser.runtime.getPlatformInfo();
  const files = {
    win: "mailhub-helper-windows.exe",
    mac: info.arch === "arm" || info.arch === "aarch64" ? "mailhub-helper-macos-arm64.zip" : "mailhub-helper-macos-x64.zip",
    linux: "mailhub-helper-linux-x64",
  };
  const os = info.os === "win" ? "win" : info.os === "mac" ? "mac" : "linux";
  const base = MH_CONFIG.HELPER_RELEASES_URL.replace(/\/latest\/?$/, "/latest/download/");
  return { os, file: files[os], url: base + files[os], page: MH_CONFIG.HELPER_RELEASES_URL };
}

async function checkHelper() {
  const r = await MH.helper({ action: "ping" });
  helperOk = !!r.ok;
  const status = $("helperStatus");
  if (r.ok) {
    status.className = "pill green";
    status.textContent = t("connected");
    $("helperBody").replaceChildren(el("p", { class: "muted small", style: "margin:0" }, t("helperOk", [r.version, r.platform])));
    if (r.version && r.version < "2.0.0") $("helperBody").append(el("p", { class: "small", style: "color:var(--amber)" }, t("helperOld")));
  } else {
    status.className = "pill red";
    status.textContent = t("notInstalled");
    const d = await helperDownloadInfo();
    const steps = {
      win: [t("helperWin1"), t("helperWin2"), t("helperRestart")],
      mac: [t("helperMac1"), t("helperMac2"), t("helperRestart")],
      linux: [t("helperLinux1"), t("helperLinux2"), t("helperRestart")],
    }[d.os];
    $("helperBody").replaceChildren(
      el("p", { style: "margin:0 0 6px" }, t("helperWhy")),
      el("div", { class: "download" },
        el("a", { class: "btn primary", href: d.url }, "⬇ " + t("downloadHelper") + " (" + d.file + ")"),
        el("a", { href: d.page, target: "_blank", class: "small" }, t("otherSystems"))),
      el("ol", { class: "steps" }, steps.map((s) => el("li", {}, s))),
      el("button", { onclick: checkHelper }, t("checkAgain")),
      el("p", { class: "small muted" }, t("details") + ": " + (MH.errorText(r))));
  }
  renderAccounts();
}

// ============================================================================
// Account list
// ============================================================================
function provBadge(key) {
  const p = MHProviders.get(key);
  return el("span", { class: "prov-badge", style: "background:" + p.color }, p.icon || "@");
}

function statusLine(acc) {
  if (!acc.enabled) return el("div", { class: "status muted" }, "⏸ " + t("paused"));
  const box = state.inbox[acc.id];
  if (!box) return el("div", { class: "status muted" }, t("notCheckedYet"));
  if (!box.ok) return el("div", { class: "status err" }, "⚠ " + (MH.errorText(box)));
  return el("div", { class: "status ok" }, "✓ " + t("statusOk", [box.messages.length, MH.timeAgo(box.checkedAt)]));
}

async function patchAccount(id, patch) {
  const { accounts } = await MH.getState();
  const next = accounts.map((a) => (a.id === id ? Object.assign({}, a, patch) : a));
  await MH.saveAccounts(next);
  state.accounts = next;
  browser.runtime.sendMessage({ type: "accountsChanged" });
  if (patch.enabled) browser.runtime.sendMessage({ type: "refresh", accountId: id });
}

function renderAccounts() {
  const list = $("accList");
  if (!state.accounts.length) {
    list.replaceChildren(el("div", { class: "acc-empty" }, t("noMailboxesYet")));
    return;
  }
  list.replaceChildren(...state.accounts.map((acc) => {
    const p = MHProviders.get(acc.provider);
    const toggle = (field, label) => el("label", {},
      el("input", { type: "checkbox", checked: !!acc[field], onchange: (e) => patchAccount(acc.id, { [field]: e.target.checked }) }), label);
    return el("div", { class: "acc-card" + (acc.enabled ? "" : " paused"), id: "card-" + acc.id },
      el("span", { class: "dot", style: "width:14px;height:14px;background:" + MH.color(acc) }),
      el("div", { class: "info" },
        el("div", { class: "label" }, provBadge(acc.provider), acc.label),
        el("div", { class: "meta" }, acc.email + " · " + (p.name || acc.imapHost)),
        statusLine(acc),
        el("div", { class: "toggles" }, toggle("enabled", t("active")), toggle("notify", t("notifications")), toggle("push", "⚡ " + t("instant")))),
      el("div", { class: "btns" },
        p.auth === "oauth" ? el("button", { onclick: () => msSignIn(acc), disabled: !helperOk }, t("signInMicrosoft")) : null,
        el("button", { onclick: () => testAccount(acc), disabled: !helperOk }, t("test")),
        el("button", { onclick: () => browser.runtime.sendMessage({ type: "openMailbox", accountId: acc.id }) }, t("open") + " ↗"),
        el("button", { onclick: () => openForm(acc) }, t("edit")),
        el("button", { class: "danger", onclick: () => removeAccount(acc) }, t("remove"))));
  }));
}

async function testAccount(acc) {
  MH.toast(t("testing", acc.label));
  const r = await MH.helper({ action: "test", account: MH.forHelper(acc, state.settings) });
  if (r.ok) {
    MH.toast("✓ " + t("testOk", [acc.label, r.folders]) + (r.idle ? " ⚡" : ""));
    browser.runtime.sendMessage({ type: "refresh", accountId: acc.id });
    browser.runtime.sendMessage({ type: "accountsChanged" });
  } else MH.toast(acc.label + ": " + (MH.errorText(r)), true);
  return r;
}

async function msSignIn(acc) {
  if (!state.settings.msClientId) {
    $("msDetails").open = true;
    $("msSection").scrollIntoView({ behavior: "smooth" });
    MH.toast(t("msNeedId"), true);
    return;
  }
  MH.toast(t("msOpening"));
  const r = await MH.helper({ action: "msSignIn", account: MH.forHelper(acc, state.settings) });
  if (!r.ok) return MH.toast(t("msFailed") + ": " + (MH.errorText(r)), true);
  await testAccount(acc);
}

async function removeAccount(acc) {
  if (!confirm(t("confirmRemove", [acc.label, acc.email]))) return;
  await MH.helper({ action: "deleteSecret", accountId: acc.id });
  if (acc.cookieStoreId) await browser.runtime.sendMessage({ type: "removeContainer", cookieStoreId: acc.cookieStoreId });
  const { accounts, inbox } = await MH.getState();
  delete inbox[acc.id];
  await browser.storage.local.set({ accounts: accounts.filter((a) => a.id !== acc.id), inbox });
  browser.runtime.sendMessage({ type: "accountsChanged" });
  MH.toast(t("removed", acc.label));
}

// ============================================================================
// Add / edit form
// ============================================================================
function openForm(acc) {
  editing = acc || null;
  $("form").hidden = false;
  $("addBtn").hidden = true;
  $("formTitle").textContent = acc ? t("editX", acc.label) : t("addMailbox");
  $("f_email").value = acc ? acc.email : "";
  $("f_label").value = acc ? acc.label : "";
  $("f_secret").value = "";
  setMsg("detectMsg", "");
  setMsg("formMsg", "");
  if (acc) {
    draft = { provider: acc.provider, color: acc.color || "blue", source: "saved" };
    fillServer({ imapHost: acc.imapHost, imapPort: acc.imapPort, security: acc.security, username: acc.username, webmail: acc.webmailUrl, includeSpam: acc.includeSpam });
    showStep2();
    $("f_email").disabled = true;
  } else {
    draft = null;
    $("f_email").disabled = false;
    $("step2").hidden = true;
    $("step1Actions").hidden = false;
    $("f_email").focus();
  }
  $("form").scrollIntoView({ behavior: "smooth", block: "start" });
}

function closeForm() {
  $("form").hidden = true;
  $("addBtn").hidden = false;
  editing = null;
  draft = null;
}

function setMsg(id, text, kind) {
  $(id).textContent = text;
  $(id).className = "small " + (kind || "muted");
}

function nextColor() {
  const used = new Set(state.accounts.map((a) => a.color));
  return Object.keys(MH.COLORS).find((c) => !used.has(c)) || "blue";
}

function fillServer(c) {
  $("f_host").value = c.imapHost || "";
  $("f_port").value = c.imapPort || 993;
  $("f_security").value = c.security || "ssl";
  const email = $("f_email").value.trim();
  $("f_user").value = c.username && c.username !== email ? c.username : "";
  $("f_webmail").value = c.webmail || "";
  $("f_spam").checked = !!c.includeSpam;
}

// Step 1 → work out the provider and its settings.
async function detect() {
  const email = $("f_email").value.trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return setMsg("detectMsg", t("invalidEmail"), "err");
  if (state.accounts.some((a) => a.email.toLowerCase() === email)) return setMsg("detectMsg", t("alreadyAdded"), "err");
  if (!$("f_label").value.trim()) $("f_label").value = email.split("@")[0];
  const domain = email.split("@")[1];

  let key = MHProviders.byEmail(email);
  let cfg = null;
  let source = key ? "known" : "";
  if (!key || key === "netease") {
    if (!helperOk) return setMsg("detectMsg", t("installHelperFirst"), "err");
    $("continueBtn").disabled = true;
    setMsg("detectMsg", t("detecting"));
    const r = await MH.helper({ action: "autodetect", email });
    $("continueBtn").disabled = false;
    if (r.ok && r.found) {
      cfg = r.config;
      source = r.source;
      key = key || MHProviders.byMx(r.mx) || MHProviders.byImapHost(cfg.imapHost) || "custom";
    } else if (r.ok) {
      key = key || MHProviders.byMx(r.mx) || "custom";
      source = key === "custom" ? "notfound" : "mx";
    } else {
      key = key || "custom";
      source = "notfound";
    }
  }
  const p = MHProviders.get(key);
  draft = { provider: key, color: nextColor(), source };
  fillServer({
    imapHost: (cfg && cfg.imapHost) || (key === "netease" ? "imap." + domain : p.imap.host),
    imapPort: (cfg && cfg.imapPort) || p.imap.port,
    security: (cfg && cfg.security) || p.imap.security,
    username: (cfg && cfg.username) || email,
    webmail: p.webmail || (key === "custom" ? "https://" + domain + "/webmail" : ""),
  });
  setMsg("detectMsg", "");
  showStep2();
}

function showStep2() {
  const key = draft.provider;
  const p = MHProviders.get(key);
  $("step1Actions").hidden = true;
  $("step2").hidden = false;

  const name = p.name || ($("f_host").value || t("ownDomain"));
  const srcText = { known: t("srcKnown"), ispdb: t("srcIspdb"), provider: t("srcProvider"), mx: t("srcMx"), guess: t("srcGuess"), notfound: t("srcNotFound"), saved: "" }[draft.source] || "";
  $("detected").replaceChildren(provBadge(key), el("div", {},
    el("h4", {}, name),
    el("p", {}, t(p.setup)),
    p.helpUrl ? el("p", {}, el("a", { href: p.helpUrl, target: "_blank" }, t(p.auth === "bridge" ? "getBridge" : "createAppPassword") + " ↗")) : null,
    srcText ? el("div", { class: "src" }, srcText) : null));

  $("secretBox").hidden = p.auth === "oauth";
  const label = { app: "appPassword", password: "password", bridge: "bridgePassword" }[p.auth] || "password";
  $("secretLabel").textContent = t(label) + (editing ? " (" + t("keepSaved") + ")" : "");
  $("advanced").open = key === "custom" && draft.source === "notfound";
  renderColors();
  if (p.auth !== "oauth") $("f_secret").focus();
}

function renderColors() {
  $("colors").replaceChildren(...Object.entries(MH.COLORS).map(([name, css]) => el("span", {
    class: "swatch" + (draft.color === name ? " active" : ""), style: "background:" + css, title: name, tabindex: "0",
    onclick: () => { draft.color = name; renderColors(); },
  })));
}

// Gmail/Yahoo/iCloud show app passwords with spaces – remove them.
function cleanSecret(provider, secret) {
  return MHProviders.get(provider).auth === "app" ? secret.replace(/\s+/g, "") : secret;
}

async function onSave(e) {
  e.preventDefault();
  if (!draft) return detect();
  const p = MHProviders.get(draft.provider);
  const email = $("f_email").value.trim();
  const secret = $("f_secret").value;
  const host = $("f_host").value.trim();
  if (!host) {
    $("advanced").open = true;
    return setMsg("formMsg", t("needServer"), "err");
  }
  if (p.auth !== "oauth" && !editing && !secret) return setMsg("formMsg", t("needPassword"), "err");
  if (!helperOk) return setMsg("formMsg", t("installHelperFirst"), "err");

  const acc = Object.assign({ enabled: true, notify: true, push: true }, editing || {}, {
    id: editing ? editing.id : MH.newId(),
    provider: draft.provider,
    label: $("f_label").value.trim() || email,
    email,
    username: $("f_user").value.trim() || email,
    imapHost: host,
    imapPort: Number($("f_port").value) || 993,
    security: $("f_security").value,
    webmailUrl: $("f_webmail").value.trim(),
    color: draft.color,
    includeSpam: $("f_spam").checked,
  });

  $("saveBtn").disabled = true;
  try {
    if (p.auth !== "oauth" && secret) {
      setMsg("formMsg", t("savingSecurely"));
      const r = await MH.helper({ action: "saveSecret", accountId: acc.id, secret: cleanSecret(draft.provider, secret) });
      if (!r.ok) return setMsg("formMsg", MH.errorText(r), "err");
    }
    const { accounts } = await MH.getState();
    const next = editing ? accounts.map((a) => (a.id === acc.id ? acc : a)) : accounts.concat(acc);
    await MH.saveAccounts(next);
    state.accounts = next;
    if (acc.cookieStoreId) {
      try { await browser.contextualIdentities.update(acc.cookieStoreId, { name: "Mail · " + acc.label, color: acc.color }); } catch (_) {}
    }
    browser.runtime.sendMessage({ type: "accountsChanged" });

    if (p.auth === "oauth") {
      closeForm();
      if (!state.settings.msClientId) {
        $("msDetails").open = true;
        MH.toast(t("msNeedId"), true);
      } else msSignIn(acc);
      return;
    }
    setMsg("formMsg", t("testingConnection"));
    const r = await MH.helper({ action: "test", account: MH.forHelper(acc, state.settings) });
    if (r.ok) {
      closeForm();
      MH.toast("✓ " + t("testOk", [acc.label, r.folders]) + (r.idle ? " ⚡" : ""));
      browser.runtime.sendMessage({ type: "refresh", accountId: acc.id });
    } else {
      editing = acc;
      $("formTitle").textContent = t("editX", acc.label);
      $("f_email").disabled = true;
      setMsg("formMsg", t("savedButFailed") + " " + (MH.errorText(r)), "err");
    }
  } finally {
    $("saveBtn").disabled = false;
  }
}

// ============================================================================
// Settings
// ============================================================================
const SETTING_FIELDS = {
  s_push: ["push", "check"], s_interval: ["intervalMin", "num"], s_notify: ["notify", "check"], s_sound: ["sound", "val"],
  s_quiet: ["quiet", "check"], s_quietFrom: ["quietFrom", "val"], s_quietTo: ["quietTo", "val"], s_badge: ["badge", "val"],
  s_markRead: ["markReadOnOpen", "check"], s_images: ["loadImages", "check"], s_containers: ["useContainers", "check"],
};

function fillSettings() {
  for (const [id, [key, kind]] of Object.entries(SETTING_FIELDS)) {
    if (kind === "check") $(id).checked = !!state.settings[key];
    else $(id).value = String(state.settings[key]);
  }
  $("msClientId").value = state.settings.msClientId || "";
  $("msSection").hidden = !!MH_CONFIG.MS_CLIENT_ID;
  if (!state.settings.msClientId && state.accounts.some((a) => MHProviders.get(a.provider).auth === "oauth")) $("msDetails").open = true;
}

async function saveSettingsFromUi() {
  const s = Object.assign({}, state.settings);
  for (const [id, [key, kind]] of Object.entries(SETTING_FIELDS)) {
    s[key] = kind === "check" ? $(id).checked : kind === "num" ? Number($(id).value) : $(id).value;
  }
  state.settings = s;
  await MH.saveSettings(s);
  MH.toast(t("settingsSaved"));
}

async function saveMs() {
  const id = $("msClientId").value.trim();
  if (id && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) return MH.toast(t("msBadId"), true);
  state.settings = Object.assign({}, state.settings, { msClientId: id });
  await MH.saveSettings(state.settings);
  MH.toast(t("settingsSaved"));
}

// ============================================================================
// Backup (no passwords inside)
// ============================================================================
async function exportSettings() {
  const { accounts, settings } = await MH.getState();
  const data = {
    app: "MailHub", version: browser.runtime.getManifest().version, exported: new Date().toISOString(),
    settings,
    accounts: accounts.map(({ cookieStoreId, ...rest }) => rest),
  };
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
  const a = el("a", { href: url, download: "mailhub-settings.json" });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

async function importSettings(file) {
  try {
    const data = JSON.parse(await file.text());
    if (data.app !== "MailHub" || !Array.isArray(data.accounts)) throw new Error("format");
    const { accounts } = await MH.getState();
    const known = new Set(accounts.map((a) => a.email.toLowerCase()));
    const added = data.accounts.filter((a) => a && a.email && !known.has(a.email.toLowerCase()))
      .map((a) => Object.assign({}, a, { id: MH.newId() }));
    await MH.saveAccounts(accounts.concat(added));
    if (data.settings) await MH.saveSettings(Object.assign({}, state.settings, data.settings));
    state = await MH.getState();
    fillSettings();
    renderAccounts();
    browser.runtime.sendMessage({ type: "accountsChanged" });
    MH.toast(t("imported", added.length));
    if (added.length) MH.toast(t("importPasswords"));
  } catch (_) {
    MH.toast(t("importFailed"), true);
  }
}

// ============================================================================
// Start
// ============================================================================
async function init() {
  MH.localize();
  state = await MH.getState();
  fillSettings();
  renderAccounts();
  $("about").replaceChildren("MailHub " + browser.runtime.getManifest().version + " · ",
    el("a", { href: MH_CONFIG.SUPPORT_URL, target: "_blank" }, t("support")));
  await checkHelper();
  const id = location.hash.slice(1);
  const acc = id && state.accounts.find((a) => a.id === id);
  if (acc) openForm(acc);
}

$("addBtn").addEventListener("click", () => openForm(null));
document.querySelectorAll(".cancel").forEach((b) => b.addEventListener("click", closeForm));
$("continueBtn").addEventListener("click", detect);
$("f_email").addEventListener("keydown", (e) => { if (e.key === "Enter" && !draft) { e.preventDefault(); detect(); } });
$("form").addEventListener("submit", onSave);
$("msSave").addEventListener("click", saveMs);
$("testSound").addEventListener("click", () => browser.runtime.sendMessage({ type: "testSound", sound: $("s_sound").value }));
Object.keys(SETTING_FIELDS).forEach((id) => $(id).addEventListener("change", saveSettingsFromUi));
$("exportBtn").addEventListener("click", exportSettings);
$("importBtn").addEventListener("click", () => $("importFile").click());
$("importFile").addEventListener("change", (e) => e.target.files[0] && importSettings(e.target.files[0]));
browser.storage.onChanged.addListener(async (ch) => {
  if (ch.inbox || ch.accounts) {
    const s = await MH.getState();
    state.accounts = s.accounts;
    state.inbox = s.inbox;
    renderAccounts();
  }
});
init();
