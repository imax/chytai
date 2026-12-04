#!/usr/bin/env python3
# A text for /tekst (web/tekst.js): python3 scripts/tekst-build.py <slug> <annotate out.json> <text.txt>
# The text's own <text>.json (title, author, year, prose, source) wins over the run's meta. Writes web/tekst/<slug>.json
# and says what readers would trip on: notes not found in the text, links to cards with no text, words about the cards.
import json, os, re, sys

slug, outj, txt = sys.argv[1:4]
d = json.load(open(outj)); text = open(txt).read()
meta = {k: v for k, v in d["meta"].items() if k in ("title", "author", "year", "prose", "source", "epigraph")}
own = txt[:-4] + ".json"
if os.path.exists(own): meta.update(json.load(open(own)))
cards = {k: {x: v[x] for x in ("id", "title", "text", "echo") if x in v} for k, v in d.get("cards", {}).items() if v.get("text")}
notes = [{x: n[x] for x in ("id", "quote", "title", "text")} for n in d["notes"]]
canon = lambda s: re.sub(r"\s+", " ", re.sub("[’ʼ`]", "'", s)).strip()
flat = canon(text)
for n in notes:
    if canon(n["quote"]) not in flat: print("not in the text:", n["id"], n["quote"][:60])
for k, v in [*((n["id"], n["text"]) for n in notes), *((k, c["text"]) for k, c in cards.items()), ("hook", d.get("hook", ""))]:
    for to in re.findall(r"\]\(t:([\w-]+)\)", v):
        if to not in cards: print("link to no card:", k, "->", to)
    if re.search(r"у картці|в картці|детальніше|про це далі|\bдив\.", v, re.I): print("talks about cards:", k)
paths = [p for p in d.get("paths", []) if p["ids"] and p["ids"][0] in {n["id"] for n in notes} and all(i in cards for i in p["ids"][1:])]
out = {"meta": meta, "hook": d.get("hook", ""), "notes": notes, "cards": cards, "paths": paths, "text": text}
dest = os.path.join(os.path.dirname(__file__), "..", "web", "tekst", slug + ".json")
json.dump(out, open(dest, "w"), ensure_ascii=False)
print(slug, len(notes), "notes,", len(cards), "cards,", len(paths), "walks,", os.path.getsize(dest), "bytes")
