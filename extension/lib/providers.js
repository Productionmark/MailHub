// MailHub – what we know about the world's mail providers.
// `auth`: "app" = needs an app password, "oauth" = sign in with Microsoft,
//         "password" = normal password, "bridge" = Proton Mail Bridge.
// `setup` = i18n key with the one-line instructions shown when adding the account.
const MH_PROVIDERS = {
  gmail: {
    name: "Gmail", icon: "G", color: "#ea4335",
    domains: ["gmail.com", "googlemail.com"],
    mx: [/(^|\.)google\.com$/, /(^|\.)googlemail\.com$/],
    imap: { host: "imap.gmail.com", port: 993, security: "ssl" },
    auth: "app", setup: "setupGmail", helpUrl: "https://myaccount.google.com/apppasswords",
    webmail: "https://mail.google.com/mail/u/0/#inbox",
    compose: "https://mail.google.com/mail/u/0/?view=cm&fs=1",
  },
  outlook: {
    name: "Outlook.com / Hotmail", icon: "O", color: "#0078d4",
    domains: ["outlook.com", "hotmail.com", "live.com", "msn.com", "passport.com", "outlook.fr", "outlook.de", "outlook.es", "outlook.it", "hotmail.fr", "hotmail.de", "hotmail.es", "hotmail.it", "hotmail.co.uk", "live.fr", "live.de", "live.it", "live.co.uk", "windowslive.com"],
    mx: [/(^|\.)olc\.protection\.outlook\.com$/, /(^|\.)hotmail\.com$/],
    imap: { host: "outlook.office365.com", port: 993, security: "ssl" },
    auth: "oauth", tenant: "consumers", setup: "setupOutlook",
    webmail: "https://outlook.live.com/mail/0/",
    compose: "https://outlook.live.com/mail/0/deeplink/compose",
  },
  m365: {
    name: "Microsoft 365 (work/school)", icon: "M", color: "#d83b01",
    domains: [],
    mx: [/\.mail\.protection\.outlook\.com$/],
    imap: { host: "outlook.office365.com", port: 993, security: "ssl" },
    auth: "oauth", tenant: "organizations", setup: "setupM365",
    webmail: "https://outlook.office.com/mail/",
    compose: "https://outlook.office.com/mail/deeplink/compose",
  },
  yahoo: {
    name: "Yahoo Mail", icon: "Y", color: "#6001d2",
    domains: ["yahoo.com", "ymail.com", "rocketmail.com", "yahoo.co.uk", "yahoo.fr", "yahoo.de", "yahoo.es", "yahoo.it", "yahoo.ro", "yahoo.co.jp", "yahoo.com.br", "yahoo.ca", "yahoo.co.in", "yahoo.com.au"],
    mx: [/(^|\.)yahoodns\.net$/],
    imap: { host: "imap.mail.yahoo.com", port: 993, security: "ssl" },
    auth: "app", setup: "setupYahoo", helpUrl: "https://login.yahoo.com/account/security",
    webmail: "https://mail.yahoo.com/",
    compose: "https://compose.mail.yahoo.com/",
  },
  aol: {
    name: "AOL Mail", icon: "A", color: "#3d3d3d",
    domains: ["aol.com", "aim.com", "aol.co.uk", "aol.fr", "aol.de"],
    mx: [/(^|\.)aol\.com$/],
    imap: { host: "imap.aol.com", port: 993, security: "ssl" },
    auth: "app", setup: "setupAol", helpUrl: "https://login.aol.com/account/security",
    webmail: "https://mail.aol.com/",
  },
  icloud: {
    name: "iCloud Mail", icon: "", color: "#3693f3",
    domains: ["icloud.com", "me.com", "mac.com"],
    mx: [/(^|\.)icloud\.com$/],
    imap: { host: "imap.mail.me.com", port: 993, security: "ssl" },
    auth: "app", setup: "setupIcloud", helpUrl: "https://account.apple.com/account/manage",
    webmail: "https://www.icloud.com/mail",
  },
  zoho: {
    name: "Zoho Mail", icon: "Z", color: "#e42527",
    domains: ["zoho.com", "zohomail.com", "zoho.eu", "zohomail.eu", "zoho.in"],
    mx: [/(^|\.)zoho\.(com|eu|in|com\.au)$/, /(^|\.)zohomail\.(com|eu)$/],
    imap: { host: "imap.zoho.com", port: 993, security: "ssl" },
    auth: "app", setup: "setupZoho", helpUrl: "https://accounts.zoho.com/home#security/app_password",
    webmail: "https://mail.zoho.com/",
  },
  fastmail: {
    name: "Fastmail", icon: "F", color: "#0067b9",
    domains: ["fastmail.com", "fastmail.fm", "fastmail.net", "fastmail.org", "fastmail.to", "messagingengine.com"],
    mx: [/(^|\.)messagingengine\.com$/],
    imap: { host: "imap.fastmail.com", port: 993, security: "ssl" },
    auth: "app", setup: "setupFastmail", helpUrl: "https://app.fastmail.com/settings/security/apps",
    webmail: "https://app.fastmail.com/",
  },
  proton: {
    name: "Proton Mail", icon: "P", color: "#6d4aff",
    domains: ["proton.me", "protonmail.com", "protonmail.ch", "pm.me"],
    mx: [/(^|\.)protonmail\.ch$/],
    imap: { host: "127.0.0.1", port: 1143, security: "starttls" },
    auth: "bridge", setup: "setupProton", helpUrl: "https://proton.me/mail/bridge",
    webmail: "https://mail.proton.me/",
  },
  gmx: {
    name: "GMX", icon: "G", color: "#1c449b",
    domains: ["gmx.net", "gmx.de", "gmx.at", "gmx.ch", "gmx.com", "gmx.us", "gmx.co.uk", "gmx.fr", "gmx.es"],
    mx: [/(^|\.)gmx\.(net|com)$/],
    imap: { host: "imap.gmx.net", port: 993, security: "ssl" },
    auth: "password", setup: "setupGmx",
    webmail: "https://www.gmx.net/",
  },
  webde: {
    name: "WEB.DE", icon: "W", color: "#ffd800",
    domains: ["web.de"],
    mx: [/(^|\.)web\.de$/],
    imap: { host: "imap.web.de", port: 993, security: "ssl" },
    auth: "password", setup: "setupWebde",
    webmail: "https://web.de/",
  },
  yandex: {
    name: "Yandex Mail", icon: "Я", color: "#fc3f1d",
    domains: ["yandex.com", "yandex.ru", "ya.ru", "yandex.by", "yandex.kz", "yandex.ua", "narod.ru"],
    mx: [/(^|\.)yandex\.(net|ru)$/],
    imap: { host: "imap.yandex.com", port: 993, security: "ssl" },
    auth: "app", setup: "setupYandex", helpUrl: "https://id.yandex.com/security/app-passwords",
    webmail: "https://mail.yandex.com/",
  },
  mailru: {
    name: "Mail.ru", icon: "@", color: "#005ff9",
    domains: ["mail.ru", "inbox.ru", "list.ru", "bk.ru", "internet.ru", "mail.ua"],
    mx: [/(^|\.)mail\.ru$/],
    imap: { host: "imap.mail.ru", port: 993, security: "ssl" },
    auth: "app", setup: "setupMailru", helpUrl: "https://account.mail.ru/user/2-step-auth/passwords/",
    webmail: "https://e.mail.ru/",
  },
  qq: {
    name: "QQ Mail", icon: "Q", color: "#1aad19",
    domains: ["qq.com", "foxmail.com", "vip.qq.com"],
    mx: [/(^|\.)qq\.com$/],
    imap: { host: "imap.qq.com", port: 993, security: "ssl" },
    auth: "app", setup: "setupQq", helpUrl: "https://wx.mail.qq.com/",
    webmail: "https://mail.qq.com/",
  },
  netease: {
    name: "NetEase 163 / 126", icon: "网", color: "#d1121b",
    domains: ["163.com", "126.com", "yeah.net", "vip.163.com"],
    mx: [/(^|\.)163\.com$/, /(^|\.)126\.com$/, /netease\.com$/],
    imap: { host: "imap.163.com", port: 993, security: "ssl" },
    auth: "app", setup: "setupNetease", helpUrl: "https://mail.163.com/",
    webmail: "https://mail.163.com/",
  },
  naver: {
    name: "Naver Mail", icon: "N", color: "#03c75a",
    domains: ["naver.com"],
    mx: [/(^|\.)naver\.com$/],
    imap: { host: "imap.naver.com", port: 993, security: "ssl" },
    auth: "app", setup: "setupNaver", helpUrl: "https://mail.naver.com/",
    webmail: "https://mail.naver.com/",
  },
  daum: {
    name: "Daum / Kakao Mail", icon: "D", color: "#ffcd00",
    domains: ["daum.net", "hanmail.net", "kakao.com"],
    mx: [/(^|\.)daum\.net$/, /(^|\.)hanmail\.net$/],
    imap: { host: "imap.daum.net", port: 993, security: "ssl" },
    auth: "password", setup: "setupDaum",
    webmail: "https://mail.daum.net/",
  },
  custom: {
    name: "", icon: "@", color: "#6b7280",
    domains: [],
    mx: [],
    imap: { host: "", port: 993, security: "ssl" },
    auth: "password", setup: "setupCustom",
    webmail: "",
  },
};

const MHProviders = {
  // Recognise the provider from the address alone (fast, no network).
  byEmail(email) {
    const domain = (email.split("@")[1] || "").toLowerCase().trim();
    if (!domain) return null;
    for (const [key, p] of Object.entries(MH_PROVIDERS)) {
      if (p.domains.includes(domain)) return key;
    }
    // country variants like yahoo.com.mx, gmx.it, yandex.com.tr
    if (/^yahoo\./.test(domain)) return "yahoo";
    if (/^(hotmail|outlook|live|msn)\./.test(domain)) return "outlook";
    if (/^gmx\./.test(domain)) return "gmx";
    if (/^yandex\./.test(domain)) return "yandex";
    return null;
  },

  // Recognise the provider from the domain's mail servers (MX records).
  byMx(mxHosts) {
    for (const host of mxHosts || []) {
      for (const [key, p] of Object.entries(MH_PROVIDERS)) {
        if (p.mx.some((re) => re.test(host))) return key;
      }
    }
    return null;
  },

  // Recognise from an IMAP host name found by auto-detect.
  byImapHost(host) {
    host = (host || "").toLowerCase();
    for (const [key, p] of Object.entries(MH_PROVIDERS)) {
      if (key !== "m365" && key !== "custom" && p.imap.host && p.imap.host === host) return key;
    }
    if (/imap\.(163|126)\.com$|imap\.yeah\.net$/.test(host)) return "netease";
    if (/imap\.zoho\./.test(host)) return "zoho";
    if (/imap\.gmx\./.test(host)) return "gmx";
    if (/imap\.yandex\./.test(host)) return "yandex";
    return null;
  },

  get(key) {
    return MH_PROVIDERS[key] || MH_PROVIDERS.custom;
  },
};
