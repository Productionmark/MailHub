// MailHub – toolbar popup: newest unread emails with quick actions.
const { el, t } = MH;
const SHOW = 8;
let state;

async function render() {
  state = await MH.getState();
  const { accounts, inbox } = state;
  const $accs = document.getElementById("accs");
  const $msgs = document.getElementById("msgs");

  if (!accounts.length) {
    $accs.hidden = true;
    $msgs.replaceChildren(el("div", { class: "empty" }, "📬 " + t("noMailboxesTitle"), el("br"), el("br"),
      el("button", { class: "primary", onclick: () => { browser.runtime.openOptionsPage(); window.close(); } }, "+ " + t("addMailbox"))));
    document.getElementById("total").textContent = "";
    return;
  }
  $accs.hidden = false;

  const all = [];
  $accs.replaceChildren(...accounts.map((acc) => {
    const box = inbox[acc.id];
    const n = box && box.ok ? box.messages.length : 0;
    if (acc.enabled && box && box.ok) box.messages.forEach((m) => all.push({ acc, m, key: MH.msgKey(acc.id, m) }));
    const cls = "acc-chip" + (!acc.enabled ? " paused" : box && !box.ok ? " err" : "");
    return el("button", {
        class: cls,
        title: (box && !box.ok ? MH.errorText(box) : acc.email) + " — " + t("openMailbox"),
        onclick: async () => { await browser.runtime.sendMessage({ type: "openMailbox", accountId: acc.id }); window.close(); },
      },
      el("span", { class: "dot", style: "background:" + MH.color(acc) }),
      acc.label, " ", el("span", { class: "n" }, !acc.enabled ? "⏸" : box ? (box.ok ? n : "!") : "…"), " ↗");
  }));

  all.sort((a, b) => (b.m.date || "").localeCompare(a.m.date || ""));
  document.getElementById("total").textContent = all.length ? "· " + t("unreadCount", all.length) : "· " + t("allRead");

  if (!all.length) {
    $msgs.replaceChildren(el("div", { class: "empty" }, "🎉 " + t("allCaughtUp")));
    return;
  }
  const act = (item, op) => async (e) => {
    e.stopPropagation();
    const r = await browser.runtime.sendMessage({ type: "act", accountId: item.acc.id, op, keys: [item.key] });
    if (!r || !r.ok) MH.toast(MH.errorText(r), true);
  };
  const rows = all.slice(0, SHOW).map((item) => el("div", {
      class: "m",
      title: item.m.subject,
      onclick: async () => {
        await browser.runtime.sendMessage({ type: "openDashboard", hash: "#open=" + encodeURIComponent(item.key) });
        window.close();
      },
    },
    el("span", { class: "bar", style: "background:" + MH.color(item.acc) }),
    el("div", { class: "txt" },
      el("div", { class: "who" }, item.m.fromName || item.m.fromEmail),
      el("div", { class: "subj" }, item.m.subject),
      el("div", { class: "snip" }, item.m.snippet || "")),
    el("span", { class: "when" }, MH.timeAgo(item.m.date)),
    el("div", { class: "qa" },
      el("button", { title: t("markRead"), onclick: act(item, "seen") }, "✓"),
      el("button", { title: t("archive"), onclick: act(item, "archive") }, "⬇"),
      el("button", { class: "danger", title: t("delete"), onclick: act(item, "trash") }, "🗑"))));
  if (all.length > SHOW) {
    rows.push(el("div", { class: "more", onclick: openDash }, t("seeAllN", all.length)));
  }
  $msgs.replaceChildren(...rows);
}

async function openDash() {
  await browser.runtime.sendMessage({ type: "openDashboard" });
  window.close();
}

MH.localize();
document.getElementById("dashboard").addEventListener("click", openDash);
document.getElementById("manage").addEventListener("click", () => { browser.runtime.openOptionsPage(); window.close(); });
document.getElementById("compose").addEventListener("click", async () => {
  if (!state || !state.accounts.length) return;
  if (state.accounts.length === 1) {
    await browser.runtime.sendMessage({ type: "compose", accountId: state.accounts[0].id });
    return window.close();
  }
  const $msgs = document.getElementById("msgs");
  $msgs.replaceChildren(el("div", { class: "empty", style: "text-align:left" }, el("b", {}, t("composeFrom")),
    ...state.accounts.map((acc) => el("button", {
      style: "display:flex;width:100%;margin-top:6px",
      onclick: async () => { await browser.runtime.sendMessage({ type: "compose", accountId: acc.id }); window.close(); },
    }, el("span", { class: "dot", style: "background:" + MH.color(acc) }), acc.label + " · " + acc.email))));
});
const $refresh = document.getElementById("refresh");
$refresh.addEventListener("click", async () => {
  $refresh.disabled = true;
  await browser.runtime.sendMessage({ type: "refresh" });
  $refresh.disabled = false;
});
browser.storage.onChanged.addListener(render);
render();
