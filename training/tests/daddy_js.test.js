/* Unit tests for the pure classes in the site shell (daddy.js):
   RepetitionGuard, PersonalityProfile, MemoryStore, Conversation.
   Run: node training/tests/daddy_js.test.js   (no DOM needed —
   daddy.js exports its classes when document is undefined.) */
const assert = require('assert');
const M = require('../../daddy.js');

// RepetitionGuard: cross-turn + within-reply duplicates detected
const g = new M.RepetitionGuard();
assert.strictEqual(
  g.duplicates('Fresh line. Hell yes. Fresh line.',
               ['Earlier words. Hell yes.']).length, 2);
assert.strictEqual(
  g.duplicates('All new material here.', ['Something else entirely.']).length, 0);
// strip removes cross-turn and within-reply duplicates, keeps the rest
assert.strictEqual(
  g.strip('Keep this. Hell yes. And this.', ['Hell yes.']),
  'Keep this. And this.');
assert.strictEqual(
  g.strip('One unique line. One unique line.', []), 'One unique line.');

// PersonalityProfile: heavy/joking visitor reads heavy + joking
const p = new M.PersonalityProfile();
['yo fuck this shit, congress is a bitch',
 'haha tell me a fucking joke',
 'what the fuck is a bidet lol'].forEach(t => p.observe(t));
assert.strictEqual(p.profanityLevel(), 'heavy');
assert.strictEqual(p.tone(), 'joking');
assert.ok(p.promptBlock().indexOf('code-switch') !== -1);
// dry visitor reads clean + terse + straight
const p2 = new M.PersonalityProfile();
['Good evening.', 'What is a bidet.', 'How does a flush valve work.']
  .forEach(t => p2.observe(t));
assert.strictEqual(p2.profanityLevel(), 'clean');
assert.strictEqual(p2.pace(), 'terse');
assert.strictEqual(p2.tone(), 'straight');

// MemoryStore: session-only (no storage globals touched), facts work
const ms = new M.MemoryStore();
ms.observeUser("Hey. I'm Dana.");
assert.strictEqual(ms.facts.name, 'Dana');

// Conversation injects the profile block once the visitor has talked
const conv = new M.Conversation(new M.MemoryStore());
conv.addUser('yo fuck congress lol');
assert.ok(conv.buildMessages('SYS', null)[0].content.indexOf('WHO YOU') !== -1);

console.log('ALL JS TESTS PASS');

// --- cascade: GPU-only tier table + status text + gating + probe ---
const T = M.ENGINE_TIERS;
assert.strictEqual(T.length, 3);
assert.deepStrictEqual(T.map(t => t.kind), ["webllm", "webllm", "webllm"]);
assert.strictEqual(T[0].model, "Qwen2.5-7B-Instruct-q4f16_1-MLC");
assert.strictEqual(T[1].model, "Qwen2.5-3B-Instruct-q4f16_1-MLC");
assert.strictEqual(T[2].model, "Qwen2.5-1.5B-Instruct-q4f16_1-MLC");
assert.ok(T.every(t => t.timeoutMs >= 300000));
assert.deepStrictEqual(M.CONTACT_ORDER, [2]);
assert.deepStrictEqual(M.UPGRADE_ORDER, [0, 1]);
const s0 = M.tierStatusText(0, 42), s2 = M.tierStatusText(2, 0);
assert.ok(s0.includes("42%"));
assert.notStrictEqual(s0, s2);
// token budgets obey the two ceilings' ordering (simple < long)
assert.ok(T.every(t => t.maxTokens < t.maxTokensLong));
// pre-flight gating: Jacob's phone class (Android, capped memory)
// must never be offered the 3B or 7B; the 1.5B GPU brain is allowed
const phoneEnv = { gpu: true, mem: 4, cores: 8, mobile: true };
assert.strictEqual(M.tierAllowed(0, phoneEnv), false);
assert.strictEqual(M.tierAllowed(1, phoneEnv), false);
assert.strictEqual(M.tierAllowed(2, phoneEnv), true);
// no GPU at all -> nothing local is allowed
const noGpuEnv = { gpu: false, mem: 8, cores: 8, mobile: false };
assert.strictEqual(M.tierAllowed(2, noGpuEnv), false);
// proven desktop headroom -> all tiers allowed
const deskEnv = { gpu: true, mem: 8, cores: 8, mobile: false };
assert.strictEqual(M.tierAllowed(0, deskEnv), true);
assert.strictEqual(M.tierAllowed(1, deskEnv), true);
// unknown memory on desktop -> allowed; on mobile -> heavy tiers denied
assert.strictEqual(M.tierAllowed(1, { gpu: true, mem: null, cores: 8, mobile: false }), true);
assert.strictEqual(M.tierAllowed(1, { gpu: true, mem: null, cores: 8, mobile: true }), false);
console.log("CASCADE TESTS PASS");

// --- WebGPU probe: adapter-level detection, injectable navigator ---
(async () => {
  const okNav = { gpu: { requestAdapter: async () => ({}) } };
  assert.strictEqual(await M.probeWebGPU(okNav), 'ok');
  const nullNav = { gpu: { requestAdapter: async () => null } };
  assert.strictEqual(await M.probeWebGPU(nullNav), 'unavailable');
  const noNav = {};
  assert.strictEqual(await M.probeWebGPU(noNav), 'absent');
  const throwNav = { gpu: { requestAdapter: async (o) => {
    if (o && o.powerPreference) throw new Error('nope');
    return {};
  } } };
  assert.strictEqual(await M.probeWebGPU(throwNav), 'ok');
  console.log("PROBE TESTS PASS");

  // --- SentenceGate: only checked sentences are released ---
  const gate = new M.SentenceGate(["Fuck Congress. It is a clown car."]);
  let rel = gate.push("Fuck Congress. ");
  assert.deepStrictEqual(rel, []);            // duplicate of a prior reply
  assert.strictEqual(gate.dirty, true);
  rel = gate.push("Fresh line here. Another fresh");
  assert.deepStrictEqual(rel, ["Fresh line here."]);
  const fin = gate.finish();
  assert.strictEqual(fin.text, "Fresh line here. Another fresh");
  assert.strictEqual(fin.dirty, true);
  const clean = new M.SentenceGate([]);
  clean.push("One clean line. And another. ");
  const fin2 = clean.finish();
  assert.strictEqual(fin2.dirty, false);
  assert.strictEqual(fin2.text, "One clean line. And another.");
  console.log("SENTENCEGATE TESTS PASS");
})().catch(e => { console.error(e); process.exit(1); });

// --- hosted tier: empty-content response is a failed tier ---
assert.strictEqual(M.hostedReplyText({choices:[{message:{content:"  Real answer here.  "}}]}), "Real answer here.");
assert.strictEqual(M.hostedReplyText({choices:[{message:{content:""}}]}), null);
assert.strictEqual(M.hostedReplyText({choices:[{message:{content:"   \n "}}]}), null);
assert.strictEqual(M.hostedReplyText({choices:[]}), null);
assert.strictEqual(M.hostedReplyText({}), null);
assert.strictEqual(M.hostedReplyText(null), null);
console.log('HOSTED EMPTY-CONTENT TESTS PASS');

// --- token budgets: the hosted tier (-1) must resolve its own caps,
//     never ENGINE_TIERS[-1] (the empty-bubble defect: -1 is truthy,
//     so (tier || 1) kept -1 and tokenCap threw before any fetch) ---
assert.strictEqual(M.tokenCapFor(-1, false), 200);
assert.strictEqual(M.tokenCapFor(-1, true), 700);
assert.strictEqual(M.tokenCapFor(0, false), 88);
assert.strictEqual(M.tokenCapFor(0, true), 330);
assert.strictEqual(M.tokenCapFor(1, false), 130);
assert.strictEqual(M.tokenCapFor(2, false), 200);
assert.strictEqual(M.tokenCapFor(2, true), 700);
assert.strictEqual(M.tokenCapFor(null, false), 200);
assert.strictEqual(M.tokenCapFor(undefined, true), 700);
console.log('TOKEN-CAP TESTS PASS');

// --- hard timeouts are specified constants, all finite ---
assert.strictEqual(M.DN_TIMEOUTS.hostedMs, 15000);
assert.strictEqual(M.DN_TIMEOUTS.brainLoadMs, 15000);
assert.strictEqual(M.DN_TIMEOUTS.tierStallMs, 45000);
assert.strictEqual(M.DN_TIMEOUTS.answerDeadlineMs, 45000);
assert.strictEqual(M.DN_TIMEOUTS.revivalMs, 30000);
console.log('TIMEOUT TESTS PASS');
