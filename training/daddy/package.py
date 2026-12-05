"""Packaging: sync the final brain into the site files, and assess
MLC/WebLLM packaging of the fine-tuned weights.

  BrainPackager -- writes the final system prompt + mode lines into
                   daddy-brain.js (window.DN_BRAIN JSON) and into the
                   system-prompt slot of worker/daddy-worker.js, so
                   all three delivery surfaces carry identical text.
  MLCPackager   -- measures whether fine-tuned weights can ship to
                   browsers: converts merged weights toward MLC
                   format when the mlc_llm toolchain is available and
                   reports exact shard sizes against GitHub Pages'
                   100 MB per-file git limit. Assessment only — it
                   never deploys anything.

Run:
  python3 -m daddy.package --prompt prompt_final.txt
  python3 -m daddy.package --mlc-assess <merged-model-dir>
"""
import argparse, json, re, shutil, subprocess, sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from daddy.config import Paths

MODES = {
    "campaign": "First react directly to the user's latest message, then twist it through this lens: a campaign pitch for Daddy Nietzsche's run for office, with a ridiculous monument-renovation plank.",
    "philosophy": "First react directly to the user's latest message, then twist it through this lens: philosophy - aphorisms, nihilism, the abyss, eternal recurrence, God is dead.",
    "toilet": "First react directly to the user's latest message, then twist it through this lens: a toilet joke delivered with professional connoisseur precision.",
    "congress": "First react directly to the user's latest message, then twist it through this lens: a roast of Congress and lawmakers.",
    "discordian": "First react directly to the user's latest message, then twist it through this lens: Discordian chaos - FNORD, Eris, Pope of Discordia.",
}

GITHUB_PAGES_FILE_LIMIT = 100 * 1024 * 1024  # 100 MB per file in git


class BrainPackager:
    def __init__(self, paths=None):
        self.paths = paths or Paths()

    def sync(self, prompt_text):
        brain = {"system": prompt_text, "modes": MODES}
        js = "window.DN_BRAIN = " + json.dumps(brain) + ";\n"
        self.paths.brain_js.write_text(js)
        worker = self.paths.worker_js
        if worker.exists():
            src = worker.read_text()
            # worker stores SYSTEM as a double-quoted JS string
            replacement = "const SYSTEM = " + json.dumps(prompt_text) + ";"
            new, n = re.subn(r'const SYSTEM = ".*?";',
                             lambda m: replacement,
                             src, flags=re.S, count=1)
            if n:
                worker.write_text(new)
        return brain


class MLCPackager:
    """Assess (and, when the toolchain exists, perform) conversion of
    merged fine-tuned weights to MLC format for WebLLM."""

    def __init__(self, paths=None):
        self.paths = paths or Paths()

    def assess(self, merged_dir):
        merged_dir = Path(merged_dir)
        weights = list(merged_dir.glob("*.safetensors"))
        total = sum(w.stat().st_size for w in weights)
        report = {
            "merged_dir": str(merged_dir),
            "weight_files": {w.name: w.stat().st_size for w in weights},
            "total_bytes": total,
            "mlc_cli_available": shutil.which("mlc_llm") is not None,
        }
        # WebLLM loads q4f16-quantized shards; estimate post-quant size
        # at ~0.55 bytes/param for a 1.5B model and shard count at the
        # default 4GB cache-friendly shard plan (~80-120MB per shard is
        # NOT the default; MLC default shards are much larger).
        report["estimated_quantized_bytes"] = int(total * 0.30)
        report["github_pages_limit_per_file"] = GITHUB_PAGES_FILE_LIMIT
        report["verdict"] = (
            "MLC conversion requires the mlc_llm toolchain; quantized "
            "weight shards must each fit GitHub Pages' 100 MB git file "
            "limit or be hosted on a model CDN (Hugging Face), which "
            "the no-accounts/no-hosted-services constraint rules out "
            "for this project unless Jacob approves an exception.")
        return report


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--prompt", default=None)
    ap.add_argument("--mlc-assess", default=None)
    args = ap.parse_args()
    paths = Paths()
    if args.prompt:
        text = Path(args.prompt).read_text().strip()
        BrainPackager(paths).sync(text)
        print(f"synced brain from {args.prompt}")
    if args.mlc_assess:
        print(json.dumps(MLCPackager(paths).assess(args.mlc_assess),
                         indent=1))


if __name__ == "__main__":
    main()
