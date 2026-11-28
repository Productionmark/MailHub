#!/usr/bin/env python3
"""
MailHub helper - the small program that lets the MailHub Firefox add-on talk to
your mail servers.

Firefox add-ons are not allowed to open IMAP connections themselves, so the
add-on asks this helper (through Firefox "native messaging") to:
  * check each mailbox for unread messages,
  * mark messages read, move them to Trash or to Spam,
  * keep your passwords / sign-in tokens safe in the system password store
    (Windows Credential Manager, macOS Keychain or the Linux keyring).

Nothing is sent anywhere except to your own mail providers.

Usage:
  Double-click the ready-made program (mailhub-helper) to install it, or:
  python mailhub_helper.py --install     install for Firefox (current user)
  python mailhub_helper.py --uninstall   remove it again
  (Firefox starts it automatically after that - you never run it by hand.)

Works on Windows, macOS and Linux.
"""
import base64
import email
import hashlib
import html
import imaplib
import json
import os
import quopri
import re
import secrets
import shutil
import socket
import ssl
import struct
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import webbrowser
from email.header import decode_header, make_header
from email.utils import parseaddr, parsedate_to_datetime
from http.server import BaseHTTPRequestHandler, HTTPServer

VERSION = "2.0.0"
HOST_NAME = "mailhub_helper"
EXTENSION_ID = "mailhub@marksteiner.ca"
SERVICE = "MailHub"
NET_TIMEOUT = 30
MAX_PER_FOLDER = 50
MAX_PER_ACCOUNT = 300
SIGNIN_TIMEOUT = 300

MS_AUTH = "https://login.microsoftonline.com/{tenant}/oauth2/v2.0"
MS_SCOPE = "https://outlook.office.com/IMAP.AccessAsUser.All offline_access"


class HelperError(Exception):
    def __init__(self, code, message):
        super().__init__(message)
        self.code = code
        self.message = message


# =============================================================================
# Secret storage: Windows Credential Manager (other systems: a private file,
# only used for testing).
# =============================================================================
if sys.platform == "win32":
    import ctypes
    from ctypes import wintypes

    _CRED_TYPE_GENERIC = 1
    _CRED_PERSIST_LOCAL_MACHINE = 2
    _CHUNK = 2000  # Credential Manager blobs are limited to 2560 bytes

    class _CREDENTIAL(ctypes.Structure):
        _fields_ = [
            ("Flags", wintypes.DWORD),
            ("Type", wintypes.DWORD),
            ("TargetName", wintypes.LPWSTR),
            ("Comment", wintypes.LPWSTR),
            ("LastWritten", wintypes.FILETIME),
            ("CredentialBlobSize", wintypes.DWORD),
            ("CredentialBlob", ctypes.POINTER(ctypes.c_ubyte)),
            ("Persist", wintypes.DWORD),
            ("AttributeCount", wintypes.DWORD),
            ("Attributes", ctypes.c_void_p),
            ("TargetAlias", wintypes.LPWSTR),
            ("UserName", wintypes.LPWSTR),
        ]

    _PCRED = ctypes.POINTER(_CREDENTIAL)
    _adv = ctypes.WinDLL("advapi32", use_last_error=True)
    _adv.CredWriteW.argtypes = [_PCRED, wintypes.DWORD]
    _adv.CredWriteW.restype = wintypes.BOOL
    _adv.CredReadW.argtypes = [wintypes.LPCWSTR, wintypes.DWORD, wintypes.DWORD, ctypes.POINTER(_PCRED)]
    _adv.CredReadW.restype = wintypes.BOOL
    _adv.CredDeleteW.argtypes = [wintypes.LPCWSTR, wintypes.DWORD, wintypes.DWORD]
    _adv.CredDeleteW.restype = wintypes.BOOL
    _adv.CredFree.argtypes = [ctypes.c_void_p]

    def _cred_write(target, data: bytes):
        buf = (ctypes.c_ubyte * len(data)).from_buffer_copy(data) if data else None
        cred = _CREDENTIAL()
        cred.Type = _CRED_TYPE_GENERIC
        cred.TargetName = target
        cred.CredentialBlobSize = len(data)
        cred.CredentialBlob = ctypes.cast(buf, ctypes.POINTER(ctypes.c_ubyte)) if buf else None
        cred.Persist = _CRED_PERSIST_LOCAL_MACHINE
        cred.UserName = SERVICE
        if not _adv.CredWriteW(ctypes.byref(cred), 0):
            raise HelperError("SECRET_STORE", "Could not save to Windows Credential Manager (error %d)" % ctypes.get_last_error())

    def _cred_read(target):
        p = _PCRED()
        if not _adv.CredReadW(target, _CRED_TYPE_GENERIC, 0, ctypes.byref(p)):
            return None
        try:
            c = p.contents
            return ctypes.string_at(c.CredentialBlob, c.CredentialBlobSize) if c.CredentialBlobSize else b""
        finally:
            _adv.CredFree(p)

    def _cred_delete(target):
        _adv.CredDeleteW(target, _CRED_TYPE_GENERIC, 0)

    def secret_set(account_id, value):
        secret_delete(account_id)
        data = value.encode("utf-8")
        chunks = [data[i:i + _CHUNK] for i in range(0, len(data), _CHUNK)] or [b""]
        for n, ch in enumerate(chunks):
            _cred_write("%s:%s#%d" % (SERVICE, account_id, n), ch)
        _cred_write("%s:%s" % (SERVICE, account_id), str(len(chunks)).encode())

    def secret_get(account_id):
        head = _cred_read("%s:%s" % (SERVICE, account_id))
        if head is None:
            return None
        try:
            count = int(head.decode())
        except ValueError:
            return None
        parts = []
        for n in range(count):
            ch = _cred_read("%s:%s#%d" % (SERVICE, account_id, n))
            if ch is None:
                return None
            parts.append(ch)
        return b"".join(parts).decode("utf-8")

    def secret_delete(account_id):
        head = _cred_read("%s:%s" % (SERVICE, account_id))
        if head is not None:
            try:
                count = int(head.decode())
            except ValueError:
                count = 0
            for n in range(count):
                _cred_delete("%s:%s#%d" % (SERVICE, account_id, n))
            _cred_delete("%s:%s" % (SERVICE, account_id))

else:
    # macOS: the login Keychain.  Linux: the desktop keyring (libsecret's
    # secret-tool).  If neither is available, a private file only you can read.
    import subprocess

    _STORE = os.path.join(os.path.expanduser("~"), ".config", "mailhub", "secrets.json")

    def _have(cmd):
        return shutil.which(cmd) is not None

    def _file_load():
        try:
            with open(_STORE, "r", encoding="utf-8") as f:
                return json.load(f)
        except (OSError, ValueError):
            return {}

    def _file_save(d):
        os.makedirs(os.path.dirname(_STORE), exist_ok=True)
        fd = os.open(_STORE, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            json.dump(d, f)

    def _run(args, stdin=None):
        try:
            p = subprocess.run(args, input=stdin, capture_output=True, timeout=20)
            return p.returncode, p.stdout
        except (OSError, subprocess.SubprocessError):
            return 1, b""

    def _backend():
        if sys.platform == "darwin" and _have("security"):
            return "keychain"
        if sys.platform.startswith("linux") and _have("secret-tool") and os.environ.get("DBUS_SESSION_BUS_ADDRESS"):
            return "libsecret"
        return "file"

    def secret_set(account_id, value):
        b = _backend()
        if b == "keychain":
            rc, _ = _run(["security", "add-generic-password", "-U", "-s", SERVICE, "-a", account_id, "-w", value])
            if rc == 0:
                return
        elif b == "libsecret":
            rc, _ = _run(["secret-tool", "store", "--label=MailHub " + account_id, "service", SERVICE, "account", account_id],
                         stdin=value.encode("utf-8"))
            if rc == 0:
                return
        d = _file_load()
        d[account_id] = value
        _file_save(d)

    def secret_get(account_id):
        b = _backend()
        if b == "keychain":
            rc, out = _run(["security", "find-generic-password", "-s", SERVICE, "-a", account_id, "-w"])
            if rc == 0:
                return out.decode("utf-8").rstrip("\n")
        elif b == "libsecret":
            rc, out = _run(["secret-tool", "lookup", "service", SERVICE, "account", account_id])
            if rc == 0 and out:
                return out.decode("utf-8")
        return _file_load().get(account_id)

    def secret_delete(account_id):
        b = _backend()
        if b == "keychain":
            _run(["security", "delete-generic-password", "-s", SERVICE, "-a", account_id])
        elif b == "libsecret":
            _run(["secret-tool", "clear", "service", SERVICE, "account", account_id])
        d = _file_load()
        if account_id in d:
            d.pop(account_id)
            _file_save(d)


# =============================================================================
# Small text helpers
# =============================================================================
def decode_utf7(s):
    """IMAP folder names use 'modified UTF-7' (RFC 3501). Turn them into text."""
    out, i = [], 0
    while i < len(s):
        c = s[i]
        if c == "&":
            j = s.find("-", i)
            if j == -1:
                out.append(s[i:])
                break
            if j == i + 1:
                out.append("&")
            else:
                b64 = s[i + 1:j].replace(",", "/")
                b64 += "=" * (-len(b64) % 4)
                try:
                    out.append(base64.b64decode(b64).decode("utf-16-be"))
                except Exception:
                    out.append(s[i:j + 1])
            i = j + 1
        else:
            out.append(c)
            i += 1
    return "".join(out)


def dec_header(value):
    if not value:
        return ""
    try:
        return str(make_header(decode_header(value))).strip()
    except Exception:
        return str(value).strip()


def imap_quote(name):
    return '"' + name.replace("\\", "\\\\").replace('"', '\\"') + '"'


def _decode_payload(raw: bytes, cte: str, charset: str) -> str:
    cte = (cte or "").lower()
    if cte == "base64":
        b = re.sub(rb"[^A-Za-z0-9+/=]", b"", raw)
        b = b[: len(b) - (len(b) % 4)]
        try:
            raw = base64.b64decode(b)
        except Exception:
            raw = b""
    elif cte == "quoted-printable":
        raw = quopri.decodestring(raw)
    try:
        return raw.decode(charset or "utf-8", "replace")
    except LookupError:
        return raw.decode("utf-8", "replace")


def _strip_html(t):
    t = re.sub(r"(?is)<(script|style|head)[^>]*>.*?</\1>", " ", t)
    t = re.sub(r"(?s)<[^>]+>", " ", t)
    return html.unescape(t)


def make_snippet(header_bytes: bytes, text_bytes: bytes, limit=220) -> str:
    """Best-effort preview text from the headers + the first few KB of the body."""
    if not text_bytes:
        return ""
    try:
        full = header_bytes.rstrip(b"\r\n") + b"\r\n\r\n" + text_bytes
        msg = email.message_from_bytes(full)
        plain = html_part = None
        for part in msg.walk():
            if part.is_multipart():
                continue
            ctype = part.get_content_type()
            if ctype not in ("text/plain", "text/html"):
                continue
            payload = part.get_payload(decode=False)
            if isinstance(payload, str):
                payload = payload.encode("latin-1", "replace")
            text = _decode_payload(payload or b"", part.get("Content-Transfer-Encoding", ""), part.get_content_charset())
            if ctype == "text/plain" and plain is None:
                plain = text
            elif ctype == "text/html" and html_part is None:
                html_part = _strip_html(text)
            if plain:
                break
        text = plain if plain and plain.strip() else (html_part or "")
        text = re.sub(r"\s+", " ", text).strip()
        return text[:limit]
    except Exception:
        return ""


# =============================================================================
# IMAP
# =============================================================================
LIST_RE = re.compile(rb'^\((?P<flags>[^)]*)\)\s+(?P<delim>"(?:[^"\\]|\\.)*"|NIL)\s*(?P<name>.*)$', re.I)


def parse_list(data):
    folders = []
    for item in data or []:
        if item is None:
            continue
        if isinstance(item, tuple):          # name sent as a literal
            m = LIST_RE.match(item[0].strip())
            name = item[1].decode("utf-8", "replace") if m else None
        else:
            m = LIST_RE.match(item.strip())
            name = m.group("name").decode("utf-8", "replace") if m else None
        if not m or name is None:
            continue
        name = name.strip()
        if len(name) >= 2 and name[0] == '"' and name[-1] == '"':
            name = name[1:-1].replace('\\"', '"').replace("\\\\", "\\")
        flags = m.group("flags").decode("ascii", "replace").lower().split()
        delim = m.group("delim").decode("ascii", "replace").strip('"')
        folders.append({"name": name, "flags": flags, "display": decode_utf7(name), "delim": delim})
    for f in folders:
        f["role"] = folder_role(f)
    return folders


_ROLE_FLAGS = [
    ("\\trash", "trash"), ("\\junk", "junk"), ("\\sent", "sent"), ("\\drafts", "drafts"),
    ("\\all", "all"), ("\\flagged", "flagged"), ("\\important", "important"), ("\\archive", "archive"),
]
_ROLE_NAMES = {
    "trash": {"trash", "deleted items", "deleted messages", "deleted", "bin", "coș de gunoi", "cos de gunoi", "gunoi", "elemente șterse", "elemente sterse"},
    "junk": {"spam", "junk", "junk e-mail", "junk email", "bulk", "bulk mail", "nedorite", "e-mail nedorit"},
    "sent": {"sent", "sent items", "sent mail", "sent messages", "trimise", "elemente trimise", "mesaje trimise"},
    "drafts": {"drafts", "draft", "ciorne"},
    "all": {"all mail", "toate mesajele"},
}


def folder_role(f):
    fl = set(f["flags"])
    if "\\noselect" in fl or "\\nonexistent" in fl:
        return "noselect"
    if f["name"].upper() == "INBOX":
        return "inbox"
    for flag, role in _ROLE_FLAGS:
        if flag in fl:
            return role
    leaf = f["display"]
    if f.get("delim"):
        leaf = leaf.split(f["delim"])[-1]
    leaf = leaf.strip().lower()
    for role, names in _ROLE_NAMES.items():
        if leaf in names:
            return role
    return "other"


def ms_access_token(acc):
    client_id = acc.get("msClientId")
    if not client_id:
        raise HelperError("NO_CLIENT_ID", "Add your Microsoft app (client) ID in MailHub settings first.")
    rt = secret_get(acc["id"])
    if not rt:
        raise HelperError("NEEDS_SIGNIN", "Sign in with Microsoft for this account.")
    tenant = acc.get("msTenant") or "consumers"
    resp = _post_form(MS_AUTH.format(tenant=tenant) + "/token", {
        "client_id": client_id,
        "grant_type": "refresh_token",
        "refresh_token": rt,
        "scope": MS_SCOPE,
    })
    if "access_token" not in resp:
        raise HelperError("NEEDS_SIGNIN", "Microsoft sign-in expired: " + resp.get("error_description", resp.get("error", "unknown error")).split("\r")[0])
    if resp.get("refresh_token"):
        secret_set(acc["id"], resp["refresh_token"])
    return resp["access_token"]


def connect(acc):
    host = acc.get("imapHost")
    port = int(acc.get("imapPort") or 993)
    security = (acc.get("security") or ("starttls" if port == 143 else "ssl")).lower()
    if not host:
        raise HelperError("CONFIG", "IMAP server is missing for this account.")
    ctx = ssl.create_default_context()
    if host in ("127.0.0.1", "localhost", "::1"):
        # e.g. Proton Mail Bridge runs on this computer with its own certificate
        ctx.check_hostname = False
        ctx.verify_mode = ssl.CERT_NONE
    try:
        if security == "starttls":
            M = imaplib.IMAP4(host, port, timeout=NET_TIMEOUT)
            M.starttls(ssl_context=ctx)
        else:
            M = imaplib.IMAP4_SSL(host, port, ssl_context=ctx, timeout=NET_TIMEOUT)
    except ssl.SSLCertVerificationError as e:
        raise HelperError("TLS", "The server's security certificate is not valid for %s (%s)." % (host, e.verify_message))
    except (socket.gaierror, socket.timeout, OSError, imaplib.IMAP4.error) as e:
        raise HelperError("NETWORK", "Can't reach %s:%s (%s)" % (host, port, e))
    user = acc.get("username") or acc.get("email")
    try:
        if acc.get("auth") == "oauth2" or acc.get("provider") == "outlook":
            token = ms_access_token(acc)
            auth = "user=%s\x01auth=Bearer %s\x01\x01" % (user, token)
            M.authenticate("XOAUTH2", lambda _: auth.encode())
        else:
            pw = secret_get(acc["id"])
            if not pw:
                raise HelperError("NO_SECRET", "No password saved for this account. Edit it and enter the password again.")
            try:
                pw.encode("ascii")
                M.login(user, pw)
            except UnicodeEncodeError:
                M.authenticate("PLAIN", lambda _: ("\0%s\0%s" % (user, pw)).encode("utf-8"))
    except imaplib.IMAP4.error as e:
        try:
            M.shutdown()
        except Exception:
            pass
        msg = str(e).strip("b'\"")
        hint = APP_PASSWORD_HINTS.get(acc.get("provider"), "")
        raise HelperError("AUTH", "Login failed: %s.%s" % (msg, (" " + hint) if hint else ""))
    if re.search(r"(^|\.)(163|126)\.com$|(^|\.)yeah\.net$", host):
        # NetEase (163/126) refuses mail apps that don't introduce themselves (RFC 2971 ID)
        try:
            imaplib.Commands.setdefault("ID", ("AUTH", "SELECTED"))
            M._simple_command("ID", '("name" "MailHub" "version" "%s" "vendor" "MailHub")' % VERSION)
        except Exception:
            pass
    return M


APP_PASSWORD_HINTS = {
    "gmail": "Gmail needs an app password, not your normal password.",
    "yahoo": "Yahoo needs an app password, not your normal password.",
    "aol": "AOL needs an app password, not your normal password.",
    "icloud": "iCloud needs an app-specific password (appleid.apple.com).",
    "yandex": "Yandex needs an app password and IMAP turned on in Mail settings.",
    "mailru": "Mail.ru needs a password for external apps.",
    "qq": "QQ Mail needs IMAP turned on and an authorization code instead of your password.",
    "netease": "163/126 Mail needs IMAP turned on and an authorization code instead of your password.",
    "gmx": "Turn on POP3/IMAP access in GMX settings first.",
    "webde": "Turn on POP3/IMAP access in WEB.DE settings first.",
    "zoho": "Zoho may need IMAP turned on and an app-specific password.",
    "fastmail": "Fastmail needs an app password.",
    "naver": "Turn on IMAP in Naver Mail settings (and use an app password if you use 2-step verification).",
    "daum": "Turn on IMAP in Daum Mail settings.",
}


def _fetch_parse(data):
    """Turn a UID FETCH response into [{uid, header, text, internaldate}]."""
    msgs, cur = [], None
    start_re = re.compile(rb"^\d+ \(")
    for item in data or []:
        if item is None:
            continue
        prefix = item[0] if isinstance(item, tuple) else item
        if isinstance(item, tuple) and start_re.match(prefix):
            if cur:
                msgs.append(cur)
            cur = {"uid": None, "header": b"", "text": b"", "internaldate": None}
        if cur is None:
            continue
        m = re.search(rb"UID (\d+)", prefix)
        if m and cur["uid"] is None:
            cur["uid"] = m.group(1).decode()
        m = re.search(rb'INTERNALDATE "([^"]+)"', prefix)
        if m:
            cur["internaldate"] = m.group(1).decode()
        if isinstance(item, tuple):
            last_literal = prefix.rsplit(b"BODY[", 1)[-1].upper() if b"BODY[" in prefix.upper() else b""
            if last_literal.startswith(b"HEADER"):
                cur["header"] = item[1]
            elif last_literal.startswith(b"TEXT"):
                cur["text"] = item[1]
    if cur:
        msgs.append(cur)
    return [m for m in msgs if m["uid"]]


def _iso_date(hdr, internaldate):
    try:
        d = parsedate_to_datetime(hdr.get("Date"))
        if d is not None:
            return d.isoformat()
    except Exception:
        pass
    if internaldate:
        try:
            t = imaplib.Internaldate2tuple(('INTERNALDATE "%s"' % internaldate).encode())
            if t:
                return time.strftime("%Y-%m-%dT%H:%M:%S", t)
        except Exception:
            pass
    return None


def fetch_unread(acc, include_spam=False):
    M = connect(acc)
    try:
        typ, data = M.list()
        folders = parse_list(data)
        scan_roles = {"inbox", "other", "archive"} | ({"junk"} if include_spam else set())
        scan = sorted((f for f in folders if f["role"] in scan_roles), key=lambda f: (f["role"] != "inbox", f["display"].lower()))
        out_folders, messages, seen_ids, truncated = [], [], set(), False
        for f in scan:
            try:
                typ, sel = M.select(imap_quote(f["name"]), readonly=True)
                if typ != "OK":
                    continue
                uidv = (M.untagged_responses.get("UIDVALIDITY") or [b"0"])[-1]
                uidv = uidv.decode() if isinstance(uidv, bytes) else str(uidv)
                typ, sdata = M.uid("SEARCH", None, "UNSEEN")
                uids = sdata[0].split() if typ == "OK" and sdata and sdata[0] else []
                out_folders.append({"name": f["name"], "display": f["display"], "role": f["role"], "unread": len(uids)})
                if not uids:
                    continue
                if len(uids) > MAX_PER_FOLDER:
                    truncated = True
                take = uids[-MAX_PER_FOLDER:]
                typ, fdata = M.uid(
                    "FETCH", b",".join(take).decode(),
                    "(UID INTERNALDATE BODY.PEEK[HEADER.FIELDS (FROM TO SUBJECT DATE MESSAGE-ID CONTENT-TYPE CONTENT-TRANSFER-ENCODING)] BODY.PEEK[TEXT]<0.4096>)",
                )
                if typ != "OK":
                    continue
                for raw in _fetch_parse(fdata):
                    hdr = email.message_from_bytes(raw["header"] or b"")
                    mid = (hdr.get("Message-ID") or "").strip()
                    if mid and mid in seen_ids:   # Gmail shows one mail in several labels
                        continue
                    if mid:
                        seen_ids.add(mid)
                    name, addr = parseaddr(dec_header(hdr.get("From", "")))
                    messages.append({
                        "folder": f["name"],
                        "folderDisplay": f["display"],
                        "folderRole": f["role"],
                        "uid": raw["uid"],
                        "uidValidity": uidv,
                        "messageId": mid,
                        "fromName": name or addr,
                        "fromEmail": addr,
                        "subject": dec_header(hdr.get("Subject", "")) or "(no subject)",
                        "date": _iso_date(hdr, raw["internaldate"]),
                        "snippet": make_snippet(raw["header"] or b"", raw["text"] or b""),
                    })
            except imaplib.IMAP4.error:
                continue
        messages.sort(key=lambda m: m["date"] or "", reverse=True)
        if len(messages) > MAX_PER_ACCOUNT:
            messages, truncated = messages[:MAX_PER_ACCOUNT], True
        return {"ok": True, "folders": out_folders, "messages": messages, "truncated": truncated}
    finally:
        try:
            M.logout()
        except Exception:
            pass


def act(acc, op, items):
    if op not in ("seen", "unseen", "trash", "spam", "archive"):
        raise HelperError("BAD_REQUEST", "Unknown action " + str(op))
    M = connect(acc)
    try:
        typ, data = M.list()
        folders = parse_list(data)
        caps = {c.upper() for c in (M.capabilities or ())}
        target = None
        if op == "trash":
            target = next((f for f in folders if f["role"] == "trash"), None)
        elif op == "spam":
            target = next((f for f in folders if f["role"] == "junk"), None)
            if not target:
                raise HelperError("NO_JUNK", "This mailbox has no Spam/Junk folder.")
        elif op == "archive":
            target = next((f for f in folders if f["role"] == "archive"), None)
            if not target and any(f["name"].upper().startswith("[GMAIL]") or f["name"].upper().startswith("[GOOGLE MAIL]") for f in folders):
                target = next((f for f in folders if f["role"] == "all"), None)   # Gmail: archive = All Mail
            if not target:
                sep = next((f["delim"] for f in folders if f.get("delim")), "/")
                inbox_child = any(f["name"].upper().startswith("INBOX" + sep) for f in folders)
                name = ("INBOX" + sep + "Archive") if inbox_child else "Archive"
                M.create(imap_quote(name))
                target = {"name": name, "role": "archive"}
        groups = {}
        for it in items:
            groups.setdefault(it["folder"], []).append(str(it["uid"]))
        done = 0
        for folder, uids in groups.items():
            typ, _ = M.select(imap_quote(folder))
            if typ != "OK":
                continue
            uidset = ",".join(uids)
            if op == "seen":
                M.uid("STORE", uidset, "+FLAGS.SILENT", r"(\Seen)")
            elif op == "unseen":
                M.uid("STORE", uidset, "-FLAGS.SILENT", r"(\Seen)")
            elif target and target["name"] != folder:
                if op == "spam":
                    M.uid("STORE", uidset, "+FLAGS.SILENT", r"(\Seen)")
                if "MOVE" in caps:
                    typ, _ = M.uid("MOVE", uidset, imap_quote(target["name"]))
                    if typ != "OK":
                        raise HelperError("SERVER", "The server refused to move the message.")
                else:
                    typ, _ = M.uid("COPY", uidset, imap_quote(target["name"]))
                    if typ != "OK":
                        raise HelperError("SERVER", "The server refused to copy the message.")
                    M.uid("STORE", uidset, "+FLAGS.SILENT", r"(\Deleted)")
                    if "UIDPLUS" in caps:
                        M.uid("EXPUNGE", uidset)
                    else:
                        M.expunge()
            else:   # no Trash folder, or already in it: delete for good
                M.uid("STORE", uidset, "+FLAGS.SILENT", r"(\Deleted)")
                if "UIDPLUS" in caps:
                    M.uid("EXPUNGE", uidset)
                else:
                    M.expunge()
            done += len(uids)
        return {"ok": True, "done": done}
    finally:
        try:
            M.logout()
        except Exception:
            pass


# =============================================================================
# Microsoft (Outlook / Hotmail) sign-in, with PKCE and a local redirect page
# =============================================================================
def _post_form(url, fields):
    req = urllib.request.Request(url, data=urllib.parse.urlencode(fields).encode(),
                                 headers={"Content-Type": "application/x-www-form-urlencoded"})
    try:
        with urllib.request.urlopen(req, timeout=NET_TIMEOUT) as r:
            return json.loads(r.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        try:
            return json.loads(e.read().decode("utf-8"))
        except Exception:
            return {"error": "http_%d" % e.code}
    except urllib.error.URLError as e:
        raise HelperError("NETWORK", "Can't reach Microsoft: %s" % e.reason)


_DONE_PAGE = """<!doctype html><meta charset=utf-8><title>MailHub</title>
<body style="font:16px system-ui;text-align:center;padding:60px;color:#1f2937">
<h2>%s</h2><p>%s</p></body>"""


def ms_signin(acc):
    client_id = acc.get("msClientId")
    if not client_id:
        raise HelperError("NO_CLIENT_ID", "Add your Microsoft app (client) ID in MailHub settings first.")
    tenant = acc.get("msTenant") or "consumers"
    verifier = secrets.token_urlsafe(64)
    challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).rstrip(b"=").decode()
    state = secrets.token_urlsafe(16)
    result = {}

    class Handler(BaseHTTPRequestHandler):
        def do_GET(self):
            q = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)
            if q.get("state", [None])[0] != state:
                self.send_response(404)
                self.end_headers()
                return
            result.update({k: v[0] for k, v in q.items()})
            ok = "code" in result
            body = _DONE_PAGE % (
                ("✅ Signed in" if ok else "❌ Sign-in failed"),
                ("You can close this tab and go back to MailHub." if ok else html.escape(result.get("error_description", result.get("error", "")))),
            )
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.end_headers()
            self.wfile.write(body.encode("utf-8"))

        def log_message(self, *args):
            pass

    srv = HTTPServer(("127.0.0.1", 0), Handler)
    srv.timeout = 1
    redirect = "http://localhost:%d/" % srv.server_address[1]
    url = MS_AUTH.format(tenant=tenant) + "/authorize?" + urllib.parse.urlencode({
        "client_id": client_id,
        "response_type": "code",
        "redirect_uri": redirect,
        "scope": MS_SCOPE,
        "state": state,
        "code_challenge": challenge,
        "code_challenge_method": "S256",
        "login_hint": acc.get("email", ""),
        "prompt": "select_account",
    })
    webbrowser.open(url)
    deadline = time.time() + SIGNIN_TIMEOUT
    try:
        while not result and time.time() < deadline:
            srv.handle_request()
    finally:
        srv.server_close()
    if not result:
        raise HelperError("TIMEOUT", "Sign-in was not finished within 5 minutes.")
    if "code" not in result:
        raise HelperError("SIGNIN", result.get("error_description", result.get("error", "Sign-in failed")))
    tok = _post_form(MS_AUTH.format(tenant=tenant) + "/token", {
        "client_id": client_id,
        "grant_type": "authorization_code",
        "code": result["code"],
        "redirect_uri": redirect,
        "code_verifier": verifier,
        "scope": MS_SCOPE,
    })
    if "refresh_token" not in tok:
        raise HelperError("SIGNIN", tok.get("error_description", tok.get("error", "No token received")).split("\r")[0])
    secret_set(acc["id"], tok["refresh_token"])
    return {"ok": True}


# =============================================================================
# Auto-detect server settings for any email address
#   1. Thunderbird's provider database (ISPDB)
#   2. the provider's own autoconfig file
#   3. DNS MX record -> ISPDB for the mail host's domain
#   4. a guess (imap.domain / mail.domain)
# =============================================================================
ISPDB = "https://autoconfig.thunderbird.net/v1.1/"
DOH = ["https://dns.google/resolve?type=MX&name=", "https://cloudflare-dns.com/dns-query?type=MX&name="]


def _http_get(url, timeout=8, accept="*/*"):
    req = urllib.request.Request(url, headers={"Accept": accept, "User-Agent": "MailHub/" + VERSION})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            if r.status != 200:
                return None
            return r.read(512 * 1024)
    except Exception:
        return None


def parse_autoconfig(xml_bytes, email_addr):
    """Read an autoconfig XML file and return the best IMAP server in it."""
    import xml.etree.ElementTree as ET
    try:
        root = ET.fromstring(xml_bytes)
    except ET.ParseError:
        return None
    local, _, domain = email_addr.partition("@")
    prov = root.find("emailProvider")
    if prov is None:
        return None
    best = None
    for srv in prov.findall("incomingServer"):
        if srv.get("type") != "imap":
            continue
        sock = (srv.findtext("socketType") or "").strip().upper()
        if sock not in ("SSL", "STARTTLS"):
            continue
        auths = [a.text.strip() for a in srv.findall("authentication") if a.text]
        user = (srv.findtext("username") or "%EMAILADDRESS%").strip()
        user = user.replace("%EMAILADDRESS%", email_addr).replace("%EMAILLOCALPART%", local).replace("%EMAILDOMAIN%", domain)
        cand = {
            "imapHost": (srv.findtext("hostname") or "").strip().replace("%EMAILDOMAIN%", domain),
            "imapPort": int((srv.findtext("port") or "993").strip()),
            "security": "ssl" if sock == "SSL" else "starttls",
            "username": user,
            "oauth2": "OAuth2" in auths,
        }
        if not cand["imapHost"]:
            continue
        if best is None or (best["security"] != "ssl" and cand["security"] == "ssl"):
            best = cand
    if best:
        best["providerName"] = (prov.findtext("displayName") or "").strip()
    return best


def mx_hosts(domain):
    for base in DOH:
        raw = _http_get(base + urllib.parse.quote(domain), accept="application/dns-json")
        if not raw:
            continue
        try:
            data = json.loads(raw.decode("utf-8"))
        except ValueError:
            continue
        hosts = []
        for ans in data.get("Answer") or []:
            if ans.get("type") == 15:
                parts = str(ans.get("data", "")).split()
                if len(parts) == 2:
                    hosts.append((int(parts[0]), parts[1].rstrip(".").lower()))
        return [h for _, h in sorted(hosts)]
    return []


def base_domain(host):
    labels = host.split(".")
    if len(labels) >= 3 and len(labels[-1]) == 2 and labels[-2] in ("co", "com", "net", "org", "ac", "gov", "edu", "ne", "or"):
        return ".".join(labels[-3:])
    return ".".join(labels[-2:])


def _probe(host, port, security):
    try:
        if security == "ssl":
            with socket.create_connection((host, port), timeout=5) as s:
                with ssl.create_default_context().wrap_socket(s, server_hostname=host) as t:
                    return t.recv(64).startswith(b"* OK")
        M = imaplib.IMAP4(host, port, timeout=5)
        ok = "STARTTLS" in M.capabilities
        M.shutdown()
        return ok
    except Exception:
        return False


def autodetect(email_addr):
    email_addr = email_addr.strip()
    if "@" not in email_addr:
        raise HelperError("BAD_EMAIL", "That doesn't look like an email address.")
    domain = email_addr.rsplit("@", 1)[1].lower()
    tried = []

    raw = _http_get(ISPDB + urllib.parse.quote(domain))
    cfg = parse_autoconfig(raw, email_addr) if raw else None
    if cfg:
        return {"ok": True, "found": True, "source": "ispdb", "config": cfg, "mx": []}
    tried.append("provider database")

    for url in ("https://autoconfig.%s/mail/config-v1.1.xml?emailaddress=%s" % (domain, urllib.parse.quote(email_addr)),
                "https://%s/.well-known/autoconfig/mail/config-v1.1.xml?emailaddress=%s" % (domain, urllib.parse.quote(email_addr))):
        raw = _http_get(url, timeout=6)
        cfg = parse_autoconfig(raw, email_addr) if raw else None
        if cfg:
            return {"ok": True, "found": True, "source": "provider", "config": cfg, "mx": []}
    tried.append("provider autoconfig")

    mx = mx_hosts(domain)
    if mx:
        mx_domain = base_domain(mx[0])
        if mx_domain != domain:
            raw = _http_get(ISPDB + urllib.parse.quote(mx_domain))
            cfg = parse_autoconfig(raw, email_addr) if raw else None
            if cfg:
                return {"ok": True, "found": True, "source": "mx", "config": cfg, "mx": mx}
    tried.append("MX lookup")

    for host in ("imap." + domain, "mail." + domain, mx[0] if mx else None):
        if not host:
            continue
        for port, security in ((993, "ssl"), (143, "starttls")):
            if _probe(host, port, security):
                return {"ok": True, "found": True, "source": "guess", "mx": mx,
                        "config": {"imapHost": host, "imapPort": port, "security": security, "username": email_addr, "oauth2": False, "providerName": ""}}
    return {"ok": True, "found": False, "mx": mx, "tried": tried}


# =============================================================================
# Read one whole email (without marking it as read)
# =============================================================================
MAX_READ_BYTES = 8 * 1024 * 1024
MAX_REPLY_BYTES = 900 * 1024      # Firefox limits one answer to 1 MB


def _addr_list(value):
    from email.utils import getaddresses
    out = []
    for name, addr in getaddresses([dec_header(value)] if value else []):
        if addr or name:
            out.append({"name": name, "email": addr})
    return out


def read_message(acc, folder, uid):
    import email.policy
    M = connect(acc)
    try:
        typ, _ = M.select(imap_quote(folder), readonly=True)
        if typ != "OK":
            raise HelperError("NOT_FOUND", "Folder not found.")
        typ, data = M.uid("FETCH", str(uid), "(RFC822.SIZE)")
        size = 0
        if typ == "OK" and data and data[0]:
            m = re.search(rb"RFC822\.SIZE (\d+)", data[0] if isinstance(data[0], bytes) else data[0][0])
            size = int(m.group(1)) if m else 0
        part = "BODY.PEEK[]" if size <= MAX_READ_BYTES else "BODY.PEEK[]<0.%d>" % MAX_READ_BYTES
        typ, data = M.uid("FETCH", str(uid), "(%s)" % part)
        raw = next((d[1] for d in data or [] if isinstance(d, tuple)), None)
        if typ != "OK" or raw is None:
            raise HelperError("NOT_FOUND", "This email no longer exists (maybe it was moved or deleted).")
    finally:
        try:
            M.logout()
        except Exception:
            pass

    msg = email.message_from_bytes(raw, policy=email.policy.default)
    html_body, text_body, attachments, inline = None, None, [], {}
    for p in msg.walk():
        if p.is_multipart():
            continue
        ctype = p.get_content_type()
        disp = (p.get_content_disposition() or "").lower()
        fname = p.get_filename()
        try:
            if ctype == "text/html" and disp != "attachment" and html_body is None:
                html_body = p.get_content()
                continue
            if ctype == "text/plain" and disp != "attachment" and text_body is None:
                text_body = p.get_content()
                continue
        except Exception:
            payload = p.get_payload(decode=True) or b""
            txt = payload.decode(p.get_content_charset() or "utf-8", "replace")
            if ctype == "text/html" and html_body is None:
                html_body = txt
                continue
            if ctype == "text/plain" and text_body is None:
                text_body = txt
                continue
        cid = (p.get("Content-ID") or "").strip("<> ")
        payload = p.get_payload(decode=True) or b""
        if cid and ctype.startswith("image/") and len(payload) < 400 * 1024:
            inline[cid] = "data:%s;base64,%s" % (ctype, base64.b64encode(payload).decode())
        if fname or disp == "attachment":
            attachments.append({"name": dec_header(fname or "attachment"), "type": ctype, "size": len(payload)})

    if html_body and inline:
        used = 0
        for cid, uri in inline.items():
            if used + len(uri) > 500 * 1024:
                break
            if ("cid:" + cid) in html_body:
                html_body = html_body.replace("cid:" + cid, uri)
                used += len(uri)

    out = {
        "ok": True,
        "subject": dec_header(msg.get("Subject", "")) or "(no subject)",
        "from": _addr_list(msg.get("From")),
        "to": _addr_list(msg.get("To")),
        "cc": _addr_list(msg.get("Cc")),
        "replyTo": _addr_list(msg.get("Reply-To")),
        "date": _iso_date(msg, None),
        "messageId": (msg.get("Message-ID") or "").strip(),
        "html": html_body,
        "text": text_body,
        "attachments": attachments,
        "truncated": size > MAX_READ_BYTES,
    }
    # keep the answer under Firefox's 1 MB limit
    if len(json.dumps(out, ensure_ascii=False).encode("utf-8")) > MAX_REPLY_BYTES:
        out["html"] = None if text_body else re.sub(r"(?i)src=\"data:[^\"]+\"", 'src=""', html_body or "")
        out["tooBig"] = True
        if len(json.dumps(out, ensure_ascii=False).encode("utf-8")) > MAX_REPLY_BYTES:
            out["html"] = None
            out["text"] = (text_body or _strip_html(html_body or ""))[:200000]
    return out


# =============================================================================
# Instant notifications: IMAP IDLE ("push").  The add-on keeps one helper
# process open (connectNative) and we tell it the moment INBOX changes.
# =============================================================================
import threading

_out_lock = threading.Lock()
IDLE_MAX_SECONDS = 25 * 60


class Watcher(threading.Thread):
    def __init__(self, acc):
        super().__init__(daemon=True)
        self.acc = acc
        self.stopped = threading.Event()
        self.M = None

    def emit(self, event, **extra):
        send_message(dict({"event": event, "accountId": self.acc["id"]}, **extra))

    def stop(self):
        self.stopped.set()
        M = self.M
        if M is not None:
            try:
                # only shut the socket: the waiting thread wakes up and cleans up itself
                # (closing the buffered reader from here would deadlock)
                M.sock.shutdown(socket.SHUT_RDWR)
            except Exception:
                pass

    def run(self):
        backoff = 10
        while not self.stopped.is_set():
            try:
                self.M = M = connect(self.acc)
                if "IDLE" not in {c.upper() for c in M.capabilities}:
                    self.emit("watchUnsupported")
                    return
                M.select("INBOX", readonly=True)
                self.emit("watching")
                backoff = 10
                while not self.stopped.is_set():
                    if self._idle_once(M):
                        self.emit("changed")
                    else:
                        break  # quiet for 25 minutes: reconnect to keep things fresh
            except HelperError as e:
                if self.stopped.is_set():
                    return
                self.emit("watchError", code=e.code, message=e.message)
                if e.code in ("AUTH", "NO_SECRET", "NEEDS_SIGNIN", "NO_CLIENT_ID"):
                    return  # needs the user; the normal timer will show the error
            except Exception:
                if self.stopped.is_set():
                    return
            finally:
                try:
                    if self.M is not None:
                        self.M.shutdown()
                except Exception:
                    pass
                self.M = None
            if self.stopped.wait(backoff):
                return
            backoff = min(backoff * 2, 600)

    def _idle_once(self, M):
        """Returns True if INBOX changed, False if the IDLE period ran out."""
        tag = M._new_tag()
        M.send(tag + b" IDLE\r\n")
        while True:
            line = M.readline()
            if not line:
                raise OSError("connection closed")
            if line.startswith(b"+"):
                break
            if line.startswith(tag):
                raise OSError("IDLE refused")
        M.sock.settimeout(IDLE_MAX_SECONDS)
        try:
            while True:
                line = M.readline()   # waits until the server says something
                if not line:
                    raise OSError("connection closed")
                if re.match(rb"\* \d+ (EXISTS|EXPUNGE|RECENT|FETCH)", line):
                    break
        except (socket.timeout, TimeoutError):
            return False              # the socket can't be reused after a timeout
        M.sock.settimeout(NET_TIMEOUT)
        M.send(b"DONE\r\n")
        while True:
            line = M.readline()
            if not line or line.startswith(tag):
                break
        time.sleep(1.5)               # let a burst of changes settle
        return True


_watchers = {}


def watch(accounts):
    wanted = {a["id"]: a for a in accounts}
    for acc_id in list(_watchers):
        w = _watchers[acc_id]
        if acc_id not in wanted or json.dumps(wanted[acc_id], sort_keys=True) != json.dumps(w.acc, sort_keys=True):
            w.stop()
            del _watchers[acc_id]
    for acc_id, acc in wanted.items():
        if acc_id not in _watchers:
            w = Watcher(acc)
            _watchers[acc_id] = w
            w.start()
    return {"ok": True, "watching": sorted(_watchers)}


# =============================================================================
# Requests from the add-on
# =============================================================================
def handle(req):
    action = req.get("action")
    acc = req.get("account") or {}
    if action == "ping":
        return {"ok": True, "version": VERSION, "python": sys.version.split()[0], "platform": sys.platform,
                "frozen": bool(getattr(sys, "frozen", False))}
    if action == "saveSecret":
        secret_set(req["accountId"], req["secret"])
        return {"ok": True}
    if action == "deleteSecret":
        secret_delete(req["accountId"])
        return {"ok": True}
    if action == "hasSecret":
        return {"ok": True, "has": bool(secret_get(req["accountId"]))}
    if action == "autodetect":
        return autodetect(req.get("email", ""))
    if action == "msSignIn":
        return ms_signin(acc)
    if action == "test":
        M = connect(acc)
        try:
            typ, data = M.list()
            folders = parse_list(data)
            caps = sorted({c.upper() for c in (M.capabilities or ())})
        finally:
            try:
                M.logout()
            except Exception:
                pass
        return {"ok": True, "folders": len(folders), "idle": "IDLE" in caps}
    if action == "fetch":
        return fetch_unread(acc, include_spam=bool(req.get("includeSpam")))
    if action == "read":
        return read_message(acc, req.get("folder"), req.get("uid"))
    if action == "act":
        return act(acc, req.get("op"), req.get("items") or [])
    if action == "watch":
        return watch(req.get("accounts") or [])
    raise HelperError("BAD_REQUEST", "Unknown action %r" % action)


def read_request():
    raw = sys.stdin.buffer.read(4)
    if len(raw) < 4:
        return None
    (n,) = struct.unpack("<I", raw)
    return json.loads(sys.stdin.buffer.read(n).decode("utf-8"))


def send_message(obj):
    data = json.dumps(obj, ensure_ascii=False).encode("utf-8")
    with _out_lock:
        sys.stdout.buffer.write(struct.pack("<I", len(data)))
        sys.stdout.buffer.write(data)
        sys.stdout.buffer.flush()


def serve():
    if sys.platform == "win32":   # make sure Windows doesn't turn \n into \r\n on the pipe
        import msvcrt
        msvcrt.setmode(sys.stdin.fileno(), os.O_BINARY)
        msvcrt.setmode(sys.stdout.fileno(), os.O_BINARY)
    while True:
        req = read_request()
        if req is None:
            for w in list(_watchers.values()):
                w.stop()
            return
        try:
            resp = handle(req)
        except HelperError as e:
            resp = {"ok": False, "error": e.code, "message": e.message}
        except Exception as e:  # never crash silently - report back to the add-on
            resp = {"ok": False, "error": "INTERNAL", "message": "%s: %s" % (type(e).__name__, e)}
        if "reqId" in req:
            resp["reqId"] = req["reqId"]
        send_message(resp)


# =============================================================================
# Install / uninstall for the current user (no admin rights needed)
#   Windows: %LOCALAPPDATA%\MailHubHelper  + registry key
#   macOS:   ~/Library/Application Support/MailHubHelper + Mozilla manifest
#   Linux:   ~/.local/share/mailhub-helper + ~/.mozilla/native-messaging-hosts
# =============================================================================
def _paths():
    home = os.path.expanduser("~")
    if sys.platform == "win32":
        dest = os.path.join(os.environ.get("LOCALAPPDATA", home), "MailHubHelper")
        return dest, os.path.join(dest, HOST_NAME + ".json")
    if sys.platform == "darwin":
        dest = os.path.join(home, "Library", "Application Support", "MailHubHelper")
        return dest, os.path.join(home, "Library", "Application Support", "Mozilla", "NativeMessagingHosts", HOST_NAME + ".json")
    dest = os.path.join(os.environ.get("XDG_DATA_HOME", os.path.join(home, ".local", "share")), "mailhub-helper")
    return dest, os.path.join(home, ".mozilla", "native-messaging-hosts", HOST_NAME + ".json")


def install():
    dest, manifest = _paths()
    os.makedirs(dest, exist_ok=True)
    os.makedirs(os.path.dirname(manifest), exist_ok=True)
    frozen = bool(getattr(sys, "frozen", False))

    if frozen:   # a single ready-made program (from the GitHub release)
        exe_name = "mailhub-helper.exe" if sys.platform == "win32" else "mailhub-helper"
        target = os.path.join(dest, exe_name)
        if os.path.abspath(sys.executable) != os.path.abspath(target):
            tmp = target + ".new"
            shutil.copyfile(sys.executable, tmp)
            os.replace(tmp, target)
        if sys.platform != "win32":
            os.chmod(target, 0o755)
        launcher = target
    else:        # running as a Python script
        script = os.path.join(dest, "mailhub_helper.py")
        if os.path.abspath(__file__) != os.path.abspath(script):
            shutil.copyfile(os.path.abspath(__file__), script)
        if sys.platform == "win32":
            import ctypes
            launcher = os.path.join(dest, "mailhub_helper.bat")
            oem = "cp%d" % ctypes.windll.kernel32.GetOEMCP()
            with open(launcher, "w", encoding=oem, errors="replace", newline="\r\n") as f:
                f.write('@echo off\n"%s" -u "%s" %%*\n' % (sys.executable, script))
        else:
            launcher = os.path.join(dest, "mailhub_helper.sh")
            with open(launcher, "w", encoding="utf-8") as f:
                f.write('#!/bin/sh\nexec "%s" -u "%s" "$@"\n' % (sys.executable, script))
            os.chmod(launcher, 0o755)

    with open(manifest, "w", encoding="utf-8") as f:
        json.dump({
            "name": HOST_NAME,
            "description": "MailHub helper",
            "path": os.path.basename(launcher) if sys.platform == "win32" else launcher,
            "type": "stdio",
            "allowed_extensions": [EXTENSION_ID],
        }, f, indent=2)
    if sys.platform == "win32":
        import winreg
        key = winreg.CreateKey(winreg.HKEY_CURRENT_USER, "Software\\Mozilla\\NativeMessagingHosts\\" + HOST_NAME)
        winreg.SetValueEx(key, "", 0, winreg.REG_SZ, manifest)
        winreg.CloseKey(key)
    return dest


def uninstall():
    dest, manifest = _paths()
    if sys.platform == "win32":
        import winreg
        try:
            winreg.DeleteKey(winreg.HKEY_CURRENT_USER, "Software\\Mozilla\\NativeMessagingHosts\\" + HOST_NAME)
        except OSError:
            pass
    try:
        os.remove(manifest)
    except OSError:
        pass
    shutil.rmtree(dest, ignore_errors=True)


def _say(title, text):
    """Friendly message after double-click install."""
    print("\n" + title + "\n" + "-" * len(title) + "\n" + text + "\n")
    if sys.platform == "win32":
        try:
            import ctypes
            ctypes.windll.user32.MessageBoxW(None, text, title, 0x40)
            return
        except Exception:
            pass
    if sys.stdin and sys.stdin.isatty():
        try:
            input("Press Enter to close...")
        except EOFError:
            pass


def _launched_by_firefox(argv):
    # Firefox passes the manifest path and the add-on ID (and, on Windows, a window handle).
    return any(a.endswith(".json") or a == EXTENSION_ID or a.startswith("--parent-window") for a in argv[1:])


if __name__ == "__main__":
    args = sys.argv[1:]
    if "--install" in args or (not args and getattr(sys, "frozen", False) and sys.stdin and sys.stdin.isatty()):
        try:
            where = install()
            _say("MailHub helper installed ✓",
                 "The MailHub helper is installed in:\n%s\n\nRestart Firefox, then open MailHub. "
                 "The helper status should be green." % where)
            sys.exit(0)
        except Exception as e:
            _say("MailHub helper - install failed", "%s: %s" % (type(e).__name__, e))
            sys.exit(1)
    if "--uninstall" in args:
        uninstall()
        _say("MailHub helper removed",
             "The helper was removed. Saved passwords stay in your system's password store "
             "(entries named MailHub) until you delete them.")
        sys.exit(0)
    if "--version" in args:
        print(VERSION)
        sys.exit(0)
    serve()
