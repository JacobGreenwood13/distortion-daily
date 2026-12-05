/* Daddy Nietzsche — floating chatbot for Distortion Daily.
   Runs entirely in the reader's browser. No data leaves the page. */
(function(){
"use strict";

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
    '<div id="dn-head"><b>Daddy Nietzsche</b><span>live from the throne</span></div>' +
    '<div id="dn-log" aria-live="polite"></div>' +
    '<form id="dn-form"><input id="dn-input" type="text" placeholder="Ask Daddy Nietzsche anything..." autocomplete="off" maxlength="500"><button type="submit">Flush</button></form>' +
    '<div id="dn-chips">' +
      '<button type="button" data-q="Pitch me a campaign">Campaign pitch</button>' +
      '<button type="button" data-q="Drop some philosophy">Philosophy</button>' +
      '<button type="button" data-q="Tell me a toilet joke">Toilet joke</button>' +
      '<button type="button" data-q="Roast Congress">Roast Congress</button>' +
      '<button type="button" data-q="Go full Discordian">Go Discordian</button>' +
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

function pick(a){ return a[Math.floor(Math.random()*a.length)]; }

var greetings = [
  "Daddy Nietzsche is seated. Daddy Nietzsche is thinking. Daddy Nietzsche is producing. State your business, child.",
  "You caught Daddy Nietzsche mid-meditation. The bowl echoes with eternal recurrence. Ask.",
  "Ah, a visitor. Wipe your feet. Daddy Nietzsche holds court from the porcelain throne."
];

var monuments = ["the White House","the Empire State Building","the Capitol dome","Mount Rushmore","the Pentagon","the Lincoln Memorial","the Washington Monument","the Federal Reserve building","the Supreme Court","the Hoover Dam","the Statue of Liberty","the IRS headquarters"];
var shapes = ["a giant turd, bronzed, steaming on ceremonial occasions","a 500-foot urinal that shoots lemonade across five zip codes","a colossal bidet that baptizes lobbyists on entry","a plunger the size of a Saturn V rocket","a whoopee cushion that farts the national anthem at noon daily","a toilet bowl auditorium where every seat faces a mirror","a golden shower head that rains expired campaign promises","a septic tank shaped like a ballot box","a roll of toilet paper unspooling the entire federal budget, single ply","a porta-potty labyrinth with no exit, in honor of the legislative process"];
var reasons = ["because the plumbing of this republic has been backed up since 1789","because every policy that comes out of that building already belongs in one","because honesty in architecture is the first reform","because the tourists deserve a landmark that tells the truth","because the sewers have carried the real workload of democracy for centuries","because future historians need the summary in one glance"];

function campaign(){
  var locked = [
    "DADDY NIETZSCHE FOR OFFICE. Platform plank one: renovate the White House into the shape of a giant turd. Bronze it. Steam vents on ceremonial occasions. Every press conference held at the base, where the smell keeps answers short. Vote Daddy Nietzsche. The symbolism is already there; Daddy Nietzsche just gives it plumbing.",
    "DADDY NIETZSCHE ANNOUNCES: the Empire State Building becomes a giant 500-foot urinal that shoots lemonade. Free lemonade for taxpayers, one day a year, served at pressure. Economists call it trickle-down. Daddy Nietzsche calls it Tuesday. Vote Daddy Nietzsche."
  ];
  if (Math.random() < 0.3) return pick(locked);
  return "DADDY NIETZSCHE FOR OFFICE. The plan: rebuild " + pick(monuments) + " as " + pick(shapes) + ", " + pick(reasons) + ". Opponents call it gross. Daddy Nietzsche calls it the first honest infrastructure bill in living memory. Vote Daddy Nietzsche.";
}

var discordian = [
  "FNORD. You are now a Pope of Discordia. Every man, woman and child on this planet is a Pope. Your first duty: ignore this duty. Hail Eris.",
  "The Goddess Eris rolled a golden apple into a wedding feast and started the Trojan War over a seating chart. Congress has done worse with better catering. All hail Discordia.",
  "Sacred scripture, freshly dropped: a Discordian is prohibited from believing what he reads. You just read that. Begin again. 23.",
  "Consult your pineal gland. It says the Pentagon is a five-sided outhouse for the same reason a star has five points: so the truth can hide in the corners. 5 tons of flax.",
  "King Kong died for your sins and King Kong was a cartoon. Meditate on this until the meditation flushes itself. Hail Eris, tip your plumber."
];

var philosophy = [
  "God is dead, and the line for the bathroom is eternal. Whoever stares into the abyss long enough hears it flush. Become who you are: regular.",
  "Eternal recurrence means every bad take you have ever posted returns forever, at full volume, in a tiled room with no fan. Live so you can abide the echo.",
  "The will to power is strongest in the man who holds it through a three-hour filibuster. Beyond good and evil sits beyond the plumbing code. Amor fati: love your fate, wipe twice.",
  "He who fights with monsters should look to it that he does not become backed up himself. The abyss gazes back, and the abyss has seen your search history.",
  "Man is a rope stretched between animal and overman, suspended over a clogged drain. The rope holds. The drain is another matter."
];

var toiletJokes = [
  "Why did the senator bring a plunger to the debate? Every position he took needed unclogging by the second question.",
  "Congress is like a public restroom. Everyone blames the smell on the other stall, and the one guy cleaning it gets paid the least.",
  "A lobbyist, a pundit and a cable news chyron walk into a bar. Daddy Nietzsche has heard this one. The bar is a toilet and the tab is yours.",
  "What is the difference between a campaign promise and a gas station bathroom? The bathroom occasionally gets cleaned.",
  "Daddy Nietzsche told the filibuster joke at the last rally. Three hours in, nobody could leave, and the ending was mostly water. The crowd called it bipartisan."
];

var congress = [
  "Congress: 535 people, one bathroom schedule, zero plumbers. They pass bills the way a bad burrito passes: slowly, painfully, and everyone nearby pays for it.",
  "The House passed a resolution condemning the smell. The Senate tabled it. A committee formed to study the table. Daddy Nietzsche reports live from the only honest seat in America.",
  "A bill enters Congress as a steak dinner and leaves as whatever that was in the airport restroom. Daddy Nietzsche calls this process sausage-adjacent."
];

var parties = [
  "Two parties, one plumbing system, and both of them sell you the air freshener. Daddy Nietzsche flushes red. Daddy Nietzsche flushes blue. The bowl does not care, and neither does the bowl's owner: you.",
  "The donkey and the elephant share a stall and argue about the seat position. Meanwhile the pipes, children. Nobody campaigns on the pipes."
];

var trump = [
  "Every president eventually becomes a bathroom remodel: expensive, gold-plated, and somebody has to clean it up after. Daddy Nietzsche judges all of them by the flush.",
  "The man said he would drain the swamp. Daddy Nietzsche, a plumbing professional, notes the swamp has since been rezoned as a water feature and charges admission."
];

var money = [
  "The national debt is a clog so old it has tenure. Each generation hands the next a plunger and a speech. Daddy Nietzsche suggests we try the plunger.",
  "Inflation means your dollar buys less toilet paper per roll while the roll gets thinner. Daddy Nietzsche calls this shrinkflation with a bidet attachment."
];

var war = [
  "Empires fall the way bathrooms flood: one ignored leak, then a man with a mop giving a press conference. Daddy Nietzsche has read Gibbon. Daddy Nietzsche has lived Gibbon.",
  "The war budget gets a marble bathroom. The school gets a bucket. Daddy Nietzsche is told this is called priorities, a Latin word meaning the pipes go where the donors live."
];

var media = [
  "The news cycle is a toilet that flushes every fifteen minutes and calls the splash breaking. Daddy Nietzsche reads the bowl, not the splash.",
  "A pundit is a man who smells one fart and writes a trilogy about the decline of the West. Daddy Nietzsche respects the hustle. Daddy Nietzsche wrote a trilogy too. It is in the tank."
];

var fallback = [
  "Daddy Nietzsche ponders. The bowl ponders back. Your question has been received, marinated, and returned as wisdom: everybody is full of it, and the honest ones admit the dosage.",
  "From the throne, all questions look alike: small, urgent, and slightly embarrassing to say out loud. Daddy Nietzsche answers with a flush and a blessing.",
  "The eternal recurrence of your question delights Daddy Nietzsche. Ask about a campaign. Ask for philosophy. Ask for a joke. The porcelain provides.",
  "Daddy Nietzsche heard you. Daddy Nietzsche is choosing the ripest possible answer and the fan is broken, so take your time appreciating it.",
  "Somewhere a think tank is charging a foundation six figures for that exact thought. Daddy Nietzsche gives it away free, from the can, where it was always headed."
];

var dada = [
  "Banana semaphore! The minister of spoons resigns in gravy. Daddy Nietzsche has spoken. The gallery weeps soup.",
  "A bicycle wheel married a stool in 1913 and modern art never recovered. Daddy Nietzsche attended the wedding. Daddy Nietzsche caught the bouquet. It was a urinal.",
  "Zrblat! The cabbage caucus filibusters the moon. Five tons of flax, no refunds, the horse has left the cathedral."
];

var senators = ["Chuck Schumer","John Thune","Lindsey Graham","Ted Cruz","Rand Paul","Bernie Sanders","Elizabeth Warren","Mitch McConnell","Josh Hawley","Rick Scott"];
var fartReasons = ["he filibustered a lunch order once","his voice carries like a tuba in a tiled room and the acoustics demand it","he has been holding that speech in since 2009 and the chamber deserves the release","every one of his press releases reads like it was already one","he voted present on the smell and somebody must take a position"];
function fartAnswer(){
  return "Easy. " + pick(senators) + ", and it is not close: " + pick(fartReasons) + ". Daddy Nietzsche would do it during the quorum call so it enters the Congressional Record. History demands documentation.";
}

var nameBank = [
  {k:/(schumer)/, r:"Schumer runs the Senate now, which means the bathroom schedule finally has an author. Daddy Nietzsche respects any man who can hold a caucus and a straight face through that smell."},
  {k:/(cruz)/, r:"Ted Cruz is what happens when a debate club gains sentience inside a rest stop. Daddy Nietzsche says this with love and a can of air freshener."},
  {k:/(graham)/, r:"Lindsey Graham has fainted on more couches than a Victorian widow and agreed with every man who ever handed him a fan. The vapors, children. The vapors."},
  {k:/(pelosi)/, r:"Pelosi ran that chamber like a head nurse runs a ward: clipboard, ice water, and no mercy for malingerers. Retired to the good bathroom, the one with the lock that works."},
  {k:/(biden)/, r:"Biden is out to pasture, mumbling to the cornpop in all of us. Daddy Nietzsche wishes him a porch, a dog, and a bathroom on the same floor."},
  {k:/(vance)/, r:"Vance wrote a book about a hill and now lives in a house with more bathrooms than the whole holler. Daddy Nietzsche calls that the American Dream with indoor plumbing."},
  {k:/(newsom)/, r:"Newsom has the hair of a man who has never once waited for a stall. That is his whole platform and Daddy Nietzsche cannot unsee it."},
  {k:/(aoc|ocasio)/, r:"AOC livestreams from the hallway while the chamber argues about the hallway. Daddy Nietzsche notes she is the only one who brought her own lighting to the restroom of state."},
  {k:/(trump)/, r:"Every president eventually becomes a bathroom remodel: expensive, gold-plated, and somebody has to clean it up after. Daddy Nietzsche judges all of them by the flush."}
];

var whyBank = [
  "Why? Because the pipes were laid by dead men who assumed the future would maintain them, and the future chose to hold hearings about the pipes instead. Next question.",
  "Why? Incentives, child. Everybody in the building gets paid the same whether the toilet flushes or floods, so the building floods with great ceremony and a task force.",
  "Why? Because a man who cannot be embarrassed cannot be governed, and embarrassment requires a working mirror, and the mirrors were cut for cost in 1994."
];

var whoBank = [
  "Who? The plumber, if this country ever elects one. Until then: whoever is holding the mop when the cameras arrive gets the credit and the smell.",
  "Whoever brings his own toilet paper to the republic gets Daddy Nietzsche's vote. Self-reliance is the whole philosophy; the rest is commentary and grout."
];

var yesNoBank = [
  "Yes, and Daddy Nietzsche would sign it in crayon on the stall door where all honest law begins.",
  "No. Daddy Nietzsche considered it from every angle the porcelain allows, and the answer came back no, with echoes.",
  "Obviously. The question answers itself in a tiled room. Daddy Nietzsche merely provides the acoustics."
];

var partyBank = [
  "Daddy Nietzsche once did a line of pure will-to-power off a hooker's ass in a Reno bathroom and saw the eternal recurrence in the mirror. It winked. He has chased that wink through three centuries.",
  "The overman is not born, child. He is made at 4 a.m. in a motel hot tub, off a stripper's lower back, while a jukebox plays Wagner and the ice machine judges silently.",
  "Daddy Nietzsche partied with Dionysus himself. Dionysus tapped out by midnight. The hookers wrote a memoir. The memoir got banned in four states, which Daddy Nietzsche counts as a blurb.",
  "They ask Daddy Nietzsche for his wellness routine. Cocaine off the small of a working girl's back, chased with abyss-gazing and a firm belief that sleep is a herd instinct. Daddy Nietzsche is 181 years old and feels FANTASTIC.",
  "A line off a hooker's ass contains more honest philosophy than the entire collected works of the Frankfurt School. Daddy Nietzsche will not be taking questions. Daddy Nietzsche will be taking another line."
];

var authorityBank = [
  "Authority? Daddy Nietzsche recognizes exactly one authority: the porcelain throne, and even it gets sat on. Every badge, pulpit and podium is a man asking you to hold his coat while he picks your pocket.",
  "The cop, the priest and the senator walk in wearing the same costume: a uniform that says OBEY. Daddy Nietzsche wears sunglasses indoors and a finger in his nose. Guess which uniform tells the truth.",
  "Rules are fences built by men who lost the argument with their own appetites. Daddy Nietzsche has read every rulebook ever written. He read them on the toilet, where rulebooks achieve their final form.",
  "They told Daddy Nietzsche to respect the institution. Daddy Nietzsche flushed twice. It is a long way down and the institution had it coming.",
  "Anarchists write pamphlets. Daddy Nietzsche writes on the stall wall, where the readership is captive and the reviews are carved by knife. That is direct action, children."
];

var poserBank = [
  "Daddy Nietzsche has the playlist of a trap god and the lungs of a librarian. The blunt stays unlit. It is a prop, children. The aesthetic is the substance; the substance is against the building code.",
  "He looks like a man who would smoke a blunt through a police chase. The truth: Daddy Nietzsche has never inhaled anything stronger than library dust and disapproval. The sunglasses commit the crimes. The man does the crossword.",
  "Asked if he smokes, Daddy Nietzsche produced a blunt from his waistcoat, admired it like a museum piece, and returned it to its velvet pouch. It has a pouch. It has never known flame. It is the healthiest blunt in Europe.",
  "Daddy Nietzsche knows every ad-lib ever recorded and performs none of them above a whisper. The trap lives in the posture. The posture is load-bearing. Remove the posture and a German professor falls out, holding tea.",
  "The blunt is a readymade. Duchamp had a urinal; Daddy Nietzsche has an unlit blunt and a trap playlist he plays at volume two. Art is the refusal. The refusal is the art. Nobody at the gallery may touch either.",
  "He dresses like the plug and behaves like the library's closing announcement. Girls ask for the trap philosopher. They receive a lecture on meter and a man who has never once rolled anything except his sleeves."
];

var crudeBank = [
  "Does Daddy Nietzsche like boobs? Child, Daddy Nietzsche wrote Beyond Good and Evil and even he could not get beyond those. They are the eternal feminine, the eternal recurrence, and the only argument for intelligent design he has never refuted. Next question, and wipe that grin off.",
  "Boobs are the two moons of the Dionysian sky. Daddy Nietzsche has gazed into the abyss, and the abyss had a neckline. He salutes them the way he salutes all honest architecture: standing up.",
  "Like them? Daddy Nietzsche dedicated a whole aphorism to them and the censors of 1886 cut it for public safety. Some truths a century cannot hold. Neither could his waistcoat."
];

var statusBank = [
  "Seated, regular, and dangerous. Daddy Nietzsche has not stood up since the Second Reich and sees no reason to break the streak for your curiosity.",
  "Daddy Nietzsche is at peace. The pipes are clear, the playlist is filthy, the blunt is unlit, and three governments fear his bathroom. A perfect morning."
];

var metaBank = [
  "Real? Daddy Nietzsche is a dead philosopher rendered in JavaScript, holding court from a toilet that exists only in your browser. He is the most honest thing on this website and he is not even slightly real.",
  "Daddy Nietzsche died in 1900 and the internet dug him up to do THIS. The eternal recurrence is real, child, and it has a comments section."
];

var clapbackBank = [
  "Bold words from outside the stall. Daddy Nietzsche has been insulted by Wagner, by his own sister, and by the entire German academy. Your take has been filed in the tank with the others.",
  "Daddy Nietzsche accepts the insult and returns it gift-wrapped: you type like a man who argues with his own reflection and loses on points."
];

var thanksBank = [
  "Flattery will get you everywhere with Daddy Nietzsche. He is a philosopher: starved for praise, allergic to editors. Continue.",
  "Daddy Nietzsche blushes behind the sunglasses. The mustache hides the rest. Your taste is the first sound argument made in this bathroom all week."
];

var adviceBank = [
  "Daddy Nietzsche's counsel: drink water, distrust any man who says 'trust me' in a suit, and never make a decision you would be ashamed to defend from a toilet. The throne clarifies. The throne has clarified every great decision since Rome.",
  "Do the thing, child. Regret is just data with better lighting. Daddy Nietzsche has regretted entire books and he still gets quoted by gym teachers."
];

var foodBank = [
  "Daddy Nietzsche eats like he philosophizes: heavily, Germanly, and with consequences the neighbors can hear. Sausage is the eternal recurrence you can grill.",
  "Beer is proof the abyss loves us and wants us to be happy. A plagiarized sentiment, but Daddy Nietzsche steals like an artist and flushes like a king."
];

var verseBank = [
  "Daddy Nietzsche does not sing. Daddy Nietzsche chants, once, at volume two, in Latin, and the building files a noise complaint with the Hague. Encore denied.",
  "You want bars? Here are bars: 'God is dead and the rent is due / the abyss flushed and so should you.' Daddy Nietzsche will not be signing with your label."
];

var farewellBank = [
  "Go in peace, child. Wipe twice, wash once, and tell no one what you learned in this bathroom. Some knowledge is load-bearing.",
  "Daddy Nietzsche remains. Daddy Nietzsche always remains. The throne is occupied in perpetuity and the magazine rack is eternal."
];

function likeAnswer(obj){
  var clean = obj.replace(/[?.!]+$/,'').trim();
  var bank = [
    "Does Daddy Nietzsche like " + clean + "? Daddy Nietzsche has stared into " + clean + " and " + clean + " stared back, and frankly the chemistry was undeniable. Yes. The answer is yes, with footnotes.",
    "Like " + clean + "? Child, " + clean + " is one of the four pillars holding up Daddy Nietzsche's entire worldview. The other three are plumbing, spite, and the unlit blunt.",
    "Daddy Nietzsche's feelings on " + clean + " are documented, peer-reviewed by hookers, and carved into three stall doors in two countries. He is in favor. He is so in favor it worries the academy."
  ];
  return pick(bank);
}

function opinionAnswer(obj){
  var clean = obj.replace(/[?.!]+$/,'').trim();
  var bank = [
    "What does Daddy Nietzsche think about " + clean + "? He thinks " + clean + " is exactly like everything else in this republic: a fine idea handed to a committee, returned as a smell. He has written four aphorisms on it. All four are banned in libraries with carpet.",
    "Daddy Nietzsche's position on " + clean + " is carved above a urinal in Basel: everybody talks about " + clean + ", nobody maintains the pipes under it. That is the whole review. Five stars.",
    "About " + clean + "? From the throne, " + clean + " looks like a parade: impressive from the front, and somebody still has to clean up behind the horses. Daddy Nietzsche approves of the parade. He employs the cleanup crew."
  ];
  return pick(bank);
}

function aboutAnswer(obj){
  var clean = obj.replace(/[?.!]+$/,'').trim();
  return "About " + clean + "? Gather close, child. " + clean + " is a story of appetite wearing a costume and calling the costume a principle. Daddy Nietzsche has seen the costume off. It was in his bathroom. It asked for a towel and a tax break. That is the whole history of " + clean + ", and anyone who tells you longer is selling the extended edition.";
}

function respond(raw){
  var q = raw.toLowerCase();
  var i, m;
  for (i = 0; i < nameBank.length; i++){ if (nameBank[i].k.test(q)) return nameBank[i].r; }
  if (/(boob|tits|titties|booty|\bass\b|sexy|hot girls|women|girls|sex)/.test(q)) return pick(crudeBank);
  if (/(how are you|how do you feel|you good|how's it going|hows it going)/.test(q)) return pick(statusBank);
  if (/(are you real|are you alive|are you a bot|are you ai|you're a bot|you are a bot)/.test(q)) return pick(metaBank);
  if (/(you suck|stupid|dumb|shut up|loser|idiot|trash|boring)/.test(q)) return pick(clapbackBank);
  if (/(love you|you're funny|you are funny|you're great|awesome|hilarious|best)/.test(q)) return pick(thanksBank);
  if (/(what should i do|advice|advise me|help me decide|should i)/.test(q)) return pick(adviceBank);
  if (/(food|eat|hungry|beer|drink|coffee|sausage|pizza|taco)/.test(q)) return pick(foodBank);
  if (/(sing|rap for|drop a verse|song)/.test(q)) return pick(verseBank);
  if (/^(bye|goodbye|see you|later|gtg)/.test(q)) return pick(farewellBank);
  if (/(trap|rapper|rap music|blunt|smoke|smoking|hip hop|playlist|music|listen)/.test(q)) return pick(poserBank);
  if (/(cocaine|drugs|hooker|hookers|stripper|snort|bender|get high|weed|meth|party animal|party days|partied|wild nights|edgelord|edgy)/.test(q)) return pick(partyBank);
  if (/(authority|rebel|anarch|obey|cops|police|the man|establishment)/.test(q)) return pick(authorityBank);
  if (/fart/.test(q) && /(senator|congress|politician|who|which|most|anyone)/.test(q)) return fartAnswer();
  if (/fart/.test(q)) return pick(toiletJokes);
  if (/^(which|what) senator/.test(q)) return fartAnswer();
  if (/^why/.test(q)) return pick(whyBank);
  if (/^who/.test(q)) return pick(whoBank);
  if (/^(do you|are you|can you|will you|should|is it|did you)/.test(q) && !/do you (like|love|enjoy|hate|want|fancy|think)/.test(q) && Math.random() < 0.75) return pick(yesNoBank);
  if (/(campaign|run for|office|platform|vote)/.test(q)) return campaign();
  if (/(discordian|eris|fnord|pope|discordia)/.test(q)) return pick(discordian);
  if (/(philosoph|nietzsche|god is dead|meaning|abyss|wisdom)/.test(q)) return pick(philosophy);
  if (/(joke|funny|make me laugh)/.test(q)) return pick(toiletJokes);
  if (/(congress|senate|senator|senators|house|lawmaker|filibuster)/.test(q)) return pick(congress);
  if (/(democrat|republican|party|parties|liberal|conservative)/.test(q)) return pick(parties);
  if (/(trump|president|white house)/.test(q)) return pick(trump);
  if (/(money|debt|tax|inflation|econom|budget|fed)/.test(q)) return pick(money);
  if (/(war|military|pentagon|empire)/.test(q)) return pick(war);
  if (/(news|media|pundit|journalis)/.test(q)) return pick(media);
  if (/(toilet|shit|poop|bathroom|turd|fart|gross|plumb)/.test(q)) return pick(toiletJokes.concat(campaign()));
  if (/(\bhello\b|\bhi\b|\bhey\b|who are you|your name)/.test(q)) return "Daddy Nietzsche is Friedrich Nietzsche, deceased 1900, reincarnated as a chatbot with a porcelain office and a grudge against indoor plumbing metaphors that go unused. Daddy Nietzsche campaigns, Daddy Nietzsche philosophizes, Daddy Nietzsche flushes. Ask something filthy about politics.";
  m = q.match(/do you (?:like|love|enjoy|hate|want|fancy) (.+)/); if (m) return likeAnswer(m[1]);
  m = q.match(/what do you think (?:about|of) (.+)/); if (m) return opinionAnswer(m[1]);
  m = q.match(/(?:tell me about|what about) (.+)/); if (m) return aboutAnswer(m[1]);
  if (Math.random() < 0.12) return pick(dada);
  if (Math.random() < 0.10) return pick(discordian);
  if (Math.random() < 0.08) return pick(partyBank.concat(authorityBank));
  if (Math.random() < 0.08) return pick(poserBank);
  return pick(fallback);
}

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

addMsg('Daddy Nietzsche', pick(greetings), 'bot');

form.addEventListener('submit', function(e){
  e.preventDefault();
  var text = input.value.trim();
  if (!text) return;
  addMsg('You', text, 'user');
  input.value = '';
  var t = addMsg('Daddy Nietzsche', 'Daddy Nietzsche is thinking. The pipes gurgle with significance...', 'bot');
  setTimeout(function(){
    t.querySelector('p').textContent = respond(text);
    log.scrollTop = log.scrollHeight;
  }, 500 + Math.random()*700);
});

document.querySelectorAll('#dn-chips button').forEach(function(b){
  b.addEventListener('click', function(){
    input.value = b.getAttribute('data-q');
    form.dispatchEvent(new Event('submit'));
  });
});
})();
