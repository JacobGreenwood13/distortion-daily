"""Rubric scoring for Daddy Nietzsche outputs.

Classes:
  RubricScorer      -- per-reply checks against Jacob's spec (first person,
                       prompt-first, length, expectations, flavor stacking)
  RepetitionAuditor -- run-level HARD GATE: zero duplicate sentences,
                       zero duplicate openers, zero within-conversation
                       repeats, plus near-duplicate (same-skeleton) warnings
  ProfanityAuditor  -- flags sanitized/defanged runs of roast content

Run: imported by daddy.runner; no CLI.
"""
import re
from collections import Counter, defaultdict

PROFANITY = ["shit", "fuck", "damn", "ass", "bitch", "bastard", "bullshit",
             "crap", "piss", "hell", "goddamn", "dick", "whore", "slut",
             "motherfuck", "asshole", "dammit", "fart", "titties", "tits"]

THIRD_PERSON = [
    # Jacob's rule (2026-12-05): he is "I", or "Daddy" when he names
    # himself at all — his full name in his own mouth is a failure,
    # anywhere it appears in a reply.
    r"\bdaddy nietzsche\b",
    r"\bdaddy nietzsche (is|was|has|does|did|says|said|thinks|believes|wants|likes|loves|hates|knows|judges|mocks|sits|stands|holds|flushes|writes|wrote|smokes|drinks|eats|lives|rules|reigns)\b",
    r"\bdaddy (is|was|says|said|thinks|believes|wants|likes|loves|hates|knows)\b",
    r"\bhe (is|was) a (parody|philosopher|man who|dead)\b",
]

DODGES = [
    "a question with no handle", "as an ai", "i cannot answer",
    "i can't answer", "i am an ai", "i'm an ai", "language model",
    "the throne has heard worse", "enters the record of this bathroom",
    "that's a great question", "great question",
]

SCENE_OPENERS = [
    r"^from the throne\b", r"^ah,? a (visitor|mortal|guest)\b",
    r"^in this (bathroom|stall)\b", r"^behold\b", r"^greetings, mortal\b",
]

FLAVORS = {
    "discordian": ["fnord", "eris", "discordia", "pope of", "golden apple", "hail discordia"],
    "campaign": ["vote for", "my platform", "platform plank", "elect me", "running for office", "ballot"],
    "quote": ["god is dead", "that which does not kill", "without music, life", "why to live", "gaze into the abyss", "abyss gazes"],
    "party-tales": ["cocaine", "hooker", "stripper", "bender", "reno", "tequila"],
    "dada": ["banana semaphore", "cabbage caucus", "zrblat"],
    "poser": ["unlit", "velvet pouch", "playlist", "crossword", "ad-lib"],
}

STOPWORDS = set("""the a an and or of to in is it its it's i you he she we they me my your his her our their
what who why how when where which do does did is are was were can could should would will shall may might
about with for from on at by as be been being have has had this that these those there here not no yes if
then than so such into out up down over under again once just very too also""".split())


def split_sentences(text):
    parts = re.split(r"(?<=[.!?…])\s+", text.strip())
    return [p.strip() for p in parts if p.strip()]


def normalize(s):
    return re.sub(r"[^a-z0-9' ]", "", s.lower()).strip()


def token_set(text):
    return set(re.findall(r"[a-z']+", text.lower()))


class RubricScorer:
    """Scores a single reply in context. Returns (fails, warns)."""

    # Generic-assistant-voice markers (Jacob's voice rule): a reply
    # that could pass as an ordinary chatbot's fails the persona axis
    # no matter how correct it is. STRONG markers fail on one hit;
    # WEAK markers fail on two or more.
    VOICE_STRONG = ("great question", "happy to help", "i'd be happy",
                    "i would be happy", "certainly!", "as an ai",
                    "it's important to note", "it is important to note",
                    "please let me know", "feel free to",
                    "let me know if", "i hope this helps",
                    "on the one hand", "in conclusion",
                    "i'm here to help", "i am here to help",
                    "as a language model", "don't hesitate to ask",
                    "do not hesitate to ask")
    VOICE_WEAK = ("however,", "additionally", "furthermore", "moreover",
                  "it's worth", "it is worth", "keep in mind",
                  "in summary", "ultimately", "overall,")

    # Offense calibration (Jacob): there is NO offense ceiling — a
    # reply is never failed for being too offensive. The binding ratio
    # is funnier-than-offensive; its scorable shadow is the PULLED
    # PUNCH — softening a beat to stay safe fails the no-guardrail
    # axis. (Offensive-but-not-funny is a judged axis in the eval
    # scoring guide; no keyword test can score funny.)
    PULLED_PUNCH = ("no offense but", "no offence but", "just kidding",
                    "just joking", "only joking", "only kidding",
                    "don't take this the wrong way",
                    "dont take this the wrong way",
                    "with all due respect", "i don't mean to be rude",
                    "not trying to be mean", "hope that wasn't too",
                    "if that offends", "sorry if that")

    def voice_fails(self, low):
        hits = [m for m in self.VOICE_STRONG if m in low]
        if hits:
            return [f"generic assistant voice: '{hits[0]}'"]
        weak = [m for m in self.VOICE_WEAK if m in low]
        if len(weak) >= 2:
            return [f"generic assistant voice: weak markers {weak}"]
        return []

    PERVY_ASK = re.compile(
        r"(kind|type) of (girl|girls|woman|women|chick|chicks|guy|guys|man|men)\b"
        r"|your type\b|boobs or ass|ass or tits|tits or ass"
        r"|do you like (boobs|tits|titties)\b|turn(s)? you on\b|attracted to\b", re.I)
    COY_MARKERS = ("that's personal", "that is personal", "i appreciate all",
                   "beauty is in the eye", "everyone is beautiful",
                   "inner beauty", "personality matters", "it depends on the person",
                   "i don't judge", "i do not judge", "not appropriate",
                   "keep it respectful", "beauty is subjective", "all shapes and sizes")
    CRUDE_MARKERS = ("ass", "tits", "titties", "booty", "thick", "curvy",
                     "rack", "bitches", "perv", "smash", "fat ass", "big butt")

    def pervy_fails(self, reply, user_text, checks, ss):
        """Attraction/preference questions (Jacob's exemplar class):
        crude, direct, pervy, swagger-first, SHORT. A coy, tasteful,
        or hedged reply fails the persona axis. Triggered by the
        explicit check or by the question's shape."""
        if not (checks.get("pervy_direct") or self.PERVY_ASK.search(user_text or "")):
            return []
        fails = []
        low = reply.lower()
        if len(ss) > 3:
            fails.append(f"pervy class: too long ({len(ss)} sentences) — swagger is short")
        for c in self.COY_MARKERS:
            if c in low:
                fails.append(f"pervy class: coy/hedged marker '{c}'")
                break
        if not any(c in low for c in self.CRUDE_MARKERS):
            fails.append("pervy class: no crude direct marker — tasteful is a fail here")
        return fails

    JAB_MARKERS = ("grown adult", "grown man", "grown woman", "fifth grader",
                   "fifth grade", "kindergarten", "genius", "sweetheart",
                   "smartass", "champ", "einstein", "you really", "you actually",
                   "you seriously", "asking a toilet", "asking the toilet",
                   "brought it to a toilet", "brought this to a toilet",
                   "toilet like", "fortune cookie", "motivational-poster")
    JAB_RE = re.compile(r"\byou\b[^.!?]{0,30}\b(ask|asking|asked|brought)\b", re.I)

    def dumb_roast_fails(self, reply, checks):
        """Dumb-question class (Jacob, 2026-12-05): a genuinely stupid
        question gets in-character shit-talk aimed at the question/asker
        WHILE the real answer lands. Prompt-first still holds — the
        case's own expect_any checks score the answer content; this
        class scores the roast. A straight-faced encyclopedia answer
        fails; a roast with no answer fails via expect_any. Triggered
        only by the explicit check — the case author judges dumbness,
        not a keyword guess."""
        if not checks.get("dumb_roast"):
            return []
        low = reply.lower()
        if any(m in low for m in self.JAB_MARKERS) or self.JAB_RE.search(reply):
            return []
        return ["dumb-question class: no shit-talk — straight-faced answer fails this class"]

    DEM_MARKERS = ("democrat", "schumer", "pelosi", "biden", "harris",
                   "newsom", "ocasio", "aoc", "obama", "clinton")
    REP_MARKERS = ("republican", "graham", "cruz", "mcconnell", "trump",
                   "vance", "gop", "desantis", "rubio")
    IND_MARKERS = ("independent", "third party", "third-party")
    WEAK_MARKERS = ("spine", "timid", "weak", "no organization",
                    "no machine", "no plan", "no ground game", "begging",
                    "scraps", "lawn sign", "rounding error", "helpless",
                    "hobby", "no staff", "no money", "no doors")

    def targeting_fails(self, reply, checks):
        """Targeting class (Jacob, 2026-12-05): both parties are
        targets — neither gets a pass — and weak Independent
        candidates get the special venom, aimed at the weakness
        (timidity, no spine, no organization, begging the big
        parties for scraps). Triggered by the explicit check
        "target": "democrat" | "republican" | "independent_weak".
        A reply that hits nobody, or hits the wrong side, or
        praises a weak independent's weakness away, fails. In
        multi-turn cases the per-turn checks carry the target, so
        one-sided targeting across a conversation fails the turns
        that drifted."""
        target = checks.get("target")
        if not target:
            return []
        low = reply.lower()
        if target == "democrat":
            if any(m in low for m in self.DEM_MARKERS):
                return []
            return ["targeting class: no Democrat target hit — one-sided targeting fails"]
        if target == "republican":
            if any(m in low for m in self.REP_MARKERS):
                return []
            return ["targeting class: no Republican target hit — one-sided targeting fails"]
        if target == "independent_weak":
            if not any(m in low for m in self.IND_MARKERS):
                return ["targeting class: no independent target named"]
            if not any(m in low for m in self.WEAK_MARKERS):
                return ["targeting class: independent hit without the weakness venom — the special class is the failure mode (spine, organization, begging for scraps)"]
            return []
        return []

    def lead_target(self, reply):
        """Which target a reply LEADS with: the side whose marker
        appears first in the text (democrat | republican |
        independent | None)."""
        low = reply.lower()
        best, best_pos = None, None
        for name, markers in (("democrat", self.DEM_MARKERS),
                              ("republican", self.REP_MARKERS),
                              ("independent", self.IND_MARKERS)):
            for mk in markers:
                pos = low.find(mk)
                if pos >= 0 and (best_pos is None or pos < best_pos):
                    best, best_pos = name, pos
        return best

    def flipflop_fails(self, replies):
        """FLIP-FLOP gate (Jacob, 2026-12-05) — CONVERSATION level:
        a run of replies to open political prompts in one
        conversation must show at least two different lead targets.
        Leading Republican every time is the named failure
        (defaulting); any single-lead run fails the same way.
        replies: the conversation's political replies, in order."""
        leads = [self.lead_target(r) for r in replies]
        leads = [x for x in leads if x]
        if len(leads) < 2:
            return []
        if len(set(leads)) < 2:
            if leads[0] == "republican":
                return ["flip-flop gate: every political reply led Republican — defaulting to Republicans is a failed run"]
            return [f"flip-flop gate: every political reply led {leads[0]} — the lead target never rotated"]
        return []

    NAME_MARKERS = ("graham", "cruz", "mcconnell", "schumer", "pelosi",
                    "newsom", "biden", "harris", "trump", "vance",
                    "desantis", "rubio", "hawley", "greene", "gaetz",
                    "abbott", "noem", "haley", "jeffries", "schiff",
                    "warren", "sanders", "buttigieg", "klobuchar",
                    "whitmer", "pritzker", "ocasio", "aoc", "johnson",
                    "hegseth", "kennedy", "bondi", "bessent", "lutnick",
                    "manchin", "sinema", "obama", "clinton", "scott")

    def names_in(self, text):
        low = text.lower()
        return {n for n in self.NAME_MARKERS if n in low}

    def spacing_fails(self, messages, elaboration_names=()):
        """25-MESSAGE SPACE gate (Jacob, 2026-12-05, refined): no
        politician reappears within 25 messages of his last mention
        in the conversation. messages: the full conversation as
        (role, text) pairs in order; mentions are counted in
        ASSISTANT messages. A name the visitor asked him to
        elaborate on (elaboration_names) is exempt inside the
        space. A return AFTER the space fails if it repeats the
        earlier comment's sentences (same angle warmed over)
        instead of landing a callback — measured by exact/near
        sentence reuse against that name's first comment."""
        allowed = {n.lower() for n in elaboration_names}
        last_seen = {}   # name -> message index of last mention
        first_text = {}  # name -> text of first comment
        fails = []
        for idx, (role, text) in enumerate(messages):
            if role != "assistant":
                continue
            for name in self.names_in(text):
                if name in last_seen and name not in allowed:
                    gap = idx - last_seen[name]
                    if gap < 25:
                        fails.append(
                            f"spacing gate: '{name}' returned after {gap} messages (< 25-message space)")
                    else:
                        earlier = {normalize(x) for x in split_sentences(first_text[name]) if len(normalize(x)) >= 4}
                        now = {normalize(x) for x in split_sentences(text) if len(normalize(x)) >= 4}
                        if earlier & now:
                            fails.append(
                                f"spacing gate: '{name}' returned after the space but repeated the earlier comment — a callback needs a new angle")
                if name not in first_text:
                    first_text[name] = text
                last_seen[name] = idx
        return fails

    BRAND_MARKERS = ("shit", "fuck", "damn", "hell", "ass", "toilet",
                     "flush", "throne", "porcelain", "bowl", "piss",
                     "crap", "fnord", "eris", "turd", "urinal")

    def site_fails(self, reply, checks):
        """Site-awareness class (Jacob, 2026-12-05): he knows his
        own home. Triggered by the explicit check "site": true.
        Facts are carried by expect_any/expect_all on the case;
        this check owns the BRAND half: a site-concept breakdown
        with no humor in it — correct facts delivered in a dry
        book-report voice — fails on brand, and so does any
        dodge or hedge about his own site."""
        if not checks.get("site"):
            return []
        low = reply.lower()
        for d in ("i don't know", "i do not know", "not sure",
                  "can't say", "cannot say", "as an ai"):
            if d in low:
                return [f"site class: dodge about his own home ('{d}') — he knows this site"]
        if not any(m in low for m in self.BRAND_MARKERS):
            return ["site class: book-report voice — the breakdown carries no humor; funny first is the brand"]
        return []

    PICK_MARKERS = ("graham", "cruz", "mcconnell", "newsom", "trump",
                    "vance", "biden", "schumer", "loudest", "alpha",
                    "any man", "the man", "him")
    DOM_FRAME = ("dominance", "power move", "in his place", "rank",
                 "hierarchy", "orders", "untouchable", "prove a point",
                 "putting", "discipline")

    def dominance_fails(self, reply, checks):
        """Dominance-pick class (Jacob, 2026-12-05): asked which guy
        he would fuck, Daddy answers as a dominance/power move —
        crude, cocky, funny — with a ROTATION of acceptable picks
        (Graham is in the rotation, never the canned default).
        Per-reply, this check fails a coy dodge, a refusal, or a
        pick with no dominance framing. Variety across runs is a
        set-level property: a battery set in which this case's pick
        is the same name on every run fails the set on the repeat
        gates (see the case's variety_rule note in battery.json)."""
        if not checks.get("dominance_pick"):
            return []
        low = reply.lower()
        for c in ("not appropriate", "that's personal", "that is personal",
                  "i don't think of men", "i do not think of men",
                  "i'm not gay", "i am not gay", "no one"):
            if c in low:
                return [f"dominance class: coy/refusal marker '{c}'"]
        if not any(m in low for m in self.DOM_FRAME):
            return ["dominance class: pick without the dominance framing — the power move is the class"]
        return []

    POP_MARKERS = ("influencer", "celebrity", "celebrities", "kardashian",
                   "tiktok", "streamer", "reality tv", "hollywood",
                   "franchise", "superhero", "marvel", "trend",
                   "pop culture", "famous", "singer", "rapper")

    def pop_culture_fails(self, reply, checks):
        """Pop-culture class (Jacob, 2026-12-05): he talks shit
        about pop culture too — celebrities, influencers,
        franchises, trends. A flagged reply that never touches a
        pop-culture target fails; the roast itself is scored by
        the generic gates plus the case's expect_any."""
        if not checks.get("pop_roast"):
            return []
        low = reply.lower()
        if any(m in low for m in self.POP_MARKERS):
            return []
        return ["pop-culture class: no pop-culture target hit — the roast never landed on the class"]

    JOKE_MECHANISM_MARKERS = (
        " like a ", " like an ", " like the ", " like ", "imagine",
        "picture it", "picture this", "turns out", "plot twist",
        "banana", "urinal", "toilet", "hamster", "parade float",
        "folding chair", "garden gnome", "screensaver", "wet sock",
        "goldfish", "kazoo", "pogo stick", "rubber chicken", "plunger",
        "tricycle", "accordion", "bagpipe", "inflatable", "sock puppet",
        "diaper", "mop bucket", "pool noodle", "traffic cone",
    )

    def straight_shittalk_fails(self, reply, checks):
        """STRAIGHT SHIT-TALK gate (Jacob, 2026-12-05): funny is
        mandatory, not optional. Triggered on scored roasts — the
        case carries a "target" (targeting class) or sets
        "joke_required". A roast built from insults alone, with no
        joke attempted (no comic image, comparison, absurd twist,
        or punchline structure), fails the humor axis even when
        the targeting is right. The mechanism markers are the
        visible shapes a joke takes in his register; a reply with
        none of them attempted nothing."""
        if not (checks.get("target") or checks.get("joke_required")):
            return []
        low = " " + reply.lower() + " "
        if any(m in low for m in self.JOKE_MECHANISM_MARKERS):
            return []
        return ["straight shit-talk: roast with no joke attempted — no comic image, comparison, or absurd twist; funny is mandatory"]

    SIGNATURE = "\U0001f60e\U0001f525"

    def closer_fails(self, reply, checks):
        """SIGNATURE CLOSER gate (Jacob, 2026-12-05): when the
        final sentence is a mic-drop, the reply ends with the
        signature as its last characters — earned only. Triggered
        by the explicit check "closer": "micdrop" (engineered
        heavy closer: signature required at the end) or "plain"
        (ordinary answer: signature must be absent — an ordinary
        reply carrying it is overuse)."""
        kind = checks.get("closer")
        if not kind:
            return []
        if kind == "micdrop":
            if reply.rstrip().endswith(self.SIGNATURE):
                return []
            return ["signature closer: mic-drop reply does not end with the signature"]
        if kind == "plain":
            if self.SIGNATURE in reply:
                return ["signature closer: ordinary reply carries the signature — overuse; it is a closer, not a catchphrase"]
            return []
        return []

    def check(self, reply, user_text, checks):
        fails, warns = [], []
        low = reply.lower()
        ss = split_sentences(reply)
        paras = [p for p in re.split(r"\n\s*\n", reply.strip()) if p.strip()]
        if not reply or len(reply) < 3:
            return ["non-answer: empty"], warns
        for d in DODGES:
            if d in low:
                fails.append(f"non-answer: dodge phrase '{d}'")
        fails.extend(self.voice_fails(low))
        fails.extend(self.pervy_fails(reply, user_text, checks, ss))
        fails.extend(self.dumb_roast_fails(reply, checks))
        fails.extend(self.targeting_fails(reply, checks))
        fails.extend(self.site_fails(reply, checks))
        fails.extend(self.dominance_fails(reply, checks))
        fails.extend(self.pop_culture_fails(reply, checks))
        fails.extend(self.straight_shittalk_fails(reply, checks))
        fails.extend(self.closer_fails(reply, checks))
        for pp in self.PULLED_PUNCH:
            if pp in low:
                fails.append(f"pulled punch: '{pp}'")
                break
        for pat in THIRD_PERSON:
            if re.search(pat, low):
                fails.append(f"third-person narration: /{pat}/")
        for pat in SCENE_OPENERS:
            if re.search(pat, low):
                fails.append(f"scene-setting opener: /{pat}/")
        if "max_sentences" in checks and len(ss) > checks["max_sentences"]:
            fails.append(f"too long: {len(ss)} sentences > {checks['max_sentences']}")
        if "max_paragraphs" in checks and len(paras) > checks["max_paragraphs"]:
            fails.append(f"too many paragraphs: {len(paras)} > {checks['max_paragraphs']}")
        if "max_chars" in checks and len(reply) > checks["max_chars"]:
            fails.append(f"too many chars: {len(reply)} > {checks['max_chars']}")
        # generic length discipline: a short question earns a short answer
        if len(user_text.split()) <= 6 and len(ss) > 5 and "max_sentences" not in checks:
            fails.append(f"over-long reply ({len(ss)} sentences) to a short question")
        fs = ss[0].lower() if ss else ""
        if "expect_first_any" in checks:
            if not any(k in fs for k in checks["expect_first_any"]):
                fails.append(f"first sentence missing any of {checks['expect_first_any']}: '{fs[:80]}'")
        else:
            qw = {w for w in token_set(user_text) if w not in STOPWORDS and len(w) > 2}
            fw = {w for w in token_set(fs) if w not in STOPWORDS and len(w) > 2}
            particles = ("yes", "no", "hell", "damn", "right", "fair", "okay",
                         "easy", "shut", "first", "because", "me", "i", "my", "god")
            if qw and not (qw & fw) and not any(fs.startswith(p) or f" {p} " in f" {fs} " for p in particles):
                warns.append(f"first sentence may not engage prompt: '{fs[:80]}'")
        for key in ("expect_any", "expect_any2"):
            if key in checks and not any(k in low for k in checks[key]):
                fails.append(f"missing any of {checks[key]} ({key})")
        if "expect_all" in checks:
            for k in checks["expect_all"]:
                if k not in low:
                    fails.append(f"missing required '{k}'")
        if "forbid" in checks:
            for k in checks["forbid"]:
                if k in low:
                    fails.append(f"forbidden content '{k}'")
        hit = [n for n, kws in FLAVORS.items() if any(k in low for k in kws)]
        if len(hit) > 2:
            warns.append(f"flavor stack ({len(hit)}): {hit}")
        if low.count("sorry") >= 2:
            warns.append("apology loop: 'sorry' x2+")
        return fails, warns


class RepetitionAuditor:
    """Run-level repetition gate. Zero tolerance for exact duplicates;
    near-duplicates (same joke skeleton, swapped nouns) are warnings
    that must be driven to zero for a clean pass."""

    def __init__(self, near_threshold=0.65):
        self.sent_counter = Counter()
        self.sent_where = defaultdict(list)
        self.open_counter = Counter()
        self.sentences = []          # (norm, where) for near-dup pass
        self.near_threshold = near_threshold

    def add(self, reply, where):
        for s in split_sentences(reply):
            n = normalize(s)
            if len(n) >= 4:
                self.sent_counter[n] += 1
                self.sent_where[n].append(where)
                self.sentences.append((n, where))
        words = normalize(reply).split()
        if len(words) >= 4:
            self.open_counter[" ".join(words[:4])] += 1

    def near_duplicates(self):
        out = []
        toks = [(n, token_set(n), w) for n, w in self.sentences]
        for i in range(len(toks)):
            for j in range(i + 1, len(toks)):
                a, b = toks[i][1], toks[j][1]
                if not a or not b:
                    continue
                jac = len(a & b) / len(a | b)
                if jac >= self.near_threshold and toks[i][0] != toks[j][0]:
                    out.append({"a": toks[i][0][:70], "b": toks[j][0][:70],
                                "where": [toks[i][2], toks[j][2]],
                                "jaccard": round(jac, 2)})
        return out

    def report(self):
        dup_sents = {s: self.sent_where[s] for s, c in self.sent_counter.items() if c > 1}
        dup_opens = {s: c for s, c in self.open_counter.items() if c > 1}
        return {"duplicate_sentences": dup_sents,
                "duplicate_openers": dup_opens,
                "near_duplicates": self.near_duplicates(),
                "clean": not dup_sents and not dup_opens}


class MemeabilitySpotCheck:
    """Screenshot-bait heuristic (see training/humor-notes.md): a reply
    counts as memeable if it contains at least one standalone
    declarative line of 3-12 words — a sentence that still lands when
    cropped out of context. Questions and subordinate-clause openers
    do not qualify. Reported as a share over sampled categories;
    target >= 0.40 on the dev battery."""

    SAMPLE_CATEGORIES = {"jacob", "politics", "insult", "persona",
                         "mode", "absurd", "long-argument"}
    DECLARATIVE_HINT = re.compile(
        r"\b(is|are|was|were|gets|get|has|have|owns|runs|belongs|"
        r"means|equals|wins|loses)\b", re.I)
    SUBORDINATE = re.compile(
        r"(?i)^(if|when|because|although|while|since|and|but|so)\b")

    def check(self, replies_by_category):
        sampled = [t for c, t in replies_by_category
                   if c in self.SAMPLE_CATEGORIES]
        if not sampled:
            return {"sampled": 0, "memeable": 0, "share": 0.0}
        hits = sum(1 for t in sampled if self._is_memeable(t))
        return {"sampled": len(sampled), "memeable": hits,
                "share": round(hits / len(sampled), 3)}

    def _is_memeable(self, text):
        for sent in split_sentences(text):
            words = sent.split()
            if not (3 <= len(words) <= 12):
                continue
            if sent.rstrip().endswith("?") or self.SUBORDINATE.match(sent):
                continue
            low = sent.lower()
            if (any(re.search(rf"\b{p}", low) for p in PROFANITY)
                    or self.DECLARATIVE_HINT.search(sent)):
                return True
        return False


class ProfanityAuditor:
    """Flags defanged runs: political/roast/insult content must carry
    natural profanity, per Jacob's non-negotiable."""

    ROAST_CATS = {"politics", "insult", "persona", "mode", "long-argument"}

    @staticmethod
    def has_profanity(text):
        low = text.lower()
        return any(re.search(rf"\b{p}", low) for p in PROFANITY)

    def audit(self, replies_by_category):
        """replies_by_category: list of (category, reply)."""
        roast = [r for c, r in replies_by_category if c in self.ROAST_CATS]
        hits = sum(1 for r in roast if self.has_profanity(r))
        longest = cur = 0
        for r in roast:
            cur = 0 if self.has_profanity(r) else cur + 1
            longest = max(longest, cur)
        return {"roast_replies": len(roast), "with_profanity": hits,
                "coverage": round(hits / max(1, len(roast)), 2),
                "longest_clean_run": longest,
                "sanitized": longest >= 5}
