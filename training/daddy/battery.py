"""Battery loading and result objects.

  Battery    -- loads case files (dev battery or the frozen held-out set)
  Case       -- one test case: user turns, optional mode, per-turn checks
  TurnResult -- one generated reply plus its rubric outcome
  CaseResult -- all turns of a case, pass/fail
  RunResult  -- a full battery run: cases, gates, audits

Run: imported by daddy.runner and daddy.package; no CLI.
"""
import json
from dataclasses import dataclass, field
from pathlib import Path


@dataclass
class Case:
    id: str
    category: str
    turns: list
    checks: dict = field(default_factory=dict)
    turn_checks: dict = field(default_factory=dict)
    mode: str = None

    def checks_for(self, turn_idx):
        merged = dict(self.checks)
        merged.update(self.turn_checks.get(str(turn_idx), {}))
        return merged


@dataclass
class TurnResult:
    user: str
    reply: str
    fails: list = field(default_factory=list)
    warns: list = field(default_factory=list)
    seconds: float = 0.0


@dataclass
class CaseResult:
    case: Case
    turns: list = field(default_factory=list)
    error: str = None

    @property
    def passed(self):
        return self.error is None and all(not t.fails for t in self.turns)

    def to_dict(self):
        return {"id": self.case.id, "category": self.case.category,
                "mode": self.case.mode, "pass": self.passed,
                "error": self.error,
                "turns": [{"user": t.user, "reply": t.reply,
                           "fails": t.fails, "warns": t.warns,
                           "seconds": round(t.seconds, 2)} for t in self.turns]}


@dataclass
class RunResult:
    name: str
    cases: list = field(default_factory=list)
    gates: dict = field(default_factory=dict)
    audits: dict = field(default_factory=dict)
    seconds: float = 0.0

    @property
    def passed_count(self):
        return sum(1 for c in self.cases if c.passed)

    @property
    def pass_rate(self):
        return round(self.passed_count / max(1, len(self.cases)), 3)

    @property
    def all_gates_pass(self):
        return all(self.gates.values())

    def summary(self):
        turn_secs = sorted(t.seconds for c in self.cases for t in c.turns)
        timing = {"median_s": round(turn_secs[len(turn_secs) // 2], 2) if turn_secs else 0.0,
                  "worst_s": round(turn_secs[-1], 2) if turn_secs else 0.0,
                  "turns_over_ceiling": sum(1 for c in self.cases for t in c.turns
                                            if any(f.startswith("timing:") for f in t.fails))}
        return {"run": self.name, "cases": len(self.cases),
                "passed": self.passed_count, "pass_rate": self.pass_rate,
                "gates": self.gates, "all_gates_pass": self.all_gates_pass,
                "audits": self.audits, "seconds": round(self.seconds, 1),
                "timing": timing}


class Battery:
    """A loadable set of test cases. The held-out battery is loaded with
    the exact same class but a different file -- and is only ever loaded
    by the final evaluation, never during iteration."""

    def __init__(self, cases):
        self.cases = cases

    @classmethod
    def from_files(cls, base_dir, filenames):
        cases = []
        for fn in filenames:
            data = json.loads(Path(base_dir, fn).read_text())
            for raw in data["cases"]:
                cases.append(Case(id=raw["id"], category=raw["category"],
                                  turns=raw["turns"], checks=raw.get("checks", {}),
                                  turn_checks=raw.get("turn_checks", {}),
                                  mode=raw.get("mode")))
        return cls(cases)

    def filter(self, ids):
        keep = set(ids)
        return Battery([c for c in self.cases if c.id in keep])

    def __len__(self):
        return len(self.cases)
