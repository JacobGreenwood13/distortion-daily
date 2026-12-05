"""Conversation state: history + memory, as objects.

  Conversation -- one chat thread. Holds the full message history,
                  a rolling summary of older turns (used when the live
                  window fills), and a MemoryStore of durable facts.
  MemoryStore  -- compact per-visitor memory: facts the visitor stated
                  (name, likes, situation) and corrections they issued.
                  This mirrors the site-side localStorage layer in
                  daddy.js so the behavior tested here is the behavior
                  that ships.

Run: imported by daddy.runner, daddy.chat, and the training scripts.
"""
import json
import re

CORRECTION_PATTERNS = [
    (r"\bstop (saying|calling|doing)\b", "stop"),
    (r"\bdon'?t (say|call|use|do)\b", "avoid"),
    (r"\byou is not\b|\byou are not\b|\bnot he\b", "identity"),
    (r"\bfirst person\b", "style"),
    (r"\bin english\b|\bsimpler\b|\bplain english\b", "simplify"),
    (r"\btoo long\b|\bshorter\b", "shorter"),
    (r"\bswear(ing)? (more|less)\b|\bmore swearing\b|\bless swearing\b", "profanity"),
]

FACT_PATTERNS = [
    (r"\b[Mm]y name is ([A-Z][a-z]+)", "name"),
    (r"\b[Ii]'?m ([A-Z][a-z]+)\b", "name"),
    (r"\bi (?:work as|am) an? ([a-z ]{3,30}?)(?:\.|,|$)", "job"),
    (r"\bi live in ([A-Z][a-zA-Z ]+?)(?:\.|,|$)", "lives_in"),
    (r"\bi(?:'m| am) moving to ([A-Z][a-zA-Z ]+?)(?:\.|,|$)", "moving_to"),
    (r"\bi hate ([a-z ]{3,25}?)(?:\.|,|$)", "hates"),
    (r"\bi (?:love|like) ([a-z ]{3,25}?)(?:\.|,|$)", "likes"),
    (r"\bmy (?:landlord|boss|mechanic|neighbor)(?:,? ([A-Z][a-z.]+ ?[A-Z]?[a-z]+))?", "people"),
]


class MemoryStore:
    """Durable per-visitor memory. Serializes to/from a compact dict
    (the site stores the same shape in localStorage)."""

    MAX_FACTS = 24
    MAX_CORRECTIONS = 12

    def __init__(self, facts=None, corrections=None):
        self.facts = facts or {}          # key -> value (latest wins)
        self.corrections = corrections or []  # list of short strings

    def observe_user(self, text):
        """Extract durable facts and corrections from a user message."""
        for pat, _kind in CORRECTION_PATTERNS:
            if re.search(pat, text, re.I):
                note = text.strip().rstrip(".")
                if note and note not in self.corrections:
                    self.corrections.append(note[:120])
                break
        for pat, key in FACT_PATTERNS:
            m = re.search(pat, text)
            if m and m.group(1):
                self.facts[key] = m.group(1).strip()
        self.corrections = self.corrections[-self.MAX_CORRECTIONS:]
        if len(self.facts) > self.MAX_FACTS:
            self.facts = dict(list(self.facts.items())[-self.MAX_FACTS:])

    def prompt_block(self):
        """Rendered into the system prompt so the model visibly uses it."""
        lines = []
        if self.facts:
            facts = "; ".join(f"{k}: {v}" for k, v in self.facts.items())
            lines.append(f"WHAT YOU REMEMBER ABOUT THIS PERSON: {facts}. "
                         "Use it naturally when it fits. Do not recite the list.")
        if self.corrections:
            corr = " | ".join(self.corrections)
            lines.append(f"CORRECTIONS THIS PERSON GAVE YOU (honor them): {corr}")
        return "\n".join(lines)

    def to_dict(self):
        return {"facts": self.facts, "corrections": self.corrections}

    @classmethod
    def from_dict(cls, d):
        return cls(facts=d.get("facts", {}), corrections=d.get("corrections", []))

    def to_json(self):
        return json.dumps(self.to_dict())

    @classmethod
    def from_json(cls, s):
        return cls.from_dict(json.loads(s))


class Conversation:
    """A full conversation thread with a bounded live window.

    The model sees: system prompt + rolling summary of older turns +
    the most recent `window` messages + memory block. When the window
    fills, the oldest messages fold into the summary text.
    """

    def __init__(self, memory=None, window=24, profile=None):
        self.messages = []            # full history, user/assistant dicts
        self.summary = ""             # rolling summary of folded turns
        self.memory = memory or MemoryStore()
        self.window = window
        # session-only code-switching profile (daddy.profile); never
        # persisted, dies with this Conversation object
        from daddy.profile import SessionProfile
        self.profile = profile or SessionProfile()

    def add_user(self, text):
        self.memory.observe_user(text)
        self.profile.observe(text)
        self.messages.append({"role": "user", "content": text})
        self._fold()

    def add_assistant(self, text):
        self.messages.append({"role": "assistant", "content": text})
        self._fold()

    def _fold(self):
        while len(self.messages) > self.window:
            old = self.messages[:4]
            del self.messages[:4]
            digest = " ".join(
                f"{'Visitor' if m['role'] == 'user' else 'Daddy'}: {m['content'][:110]}"
                for m in old)
            self.summary = (self.summary + " " + digest).strip()[-2400:]

    def build_messages(self, system_prompt, mode_line=None):
        sys = system_prompt
        if mode_line:
            sys += "\n\nMODE: " + mode_line
        block = self.memory.prompt_block()
        if block:
            sys += "\n\n" + block
        pblock = self.profile.prompt_block()
        if pblock:
            sys += "\n\n" + pblock
        if self.summary:
            sys += ("\n\nEARLIER IN THIS CONVERSATION (summary, oldest first): "
                    + self.summary)
        return [{"role": "system", "content": sys}] + list(self.messages)
