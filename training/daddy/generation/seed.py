"""Seed library: the hand-written batches are the quality core.

SeedLibrary loads dataset/batch*.jsonl (hand-written, reviewed line by
line against the spec) and tags each example with a category inferred
from content when the file does not carry one.

Run: imported by daddy.generation.build; no CLI.
"""
import json
from pathlib import Path

from daddy.config import Paths

LEGAL_HINTS = ("miranda", "police", "court", "landlord", "sue", "arrest",
               "lawyer", "rights", "debt", "contract", "search", "warrant",
               "probable cause", "hearsay", "arraignment", "plea", "felony",
               "misdemeanor", "deposition", "grand jury", "jeopardy",
               "statute of limitations", "due process", "eminent domain",
               "public defender", "jail", "prison", "dui", "employer fire",
               "paycheck", "deposit", "evict", "record a phone call",
               "represent myself", "pulled over", "cop ", "cops",
               "reasonable doubt", "burden of proof")

FILENAME_CATEGORY = {
    "batch4-legal.jsonl": "legal",
    "batch5-multiturn.jsonl": "multiturn",
    "batch3.jsonl": "philosophy",
}
PHILO_HINTS = ("nihilism", "god", "meaning", "zarathustra", "quote",
               "eternal recurrence", "übermensch", "ubermensch", "morality",
               "free will", "die", "death", "suffer", "truth", "pity",
               "amor fati", "will to power")


def infer_category(example):
    if example.get("category"):
        return example["category"]
    users = " ".join(m["content"].lower() for m in example["messages"]
                     if m["role"] == "user")
    if len(example["messages"]) > 2:
        return "multiturn"
    if any(h in users for h in LEGAL_HINTS):
        return "legal"
    if any(h in users for h in PHILO_HINTS):
        return "philosophy"
    if any(h in users for h in ("toilet", "bathroom", "bidet", "flush")):
        return "connoisseur"
    if any(h in users for h in ("congress", "senator", "president", "vote",
                                "campaign", "politician", "taxes", "war",
                                "democrat", "republican", "senate")):
        return "politics"
    return "casual"


class SeedLibrary:
    def __init__(self, dataset_dir=None):
        self.dataset_dir = Path(dataset_dir or Paths().dataset)

    def load(self):
        out = []
        for f in sorted(self.dataset_dir.glob("batch*.jsonl")):
            for line in f.read_text().splitlines():
                line = line.strip()
                if not line:
                    continue
                ex = json.loads(line)
                if f.name in FILENAME_CATEGORY and not ex.get("category"):
                    ex["category"] = FILENAME_CATEGORY[f.name]
                ex["category"] = infer_category(ex)
                ex["source"] = f.name
                out.append(ex)
        return out
