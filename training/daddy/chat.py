"""Interactive chat testing against a local model server.

  ChatSession -- a REPL holding a daddy.conversation.Conversation
                 (history + MemoryStore), so thread-holding and memory
                 can be exercised by hand exactly as the site shell
                 will exercise them.

Run:
  python3 -m daddy.chat --prompt prompt_v2.txt [--gguf <file>]
Type 'quit' to exit, '/memory' to dump extracted facts.
"""
import argparse, sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from daddy.config import Paths, DecodingConfig
from daddy.conversation import Conversation
from daddy.runner import ModelServer


class ChatSession:
    def __init__(self, chat_fn, system_prompt, mode_line=None):
        self.chat_fn = chat_fn
        self.system_prompt = system_prompt
        self.mode_line = mode_line
        self.conv = Conversation()

    def say(self, user_text):
        self.conv.add_user(user_text)
        msgs = self.conv.build_messages(self.system_prompt, self.mode_line)
        reply = self.chat_fn(msgs)
        self.conv.add_assistant(reply)
        return reply

    def repl(self):
        print("Daddy Nietzsche — local test session. 'quit' exits.")
        while True:
            try:
                line = input("you> ").strip()
            except EOFError:
                break
            if line.lower() in ("quit", "exit"):
                break
            if line == "/memory":
                print(self.conv.memory.prompt_block() or "(no facts yet)")
                continue
            if not line:
                continue
            print("daddy> " + self.say(line))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--prompt", required=True)
    ap.add_argument("--gguf", default=None)
    args = ap.parse_args()
    paths = Paths()
    server = ModelServer(args.gguf or paths.gguf_3b, paths)
    server.start()
    try:
        session = ChatSession(
            lambda m: server.chat(m, DecodingConfig()),
            Path(args.prompt).read_text().strip())
        session.repl()
    finally:
        server.stop()


if __name__ == "__main__":
    main()
