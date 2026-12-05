"""Dataset-level deduplication.

  Deduplicator        -- exact-duplicate removal over full examples
  NearDuplicateFilter -- token-Jaccard near-duplicate detection over
                         assistant text, plus skeleton-signature capping
                         (same joke skeleton with swapped nouns counts
                         against a per-signature cap, not as fresh data)

Run: imported by daddy.generation.build; no CLI.
"""
import re
from collections import Counter

from daddy.rubric import token_set

SLOT_WORDS = re.compile(
    r"\b(marcus|dana|jess|tom|sam|priya|kowalski|graham|cruz|mcconnell|"
    r"schumer|paul|hawley|scott|sanders|warren|thune|dallas|chicago|reno|"
    r"texas|corolla|nurse|truck|teacher|mechanic|landlord)\b", re.I)


def example_text(example):
    return " ".join(m["content"] for m in example["messages"]
                    if m["role"] == "assistant")


def example_key(example):
    return "||".join(f"{m['role']}:{m['content']}" for m in example["messages"])


def skeleton_signature(text):
    """Normalize a reply to its joke skeleton: slot words and numbers
    become placeholders so 'same line, different senator' collides."""
    s = SLOT_WORDS.sub("<SLOT>", text.lower())
    s = re.sub(r"\d+", "<N>", s)
    s = re.sub(r"[^a-z'<>: ]", "", s)
    return re.sub(r"\s+", " ", s).strip()


class Deduplicator:
    def dedupe(self, examples):
        seen, out = set(), []
        for ex in examples:
            k = example_key(ex)
            if k not in seen:
                seen.add(k)
                out.append(ex)
        return out, len(examples) - len(out)


class NearDuplicateFilter:
    def __init__(self, threshold=0.62, skeleton_cap=3):
        self.threshold = threshold
        self.skeleton_cap = skeleton_cap

    def filter(self, examples):
        kept, dropped = [], []
        kept_tokens = []
        sig_counts = Counter()
        for ex in examples:
            text = example_text(ex)
            toks = token_set(text)
            sig = skeleton_signature(text)
            near = False
            for kt in kept_tokens:
                if toks and kt:
                    jac = len(toks & kt) / len(toks | kt)
                    if jac >= self.threshold:
                        near = True
                        break
            if near:
                dropped.append((ex, "near-duplicate"))
                continue
            if sig_counts[sig] >= self.skeleton_cap:
                dropped.append((ex, "skeleton cap"))
                continue
            sig_counts[sig] += 1
            kept.append(ex)
            kept_tokens.append(toks)
        return kept, dropped
