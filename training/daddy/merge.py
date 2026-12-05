"""Merge a LoRA adapter into the base model for serving/eval.

The battery harness speaks llama.cpp; a merged HF directory is the
input to llama.cpp's convert_hf_to_gguf.py:

  python3 -m daddy.merge --adapter checkpoints/lora-v1/epoch2 \
      --out models/daddy-v1-merged
  python3 tools/llama.cpp/convert_hf_to_gguf.py models/daddy-v1-merged \
      --outtype q4_k_m --outfile models/daddy-v1-q4_k_m.gguf

Then evaluate with the standard runner:
  python3 -m daddy.runner --prompt prompt_final.txt \
      --run-name tuned-v1 --gguf models/daddy-v1-q4_k_m.gguf

Run: see above. Memory: run with NO llama-server resident (bf16
merge peaks ~5GB on this VM).
"""
import argparse, sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from daddy.config import Paths, LoRAConfig


def merge(adapter_dir, out_dir, base=None):
    import torch
    from transformers import AutoModelForCausalLM, AutoTokenizer
    from peft import PeftModel
    base = base or LoRAConfig().base_model
    model = AutoModelForCausalLM.from_pretrained(base, dtype=torch.bfloat16)
    model = PeftModel.from_pretrained(model, str(adapter_dir))
    model = model.merge_and_unload()
    out_dir = Path(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    model.save_pretrained(out_dir)
    tok = AutoTokenizer.from_pretrained(base)
    tok.save_pretrained(out_dir)
    print(f"merged {adapter_dir} -> {out_dir}")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--adapter", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--base", default=None)
    args = ap.parse_args()
    merge(args.adapter, args.out, args.base)


if __name__ == "__main__":
    main()
