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

// --- cascade: tier table + status text ---
const T = M.ENGINE_TIERS;
assert.strictEqual(T.length, 5);
assert.deepStrictEqual(T.map(t => t.kind), ["webllm", "webllm", "webllm", "onnx", "onnx"]);
assert.strictEqual(T[0].model, "Qwen2.5-7B-Instruct-q4f16_1-MLC");
assert.strictEqual(T[1].model, "Qwen2.5-3B-Instruct-q4f16_1-MLC");
assert.strictEqual(T[2].model, "Qwen2.5-1.5B-Instruct-q4f16_1-MLC");
assert.strictEqual(T[3].model, "onnx-community/Qwen2.5-1.5B-Instruct");
assert.strictEqual(T[4].model, "onnx-community/Qwen2.5-0.5B-Instruct");
assert.ok(T.every(t => t.timeoutMs >= 300000));
const s0 = M.tierStatusText(0, 42), s3 = M.tierStatusText(3, 0);
assert.ok(s0.includes("42%"));
assert.notStrictEqual(s0, s3);
console.log("CASCADE TESTS PASS");
