"""Dataset loading and tokenization for the Daddy LoRA fine-tune.

  ChatTokenizer -- wraps the HF tokenizer; renders conversations with
                   the model's chat template and builds labels that
                   mask everything except assistant turns (train on
                   completions only).
  ChatDataset   -- a torch Dataset over dataset JSONL files; each line
                   is {"messages": [...]}; the run's system prompt is
                   prepended when an example has no system message.

Run: imported by daddy.train; no CLI.
"""
import json, random
from pathlib import Path

import torch
from torch.utils.data import Dataset


class ChatTokenizer:
    def __init__(self, tokenizer, max_len=1024):
        self.tok = tokenizer
        self.max_len = max_len

    @classmethod
    def from_pretrained(cls, model_dir, max_len=1024):
        from transformers import AutoTokenizer
        tok = AutoTokenizer.from_pretrained(str(model_dir))
        if tok.pad_token is None:
            tok.pad_token = tok.eos_token
        return cls(tok, max_len=max_len)

    def _render_ids(self, messages, add_generation_prompt=False):
        out = self.tok.apply_chat_template(
            messages, tokenize=True,
            add_generation_prompt=add_generation_prompt)
        # transformers 5.x returns a BatchEncoding; older returns a list
        if not isinstance(out, list):
            out = out["input_ids"]
        return list(out)

    def encode_example(self, messages):
        """Returns (input_ids, labels) with non-assistant tokens masked."""
        full_ids = self._render_ids(messages)
        labels = [-100] * len(full_ids)
        # Walk message boundaries: render prefixes to locate each
        # assistant turn's token span.
        for i, msg in enumerate(messages):
            if msg["role"] != "assistant":
                continue
            prefix = self._render_ids(messages[:i], add_generation_prompt=True)
            upto = self._render_ids(messages[:i + 1])
            start, end = len(prefix), len(upto)
            for j in range(start, min(end, len(labels))):
                labels[j] = full_ids[j]
        if len(full_ids) > self.max_len:
            # Truncate the MIDDLE (oldest turns), never the head: the
            # system prompt span must survive intact or the example
            # trains the model to answer without its instructions.
            sys_end = 0
            if messages and messages[0]["role"] == "system":
                sys_end = len(self._render_ids(messages[:1]))
            overflow = len(full_ids) - self.max_len
            full_ids = full_ids[:sys_end] + full_ids[sys_end + overflow:]
            labels = labels[:sys_end] + labels[sys_end + overflow:]
        return full_ids, labels


class ChatDataset(Dataset):
    def __init__(self, jsonl_paths, chat_tok, system_prompt=None, seed=13):
        self.chat_tok = chat_tok
        self.examples = []
        for p in jsonl_paths:
            for line in Path(p).read_text().splitlines():
                line = line.strip()
                if line:
                    self.examples.append(json.loads(line))
        rng = random.Random(seed)
        rng.shuffle(self.examples)
        self.system_prompt = system_prompt
        self._cache = {}

    def __len__(self):
        return len(self.examples)

    def __getitem__(self, idx):
        if idx in self._cache:
            return self._cache[idx]
        msgs = list(self.examples[idx]["messages"])
        if self.system_prompt and (not msgs or msgs[0]["role"] != "system"):
            msgs = [{"role": "system", "content": self.system_prompt}] + msgs
        ids, labels = self.chat_tok.encode_example(msgs)
        item = {"input_ids": ids, "labels": labels}
        self._cache[idx] = item
        return item


def collate(batch, pad_id):
    maxlen = max(len(b["input_ids"]) for b in batch)
    input_ids, labels, attn = [], [], []
    for b in batch:
        n = len(b["input_ids"])
        pad = maxlen - n
        input_ids.append(b["input_ids"] + [pad_id] * pad)
        labels.append(b["labels"] + [-100] * pad)
        attn.append([1] * n + [0] * pad)
    return {"input_ids": torch.tensor(input_ids),
            "labels": torch.tensor(labels),
            "attention_mask": torch.tensor(attn)}
