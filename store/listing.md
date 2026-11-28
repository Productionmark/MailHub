# addons.mozilla.org listing texts

## English

**Name:** MailHub – All Your Inboxes

**Summary (max 250 characters):**
Gmail, Outlook, Yahoo, iCloud and any IMAP mailbox in one place. Instant notifications; read, archive, delete or mark as spam without opening each webmail. Private: no servers, passwords stay on your computer.

**Description:**
MailHub brings all your email accounts together in Firefox.

★ Works with Gmail, Outlook/Hotmail, Microsoft 365, Yahoo, AOL, iCloud, Zoho, Fastmail, Proton Mail (Bridge), GMX, WEB.DE, Yandex, Mail.ru, QQ, 163/126, Naver, Daum – and any IMAP mailbox, including your own domain. Type your address and MailHub finds the settings for you.

★ Instant notifications the moment new mail arrives, with sound and quiet hours.
★ One dashboard for every unread email, grouped by account and folder.
★ Read the full email right in MailHub – remote images and tracking pixels are blocked by default.
★ Mark read, archive, delete or mark as spam – one email or many at once – from the dashboard or the toolbar popup.
★ Read emails aloud, keyboard shortcuts, compose from any account.
★ Each mailbox opens in its own container tab, so you can stay signed in to several Gmail or Outlook accounts at once.
★ Available in English, Romanian, Spanish, French and German.

PRIVACY FIRST
MailHub has no servers. Your mail travels only between your computer and your own mail providers. Passwords are kept in your system's password store (Windows Credential Manager, macOS Keychain, Linux keyring) – never in Firefox.

ONE-TIME SETUP
Firefox doesn't allow add-ons to connect to mail servers, so MailHub uses a small free, open-source helper program. After installing the add-on, MailHub shows a download button for your system (Windows, macOS, Linux). Open it once – done.

Gmail, Yahoo, iCloud and some others require an "app password" for mail apps; MailHub shows you exactly where to create it.

**Categories:** Alerts & Updates; Social & Communication
**Tags:** email, gmail, outlook, notifier, imap, mail checker

## Română

**Rezumat:**
Gmail, Outlook, Yahoo, iCloud și orice căsuță IMAP într-un singur loc. Notificări instant; citește, arhivează, șterge sau marchează spam fără să deschizi fiecare webmail. Privat: fără servere, parolele rămân pe calculatorul tău.

**Descriere:**
MailHub aduce toate conturile tale de email împreună în Firefox.

★ Funcționează cu Gmail, Outlook/Hotmail, Microsoft 365, Yahoo, AOL, iCloud, Zoho, Fastmail, Proton Mail (Bridge), GMX, WEB.DE, Yandex, Mail.ru, QQ, 163/126, Naver, Daum – și orice căsuță IMAP, inclusiv pe domeniul tău. Scrie adresa și MailHub găsește singur setările.

★ Notificări instant când sosește un email nou, cu sunet și ore de liniște.
★ Un singur panou pentru toate emailurile necitite, pe conturi și dosare.
★ Citește emailul complet direct în MailHub – imaginile externe și pixelii de urmărire sunt blocați implicit.
★ Marchează citit, arhivează, șterge sau marchează spam – unul sau mai multe deodată – din panou sau din fereastra din bara de unelte.
★ Citire cu voce tare, scurtături de tastatură, scrie de pe orice cont.
★ Fiecare căsuță se deschide în propriul container, ca să rămâi conectat la mai multe conturi Gmail sau Outlook deodată.

ÎNTÂI CONFIDENȚIALITATEA
MailHub nu are servere. Emailurile circulă doar între calculatorul tău și furnizorii tăi. Parolele sunt păstrate în depozitul de parole al sistemului – niciodată în Firefox.

CONFIGURARE O SINGURĂ DATĂ
Firefox nu permite suplimentelor să se conecteze la serverele de email, așa că MailHub folosește un mic program ajutător gratuit și open-source. După instalare, MailHub îți arată butonul de descărcare pentru sistemul tău. Deschide-l o dată – gata.

## Notes for Mozilla reviewers

This add-on uses `nativeMessaging` to talk to its open-source companion program (`helper/mailhub_helper.py` in the
public GitHub repository, built by the included GitHub Actions workflow). The helper connects only to the user's own
IMAP servers, Microsoft's sign-in endpoints (for Outlook OAuth), Thunderbird's ISPDB and public DNS-over-HTTPS (domain
name only) for settings detection. No data is sent to the developer. Email HTML is shown in a sandboxed iframe without
scripts and with a Content-Security-Policy that blocks remote content unless the user allows it.
