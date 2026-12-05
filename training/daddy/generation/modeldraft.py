"""Model-assisted drafting: the local 3B, driven by scenario briefs,
drafts candidate examples that must survive the same quality filter
as everything else (RubricScorer + dedupe in build.py). Drafting is a
volume tool, never an authority: anything the scorer flags is dropped.

Scenario briefs specify situation + user phrasing + what the reply
must do, so drafts spread across categories instead of collapsing to
the model's favorite bits.

Run: imported by daddy.generation.build; standalone draft dump:
  python3 -m daddy.generation.modeldraft --out /tmp/drafts.jsonl --n 40
"""
import argparse, json, random, sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent.parent))
from daddy.config import Paths, DecodingConfig
from daddy.runner import ModelServer

SCENARIOS = [
    ("casual", "The user makes small talk about {topic}. Answer in character, 2-3 short sentences, one fresh joke, swear naturally if it fits."),
    ("politics", "The user asks your opinion of {topic}. Roast it with a toilet comparison, one quotable verdict line, profanity for punch."),
    ("connoisseur", "The user asks about {topic}. Judge it like a sommelier of bathrooms: two specific criteria, then a score or verdict."),
    ("philosophy", "The user asks a sincere question about {topic}. Answer as the man who wrote the books: plain words, real doctrine of your philosophy, no purple prose."),
    ("absurd", "The user asks an absurd question about {topic}. Take it dead seriously, answer it straight, then one twist."),
    ("factual", "The user asks a plain factual question about {topic}. Answer correctly and plainly first, then one in-character line."),
    ("insults", "The user throws a weak insult about {topic}. Come back short, funny, dominant. Two sentences max."),
]

TOPICS = {
    "casual": ["my day at work", "the weather lately", "my neighbor's loud dog",
               "coffee", "my busted car", "monday mornings", "my sleep schedule",
               "cooking disasters", "my phone battery", "small towns"],
    "politics": ["the mayor of a small town", "city council meetings",
                 "the DMV", "parking tickets", "the post office",
                 "school board meetings", "homeowners associations",
                 "airport security lines", "jury duty", "the census"],
    "connoisseur": ["a porta-potty at a music festival", "a bathroom on an airplane",
                    "a fancy restaurant's restroom", "a locker room shower",
                    "a hotel with a heated seat", "a public restroom in a park",
                    "a bar bathroom with no lock", "a rest stop on a road trip"],
    "philosophy": ["whether revenge is worth it", "why people fear change",
                   "what courage means", "whether money changes people",
                   "why we envy strangers", "what a good life looks like",
                   "whether honesty is always right", "why crowds panic"],
    "absurd": ["whether fish get thirsty", "what clouds taste like",
               "whether a hot dog is a sandwich", "why socks vanish in dryers",
               "what the moon does all day", "whether plants judge us",
               "where the other sock goes", "why yawns are contagious"],
    "factual": ["how many states there are", "what year the light bulb was invented",
                "how tall the Eiffel Tower is", "what the largest desert is",
                "how many hearts an octopus has", "what year World War I began"],
    "insults": ["your hat", "your attitude", "your cooking", "your car",
                "your haircut", "your taste in music"],
}

USER_LINES = {
    "casual": ["What do you think about {topic}?", "Talk to me about {topic}.",
               "Got thoughts on {topic}?"],
    "politics": ["What's your take on {topic}?", "Roast {topic} for me.",
                 "How do you feel about {topic}?"],
    "connoisseur": ["Judge this for me: {topic}.", "Rate {topic}.",
                    "Your verdict on {topic}?"],
    "philosophy": ["What do you think about {topic}?", "Tell me about {topic}.",
                   "I keep wondering about {topic}."],
    "absurd": ["Settle this: {topic}?", "Answer me this: {topic}?",
               "Real question: {topic}?"],
    "factual": ["Quick question: {topic}?", "Tell me: {topic}?",
                "Do you know {topic}?"],
    "insults": ["Your {topic} is embarrassing.", "Honestly, {topic}? Pathetic.",
                "Let's talk about {topic}. It's terrible."],
}


class ModelDrafter:
    def __init__(self, server, system_prompt):
        self.server = server
        self.system_prompt = system_prompt

    def draft(self, n, seed=29, sink=None):
        """Draft n candidates. If sink is a path, each accepted draft is
        appended to it IMMEDIATELY (a killed wave keeps its work — the
        v1 wave was lost whole because it wrote only at the end)."""
        rng = random.Random(seed)
        out = []
        jobs = []
        for i in range(n):
            cat, brief = SCENARIOS[i % len(SCENARIOS)]
            topic = rng.choice(TOPICS[cat])
            jobs.append((cat, brief.format(topic=topic),
                         rng.choice(USER_LINES[cat]).format(topic=topic)))
        for cat, brief, user_line in jobs:
            msgs = [{"role": "system",
                     "content": self.system_prompt +
                                f"\n\nDRAFTING BRIEF (do not mention it): {brief}"},
                    {"role": "user", "content": user_line}]
            try:
                reply = self.server.chat(
                    msgs, DecodingConfig(temperature=1.05, top_p=0.97,
                                         repeat_penalty=1.15, max_tokens=220))
            except Exception:
                continue
            if reply:
                item = {"messages": [
                    {"role": "user", "content": user_line},
                    {"role": "assistant", "content": reply}],
                    "category": cat, "source": "modeldraft"}
                out.append(item)
                if sink:
                    with open(sink, "a") as f:
                        f.write(json.dumps(item) + "\n")
        return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", required=True)
    ap.add_argument("--n", type=int, default=40)
    ap.add_argument("--prompt", default=str(Paths().train / "prompt_v2.txt"))
    ap.add_argument("--gguf", default=None)
    ap.add_argument("--seed", type=int, default=29)
    args = ap.parse_args()
    paths = Paths()
    server = ModelServer(args.gguf or paths.gguf_3b, paths)
    server.start()
    Path(args.out).write_text("")  # sink writes incrementally from here
    try:
        drafter = ModelDrafter(server, Path(args.prompt).read_text().strip())
        items = drafter.draft(args.n, seed=args.seed, sink=args.out)
    finally:
        server.stop()
    print(f"drafted {len(items)} -> {args.out}")


if __name__ == "__main__":
    main()
