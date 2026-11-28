// MailHub – shared helpers (background, popup, dashboard, accounts page).
const MH = {
  HOST: "mailhub_helper",

  COLORS: {
    blue: "#37adff",
    turquoise: "#00c79a",
    green: "#51cd00",
    yellow: "#ffcb00",
    orange: "#ff9f00",
    red: "#ff613d",
    pink: "#ff4bda",
    purple: "#af51f5",
  },

  DEFAULT_SETTINGS: {
    intervalMin: 5,
    push: true,              // instant notifications (IMAP IDLE)
    notify: true,
    sound: "chime",          // none | chime | bell | pop
    quiet: false,
    quietFrom: "22:00",
    quietTo: "07:00",
    badge: "all",            // all | inbox
    markReadOnOpen: true,
    loadImages: false,       // remote images in emails (tracking pixels!)
    useContainers: true,
    msClientId: "",
    msTenant: "consumers",
  },

  // ---------- translations ----------
  t(key, subs) {
    const s = browser.i18n.getMessage(key, subs === undefined ? undefined : [].concat(subs).map(String));
    return s || key;
  },

  // Replace data-i18n / data-i18n-title / data-i18n-placeholder attributes in a page.
  localize(root) {
    (root || document).querySelectorAll("[data-i18n]").forEach((n) => (n.textContent = MH.t(n.dataset.i18n)));
    (root || document).querySelectorAll("[data-i18n-title]").forEach((n) => (n.title = MH.t(n.dataset.i18nTitle)));
    (root || document).querySelectorAll("[data-i18n-placeholder]").forEach((n) => (n.placeholder = MH.t(n.dataset.i18nPlaceholder)));
    document.documentElement.lang = browser.i18n.getUILanguage();
    if (/^(ar|he|fa|ur)\b/.test(browser.i18n.getUILanguage())) document.documentElement.dir = "rtl";
  },

  // ---------- storage ----------
  async getState() {
    const s = await browser.storage.local.get(["accounts", "settings", "inbox"]);
    const settings = Object.assign({}, MH.DEFAULT_SETTINGS, s.settings || {});
    if (!settings.msClientId && typeof MH_CONFIG !== "undefined" && MH_CONFIG.MS_CLIENT_ID) settings.msClientId = MH_CONFIG.MS_CLIENT_ID;
    return {
      accounts: (s.accounts || []).map((a) => Object.assign({ enabled: true, notify: true, push: true }, a)),
      settings,
      inbox: s.inbox || {},
    };
  },

  async saveAccounts(accounts) {
    await browser.storage.local.set({ accounts });
  },

  async saveSettings(settings) {
    const clean = Object.assign({}, settings);
    if (typeof MH_CONFIG !== "undefined" && clean.msClientId === MH_CONFIG.MS_CLIENT_ID) clean.msClientId = "";
    await browser.storage.local.set({ settings: clean });
  },

  // ---------- helper program ----------
  async helper(msg) {
    try {
      const r = await browser.runtime.sendNativeMessage(MH.HOST, msg);
      return r || { ok: false, error: "EMPTY", message: MH.t("errHelperEmpty") };
    } catch (e) {
      return { ok: false, error: "NO_HELPER", message: MH.t("errNoHelper") + " (" + (e && e.message ? e.message : e) + ")" };
    }
  },

  // Error text for the user, in their language when we know the error.
  errorText(r) {
    const key = { NEEDS_SIGNIN: "errNeedsSignin", NO_SECRET: "errNoSecret", NO_CLIENT_ID: "msNeedId", NO_JUNK: "errNoJunk" }[r && r.error];
    return key ? MH.t(key) : (r && (r.message || r.error)) || "error";
  },

  // What the helper needs about an account (never contains passwords).
  forHelper(acc, settings) {
    const p = MHProviders.get(acc.provider);
    return {
      id: acc.id,
      provider: acc.provider,
      email: acc.email,
      username: acc.username || acc.email,
      imapHost: acc.imapHost,
      imapPort: acc.imapPort,
      security: acc.security || "ssl",
      auth: p.auth === "oauth" ? "oauth2" : "password",
      msClientId: settings.msClientId,
      msTenant: acc.msTenant || p.tenant || settings.msTenant,
    };
  },

  msgKey(accountId, m) {
    return [accountId, m.folder, m.uidValidity, m.uid].join("\u0001");
  },

  newId() {
    return "acc_" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  },

  color(acc) {
    return MH.COLORS[acc && acc.color] || MH.COLORS.blue;
  },

  webmailUrl(acc) {
    return acc.webmailUrl || MHProviders.get(acc.provider).webmail || "";
  },

  composeUrl(acc) {
    const p = MHProviders.get(acc.provider);
    return p.compose || MH.webmailUrl(acc);
  },

  inQuietHours(settings, now) {
    if (!settings.quiet) return false;
    const d = now || new Date();
    const mins = d.getHours() * 60 + d.getMinutes();
    const toMin = (s) => {
      const [h, m] = String(s || "0:0").split(":").map(Number);
      return (h || 0) * 60 + (m || 0);
    };
    const a = toMin(settings.quietFrom);
    const b = toMin(settings.quietTo);
    return a <= b ? mins >= a && mins < b : mins >= a || mins < b;
  },

  timeAgo(iso) {
    if (!iso) return "";
    const d = new Date(iso);
    if (isNaN(d)) return "";
    const s = (Date.now() - d.getTime()) / 1000;
    const lang = browser.i18n.getUILanguage();
    if (s < 60) return MH.t("justNow");
    if (s < 3600) {
      try {
        return new Intl.RelativeTimeFormat(lang, { numeric: "auto" }).format(-Math.floor(s / 60), "minute");
      } catch (_) {
        return Math.floor(s / 60) + " min";
      }
    }
    const today = new Date();
    if (d.toDateString() === today.toDateString()) return d.toLocaleTimeString(lang, { hour: "2-digit", minute: "2-digit" });
    const y = new Date(today);
    y.setDate(today.getDate() - 1);
    if (d.toDateString() === y.toDateString()) {
      try {
        return new Intl.RelativeTimeFormat(lang, { numeric: "auto" }).format(-1, "day");
      } catch (_) {
        return d.toLocaleDateString(lang);
      }
    }
    return d.toLocaleDateString(lang, { day: "numeric", month: "short", year: d.getFullYear() === today.getFullYear() ? undefined : "numeric" });
  },

  fullDate(iso) {
    const d = new Date(iso);
    return isNaN(d) ? "" : d.toLocaleString(browser.i18n.getUILanguage(), { dateStyle: "full", timeStyle: "short" });
  },

  niceFolder(name) {
    if (!name) return "";
    if (name.toUpperCase() === "INBOX") return MH.t("inbox");
    return name.replace(/^\[(Gmail|Google Mail)\]\//, "").replace(/^INBOX[./]/i, "");
  },

  // Tiny DOM builder: el("div", {class:"x", onclick: fn}, "text", childNode)
  el(tag, attrs, ...children) {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v === undefined || v === null || v === false) continue;
      if (k === "class") node.className = v;
      else if (k === "style") node.style.cssText = v;
      else if (k.startsWith("on")) node.addEventListener(k.slice(2), v);
      else if (k === "checked" || k === "disabled" || k === "selected" || k === "value" || k === "hidden") node[k] = v;
      else node.setAttribute(k, v === true ? "" : v);
    }
    for (const c of children.flat(Infinity)) {
      if (c === null || c === undefined || c === false) continue;
      node.append(c instanceof Node ? c : document.createTextNode(String(c)));
    }
    return node;
  },

  toast(text, isError) {
    let box = document.getElementById("mh-toast");
    if (!box) {
      box = MH.el("div", { id: "mh-toast", role: "status", "aria-live": "polite" });
      document.body.append(box);
    }
    const t = MH.el("div", { class: "toast" + (isError ? " error" : "") }, text);
    box.append(t);
    setTimeout(() => t.remove(), isError ? 7000 : 3000);
  },
};
