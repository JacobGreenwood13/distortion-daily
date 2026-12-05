"""LoRA fine-tuning with per-epoch checkpoints and battery-based
checkpoint selection.

  LoRATrainer      -- manual training loop (robust across transformers
                      versions): AdamW, linear warmup + cosine decay,
                      gradient accumulation, completions-only loss via
                      daddy.data labels. Saves the adapter at the end
                      of every epoch.
  CheckpointManager-- ledger of (checkpoint, battery score); keeps the
                      best-scoring checkpoint, not the last one.

Run:
  python3 -m daddy.train --dataset dataset_v1 --run-name lora-v1
"""
import argparse, json, math, time
from pathlib import Path

import torch
from torch.utils.data import DataLoader

import sys
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from daddy.config import Paths, LoRAConfig
from daddy.data import ChatTokenizer, ChatDataset, collate


class CheckpointManager:
    def __init__(self, run_dir):
        self.run_dir = Path(run_dir)
        self.run_dir.mkdir(parents=True, exist_ok=True)
        self.ledger_path = self.run_dir / "checkpoints.json"
        self.ledger = (json.loads(self.ledger_path.read_text())
                       if self.ledger_path.exists() else {})

    def record(self, name, path, score=None, notes=""):
        self.ledger[name] = {"path": str(path), "score": score,
                             "notes": notes}
        self.ledger_path.write_text(json.dumps(self.ledger, indent=1))

    def best(self):
        scored = {k: v for k, v in self.ledger.items()
                  if v.get("score") is not None}
        if not scored:
            return None
        return max(scored.items(), key=lambda kv: kv[1]["score"])


class LoRATrainer:
    def __init__(self, cfg=None, paths=None):
        self.cfg = cfg or LoRAConfig()
        self.paths = paths or Paths()
        torch.set_num_threads(4)

    def build_model(self):
        from transformers import AutoModelForCausalLM
        from peft import LoraConfig as PeftLoraConfig, get_peft_model
        cfg = self.cfg
        # bf16 base: fp32 weights alone (6.2GB) OOM this VM beside any
        # other resident process. LoRA adapters train in fp32 via the
        # optimizer; the frozen base in bf16 is the standard setup.
        model = AutoModelForCausalLM.from_pretrained(
            str(cfg.base_model), dtype=torch.bfloat16)
        model.config.use_cache = False
        resume = getattr(self, "resume_adapter", None)
        if resume:
            from peft import PeftModel
            model = PeftModel.from_pretrained(
                model, str(resume), is_trainable=True)
            model.gradient_checkpointing_enable(
                gradient_checkpointing_kwargs={"use_reentrant": False})
            model.enable_input_require_grads()
            model.print_trainable_parameters()
            return model
        lora = PeftLoraConfig(
            r=cfg.r, lora_alpha=cfg.alpha, lora_dropout=cfg.dropout,
            target_modules=cfg.target_modules, task_type="CAUSAL_LM")
        model = get_peft_model(model, lora)
        # Gradient checkpointing: without it, backward through the
        # frozen 1.5B base stores every layer's activations and OOMs
        # this VM (~6GB shared). Costs ~30% speed, saves ~10x memory.
        model.gradient_checkpointing_enable(
            gradient_checkpointing_kwargs={"use_reentrant": False})
        model.enable_input_require_grads()
        model.print_trainable_parameters()
        return model

    def train(self, dataset_paths, run_name, system_prompt):
        cfg = self.cfg
        run_dir = self.paths.checkpoints / run_name
        ckpts = CheckpointManager(run_dir)
        chat_tok = ChatTokenizer.from_pretrained(cfg.base_model,
                                                 max_len=cfg.max_len)
        ds = ChatDataset(dataset_paths, chat_tok, system_prompt=system_prompt)
        print(f"dataset: {len(ds)} examples")
        loader = DataLoader(
            ds, batch_size=cfg.batch_size, shuffle=False,
            collate_fn=lambda b: collate(b, chat_tok.tok.pad_token_id))
        model = self.build_model()
        opt = torch.optim.AdamW(
            (p for p in model.parameters() if p.requires_grad),
            lr=cfg.lr, weight_decay=0.0)
        steps_per_epoch = math.ceil(len(loader) / cfg.grad_accum)
        total_steps = steps_per_epoch * cfg.epochs
        sched = torch.optim.lr_scheduler.OneCycleLR(
            opt, max_lr=cfg.lr, total_steps=total_steps, pct_start=0.03)
        step = 0
        for epoch in range(cfg.epochs):
            model.train()
            t0, run_loss, micro = time.time(), 0.0, 0
            opt.zero_grad()
            for batch in loader:
                out = model(**batch)
                (out.loss / cfg.grad_accum).backward()
                run_loss += out.loss.item()
                micro += 1
                if micro % cfg.grad_accum == 0 or micro == len(loader):
                    torch.nn.utils.clip_grad_norm_(
                        (p for p in model.parameters() if p.requires_grad), 1.0)
                    opt.step()
                    sched.step()
                    opt.zero_grad()
                    step += 1
                    if step % 10 == 0:
                        print(f"epoch {epoch+1} step {step}/{total_steps} "
                              f"loss {run_loss / micro:.4f} "
                              f"({time.time() - t0:.0f}s)", flush=True)
                    every = getattr(self, "save_every_steps", 0)
                    if every and step % every == 0:
                        snap = run_dir / f"step{step}"
                        model.save_pretrained(snap)
                        chat_tok.tok.save_pretrained(snap)
                        ckpts.record(f"step{step}", snap,
                                     notes="mid-epoch snapshot")
                        print(f"snapshot saved {snap}", flush=True)
            ckpt = run_dir / f"epoch{epoch + 1}"
            model.save_pretrained(ckpt)
            chat_tok.tok.save_pretrained(ckpt)
            ckpts.record(f"epoch{epoch + 1}", ckpt,
                         notes=f"train loss {run_loss / max(1, micro):.4f}")
            print(f"saved {ckpt} (epoch loss {run_loss / max(1, micro):.4f}, "
                  f"{time.time() - t0:.0f}s)")
        return run_dir


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--dataset", required=True,
                    help="dataset directory name under training/dataset/")
    ap.add_argument("--run-name", required=True)
    ap.add_argument("--prompt", default=None,
                    help="system prompt file (default: final prompt)")
    ap.add_argument("--epochs", type=int, default=None)
    ap.add_argument("--base", default=None)
    ap.add_argument("--resume-adapter", default=None,
                    help="continue training an existing LoRA adapter")
    ap.add_argument("--save-every-steps", type=int, default=0,
                    help="also snapshot the adapter every N optimizer steps")
    args = ap.parse_args()
    paths = Paths()
    cfg = LoRAConfig()
    if args.epochs:
        cfg.epochs = args.epochs
    if args.base:
        cfg.base_model = Path(args.base)
    prompt_path = Path(args.prompt) if args.prompt else paths.final_prompt
    system_prompt = prompt_path.read_text().strip()
    ds_dir = paths.train / "dataset" / args.dataset
    files = sorted(ds_dir.glob("*.jsonl"))
    if not files:
        files = sorted((paths.train / "dataset").glob("*.jsonl"))
    trainer = LoRATrainer(cfg, paths)
    trainer.resume_adapter = args.resume_adapter
    trainer.save_every_steps = args.save_every_steps
    trainer.train(files, args.run_name, system_prompt)


if __name__ == "__main__":
    main()
