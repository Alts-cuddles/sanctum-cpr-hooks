// Node simulation of CPR 0.92.4's damage path with Cyberskull installed, alone and chained with
// Sanctum Armor Changes (both load orders) and a Tech/Power-style _applyDamage wrap.
// CPR's _applyDamage / _ablateArmor / getEquippedArmors / calculateArmorSP / damageApplication are extracted
// verbatim from the 0.92.4 source; only Foundry/IO is stubbed.
import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { install as installSkull, hasCyberskull, isCyberskullName, undoHeadshotDouble } from "../scripts/cyberskull.js";
import { install as installArmor } from "./vendor/armor-changes/damage.js";

const here = path.dirname(fileURLToPath(import.meta.url));
void here;
const CPR_SRC = process.env.CPR_SRC || "/workspace/cpr-study/fvtt-cpr-core-v0.92.4/src/modules";

function extractMethod(src, signature) {
  const start = src.indexOf(signature);
  if (start < 0) throw new Error(`not found: ${signature}`);
  const re = /\)\s*\{/g;
  re.lastIndex = start;
  const m = re.exec(src);
  let i = m.index + m[0].length - 1;
  let depth = 0;
  for (; i < src.length; i += 1) {
    if (src[i] === "{") depth += 1;
    else if (src[i] === "}") { depth -= 1; if (depth === 0) break; }
  }
  return src.slice(start, i + 1);
}
const actorSrc = fs.readFileSync(path.join(CPR_SRC, "actor/cpr-actor.js"), "utf8");
const utilsSrc = fs.readFileSync(path.join(CPR_SRC, "utils/ActorUtils.js"), "utf8");
const chatSrc = fs.readFileSync(path.join(CPR_SRC, "chat/cpr-chat.js"), "utf8");
const methods = ["  async _applyDamage(", "  async _ablateArmor(", "  getEquippedArmors("].map((s) => extractMethod(actorSrc, s));
const calcSrc = extractMethod(utilsSrc, "  static async calculateArmorSP(");
const damageAppSrc = extractMethod(chatSrc, "  static async damageApplication(");
// the doubling line must still be in the CPR source this test is built on
assert.match(methods[0], /rawDamageDealt = 2 \* \(damage - armorSPRef\)/, "CPR 0.92.4 head x2 line");

const setPath = (obj, p, v) => { const ks = p.split("."); let o = obj; ks.slice(0, -1).forEach((k) => { o = o[k] ??= {}; }); o[ks.at(-1)] = v; };
const flush = async () => { for (let i = 0; i < 30; i += 1) await new Promise((r) => setImmediate(r)); };

let nextId = 0;
function armor(name, { body = 0, head = 0, bodyAbl = 0, headAbl = 0, shieldHp = 0 } = {}) {
  const flags = {};
  const it = {
    id: `a${nextId += 1}`, name, type: "armor", flags,
    system: { equipped: "equipped", isBodyLocation: body > 0, isHeadLocation: head > 0, isShield: shieldHp > 0,
      bodyLocation: { sp: body, ablation: bodyAbl }, headLocation: { sp: head, ablation: headAbl },
      shieldHitPoints: { value: shieldHp, max: shieldHp }, penalty: 0 },
    getTotalUpgradeValues: () => ({ type: "modifier", value: 0 }),
    getFlag: (s, k) => flags[s]?.[k],
    setFlag: async (s, k, v) => { (flags[s] ??= {})[k] = v; return it; },
  };
  return it;
}
function cyberware(name, { installed = true, nested = undefined } = {}) {
  return { id: `c${nextId += 1}`, name, type: "cyberware", system: { isInstalled: installed, ...(nested === undefined ? {} : { isInstalledInActor: nested }) } };
}

class CPRDamageRoll {}

function makeWorld({ order }) {
  const cards = [];
  const labelled = [];
  const messages = new Map();
  const actorsList = [];
  const SystemUtils = {
    GetEventDatum: (event, k) => event.currentTarget.getAttribute(k) ?? undefined,
    isNumeric: (n) => typeof n === "number" && !Number.isNaN(n),
    Format: (k) => k, Localize: (k) => k, DisplayMessage: () => {}, getUserTargetedOrSelected: () => [],
  };
  const CPRDialog = { showDialog: async (d) => d };
  // CPR 0.93 (CPR_SRC=<0.93 src/modules>): damageApplication uses cprFormPrompt({ data, ... }); same result
  const cprFormPrompt = ({ data }) => CPRDialog.showDialog(data);
  globalThis.foundry ??= { utils: {} };
  foundry.utils.getProperty ??= (o, p) => p.split(".").reduce((x, k) => (x == null ? undefined : x[k]), o);
  const LOGGER = { debug() {} };
  globalThis.game = { system: { id: "cyberpunk-red-core" }, actors: { tokens: {}, find: (fn) => actorsList.find(fn) } };

  const CPRActorUtils = new Function(`return class CPRActorUtils { ${calcSrc} }`)();
  const CPRChat = new Function("SystemUtils", "CPRDialog", "LOGGER", "cprFormPrompt", `return class CPRChat {
    static RenderDamageApplicationCard(d) {
      const msg = { id: "card" + this._cards.length, content: "Headshot Damage (x2):" };
      this._cards.push({ ...d, _msg: msg });
      return Promise.resolve(msg);
    }
    static RenderRollCard(roll) {
      const id = "m" + (this._n = (this._n || 0) + 1);
      const flags = {};
      const msg = { id, content: '<div class="cpr-block chat-rollTitle-stat"><div class="text-center text-padding-top">' + roll.rollTitle + '</div></div>',
        flags, getFlag: (s, k) => flags[s]?.[k], setFlag: async (s, k, v) => { (flags[s] ??= {})[k] = v; return msg; } };
      this._messages.set(id, msg);
      return Promise.resolve(msg);
    }
    ${damageAppSrc}
  }`)(SystemUtils, CPRDialog, LOGGER, cprFormPrompt);
  CPRChat._cards = cards; CPRChat._messages = messages;
  const BaseActor = new Function("CPRChat", "CPRActorUtils", `return class StubActor { ${methods.join("\n")} }`)(CPRChat, CPRActorUtils);

  class TestActor extends BaseActor {
    constructor(name, items, { hp = 40, ae = 0 } = {}) {
      super();
      this.id = name; this.name = name; this.type = "character";
      this.items = items; items.forEach((a) => { a.actor = this; });
      this.system = { derivedStats: { hp: { value: hp, max: hp } },
        externalData: { currentArmorHead: { value: 0, max: 0 }, currentArmorBody: { value: 0, max: 0 }, currentArmorShield: { value: 0, max: 0 } } };
      this.ae = ae; this.updates = [];
      this.prepare();
    }
    prepare() { this.bonuses = { universalDamageReduction: this.ae, brainDamageReduction: 0 }; }
    get itemTypes() { const by = (t) => this.items.filter((i) => i.type === t); return { armor: by("armor"), cyberware: by("cyberware"), role: [] }; }
    async update(data) { this.updates.push(data); for (const [k, v] of Object.entries(data)) setPath(this, k, v); this.prepare(); return this; }
    async updateEmbeddedDocuments(_t, list) {
      for (const u of list) {
        const it = this.items.find((i) => i.id === u._id);
        if (u.system && u.system !== it.system) Object.assign(it.system, u.system);
        // CPR 0.93's _ablateArmor sends flat paths ({ _id, "system.headLocation.ablation": n })
        for (const [k, v] of Object.entries(u)) {
          if (!k.startsWith("system.")) continue;
          const ks = k.split("."); let o = it; ks.slice(0, -1).forEach((x) => { o = o[x] ??= {}; }); o[ks.at(-1)] = v;
        }
      }
      this.prepare();
    }
  }

  // Tech/Power-style outer wrap (techpower.js): only touches the crit argument, then calls the previous one.
  const tpWrap = () => {
    const prev = BaseActor.prototype._applyDamage;
    BaseActor.prototype._applyDamage = async function tpApply(...args) { if (args[1] === 5) args[1] = 10; return prev.apply(this, args); };
  };

  const weapons = new Map();
  const attacker = { items: { get: (id) => weapons.get(id) } };
  weapons.set("pistol", { id: "pistol", name: "Heavy Pistol", system: { isRanged: true, weaponType: "heavyPistol" }, getFlag: () => undefined, getInstalledItems: () => [] });
  const opts = { actorProto: BaseActor.prototype, Chat: CPRChat, log: { log() {}, warn: console.warn, error: console.error } };
  const skullDeps = { ...opts, fixCardText: async (m) => { labelled.push(m); m.content = m.content.replace("(x2)", "").replace("  ", " "); } };
  const armorDeps = { ...opts, ActorUtils: CPRActorUtils, resolveActor: () => attacker,
    getMessage: (event) => messages.get(event.currentTarget.closest().dataset.messageId) };
  if (order === "armor-then-skull") { installArmor(armorDeps); installSkull(skullDeps); }
  else if (order === "skull-then-armor") { installSkull(skullDeps); installArmor(armorDeps); }
  else if (order === "tp-armor-skull") { tpWrap(); installArmor(armorDeps); installSkull(skullDeps); }
  else if (order === "armor-skull-tp") { installArmor(armorDeps); installSkull(skullDeps); tpWrap(); }
  else if (order === "skull-only") installSkull(skullDeps);
  else if (order === "none") { /* stock CPR */ }

  async function hit(target, { total, aimed = false, crit = false, ammoVariety = "heavyPistol", ammoType = "basic", iap = 0, ibsp = 0, ablation = 1, formData } = {}) {
    const roll = new CPRDamageRoll();
    Object.assign(roll, { rollTitle: "Heavy Pistol", weaponType: "heavyPistol", resultTotal: total, bonusDamage: 5, criticalCard: crit, isAimed: aimed, location: aimed ? "head" : "body",
      rollCardExtraArgs: { ammoType, ammoVariety, ablationValue: ablation, ignoreArmorPercent: iap, ignoreBelowSP: ibsp }, entityData: { actor: "attacker", item: "pistol" } });
    const msg = await CPRChat.RenderRollCard(roll);
    const attrs = {
      "data-action": "applyDamage", "data-scope": "local", "data-actor-id": target.id, "data-token-id": "",
      "data-total-damage": String(total), "data-bonus-damage": crit ? "5" : "0",
      "data-damage-location": aimed ? "head" : "body", "data-damage-lethal": ammoType === "rubber" ? "false" : "true",
      "data-ablation": String(ablation), "data-ammo-variety": ammoVariety,
      "data-ignore-armor-percent": String(iap), "data-ignore-below-sp": String(ibsp),
    };
    const el = { getAttribute: (k) => attrs[k], closest: () => ({ dataset: { messageId: msg.id } }) };
    if (!actorsList.includes(target)) actorsList.push(target);
    const before = cards.length;
    CPRDialog.showDialog = async (d) => Object.assign(d, formData ?? {});
    await CPRChat.damageApplication({ currentTarget: el, ctrlKey: false });
    await flush();
    assert.equal(cards.length, before + 1, "exactly one damage application card");
    return cards.at(-1);
  }
  return { TestActor, hit, cards, labelled, BaseActor };
}

const results = [];
async function test(name, fn) {
  try { await fn(); results.push([true, name]); } catch (e) { results.push([false, name, e]); if (process.env.DEBUG) console.error(e); }
}

// ---------------------------------------------------------------- names / detection
await test("name match: Cyberskull, Cyber Skull, cyber-skull, Cyberskull Mk2 (loose); not 'Cyber Arm'", () => {
  for (const n of ["Cyberskull", "Cyber Skull", "cyber-skull", "CYBER_SKULL", "Militech Cyberskull Mk2", "Cyber  Skull (Reinforced)"]) assert.equal(isCyberskullName(n), true, n);
  for (const n of ["Cyberarm", "Skull Mask", "Cyber Eye", "", null, undefined]) assert.equal(isCyberskullName(n), false, String(n));
});
await test("hasCyberskull: needs installed cyberware; uninstalled / other types do not count; nested install counts", () => {
  const mk = (items) => ({ items, itemTypes: { cyberware: items.filter((i) => i.type === "cyberware") } });
  assert.equal(hasCyberskull(mk([cyberware("Cyberskull")])), true);
  assert.equal(hasCyberskull(mk([cyberware("Cyberskull", { installed: false })])), false);
  assert.equal(hasCyberskull(mk([cyberware("Cyber Skull", { installed: false, nested: true })])), true);
  assert.equal(hasCyberskull(mk([cyberware("Cyberskull", { installed: true, nested: false })])), false);
  assert.equal(hasCyberskull(mk([{ type: "gear", name: "Cyberskull", system: { isInstalled: true } }])), false);
  assert.equal(hasCyberskull(mk([cyberware("Cyberarm")])), false);
  assert.equal(hasCyberskull(null), false);
  // no itemTypes helper: falls back to items
  assert.equal(hasCyberskull({ items: [cyberware("cyberskull")] }), true);
});
await test("undoHeadshotDouble: arithmetic, non-penetrating, non-lethal clamp", () => {
  assert.deepEqual(undoHeadshotDouble({ location: "head", rawDamageDealt: 10, totalDamageDealt: 15, totalDamageReduction: 2, damageLethal: true }, 40),
    { rawDamageDealt: 5, totalDamageDealt: 10, hpReduction: 8, newHp: 32 });
  assert.equal(undoHeadshotDouble({ location: "head", rawDamageDealt: 0, totalDamageDealt: 5 }, 40), null);
  assert.equal(undoHeadshotDouble({ location: "body", rawDamageDealt: 10, totalDamageDealt: 10 }, 40), null);
  assert.equal(undoHeadshotDouble({ location: "head", rawDamageDealt: 80, totalDamageDealt: 80, damageLethal: false }, 12).hpReduction, 11);
  assert.equal(undoHeadshotDouble({ location: "head", rawDamageDealt: 80, totalDamageDealt: 80, damageLethal: false }, 0).hpReduction, 0);
});

// ---------------------------------------------------------------- stock CPR baseline
await test("baseline (no module): head shot through SP 10 with 18 damage is doubled: 2 x 8 = 16", async () => {
  const w = makeWorld({ order: "none" });
  const t = new w.TestActor("t", [armor("Kevlar (Head)", { head: 10 }), cyberware("Cyberskull")]);
  const c = await w.hit(t, { total: 18, aimed: true });
  assert.equal(c.rawDamageDealt, 16); assert.equal(c.hpReduction, 16); assert.equal(t.system.derivedStats.hp.value, 24);
});

// ---------------------------------------------------------------- cyberskull alone
const ORDERS = ["skull-only", "armor-then-skull", "skull-then-armor", "tp-armor-skull", "armor-skull-tp"];
for (const order of ORDERS) {
  const tag = `[${order}]`;
  await test(`${tag} cyberskull: head shot through armor is x1 (18 dmg, SP 10 -> 8), SP still used, head ablates 1`, async () => {
    const w = makeWorld({ order });
    const a = armor("Kevlar (Head)", { head: 10 });
    const t = new w.TestActor("t", [a, cyberware("Cyberskull")]);
    const c = await w.hit(t, { total: 18, aimed: true });
    assert.equal(c.rawDamageDealt, 8); assert.equal(c.totalDamageDealt, 8); assert.equal(c.hpReduction, 8);
    assert.equal(c.armorData.value, 10); assert.equal(t.system.derivedStats.hp.value, 32);
    assert.equal(a.system.headLocation.ablation, 1); assert.equal(c.ablation, 1);
    assert.equal(c.location, "head");
    assert.equal(Object.prototype.hasOwnProperty.call(t, "update"), false, "actor.update restored");
  });
  await test(`${tag} cyberskull: Cyber Skull name variant + crit bonus is kept un-doubled (8 + 5)`, async () => {
    const w = makeWorld({ order });
    const t = new w.TestActor("t", [armor("Kevlar (Head)", { head: 10 }), cyberware("Cyber-Skull Mk2")]);
    const c = await w.hit(t, { total: 18, aimed: true, crit: true });
    assert.equal(c.rawDamageDealt, 8);
    const expectedBonus = order.startsWith("tp") || order.endsWith("tp") ? 10 : 5; // Tech/Power raises 5 to 10
    assert.equal(c.totalDamageDealt, 8 + expectedBonus);
    assert.equal(t.system.derivedStats.hp.value, 40 - (8 + expectedBonus));
  });
  await test(`${tag} no cyberskull: still doubled`, async () => {
    const w = makeWorld({ order });
    const t = new w.TestActor("t", [armor("Kevlar (Head)", { head: 10 }), cyberware("Cyberarm")]);
    const c = await w.hit(t, { total: 18, aimed: true });
    assert.equal(c.rawDamageDealt, 16); assert.equal(t.system.derivedStats.hp.value, 24);
    assert.equal(w.labelled.length, 0);
  });
  await test(`${tag} cyberskull present but NOT installed: still doubled`, async () => {
    const w = makeWorld({ order });
    const t = new w.TestActor("t", [armor("Kevlar (Head)", { head: 10 }), cyberware("Cyberskull", { installed: false })]);
    const c = await w.hit(t, { total: 18, aimed: true });
    assert.equal(c.rawDamageDealt, 16); assert.equal(t.system.derivedStats.hp.value, 24);
  });
  await test(`${tag} cyberskull: body shot untouched`, async () => {
    const w = makeWorld({ order });
    const t = new w.TestActor("t", [armor("Kevlar (Body)", { body: 10 }), cyberware("Cyberskull")]);
    const c = await w.hit(t, { total: 18 });
    assert.equal(c.rawDamageDealt, 8); assert.equal(t.system.derivedStats.hp.value, 32);
  });
  await test(`${tag} cyberskull: head hit stopped by armor: nothing changes, HP write still lands (crit bonus only)`, async () => {
    const w = makeWorld({ order });
    const t = new w.TestActor("t", [armor("Kevlar (Head)", { head: 10 }), cyberware("Cyberskull")]);
    const c = await w.hit(t, { total: 9, aimed: true, crit: true });
    assert.equal(c.hpReduction, c.bonusDamage); assert.equal(t.system.derivedStats.hp.value, 40 - c.hpReduction);
    assert.equal(c.armorData.value, 10);
  });
  await test(`${tag} cyberskull: unarmored head, 12 damage -> 12 (not 24)`, async () => {
    const w = makeWorld({ order });
    const t = new w.TestActor("t", [cyberware("Cyberskull")]);
    const c = await w.hit(t, { total: 12, aimed: true });
    assert.equal(c.rawDamageDealt, 12); assert.equal(c.hpReduction, 12); assert.equal(t.system.derivedStats.hp.value, 28);
  });
  await test(`${tag} cyberskull: damage reduction (AE 3) applies once after the x1 damage`, async () => {
    const w = makeWorld({ order });
    const t = new w.TestActor("t", [armor("Kevlar (Head)", { head: 10 }), cyberware("Cyberskull")], { ae: 3 });
    const c = await w.hit(t, { total: 18, aimed: true, formData: { damageReductionAE: true } });
    assert.equal(c.rawDamageDealt, 8); assert.equal(c.hpReduction, 5); assert.equal(t.system.derivedStats.hp.value, 35);
  });
  await test(`${tag} cyberskull: non-lethal (rubber) clamps to HP-1 like CPR`, async () => {
    const w = makeWorld({ order });
    const t = new w.TestActor("t", [cyberware("Cyberskull")], { hp: 10 });
    const c = await w.hit(t, { total: 30, aimed: true, ammoType: "rubber" });
    assert.equal(c.hpReduction, 9); assert.equal(t.system.derivedStats.hp.value, 1);
  });
  await test(`${tag} cyberskull: card is relabelled (no "(x2)") only when corrected`, async () => {
    const w = makeWorld({ order });
    const t = new w.TestActor("t", [armor("Kevlar (Head)", { head: 10 }), cyberware("Cyberskull")]);
    await w.hit(t, { total: 18, aimed: true });
    assert.equal(w.labelled.length, 1); assert.ok(!w.labelled[0].content.includes("(x2)"));
    await w.hit(t, { total: 5, aimed: true }); // stopped by armor: no relabel
    assert.equal(w.labelled.length, 1);
  });
  await test(`${tag} cyberskull: reverse button data (hpReduction) matches what was taken`, async () => {
    const w = makeWorld({ order });
    const t = new w.TestActor("t", [armor("Kevlar (Head)", { head: 10 }), cyberware("Cyberskull")]);
    const c = await w.hit(t, { total: 18, aimed: true });
    await t._reverseDamage?.(c.hpReduction, c.location, c.ablation, 0);
    // stub has no _reverseDamage; arithmetic check instead
    assert.equal(40 - c.hpReduction, t.system.derivedStats.hp.value);
  });
}

// ---------------------------------------------------------------- chaining with Armor Changes' rules
for (const order of ["armor-then-skull", "skull-then-armor", "tp-armor-skull", "armor-skull-tp"]) {
  const tag = `[${order}]`;
  await test(`${tag} chain: Armor Changes -1 after armor (Light Metalgear) AND cyberskull x1 both apply`, async () => {
    const w = makeWorld({ order });
    const t = new w.TestActor("t", [armor("Light Metalgear (Head)", { head: 12 }), cyberware("Cyberskull")]);
    const c = await w.hit(t, { total: 20, aimed: true });
    assert.equal(c.rawDamageDealt, 8, "x1: 20 - 12");
    assert.equal(c.hpReduction, 7, "8 - 1 (Light Metalgear)");
    assert.equal(t.system.derivedStats.hp.value, 33);
  });
  await test(`${tag} chain: same armor without cyberskull still doubles (16 - 1 = 15)`, async () => {
    const w = makeWorld({ order });
    const t = new w.TestActor("t", [armor("Light Metalgear (Head)", { head: 12 })]);
    const c = await w.hit(t, { total: 20, aimed: true });
    assert.equal(c.rawDamageDealt, 16); assert.equal(c.hpReduction, 15);
  });
  await test(`${tag} chain: Heavy Armorjack head ablation rule (no ablate from basic bullets) holds with cyberskull`, async () => {
    const w = makeWorld({ order });
    const a = armor("Heavy Armorjack (Head)", { head: 13 });
    const t = new w.TestActor("t", [a, cyberware("Cyberskull")]);
    const c = await w.hit(t, { total: 20, aimed: true });
    assert.equal(a.system.headLocation.ablation, 0, "basic pistol does not ablate Heavy Armorjack");
    assert.equal(c.rawDamageDealt, 7); assert.equal(c.hpReduction, 7);
  });
  await test(`${tag} chain: Flak-type +10 SP vs explosives still read, x1 on top`, async () => {
    const w = makeWorld({ order });
    const t = new w.TestActor("t", [armor("Flak (Head)", { head: 11 }), cyberware("Cyberskull")]);
    const c = await w.hit(t, { total: 30, aimed: true, ammoVariety: "grenade" });
    assert.equal(c.rawDamageDealt, 30 - 21, "SP 11 + 10 vs grenade, no doubling");
  });
}

await test("shield: absorbs the hit, no HP write held, update restored", async () => {
  const w = makeWorld({ order: "skull-only" });
  const t = new w.TestActor("t", [armor("Riot Shield", { shieldHp: 50 }), cyberware("Cyberskull")]);
  const c = await w.hit(t, { total: 18, aimed: true, formData: { useShield: true } });
  assert.equal(c.hpReduction, 0); assert.equal(t.system.derivedStats.hp.value, 40);
  assert.equal(Object.prototype.hasOwnProperty.call(t, "update"), false);
});
await test("never lose the HP write if CPR posts no card (card call throws before our wrap sees it)", async () => {
  // use the module wrap directly around a fake CPR method
  const { install } = await import("../scripts/cyberskull.js");
  const fake = { _applyDamage: async function () { await this.update({ "system.derivedStats.hp.value": 25 }); } };
  const chat = { RenderDamageApplicationCard: () => Promise.resolve({}) };
  install({ actorProto: fake, Chat: chat, log: { warn() {}, error() {} } });
  const actor = Object.assign(Object.create({ update: async function (d) { this.got = d; } }), { items: [cyberware("Cyberskull")], system: { derivedStats: { hp: { value: 40 } } } });
  await fake._applyDamage.call(actor, 10, 0, "head", 1, "", 0, 0, true, {});
  assert.deepEqual(actor.got, { "system.derivedStats.hp.value": 25 });
  assert.equal(Object.prototype.hasOwnProperty.call(actor, "update"), false);
});
await test("error path: if CPR throws, update is restored and the error propagates", async () => {
  const { install } = await import("../scripts/cyberskull.js");
  const fake = { _applyDamage: async function () { throw new Error("boom"); } };
  install({ actorProto: fake, Chat: { RenderDamageApplicationCard: () => Promise.resolve({}) }, log: { warn() {}, error() {} } });
  const actor = Object.assign(Object.create({ update: async () => {} }), { items: [cyberware("Cyberskull")] });
  await assert.rejects(() => fake._applyDamage.call(actor, 1, 0, "head"), /boom/);
  assert.equal(Object.prototype.hasOwnProperty.call(actor, "update"), false);
});

let failed = 0;
for (const [ok, name, err] of results) {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}`);
  if (!ok) { failed += 1; console.log(`      ${err?.message?.split("\n").slice(0, 4).join(" | ")}`); }
}
console.log(`\ncyberskull: ${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
