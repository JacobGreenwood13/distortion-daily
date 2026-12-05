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
   The brain loads through a CASCADE (WebLLM 3B, WebLLM 1.5B,
   ONNX 1.5B on WASM, ONNX 0.5B on WASM): any failure steps down
   automatically, status shows in one line that updates in place,
   and messages sent while loading are queued and answered by
   whichever tier lands. No terminal could-not-load state exists,
   and no scripted answer exists anywhere in this file. */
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
    clean: "they keep it clean — match that on plain topics (dry wit over crude words), but roasts, insults, and Congress still get cursed at: that is house style, not their register",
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

/* ---------- conversation (history window + rolling summary) ---------- */
var WINDOW = 24;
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
    approx: "~4.7 GB, WebGPU, strong devices", timeoutMs: 600000 },
  { kind: "webllm", model: "Qwen2.5-3B-Instruct-q4f16_1-MLC",
    approx: "~1.75 GB, WebGPU", timeoutMs: 420000 },
  { kind: "webllm", model: "Qwen2.5-1.5B-Instruct-q4f16_1-MLC",
    approx: "~0.9 GB, WebGPU", timeoutMs: 300000 },
  { kind: "onnx", model: "onnx-community/Qwen2.5-1.5B-Instruct",
    dtype: "q4", approx: "~1.0 GB, WASM/CPU", timeoutMs: 420000 },
  { kind: "onnx", model: "onnx-community/Qwen2.5-0.5B-Instruct",
    dtype: "q4", approx: "~0.35 GB, WASM/CPU", timeoutMs: 300000 }
];
function tierStatusText(idx, pct){
  var p = (pct != null && pct > 0) ? " — " + pct + "%" : "";
  var base = [
    "Waking the big brain" + p + " (one-time download; it stays on this device).",
    "That brain was too heavy for this device — stepping down a size, same mouth" + p + ".",
    "Lighter brain, same mouth" + p + ".",
    "No graphics brain in this browser — switching to the slow-cooked brain" + p + ".",
    "Down to the pocket brain — small, stubborn, still me" + p + "."
  ];
  return base[idx] || base[0];
}

/* ---------- unit-test export (node); inert in the browser ---------- */
if (typeof module !== "undefined" && module.exports){
  module.exports = {
    splitSentences: splitSentences, normalizeText: normalizeText,
    hasProfanity: hasProfanity, MemoryStore: MemoryStore,
    PersonalityProfile: PersonalityProfile,
    RepetitionGuard: RepetitionGuard, Conversation: Conversation,
    ENGINE_TIERS: ENGINE_TIERS, tierStatusText: tierStatusText
  };
}
if (typeof document === "undefined") return;

/* ---------- UI ----------
   Presentation: founding-era paper. Typography (Jacob's correction):
   Colonial cursive throughout — "Meddon" (copperplate with real
   stroke weight) for body text at ~19.5px / 1.6 line-height, "Great
   Vibes" for display lines (his name, headers). "IM Fell English"
   remains only as a load-failure fallback. Ink: near-black brown
   #14100b with a hair of same-tone text-shadow for ink bite.
   Parchment is pure CSS: layered gradients for mottling + inset
   shadows for edge darkening, no external images. The quill +
   inkwell are inline SVG/CSS. */
var fontLink = document.createElement('link');
fontLink.rel = 'stylesheet';
fontLink.href = 'https://fonts.googleapis.com/css2?family=Meddon&family=Great+Vibes&family=IM+Fell+English:ital@0;1&display=swap';
document.head.appendChild(fontLink);

var css = [
"#dn-wrap{position:fixed;top:12px;left:50%;transform:translateX(-50%);z-index:99999;display:flex;flex-direction:column;align-items:center;font-family:'Meddon','Great Vibes','IM Fell English',cursive;color:#14100b}",
"#dn-orb{width:84px;height:84px;border-radius:50%;border:2px solid #2a2018;cursor:pointer;padding:0;overflow:hidden;background:#f3e5c3;box-shadow:0 10px 22px rgba(20,12,4,.5),0 3px 6px rgba(20,12,4,.35),inset 0 -8px 14px rgba(90,60,20,.35),inset 0 6px 10px rgba(255,252,240,.7);transform:perspective(300px) rotateX(6deg);transition:transform .18s ease,box-shadow .18s ease}",
"#dn-orb:hover{transform:perspective(300px) rotateX(0deg) scale(1.06)}",
"#dn-orb:active{transform:scale(.96)}",
"#dn-orb img{width:100%;height:100%;object-fit:cover;object-position:center 30%;display:block;pointer-events:none}",
"#dn-tag{margin-top:5px;background:#7d1f24;color:#f7ecd2;font-family:'Great Vibes',cursive;font-weight:400;font-size:1.6rem;line-height:1.15;padding:.1rem .8rem .2rem;border:1px solid #2a2018;box-shadow:0 3px 7px rgba(20,12,4,.35)}",
"#dn-panel{display:none;position:relative;width:min(94vw,400px);margin-top:8px;color:#14100b;border:1px solid #6d5636;border-radius:6px 14px 8px 16px/10px 6px 14px 8px;background-color:#efe0ba;background-image:radial-gradient(ellipse 180px 90px at 18% 12%,rgba(160,120,60,.20),rgba(160,120,60,0) 70%),radial-gradient(ellipse 140px 110px at 84% 30%,rgba(120,84,40,.16),rgba(120,84,40,0) 70%),radial-gradient(ellipse 220px 130px at 55% 88%,rgba(150,110,55,.18),rgba(150,110,55,0) 72%),radial-gradient(ellipse 90px 60px at 70% 62%,rgba(105,74,35,.12),rgba(105,74,35,0) 70%),linear-gradient(160deg,#f4e8c6 0%,#eedcae 48%,#e6d09e 100%);box-shadow:0 16px 34px rgba(20,12,4,.5),inset 0 0 34px rgba(112,78,32,.38),inset 0 0 6px rgba(84,56,20,.45)}",
"#dn-panel.open{display:block}",
"#dn-head{display:flex;justify-content:space-between;align-items:baseline;padding:.45rem .8rem .3rem;border-bottom:1px solid rgba(84,56,20,.5)}",
"#dn-head b{font-family:'Great Vibes',cursive;font-size:2.05rem;font-weight:400;line-height:1.1;color:#14100b;text-shadow:0 0 .5px rgba(20,16,11,.65)}",
"#dn-head span{font-family:'IM Fell English',serif;font-size:.8rem;font-style:italic;opacity:.8}",
"#dn-log{max-height:330px;overflow-y:auto;padding:.55rem .8rem .4rem}",
".dn-msg{margin:0 0 .5rem;padding:.3rem .55rem .35rem}",
".dn-msg.user{margin-left:2.2rem;text-align:right}",
".dn-msg .who{display:block;font-size:1.02rem;letter-spacing:.03em;color:#7d1f24;margin-bottom:.05rem}",
".dn-msg.user .who{color:#4c3a22}",
".dn-msg p{margin:0;font-size:1.22rem;line-height:1.6;letter-spacing:.01em;color:#14100b;text-shadow:0 0 .5px rgba(20,16,11,.6);white-space:pre-wrap}",
".dn-msg.user p{color:#14100b}",
"#dn-form{display:flex;gap:.4rem;padding:.45rem .6rem .35rem;border-top:1px solid rgba(84,56,20,.5)}",
"#dn-input{flex:1;padding:.35rem .55rem;border:1px solid #6d5636;border-radius:3px;font-family:'Meddon','Great Vibes','IM Fell English',cursive;font-size:1.18rem;line-height:1.5;background:rgba(255,250,232,.55);color:#14100b;text-shadow:0 0 .5px rgba(20,16,11,.55)}",
"#dn-input::placeholder{color:rgba(62,45,22,.55)}",
"#dn-form button{padding:.2rem .8rem .3rem;border:1px solid #2a2018;border-radius:3px;background:#7d1f24;color:#f7ecd2;font:inherit;font-size:1.08rem;cursor:pointer}",
"#dn-chips{display:flex;flex-wrap:wrap;gap:.3rem;padding:0 .6rem .55rem}",
"#dn-chips button{padding:.1rem .55rem .2rem;border:1px solid #6d5636;border-radius:3px;background:rgba(255,250,232,.4);color:#2b1c0d;font:inherit;font-size:1rem;cursor:pointer}",
"#dn-chips button.on{background:#2a2018;color:#f4e8c6}",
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
"@media (max-width:520px){#dn-orb{width:70px;height:70px}.dn-msg p{font-size:1.14rem}#dn-head b{font-size:1.8rem}}"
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
    '<div id="dn-head"><b>Daddy Nietzsche</b><span>professional toilet connoisseur</span></div>' +
    '<div id="dn-log" aria-live="polite"></div>' +
    '<form id="dn-form"><input id="dn-input" type="text" placeholder="Ask Daddy Nietzsche anything..." autocomplete="off" maxlength="500"><button type="submit">Flush</button></form>' +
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
var panel = document.getElementById('dn-panel');
var log = document.getElementById('dn-log');
var form = document.getElementById('dn-form');
var input = document.getElementById('dn-input');
var jarEl = document.getElementById('dn-jar');
var quillEl = document.getElementById('dn-quill');

orb.addEventListener('click', function(){
  panel.classList.toggle('open');
  if (panel.classList.contains('open')) input.focus();
});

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
  'Ask me anything. My brain downloads once and stays on this device — and if this browser cannot lift the big one, I take a lighter one. Same mouth.',
  'bot');

/* ---------- quill writing reveal ----------
   His replies appear as if written: letters reveal progressively,
   the quill rides the writing tip with a bobbing stroke, and after
   every 3 words it travels to the inkwell, dips, and returns.
   Reveal speed scales with reply length; a click on the reply
   completes it instantly; the reveal is display-only — the full
   text is already in the conversation, and the form never blocks. */
var activeReveal = null;
function revealReply(p, fullText){
  if (activeReveal) activeReveal.finish();
  var reduced = window.matchMedia &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (reduced || !fullText){ p.textContent = fullText; return; }
  var len = fullText.length;
  var totalMs = Math.min(6500, 1100 + len * 16);
  var tickMs = 34;
  var perTick = Math.max(1, Math.round(len / (totalMs / tickMs)));
  var wordEnds = [];
  for (var i = 1; i < len; i++)
    if (/\s/.test(fullText[i]) && /\S/.test(fullText[i - 1])) wordEnds.push(i);
  var shown = 0, nextDipAt = 3, done = false, timer = null;
  var caret = document.createElement('span');
  p.textContent = '';
  p.appendChild(caret);
  quillEl.classList.add('show', 'writing');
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
  function finish(){
    if (done) return;
    done = true;
    if (timer) clearInterval(timer);
    p.textContent = fullText;
    quillEl.classList.remove('writing');
    parkQuill(true);
    if (activeReveal && activeReveal.finish === finish) activeReveal = null;
  }
  function wordsDone(){
    var c = 0;
    while (c < wordEnds.length && wordEnds[c] < shown) c++;
    return c;
  }
  function dip(resume){
    quillEl.classList.remove('writing');
    var pr = panel.getBoundingClientRect();
    var jr = jarEl.getBoundingClientRect();
    quillEl.style.left = (jr.left - pr.left + jr.width * 0.35) + 'px';
    quillEl.style.top = (jr.top - pr.top - 10) + 'px';
    setTimeout(function(){
      if (done) return;
      quillEl.style.top = (jr.top - pr.top + 3) + 'px';
      setTimeout(function(){
        if (done) return;
        quillEl.classList.add('writing');
        resume();
      }, 200);
    }, 400);
  }
  function step(){
    if (done) return;
    shown = Math.min(len, shown + perTick);
    p.textContent = fullText.slice(0, shown);
    p.appendChild(caret);
    log.scrollTop = log.scrollHeight;
    placeQuill();
    if (shown >= len){ finish(); return; }
    if (wordsDone() >= nextDipAt){
      nextDipAt += 3;
      clearInterval(timer);
      dip(function(){
        if (done) return;
        placeQuill();
        timer = setInterval(step, tickMs);
      });
    }
  }
  timer = setInterval(step, tickMs);
  activeReveal = { finish: finish };
  p.parentNode.addEventListener('click', function(){ finish(); });
}

/* ---------- in-browser neural network — the cascade ----------
   Four tiers (ENGINE_TIERS), one rule: he answers. A tier that fails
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
  var s = document.createElement('script');
  s.src = "daddy-brain.js?v=7";
  s.onload = function(){ cb(!!window.DN_BRAIN); };
  s.onerror = function(){ cb(false); };
  document.head.appendChild(s);
}
function loadLib(cb){
  if (window.DaddyLLM) return cb(true);
  var s = document.createElement('script');
  s.type = "module";
  s.textContent = "import { CreateMLCEngine } from 'https://cdn.jsdelivr.net/npm/@mlc-ai/web-llm@0.2.79/+esm'; window.DaddyLLM = { CreateMLCEngine: CreateMLCEngine };";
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

function loadTransformersLib(){
  if (window.DaddyTF) return Promise.resolve(window.DaddyTF);
  return import('https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.3.3/dist/transformers.min.js')
    .then(function(m){
      m.env.allowLocalModels = false;
      window.DaddyTF = m;
      return m;
    });
}

/* Wrap a Transformers.js text-generation pipeline in the same
   chat.completions shape WebLLM exposes, so generateOnce, the guard,
   and the queue never know which tier is talking. Stop strings are
   honored by truncation (ONNX generation has no stop list). */
function makeOnnxEngine(pipe){
  return { chat: { completions: { create: function(opts){
    var prompt = pipe.tokenizer.apply_chat_template(opts.messages, {
      tokenize: false, add_generation_prompt: true });
    return pipe(prompt, {
      max_new_tokens: opts.max_tokens || 220,
      do_sample: true,
      temperature: opts.temperature,
      top_p: opts.top_p,
      repetition_penalty: opts.repetition_penalty,
      return_full_text: false
    }).then(function(out){
      var txt = (out && out[0] && out[0].generated_text) || "";
      (opts.stop || []).forEach(function(s){
        var i = txt.indexOf(s);
        if (i >= 0) txt = txt.slice(0, i);
      });
      return { choices: [{ message: { content: txt } }] };
    });
  } } } };
}

function loadTierEngine(tier, progressCb){
  if (tier.kind === "webllm"){
    return new Promise(function(resolve, reject){
      loadLib(function(ok){
        if (!ok) return reject(new Error("webllm lib failed"));
        window.DaddyLLM.CreateMLCEngine(tier.model, {
          initProgressCallback: function(p){
            progressCb(Math.round((p.progress || 0) * 100));
          }
        }).then(resolve).catch(reject);
      });
    });
  }
  return loadTransformersLib().then(function(tf){
    return tf.pipeline('text-generation', tier.model, {
      dtype: tier.dtype, device: 'wasm',
      progress_callback: function(p){
        if (p && p.status === 'progress' && p.progress != null)
          progressCb(Math.round(p.progress));
      }
    });
  }).then(function(pipe){ return makeOnnxEngine(pipe); });
}

function ensureEngine(){
  if (llmState === "ready" || llmState === "loading") return;
  llmState = "loading";
  loadBrainFile(function(okBrain){
    if (!okBrain){
      llmState = "failed";
      setStatus("The brain scroll itself did not load — check the connection; I keep reaching for it.");
      return;
    }
    tryTier(0, 0);
  });
}

function tryTier(idx, attemptNo){
  if (idx >= ENGINE_TIERS.length){
    llmState = "failed";
    setStatus("Every door fought back — this device or connection is stubborn. Send that again and I run the whole staircase once more.");
    return;
  }
  var tier = ENGINE_TIERS[idx];
  if (tier.kind === "webllm" && !navigator.gpu){ tryTier(idx + 1, 0); return; }
  setStatus(tierStatusText(idx, 0));
  var settled = false;
  var timer = setTimeout(function(){
    if (!settled){ settled = true; stepDown(idx, attemptNo); }
  }, tier.timeoutMs);
  loadTierEngine(tier, function(pct){
    if (!settled) setStatus(tierStatusText(idx, pct));
  }).then(function(engine){
    if (settled) return;
    settled = true; clearTimeout(timer);
    llmEngine = engine; llmState = "ready";
    setStatus(null);
    drainQueue();
  }).catch(function(){
    if (settled) return;
    settled = true; clearTimeout(timer);
    stepDown(idx, attemptNo);
  });
}

/* One retry on the current tier (transient network failure), then
   step down. */
function stepDown(idx, attemptNo){
  if (attemptNo < 1) tryTier(idx, attemptNo + 1);
  else tryTier(idx + 1, 0);
}

/* Queued messages are answered in order once a brain lands. */
function drainQueue(){
  if (llmState !== "ready") return;
  var text = pendingQueue.shift();
  if (text == null) return;
  answerNow(text, function(){ drainQueue(); });
}

var longAsk = /\b(explain|in detail|tell me more|story|rant|essay|describe|elaborate)\b/i;

function generateOnce(msgs, attempt, text){
  return llmEngine.chat.completions.create({
    messages: msgs,
    temperature: BASE_SAMPLING.temperature + 0.05 * attempt,
    top_p: BASE_SAMPLING.top_p,
    repetition_penalty: BASE_SAMPLING.repetition_penalty + 0.2 * attempt,
    frequency_penalty: BASE_SAMPLING.frequency_penalty,
    presence_penalty: BASE_SAMPLING.presence_penalty,
    stop: ["\nUser:", "User:", "\nVisitor:"],
    max_tokens: longAsk.test(text) ? 700 : 220
  }).then(function(res){
    var out = res && res.choices && res.choices[0] && res.choices[0].message && res.choices[0].message.content;
    return out ? String(out).trim() : "";
  });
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
      if (!bad) return show(reply);
      attempt++;
      if (attempt < 3) return tryOnce();
      var best = attempts.slice().sort(function(a, b){
        return guard.duplicates(a, prior).length -
               guard.duplicates(b, prior).length;
      })[0];
      var stripped = guard.strip(best || "", prior);
      if (!stripped) stripped = guard.strip(best || "", []);
      show(stripped || best || "");
    }).catch(function(){
      attempt++;
      if (attempt < 3 && attempts.length) return tryOnce();
      show(attempts.length ? (guard.strip(attempts[0], prior) || attempts[0]) : "");
    });
  }
  tryOnce();
}

function answerNow(text, doneCb){
  var t = addMsg('Daddy Nietzsche', 'Thinking…', 'bot');
  var modeLine = (mode && window.DN_BRAIN.modes[mode]) || null;
  var msgs = conv.buildMessages(window.DN_BRAIN.system, modeLine);
  var prior = conv.priorReplies();
  generateGuarded(msgs, text, prior, function(reply){
    if (!reply){
      /* one fresh pass before giving the turn back — an empty reply
         is never displayed and never replaced with a canned line */
      generateGuarded(msgs, text, prior, function(reply2){
        if (!reply2){
          if (t.parentNode) t.parentNode.removeChild(t);
          setStatus("The pipes hiccuped on that one — say it again and I will answer it.");
          if (doneCb) doneCb();
          return;
        }
        finishReply(reply2);
      });
      return;
    }
    finishReply(reply);
  });
  function finishReply(reply){
    revealReply(t.querySelector('p'), reply);
    log.scrollTop = log.scrollHeight;
    conv.addAssistant(reply);
    if (doneCb) doneCb();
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
})();
