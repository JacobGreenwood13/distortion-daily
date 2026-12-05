"""Convert a Qwen2.5 GGUF (quantized) into an HF safetensors directory.

Why: the 3.1GB safetensors download is proxy-throttled; the 1.0GB
Q4_K_M GGUF is not much slower to fetch and dequantizes cleanly to
bf16 weights that LoRA training can consume (the standard QLoRA-style
starting point, minus keeping the quantization).

Usage:
  python3 -m daddy.gguf2hf --gguf models/qwen2.5-1.5b-instruct-q4_k_m.gguf \
      --ref models/qwen2.5-1.5b-hf --out models/qwen2.5-1.5b-dequant
(--ref supplies config.json + tokenizer files, copied across.)
"""
import argparse, json, shutil
from pathlib import Path

import numpy as np


def map_name(gguf_name):
    n = gguf_name
    if n == "token_embd.weight":
        return "model.embed_tokens.weight"
    if n == "output_norm.weight":
        return "model.norm.weight"
    if n == "output.weight":
        return "lm_head.weight"
    if n.startswith("blk."):
        parts = n.split(".")
        layer = parts[1]
        rest = ".".join(parts[2:])
        table = {
            "attn_norm.weight": "input_layernorm.weight",
            "ffn_norm.weight": "post_attention_layernorm.weight",
            "attn_q.weight": "self_attn.q_proj.weight",
            "attn_q.bias": "self_attn.q_proj.bias",
            "attn_k.weight": "self_attn.k_proj.weight",
            "attn_k.bias": "self_attn.k_proj.bias",
            "attn_v.weight": "self_attn.v_proj.weight",
            "attn_v.bias": "self_attn.v_proj.bias",
            "attn_output.weight": "self_attn.o_proj.weight",
            "ffn_gate.weight": "mlp.gate_proj.weight",
            "ffn_up.weight": "mlp.up_proj.weight",
            "ffn_down.weight": "mlp.down_proj.weight",
        }
        if rest in table:
            return f"model.layers.{layer}.{table[rest]}"
    return None


def convert(gguf_path, ref_dir, out_dir):
    import gguf  # pip package 'gguf'
    import torch
    from safetensors.torch import save_file

    ref_dir, out_dir = Path(ref_dir), Path(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    cfg = json.loads((ref_dir / "config.json").read_text())
    hidden = cfg["hidden_size"]

    reader = gguf.GGUFReader(str(gguf_path))
    skipped = []
    # Stream into safetensors shards (~400MB each) so peak memory stays
    # low enough to coexist with a running llama-server: dequantize one
    # tensor at a time, flush a shard whenever the buffer fills.
    shard, shard_bytes, weight_map = {}, 0, {}
    shard_idx = 0
    total_bytes = 0

    def flush():
        nonlocal shard, shard_bytes, shard_idx
        if not shard:
            return
        shard_idx += 1
        name = f"model-{shard_idx:05d}.safetensors"
        save_file(shard, str(out_dir / name), metadata={"format": "pt"})
        for k, v in shard.items():
            weight_map[k] = name
            nonlocal_total[0] += v.numel() * v.element_size()
        shard, shard_bytes = {}, 0

    nonlocal_total = [0]
    emb_shape = None
    for t in reader.tensors:
        hf_name = map_name(t.name)
        if hf_name is None:
            skipped.append(t.name)
            continue
        # gguf-py returns raw quantized bytes in .data; dequantize
        # explicitly. Dequantized 2D arrays come back in (out, in)
        # order, which is exactly the HF layout. Unquantized tensors
        # arrive as plain floats in the same orientation.
        if t.tensor_type in (gguf.GGMLQuantizationType.F32,
                             gguf.GGMLQuantizationType.F16,
                             gguf.GGMLQuantizationType.BF16):
            arr = np.array(t.data)
            if arr.ndim == 2 and arr.shape[0] == t.shape[0]:
                arr = arr.T
        else:
            arr = gguf.quants.dequantize(np.array(t.data), t.tensor_type)
        tensor = torch.from_numpy(np.ascontiguousarray(arr)).to(torch.bfloat16)
        del arr
        if hf_name == "model.embed_tokens.weight":
            emb_shape = tuple(tensor.shape)
        shard[hf_name] = tensor
        shard_bytes += tensor.numel() * tensor.element_size()
        if shard_bytes > 400 * 1024 * 1024:
            flush()
    flush()
    assert emb_shape and emb_shape[1] == hidden, \
        f"embedding shape wrong: {emb_shape} vs hidden {hidden}"
    if shard_idx == 1:
        # single shard: rename to the plain filename, no index needed
        (out_dir / "model-00001.safetensors").rename(
            out_dir / "model.safetensors")
    else:
        index = {"metadata": {"total_size": nonlocal_total[0]},
                 "weight_map": weight_map}
        (out_dir / "model.safetensors.index.json").write_text(
            json.dumps(index, indent=1))
    tensors = weight_map  # for the summary line below
    for f in ("config.json", "generation_config.json", "tokenizer.json",
              "tokenizer_config.json", "vocab.json", "merges.txt"):
        src = ref_dir / f
        if src.exists():
            shutil.copy(src, out_dir / f)
    print(f"converted {len(tensors)} tensors, skipped {skipped}, "
          f"emb {emb_shape} -> {out_dir}")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--gguf", required=True)
    ap.add_argument("--ref", required=True)
    ap.add_argument("--out", required=True)
    args = ap.parse_args()
    convert(args.gguf, args.ref, args.out)


if __name__ == "__main__":
    main()
