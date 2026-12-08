// Multi-client simulation of Sanctum On Fire (1.7.2): each simulated Foundry client (2-3 GMs + a player)
// loads scripts/onfire.js in its own vm context with its own globals, sharing one world (actors, effects, chat).
import vm from "node:vm";
import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const scriptsDir = path.join(here, "..", "scripts");

function duplicate(o) { return o === undefined ? undefined : JSON.parse(JSON.stringify(o)); }
function getProperty(obj, p) { return p.split(".").reduce((o, k) => (o == null ? undefined : o[k]), obj); }
function setProperty(obj, p, v) {
  const ks = p.split("."); let o = obj;
  for (const k of ks.slice(0, -1)) o = (o[k] ??= {});
  o[ks.at(-1)] = v;
}

class World {
  constructor(users) {
    this.users = users.map((u) => ({ ...u }));
    this.chat = [];
    this.hpUpdates = [];
    this.actors = new Map();
    this.combats = new Map();
    this.effectSeq = 0;
  }
  get activeGM() { return this.users.find((u) => u.active && u.isGM && !u.assistant) ?? this.users.find((u) => u.active && u.isGM) ?? null; }
  makeActor(id, hp = 30) {
    const actor = {
      id, name: id, effects: [],
      system: { derivedStats: { hp: { value: hp, max: 40 } } },
      update: async (changes) => {
        for (const [k, v] of Object.entries(changes)) {
          if (k === "system.derivedStats.hp.value") this.hpUpdates.push({ actor: id, from: actor.system.derivedStats.hp.value, to: v });
          setProperty(actor, k, v);
        }
        return actor;
      },
    };
    this.actors.set(id, actor);
    return actor;
  }
  makeCombat(id, actorIds) {
    const combatants = actorIds.map((aid, i) => {
      const actor = this.actors.get(aid);
      const tokenDoc = { id: `tok-${aid}`, actor, object: { id: `tok-${aid}`, name: aid, actor } };
      return { id: `c${i}-${aid}`, token: tokenDoc, actor };
    });
    const map = new Map(combatants.map((c) => [c.id, c]));
    map.get = Map.prototype.get.bind(map);
    const combat = { id, round: 1, turn: 0, combatants: map, turns: combatants, flags: {},
      get combatant() { return this.turns[this.turn]; },
      getFlag: (s, k) => combat.flags[s]?.[k],
      setFlag: async (s, k, v) => { (combat.flags[s] ??= {})[k] = v; },
    };
    this.combats.set(id, combat);
    return combat;
  }
  /** Apply an On Fire effect through Foundry's creation flow: preCreate on the initiator, then create on all. */
  async applyEffect(clients, initiatorId, actor, name, { disabled = false, flags } = {}) {
    const effect = {
      id: `e${++this.effectSeq}`, name, disabled, flags: duplicate(flags) ?? {},
      parent: actor,
      updateSource(changes) { for (const [k, v] of Object.entries(changes)) setProperty(this, k, v); return this; },
      getFlag(s, k) { return this.flags?.[s]?.[k]; },
    };
    const initiator = clients.find((c) => c.userId === initiatorId);
    await initiator.call("preCreateActiveEffect", effect, {}, {}, initiatorId);
    actor.effects.push(effect);
    return effect;
  }
}

class Client {
  constructor(world, userId, controlled = []) {
    this.world = world; this.userId = userId;
    const user = world.users.find((u) => u.id === userId);
    user.isSelf = true;
    const hooks = { _h: new Map() };
    hooks.on = (n, f) => { if (!hooks._h.has(n)) hooks._h.set(n, []); hooks._h.get(n).push(f); return f; };
    hooks.off = (n, f) => { const l = hooks._h.get(n) ?? []; const i = l.indexOf(f); if (i >= 0) l.splice(i, 1); };
    const users = world.users;
    const ctx = {
      console: { log() {}, debug() {}, warn() {}, error() {} },
      Hooks: hooks,
      game: {
        user,
        users: {
          find: (f) => users.find(f), filter: (f) => users.filter(f), get: (id) => users.find((u) => u.id === id),
          [Symbol.iterator]: () => users[Symbol.iterator](),
          get activeGM() { return world.activeGM; },
        },
        combat: null,
      },
      canvas: { tokens: { controlled: controlled.map((id) => ({ id })), get: () => null } },
      foundry: { utils: { duplicate, getProperty } },
      ChatMessage: { create: async (data) => { world.chat.push({ by: userId, data }); return data; } },
    };
    this.ctx = vm.createContext(ctx);
    this.hooks = hooks;
  }
  async load() {
    const mods = {};
    const linker = async (spec, ref) => {
      const key = path.resolve(path.dirname(ref.identifier), spec);
      mods[key] ??= new vm.SourceTextModule(fs.readFileSync(key, "utf8"), { context: this.ctx, identifier: key });
      return mods[key];
    };
    const file = path.join(scriptsDir, "onfire.js");
    const m = new vm.SourceTextModule(fs.readFileSync(file, "utf8"), { context: this.ctx, identifier: file });
    await m.link(linker);
    await m.evaluate();
  }
  async call(name, ...args) {
    const res = [];
    for (const f of this.hooks._h.get(name) ?? []) res.push(await f(...args));
    return res;
  }
}

/** Advance turn on the shared combat, then fire updateCombat on every client (all at once, like the broadcast). */
async function nextTurn(world, clients, combat) {
  const changed = { turn: combat.turn + 1 };
  if (combat.turn + 1 >= combat.turns.length) { changed.turn = 0; changed.round = combat.round + 1; }
  Object.assign(combat, changed);
  await Promise.all(clients.map((c) => c.call("updateCombat", combat, changed, {}, "gm1")));
}

async function setup({ users, actors = ["A", "B", "C"], controlled = {} }) {
  const world = new World(users);
  for (const a of actors) world.makeActor(a);
  const combat = world.makeCombat("combat1", actors);
  const clients = users.filter((u) => u.active !== false).map((u) => new Client(world, u.id, controlled[u.id] ?? []));
  for (const c of clients) await c.load();
  // combat is already running when the clients load
  for (const c of clients) {
    c.ctx.sanctumLastCombatantId = combat.combatant.id;
    c.ctx.sanctumLastRound = combat.round;
  }
  return { world, combat, clients };
}

const GM1 = { id: "gm1", isGM: true, active: true };
const GM2 = { id: "gm2", isGM: true, active: true };
const GM3 = { id: "gm3", isGM: true, active: true };
const P1 = { id: "p1", isGM: false, active: true };

const results = [];
async function test(name, fn) { try { await fn(); results.push([true, name]); } catch (e) { results.push([false, name, e]); } }

function summary(world) { return { hp: world.hpUpdates.length, chat: world.chat.length, by: world.chat.map((c) => c.by) }; }

await test("applying On Fire records the applier in flags.world.onFireOwnerId", async () => {
  const { world, clients } = await setup({ users: [GM1, GM2, P1] });
  const e = await world.applyEffect(clients, "gm2", world.actors.get("A"), "On Fire (Strong)");
  assert.equal(e.flags.world.onFireOwnerId, "gm2");
  const other = await world.applyEffect(clients, "gm1", world.actors.get("B"), "Prone");
  assert.equal(other.flags.world?.onFireOwnerId, undefined, "non-fire effects are not stamped");
});

await test("2 GMs + player, applier GM2 online: exactly one HP change and one post, by GM2 (even if GM1 has the token selected)", async () => {
  const { world, combat, clients } = await setup({ users: [GM1, GM2, P1], controlled: { gm1: ["tok-A"], gm2: ["tok-A"] } });
  await world.applyEffect(clients, "gm2", world.actors.get("A"), "On Fire (Strong)");
  await nextTurn(world, clients, combat); // A's turn ends
  assert.deepEqual(summary(world), { hp: 1, chat: 1, by: ["gm2"] });
  assert.equal(world.actors.get("A").system.derivedStats.hp.value, 26);
});

await test("player applied it and is online: only the player runs the tick", async () => {
  const { world, combat, clients } = await setup({ users: [GM1, GM2, P1] });
  await world.applyEffect(clients, "p1", world.actors.get("A"), "On Fire (Mild)");
  await nextTurn(world, clients, combat);
  assert.deepEqual(summary(world), { hp: 1, chat: 1, by: ["p1"] });
  assert.equal(world.actors.get("A").system.derivedStats.hp.value, 28);
});

await test("applier offline: the active GM (GM1) handles it, once, with 3 GMs + player online", async () => {
  const { world, combat, clients } = await setup({ users: [GM1, GM2, GM3, P1, { id: "gmOff", isGM: true, active: false }] });
  // effect applied earlier by a GM who has since logged off
  const e = await world.applyEffect(clients, "gm1", world.actors.get("A"), "On Fire (Deadly)");
  e.flags.world.onFireOwnerId = "gmOff";
  await nextTurn(world, clients, combat);
  assert.deepEqual(summary(world), { hp: 1, chat: 1, by: ["gm1"] });
  assert.equal(world.actors.get("A").system.derivedStats.hp.value, 24);
});

await test("legacy effect without owner flag: the active GM handles it, once", async () => {
  const { world, combat, clients } = await setup({ users: [GM1, GM2, P1], controlled: { gm2: ["tok-A"], p1: ["tok-A"] } });
  const a = world.actors.get("A");
  a.effects.push({ id: "legacy", name: "On Fire (Mild)", disabled: false, flags: {}, getFlag: () => undefined });
  await nextTurn(world, clients, combat);
  assert.deepEqual(summary(world), { hp: 1, chat: 1, by: ["gm1"] });
  assert.equal(a.system.derivedStats.hp.value, 28);
});

await test("several end-of-turn ticks: one each, only for the burning combatant", async () => {
  const { world, combat, clients } = await setup({ users: [GM1, GM2, P1] });
  await world.applyEffect(clients, "gm2", world.actors.get("B"), "On Fire (Mild)");
  await nextTurn(world, clients, combat); // A ends: not burning
  assert.deepEqual(summary(world), { hp: 0, chat: 0, by: [] });
  await nextTurn(world, clients, combat); // B ends: burning
  assert.deepEqual(summary(world), { hp: 1, chat: 1, by: ["gm2"] });
  await nextTurn(world, clients, combat); // C ends
  await nextTurn(world, clients, combat); // A ends (round 2)
  await nextTurn(world, clients, combat); // B ends (round 2)
  assert.deepEqual(summary(world), { hp: 2, chat: 2, by: ["gm2", "gm2"] });
  assert.equal(world.actors.get("B").system.derivedStats.hp.value, 26);
});

await test("same end-of-turn update delivered twice to the owner client: still one HP change and one post", async () => {
  const { world, combat, clients } = await setup({ users: [GM1, GM2, P1] });
  await world.applyEffect(clients, "gm2", world.actors.get("A"), "On Fire (Strong)");
  const gm2 = clients.find((c) => c.userId === "gm2");
  // simulate the owner client seeing the same transition twice: rewind its last-combatant memory and resend
  const savedLast = { id: gm2.ctx.sanctumLastCombatantId, round: gm2.ctx.sanctumLastRound };
  await nextTurn(world, clients, combat);
  gm2.ctx.sanctumLastCombatantId = savedLast.id; gm2.ctx.sanctumLastRound = savedLast.round;
  await gm2.call("updateCombat", combat, { turn: combat.turn }, {}, "gm1");
  assert.deepEqual(summary(world), { hp: 1, chat: 1, by: ["gm2"] });
});

await test("backward round: no tick", async () => {
  const { world, combat, clients } = await setup({ users: [GM1, GM2, P1] });
  await world.applyEffect(clients, "gm2", world.actors.get("A"), "On Fire (Strong)");
  combat.round = 3; combat.turn = 1;
  for (const c of clients) { c.ctx.sanctumLastRound = 3; c.ctx.sanctumLastCombatantId = combat.turns[1].id; }
  combat.round = 2; combat.turn = 2;
  await Promise.all(clients.map((c) => c.call("updateCombat", combat, { round: 2, turn: 2 }, {}, "gm1")));
  assert.deepEqual(summary(world), { hp: 0, chat: 0, by: [] });
});

await test("single combatant: skipped, as before", async () => {
  const { world, combat, clients } = await setup({ users: [GM1, GM2, P1], actors: ["A"] });
  await world.applyEffect(clients, "gm2", world.actors.get("A"), "On Fire (Strong)");
  await nextTurn(world, clients, combat);
  assert.deepEqual(summary(world), { hp: 0, chat: 0, by: [] });
});

await test("disabled On Fire effect: no tick", async () => {
  const { world, combat, clients } = await setup({ users: [GM1, GM2, P1] });
  await world.applyEffect(clients, "gm2", world.actors.get("A"), "On Fire (Strong)", { disabled: true });
  await nextTurn(world, clients, combat);
  assert.deepEqual(summary(world), { hp: 0, chat: 0, by: [] });
});

await test("no GM online and applier offline: nobody acts (no crash)", async () => {
  const { world, combat, clients } = await setup({ users: [P1, { id: "gm1", isGM: true, active: false }] });
  const a = world.actors.get("A");
  a.effects.push({ id: "legacy", name: "On Fire (Mild)", disabled: false, flags: {}, getFlag: () => undefined });
  await nextTurn(world, clients, combat);
  assert.deepEqual(summary(world), { hp: 0, chat: 0, by: [] });
});

let failed = 0;
for (const [ok, name, err] of results) {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}`);
  if (!ok) { failed += 1; console.log(`      ${err?.stack?.split("\n").slice(0, 5).join("\n      ")}`); }
}
console.log(`\nonfire multi-client: ${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
