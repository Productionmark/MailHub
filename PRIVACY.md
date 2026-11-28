# MailHub privacy policy

**Short version: MailHub does not collect, store or send any of your data to its developer or to anyone else.**

## What MailHub does with your data

- **Email**: MailHub (the Firefox add-on together with the MailHub helper program on your computer) connects directly
  from your computer to the mail servers of the accounts *you* add (for example Gmail, Outlook or your own domain),
  using encrypted connections. It reads the headers and a short preview of unread emails, and the full content of an
  email only when you open it in MailHub. Nothing is copied anywhere else.
- **Passwords and sign-in tokens** are stored only on your computer, in your operating system's password store
  (Windows Credential Manager, macOS Keychain or the Linux keyring; on Linux systems without a keyring, in a file only
  your user account can read). They are never stored in Firefox and never sent to anyone except your mail provider.
- **Settings and the list of unread emails** are stored locally in Firefox's extension storage on your computer.
- **Finding server settings**: when you add an address MailHub doesn't recognise, the helper asks Thunderbird's public
  provider database (autoconfig.thunderbird.net), your provider's own autoconfig address, and a public DNS service
  (dns.google or cloudflare-dns.com) for the domain part of the address only (e.g. `example.com`), never your full
  address or password.
- **Microsoft accounts**: signing in happens on Microsoft's own web page; the helper receives a token from Microsoft
  and keeps it in your system's password store.
- **Remote images** in emails are blocked by default because they can tell senders when you read a message.
  You can show them per email or allow them in Settings.

## What MailHub does not do

- No analytics, tracking, advertising or telemetry.
- No MailHub servers – there is nothing to send your data to.
- No sharing or selling of data.

## Removing your data

Remove an account in MailHub to delete its saved password. Uninstall the add-on to delete its settings, and run the
helper's uninstall (`mailhub-helper --uninstall`) to remove the helper.

Questions: open an issue on the project's GitHub page.
