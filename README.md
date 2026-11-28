# MailHub – all your inboxes in Firefox

MailHub checks **Gmail, Outlook/Hotmail, Microsoft 365, Yahoo, AOL, iCloud, Zoho, Fastmail, Proton Mail,
GMX, WEB.DE, Yandex, Mail.ru, QQ, 163/126, Naver, Daum** and **any IMAP mailbox** (including your own domain)
and shows every new email in one place.

- ⚡ **Instant notifications** (IMAP IDLE push), plus a regular check as backup
- 📬 **Dashboard** with all unread mail, grouped by account and folder
- 📖 **Reading pane** – read the whole email without opening webmail (remote images & trackers blocked by default)
- ✓ ⬇ 🗑 ⚠ **Mark read, archive, delete, spam** – one email or many at once, from the dashboard or the popup
- 🔊 **Read aloud**, ⌨ **keyboard shortcuts** (j/k, e, #, !, r, /, c, ?)
- 🔎 **Auto-detects server settings** for almost any address (Thunderbird provider database, provider autoconfig, MX lookup)
- 🗂 Each mailbox opens in its **own container tab** – stay signed in to several Gmail/Outlook accounts at once
- 🌙 Quiet hours, sounds, per-account pause/mute, badge options, settings backup (never includes passwords)
- 🌍 English, Română, Español, Français, Deutsch (more welcome – see `tools/translations.py`)
- 🔒 No servers: mail goes only between your computer and your providers. Passwords live in Windows Credential Manager,
  macOS Keychain or the Linux keyring.

## How it works

```
Firefox add-on  ── native messaging ──►  MailHub helper (small program on your computer) ──IMAP/TLS──► your mail providers
```

Firefox doesn't allow add-ons to open mail (IMAP) connections, so a small helper program does that part.
Users install it once by downloading it from the Releases page and opening it.

## Repository layout

| Folder | What |
|---|---|
| `extension/` | The Firefox add-on (HTML/CSS/JS, no build step) |
| `helper/mailhub_helper.py` | The helper (Python standard library only) |
| `tools/translations.py` | All interface texts in all languages → run `python tools/build_locales.py` |
| `tools/smoke_test.py` | Checks a built helper answers like Firefox expects |
| `.github/workflows/release.yml` | Builds the helper for Windows/macOS/Linux and publishes a Release |
| `store/` | Texts for the addons.mozilla.org listing |

## Publishing checklist (one time)

1. **Create the GitHub repository** `mailhub` and upload these files.
2. Edit `extension/lib/config.js`: put your GitHub name in both URLs.
3. *(Optional, for Outlook/Hotmail)* register one Microsoft app (see the Outlook section on the Accounts page) and put its
   Application (client) ID in `MS_CLIENT_ID`. Then users never see that step. Choose
   “Any organizational directory and personal Microsoft accounts” and the redirect URI `http://localhost`
   (Public client/native). Users will see “unverified” on Microsoft's consent page until you complete Microsoft
   publisher verification.
4. **Make a release**: on GitHub → *Releases* → *Draft a new release* → tag `v2.0.0` → *Publish*.
   The workflow builds `mailhub-helper-windows.exe`, the macOS zips, the Linux program and `mailhub-2.0.0.xpi`
   and attaches them to the release (≈10 minutes; watch the *Actions* tab).
5. **Submit to Mozilla**: upload the `.xpi` at addons.mozilla.org → *Submit a New Add-on* → **On this site**.
   Use the texts in `store/`, add screenshots, set the privacy policy from `PRIVACY.md`.
   In the reviewer notes, explain that the add-on uses native messaging with the open-source helper in this repository.

## Developing

- Load the add-on: Firefox → `about:debugging` → *This Firefox* → *Load Temporary Add-on* → `extension/manifest.json`
- Install the helper from source: `python helper/mailhub_helper.py --install` (any OS, Python 3.9+)
- After changing texts: `python tools/build_locales.py`

## Notes

- **Gmail** works with app passwords (personal accounts). Google Workspace accounts that block app passwords would need
  Google OAuth, which requires Google's paid security assessment for public apps.
- **Firefox from Snap/Flatpak** (some Linux distributions) can't start native helpers.
- The helper is unsigned: Windows SmartScreen and macOS Gatekeeper show a warning the first time. A code-signing
  certificate removes this.
