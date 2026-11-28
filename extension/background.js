// MailHub – background: checks mailboxes (timer + instant push), keeps the badge
// current, notifies about new mail and carries out actions for the pages.
const ALARM = "mailhub-refresh";
let running = null;
const pendingAccountRefresh = new Map();
let lastNotified = null; // {accountId, key}

// ============================================================================
// Checking mail
// ============================================================================
async function schedule() {
  const { settings } = await MH.getState();
  await browser.alarms.clear(ALARM);
  browser.alarms.create(ALARM, { periodInMinutes: Math.max(1, Number(settings.intervalMin) || 5) });
}

async function checkAccount(acc, settings) {
  const r = await MH.helper({ action: "fetch", account: MH.forHelper(acc, settings), includeSpam: !!acc.includeSpam });
  r.checkedAt = new Date().toISOString();
  if (!r.ok) {
    r.folders = [];
    r.messages = [];
  }
  return r;
}

function refresh(onlyId) {
  if (!onlyId && running) return running;
  const job = (async () => {
    const { accounts, settings, inbox: prev } = await MH.getState();
    const targets = accounts.filter((a) => a.enabled && (!onlyId || a.id === onlyId));
    const results = await Promise.all(targets.map((a) => checkAccount(a, settings)));

    const { inbox: latest } = await MH.getState();
    const inbox = {};
    for (const a of accounts) if (latest[a.id] && a.enabled) inbox[a.id] = latest[a.id];

    const fresh = [];
    targets.forEach((acc, i) => {
      const r = results[i];
      const before = prev[acc.id];
      if (r.ok && before && before.ok && acc.notify) {
        const known = new Set(before.messages.map((m) => MH.msgKey(acc.id, m)));
        for (const m of r.messages) if (!known.has(MH.msgKey(acc.id, m))) fresh.push({ acc, m });
      }
      inbox[acc.id] = r;
    });

    await browser.storage.local.set({ inbox });
    await updateBadge();
    if (fresh.length) notify(fresh, settings);
    return inbox;
  })();
  if (!onlyId) {
    running = job.finally(() => (running = null));
    return running;
  }
  return job;
}

// Push events can come in bursts: refresh one account at most every few seconds.
function refreshSoon(accountId) {
  if (pendingAccountRefresh.has(accountId)) return;
  pendingAccountRefresh.set(accountId, setTimeout(() => {
    pendingAccountRefresh.delete(accountId);
    refresh(accountId);
  }, 1500));
}

async function updateBadge() {
  const { accounts, inbox, settings } = await MH.getState();
  let total = 0;
  let errors = 0;
  for (const a of accounts) {
    const r = inbox[a.id];
    if (!a.enabled || !r) continue;
    if (!r.ok) {
      errors++;
      continue;
    }
    total += settings.badge === "inbox" ? r.messages.filter((m) => m.folderRole === "inbox").length : r.messages.length;
  }
  await browser.browserAction.setBadgeText({ text: total ? (total > 999 ? "999+" : String(total)) : errors ? "!" : "" });
  await browser.browserAction.setBadgeBackgroundColor({ color: errors && !total ? "#dc2626" : "#2563eb" });
  await browser.browserAction.setBadgeTextColor({ color: "#ffffff" });
  let title = "MailHub – " + (total ? MH.t("unreadCount", total) : MH.t("noUnread"));
  if (errors) title += " · " + MH.t("accountsNeedAttention", errors);
  await browser.browserAction.setTitle({ title });
}

// ============================================================================
// Notifications & sound
// ============================================================================
function notify(fresh, settings) {
  if (!settings.notify || MH.inQuietHours(settings)) return;
  const first = fresh[0];
  lastNotified = fresh.length === 1 ? { accountId: first.acc.id, key: MH.msgKey(first.acc.id, first.m) } : null;
  const title = fresh.length === 1
    ? (first.m.fromName || first.m.fromEmail) + " · " + first.acc.label
    : MH.t("newEmails", fresh.length);
  const message = fresh.length === 1
    ? first.m.subject + (first.m.snippet ? "\n" + first.m.snippet.slice(0, 120) : "")
    : fresh.slice(0, 5).map((f) => "• " + (f.m.fromName || f.m.fromEmail) + ": " + f.m.subject).join("\n");
  browser.notifications.create("mailhub-new", {
    type: "basic",
    iconUrl: browser.runtime.getURL("icons/icon-96.png"),
    title,
    message,
  });
  playSound(settings.sound);
}

function playSound(name) {
  if (!name || name === "none") return;
  try {
    const a = new Audio(browser.runtime.getURL("sounds/" + name + ".wav"));
    a.volume = 0.7;
    a.play().catch(() => {});
  } catch (_) {}
}

browser.notifications.onClicked.addListener(() => {
  const hash = lastNotified ? "#open=" + encodeURIComponent(lastNotified.key) : "";
  openDashboard(hash);
});

// ============================================================================
// Instant push (IMAP IDLE) – one long-running helper process
// ============================================================================
let port = null;
let portRetry = 30;
let portTimer = null;

async function pushTargets() {
  const { accounts, settings } = await MH.getState();
  if (!settings.push) return [];
  return accounts.filter((a) => a.enabled && a.push).map((a) => MH.forHelper(a, settings));
}

let pushChain = Promise.resolve();
function syncPush() {
  pushChain = pushChain.then(syncPushNow).catch(() => {});
  return pushChain;
}

async function syncPushNow() {
  const targets = await pushTargets();
  if (!targets.length) {
    if (port) {
      port.disconnect();
      port = null;
    }
    return;
  }
  if (!port) {
    try {
      port = browser.runtime.connectNative(MH.HOST);
    } catch (_) {
      port = null;
      return retryPush();
    }
    port.onMessage.addListener((msg) => {
      portRetry = 30;
      if (msg && msg.event === "changed") refreshSoon(msg.accountId);
    });
    port.onDisconnect.addListener(() => {
      port = null;
      retryPush();
    });
  }
  port.postMessage({ action: "watch", accounts: targets });
}

function retryPush() {
  clearTimeout(portTimer);
  portTimer = setTimeout(syncPush, portRetry * 1000);
  portRetry = Math.min(portRetry * 2, 900);
}

// ============================================================================
// Containers & tabs
// ============================================================================
async function ensureContainer(acc) {
  const { accounts, settings } = await MH.getState();
  if (!settings.useContainers) return undefined;
  if (acc.cookieStoreId) {
    try {
      await browser.contextualIdentities.get(acc.cookieStoreId);
      return acc.cookieStoreId;
    } catch (_) {}
  }
  try {
    const ci = await browser.contextualIdentities.create({ name: "Mail · " + acc.label, color: acc.color || "blue", icon: "circle" });
    await MH.saveAccounts(accounts.map((a) => (a.id === acc.id ? Object.assign({}, a, { cookieStoreId: ci.cookieStoreId }) : a)));
    return ci.cookieStoreId;
  } catch (_) {
    return undefined;
  }
}

async function openUrlForAccount(acc, url) {
  if (!url) return;
  const cookieStoreId = await ensureContainer(acc);
  const props = { url, active: true };
  if (cookieStoreId) props.cookieStoreId = cookieStoreId;
  await browser.tabs.create(props);
}

function messageUrl(acc, m) {
  if (acc.provider === "gmail" && m && m.messageId) {
    const id = m.messageId.replace(/^<|>$/g, "");
    return "https://mail.google.com/mail/u/0/#search/rfc822msgid%3A" + encodeURIComponent(id);
  }
  return MH.webmailUrl(acc);
}

async function openDashboard(hash) {
  const base = browser.runtime.getURL("dashboard.html");
  const tabs = await browser.tabs.query({ url: base + "*" });
  if (tabs.length) {
    await browser.tabs.update(tabs[0].id, { active: true, url: base + (hash || "") });
    await browser.windows.update(tabs[0].windowId, { focused: true });
  } else {
    await browser.tabs.create({ url: base + (hash || "") });
  }
}

// ============================================================================
// Actions on messages
// ============================================================================
async function doAction(accountId, op, keys) {
  const { accounts, settings, inbox } = await MH.getState();
  const acc = accounts.find((a) => a.id === accountId);
  const box = inbox[accountId];
  if (!acc || !box || !box.ok) return { ok: false, message: MH.t("errAccountNotFound") };
  const wanted = new Set(keys);
  let msgs = box.messages.filter((m) => wanted.has(MH.msgKey(accountId, m)));
  // the page may pass items that are no longer in the list (e.g. "mark unread")
  if (!msgs.length && op === "unseen") msgs = keys.map((k) => { const p = k.split("\u0001"); return { folder: p[1], uid: p[3] }; });
  if (!msgs.length) return { ok: true, done: 0 };
  const r = await MH.helper({ action: "act", account: MH.forHelper(acc, settings), op, items: msgs.map((m) => ({ folder: m.folder, uid: m.uid })) });
  if (r.ok && op !== "unseen") {
    const { inbox: latest } = await MH.getState();
    const cur = latest[accountId];
    if (cur && cur.ok) {
      cur.messages = cur.messages.filter((m) => !wanted.has(MH.msgKey(accountId, m)));
      const removed = {};
      for (const m of msgs) removed[m.folder] = (removed[m.folder] || 0) + 1;
      cur.folders = cur.folders.map((f) => Object.assign({}, f, { unread: Math.max(0, f.unread - (removed[f.name] || 0)) }));
      await browser.storage.local.set({ inbox: latest });
      await updateBadge();
    }
  }
  if (r.ok && op === "unseen") refresh(accountId);
  return r;
}

async function readMessage(accountId, key) {
  const { accounts, settings, inbox } = await MH.getState();
  const acc = accounts.find((a) => a.id === accountId);
  if (!acc) return { ok: false, message: MH.t("errAccountNotFound") };
  const parts = key.split("\u0001");
  const r = await MH.helper({ action: "read", account: MH.forHelper(acc, settings), folder: parts[1], uid: parts[3] });
  if (r.ok && settings.markReadOnOpen) {
    const box = inbox[accountId];
    if (box && box.ok && box.messages.some((m) => MH.msgKey(accountId, m) === key)) {
      r.markedRead = true;
      doAction(accountId, "seen", [key]);
    }
  }
  return r;
}

// ============================================================================
// Messages from the pages
// ============================================================================
browser.runtime.onMessage.addListener(async (msg) => {
  if (!msg || !msg.type) return undefined;
  const { accounts, inbox } = await MH.getState();
  const acc = accounts.find((a) => a.id === msg.accountId);
  switch (msg.type) {
    case "refresh":
      await refresh(msg.accountId);
      return { ok: true };
    case "act":
      return doAction(msg.accountId, msg.op, msg.keys || []);
    case "read":
      return readMessage(msg.accountId, msg.key);
    case "openMailbox":
      if (acc) await openUrlForAccount(acc, MH.webmailUrl(acc));
      return { ok: !!acc };
    case "compose":
      if (acc) await openUrlForAccount(acc, MH.composeUrl(acc));
      return { ok: !!acc };
    case "openMessage": {
      const box = inbox[msg.accountId];
      const m = (box && box.messages.find((x) => MH.msgKey(msg.accountId, x) === msg.key)) || msg.message;
      if (acc) await openUrlForAccount(acc, messageUrl(acc, m));
      return { ok: !!acc };
    }
    case "openDashboard":
      await openDashboard(msg.hash);
      return { ok: true };
    case "removeContainer":
      if (msg.cookieStoreId) {
        try {
          await browser.contextualIdentities.remove(msg.cookieStoreId);
        } catch (_) {}
      }
      return { ok: true };
    case "accountsChanged":
      await updateBadge();
      syncPush();
      return { ok: true };
    case "testSound":
      playSound(msg.sound);
      return { ok: true };
  }
  return undefined;
});

// ============================================================================
// Start-up
// ============================================================================
browser.alarms.onAlarm.addListener((a) => {
  if (a.name === ALARM) refresh();
});

browser.storage.onChanged.addListener((changes) => {
  if (changes.settings) {
    const o = changes.settings.oldValue || {};
    const n = changes.settings.newValue || {};
    if (o.intervalMin !== n.intervalMin) schedule();
    if (o.push !== n.push || o.msClientId !== n.msClientId) syncPush();
    if (o.badge !== n.badge) updateBadge();
  }
  if (changes.accounts) syncPush();
});

browser.runtime.onInstalled.addListener(async (details) => {
  await schedule();
  if (details.reason === "install") browser.runtime.openOptionsPage();
});

(async function start() {
  await schedule();
  await updateBadge();
  refresh();
  syncPush();
})();
