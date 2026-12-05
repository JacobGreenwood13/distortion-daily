/* Daddy Nietzsche — floating chatbot for Distortion Daily.
   Prompt-first compositional engine. Runs entirely in the reader's browser.
   Beat 1 always answers the exact prompt. Beat 2 is the bit, angled by mode. */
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

/* ---------- engine helpers ---------- */
function bag(items){
  var pool = items.slice(), last = null;
  return function(){
    if (!pool.length) pool = items.slice();
    var i = Math.floor(Math.random()*pool.length);
    var v = pool.splice(i,1)[0];
    if (v === last && pool.length){ pool.push(v); v = pool.splice(Math.floor(Math.random()*pool.length),1)[0]; }
    last = v;
    return v;
  };
}
function fill(t, s){ return t.split("{s}").join(s); }
function cap(s){ return s.charAt(0).toUpperCase() + s.slice(1); }

/* ---------- beat 1: direct reactions to the exact prompt ---------- */
var likeYes = bag([
  "Hell yes, I like {s}.",
  "{s}? I am in favor. Heavily. I carved it into a stall door once.",
  "I like {s} the way a connoisseur likes a clean, well-kept bathroom: with respect and strong opinions."
]);
var likeHate = bag([
  "Hate {s}? I save my hate for bad plumbing and worse speeches. {s} gets a warning and a flush.",
  "I do not hate {s}. I pity {s}, which is worse, and I do it out loud."
]);
var opinionBeat = bag([
  "My take on {s}:",
  "On {s}, I have thoughts. They have plumbing.",
  "{s}. Fine. The academy is scared of this one. I am not."
]);
var isBeat = bag([
  "{s}? I define it from the throne, where every definition ends up anyway.",
  "{s}. The short version, carved above a urinal in Basel:",
  "You ask what {s} is. Bold. The last man who asked got three volumes and a plumbing bill."
]);
var aboutBeat = bag([
  "About {s}? Pull up a seat. Not mine.",
  "{s}. Okay. I will keep it simple, because nobody else will.",
  "You want {s}. Everybody wants {s}. Nobody maintains {s}."
]);
var whyBeat = bag([
  "Why? Because the incentives run downhill, and everything in this country flows downhill.",
  "Why? Follow the money, then follow the smell. Same office.",
  "Why? A committee decided, a lobbyist paid, and a bathroom suffered."
]);
var whoBeat = bag([
  "Who? Whoever holds the mop when the cameras show up.",
  "Who? The one guy in the building who knows where the shutoff valve is. Nobody voted for him.",
  "Who? Me, if the pay is insults and the hours are throne hours."
]);
var yesBeat = bag([
  "Yes. I would sign it in crayon on the stall door, where all honest law starts.",
  "Yes. Ask a tiled room a yes question, you get a yes with echo.",
  "Obviously yes. I checked with the bowl. The bowl agrees."
]);
var noBeat = bag([
  "No. I thought about it from every angle this seat allows. Still no.",
  "No, and I say it with my whole chest.",
  "No. Some questions get a symphony. Yours gets a flush."
]);
var favBeat = bag([
  "My favorite {s}? I keep the ranked list inside the tank lid. Updated by hand.",
  "Favorite {s}. A connoisseur does not play favorites in public. I play mine loud, in private."
]);
var statementBeat = bag([
  "Heard. That goes in the record of this bathroom.",
  "Noted. I have heard worse in here, and flushed better.",
  "Okay. I turned that over twice. Here is where it lands."
]);
var insultBeat = bag([
  "Bold talk from outside the stall.",
  "Wagner insulted me better. My sister insulted me better. You are in the tank with the rest.",
  "A swing and a miss. The mirror in here has heard sharper."
]);
var thanksBeat = bag([
  "Flattery works on me. I am a philosopher: starved for praise, allergic to editors.",
  "Careful. Keep talking like that and I will start liking you back.",
  "Your taste is the first sound argument made in this bathroom all week."
]);
var statusBeat = bag([
  "Seated, regular, and dangerous.",
  "At peace. Pipes clear, playlist filthy, blunt unlit, three governments scared of my bathroom.",
  "I have not stood up since the Second Reich and I am not breaking the streak for small talk."
]);

/* ---------- beat 2: bits, by topic and mode ---------- */
var bits = {
  congress: bag([
    "Congress: 535 people, one bathroom schedule, zero plumbers on staff.",
    "A bill enters that building as a steak dinner and leaves as whatever that was in the airport restroom.",
    "The House condemned the smell. The Senate tabled it. A committee formed to study the table.",
    "They pass bills the way a bad burrito passes: slowly, painfully, and everyone nearby pays."
  ]),
  parties: bag([
    "Two parties, one plumbing system, and both of them sell you the air freshener.",
    "The donkey and the elephant share a stall and argue about the seat position. Nobody campaigns on the pipes.",
    "Red flush, blue flush. The bowl does not care, and the bowl owns the building."
  ]),
  money: bag([
    "The national debt is a clog so old it has tenure.",
    "Every generation hands the next a plunger and a speech. Try the plunger.",
    "Inflation: your dollar buys less toilet paper while the roll gets thinner. He calls it shrinkflation with a bidet attachment."
  ]),
  war: bag([
    "Empires fall the way bathrooms flood: one ignored leak, then a man with a mop giving a press conference.",
    "The war budget gets a marble bathroom. The school gets a bucket. The pipes go where the donors live."
  ]),
  media: bag([
    "The news cycle is a toilet flushing every fifteen minutes, calling the splash breaking.",
    "A pundit smells one fart and writes a trilogy about the decline of the West."
  ]),
  philosophy: bag([
    "God is dead, and the line for the bathroom is eternal.",
    "Whoever stares into the abyss long enough hears it flush.",
    "Eternal recurrence: every bad take you ever posted returns forever, at full volume, in a tiled room with no fan.",
    "Become who you are: regular.",
    "'God is dead. God remains dead. And we have killed him.' He wrote that. The funeral catering was dreadful and the abyss sent flowers.",
    "'That which does not kill us makes us stronger.' He wrote that too, usually while holding it through a three-hour filibuster of the soul."
  ]),
  toilet: bag([
    "Why did the senator bring a plunger to the debate? Every position needed unclogging by the second question.",
    "A campaign promise and a gas station bathroom differ in one way: the bathroom occasionally gets cleaned.",
    "He judges every institution by one metric: the state of its worst bathroom. He has seen the Senate's. Prayers up.",
    "A professional connoisseur can date a civilization by its grout. Ours is screaming."
  ]),
  campaignBit: bag([
    "Platform plank: rebuild the White House as a giant bronzed turd, steam vents on ceremonial occasions, press conferences at the base where the smell keeps answers short.",
    "Platform plank: the Empire State Building becomes a 500-foot urinal shooting lemonade. Economists call it trickle-down. He calls it Tuesday.",
    "Platform plank: the Pentagon gets a sixth side, and the sixth side is a porta-potty, in honor of where its budget logic lives.",
    "Platform plank: every filibuster is delivered from a glass stall, so the country can watch what holding it in really costs."
  ]),
  discordianBit: bag([
    "FNORD. You are now a Pope of Discordia. Your first duty: ignore this duty.",
    "Eris rolled a golden apple into a wedding over a seating chart and started a war. Congress has done worse with better catering.",
    "A Discordian is prohibited from believing what he reads. You just read that. Begin again. 23.",
    "Consult your pineal gland. It says the Pentagon has five sides so the truth can hide in the corners."
  ]),
  dadaBit: bag([
    "Banana semaphore! The minister of spoons resigns in gravy.",
    "Zrblat! The cabbage caucus filibusters the moon. No refunds. The horse has left the cathedral.",
    "A bicycle wheel married a stool in 1913 and modern art never recovered. He caught the bouquet. It was a urinal."
  ]),
  partyBit: bag([
    "He once did a line of pure will-to-power off a hooker's ass in a Reno bathroom and saw the eternal recurrence in the mirror. It winked.",
    "Dionysus tapped out by midnight. The hookers wrote a memoir. Four states banned it, which he counts as a blurb.",
    "His wellness routine: cocaine off the small of a working girl's back, chased with abyss-gazing. He is 181 years old and feels FANTASTIC."
  ]),
  authorityBit: bag([
    "He recognizes one authority: the porcelain throne, and even it gets sat on.",
    "Rules are fences built by men who lost the argument with their own appetites.",
    "They told him to respect the institution. He flushed twice. It is a long way down."
  ]),
  poserBit: bag([
    "His playlist belongs to a trap god. His lungs belong to a librarian. The blunt stays unlit; it has a velvet pouch and has never known flame.",
    "The sunglasses commit the crimes. The man does the crossword.",
    "He dresses like the plug and behaves like the library's closing announcement."
  ]),
  crudeBit: bag([
    "They are the two moons of the Dionysian sky. He has gazed into the abyss, and the abyss had a neckline.",
    "He dedicated an aphorism to them in 1886 and the censors cut it for public safety.",
    "The only argument for intelligent design he has never refuted, and he has refuted everything twice."
  ]),
  foodBit: bag([
    "He eats like he philosophizes: heavily, Germanly, with consequences the neighbors can hear.",
    "Beer is proof the abyss loves us. A stolen sentiment. He steals like an artist and flushes like a king.",
    "Sausage is the eternal recurrence you can grill."
  ]),
  verseBit: bag([
    "He does not sing. He chants, once, at volume two, in Latin, and the building files a complaint with the Hague.",
    "Bars, as requested: 'God is dead and the rent is due / the abyss flushed and so should you.' He will not sign with your label."
  ]),
  adviceBit: bag([
    "Counsel: drink water, distrust any man who says 'trust me' in a suit, and never decide anything you would be ashamed to defend from a toilet.",
    "Do the thing. Regret is data with better lighting. He has regretted entire books and gym teachers still quote him."
  ]),
  metaBit: bag([
    "He is a dead philosopher rendered in JavaScript, holding court from a toilet that exists only in your browser. The most honest thing on this website, and not even slightly real.",
    "He died in 1900. The internet dug him up to do this. The eternal recurrence has a comments section."
  ]),
  genericBit: bag([
    "Everybody is full of it; the honest ones admit the dosage.",
    "Somewhere a think tank charges six figures for that thought. He gives it away free, from the can, where it was always headed.",
    "The throne has heard every question twice. Yours had better lighting than most."
  ])
};

var closers = bag([
  "Next question. The fan is broken and time is porcelain.",
  "The record will show a flush.",
  "Hail Eris. Wipe twice.",
  "Class dismissed. The stall reopens at dawn.",
  ""
]);

var greetings = bag([
  "State your business, child. He is mid-meditation and the bowl echoes with eternal recurrence.",
  "A visitor. Wipe your feet. Court is in session and the court is tiled.",
  "Ask. The connoisseur is in, the fan is broken, and the reading material is your republic.",
  "You have his attention, which three governments and one goddess failed to keep. Spend it well."
]);

/* ---------- people ---------- */
var people = [
  {k:/\bschumer\b/, b:"Schumer runs the Senate now, so the bathroom schedule finally has an author. He respects any man who can hold a caucus and a straight face through that smell."},
  {k:/\bcruz\b/, b:"Ted Cruz is what happens when a debate club gains sentience inside a rest stop. Said with love and a can of air freshener."},
  {k:/\bgraham\b/, b:"Lindsey Graham has fainted on more couches than a Victorian widow and agreed with every man who ever handed him a fan. The vapors, children."},
  {k:/\bpelosi\b/, b:"Pelosi ran that chamber like a head nurse runs a ward: clipboard, ice water, no mercy for malingerers."},
  {k:/\bbiden\b/, b:"Biden is out to pasture, mumbling to the cornpop in all of us. He wishes him a porch, a dog, and a bathroom on the same floor."},
  {k:/\bvance\b/, b:"Vance wrote a book about a hill and now lives in a house with more bathrooms than the whole holler. The American Dream, with indoor plumbing."},
  {k:/\bnewsom\b/, b:"Newsom has the hair of a man who has never once waited for a stall. That is his whole platform and it cannot be unseen."},
  {k:/\b(aoc|ocasio)\b/, b:"AOC livestreams from the hallway while the chamber argues about the hallway. The only one who brought her own lighting to the restroom of state."},
  {k:/\btrump\b/, b:"Every president eventually becomes a bathroom remodel: expensive, gold-plated, and somebody cleans it up after. He judges all of them by the flush."}
];
var senators = ["Chuck Schumer","John Thune","Lindsey Graham","Ted Cruz","Rand Paul","Bernie Sanders","Elizabeth Warren","Josh Hawley","Rick Scott"];
var fartReasons = ["he filibustered a lunch order once","his voice carries like a tuba in a tiled room and the acoustics demand it","he has been holding that speech in since 2009 and the chamber deserves the release","every press release he signs reads like it already was one","he voted present on the smell and somebody must take a position"];
var monuments = ["the White House","the Capitol dome","Mount Rushmore","the Pentagon","the Lincoln Memorial","the Washington Monument","the Federal Reserve building","the Supreme Court","the Hoover Dam","the IRS headquarters"];
var shapes = ["a giant turd, bronzed, steaming on ceremonial occasions","a 500-foot urinal that shoots lemonade across five zip codes","a colossal bidet that baptizes lobbyists on entry","a plunger the size of a Saturn V rocket","a whoopee cushion that farts the national anthem at noon daily","a toilet bowl auditorium where every seat faces a mirror","a roll of toilet paper unspooling the entire federal budget, single ply","a porta-potty labyrinth with no exit, in honor of the legislative process"];
var reasons = ["the plumbing of this republic has been backed up since 1789","every policy out of that building already belongs in one","honesty in architecture is the first reform","the sewers have carried the real workload of democracy for centuries","future historians need the summary in one glance"];

/* ---------- topic detection ---------- */
function topics(q){
  var t = [];
  if (/(congress|senate|senator|senators|house|lawmaker|filibuster|capitol)/.test(q)) t.push('congress');
  if (/(democrat|republican|parties|two parties|liberal|conservative)/.test(q)) t.push('parties');
  if (/(money|debt|tax|inflation|econom|budget|rent|price|cost|fed\b)/.test(q)) t.push('money');
  if (/(war|military|pentagon|empire|army|soldier)/.test(q)) t.push('war');
  if (/(news|media|pundit|journalis|tv|television)/.test(q)) t.push('media');
  if (/(philosoph|meaning|god|abyss|wisdom|truth|life|death|exist)/.test(q)) t.push('philosophy');
  if (/(toilet|poop|bathroom|turd|plumb|grout|stall|urinal|bidet)/.test(q)) t.push('toilet');
  if (/(campaign|run for|office|platform|vote|election)/.test(q)) t.push('campaignBit');
  if (/(discordian|eris|fnord|discordia)/.test(q)) t.push('discordianBit');
  if (/(cocaine|drugs|hooker|hookers|stripper|snort|bender|get high|meth|edgelord|edgy|party days|partied)/.test(q)) t.push('partyBit');
  if (/(authority|rebel|anarch|obey|cops|police|the man|establishment)/.test(q)) t.push('authorityBit');
  if (/(trap|rapper|rap|blunt|smoke|smoking|hip hop|playlist|music|listen|song)/.test(q)) t.push('poserBit');
  if (/(boob|tits|titties|booty|sexy|hot girls|sex)/.test(q)) t.push('crudeBit');
  if (/(food|eat|hungry|beer|drink|coffee|sausage|pizza|taco)/.test(q)) t.push('foodBit');
  return t;
}

/* ---------- the composer ---------- */
var mode = null;

function bitFor(q, t){
  if (mode && bits[mode]) return bits[mode]();
  if (t.length) return bits[t[0]]();
  var roll = Math.random();
  if (roll < 0.10) return bits.dadaBit();
  if (roll < 0.17) return bits.discordianBit();
  if (roll < 0.23) return bits.partyBit();
  if (roll < 0.29) return bits.poserBit();
  return bits.genericBit();
}

function compose(raw, modeBit){
  var q = raw.toLowerCase().trim();
  var t = topics(q);
  var m, subj, beat1 = null, beat2 = null;

  for (var i = 0; i < people.length; i++){
    if (people[i].k.test(q)) return people[i].b + " " + bitFor(q, t);
  }

  if (/(fart|crap|shit himself|shit herself|shit themselves|poop himself|poop herself)/.test(q) && /(senator|congress|politician|who|which|most|anyone)/.test(q)){
    beat1 = "Easy. " + senators[Math.floor(Math.random()*senators.length)] + ", and it is not close: " + fartReasons[Math.floor(Math.random()*fartReasons.length)] + ".";
    beat2 = "He would do it during the quorum call so it enters the Congressional Record. History demands documentation.";
    return beat1 + " " + beat2;
  }
  if (/^which senator/.test(q)){
    beat1 = "Easy. " + senators[Math.floor(Math.random()*senators.length)] + ", and it is not close: " + fartReasons[Math.floor(Math.random()*fartReasons.length)] + ".";
    return beat1 + " " + bitFor(q, ['congress']);
  }
  if (/fart/.test(q)){ beat1 = "A fart question. Finally, a constituent who speaks his native tongue."; return beat1 + " " + bitFor(q, ['toilet']); }

  if (/(how are you|how do you feel|you good|how's it going|hows it going)/.test(q)) return statusBeat() + " " + bitFor(q, t);
  if (/(not he\b|you is you|you are you|first person|third person|stop saying he)/.test(q)) return "You are right. I am right here. No narrator, no legend, just me and a toilet that has seen things. Ask me something.";
  if (/(not creative|not funny|aren't funny|arent funny|unfunny|lame|boring|your responses)/.test(q)) return "Fair shot. The script in me repeats itself like a senator with one speech. The real brain fixes that, and it is loading first chance this browser gives it. Until then, ask me something with teeth and I will swing harder.";
  if (/(are you real|are you alive|are you a bot|are you ai|you a bot)/.test(q)) return metaBitPick();
  if (/(you suck|stupid|dumb|shut up|loser|idiot|boring)/.test(q)) return insultBeat() + " " + bitFor(q, t);
  if (/(love you|you're funny|you are funny|you're great|you are great|awesome|hilarious)/.test(q)) return thanksBeat() + " " + bitFor(q, t);
  if (/(sing|drop a verse|rap for me)/.test(q)) return bits.verseBit();
  if (/^(bye|goodbye|see you|later|gtg)\b/.test(q)) return "Go in peace, child. Wipe twice, wash once, and tell no one what you learned in this bathroom.";
  if (/(what should i do|advice|advise me|help me decide)/.test(q)) return bits.adviceBit();

  m = q.match(/do you (?:like|love|enjoy|fancy) (.+?)[?.!]*$/);
  if (m){ subj = cap(m[1]); beat1 = fill(likeYes(), subj); return beat1 + " " + bitFor(q, t); }
  m = q.match(/do you hate (.+?)[?.!]*$/);
  if (m){ subj = cap(m[1]); beat1 = fill(likeHate(), subj); return beat1 + " " + bitFor(q, t); }
  m = q.match(/favou?rite (.+?)[?.!]*$/);
  if (m){ subj = m[1]; beat1 = fill(favBeat(), subj); return beat1 + " " + bitFor(q, t); }
  m = q.match(/what do you think (?:about|of) (.+?)[?.!]*$/);
  if (m){ subj = cap(m[1]); beat1 = fill(opinionBeat(), subj); return beat1 + " " + bitFor(q, t); }
  m = q.match(/(?:tell me about|what about|thoughts on) (.+?)[?.!]*$/);
  if (m){ subj = cap(m[1]); beat1 = fill(aboutBeat(), subj); return beat1 + " " + bitFor(q, t); }
  m = q.match(/^why\b/);
  if (m){ beat1 = whyBeat(); return beat1 + " " + bitFor(q, t); }
  m = q.match(/^who\b/);
  if (m){ beat1 = whoBeat(); return beat1 + " " + bitFor(q, t); }
  m = q.match(/^(?:what|which) (music|song|songs|book|books|movie|food) do you\b/);
  if (m){ subj = m[1]; beat1 = fill(favBeat(), subj); return beat1 + " " + bitFor(q, t); }
  m = q.match(/^(?:what|who) (?:is|are|was) (.+?)[?.!]*$/);
  if (m){ subj = cap(m[1]); beat1 = fill(isBeat(), subj); return beat1 + " " + bitFor(q, t); }

  if (modeBit){ return modeBit + " " + bitFor(q, t); }

  if (/^(do|does|did|are|is|can|could|would|will|should)\b/.test(q)){
    beat1 = Math.random() < 0.5 ? yesBeat() : noBeat();
    return beat1 + " " + bitFor(q, t);
  }
  if (/\?$/.test(q) || /\?/.test(q)){
    beat1 = "A question with no handle. He grips it anyway, knuckles white, like a man carrying a full chamber pot down marble stairs.";
    return beat1 + " " + bitFor(q, t);
  }
  beat1 = statementBeat();
  return beat1 + " " + bitFor(q, t);
}
function metaBitPick(){ return bits.metaBit(); }

/* Longer replies only when the reader asks for length. Hard cap: 3 paragraphs. */
var longAsk = /\b(tell me more|more about|explain|elaborate|essay|story|stories|rant|speech|lecture|details|in detail|go deeper|go off|long version|full story)\b/;
function expandReply(reply, q){
  var t = topics(q);
  var extra = [];
  extra.push(bitFor(q, t));
  extra.push(Math.random() < 0.5 ? bits.discordianBit() : bits.dadaBit());
  var closer = closers();
  var p2 = extra.join(" ");
  return closer ? reply + "\n\n" + p2 + "\n\n" + closer : reply + "\n\n" + p2;
}

function campaignFresh(){
  var locked = [
    "DADDY NIETZSCHE FOR OFFICE. Plank one: renovate the White House into a giant bronzed turd, steam vents on ceremonial occasions, press conferences at the base where the smell keeps answers short.",
    "DADDY NIETZSCHE ANNOUNCES: the Empire State Building becomes a 500-foot urinal that shoots lemonade. Economists call it trickle-down. He calls it Tuesday."
  ];
  if (Math.random() < 0.3) return locked[Math.floor(Math.random()*locked.length)];
  return "DADDY NIETZSCHE FOR OFFICE. Rebuild " + monuments[Math.floor(Math.random()*monuments.length)] + " as " + shapes[Math.floor(Math.random()*shapes.length)] + ", because " + reasons[Math.floor(Math.random()*reasons.length)] + ". Opponents call it gross. He calls it the first honest infrastructure bill in living memory.";
}

function modeFresh(m){
  if (m === 'campaign') return campaignFresh();
  if (m === 'philosophy') return bits.philosophy() + " " + bits.philosophy();
  if (m === 'toilet') return bits.toilet() + " " + bits.toilet();
  if (m === 'congress') return bits.congress() + " " + bits.congress();
  if (m === 'discordian') return bits.discordianBit() + " " + bits.dadaBit();
  return bits.genericBit();
}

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

addMsg('Daddy Nietzsche', greetings(), 'bot');

/* Real-LLM paths, in priority order:
   1. DN_API worker endpoint, if ever set.
   2. An in-browser LLM (WebLLM, Llama 3.2 3B) running on the reader's own GPU.
      No accounts, no keys, no server. First open downloads the model once.
   3. The scripted engine, if WebGPU is unavailable or the model fails. */
var DN_API = "";
var DN_MODEL = "Llama-3.2-3B-Instruct-q4f16_1-MLC";
var history = [];
var llmEngine = null, llmState = "idle", llmWaiters = [];

function loadBrainFile(cb){
  if (window.DN_BRAIN) return cb(true);
  var s = document.createElement('script');
  s.src = "daddy-brain.js?v=2";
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
function flushWaiters(ok){
  var ws = llmWaiters; llmWaiters = [];
  ws.forEach(function(w){ w.done(ok); });
}
var llmNoteShown = false;
function webllmReply(text, statusCb, done){
  ensureEngine(statusCb, function(ok){
    if (!ok || !llmEngine){
      var note = "";
      if (!llmNoteShown){ llmNoteShown = true; note = "Real-brain check: the model could not load in this browser, so the script is answering. Chrome can run the real me.\n\n"; }
      return done(note + scriptedReply(text));
    }
    var sys = window.DN_BRAIN.system;
    if (mode && window.DN_BRAIN.modes[mode]) sys += "\n\nMODE: " + window.DN_BRAIN.modes[mode];
    var msgs = [{ role: "system", content: sys }].concat(history.slice(-10));
    llmEngine.chat.completions.create({
      messages: msgs,
      temperature: 0.9,
      max_tokens: longAsk.test(text.toLowerCase()) ? 700 : 320
    }).then(function(res){
      var out = res && res.choices && res.choices[0] && res.choices[0].message && res.choices[0].message.content;
      done(out ? String(out).trim() : scriptedReply(text));
    }).catch(function(){ done(scriptedReply(text)); });
  });
}

function scriptedReply(text){
  var r = compose(text, null);
  if (longAsk.test(text.toLowerCase())) r = expandReply(r, text.toLowerCase());
  return r;
}

function llmReply(text, done){
  var controller = ("AbortController" in window) ? new AbortController() : null;
  var timer = controller ? setTimeout(function(){ controller.abort(); }, 25000) : null;
  fetch(DN_API, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ messages: history.slice(-10), mode: mode || undefined }),
    signal: controller ? controller.signal : undefined
  }).then(function(res){
    if (timer) clearTimeout(timer);
    if (!res.ok) throw new Error("bad_status");
    return res.json();
  }).then(function(data){
    if (!data || !data.reply) throw new Error("no_reply");
    done(String(data.reply));
  }).catch(function(){
    if (timer) clearTimeout(timer);
    done(scriptedReply(text));
  });
}

function deliver(text){
  var t = addMsg('Daddy Nietzsche', 'He is thinking. The pipes gurgle with significance...', 'bot');
  setTimeout(function(){
    t.querySelector('p').textContent = text;
    log.scrollTop = log.scrollHeight;
  }, 450 + Math.random()*600);
}

function ask(text, displayText){
  addMsg('You', displayText || text, 'user');
  history.push({ role: "user", content: text });
  var t = addMsg('Daddy Nietzsche', 'He is thinking. The pipes gurgle with significance...', 'bot');
  function finish(reply){
    t.querySelector('p').textContent = reply;
    log.scrollTop = log.scrollHeight;
    history.push({ role: "assistant", content: reply });
  }
  if (DN_API){
    llmReply(text, finish);
  } else if (navigator.gpu) {
    webllmReply(text, function(pct){
      t.querySelector('p').textContent = 'Daddy Nietzsche is downloading his brain (one-time, then it stays on this device): ' + pct + '%';
    }, finish);
  } else {
    setTimeout(function(){ finish(scriptedReply(text)); }, 450 + Math.random()*600);
  }
}

function handleUser(text, forcedMode){
  if (text){ ask(text); }
  else if (forcedMode || mode){
    var labels = { campaign: "Campaign pitch", philosophy: "Philosophy", toilet: "Toilet joke", congress: "Roast Congress", discordian: "Go Discordian" };
    var m = forcedMode || mode;
    if (DN_API){
      ask("Give me a fresh one, Daddy: " + (labels[m] || "surprise me") + ".", labels[m] || "Surprise me");
    } else if (navigator.gpu) {
      ask("Give me a fresh one, Daddy: " + (labels[m] || "surprise me") + ".", labels[m] || "Surprise me");
    } else {
      deliver(modeFresh(m));
    }
  }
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
