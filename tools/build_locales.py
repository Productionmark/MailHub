"""Generate extension/_locales/*/messages.json from tools/translations.py
and check that every text the add-on uses has a translation."""
import json
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
EXT = os.path.join(HERE, "..", "extension")
sys.path.insert(0, HERE)
from translations import LANGS, T  # noqa: E402


def used_keys():
    keys = set()
    for root, _, files in os.walk(EXT):
        for name in files:
            if not name.endswith((".js", ".html")):
                continue
            src = open(os.path.join(root, name), encoding="utf-8").read()
            keys |= set(re.findall(r'data-i18n(?:-title|-placeholder)?="([A-Za-z0-9_]+)"', src))
            keys |= set(re.findall(r'\bt\("([A-Za-z0-9_]+)"', src))
            keys |= set(re.findall(r'setup: "([A-Za-z0-9_]+)"', src))
            keys |= set(re.findall(r'"(done[A-Z][a-z]+|src[A-Z][A-Za-z]+|err[A-Z][A-Za-z]+)"', src))
    keys |= {"extName", "extDesc", "appPassword", "password", "bridgePassword", "getBridge", "createAppPassword"}
    return keys


def main():
    missing = sorted(k for k in used_keys() if k not in T)
    bad = [k for k, v in T.items() if len(v) != len(LANGS)]
    if missing or bad:
        print("Missing translations:", missing)
        print("Wrong number of languages:", bad)
        sys.exit(1)
    for i, lang in enumerate(LANGS):
        out = {}
        for key, texts in sorted(T.items()):
            out[key] = {"message": texts[i]}
        name = texts = None
        if len(T["extName"][i]) > 45:
            print("extName too long for", lang)
            sys.exit(1)
        d = os.path.join(EXT, "_locales", lang)
        os.makedirs(d, exist_ok=True)
        with open(os.path.join(d, "messages.json"), "w", encoding="utf-8") as f:
            json.dump(out, f, ensure_ascii=False, indent=1)
    unused = sorted(set(T) - used_keys())
    print("OK: %d texts in %d languages%s" % (len(T), len(LANGS), (" (unused: %s)" % ", ".join(unused)) if unused else ""))


if __name__ == "__main__":
    main()
