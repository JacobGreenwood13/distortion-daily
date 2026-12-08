/* Daddy Nietzsche — floating chatbot for Distortion Daily.
   THIN DELIVERY SHELL. All answering intelligence lives in the neural
   network (WebLLM, in the reader's browser) driven by the brain in
   daddy-brain.js — a system prompt distilled from a Python LoRA
   fine-tune (see training/). This file contains NO answer logic:
   no scripted replies, no keyword engine. It only:
     1. renders the widget UI,
     2. loads the in-browser model (WebGPU),
     3. holds the conversation (history window + rolling summary),
     4. keeps SESSION-ONLY memory: facts + corrections the visitor
        states, plus a personality profile that reads their register
        (code-switching). Nothing is persisted — no localStorage —
        so adaptation lives and dies with the session, per Jacob's
        order (this supersedes the earlier cross-visit memory design),
     5. runs every model reply through the RepetitionGuard before it
        is shown: a duplicate sentence is never displayed,
     6. passes mode (button) + typed input to the model, blended.
   The brain loads through a CASCADE in this order (Jacob's
   self-hosting rule): the IN-BROWSER WebGPU brain is PRIMARY on
   any device that proves a GPU path — it runs on the visitor's
   own hardware, costs no server quota, and has no daily cap.
   The hosted Worker brain (DN_WORKER_URL) is the second tier,
   for devices with no GPU path and as recovery. Queue/notice is
   last. The 1.5B graphics brain answers first; the 3B/7B step
   up only after a stable session (at least one completed answer)
   and only where pre-flight memory gating proves headroom. Any failure
   steps down automatically, a watchdog executes a brain that dies
   mid-answer and the pending question is re-answered, status shows
   in one line that updates in place, and messages sent while
   loading are queued and answered by whichever brain lands. The
   WASM/CPU tiers were removed on Jacob's verdict (too slow). No
   terminal could-not-load state exists, and no scripted answer
   exists anywhere in this file.
   SCOPE (Jacob, 2026-12-05 23:13): the cascade above runs ONLY
   on the unlinked private test page (window.DN_BRAIN_SWITCH).
   On public pages the shell is hosted-only: the hosted Worker
   brain, an honest status line when it is unreachable, and the
   question queue — no switch, and no model file ever loads
   into a visitor's browser. */
(function(){
"use strict";

/* ---------- shared text helpers (mirror training/daddy/rubric.py) ---------- */
function splitSentences(text){
  var parts = String(text || "").trim().split(/(?<=[.!?…])\s+/);
  var out = [];
  for (var i = 0; i < parts.length; i++)
    if (parts[i].trim()) out.push(parts[i].trim());
  return out;
}
function normalizeText(s){
  return String(s || "").toLowerCase().replace(/[^a-z0-9' ]/g, "").trim();
}

var PROFANITY_WORDS = ["shit", "fuck", "damn", "ass", "bitch", "bastard",
  "bullshit", "crap", "piss", "hell", "goddamn", "dick", "whore", "slut",
  "motherfuck", "asshole", "dammit", "fart", "titties", "tits"];
function hasProfanity(text){
  var low = " " + String(text || "").toLowerCase() + " ";
  for (var i = 0; i < PROFANITY_WORDS.length; i++)
    if (low.indexOf(PROFANITY_WORDS[i]) !== -1) return true;
  return false;
}

/* ---------- memory (mirrors training/daddy/conversation.py) ----------
   SESSION-ONLY: facts the visitor states + corrections they issue,
   capped, injected into the system prompt. Held in memory only —
   nothing is written to localStorage, so nothing about the visitor
   carries to the next visit. */
var MAX_FACTS = 24, MAX_CORRECTIONS = 12;

var CORRECTION_PATTERNS = [
  /\bstop (saying|calling|doing)\b/i,
  /\bdon'?t (say|call|use|do)\b/i,
  /\byou is not\b|\byou are not\b|\bnot he\b/i,
  /\bfirst person\b/i,
  /\bin english\b|\bsimpler\b|\bplain english\b/i,
  /\btoo long\b|\bshorter\b/i,
  /\bswear(ing)? (more|less)\b|\bmore swearing\b|\bless swearing\b/i
];
var FACT_PATTERNS = [
  [/\b[Mm]y name is ([A-Z][a-z]+)/, "name"],
  [/\b[Ii]'?m ([A-Z][a-z]+)\b/, "name"],
  [/\bi (?:work as|am) an? ([a-z ]{3,30}?)(?:\.|,|$)/, "job"],
  [/\bi live in ([A-Z][a-zA-Z ]+?)(?:\.|,|$)/, "lives_in"],
  [/\bi(?:'m| am) moving to ([A-Z][a-zA-Z ]+?)(?:\.|,|$)/, "moving_to"],
  [/\bi hate ([a-z ]{3,25}?)(?:\.|,|$)/, "hates"],
  [/\bi (?:love|like) ([a-z ]{3,25}?)(?:\.|,|$)/, "likes"]
];

function MemoryStore(){
  this.facts = {};
  this.corrections = [];
}
MemoryStore.prototype.observeUser = function(text){
  for (var i = 0; i < CORRECTION_PATTERNS.length; i++){
    if (CORRECTION_PATTERNS[i].test(text)){
      var note = text.trim().replace(/\.$/, "");
      if (note && this.corrections.indexOf(note) === -1)
        this.corrections.push(note.slice(0, 120));
      break;
    }
  }
  for (var j = 0; j < FACT_PATTERNS.length; j++){
    var m = text.match(FACT_PATTERNS[j][0]);
    if (m && m[1]) this.facts[FACT_PATTERNS[j][1]] = m[1].trim();
  }
  this.corrections = this.corrections.slice(-MAX_CORRECTIONS);
  var keys = Object.keys(this.facts);
  if (keys.length > MAX_FACTS){
    var self = this;
    keys.slice(0, keys.length - MAX_FACTS).forEach(function(k){ delete self.facts[k]; });
  }
};
MemoryStore.prototype.promptBlock = function(){
  var lines = [];
  var keys = Object.keys(this.facts);
  if (keys.length){
    var self = this;
    lines.push("WHAT YOU REMEMBER ABOUT THIS PERSON: " +
      keys.map(function(k){ return k + ": " + self.facts[k]; }).join("; ") +
      ". Use it naturally when it fits. Do not recite the list.");
  }
  if (this.corrections.length)
    lines.push("CORRECTIONS THIS PERSON GAVE YOU (honor them): " +
      this.corrections.join(" | "));
  return lines.join("\n");
};

/* ---------- session personality profile (mirrors training/daddy/profile.py)
   Code-switching: reads the visitor's register from their messages —
   profanity level, pace, joking vs straight, topics — and renders a
   block the model mirrors. Session-only, updated every turn. */
var JOKE_MARKERS = ["haha", "lol", "lmao", "rofl", "joke", "funny",
  "😂", "🤣", "kidding", "jk"];
var TOPIC_BUCKETS = {
  "politics": ["congress", "senate", "senator", "president", "party",
    "vote", "election", "law", "court", "tax"],
  "toilet": ["toilet", "bathroom", "bidet", "flush", "plumb", "poop",
    "shit", "fart", "piss"],
  "philosophy": ["god", "death", "meaning", "nihil", "moral", "life",
    "soul", "religion", "exist"],
  "sex & vice": ["boob", "sex", "blunt", "weed", "drink", "smoke",
    "drug", "hooker"],
  "personal": ["my job", "my landlord", "my boss", "i'm", "i am",
    "my rent", "my life", "tired", "sleep"]
};
function PersonalityProfile(){
  this.turns = 0;
  this.profaneTurns = 0;
  this.jokingTurns = 0;
  this.questionTurns = 0;
  this.totalWords = 0;
  this.topics = {};
}
PersonalityProfile.prototype.observe = function(text){
  var low = String(text || "").toLowerCase();
  this.turns += 1;
  if (hasProfanity(text)) this.profaneTurns += 1;
  for (var i = 0; i < JOKE_MARKERS.length; i++)
    if (low.indexOf(JOKE_MARKERS[i]) !== -1){ this.jokingTurns += 1; break; }
  if (String(text).indexOf("?") !== -1) this.questionTurns += 1;
  this.totalWords += String(text).split(/\s+/).filter(Boolean).length;
  for (var bucket in TOPIC_BUCKETS){
    var kws = TOPIC_BUCKETS[bucket];
    for (var j = 0; j < kws.length; j++)
      if (low.indexOf(kws[j]) !== -1){
        this.topics[bucket] = (this.topics[bucket] || 0) + 1;
        break;
      }
  }
};
PersonalityProfile.prototype.profanityLevel = function(){
  if (!this.turns) return "unread";
  var share = this.profaneTurns / this.turns;
  if (share >= 0.4) return "heavy";
  if (share > 0) return "light";
  return "clean";
};
PersonalityProfile.prototype.pace = function(){
  if (!this.turns) return "unread";
  var avg = this.totalWords / this.turns;
  if (avg <= 6) return "terse";
  if (avg >= 22) return "expansive";
  return "medium";
};
PersonalityProfile.prototype.tone = function(){
  if (!this.turns) return "unread";
  if (this.jokingTurns >= Math.max(1, Math.floor(this.turns / 2))) return "joking";
  if (this.jokingTurns === 0) return "straight";
  return "mixed";
};
PersonalityProfile.prototype.promptBlock = function(){
  if (!this.turns) return "";
  var prof = {
    heavy: "they swear constantly — match them: crude, full-strength profanity, no softening",
    light: "they swear a little — swear at their level, present but not maxed",
    clean: "they keep it clean — match that on plain topics (dry wit over crude words), but roasts, insults, and Congress still get cursed at, and attraction questions still get the full pervert register, crude and direct: that is house style, not their register",
    unread: ""
  }[this.profanityLevel()];
  var pace = {
    terse: "they write terse — answer short and dry, no padding",
    medium: "they write medium-length — normal pace",
    expansive: "they write a lot — you can breathe a little more, still capped",
    unread: ""
  }[this.pace()];
  var tone = {
    joking: "they joke — play back, tease, keep it loose",
    straight: "they ask straight — answer straight, wit dry, business first",
    mixed: "they mix jokes and straight asks — follow the turn, not a formula",
    unread: ""
  }[this.tone()];
  var bits = [prof, pace, tone].filter(Boolean);
  var keys = Object.keys(this.topics);
  if (keys.length){
    var self = this;
    keys.sort(function(a, b){ return self.topics[b] - self.topics[a]; });
    bits.push("their ground so far: " + keys.slice(0, 2).join(", "));
  }
  if (!bits.length) return "";
  return "WHO YOU'RE TALKING TO (this session only — code-switch to " +
    "match, the way people talk differently around different people): " +
    bits.join("; ") + ". Your persona does not change — only your register does.";
};

/* ---------- RepetitionGuard (mirrors training/daddy/guard.py) ----------
   Delivery-layer guarantee: a duplicate sentence is NEVER shown.
   The model writes every word; the guard only rejects repeats.
   duplicates(reply, priorReplies) -> duplicated sentence strings
   strip(reply, priorReplies)     -> reply with duplicates removed */
function RepetitionGuard(){}
RepetitionGuard.prototype._norms = function(text){
  var out = [];
  var ss = splitSentences(text);
  for (var i = 0; i < ss.length; i++){
    var n = normalizeText(ss[i]);
    if (n.length >= 4) out.push(n);
  }
  return out;
};
RepetitionGuard.prototype._opener = function(norm){
  return norm.split(" ").slice(0, 4).join(" ");
};
RepetitionGuard.prototype._openers = function(replies){
  var out = {};
  for (var i = 0; i < replies.length; i++){
    var ns = this._norms(replies[i]);
    if (ns.length) out[this._opener(ns[0])] = true;
  }
  return out;
};
RepetitionGuard.prototype.duplicates = function(reply, priorReplies){
  var prior = {};
  for (var i = 0; i < priorReplies.length; i++){
    var ns = this._norms(priorReplies[i]);
    for (var j = 0; j < ns.length; j++) prior[ns[j]] = true;
  }
  var seen = {}, dups = [];
  var ss = splitSentences(reply);
  for (var k = 0; k < ss.length; k++){
    var n = normalizeText(ss[k]);
    if (n.length >= 4 && (seen[n] || prior[n])) dups.push(ss[k]);
    seen[n] = true;
  }
  // opener duplicate: same first four words as an earlier reply's
  // first sentence — a repeat the visitor sees even when the rest of
  // the sentence differs
  var myNorms = this._norms(reply);
  if (myNorms.length && !prior[myNorms[0]]){
    var op = this._opener(myNorms[0]);
    if (op.split(" ").length >= 3 && this._openers(priorReplies)[op])
      dups.push(ss[0]);
  }
  return dups;
};
RepetitionGuard.prototype.strip = function(reply, priorReplies){
  var prior = {};
  for (var i = 0; i < priorReplies.length; i++){
    var ns = this._norms(priorReplies[i]);
    for (var j = 0; j < ns.length; j++) prior[ns[j]] = true;
  }
  var priorOpeners = this._openers(priorReplies);
  var seen = {}, kept = [];
  var ss = splitSentences(reply);
  for (var k = 0; k < ss.length; k++){
    var n = normalizeText(ss[k]);
    if (n.length >= 4 && (seen[n] || prior[n])) continue;
    if (k === 0 && n.length >= 4){
      var op = this._opener(n);
      if (op.split(" ").length >= 3 && priorOpeners[op]) continue;
    }
    seen[n] = true;
    kept.push(ss[k]);
  }
  return kept.join(" ").trim();
};

/* ---------- SentenceGate (streaming adapter of the guard) ----------
   Tokens render as they generate WITHOUT breaking the guard's
   guarantee: generated text is released to the screen one COMPLETE
   sentence at a time, and only after that sentence passes the same
   duplicate checks the RepetitionGuard runs on whole replies
   (against every earlier reply + everything already released). A
   sentence that fails is dropped and marks the stream dirty; the
   caller then falls back to whole-reply guarded generation. No
   unchecked sentence is ever displayed. */
function SentenceGate(priorReplies){
  this.guard = new RepetitionGuard();
  this.prior = (priorReplies || []).slice();
  this.buffer = "";
  this.released = [];
  this.dirty = false;
}
SentenceGate.prototype._check = function(sentence){
  var scope = this.prior.concat(this.released);
  return this.guard.duplicates(sentence, scope).length === 0;
};
SentenceGate.prototype._drain = function(flush){
  var out = [];
  var re = /[^.!?…]+[.!?…]+["')\]]*\s+/g;
  var m, last = 0;
  var text = this.buffer;
  var complete = [];
  while ((m = re.exec(text)) !== null){
    complete.push(m[0]);
    last = re.lastIndex;
  }
  if (flush && text.slice(last).trim()){
    complete.push(text.slice(last));
    last = text.length;
  }
  if (!complete.length) return out;
  this.buffer = text.slice(last);
  for (var i = 0; i < complete.length; i++){
    var s = complete[i].trim();
    if (!s) continue;
    if (this._check(s)){ this.released.push(s); out.push(s); }
    else this.dirty = true;
  }
  return out;
};
SentenceGate.prototype.push = function(chunk){
  this.buffer += chunk;
  return this._drain(false);
};
SentenceGate.prototype.finish = function(){
  this._drain(true);
  return { text: this.released.join(" "), dirty: this.dirty };
};

/* ---------- conversation (history window + rolling summary) ---------- */
var WINDOW = 30;
function Conversation(memory){
  this.messages = [];
  this.summary = "";
  this.memory = memory;
  this.profile = new PersonalityProfile();
}
Conversation.prototype.addUser = function(text){
  this.memory.observeUser(text);
  this.profile.observe(text);
  this.messages.push({ role: "user", content: text });
  this.fold();
};
Conversation.prototype.addAssistant = function(text){
  this.messages.push({ role: "assistant", content: text });
  this.fold();
};
Conversation.prototype.fold = function(){
  while (this.messages.length > WINDOW){
    var old = this.messages.splice(0, 4);
    var digest = old.map(function(m){
      return (m.role === "user" ? "Visitor: " : "Daddy: ") + m.content.slice(0, 110);
    }).join(" ");
    this.summary = (this.summary + " " + digest).trim().slice(-2400);
  }
};
Conversation.prototype.buildMessages = function(systemPrompt, modeLine){
  var sys = systemPrompt;
  if (modeLine) sys += "\n\nMODE: " + modeLine;
  var block = this.memory.promptBlock();
  if (block) sys += "\n\n" + block;
  var pblock = this.profile.promptBlock();
  if (pblock) sys += "\n\n" + pblock;
  if (this.summary)
    sys += "\n\nEARLIER IN THIS CONVERSATION (summary, oldest first): " + this.summary;
  return [{ role: "system", content: sys }].concat(this.messages);
};
Conversation.prototype.priorReplies = function(){
  return this.messages.filter(function(m){ return m.role === "assistant"; })
    .map(function(m){ return m.content; });
};

/* ---------- engine cascade (pure data + status text) ----------
   Jacob's standing rule: he should NEVER be unable to answer. The
   loader is a cascade — any failure or timeout steps DOWN to a
   lighter brain automatically; every tier runs the same brain prompt
   and the same RepetitionGuard. There is no terminal "could not
   load" state. */
var ENGINE_TIERS = [
  { kind: "webllm", model: "Qwen2.5-7B-Instruct-q4f16_1-MLC",
    approx: "~4.7 GB, WebGPU, strong devices", timeoutMs: 600000,
    maxTokens: 88, maxTokensLong: 330 },
  { kind: "webllm", model: "Qwen2.5-3B-Instruct-q4f16_1-MLC",
    approx: "~1.75 GB, WebGPU", timeoutMs: 420000,
    maxTokens: 130, maxTokensLong: 500 },
  { kind: "webllm", model: "Qwen2.5-1.5B-Instruct-q4f16_1-MLC",
    approx: "~0.9 GB, WebGPU — the default graphics brain", timeoutMs: 300000,
    maxTokens: 200, maxTokensLong: 700 }
];
function tierStatusText(idx, pct){
  var p = (pct != null && pct > 0) ? " — " + pct + "%" : "";
  var base = [
    "Waking the big brain" + p + " (one-time download; it stays on this device).",
    "Stepping up a brain size, same mouth" + p + ".",
    "Waking the graphics brain" + p + " (one-time download; it stays on this device)."
  ];
  return base[idx] || base[2];
}
/* Load order (speed rule): the 1.5B graphics brain answers FIRST —
   it is the default GPU brain on every device that has a GPU path.
   The 3B/7B are step-UPS only, attempted in the background only
   where pre-flight gating proves headroom. Failure step-down and
   crash recovery walk the same lists. Indices into ENGINE_TIERS. */
var CONTACT_ORDER = [2];
var UPGRADE_ORDER = [0, 1];

/* ---------- pre-flight gating (crash PREVENTION) ----------
   A tier is attempted only where the device has proven headroom for
   it. A WebGPU load that OOMs kills the whole tab before any
   watchdog or fallback can run (observed on Jacob's phone, 2026-12-05:
   the 3B load "Aw, Snap!"-killed Chrome), so gating happens BEFORE
   the attempt, from navigator.deviceMemory / hardwareConcurrency /
   UA class. The cascade steps down on load ERRORS; it never relies
   on surviving a crash. Thresholds (weights + runtime headroom):
   7B (~4.7 GB) needs deviceMemory >= 8 or a proven desktop;
   3B (~1.75 GB) needs deviceMemory >= 6 or a proven desktop — never
   a blind attempt on a phone; 1.5B tiers need >= 2; 0.5B always. */
var WEBLLM_ESM = 'https://cdn.jsdelivr.net/npm/@mlc-ai/web-llm@0.2.79/+esm';
function deviceEnv(nav){
  nav = nav || (typeof navigator !== 'undefined' ? navigator : {});
  return {
    gpu: !!nav.gpu,
    mem: (typeof nav.deviceMemory === 'number') ? nav.deviceMemory : null,
    cores: nav.hardwareConcurrency || null,
    mobile: /Android|iPhone|iPad|Mobile/i.test(nav.userAgent || '')
  };
}
function tierAllowed(idx, env){
  env = env || deviceEnv();
  var tier = ENGINE_TIERS[idx];
  if (!tier) return false;
  if (tier.kind === 'webllm' && !env.gpu) return false;
  if (idx === 0){
    if (env.mem != null) return env.mem >= 8;
    return !env.mobile && (env.cores == null || env.cores >= 8);
  }
  if (idx === 1){
    if (env.mem != null) return env.mem >= 6;
    return !env.mobile && (env.cores == null || env.cores >= 8);
  }
  if (idx === 2) return env.mem == null || env.mem >= 2;
  return true;
}
/* Tiers whose engine died mid-answer this session: never retried. */
var deadTiers = {};

/* ---------- WebGPU detection audit ----------
   The old check was `!!navigator.gpu` — presence of an object, never
   an adapter probe — and the shell reported its conclusion as a fact
   about the visitor's device. That was our bug, in code and in
   wording. The real probe asks the platform for an adapter, trying
   high-performance, default, and low-power preferences in turn.
   'absent' = no GPU interface in this browsing context at all;
   'unavailable' = interface present, no adapter granted. Neither
   word is a claim about the visitor's hardware: in-app browsers and
   WebViews expose different surfaces than the same phone's Chrome.
   Workers have their own GPU view, so a failed page-context probe
   still earns one worker-context load attempt before the shell
   concludes anything (see ensureEngine). */
var gpuProbeCache = null;
function probeWebGPU(nav){
  var injected = nav != null;
  if (!injected && gpuProbeCache) return gpuProbeCache;
  nav = nav || (typeof navigator !== 'undefined' ? navigator : {});
  var p = (async function(){
    if (!nav.gpu || typeof nav.gpu.requestAdapter !== 'function') return 'absent';
    var prefs = [{ powerPreference: 'high-performance' }, {},
                 { powerPreference: 'low-power' }];
    for (var i = 0; i < prefs.length; i++){
      try {
        var adapter = await nav.gpu.requestAdapter(prefs[i]);
        if (adapter) return 'ok';
      } catch (e) { /* try the next preference */ }
    }
    return 'unavailable';
  })();
  if (!injected) gpuProbeCache = p;
  return p;
}

/* Token budget for a tier index. The hosted brain is tier -1 and
   gets its own caps; any unknown index falls back to the hosted
   caps. (The previous inline version indexed ENGINE_TIERS with
   (tier || 1): -1 is truthy in JS, so the hosted tier resolved to
   ENGINE_TIERS[-1] = undefined and every hosted generation threw
   before its first fetch — the empty-bubble defect.) */
function tokenCapFor(tierIdx, isLong){
  var tier = (tierIdx != null && tierIdx >= 0 && ENGINE_TIERS[tierIdx]) ||
             { maxTokens: 150, maxTokensLong: 150 };
  return isLong ? tier.maxTokensLong : tier.maxTokens;
}

/* Hard timeouts (Jacob's rule: no loading state is indefinite).
   Every value resolves into a retry, a tier step-down, or the
   single status line — never a spinner without end. */
var DN_TIMEOUTS = {
  hostedMs: 15000,        /* one hosted request (or stream idle gap) */
  brainLoadMs: 15000,     /* the brain prompt file itself */
  tierStallMs: 45000,     /* a local tier load with no progress */
  answerDeadlineMs: 45000, /* one question, send to settled answer */
  revivalMs: 30000        /* dead tiers get one revival attempt
                             after this cooldown while questions
                             remain queued — a transient fault (a
                             redeploy window, a network hiccup)
                             must not exile a session from its
                             fastest brain until reload */
};

/* Hosted-brain reply parser: returns the trimmed reply text, or
   null when the response carries no usable content. An empty body
   is a failed tier, never a reply — the shell throws on null and
   the cascade retries, then steps down. */
function hostedReplyText(j){
  var txt = (j && j.choices && j.choices[0] && j.choices[0].message &&
             j.choices[0].message.content) || "";
  txt = String(txt).trim();
  return txt.length ? txt : null;
}

/* ---------- unit-test export (node); inert in the browser ---------- */
if (typeof module !== "undefined" && module.exports){
  module.exports = {
    splitSentences: splitSentences, normalizeText: normalizeText,
    hasProfanity: hasProfanity, MemoryStore: MemoryStore,
    PersonalityProfile: PersonalityProfile,
    RepetitionGuard: RepetitionGuard, Conversation: Conversation,
    SentenceGate: SentenceGate,
    ENGINE_TIERS: ENGINE_TIERS, tierStatusText: tierStatusText,
    CONTACT_ORDER: CONTACT_ORDER, UPGRADE_ORDER: UPGRADE_ORDER,
    deviceEnv: deviceEnv, tierAllowed: tierAllowed,
    probeWebGPU: probeWebGPU, hostedReplyText: hostedReplyText,
    tokenCapFor: tokenCapFor, DN_TIMEOUTS: DN_TIMEOUTS
  };
}
if (typeof document === "undefined") return;

/* Page safety: the whole widget init runs inside initWidget() under
   a try/catch — a widget failure leaves the host page untouched. */
function initWidget(){
/* Test-page flag (Jacob's scope change, 2026-12-05 23:13): the
   brain switch and the in-browser tiers exist ONLY on the
   unlinked private test page, which sets window.DN_BRAIN_SWITCH
   before loading this shell. On every public page the flag is
   absent: no switch renders, the cascade is hosted-only, and no
   model file is ever loaded into a visitor's browser — a dead
   hosted pool means an honest status line and the queue. */
var DN_TEST_MODE = !!window.DN_BRAIN_SWITCH;
/* ---------- UI ----------
   Presentation: founding-era paper. Typography (Jacob's correction):
   Colonial cursive throughout — "Great Vibes" for body text at
   ~20.5px / 1.6 line-height (Jacob, 2026-12-05: Meddon read too
   thin on his phone, so body text moved to the heavier loaded
   colonial hand; Meddon stays in the stack behind it), "Great
   Vibes" for display lines (his name, headers). "IM Fell English"
   remains only as a load-failure fallback. Ink: near-black brown
   #0d0906 with a same-tone text-shadow for ink bite.
   Parchment is pure CSS: layered gradients for mottling + inset
   shadows for edge darkening, no external images. The quill +
   inkwell are inline SVG/CSS. */
var fontLink = document.createElement('link');
fontLink.rel = 'stylesheet';
fontLink.href = 'https://fonts.googleapis.com/css2?family=Meddon&family=Great+Vibes&family=IM+Fell+English:ital@0;1&display=swap';
document.head.appendChild(fontLink);

var css = [
"#dn-wrap{position:fixed;top:12px;left:50%;transform:translateX(-50%);z-index:99999;display:flex;flex-direction:column;align-items:center;font-family:'Great Vibes','Meddon','IM Fell English',cursive;color:#0d0906}",
"#dn-orb{width:84px;height:84px;border-radius:50%;border:2px solid #2a2018;cursor:grab;touch-action:none;user-select:none;-webkit-user-select:none;-webkit-touch-callout:none;padding:0;overflow:hidden;background:#f3e5c3;box-shadow:0 10px 22px rgba(20,12,4,.5),0 3px 6px rgba(20,12,4,.35),inset 0 -8px 14px rgba(90,60,20,.35),inset 0 6px 10px rgba(255,252,240,.7);transform:perspective(300px) rotateX(6deg);transition:transform .18s ease,box-shadow .18s ease}",
"#dn-orb:hover{transform:perspective(300px) rotateX(0deg) scale(1.06)}",
"#dn-orb:active{transform:scale(.96)}",
"#dn-orb img{width:100%;height:100%;object-fit:cover;object-position:center 30%;display:block;pointer-events:none}",
"#dn-orb.dn-dragging{cursor:grabbing;transition:none;transform:none}",
"#dn-tag{touch-action:none;cursor:grab;user-select:none;-webkit-user-select:none;-webkit-touch-callout:none;margin-top:5px;background:#7d1f24;color:#f7ecd2;font-family:'Great Vibes',cursive;font-weight:400;font-size:1.6rem;line-height:1.15;padding:.1rem .8rem .2rem;border:1px solid #2a2018;box-shadow:0 3px 7px rgba(20,12,4,.35)}",
"#dn-panel{display:none;position:relative;width:min(94vw,400px);margin-top:8px;color:#0d0906;border:1px solid #6d5636;border-radius:6px 14px 8px 16px/10px 6px 14px 8px;background-color:#efe0ba;background-image:radial-gradient(ellipse 180px 90px at 18% 12%,rgba(160,120,60,.20),rgba(160,120,60,0) 70%),radial-gradient(ellipse 140px 110px at 84% 30%,rgba(120,84,40,.16),rgba(120,84,40,0) 70%),radial-gradient(ellipse 220px 130px at 55% 88%,rgba(150,110,55,.18),rgba(150,110,55,0) 72%),radial-gradient(ellipse 90px 60px at 70% 62%,rgba(105,74,35,.12),rgba(105,74,35,0) 70%),linear-gradient(160deg,#f4e8c6 0%,#eedcae 48%,#e6d09e 100%);box-shadow:0 16px 34px rgba(20,12,4,.5),inset 0 0 34px rgba(112,78,32,.38),inset 0 0 6px rgba(84,56,20,.45)}",
"#dn-panel.open{display:block}",
"#dn-head{display:flex;justify-content:space-between;align-items:baseline;padding:.45rem .8rem .3rem;border-bottom:1px solid rgba(84,56,20,.5)}",
"#dn-head b{font-family:'Great Vibes',cursive;font-size:2.05rem;font-weight:400;line-height:1.1;color:#0d0906;text-shadow:0 0 .8px rgba(13,9,6,.8)}",
"#dn-head span{font-family:'IM Fell English',serif;font-size:.8rem;font-style:italic;opacity:.8}",
"#dn-log{max-height:330px;overflow-y:auto;padding:.55rem .8rem .4rem}",
".dn-msg{margin:0 0 .5rem;padding:.3rem .55rem .35rem}",
".dn-msg.user{margin-left:2.2rem;text-align:right}",
".dn-msg .who{display:block;font-size:1.02rem;letter-spacing:.03em;color:#7d1f24;margin-bottom:.05rem}",
".dn-msg.user .who{color:#241505}",
".dn-msg p{margin:0;font-size:1.28rem;line-height:1.6;letter-spacing:.02em;color:#0d0906;text-shadow:0 0 .8px rgba(13,9,6,.85),0 0 .3px rgba(13,9,6,.9);white-space:pre-wrap}",
".dn-msg.user p{color:#0d0906}",
"#dn-form{display:flex;gap:.4rem;padding:.45rem .6rem .35rem;border-top:1px solid rgba(84,56,20,.5)}",
"#dn-input{flex:1;padding:.35rem .55rem;border:1px solid #6d5636;border-radius:3px;font-family:'Great Vibes','Meddon','IM Fell English',cursive;font-size:1.24rem;line-height:1.5;background:rgba(255,250,232,.55);color:#0d0906;text-shadow:0 0 .8px rgba(13,9,6,.8)}",
"#dn-input::placeholder{color:rgba(62,45,22,.55)}",
"#dn-form button{padding:.2rem .8rem .3rem;border:1px solid #2a2018;border-radius:3px;background:#7d1f24;color:#f7ecd2;font:inherit;font-size:1.08rem;cursor:pointer}",
"#dn-chips{display:flex;flex-wrap:wrap;gap:.3rem;padding:0 .6rem .55rem}",
"#dn-chips button{padding:.1rem .55rem .2rem;border:1px solid #6d5636;border-radius:3px;background:rgba(255,250,232,.4);color:#0d0906;font:inherit;font-size:1.06rem;cursor:pointer}",
"#dn-chips button.on{background:#0d0906;color:#f4e8c6}",
"#dn-brainrow{display:flex;align-items:center;gap:.3rem;padding:0 .6rem .45rem}",
"#dn-brainrow span{font-size:1.02rem;letter-spacing:.03em;color:#7d1f24;margin-right:.15rem}",
"#dn-brainrow button{padding:.05rem .5rem .15rem;border:1px solid #6d5636;border-radius:3px;background:rgba(255,250,232,.4);color:#0d0906;font:inherit;font-size:1.02rem;cursor:pointer}",
"#dn-brainrow button.on{background:#0d0906;color:#f4e8c6}",
"#dn-jar{position:absolute;right:10px;bottom:8px;width:44px;height:40px;pointer-events:none;z-index:3}",
"#dn-jar .glass{position:absolute;left:5px;bottom:0;width:34px;height:28px;border-radius:5px 5px 9px 9px;background:linear-gradient(115deg,rgba(70,90,110,.55) 0%,rgba(30,38,52,.85) 38%,rgba(12,14,22,.95) 70%,rgba(50,60,80,.6) 100%);box-shadow:inset 0 3px 5px rgba(200,220,255,.35),inset 0 -6px 8px rgba(0,0,0,.65),2px 3px 5px rgba(20,12,4,.4)}",
"#dn-jar .ink{position:absolute;left:9px;top:8px;width:26px;height:9px;border-radius:50%;background:radial-gradient(ellipse at 38% 35%,#3a4666 0%,#131828 55%,#05070e 100%);box-shadow:inset 0 1px 2px rgba(160,180,230,.5)}",
"#dn-jar .rim{position:absolute;left:7px;top:4px;width:30px;height:10px;border-radius:50%;border:1px solid rgba(210,225,250,.4);background:radial-gradient(ellipse at 50% 40%,rgba(120,140,175,.35),rgba(20,24,38,.2) 75%)}",
"#dn-jar .base{position:absolute;left:2px;bottom:-2px;width:40px;height:6px;border-radius:50%;background:radial-gradient(ellipse at 50% 50%,rgba(24,18,10,.5),rgba(24,18,10,0) 70%)}",
"#dn-quill{position:absolute;width:54px;height:54px;margin-left:-6px;margin-top:-46px;pointer-events:none;z-index:4;opacity:0;transition:left .38s ease,top .38s ease,opacity .25s ease}",
"#dn-quill.show{opacity:1}",
"#dn-quill svg{width:100%;height:100%;filter:drop-shadow(1px 2px 1px rgba(20,12,4,.35))}",
"#dn-quill.writing svg{animation:dn-bob .34s ease-in-out infinite alternate}",
"@keyframes dn-bob{from{transform:rotate(-2.5deg) translateY(0)}to{transform:rotate(2deg) translateY(1.6px)}}",
"@media (max-width:520px){#dn-orb{width:70px;height:70px}.dn-msg p{font-size:1.22rem}#dn-head b{font-size:1.8rem}}"
].join("\n");

var style = document.createElement('style');
style.textContent = css;
document.head.appendChild(style);

var wrap = document.createElement('div');
wrap.id = 'dn-wrap';
wrap.innerHTML =
  '<button id="dn-orb" aria-label="Talk to Daddy Nietzsche" title="Daddy Nietzsche"><img src="/daddy-nietzsche.jpg" alt="Daddy Nietzsche"></button>' +
  '<div id="dn-tag">Daddy Nietzsche</div>' +
  '<div id="dn-panel" role="dialog" aria-label="Chat with Daddy Nietzsche">' +
    '<div id="dn-head"><b>Daddy Nietzsche</b><span>professional toilet connoisseur — in his experimental phase</span></div>' +
    '<div id="dn-log" aria-live="polite"></div>' +
    '<form id="dn-form"><input id="dn-input" type="text" placeholder="Ask Daddy Nietzsche anything..." autocomplete="off" maxlength="500"><button type="submit">Flush</button></form>' +
    (DN_TEST_MODE ?
    '<div id="dn-brainrow"><span>Brain</span>' +
      '<button type="button" data-brain="auto">Auto</button>' +
      '<button type="button" data-brain="hosted">Hosted</button>' +
      '<button type="button" data-brain="device">On-device</button>' +
    '</div>' : '') +
    '<div id="dn-chips">' +
      '<button type="button" data-mode="campaign">Campaign pitch</button>' +
      '<button type="button" data-mode="philosophy">Philosophy</button>' +
      '<button type="button" data-mode="toilet">Toilet joke</button>' +
      '<button type="button" data-mode="congress">Roast Congress</button>' +
      '<button type="button" data-mode="discordian">Go Discordian</button>' +
    '</div>' +
    '<div id="dn-jar" aria-hidden="true"><div class="glass"></div><div class="rim"></div><div class="ink"></div><div class="base"></div></div>' +
    '<div id="dn-quill" aria-hidden="true"><svg viewBox="0 0 64 64"><path d="M14 54 C10 34 22 14 50 8 C52 30 40 48 20 52 C17 53 15 54 14 54 Z" fill="#f8f2df" stroke="#4a3820" stroke-width="1.4"/><path d="M20 44 C26 42 30 40 34 36 M24 34 C30 32 34 29 38 25 M30 24 C35 22 39 19 43 15" stroke="#8a6f42" stroke-width="0.9" fill="none"/><path d="M14 54 C24 40 36 26 50 8" fill="none" stroke="#4a3820" stroke-width="1.6"/><path d="M14 54 L10 60" stroke="#2b2015" stroke-width="2.4" stroke-linecap="round"/></svg></div>' +
  '</div>';
document.body.appendChild(wrap);

var orb = document.getElementById('dn-orb');
var tag = document.getElementById('dn-tag');
var panel = document.getElementById('dn-panel');
var log = document.getElementById('dn-log');
var form = document.getElementById('dn-form');
var input = document.getElementById('dn-input');
var jarEl = document.getElementById('dn-jar');
var quillEl = document.getElementById('dn-quill');

/* ---------- draggable orb (Jacob, 2026-12-05) ----------
   With the panel CLOSED the visitor can grab the orb and park it
   anywhere on the page so it never blocks their reading. Pointer
   Events cover mouse and touch. A press that moves under 6px is a
   tap and toggles the panel; a real drag suppresses the click that
   follows it. No drag while the panel is open. Position clamps to
   the viewport and persists in sessionStorage — position only, no
   visitor data — so it follows the visitor across pages for the
   session and dies with the tab, the same rule as session memory.
   On open, the wrap shifts just enough to keep the whole panel
   inside the viewport; on close, the orb returns to its parked
   spot. */
var DN_POS_KEY = 'dn-orb-pos';
var dnPos = null;
try { dnPos = JSON.parse(sessionStorage.getItem(DN_POS_KEY) || 'null'); } catch (e) { dnPos = null; }

function dnPlaceWrap(left, top){
  var r = wrap.getBoundingClientRect();
  var maxL = Math.max(2, window.innerWidth - r.width - 2);
  var maxT = Math.max(2, window.innerHeight - r.height - 2);
  var p = {
    left: Math.max(2, Math.min(left, maxL)),
    top: Math.max(2, Math.min(top, maxT))
  };
  wrap.style.left = p.left + 'px';
  wrap.style.top = p.top + 'px';
  wrap.style.transform = 'none';
  return p;
}
function dnSavePos(){
  try {
    var r = wrap.getBoundingClientRect();
    dnPos = {left: Math.round(r.left), top: Math.round(r.top)};
    sessionStorage.setItem(DN_POS_KEY, JSON.stringify(dnPos));
  } catch (e) {}
}
if (dnPos && typeof dnPos.left === 'number' && typeof dnPos.top === 'number')
  dnPlaceWrap(dnPos.left, dnPos.top);

function dnAnchorPanel(){
  var pr = panel.getBoundingClientRect();
  var wr = wrap.getBoundingClientRect();
  var dx = 0, dy = 0;
  if (pr.left < 4) dx = 4 - pr.left;
  else if (pr.right > window.innerWidth - 4) dx = (window.innerWidth - 4) - pr.right;
  if (pr.bottom > window.innerHeight - 4) dy = (window.innerHeight - 4) - pr.bottom;
  if (dx || dy){
    var top = wr.top + dy;
    if (top < 4) top = 4;
    wrap.style.left = (wr.left + dx) + 'px';
    wrap.style.top = top + 'px';
    wrap.style.transform = 'none';
  }
}

/* The drag surface is the whole bubble unit — orb AND name tag.
   Root cause of the v17 failure on Jacob's phone (reproduced
   2026-12-05 in a mobile touch session): the handlers and
   touch-action:none sat only on the 70px orb button, while the tag
   under it is 203px wide — wider than the orb. A press starting on
   the tag fired pointerdown, one pointermove, then pointercancel as
   the browser took the gesture for page scroll, and the bubble never
   moved. Both halves of the unit now carry the drag, and the
   suppress-click window is 400ms so a delayed compatibility click
   on a mobile WebView cannot reopen the panel after a drag. */
var dnDrag = null, dnDragMoved = false, dnSuppressClick = false;
function dnBindDrag(el){
  el.addEventListener('pointerdown', function(e){
    if (panel.classList.contains('open')) return; /* closed-state only */
    var r = wrap.getBoundingClientRect();
    dnDrag = {id: e.pointerId, dx: e.clientX - r.left, dy: e.clientY - r.top,
              sx: e.clientX, sy: e.clientY};
    dnDragMoved = false;
    try { el.setPointerCapture(e.pointerId); } catch (err) {}
  });
  el.addEventListener('pointermove', function(e){
    if (!dnDrag || e.pointerId !== dnDrag.id) return;
    if (!dnDragMoved &&
        Math.sqrt(Math.pow(e.clientX - dnDrag.sx, 2) + Math.pow(e.clientY - dnDrag.sy, 2)) < 6)
      return; /* still a tap, not a drag */
    dnDragMoved = true;
    orb.classList.add('dn-dragging');
    dnPlaceWrap(e.clientX - dnDrag.dx, e.clientY - dnDrag.dy);
    e.preventDefault();
  });
  el.addEventListener('pointerup', dnEndDrag);
  el.addEventListener('pointercancel', dnEndDrag);
}
function dnEndDrag(e){
  if (!dnDrag || (e && e.pointerId !== dnDrag.id)) return;
  var wasDrag = dnDragMoved;
  dnDrag = null; dnDragMoved = false;
  orb.classList.remove('dn-dragging');
  if (wasDrag){
    dnSuppressClick = true;
    dnSavePos();
    setTimeout(function(){ dnSuppressClick = false; }, 400);
  }
}
dnBindDrag(orb);
dnBindDrag(tag);
window.addEventListener('resize', function(){
  if (wrap.style.left) dnPlaceWrap(wrap.getBoundingClientRect().left, wrap.getBoundingClientRect().top);
});

function dnToggle(){
  if (dnSuppressClick) return;
  var opening = !panel.classList.contains('open');
  panel.classList.toggle('open');
  if (opening){ dnAnchorPanel(); input.focus(); }
  else if (dnPos) dnPlaceWrap(dnPos.left, dnPos.top);
}
orb.addEventListener('click', dnToggle);
tag.addEventListener('click', dnToggle);

/* ---------- chat plumbing ---------- */
function addMsg(who, text, cls){
  var div = document.createElement('div');
  div.className = 'dn-msg ' + cls;
  var w = document.createElement('span'); w.className = 'who'; w.textContent = who;
  var p = document.createElement('p'); p.textContent = text;
  div.appendChild(w); div.appendChild(p);
  log.appendChild(div);
  log.scrollTop = log.scrollHeight;
  return div;
}

addMsg('Daddy Nietzsche',
  DN_TEST_MODE
    ? 'Ask me anything. My brain lives on a laptop in Texas — this page talks to it, nothing to download. And if that line ever falls, I have lighter brains in reserve. Same mouth.'
    : 'Ask me anything. My brain lives on a laptop in Texas — this page talks to it, nothing to download. Same mouth.',
  'bot');

/* ---------- quill writing reveal ----------
   His replies appear as if written: letters reveal progressively,
   the quill rides the writing tip with a bobbing stroke, and after
   every 3 words it travels to the inkwell, dips, and returns.
   Reveal speed scales with reply length; a click on the reply
   completes it instantly; the reveal is display-only — the full
   text is already in the conversation, and the form never blocks. */
var activeReveal = null;
function startReveal(p){
  if (activeReveal) activeReveal.finish();
  var reduced = window.matchMedia &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var target = "", shown = 0, nextDipAt = 3, done = false, timer = null;
  var caret = document.createElement('span');
  if (!reduced){
    p.textContent = '';
    p.appendChild(caret);
    quillEl.classList.add('show', 'writing');
    timer = setInterval(step, 34);
  }
  var ctl = { setTarget: setTarget, finish: finish };
  activeReveal = ctl;
  function placeQuill(){
    var pr = panel.getBoundingClientRect();
    var cr = caret.getBoundingClientRect();
    quillEl.style.left = (cr.left - pr.left) + 'px';
    quillEl.style.top = (cr.top - pr.top) + 'px';
  }
  function parkQuill(fade){
    var pr = panel.getBoundingClientRect();
    var jr = jarEl.getBoundingClientRect();
    quillEl.style.left = (jr.left - pr.left + jr.width * 0.35) + 'px';
    quillEl.style.top = (jr.top - pr.top - 4) + 'px';
    if (fade) setTimeout(function(){ quillEl.classList.remove('show'); }, 420);
  }
  function wordsDone(){
    var c = 0, i;
    for (i = 1; i < shown; i++)
      if (/\s/.test(target[i]) && /\S/.test(target[i - 1])) c++;
    return c;
  }
  function dip(resume){
    quillEl.classList.remove('writing');
    var pr = panel.getBoundingClientRect();
    var jr = jarEl.getBoundingClientRect();
    quillEl.style.left = (jr.left - pr.left + jr.width * 0.35) + 'px';
    quillEl.style.top = (jr.top - pr.top - 10) + 'px';
    /* Dip pacing (§41): the dip itself is Jacob's design and
       stays — the quill travels to the inkwell after every 3
       words. Its COST is now paced to the reply: the fixed
       400+200ms pause charged ~600ms per dip, so a 28-word reply
       paid ~5.4s of pure pause and the panel's render time blew
       the speed law even when generation took 2s. The pause now
       splits a ~1.2s total dip budget across the reply's dips —
       the gesture reads the same, the bill scales with length. */
    var words = target ? target.split(/\s+/).filter(Boolean).length : 0;
    var dips = Math.max(1, Math.floor(words / 3));
    var each = Math.max(100, Math.min(600, Math.round(1200 / dips)));
    var outMs = Math.round(each * 2 / 3), inMs = each - outMs;
    setTimeout(function(){
      if (done) return;
      quillEl.style.top = (jr.top - pr.top + 3) + 'px';
      setTimeout(function(){
        if (done) return;
        quillEl.classList.add('writing');
        resume();
      }, inMs);
    }, outMs);
  }
  function step(){
    if (done) return;
    if (shown >= target.length) return;
    /* chase speed: stately for a short reply, hurrying when the
       stream is far ahead — perceived speed without a blur */
    var behind = target.length - shown;
    var perTick = Math.max(1, Math.min(14, Math.ceil(behind / 14)));
    shown = Math.min(target.length, shown + perTick);
    p.textContent = target.slice(0, shown);
    p.appendChild(caret);
    log.scrollTop = log.scrollHeight;
    placeQuill();
    if (wordsDone() >= nextDipAt && shown < target.length){
      nextDipAt += 3;
      clearInterval(timer);
      dip(function(){
        if (done) return;
        placeQuill();
        timer = setInterval(step, 34);
      });
    }
  }
  function setTarget(text){
    target = text || "";
    if (reduced){ p.textContent = target; shown = target.length; }
  }
  function finish(finalText){
    if (done) return;
    done = true;
    if (timer) clearInterval(timer);
    p.textContent = (finalText != null ? finalText : target);
    quillEl.classList.remove('writing');
    parkQuill(true);
    if (activeReveal === ctl) activeReveal = null;
  }
  function revealTo(text){
    /* Whole-reply reveal (non-streamed arrival, or the final text
       after a stream): the quill chase writes it progressively —
       letters appear at the tip, dips every 3 words — until the
       shown text catches the target, then it settles. */
    setTarget(text);
    if (reduced){ finish(text); return; }
    var iv = setInterval(function(){
      if (done){ clearInterval(iv); return; }
      if (target.length && shown >= target.length){ clearInterval(iv); finish(text); }
    }, 60);
    setTimeout(function(){ clearInterval(iv); if (!done) finish(text); },
               Math.min(6000, 900 + (text ? text.length : 0) * 14));
  }
  ctl.revealTo = revealTo;
  p.parentNode.addEventListener('click', function(){
    if (!done) finish();
  });
  return ctl;
}
function revealReply(p, fullText){
  var ctl = startReveal(p);
  ctl.setTarget(fullText);
  /* non-streamed completion: let the chase run briefly, then settle */
  var iv = setInterval(function(){
    if (!fullText || p.textContent === fullText){ clearInterval(iv); ctl.finish(fullText); }
  }, 120);
  setTimeout(function(){ clearInterval(iv); ctl.finish(fullText); },
             Math.min(6500, 1100 + (fullText ? fullText.length : 0) * 16));
}

/* ---------- in-browser neural network — the cascade ----------
   GPU tiers (ENGINE_TIERS) plus the hosted Worker brain, one rule: he answers. A tier that fails
   or times out steps down to the next; the current tier is retried
   once on a transient failure first. The same brain prompt and the
   same RepetitionGuard drive every tier. Status lives in ONE line
   that updates in place (setStatus) — never a bubble per message.
   Messages sent while a brain is still loading are QUEUED and
   answered, in order, by whichever tier lands. There is no terminal
   failure state: if every tier fails, the status line says he is
   still reaching, and the next message restarts the cascade. */
var memory = new MemoryStore();
var conv = new Conversation(memory);
var guard = new RepetitionGuard();
var mode = null;
/* ---------- brain switch (Jacob, 2026-12-05) ----------
   A manual three-state control in the panel: Auto (the cascade
   as built), Hosted (the Worker brain only), On-device (the
   local WebGPU brain only). The choice is a UI preference, so
   it persists per-device in localStorage — the one exception to
   this shell's no-persistence rule, and it stores nothing about
   the visitor, only which brain they picked. modeEpoch
   invalidates any cascade run started under a previous setting:
   a brain that lands after a switch is discarded when its kind
   no longer matches, never silently adopted. */
var DN_BRAIN_KEY = "dn-brain-mode";
var brainMode = "auto";
try {
  var savedBrain = localStorage.getItem(DN_BRAIN_KEY);
  if (savedBrain === "hosted" || savedBrain === "device") brainMode = savedBrain;
} catch (e) {}
/* Public pages: hosted is the only visitor path (see the
   DN_TEST_MODE note at the top of initWidget) — the saved
   switch choice is honored on the test page only. */
if (!DN_TEST_MODE) brainMode = "hosted";
var modeEpoch = 0;
var cascadeSeq = 0;
var llmEngine = null, llmState = "idle";   /* idle|loading|ready|failed */
var pendingQueue = [];

/* Sampling regime — mirrors the tested harness configuration
   (training/daddy/runner.py). The guard escalates repetition_penalty
   and temperature on regeneration attempts. */
var BASE_SAMPLING = {
  temperature: 0.9,
  top_p: 0.95,
  repetition_penalty: 1.12,
  frequency_penalty: 0.0,
  presence_penalty: 0.0
};

function loadBrainFile(cb){
  if (window.DN_BRAIN) return cb(true);
  var done = false;
  var timer = setTimeout(function(){
    if (!done){ done = true; cb(false); }
  }, DN_TIMEOUTS.brainLoadMs);
  var s = document.createElement('script');
  s.src = "daddy-brain.js?v=18";
  s.onload = function(){ if (!done){ done = true; clearTimeout(timer); cb(!!window.DN_BRAIN); } };
  s.onerror = function(){ if (!done){ done = true; clearTimeout(timer); cb(false); } };
  document.head.appendChild(s);
}
function loadLib(cb){
  if (window.DaddyLLM) return cb(true);
  var s = document.createElement('script');
  s.type = "module";
  s.textContent = "import { CreateMLCEngine, CreateWebWorkerMLCEngine } from '" + WEBLLM_ESM + "'; window.DaddyLLM = { CreateMLCEngine: CreateMLCEngine, CreateWebWorkerMLCEngine: CreateWebWorkerMLCEngine };";
  document.head.appendChild(s);
  var tries = 0;
  var iv = setInterval(function(){
    tries++;
    if (window.DaddyLLM){ clearInterval(iv); cb(true); }
    else if (tries > 100){ clearInterval(iv); cb(false); }
  }, 200);
}
/* The single live status line: created once, updated in place,
   removed when a brain lands. Status text is never a chat bubble and
   never repeats per message. */
var statusEl = null;
function setStatus(text){
  if (!text){
    if (statusEl && statusEl.parentNode) statusEl.parentNode.removeChild(statusEl);
    statusEl = null;
    return;
  }
  if (!statusEl) statusEl = addMsg('Daddy Nietzsche', text, 'bot');
  else statusEl.querySelector('p').textContent = text;
  log.scrollTop = log.scrollHeight;
}

/* ---------- worker-isolated engines ----------
   The model runs in a Web Worker wherever the platform allows it:
   a model crash takes the worker, never the page or the chat. Each
   engine object carries __kill() so the watchdog can execute a dead
   engine and the cascade can step down. If a worker cannot be
   created at all, the loader falls back to the main-thread engine —
   function first, isolation preferred. */
function loadWebllmEngine(tier, progressCb){
  return new Promise(function(resolve, reject){
    loadLib(function(ok){
      if (!ok) return reject(new Error("webllm lib failed"));
      /* Stall detection: progress events are the heartbeat. A load
         that reports nothing for tierStallMs is declared stalled
         and rejected so the cascade steps down — the absolute
         timeoutMs in runTierList remains the outer bound, but no
         visitor watches a silent spinner for five minutes. */
      var lastAt = Date.now();
      var settled = false;
      var stallTimer = setInterval(function(){
        if (settled) return;
        if (Date.now() - lastAt > DN_TIMEOUTS.tierStallMs){
          settled = true;
          clearInterval(stallTimer);
          reject(new Error("tier load stalled"));
        }
      }, 5000);
      function ok1(engine){
        if (settled) return;
        settled = true;
        clearInterval(stallTimer);
        resolve(engine);
      }
      function bad1(e){
        if (settled) return;
        settled = true;
        clearInterval(stallTimer);
        reject(e);
      }
      var opts = { initProgressCallback: function(p){
        lastAt = Date.now();
        progressCb(Math.round((p.progress || 0) * 100));
      } };
      tryWorkerEngine(tier, opts).then(ok1, function(){
        window.DaddyLLM.CreateMLCEngine(tier.model, opts)
          .then(function(engine){
            engine.__kill = function(){
              try { if (engine.unload) engine.unload(); } catch (e) {}
            };
            ok1(engine);
          }).catch(bad1);
      });
    });
  });
}
function tryWorkerEngine(tier, opts){
  return new Promise(function(resolve, reject){
    var src = 'import * as webllm from "' + WEBLLM_ESM + '";' +
      'var handler = new webllm.WebWorkerMLCEngineHandler();' +
      'self.onmessage = function(msg){ handler.onmessage(msg); };';
    var url, worker;
    try {
      url = URL.createObjectURL(new Blob([src], { type: 'text/javascript' }));
      worker = new Worker(url, { type: 'module' });
    } catch (e) { return reject(e); }
    window.DaddyLLM.CreateWebWorkerMLCEngine(worker, tier.model, opts)
      .then(function(engine){
        engine.__kill = function(){ try { worker.terminate(); } catch (e) {} };
        resolve(engine);
      }, function(err){
        try { worker.terminate(); } catch (e) {}
        reject(err);
      });
  });
}

function loadTierEngine(tier, progressCb){
  /* WebGPU only. The WASM/CPU tiers were removed on Jacob's verdict
     (2026-12-05): too slow to load, too slow to answer. A browser
     with no GPU path gets the single status line, not a slow brain. */
  return loadWebllmEngine(tier, progressCb);
}

/* ---------- hosted engine (Cloudflare Worker, when wired) ----------
   When DN_WORKER_URL is set (after the wrangler deploy), the hosted
   brain answers FIRST — it is fast on every device, including phones
   with no GPU path. The Worker carries the brain prompt itself; the
   shell sends only conversation turns + mode/profile/memory/summary,
   and the RepetitionGuard still vets every reply. If the hosted
   brain dies or stalls, the watchdog kills it and the local GPU
   cascade takes over (deadTiers[-1] keeps the shell from retrying
   it this session). Empty URL = hosted tier disabled. */
var DN_WORKER_URL = "https://inf-complete-known-pursue.trycloudflare.com";
/* ---------- FAILURE CASES — specified behavior, every one ----------
   The code infers nothing. Each case below names its detection,
   its retry, its step-down, and its visitor-visible outcome. A
   case without a named visitor-side test does not count as
   handled (Jacob's coding discipline, 2026-12-05).
   1. EMPTY BODY (200, content empty/whitespace): hostedReplyText
      returns null → create() throws "hosted empty" → guarded path
      retries (3 attempts, escalating penalty) → tierFail: tier
      marked dead, question re-queued at front, cascade steps
      down. Never a blank bubble.
   2. EMPTY STREAM (200, stream ends, zero content chunks):
      __streamCreate throws "hosted stream empty" → same path as 1.
   3. NON-200 STATUS: create/__streamCreate throw on !r.ok →
      same retry/step-down path as 1.
   4. MALFORMED JSON (200, unparseable body): r.json() rejects →
      same path as 1.
   5. HOSTED STALL (no response, or stream silent): per-request
      timeout hostedMs (15s; idle-reset per chunk on streams)
      aborts the fetch → same path as 1.
   6. QUESTION-LEVEL STALL (any cause, no settled answer):
      answerDeadlineMs (45s) fires tierFail — step down, question
      re-queued. No question waits forever on one brain.
   7. BRAIN FILE FAILURE (daddy-brain.js unreachable): brainLoadMs
      (15s) or onerror → llmState "failed", single status line;
      the next visitor message restarts the cascade. Questions
      stay queued.
   8. TIER LOAD STALL (local GPU tier, no progress events):
      tierStallMs (45s) rejects the load → runTierList retries
      once, then steps down. Absolute bound: tier.timeoutMs.
   9. WORKER/ENGINE DEATH MID-ANSWER: generation watchdog
      (GEN_WATCHDOG_MS) executes the engine, marks the tier dead;
      recover() steps down and answers the pending question.
   10. NO GPU PATH: probe finds no adapter in page context → one
       worker-context attempt of the 1.5B → if that fails, the
       single status line carries the state; questions stay
       queued for the next attempt. No device-blaming copy.
   11. ALL TIERS DEAD: status line states he is still reaching;
       questions remain queued, none dropped, none answered with
       a canned line. A later message restarts the cascade.
   12. DUPLICATE CONTENT (guard): streamed sentences are released
       only after the duplicate check (SentenceGate); the guarded
       path regenerates up to 3 times, then strips duplicates.
       A shorter fresh reply beats a repeated one. */
function makeHostedEngine(){
  var ctrl = null;
  function payload(opts, stream){
    var turns = opts.messages.filter(function(m){ return m.role !== "system"; });
    return JSON.stringify({
      messages: turns,
      mode: mode || null,
      profile: conv.profile.promptBlock(),
      memory: conv.memory.promptBlock(),
      summary: conv.summary || "",
      temperature: opts.temperature, top_p: opts.top_p,
      repetition_penalty: opts.repetition_penalty,
      max_tokens: opts.max_tokens, stream: !!stream
    });
  }
  function truncStops(txt, opts){
    (opts.stop || []).forEach(function(s){
      var i = txt.indexOf(s);
      if (i >= 0) txt = txt.slice(0, i);
    });
    return txt;
  }
  return {
    __tier: -1,
    __kill: function(){ if (ctrl) try { ctrl.abort(); } catch (e) {} },
    chat: { completions: { create: function(opts){
      ctrl = new AbortController();
      var sig = ctrl.signal;
      var to = setTimeout(function(){ try { ctrl.abort(); } catch (e) {} }, DN_TIMEOUTS.hostedMs);
      return fetch(DN_WORKER_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: payload(opts, false), signal: sig
      }).then(function(r){
        if (!r.ok) throw new Error("hosted " + r.status);
        return r.json();
      }).then(function(j){
        /* An empty body is a FAILED tier, not a reply: throw so the
           cascade treats it like any other failure (retry, then
           step down) instead of rendering a blank bubble. */
        var txt = hostedReplyText(j);
        if (txt === null) throw new Error("hosted empty");
        return { choices: [{ message: { content: truncStops(txt, opts) } }] };
      }).then(function(v){ clearTimeout(to); return v; },
              function(e){ clearTimeout(to); throw e; });
    } } },
    __streamCreate: function(opts, onChunk){
      ctrl = new AbortController();
      var sig = ctrl.signal;
      /* Idle timeout, not total: a healthy stream keeps resetting
         it with every chunk; a stalled stream aborts. */
      var to = null;
      function armIdle(){
        if (to) clearTimeout(to);
        to = setTimeout(function(){ try { ctrl.abort(); } catch (e) {} }, DN_TIMEOUTS.hostedMs);
      }
      armIdle();
      return fetch(DN_WORKER_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: payload(opts, true), signal: sig
      }).then(function(r){
        if (!r.ok || !r.body) throw new Error("hosted stream " + r.status);
        var reader = r.body.getReader();
        var decoder = new TextDecoder();
        var buf = "";
        var gotContent = false;
        function pump(){
          return reader.read().then(function(res){
            if (res.done){
              if (to) clearTimeout(to);
              /* A stream that ends with no content at all is a
                 failed tier, same as an empty body. */
              if (!gotContent) throw new Error("hosted stream empty");
              return;
            }
            armIdle();
            buf += decoder.decode(res.value, { stream: true });
            var lines = buf.split("\n");
            buf = lines.pop();
            lines.forEach(function(line){
              line = line.trim();
              if (line.indexOf("data:") !== 0) return;
              var data = line.slice(5).trim();
              if (data === "[DONE]") return;
              try {
                var j = JSON.parse(data);
                if (j.response){ gotContent = true; onChunk(j.response); }
              } catch (e) {}
            });
            return pump();
          });
        }
        return pump();
      });
    }
  };
}

function ensureEngine(){
  if (llmState === "ready" || llmState === "loading") return;
  var epoch = modeEpoch;
  var seq = ++cascadeSeq;
  llmState = "loading";
  loadBrainFile(function(okBrain){
    if (epoch !== modeEpoch) return restartCascade();
    if (!okBrain){
      llmState = "failed";
      setStatus("The brain scroll itself did not load — check the connection; I keep reaching for it.");
      return;
    }
    if (brainMode === "hosted"){ tryHosted(); return; }
    /* Tier 1 — the in-browser brain. Capable devices run Daddy
       locally: no server generation call, no quota, no cap. The
       smallest viable model (1.5B) loads FIRST — the 3B load is
       what killed Jacob's Chrome tab, so nothing heavier is
       attempted at first contact. */
    probeWebGPU().then(function(probe){
      if (epoch !== modeEpoch) return restartCascade();
      if (probe === 'ok'){
        /* CONTACT track: the 1.5B graphics brain. */
        runTierList(CONTACT_ORDER, 0, 0, true, onContact, afterLocal);
      } else {
        /* The page context granted no adapter. Conclusion NOT drawn:
           a worker has its own GPU view, so the 1.5B gets one
           worker-context attempt before the shell says anything
           final. Queued questions stay queued either way. */
        setStatus(tierStatusText(2, 0));
        loadTierEngine(ENGINE_TIERS[2], function(pct){
          setStatus(tierStatusText(2, pct));
        }).then(function(engine){
          try { engine.__tier = 2; } catch (e) {}
          onContact(engine);
        }).catch(afterLocal);
      }
    });
    /* Local tiers exhausted: Auto falls through to the hosted
       brain; On-device mode stays on-device and says so plainly. */
    function afterLocal(){
      if (brainMode === "device") return onDeviceNoContact();
      tryHosted();
    }
    /* Tier 2 — the hosted Worker brain: devices with no GPU path,
       and recovery when the local brain cannot load or dies. In
       Hosted mode it is the ONLY tier: a dead hosted brain is
       reported on the panel, never silently swapped for local. */
    function tryHosted(){
      if (epoch !== modeEpoch) return restartCascade();
      if (DN_WORKER_URL && !deadTiers[-1]){
        llmEngine = makeHostedEngine();
        llmState = "ready";
        setStatus(null);
        drainQueue();
        return;
      }
      if (brainMode === "hosted") return onHostedDown();
      onNoContact();
    }
  });
  function restartCascade(){
    /* Only the newest run may restart itself: a stale callback
       from a superseded run dies quietly instead of spawning a
       second cascade alongside its replacement. */
    if (seq !== cascadeSeq) return;
    llmState = "idle";
    ensureEngine();
  }
  function onContact(engine){
    if (epoch !== modeEpoch){
      try { if (engine.__kill) engine.__kill(); } catch (e) {}
      return restartCascade();
    }
    llmEngine = engine; llmState = "ready";
    setStatus(null);
    drainQueue();
    scheduleUpgrade();
  }
  function onHostedDown(){
    llmState = "failed";
    setStatus(DN_TEST_MODE
      ? "My hosted brain is unreachable right now — your words stay queued and I keep reaching for it. The switch above can put me on the on-device brain instead."
      : "My hosted brain is unreachable right now — your words stay queued and I keep reaching for it.");
    scheduleRevival();
  }
  function onDeviceNoContact(){
    /* Wording follows the blame law: the line states what Daddy
       cannot do in this browser, never a defect in the visitor's
       device. Questions stay queued; revival retries local. */
    llmState = "failed";
    setStatus("I can't wake my on-device brain in this browser — flip the switch above to Hosted and I'll answer from the cloud. Your words stay queued either way.");
    scheduleRevival();
  }
  function onNoContact(){
    llmState = "failed";
    setStatus("Still reaching for a brain I can run on this page — nothing has loaded yet, and your words stay queued, not lost.");
    scheduleRevival();
  }
}

/* Revival: while questions remain queued and no brain is live,
   dead tiers get a fresh attempt after the revival cooldown —
   one timer at a time, repeating each exhaustion cycle until a
   brain lands or the queue empties. */
var revivalTimer = null;
function scheduleRevival(){
  if (revivalTimer) return;
  if (!pendingQueue.length) return;
  revivalTimer = setTimeout(function(){
    revivalTimer = null;
    if (!pendingQueue.length || llmState === "ready") return;
    deadTiers = {};
    llmState = "idle";
    setStatus("Reaching again — your words are still queued, not lost.");
    ensureEngine();
  }, DN_TIMEOUTS.revivalMs);
}

/* Stable-session step-up gate: a heavier brain is attempted ONLY
   after the contact brain (1.5B) has completed at least one answer
   and held the session for a settle window. A big load during
   first contact is how a tab dies before it ever answers; a
   proven session is the evidence the device can carry more. */
var dnAnswersDone = 0;
var upgradeTimer = null;
function scheduleUpgrade(){
  if (upgradeTimer) return;
  upgradeTimer = setTimeout(function(){
    upgradeTimer = null;
    if (llmState !== "ready" || !llmEngine) return;
    if (llmEngine.__tier !== 2) return;
    if (dnAnswersDone < 1){ scheduleUpgrade(); return; }
    startUpgrade();
  }, 20000);
}

/* UPGRADE track (memory discipline): heavier GPU brains load in the
   background ONLY where gating proves headroom. Constrained devices
   (deviceMemory <= 2) never hold two brains and never upgrade;
   mid devices (<= 4) unload the current brain before the heavier
   load starts and reload the contact brain if the upgrade fails;
   roomy devices load first, swap, then unload the old brain. */
function startUpgrade(){
  var env = deviceEnv();
  if (env.mem != null && env.mem <= 2) return;
  var order = UPGRADE_ORDER.filter(function(i){ return tierAllowed(i, env); });
  if (!order.length) return;
  var constrained = env.mem != null && env.mem <= 4;
  var oldEngine = llmEngine;
  if (constrained && oldEngine){
    try { if (oldEngine.__kill) oldEngine.__kill(); } catch (e) {}
    llmEngine = null;
  }
  runTierList(order, 0, 0, false, function(bigEngine){
    if (llmState !== "ready" || brainMode === "hosted"){ try { bigEngine.__kill(); } catch (e) {} return; }
    llmEngine = bigEngine;
    if (!constrained && oldEngine && oldEngine !== bigEngine){
      try { if (oldEngine.__kill) oldEngine.__kill(); } catch (e) {}
    }
  }, function(){
    if (constrained && llmState === "ready" && !llmEngine){
      runTierList(CONTACT_ORDER, 0, 0, false, function(engine){
        if (llmState === "ready") llmEngine = engine;
      }, function(){});
    }
  });
}

/* Walk a tier list: pre-flight gating and dead tiers are skipped
   BEFORE any attempt (a gated-out tier is never attempted — the
   cascade steps down on load errors, never on a crash it had to
   survive). One retry per tier, per-tier timeout, step down on
   exhaustion. onOk(engine) fires with the first tier that loads;
   onFail() when the list is exhausted. showStatus=false runs
   silently (background upgrade). */
function runTierList(order, pos, attemptNo, showStatus, onOk, onFail){
  if (pos >= order.length){ onFail(); return; }
  var idx = order[pos];
  var tier = ENGINE_TIERS[idx];
  if (!tierAllowed(idx) || deadTiers[idx]){
    runTierList(order, pos + 1, 0, showStatus, onOk, onFail);
    return;
  }
  if (showStatus) setStatus(tierStatusText(idx, 0));
  var settled = false;
  function fail(){
    if (attemptNo < 1) runTierList(order, pos, attemptNo + 1, showStatus, onOk, onFail);
    else runTierList(order, pos + 1, 0, showStatus, onOk, onFail);
  }
  var timer = setTimeout(function(){
    if (!settled){ settled = true; fail(); }
  }, tier.timeoutMs);
  loadTierEngine(tier, function(pct){
    if (!settled && showStatus) setStatus(tierStatusText(idx, pct));
  }).then(function(engine){
    if (settled) return;
    settled = true; clearTimeout(timer);
    try { engine.__tier = idx; } catch (e) {}
    onOk(engine);
  }).catch(function(){
    if (settled) return;
    settled = true; clearTimeout(timer);
    fail();
  });
}

/* Queued messages are answered in order once a brain lands. */
function drainQueue(){
  if (llmState !== "ready") return;
  var text = pendingQueue.shift();
  if (text == null) return;
  answerNow(text, function(){ drainQueue(); });
}

var longAsk = /\b(explain|in detail|tell me more|story|rant|essay|describe|elaborate)\b/i;

/* Per-tier token budget from the two hard ceilings (Jacob): simple
   answers finish inside 4 seconds, complicated ones inside 15 —
   sized from each tier's expected tokens/sec; weaker tiers answer
   shorter. The long budget applies only to complicated asks. */
function tokenCap(text){
  return tokenCapFor(llmEngine ? llmEngine.__tier : -1, longAsk.test(text));
}

function samplingOpts(msgs, attempt, text){
  return {
    messages: msgs,
    temperature: BASE_SAMPLING.temperature + 0.05 * attempt,
    top_p: BASE_SAMPLING.top_p,
    repetition_penalty: BASE_SAMPLING.repetition_penalty + 0.2 * attempt,
    frequency_penalty: BASE_SAMPLING.frequency_penalty,
    presence_penalty: BASE_SAMPLING.presence_penalty,
    stop: ["\nUser:", "User:", "\nVisitor:"],
    max_tokens: tokenCap(text)
  };
}

/* ---------- watchdog + auto-recovery ----------
   Every generation call races a watchdog. A worker that dies,
   errors, or stalls past the limit is executed (__kill), its tier
   is marked dead for the session, and answerNow steps the cascade
   down and re-answers the pending question — no question is ever
   left hanging. Recovery is silent except the single status line. */
var engineDied = false;
var GEN_WATCHDOG_MS = 50000;
function killCurrentEngine(){
  if (!llmEngine) return;
  if (llmEngine.__tier != null) deadTiers[llmEngine.__tier] = true;
  try { if (llmEngine.__kill) llmEngine.__kill(); } catch (e) {}
  llmEngine = null;
  if (llmState === "ready") llmState = "idle";
}
function callEngine(factory){
  return new Promise(function(resolve, reject){
    var settled = false;
    var timer = setTimeout(function(){
      if (settled) return;
      settled = true;
      engineDied = true;
      killCurrentEngine();
      reject(new Error("engine watchdog"));
    }, GEN_WATCHDOG_MS);
    factory().then(function(v){
      if (!settled){ settled = true; clearTimeout(timer); resolve(v); }
    }, function(e){
      if (!settled){ settled = true; clearTimeout(timer); reject(e); }
    });
  });
}

function generateOnce(msgs, attempt, text){
  return callEngine(function(){
    return llmEngine.chat.completions.create(samplingOpts(msgs, attempt, text));
  })
  .then(function(res){
    var out = res && res.choices && res.choices[0] && res.choices[0].message && res.choices[0].message.content;
    return out ? String(out).trim() : "";
  });
}

/* Streaming attempt: token pieces feed a SentenceGate; only complete,
   duplicate-checked sentences are released to the reveal. Resolves
   when the stream ends (or rejects on any stream failure). */
function streamAttempt(msgs, text, onChunk){
  var opts = samplingOpts(msgs, 0, text);
  if (llmEngine.__streamCreate){
    return callEngine(function(){ return llmEngine.__streamCreate(opts, onChunk); });
  }
  opts.stream = true;
  return callEngine(function(){
    return llmEngine.chat.completions.create(opts).then(async function(stream){
      for await (var chunk of stream){
        var d = chunk && chunk.choices && chunk.choices[0] && chunk.choices[0].delta;
        if (d && d.content) onChunk(d.content);
      }
    });
  });
}

/* Streamed, sentence-gated generation. If the stream drops a
   sentence (dirty), comes back empty, or fails outright, the
   whole-reply guarded path runs instead — the guarantee holds
   either way; only gate-passed sentences were ever on screen. */
function generateStreamed(msgs, text, prior, ctl, doneCb){
  var gate = new SentenceGate(prior);
  streamAttempt(msgs, text, function(chunk){
    var released = gate.push(chunk);
    if (released.length) ctl.setTarget(gate.released.join(" "));
  }).then(function(){
    if (engineDied) return doneCb(null, true);
    var res = gate.finish();
    var clean = (res.text || "").trim();
    if (!res.dirty && clean.length >= 3) return doneCb(clean, false);
    fallback();
  }).catch(function(){
    if (engineDied) return doneCb(null, true);
    fallback();
  });
  function fallback(){
    generateGuarded(msgs, text, prior, function(reply, died){ doneCb(reply, died); });
  }
}

/* Guarded generation: up to 3 attempts with escalating repetition
   penalty; a reply with a duplicate sentence (or an empty reply) is
   never shown. Final fallback strips the duplicated sentences from
   the least-duplicated attempt. */
function generateGuarded(msgs, text, prior, show){
  var attempts = [];
  var attempt = 0;
  function tryOnce(){
    generateOnce(msgs, attempt, text).then(function(reply){
      attempts.push(reply);
      var bad = !reply || reply.length < 3 ||
        guard.duplicates(reply, prior).length > 0;
      if (!bad) return show(reply, false);
      attempt++;
      if (attempt < 3) return tryOnce();
      var best = attempts.slice().sort(function(a, b){
        return guard.duplicates(a, prior).length -
               guard.duplicates(b, prior).length;
      })[0];
      var stripped = guard.strip(best || "", prior);
      if (!stripped) stripped = guard.strip(best || "", []);
      var finalText = stripped || best || "";
      /* Total emptiness is a tier failure (show(null, true)), never
         a blank bubble: the caller steps down and re-queues. */
      if (!finalText.trim()) return show(null, true);
      show(finalText, false);
    }).catch(function(){
      if (engineDied) return show(null, true);
      attempt++;
      if (attempt < 3) return tryOnce();
      var lastResort = attempts.length ? (guard.strip(attempts[0], prior) || attempts[0]) : "";
      if (!lastResort || !lastResort.trim()) return show(null, true);
      show(lastResort, false);
    });
  }
  tryOnce();
}

/* ---------- flip-flop lottery (local-brain mirror) ----------
   Same mechanism the Worker enforces on the hosted path (see
   worker/daddy-worker.js): the code draws the roast target, the
   model writes the joke. Roster: window.DN_LOTTERY, generated
   from training/roster.json — one source for both paths. */
var DN_LOT_POOLS = ["democrat", "republican", "independent"];
var DN_LOT_ASK = ["politic", "congress", "democrat", "republican",
  "independent", "libertarian", "third party", "senator", "representative",
  "governor", "president", "politician", "washington", "candidate",
  "election", "gop", "party", "parties", "fart", "lawmaker", "capitol",
  "white house", "supreme court", "senate", "the left", "the right",
  "dnc", "rnc"];
function dnLotFlat() {
  var out = [];
  var pools = (window.DN_LOTTERY || {}).pools || {};
  DN_LOT_POOLS.forEach(function (pool) {
    var branches = (pools[pool] || {}).branches || {};
    Object.keys(branches).forEach(function (b) {
      branches[b].forEach(function (e) {
        out.push({ name: e.name, markers: e.markers, note: e.note,
                   pool: pool, poolLabel: pools[pool].label });
      });
    });
  });
  return out;
}
function dnLotNamesIn(flat, text) {
  var low = String(text || "").toLowerCase(), found = [];
  flat.forEach(function (e) {
    for (var i = 0; i < e.markers.length; i++) {
      var pos = low.indexOf(e.markers[i]);
      if (pos >= 0) { found.push({ entry: e, pos: pos }); break; }
    }
  });
  found.sort(function (a, b) { return a.pos - b.pos; });
  return found;
}
function dnLotteryDirective(userText) {
  if (!window.DN_LOTTERY) return null;
  var low = " " + String(userText || "").toLowerCase() + " ";
  var political = DN_LOT_ASK.some(function (k) { return low.indexOf(k) >= 0; });
  if (!political) return null;
  var flat = dnLotFlat();
  if (!flat.length) return null;
  if (dnLotNamesIn(flat, userText).length) return null; /* visitor named him */
  /* Explicit party ask (§41, mirrors the Worker): naming a party
     names the target class — the draw restricts to that pool and
     the alternation rule yields to the visitor's words. */
  var explicitPool = null, explicitPos = -1;
  var poolWords = {
    democrat: [" democrat ", " democrats ", " democratic "],
    republican: [" republican ", " republicans ", " gop "],
    independent: [" independent ", " independents ", " libertarian ",
                  " libertarians ", " third party "]
  };
  DN_LOT_POOLS.forEach(function (p) {
    poolWords[p].forEach(function (w) {
      var idx = low.indexOf(w);
      if (idx >= 0 && (explicitPos < 0 || idx < explicitPos)) {
        explicitPool = p; explicitPos = idx;
      }
    });
  });
  var spent = {}, lastPool = null, i, f;
  for (i = 0; i < conv.messages.length; i++) {
    f = dnLotNamesIn(flat, conv.messages[i].content);
    f.forEach(function (x) { spent[x.entry.name] = true; });
    if (conv.messages[i].role === "assistant" && f.length) lastPool = f[0].entry.pool;
  }
  var pools = DN_LOT_POOLS.filter(function (p) { return p !== lastPool; });
  var pool = explicitPool || pools[Math.floor(Math.random() * pools.length)];
  var cands = flat.filter(function (e) { return e.pool === pool && !spent[e.name]; });
  if (!cands.length) cands = flat.filter(function (e) { return e.pool === pool; });
  if (!cands.length) return null;
  var pick = cands[Math.floor(Math.random() * cands.length)];
  return "LOTTERY DIRECTIVE — CODE-ASSIGNED TARGET (non-negotiable; it overrides any dartboard habit or favorite of yours): this reply is a political roast and it LEADS with "
    + pick.name + " (" + pick.poolLabel + "; " + pick.note + "). Open the roast on "
    + pick.name + " — no other politician leads, and no other politician is named before "
    + pick.name + ". The joke is mandatory: build the roast on a comic image, a comparison, or an absurd twist — insults with no joke in them are a failed reply.";
}

function answerNow(text, doneCb){
  engineDied = false;
  var t = addMsg('Daddy Nietzsche', 'Thinking…', 'bot');
  var ctl = startReveal(t.querySelector('p'));
  var modeLine = (mode && window.DN_BRAIN.modes[mode]) || null;
  var msgs = conv.buildMessages(window.DN_BRAIN.system, modeLine);
  var lotDir = dnLotteryDirective(text);
  if (lotDir) msgs[0].content += "\n\n" + lotDir;
  var prior = conv.priorReplies();
  /* Per-question deadline: a question that has not settled within
     answerDeadlineMs is a failed tier — step down and re-queue it.
     settle() makes every exit path single-fire, so the deadline
     can never race a late answer into a double render. */
  var settled = false;
  var deadline = setTimeout(function(){
    if (settled) return;
    settled = true;
    tierFail();
  }, DN_TIMEOUTS.answerDeadlineMs);
  function settle(fn){
    if (settled) return;
    settled = true;
    clearTimeout(deadline);
    fn();
  }
  generateStreamed(msgs, text, prior, ctl, function(reply, died){
    if (died) return settle(function(){ if (engineDied) recover(); else tierFail(); });
    if (!reply){
      /* one fresh pass before stepping down — an empty reply is
         never displayed and never replaced with a canned line */
      generateGuarded(msgs, text, prior, function(reply2, died2){
        if (died2) return settle(function(){ if (engineDied) recover(); else tierFail(); });
        if (!reply2) return settle(function(){ tierFail(); });
        finishReply(reply2);
      });
      return;
    }
    finishReply(reply);
  });
  function recover(){
    /* The brain died mid-answer: the watchdog already executed it.
       Step the cascade down and answer THIS question with the next
       brain — the visitor never repeats himself, never sees a dead
       chat. One status line, updated in place. */
    ctl.finish('');
    if (t.parentNode) t.parentNode.removeChild(t);
    setStatus("That brain just died on me — stepping down and answering anyway.");
    pendingQueue.unshift(text);
    llmState = "idle";
    ensureEngine();
    if (doneCb) doneCb();
  }
  function tierFail(){
    /* An empty or failed response is a FAILED TIER (the retries
       already happened inside generation): kill this brain, mark
       it dead for the session, step down, and answer THIS question
       with the next brain. The bubble is removed, never left
       blank. If no tier remains, the question stays queued and
       the single status line carries the state. */
    ctl.finish('');
    if (t.parentNode) t.parentNode.removeChild(t);
    killCurrentEngine();
    setStatus("That brain answered empty — stepping down and answering anyway.");
    pendingQueue.unshift(text);
    llmState = "idle";
    ensureEngine();
    if (doneCb) doneCb();
  }
  function finishReply(reply){
    /* Render guard: nothing empty ever reaches the page. A real
       reply goes through the quill reveal — the writing IS the
       render, streamed or whole. */
    if (!reply || !reply.trim()) return settle(function(){ tierFail(); });
    settle(function(){
      ctl.revealTo(reply);
      log.scrollTop = log.scrollHeight;
      conv.addAssistant(reply);
      dnAnswersDone++;
      if (doneCb) doneCb();
    });
  }
}

function ask(text, displayText){
  addMsg('You', displayText || text, 'user');
  conv.addUser(text);
  if (llmState !== "ready"){
    /* still loading (or stepping down): queue it — the message is
       answered by whichever tier lands, never met with a notice */
    pendingQueue.push(text);
    ensureEngine();
    return;
  }
  answerNow(text, null);
}

var MODE_LABELS = { campaign: "Campaign pitch", philosophy: "Philosophy", toilet: "Toilet joke", congress: "Roast Congress", discordian: "Go Discordian" };

function handleUser(text, forcedMode){
  if (text){ ask(text); return; }
  var m = forcedMode || mode;
  if (m) ask("Give me a fresh one, Daddy: " + (MODE_LABELS[m] || "surprise me") + ".", MODE_LABELS[m] || "Surprise me");
}

form.addEventListener('submit', function(e){
  e.preventDefault();
  var text = input.value.trim();
  if (!text && !mode) return;
  handleUser(text, null);
  input.value = '';
});

document.querySelectorAll('#dn-chips button').forEach(function(b){
  b.addEventListener('click', function(){
    var m = b.getAttribute('data-mode');
    if (mode === m){ mode = null; b.classList.remove('on'); return; }
    mode = m;
    document.querySelectorAll('#dn-chips button').forEach(function(x){ x.classList.remove('on'); });
    b.classList.add('on');
    var text = input.value.trim();
    if (text){ ask(text); input.value = ''; }
    else handleUser('', m);
  });
});

/* ---------- brain switch wiring ----------
   Flipping the switch persists the choice, invalidates any
   cascade run started under the old setting (modeEpoch), and
   tears down a live engine whose kind no longer fits — without
   marking its tier dead, because a switch is a preference, not
   a failure. Queued questions re-enter the cascade under the
   new setting; a stale failure line is cleared. */
var brainBtns = document.querySelectorAll('#dn-brainrow button');
function paintBrainSwitch(){
  brainBtns.forEach(function(b){
    b.classList.toggle('on', b.getAttribute('data-brain') === brainMode);
  });
}
function setBrainMode(m){
  if (m !== 'hosted' && m !== 'device') m = 'auto';
  var changed = m !== brainMode;
  brainMode = m;
  try { localStorage.setItem(DN_BRAIN_KEY, m); } catch (e) {}
  paintBrainSwitch();
  if (!changed) return;
  modeEpoch++;
  if (llmEngine){
    var t = llmEngine.__tier;
    var fits = brainMode === 'auto' ||
      (brainMode === 'hosted' ? t === -1 : (t != null && t >= 0));
    if (!fits){
      try { if (llmEngine.__kill) llmEngine.__kill(); } catch (e) {}
      llmEngine = null;
      if (llmState === 'ready') llmState = 'idle';
    }
  }
  if (llmState === 'failed'){ llmState = 'idle'; setStatus(null); }
  if (llmState === 'idle' && pendingQueue.length) ensureEngine();
}
brainBtns.forEach(function(b){
  b.addEventListener('click', function(){ setBrainMode(b.getAttribute('data-brain')); });
});
paintBrainSwitch();

/* Warm-up (speed rule): the brain starts loading the moment the
   page opens, not at the first click — first contact should find
   him ready or nearly ready. */
ensureEngine();
}
try { initWidget(); } catch (e) { /* the page outranks the widget */ }
})();
