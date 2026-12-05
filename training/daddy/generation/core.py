"""Training-core sampler: pick the subset of a built dataset version
that a CPU-bound training run can actually finish, without starving
any category.

Priority: ALL multiturn, legal, corrections, modes, insults examples
(the skills the base model fails hardest), then a proportional fill
from the remaining categories up to the cap.

Run:
  python3 -m daddy.generation.core --version v2 --cap 900
Writes dataset/train-core/*.jsonl (same layout train.py consumes).
"""
import argparse, json, random, sys
from collections import Counter, defaultdict
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent.parent))
from daddy.config import Paths

PRIORITY = ("multiturn", "legal", "corrections", "modes", "insults",
            "philosophy", "persona")


def sample(version, cap, seed=11):
    paths = Paths()
    src_dir = paths.dataset / version
    by_cat = defaultdict(list)
    src_of = {}
    for f in sorted(src_dir.glob("*.jsonl")):
        for line in f.read_text().splitlines():
            if not line.strip():
                continue
            e = json.loads(line)
            by_cat[e.get("category", "?")].append(e)
            src_of[id(e)] = f.name
    rng = random.Random(seed)
    picked = []
    for cat in PRIORITY:
        picked.extend(by_cat.pop(cat, []))
    rest = [e for items in by_cat.values() for e in items]
    rng.shuffle(rest)
    picked.extend(rest[:max(0, cap - len(picked))])
    rng.shuffle(picked)
    out_dir = paths.dataset / "train-core"
    out_dir.mkdir(parents=True, exist_ok=True)
    for old in out_dir.glob("*.jsonl"):
        old.unlink()
    groups = defaultdict(list)
    for e in picked:
        groups[src_of[id(e)]].append(e)
    for name, items in groups.items():
        with open(out_dir / name, "w") as f:
            for e in items:
                f.write(json.dumps(e) + "\n")
    counts = Counter(e.get("category", "?") for e in picked)
    print(f"core: {len(picked)} examples from {version} (cap {cap})")
    print("per-category:", dict(sorted(counts.items())))
    return picked


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--version", required=True)
    ap.add_argument("--cap", type=int, default=900)
    args = ap.parse_args()
    sample(args.version, args.cap)


if __name__ == "__main__":
    main()
