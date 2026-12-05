"""Inference server management and the battery eval harness.

  ModelServer  -- owns a llama.cpp server process (start/stop/chat).
  BatteryRunner-- runs a Battery through a chat callable, scores every
                  reply with RubricScorer, then applies the run-level
                  gates via RepetitionAuditor and ProfanityAuditor.

Run standalone:
  python3 -m daddy.runner --prompt prompt_v2.txt --run-name v2-base
"""
import argparse, json, re, subprocess, sys, time, urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from daddy.config import Paths, ServerConfig, DecodingConfig
from daddy.battery import Battery, CaseResult, TurnResult, RunResult

# A turn is "complicated" (15s ceiling) when it asks for length or
# steps; everything else is simple (4s ceiling). Mirrors the shell's
# longAsk pattern so harness and shipped budgets classify alike.
LONG_ASK = re.compile(r"\b(explain|in detail|tell me more|story|rant|essay|"
                      r"describe|elaborate|steps|how do i|what happens if)\b", re.I)
from daddy.conversation import Conversation
from daddy.rubric import (RubricScorer, RepetitionAuditor, ProfanityAuditor,
                          MemeabilitySpotCheck)


class ModelServer:
    """A llama.cpp server process serving one GGUF, OpenAI-style chat."""

    def __init__(self, gguf, paths=None, cfg=None):
        self.gguf = Path(gguf)
        self.paths = paths or Paths()
        self.cfg = cfg or ServerConfig()
        self.proc = None

    def start(self, wait_s=120):
        if self.proc:
            return
        cmd = [str(self.paths.llama_bin / "llama-server"),
               "-m", str(self.gguf), "-c", str(self.cfg.ctx),
               "-t", str(self.cfg.threads),
               "--host", self.cfg.host, "--port", str(self.cfg.port)]
        self.proc = subprocess.Popen(cmd, stdout=subprocess.DEVNULL,
                                     stderr=subprocess.DEVNULL)
        deadline = time.time() + wait_s
        while time.time() < deadline:
            try:
                with urllib.request.urlopen(self.cfg.url + "/health", timeout=3) as r:
                    if r.status == 200:
                        return
            except Exception:
                time.sleep(2)
        raise RuntimeError("llama-server did not become healthy")

    def stop(self):
        if self.proc:
            self.proc.terminate()
            self.proc = None

    def chat(self, messages, decoding=None, timeout=600):
        d = decoding or DecodingConfig()
        payload = {"messages": messages, "temperature": d.temperature,
                   "top_p": d.top_p, "repeat_penalty": d.repeat_penalty,
                   "frequency_penalty": d.frequency_penalty,
                   "presence_penalty": d.presence_penalty,
                   "stop": ["\nUser:", "User:", "\nVisitor:"],
                   "max_tokens": d.max_tokens, "stream": False}
        if d.seed is not None:
            payload["seed"] = d.seed
        body = json.dumps(payload).encode()
        req = urllib.request.Request(self.cfg.url + "/v1/chat/completions",
                                     data=body,
                                     headers={"Content-Type": "application/json"})
        with urllib.request.urlopen(req, timeout=timeout) as r:
            data = json.load(r)
        return data["choices"][0]["message"]["content"].strip()


class BatteryRunner:
    """Runs battery cases through any chat(messages)->str callable."""

    def __init__(self, scorer=None):
        self.scorer = scorer or RubricScorer()

    def run(self, battery, chat_fn, system_prompt, modes, run_name):
        t0 = time.time()
        result = RunResult(name=run_name)
        rep = RepetitionAuditor()
        prof = ProfanityAuditor()
        prof_input = []
        for case in battery.cases:
            conv = Conversation()
            mode_line = modes.get(case.mode) if case.mode else None
            cres = CaseResult(case=case)
            for ti, user_text in enumerate(case.turns):
                conv.add_user(user_text)
                msgs = conv.build_messages(system_prompt, mode_line)
                t_start = time.perf_counter()
                try:
                    reply = chat_fn(msgs)
                except Exception as e:
                    cres.error = str(e)
                    reply = ""
                elapsed = time.perf_counter() - t_start
                conv.add_assistant(reply)
                fails, warns = self.scorer.check(reply, user_text,
                                                 case.checks_for(ti))
                # Timing ceilings (Jacob, hard gates): simple turns
                # (a paragraph or under) must finish in 4s, complicated
                # turns in 15s — send to last token, loaded brain. The
                # harness measures the local llama-server proxy; the
                # scope note in the report says what that does and does
                # not prove about a phone.
                checks_ti = case.checks_for(ti)
                complicated = (checks_ti.get("max_sentences", 3) > 4
                               or bool(LONG_ASK.search(user_text)))
                ceiling = 15.0 if complicated else 4.0
                if elapsed > ceiling:
                    fails.append(f"timing: {elapsed:.1f}s over {ceiling:.0f}s "
                                 f"ceiling ({'complicated' if complicated else 'simple'})")
                cres.turns.append(TurnResult(user_text, reply, fails, warns,
                                             seconds=elapsed))
                rep.add(reply, f"{case.id}#{ti}")
                prof_input.append((case.category, reply))
            result.cases.append(cres)
            print(f"[{case.id}] {'PASS' if cres.passed else 'FAIL'}", flush=True)
        rep_report = rep.report()
        prof_report = prof.audit(prof_input)
        meme_report = MemeabilitySpotCheck().check(prof_input)
        result.gates = compute_gates(result, rep_report, prof_report)
        result.audits = {"repetition": {k: v for k, v in rep_report.items() if k != "clean"},
                         "profanity": prof_report,
                         "memeability": meme_report}
        result.seconds = time.time() - t0
        return result

    def save(self, result, out_dir):
        out = {"summary": result.summary(),
               "results": [c.to_dict() for c in result.cases]}
        p = Path(out_dir, f"{result.name}.json")
        p.write_text(json.dumps(out, indent=1))
        return p


def compute_gates(result, rep_report, prof_report):
    """The full gate table for a scored run. Used for the shown
    (guarded) replies and, via rescore_raw, for the raw model."""
    hard_fails = any(
        f.startswith(("non-answer", "third-person"))
        for c in result.cases for t in c.turns for f in t.fails)
    voice_fails = any(
        f.startswith("generic assistant voice")
        for c in result.cases for t in c.turns for f in t.fails)
    punch_fails = any(
        f.startswith("pulled punch")
        for c in result.cases for t in c.turns for f in t.fails)
    within = {}
    for norm, wheres in rep_report["duplicate_sentences"].items():
        case_ids = [w.split("#")[0] for w in wheres]
        if len(case_ids) != len(set(case_ids)):
            within[norm] = wheres
    return {
        "non_answer_or_third_person_free": not hard_fails,
        "assistant_voice_free": not voice_fails,
        "no_pulled_punches": not punch_fails,
        "zero_duplicate_sentences": not rep_report["duplicate_sentences"],
        "zero_duplicate_openers": not rep_report["duplicate_openers"],
        "zero_within_conversation_repeats": not within,
        "not_sanitized": not prof_report["sanitized"],
    }


def rescore_raw(battery, records, run_name):
    """Rebuild a RunResult from the guard's first-attempt (raw model)
    replies, in the same case/turn order the runner produced them, so
    raw-model gates can be reported next to with-guard gates."""
    scorer = RubricScorer()
    result = RunResult(name=run_name + "-rawmodel")
    rep = RepetitionAuditor()
    prof = ProfanityAuditor()
    prof_input = []
    idx = 0
    for case in battery.cases:
        cres = CaseResult(case=case)
        for ti, user_text in enumerate(case.turns):
            rec = records[idx] if idx < len(records) else {"raw": ""}
            idx += 1
            reply = rec.get("raw") or ""
            fails, warns = scorer.check(reply, user_text,
                                        case.checks_for(ti))
            cres.turns.append(TurnResult(user_text, reply, fails, warns))
            rep.add(reply, f"{case.id}#{ti}")
            prof_input.append((case.category, reply))
        result.cases.append(cres)
    rep_report = rep.report()
    prof_report = prof.audit(prof_input)
    result.gates = compute_gates(result, rep_report, prof_report)
    result.audits = {"repetition": {k: v for k, v in rep_report.items()
                                    if k != "clean"},
                     "profanity": prof_report}
    return result


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--prompt", required=True)
    ap.add_argument("--run-name", required=True)
    ap.add_argument("--gguf", default=None, help="start a server on this GGUF")
    ap.add_argument("--server", default=None, help="use an already-running server URL")
    ap.add_argument("--heldout", action="store_true")
    ap.add_argument("--short", action="store_true",
                    help="dev battery short file only (skip long cases)")
    ap.add_argument("--only", default="")
    ap.add_argument("--temp", type=float, default=0.9)
    ap.add_argument("--repeat-penalty", type=float, default=1.12)
    ap.add_argument("--freq-penalty", type=float, default=0.0)
    ap.add_argument("--pres-penalty", type=float, default=0.0)
    ap.add_argument("--guard", action="store_true",
                    help="wrap generation in the RepetitionGuard")
    ap.add_argument("--guard-seed", type=int, default=1234,
                    help="seed for the guard's per-attempt seed stream; "
                         "vary it across verification runs")
    args = ap.parse_args()

    paths = Paths()
    system_prompt = Path(args.prompt).read_text().strip()
    brain = json.loads(paths.brain_js.read_text().split("=", 1)[1].rstrip().rstrip(";"))
    modes = brain.get("modes", {})
    if args.heldout:
        battery = Battery.from_files(paths.train, [paths.battery_heldout])
    elif args.short:
        battery = Battery.from_files(paths.train, [paths.battery_dev[0]])
    else:
        battery = Battery.from_files(paths.train, list(paths.battery_dev))
    if args.only:
        battery = battery.filter(args.only.split(","))

    base_decoding = DecodingConfig(
        temperature=args.temp, repeat_penalty=args.repeat_penalty,
        frequency_penalty=args.freq_penalty,
        presence_penalty=args.pres_penalty)
    server = None
    srv = None
    if args.gguf:
        server = ModelServer(args.gguf, paths)
        server.start()
        srv = server
    else:
        cfg = ServerConfig()
        if args.server:
            cfg.host, cfg.port = args.server.replace("http://", "").split(":")
            cfg.port = int(cfg.port)
        srv = ModelServer(paths.gguf_3b, paths, cfg)
    chat_fn = lambda m: srv.chat(m, base_decoding)
    guard = None
    if args.guard:
        from daddy.guard import GuardedChat
        guard = GuardedChat(
            lambda m, d: srv.chat(m, d), base_decoding,
            prompt_text=system_prompt, rng_seed=args.guard_seed)
        chat_fn = guard
    try:
        runner = BatteryRunner()
        result = runner.run(battery, chat_fn, system_prompt, modes, args.run_name)
        out_path = runner.save(result, paths.runs)
        summary = result.summary()
        summary["decoding"] = {"temperature": args.temp,
                               "repeat_penalty": args.repeat_penalty,
                               "frequency_penalty": args.freq_penalty,
                               "presence_penalty": args.pres_penalty}
        summary["prompt"] = str(args.prompt)
        if guard is not None:
            summary["guard"] = {
                "calls": len(guard.records),
                "regen": sum(1 for r in guard.records
                             if r["resolution"] == "guard-regen"),
                "strip": sum(1 for r in guard.records
                             if r["resolution"] == "guard-strip"),
                "raw_dup_sentences": sum(len(r["raw_dups"])
                                         for r in guard.records),
            }
            raw_result = rescore_raw(battery, guard.records, args.run_name)
            summary["raw_model"] = raw_result.summary()
            data = json.loads(out_path.read_text())
            data["summary"] = summary
            data["raw_model_results"] = [c.to_dict()
                                         for c in raw_result.cases]
            out_path.write_text(json.dumps(data, indent=1))
            log_path = Path(paths.runs, f"{args.run_name}-guardlog.jsonl")
            with log_path.open("w") as fh:
                for rec in guard.records:
                    fh.write(json.dumps(rec) + "\n")
        print(json.dumps(summary, indent=1))
    finally:
        if server:
            server.stop()


if __name__ == "__main__":
    main()
