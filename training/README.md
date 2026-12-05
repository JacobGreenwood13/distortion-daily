# Daddy Nietzsche — training pipeline

Everything that builds, trains, evaluates, and packages the Daddy
Nietzsche brain. The Python fine-tune is the product; the site's
`daddy.js` is only a thin delivery shell that loads the in-browser
neural network (WebLLM) and passes conversation + memory to it.

## Layout

```
training/
  daddy/                  the package (all classes below)
    config.py             Paths / ServerConfig / DecodingConfig /
                          LoRAConfig / BalanceConfig — one config home
    rubric.py             RubricScorer, RepetitionAuditor,
                          ProfanityAuditor, MemeabilitySpotCheck
    battery.py            Battery / Case / TurnResult / RunResult
    conversation.py       Conversation (history + rolling summary),
                          MemoryStore (facts + corrections) — mirrors
                          the localStorage layer in daddy.js
    runner.py             ModelServer (llama.cpp), BatteryRunner
    dedupe.py             Deduplicator, NearDuplicateFilter
    data.py               ChatTokenizer, ChatDataset (completions-only
                          label masking)
    train.py              LoRATrainer, CheckpointManager
    gguf2hf.py            GGUF -> HF safetensors (streaming, sharded)
    chat.py               ChatSession REPL for hand-testing
    package.py            BrainPackager (syncs daddy-brain.js +
                          worker), MLCPackager (shipping assessment)
    generation/
      seed.py             SeedLibrary (hand-written batches)
      programmatic.py     combinatorial generators (wide skeletons)
      modeldraft.py       ModelDrafter (local-model drafts, filtered)
      build.py            DatasetBuilder, ExampleStore
  dataset/                batch*.jsonl (hand seed), <version>/ (built
                          datasets), CHANGELOG.md
  battery.json            dev battery (short cases)
  battery-long.json       dev battery (long conversations)
  battery-heldout.json    HELD-OUT battery — never tuned on; run once
  prompt_v*.txt           system-prompt iterations (v1 = shipped
                          baseline, v2 = Daddy/memeability revision)
  prompt_final.txt        the prompt the final run trains + ships with
  humor-notes.md          humor-mechanics research encoded in data
  models/                 GGUFs + dequantized HF weights
  runs/                   battery run results (JSON)
  checkpoints/            LoRA runs (adapter per epoch + ledger)
  tools/llama.cpp/        inference engine (built from source)
  venv/                   torch / transformers / peft environment
```

## Pipeline (rerun any stage)

1. **Serve a model** (eval + drafting):
   `daddy.runner.ModelServer` wraps `llama-server` (Qwen2.5-3B GGUF
   for eval parity with the site's 3B-class target).
2. **Prompt iteration** (dev battery only):
   `python3 -m daddy.runner --prompt prompt_v2.txt --run-name v2-base --gguf models/qwen2.5-3b-instruct-q4_k_m.gguf`
3. **Build a dataset version**:
   `python3 -m daddy.generation.build --version v2 --notes "..." [--drafts drafts.jsonl]`
   (seed + programmatic + drafts → RubricScorer filter → exact dedupe
   → near-duplicate/skeleton filter → balance report → CHANGELOG)
4. **Draft with the local model** (optional volume):
   `python3 -m daddy.generation.modeldraft --out drafts.jsonl --n 300`
5. **Train** (LoRA on Qwen2.5-1.5B dequantized from its GGUF):
   `python3 -m daddy.train --dataset v2 --run-name lora-v2 --prompt prompt_final.txt`
   Checkpoints land per epoch in `checkpoints/lora-v2/`; the ledger
   (`checkpoints.json`) records battery scores — keep the BEST, not
   the last.
6. **Evaluate a checkpoint**: convert/serve it via llama-server and
   run the dev battery through `daddy.runner` (same harness as the
   base model, so before/after is apples-to-apples).
7. **Held-out**: run `battery-heldout.json` ONCE at the very end
   (`--heldout`). Never tune on it.
8. **Package**: `python3 -m daddy.package --prompt prompt_final.txt`
   syncs the brain into `daddy-brain.js` and `worker/daddy-worker.js`.
   Nothing deploys from here — Jacob approves and ships manually.

## Hard gates (a run passes only if ALL hold)

- ≥90% of dev-battery cases pass the rubric
- zero duplicate sentences, zero duplicate openers (RepetitionAuditor)
- zero non-answers, zero third-person narration
- profanity audit not sanitized (ProfanityAuditor)
- memeability spot-check reported (target ≥40% standalone lines)

## Memory notes for this VM (~6GB shared RAM, ~1.5 vCPU)

- Never run an HF model load concurrently with llama-server (OOM).
- Training loads the base in bf16 WITH gradient checkpointing
  (both are load-bearing on this box).
- GGUF downloads: never resume across sessions — a spliced file
  loads fine and generates gibberish. One clean transfer, verified
  by a generation smoke test.

## Training protocol — INCREMENTAL, always (Jacob's order, 2026-12-05)

Train in small slices, never the whole dataset at once. Cramming the
full dataset into one run is what crashed and burned the day's runs.

1. Stage the dataset into ordered slices (one batch file ≈ one slice).
2. Train ONE slice → snapshot (per-2-step checkpointing stays on).
3. Run the battery eval on that checkpoint (full gate table, not one
   number).
4. Only then feed the next slice, resuming from the last checkpoint.
5. A slice that regresses any gate gets diagnosed before the next
   slice goes in — gates are never traded against each other.

This protocol governs every future training run, on whatever hardware
comes next.
