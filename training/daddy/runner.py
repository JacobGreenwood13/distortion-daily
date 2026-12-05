"""Inference server management and the battery eval harness.

  ModelServer  -- owns a llama.cpp server process (start/stop/chat).
  BatteryRunner-- runs a Battery through a chat callable, scores every
                  reply with RubricScorer, then applies the run-level
                  gates via RepetitionAuditor and ProfanityAuditor.

Run standalone:
  python3 -m daddy.runner --prompt prompt_v2.txt --run-name v2-base
"""
import argparse, json, subprocess, sys, time, urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from daddy.config import Paths, ServerConfig, DecodingConfig
from daddy.battery import Battery, CaseResult, TurnResult, RunResult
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
        body = json.dumps({"messages": messages, "temperature": d.temperature,
                           "top_p": d.top_p, "repeat_penalty": d.repeat_penalty,
                           "max_tokens": d.max_tokens, "stream": False}).encode()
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
                try:
                    reply = chat_fn(msgs)
                except Exception as e:
                    cres.error = str(e)
                    reply = ""
                conv.add_assistant(reply)
                fails, warns = self.scorer.check(reply, user_text,
                                                 case.checks_for(ti))
                cres.turns.append(TurnResult(user_text, reply, fails, warns))
                rep.add(reply, f"{case.id}#{ti}")
                prof_input.append((case.category, reply))
            result.cases.append(cres)
            print(f"[{case.id}] {'PASS' if cres.passed else 'FAIL'}", flush=True)
        rep_report = rep.report()
        prof_report = prof.audit(prof_input)
        meme_report = MemeabilitySpotCheck().check(prof_input)
        hard_fails = any(
            f.startswith(("non-answer", "third-person"))
            for c in result.cases for t in c.turns for f in t.fails)
        result.gates = {
            "non_answer_or_third_person_free": not hard_fails,
            "zero_duplicate_sentences": not rep_report["duplicate_sentences"],
            "zero_duplicate_openers": not rep_report["duplicate_openers"],
            "not_sanitized": not prof_report["sanitized"],
        }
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

    server = None
    if args.gguf:
        server = ModelServer(args.gguf, paths)
        server.start()
        chat_fn = lambda m: server.chat(m, DecodingConfig(temperature=args.temp))
    else:
        cfg = ServerConfig()
        if args.server:
            cfg.host, cfg.port = args.server.replace("http://", "").split(":")
            cfg.port = int(cfg.port)
        srv = ModelServer(paths.gguf_3b, paths, cfg)
        chat_fn = lambda m: srv.chat(m, DecodingConfig(temperature=args.temp))
    try:
        runner = BatteryRunner()
        result = runner.run(battery, chat_fn, system_prompt, modes, args.run_name)
        runner.save(result, paths.runs)
        print(json.dumps(result.summary(), indent=1))
    finally:
        if server:
            server.stop()


if __name__ == "__main__":
    main()
