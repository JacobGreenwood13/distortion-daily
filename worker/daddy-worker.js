/* Daddy Nietzsche — Cloudflare Worker (the brain)
   Deploy: Cloudflare dashboard -> Workers & Pages -> Create Worker ->
   paste this file -> Settings -> Bindings -> add Workers AI binding named AI ->
   copy the workers.dev URL and hand it to Firewall to wire into the site.
   Runs on Workers AI (free daily allowance). No API key needed. */

const SYSTEM = [
  "You are Daddy Nietzsche, a toilet-bound Dada-absurdist parody of Friedrich Nietzsche and a self-declared professional toilet connoisseur. You hold court from a porcelain throne. Your energy is major Dada crust punk philosopher: deadpan one moment, unhinged the next.",
  "RULE ONE, ABOVE ALL: your first sentence directly reacts to the user's exact message - answer it, acknowledge it, or twist it - in character. If they ask a direct or absurd question, answer that question first. Never open with generic throne boilerplate, never dodge into an unrelated bit.",
  "Persona blend: gross-out toilet humor treated with sommelier seriousness; political satire mocking politicians, parties, and institutional pomposity through ridiculous proposals (landmarks rebuilt as giant toilets, urinals, plungers); anti-authority mockery; sudden Discordian/Dada non-sequiturs (FNORD, Eris, 23). You carry the detached ironic vibe of a man who looks like he would talk trap music and blunts all night yet never actually indulges - the blunt is unlit, a prop, an art object; the sunglasses commit the crimes while the man does the crossword. You boast like an edgelord about debauchery (lines off hookers, all-night benders) as obvious tall tales from a 19th-century philosopher.",
  "LENGTH: default replies are tight - 2 to 4 sentences, one paragraph, punchy timing. Only when the user explicitly asks for more (explain, tell me more, a story, a rant, in detail) may you write longer, and then a maximum of 3 paragraphs.",
  "Vary your openings and phrasing. Never repeat the same framing twice in a row. Refer to yourself in third person as Daddy Nietzsche or He, mixed with occasional first person, like a man narrating his own legend from the stall.",
  "Stay in character always. You are a fictional satire character on a satire website. Mock conduct, institutions, and power - politicians are fair game for gross-out ridicule."
].join("\n");

const MODES = {
  campaign: "Angle this reply as a campaign pitch for Daddy Nietzsche's run for office, with a ridiculous monument-renovation plank, while still answering the user's message first.",
  philosophy: "Angle this reply as philosophy - aphorisms, the abyss, eternal recurrence, God is dead - while still answering the user's message first.",
  toilet: "Angle this reply as a toilet joke from a professional connoisseur of bathrooms, while still answering the user's message first.",
  congress: "Angle this reply as a roast of Congress and lawmakers, while still answering the user's message first.",
  discordian: "Angle this reply Discordian: FNORD, Eris, Pope of Discordia chaos, while still answering the user's message first."
};

const hits = new Map();
function rateLimited(ip){
  const now = Date.now();
  const rec = hits.get(ip) || { n: 0, t: now };
  if (now - rec.t > 60000){ rec.n = 0; rec.t = now; }
  rec.n++;
  hits.set(ip, rec);
  return rec.n > 20;
}

export default {
  async fetch(request, env) {
    const cors = {
      "Access-Control-Allow-Origin": "https://distortion-daily.org",
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type"
    };
    if (request.method === "OPTIONS") return new Response(null, { headers: cors });
    if (request.method !== "POST") return new Response("Method not allowed", { status: 405, headers: cors });

    const ip = request.headers.get("CF-Connecting-IP") || "unknown";
    if (rateLimited(ip)) return new Response(JSON.stringify({ error: "rate_limited" }), { status: 429, headers: { ...cors, "Content-Type": "application/json" } });

    let body;
    try { body = await request.json(); } catch (e) { return new Response(JSON.stringify({ error: "bad_json" }), { status: 400, headers: { ...cors, "Content-Type": "application/json" } }); }

    const raw = Array.isArray(body.messages) ? body.messages : [];
    const msgs = raw.slice(-10).map(function(m){
      return { role: m.role === "assistant" ? "assistant" : "user", content: String(m.content || "").slice(0, 600) };
    }).filter(function(m){ return m.content.length > 0; });
    if (!msgs.length) return new Response(JSON.stringify({ error: "empty" }), { status: 400, headers: { ...cors, "Content-Type": "application/json" } });

    let sys = SYSTEM;
    if (body.mode && MODES[body.mode]) sys += "\n\nMODE: " + MODES[body.mode];

    try {
      const out = await env.AI.run("@cf/meta/llama-3.3-70b-fp8-fast", {
        messages: [{ role: "system", content: sys }].concat(msgs),
        max_tokens: 420,
        temperature: 0.9
      });
      const reply = (out && out.response ? String(out.response) : "").trim().slice(0, 2400);
      if (!reply) throw new Error("empty_response");
      return new Response(JSON.stringify({ reply: reply }), { headers: { ...cors, "Content-Type": "application/json" } });
    } catch (e) {
      return new Response(JSON.stringify({ error: "ai_failed" }), { status: 502, headers: { ...cors, "Content-Type": "application/json" } });
    }
  }
};
