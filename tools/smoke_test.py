"""Start the helper the way Firefox does and check it answers.
Usage: python tools/smoke_test.py path/to/mailhub-helper"""
import json
import struct
import subprocess
import sys


def call(binary, message):
    data = json.dumps(message).encode("utf-8")
    p = subprocess.run([binary, "mailhub_helper.json", "mailhub@marksteiner.ca"],
                       input=struct.pack("<I", len(data)) + data, capture_output=True, timeout=120)
    if len(p.stdout) < 4:
        raise SystemExit("No answer. stderr:\n" + p.stderr.decode("utf-8", "replace"))
    (n,) = struct.unpack("<I", p.stdout[:4])
    return json.loads(p.stdout[4:4 + n].decode("utf-8"))


def main():
    binary = sys.argv[1]
    r = call(binary, {"action": "ping"})
    print("ping:", r)
    assert r.get("ok") and r.get("frozen"), r
    r = call(binary, {"action": "test", "account": {"id": "x", "provider": "custom", "imapHost": "imap.invalid.example", "email": "a@b.c"}})
    print("unreachable server:", r)
    assert r.get("ok") is False and r.get("error") == "NETWORK", r
    print("Smoke test passed.")


if __name__ == "__main__":
    main()
