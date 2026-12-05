"""Central configuration for the Daddy Nietzsche training pipeline.

All paths and hyperparameters live here so every module reads from one
place. Override via environment variables where sensible.

Run: imported by every other daddy.* module; not a script.
"""
from dataclasses import dataclass, field
from pathlib import Path

TRAIN_DIR = Path("/home/hatch/workspace/distortion-daily/training")
SITE_DIR = Path("/home/hatch/workspace/distortion-daily")


@dataclass
class Paths:
    train: Path = TRAIN_DIR
    site: Path = SITE_DIR
    models: Path = TRAIN_DIR / "models"
    dataset: Path = TRAIN_DIR / "dataset"
    runs: Path = TRAIN_DIR / "runs"
    checkpoints: Path = TRAIN_DIR / "checkpoints"
    llama_bin: Path = TRAIN_DIR / "tools" / "llama.cpp" / "build" / "bin"
    gguf_3b: Path = TRAIN_DIR / "models" / "qwen2.5-3b-instruct-q4_k_m.gguf"
    gguf_15b: Path = TRAIN_DIR / "models" / "qwen2.5-1.5b-instruct-q4_k_m.gguf"
    hf_15b: Path = TRAIN_DIR / "models" / "qwen2.5-1.5b-hf"
    dequant_15b: Path = TRAIN_DIR / "models" / "qwen2.5-1.5b-dequant"
    final_prompt: Path = TRAIN_DIR / "prompt_final.txt"
    battery_dev: tuple = ("battery.json", "battery-long.json")
    battery_heldout: str = "battery-heldout.json"
    brain_js: Path = SITE_DIR / "daddy-brain.js"
    worker_js: Path = SITE_DIR / "worker" / "daddy-worker.js"


@dataclass
class ServerConfig:
    host: str = "127.0.0.1"
    port: int = 8091
    ctx: int = 16384
    threads: int = 4

    @property
    def url(self) -> str:
        return f"http://{self.host}:{self.port}"


@dataclass
class DecodingConfig:
    temperature: float = 0.9
    top_p: float = 0.95
    repeat_penalty: float = 1.12
    max_tokens: int = 220
    frequency_penalty: float = 0.0
    presence_penalty: float = 0.0
    seed: int = None


@dataclass
class LoRAConfig:
    """LoRA fine-tune hyperparameters (CPU-feasible for a 1.5B base)."""
    base_model: str = str(TRAIN_DIR / "models" / "qwen2.5-1.5b-dequant")
    r: int = 16
    alpha: int = 32
    dropout: float = 0.05
    target_modules: tuple = ("q_proj", "k_proj", "v_proj", "o_proj",
                             "gate_proj", "up_proj", "down_proj")
    epochs: int = 2
    lr: float = 1e-4
    batch_size: int = 1
    grad_accum: int = 8
    max_len: int = 1280
    warmup_ratio: float = 0.03
    seed: int = 42


@dataclass
class BalanceConfig:
    """Target example counts per category for a built dataset version."""
    targets: dict = field(default_factory=lambda: {
        "casual": 350, "multiturn": 350, "politics": 350,
        "connoisseur": 250, "philosophy": 250, "legal": 350,
        "corrections": 150, "insults": 150, "factual": 200,
        "modes": 200, "absurd": 150,
    })
    near_dup_threshold: float = 0.62   # token Jaccard on assistant text
    skeleton_cap: int = 3              # max examples per skeleton signature
