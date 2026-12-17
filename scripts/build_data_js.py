#!/usr/bin/env python3
"""Собирает из data/*.json файлы data/*.js для открытия сайта без сервера (file://).
JSON остаётся исходником, JS — то, что подключают страницы через <script>."""
import json, pathlib, sys
ROOT = pathlib.Path(__file__).resolve().parent.parent
if len(sys.argv) > 1:
    DATA = pathlib.Path(sys.argv[1])
elif (ROOT/"index.html").is_file():
    DATA = ROOT/"data"
else:
    DATA = ROOT/"site"/"data"

def dump_js(var_init, payload):
    text = json.dumps(payload, ensure_ascii=False, indent=1).replace("</", "<\\/")
    return var_init + text + ";\n"

cat = json.loads((DATA/"catalog.json").read_text(encoding="utf-8"))
(DATA/"catalog.js").write_text(dump_js("window.CATALOG = ", cat), encoding="utf-8")
for book in cat["textbooks"]:
    if book.get("status") != "ready":
        continue
    src = DATA / f"{book['id']}.json"
    if not src.exists(): continue
    payload = json.loads(src.read_text(encoding="utf-8"))
    init = f"window.BOOK_DATA = window.BOOK_DATA || {{}};\nwindow.BOOK_DATA[{json.dumps(book['id'])}] = "
    (DATA / f"{book['id']}.js").write_text(dump_js(init, payload), encoding="utf-8")
    print("built", f"{book['id']}.js")
print("built catalog.js")
