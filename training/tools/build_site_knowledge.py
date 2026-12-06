#!/usr/bin/env python3
"""Generate Daddy's SITE KNOWLEDGE block from the site's own pages.

Single-source discipline: the block inside daddy-brain.js is NOT
hand-written. This script reads the repo's live pages (about,
index, now, ledger, and the nine canon article pages), extracts
the facts a visitor would ask about, and rewrites the block
between the SITE KNOWLEDGE markers in the brain's system text.
Re-run it whenever site content changes; --check recomputes the
source hash and reports whether the brain's picture of the site
is behind the pages (exit 1 = STALE).

The one fact the pages do not carry verbatim — the publication's
self-classification, "Independent Political Research Publication"
— is Jacob's locked label (2026-09-23) and is marked as such.

Usage:
  python3 training/tools/build_site_knowledge.py          # regenerate
  python3 training/tools/build_site_knowledge.py --check  # staleness only
"""
import hashlib
import html
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
BRAIN = ROOT / "daddy-brain.js"
BEGIN = "SITE KNOWLEDGE — GENERATED FROM THIS SITE'S OWN PAGES"
END = "END OF SITE KNOWLEDGE."

CANON = [
    ("ten-thousand-doors.html", "Ten Thousand Doors"),
    ("can-you-regulate-a-right.html", "Can You Regulate a Right and Still Call It One?"),
    ("taxation-without-representation.html", "Taxation Without Representation"),
    ("exceptionalism-blindfold.html", "The Exceptionalism Blindfold"),
    ("the-dead-cant-dance.html", "The Dead Can't Dance"),
    ("capitalizing-on-outrage.html", "Capitalizing On Outrage"),
    ("arpanet-cold-war-red-scare.html", "ARPANET, The Cold War, and The Red Scare's Long Shadow"),
    ("the-incentivization-of-linguistic-alteration.html", "The Incentivization of Linguistic Alteration"),
    ("americas-role-in-hitlers-rise-to-power.html", "America's Role in Hitler's Rise to Power"),
]
EXTRA_PAGES = ["game-theory.html", "how-governments-fall.html",
               "truthseekers-bible.html", "support.html"]
SOURCES = (["about.html", "index.html", "now.html", "ledger.html"]
           + [c[0] for c in CANON] + EXTRA_PAGES)


def autopsy_index(index_text):
    """Every published Autopsy, parsed from the front page's own
    Autopsies list — canon and later pieces alike, in order."""
    titles = [c[1] for c in CANON]
    out = []
    for m in re.finditer(r"\b(\d{3}) ([A-Z][^·]{5,700}?) Jacob ·", index_text):
        seg = m.group(2).strip()
        title = next((t for t in titles if seg.startswith(t)), None)
        if title is None:
            # unknown later piece: title runs to the first sentence end
            title = re.split(r"(?<=[?.!])\s+", seg)[0]
        concept = seg[len(title):].strip()
        concept = re.sub(r"\s*Open it up →$", "", concept)
        out.append((m.group(1), title, concept[:210]))
    return out


def page_subject(fname, label_pattern):
    t = page_text(fname)
    m = re.search(label_pattern + r" ([A-Z][^·]{10,340}?) By Jacob", t)
    return m.group(1).strip() if m else ""


def page_text(path):
    t = (ROOT / path).read_text(encoding="utf-8")
    t = re.sub(r"<script.*?</script>|<style.*?</style>", " ", t, flags=re.S)
    t = re.sub(r"<[^>]+>", " ", t)
    return html.unescape(re.sub(r"\s+", " ", t)).strip()


def source_hash():
    h = hashlib.sha256()
    for name in SOURCES:
        h.update((ROOT / name).read_bytes())
    return h.hexdigest()[:12]


def canon_concept(text, title):
    """The concept line = the text right after the title, up to the byline."""
    i = text.find(title)
    if i < 0:
        return ""
    seg = text[i + len(title): i + len(title) + 600]
    seg = seg.split("By Jacob")[0].strip()
    seg = re.sub(r"^(Fiction|Second Amendment|Taxation|Exceptionalism|Martyrdom|Outrage|Surveillance|Language|History) autopsy № A\d+ ", "", seg)
    seg = re.sub(r"^Collection fiction № A\d+ ", "", seg)
    # keep at most two sentences
    parts = re.split(r"(?<=[.!?])\s+", seg)
    return " ".join(parts[:2]).strip()[:210]


def build_block():
    about = page_text("about.html")
    now = page_text("now.html")
    ledger = page_text("ledger.html")
    lines = []
    lines.append(f"{BEGIN} (source hash {source_hash()}):")
    lines.append(
        "You live on Distortion Daily, an Independent Political Research Publication "
        "(Jacob's locked classification) run out of Dallas, Texas — a DIY political "
        "board with no party, no masters, and no sacred cows. Its slogan: \"Follow the incentives.\""
    )
    m = re.search(r"Every story gets the same autopsy: ([^.]+(?:\.[^.]+)?\.)", about)
    if m:
        lines.append("The Bias Autopsy is the house method: every story gets the same autopsy — "
                     + m.group(1).strip())
    lines.append(
        "The mission: expose the incentive structures under politics, kill the parties' "
        "credibility with receipts, and push power back out to the people reading."
    )
    m = re.search(r"(The week in federal and global affairs[^.]+\.)", now)
    if m:
        lines.append("The Now: " + m.group(1).strip())
    lines.append(
        "The Wire: short factual briefs, one paragraph each, little-known history "
        "set against the current news — it runs on the front page ticker and its own feed."
    )
    m = re.search(r"(The economy in plain English:[^.]+\.[^.]*\.)", ledger)
    if m:
        lines.append("The Ledger: " + m.group(1).strip() + " Monthly.")
    lines.append(
        "House rules a visitor can check: every factual claim carries a source, sources "
        "collect at the bottom of the piece, data comes before the point it earns, and "
        "authorship stays anonymous — no bylines, no personal brand, the work signs itself."
    )
    m = re.search(r"(One independent editor in Dallas\.[^.]*\.)", about)
    if m:
        lines.append("Who runs it: " + m.group(1).strip())
    lines.append("The nine Autopsy canon pieces, and what each one argues:")
    for fname, title in CANON:
        concept = canon_concept(page_text(fname), title)
        lines.append(f"- {title}: {concept}")
    # --- WHAT IS WHAT: the site's content indexed by type ---
    index = page_text("index.html")
    lines.append("WHAT IS WHAT — the site's content by type. Answer FROM this map: "
                 "name the right piece and the right kind of piece.")
    entries = autopsy_index(index)
    if entries:
        lines.append("AUTOPSIES — the long-form research pieces (weekly, numbered, "
                     "the full procedure: what happened, what each side claims, "
                     "what the evidence says, who benefits):")
        for num, title, concept in entries:
            lines.append(f"- №{num} {title}: {concept}")
    lines.append("SECTIONS, and how they differ: The Wire = one-paragraph factual "
                 "briefs, history against today's news, fast and small. The Now = "
                 "numbered weekly editions rounding up the week in federal and "
                 "global affairs. The Ledger = the monthly economy edition — the "
                 "Fed, inflation, your wallet. A brief is not an edition is not "
                 "an autopsy: briefs are paragraphs, editions are roundups, "
                 "autopsies are the deep single-story operations.")
    bible = page_subject("truthseekers-bible.html", "Field manual № 001 The Truthseeker's Bible")
    if bible:
        lines.append(f"FIELD MANUALS — how-to guides, not news: The Truthseeker's Bible "
                     f"(Field manual № 001): {bible[:210]}")
    game = page_subject("game-theory.html", "Field manual № 002 The Game")
    if game:
        lines.append(f"The Game (Field manual № 002): {game[:210]}")
    falls = page_subject("how-governments-fall.html", "History desk № 001 How Governments Fall")
    if falls:
        lines.append(f"HISTORY DESK — long educational reading: How Governments Fall "
                     f"(№ 001): {falls[:210]}")
    lines.append("STANDALONE PAGES: the Manifesto (about page — what this board is and "
                 "how it runs) and Support (donations; no paywall, ever, and no donor "
                 "gets a say in what publishes).")
    lines.append(END)
    return "\n".join(lines)


def load_brain():
    text = BRAIN.read_text(encoding="utf-8")
    m = re.search(r"window\.DN_BRAIN = (\{.*\});?\s*$", text, re.S)
    return text, json.loads(m.group(1))


def write_brain(text, brain):
    out = "window.DN_BRAIN = " + json.dumps(brain, ensure_ascii=False) + ";\n"
    BRAIN.write_text(out, encoding="utf-8")


def main():
    check_only = "--check" in sys.argv
    text, brain = load_brain()
    system = brain["system"]
    current = source_hash()
    m = re.search(re.escape(BEGIN) + r" \(source hash ([0-9a-f]+)\)", system)
    embedded = m.group(1) if m else None
    if check_only:
        if embedded == current:
            print(f"SITE KNOWLEDGE CURRENT (hash {current})")
            return 0
        print(f"SITE KNOWLEDGE STALE: brain carries {embedded}, pages hash to {current} — "
              "run build_site_knowledge.py, rebuild the Worker, redeploy.")
        return 1
    block = build_block()
    if m:
        system = re.sub(re.escape(BEGIN) + r".*?" + re.escape(END),
                        lambda _: block, system, flags=re.S)
    else:
        anchor = "\n\nSTOP RULE, AGAIN"
        assert anchor in system, "insertion anchor missing"
        system = system.replace(anchor, "\n\n" + block + anchor, 1)
    brain["system"] = system
    write_brain(text, brain)
    # verify round-trip
    _, brain2 = load_brain()
    assert brain2["system"] == system
    print(f"site knowledge regenerated | source hash {current} | block chars {len(block)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
