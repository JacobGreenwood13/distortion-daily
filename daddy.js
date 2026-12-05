/* Daddy Nietzsche — floating chatbot for Distortion Daily.
   THIN DELIVERY SHELL. All answering intelligence lives in the neural
   network (WebLLM, in the reader's browser) driven by the brain in
   daddy-brain.js — a system prompt distilled from a Python LoRA
   fine-tune (see training/). This file contains NO answer logic:
   no scripted replies, no keyword engine. It only:
     1. renders the widget UI,
     2. loads the in-browser model (WebGPU),
     3. holds the conversation (history window + rolling summary),
     4. keeps per-visitor memory in localStorage (facts + corrections)
        and injects it into the system prompt,
     5. passes mode (button) + typed input to the model, blended.
   If the model cannot load in this browser, the widget says so
   plainly. It never fakes an answer. */
(function(){
"use strict";

/* ---------- UI ---------- */
var css = [
"#dn-wrap{position:fixed;top:12px;left:50%;transform:translateX(-50%);z-index:99999;display:flex;flex-direction:column;align-items:center;font-family:'Archivo',Helvetica,Arial,sans-serif}",
"#dn-orb{width:88px;height:88px;border-radius:50%;border:3px solid #181410;cursor:pointer;padding:0;overflow:hidden;background:#f3ead8;box-shadow:0 14px 28px rgba(0,0,0,.55),0 4px 8px rgba(0,0,0,.4),inset 0 -10px 18px rgba(0,0,0,.35),inset 0 8px 14px rgba(255,255,255,.55);transform:perspective(300px) rotateX(6deg);transition:transform .18s ease,box-shadow .18s ease}",
"#dn-orb:hover{transform:perspective(300px) rotateX(0deg) scale(1.07)}",
"#dn-orb:active{transform:scale(.96)}",
"#dn-orb img{width:100%;height:100%;object-fit:cover;object-position:center 30%;display:block;pointer-events:none}",
"#dn-tag{margin-top:6px;background:#b3232a;color:#fff;font-weight:800;font-size:.68rem;letter-spacing:.12em;text-transform:uppercase;padding:.2rem .6rem;border:2px solid #181410;box-shadow:0 4px 8px rgba(0,0,0,.35);pointer-events:none}",
"#dn-panel{display:none;width:min(92vw,390px);margin-top:10px;background:#f7f1e3;border:2px solid #181410;box-shadow:0 18px 40px rgba(0,0,0,.5)}",
"#dn-panel.open{display:block}",
"#dn-head{display:flex;justify-content:space-between;align-items:center;background:#181410;color:#f7f1e3;padding:.55rem .8rem}",
"#dn-head b{font-size:.85rem;letter-spacing:.06em;text-transform:uppercase}",
"#dn-head span{font-size:.7rem;opacity:.75}",
"#dn-log{max-height:320px;overflow-y:auto;padding:.8rem}",
".dn-msg{margin:0 0 .7rem;padding:.55rem .7rem;border:2px dotted #b3232a;background:#fffdf6}",
".dn-msg.user{border:2px solid #181410;margin-left:1.6rem;background:#efe6cf}",
".dn-msg .who{display:block;font-family:'Courier Prime',monospace;font-size:.65rem;letter-spacing:.1em;text-transform:uppercase;color:#b3232a;margin-bottom:.25rem}",
".dn-msg.user .who{color:#181410}",
".dn-msg p{margin:0;font-size:.92rem;line-height:1.45;color:#181410;white-space:pre-wrap}",
"#dn-form{display:flex;gap:.4rem;padding:.6rem;border-top:2px solid #181410}",
"#dn-input{flex:1;padding:.55rem .6rem;border:2px solid #181410;font:inherit;font-size:.92rem;background:#fffdf6;color:#181410}",
"#dn-form button{padding:.55rem .9rem;border:2px solid #181410;background:#b3232a;color:#fff;font:inherit;font-weight:700;cursor:pointer}",
"#dn-chips{display:flex;flex-wrap:wrap;gap:.35rem;padding:0 .6rem .65rem}",
"#dn-chips button{padding:.3rem .6rem;border:2px solid #181410;background:#f7f1e3;color:#181410;font:inherit;font-size:.75rem;font-weight:600;cursor:pointer}",
"#dn-chips button.on{background:#181410;color:#f7f1e3}",
"@media (max-width:520px){#dn-orb{width:72px;height:72px}}"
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
  '</div>';
document.body.appendChild(wrap);

var orb = document.getElementById('dn-orb');
var panel = document.getElementById('dn-panel');
var log = document.getElementById('dn-log');
var form = document.getElementById('dn-form');
var input = document.getElementById('dn-input');

orb.addEventListener('click', function(){
  panel.classList.toggle('open');
  if (panel.classList.contains('open')) input.focus();
});

/* ---------- memory (mirrors training/daddy/conversation.py) ----------
   Per-visitor, stored only in this browser's localStorage. Facts the
   visitor states + corrections they issue, capped, injected into the
   system prompt so the model visibly remembers and adapts. */
var MEMORY_KEY = "dn-memory-v1";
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
  [/\bmy name is ([A-Z][a-z]+)/, "name"],
  [/\bi'?m ([A-Z][a-z]+)\b/, "name"],
  [/\bi (?:work as|am) an? ([a-z ]{3,30}?)(?:\.|,|$)/, "job"],
  [/\bi live in ([A-Z][a-zA-Z ]+?)(?:\.|,|$)/, "lives_in"],
  [/\bi(?:'m| am) moving to ([A-Z][a-zA-Z ]+?)(?:\.|,|$)/, "moving_to"],
  [/\bi hate ([a-z ]{3,25}?)(?:\.|,|$)/, "hates"],
  [/\bi (?:love|like) ([a-z ]{3,25}?)(?:\.|,|$)/, "likes"]
];

function MemoryStore(){
  this.facts = {};
  this.corrections = [];
  try {
    var raw = localStorage.getItem(MEMORY_KEY);
    if (raw){
      var d = JSON.parse(raw);
      this.facts = d.facts || {};
      this.corrections = d.corrections || [];
    }
  } catch (e) { /* private mode etc. — memory just stays session-only */ }
}
MemoryStore.prototype.save = function(){
  try {
    localStorage.setItem(MEMORY_KEY, JSON.stringify({
      facts: this.facts, corrections: this.corrections
    }));
  } catch (e) { /* storage unavailable; session memory still works */ }
};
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
  this.save();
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

/* ---------- conversation (history window + rolling summary) ---------- */
var WINDOW = 24;
function Conversation(memory){
  this.messages = [];
  this.summary = "";
  this.memory = memory;
}
Conversation.prototype.addUser = function(text){
  this.memory.observeUser(text);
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
  if (this.summary)
    sys += "\n\nEARLIER IN THIS CONVERSATION (summary, oldest first): " + this.summary;
  return [{ role: "system", content: sys }].concat(this.messages);
};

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
  'Ask me anything. First open downloads my brain once (it stays on this device after that), then we talk.',
  'bot');

/* ---------- in-browser neural network (WebLLM) ----------
   The ONLY answering path. No scripted fallback exists: if the model
   cannot run here, the widget says exactly that. */
var DN_MODEL = "Llama-3.2-3B-Instruct-q4f16_1-MLC";
var memory = new MemoryStore();
var conv = new Conversation(memory);
var mode = null;
var llmEngine = null, llmState = "idle", llmWaiters = [];

function loadBrainFile(cb){
  if (window.DN_BRAIN) return cb(true);
  var s = document.createElement('script');
  s.src = "daddy-brain.js?v=3";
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
function flushWaiters(ok){
  var ws = llmWaiters; llmWaiters = [];
  ws.forEach(function(w){ w.done(ok); });
}
function ensureEngine(statusCb, done){
  if (llmState === "ready") return done(true);
  llmWaiters.push({ statusCb: statusCb, done: done });
  if (llmState === "loading") return;
  if (llmState === "failed") { flushWaiters(false); return; }
  llmState = "loading";
  loadBrainFile(function(okBrain){
    if (!okBrain){ llmState = "failed"; flushWaiters(false); return; }
    loadLib(function(okLib){
      if (!okLib || !navigator.gpu){ llmState = "failed"; flushWaiters(false); return; }
      window.DaddyLLM.CreateMLCEngine(DN_MODEL, {
        initProgressCallback: function(p){
          var pct = Math.round((p.progress || 0) * 100);
          llmWaiters.forEach(function(w){ if (w.statusCb) w.statusCb(pct); });
        }
      }).then(function(engine){
        llmEngine = engine; llmState = "ready"; flushWaiters(true);
      }).catch(function(){
        llmState = "failed"; flushWaiters(false);
      });
    });
  });
}

var UNAVAILABLE = "My brain could not load in this browser, so I cannot actually answer right now. " +
  "I run on a neural network that needs WebGPU — a current Chrome or Edge on a desktop or recent phone loads me fine. " +
  "I would rather tell you that straight than fake an answer with a script.";

var longAsk = /\b(explain|in detail|tell me more|story|rant|essay|describe|elaborate)\b/i;

function ask(text, displayText){
  addMsg('You', displayText || text, 'user');
  conv.addUser(text);
  var t = addMsg('Daddy Nietzsche', 'Thinking. The pipes are deciding how much of the truth you get...', 'bot');
  ensureEngine(function(pct){
    t.querySelector('p').textContent = 'Daddy Nietzsche is downloading his brain (one-time, then it stays on this device): ' + pct + '%';
  }, function(ok){
    if (!ok || !llmEngine){
      t.querySelector('p').textContent = UNAVAILABLE;
      log.scrollTop = log.scrollHeight;
      return;
    }
    var modeLine = (mode && window.DN_BRAIN.modes[mode]) || null;
    var msgs = conv.buildMessages(window.DN_BRAIN.system, modeLine);
    llmEngine.chat.completions.create({
      messages: msgs,
      temperature: 0.9,
      top_p: 0.95,
      frequency_penalty: 0.35,
      presence_penalty: 0.25,
      max_tokens: longAsk.test(text) ? 700 : 320
    }).then(function(res){
      var out = res && res.choices && res.choices[0] && res.choices[0].message && res.choices[0].message.content;
      var reply = out ? String(out).trim() : "";
      if (!reply) reply = UNAVAILABLE;
      t.querySelector('p').textContent = reply;
      log.scrollTop = log.scrollHeight;
      conv.addAssistant(reply);
    }).catch(function(){
      t.querySelector('p').textContent = UNAVAILABLE;
      log.scrollTop = log.scrollHeight;
    });
  });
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
