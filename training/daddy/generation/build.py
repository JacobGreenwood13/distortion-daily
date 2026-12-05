"""Dataset assembly: seed + programmatic + model drafts -> a
versioned, filtered, balanced dataset directory with a changelog.

Pipeline per build:
  1. Collect from SeedLibrary, programmatic GENERATORS, and any
     draft files passed in.
  2. Quality filter: every single-turn example's reply must pass
     RubricScorer with zero fails (spec compliance at the data level).
     Multi-turn examples are hand-written seed only and pass through
     (they were reviewed line by line).
  3. Deduplicator (exact) then NearDuplicateFilter (Jaccard >= 0.62
     on assistant text + skeleton-signature cap).
  4. Category balance report against BalanceConfig targets.
  5. Write dataset/<version>/*.jsonl (one file per source group) and
     append a CHANGELOG.md entry with counts and what changed.

Run:
  python3 -m daddy.generation.build --version v1 \
      --notes "what this version fixes" [--drafts file.jsonl ...]
"""
import argparse, json, random, sys
from collections import Counter
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent.parent))
from daddy.config import Paths, BalanceConfig
from daddy.dedupe import Deduplicator, NearDuplicateFilter
from daddy.rubric import RubricScorer
from daddy.generation.seed import SeedLibrary
from daddy.generation import programmatic


class ExampleStore:
    """In-memory pool of candidate examples with provenance."""

    def __init__(self):
        self.examples = []

    def add(self, examples):
        self.examples.extend(examples)

    def counts(self):
        return Counter(e.get("category", "?") for e in self.examples)


class DatasetBuilder:
    def __init__(self, balance=None):
        self.balance = balance or BalanceConfig()
        self.scorer = RubricScorer()
        self.store = ExampleStore()
        self.filter_log = Counter()

    def add_seed(self):
        self.store.add(SeedLibrary().load())

    def add_programmatic(self, per_generator=200, seed=7):
        rng = random.Random(seed)
        for g in programmatic.GENERATORS:
            self.store.add(g.generate(rng, per_generator))

    def add_drafts(self, path):
        for line in Path(path).read_text().splitlines():
            if line.strip():
                self.store.add([json.loads(line)])

    def quality_filter(self):
        kept = []
        for e in self.store.examples:
            msgs = e["messages"]
            if len(msgs) > 2:
                kept.append(e)  # hand-reviewed multi-turn seed
                continue
            user = next(m["content"] for m in msgs if m["role"] == "user")
            reply = next(m["content"] for m in msgs if m["role"] == "assistant")
            fails, _ = self.scorer.check(reply, user, {})
            if fails:
                self.filter_log[fails[0].split(":")[0]] += 1
                continue
            kept.append(e)
        self.store.examples = kept
        return self

    def dedupe(self):
        self.store.examples, n_exact = Deduplicator().dedupe(self.store.examples)
        self.filter_log["exact-duplicate"] += n_exact
        kept, dropped = NearDuplicateFilter(
            self.balance.near_dup_threshold,
            self.balance.skeleton_cap).filter(self.store.examples)
        for _, reason in dropped:
            self.filter_log[reason] += 1
        self.store.examples = kept
        return self

    def build(self, version, notes, out_root=None):
        paths = Paths()
        out_dir = Path(out_root or paths.dataset) / version
        out_dir.mkdir(parents=True, exist_ok=True)
        by_source = {}
        for e in self.store.examples:
            by_source.setdefault(e.get("source", "programmatic"), []).append(e)
        total = 0
        for src, items in sorted(by_source.items()):
            name = src if src.endswith(".jsonl") else f"{src}.jsonl"
            with open(out_dir / name, "w") as f:
                for e in items:
                    total += 1
                    f.write(json.dumps(
                        {"messages": e["messages"],
                         "category": e.get("category", "?")}) + "\n")
        counts = self.store.counts()
        changelog = paths.dataset / "CHANGELOG.md"
        entry = [f"\n## {version} — {notes}",
                 f"- total examples: {total}",
                 "- per-category: " + ", ".join(
                     f"{k} {v}" for k, v in sorted(counts.items())),
                 "- filter drops: " + (", ".join(
                     f"{k} {v}" for k, v in sorted(self.filter_log.items()))
                     or "none"),
                 "- balance targets: " + ", ".join(
                     f"{k} {v}" for k, v in sorted(self.balance.targets.items()))]
        with open(changelog, "a") as f:
            f.write("\n".join(entry) + "\n")
        print("\n".join(entry))
        return out_dir, total, counts


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--version", required=True)
    ap.add_argument("--notes", required=True)
    ap.add_argument("--drafts", nargs="*", default=[])
    ap.add_argument("--per-generator", type=int, default=200)
    ap.add_argument("--skip-programmatic", action="store_true")
    args = ap.parse_args()
    b = DatasetBuilder()
    b.add_seed()
    if not args.skip_programmatic:
        b.add_programmatic(per_generator=args.per_generator)
    for d in args.drafts:
        b.add_drafts(d)
    b.quality_filter().dedupe()
    b.build(args.version, args.notes)


if __name__ == "__main__":
    main()
