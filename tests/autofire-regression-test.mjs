// Regression for "autofire still spends 10": exercises CPR's real confirm flow, not bulletConsumption directly.
// From the 0.92.4 source, verbatim: CPRItem.confirmRoll, CPRItem.loadMixins (its switch over mixins), and the
// Loadable / Attackable mixins (bulletConsumption, hasAmmo, dischargeItem). Roll objects are built with
// mangled / minified constructor names so any check on class names would fail.
import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import { install, collectExistingItems, findLoadMixinsOwners, FLAG } from "../scripts/bulletspershot.js";

const CPR_SRC = process.env.CPR_SRC || "/tmp/cprbuilt/fvtt-cyberpunk-red-core-v0.92.4/modules"; // installed 0.92.4 build
function extract(src, signature) {
  const start = src.indexOf(signature);
  if (start < 0) throw new Error(`not found: ${signature}`);
  const re = /\)\s*\{/g; re.lastIndex = start;
  const m = re.exec(src);
  let i = m.index + m[0].length - 1, depth = 0;
  for (; i < src.length; i += 1) { if (src[i] === "{") depth += 1; else if (src[i] === "}") { depth -= 1; if (depth === 0) break; } }
  return src.slice(start, i + 1);
}
const rd = (p) => fs.readFileSync(path.join(CPR_SRC, p), "utf8");
const loadableSrc = rd("item/mixins/cpr-loadable.js");
const attackableSrc = rd("item/mixins/cpr-attackable.js");
const itemSrc = rd("item/cpr-item.js");

const loadableMixin = extract(loadableSrc, "const Loadable = function Loadable() {").replace("const Loadable = ", "");
const attackableMixin = extract(attackableSrc, "const Attackable = function Attackable() {").replace("const Attackable = ", "");
const loadMixinsSrc = extract(itemSrc, "  loadMixins() {");
const confirmSrc = extract(itemSrc, "  confirmRoll(cprRoll) {");

// Roll hierarchy like CPR's: CPRRoll <- CPRSkillRoll <- CPRAttackRoll <- {Aimed, Autofire, Suppressive}.
// Constructor names are mangled the way a minifier would do it.
class R0 {}
class R1 extends R0 {}
class R2 extends R1 {}
class R3 extends R2 {}
class R4 extends R2 {}
class R5 extends R2 {}
Object.defineProperty(R0, "name", { value: "a" });
Object.defineProperty(R1, "name", { value: "b" });
Object.defineProperty(R2, "name", { value: "c" });
Object.defineProperty(R3, "name", { value: "d" });
Object.defineProperty(R4, "name", { value: "e" });
Object.defineProperty(R5, "name", { value: "f" });
class RD {}
const CPRRolls = { CPRAttackRoll: R2, CPRAutofireRoll: R4, CPRSuppressiveFireRoll: R5, CPRDamageRoll: RD };
const roll = (C) => Object.assign(new C(), { rollCardExtraArgs: {} });
const SINGLE = () => roll(R2);
const AIMED = () => roll(R3);
const AUTOFIRE = () => roll(R4);
const SUPPRESSIVE = () => roll(R5);
assert.notEqual(AUTOFIRE().constructor.name, "CPRAutofireRoll");
assert.equal(AUTOFIRE() instanceof CPRRolls.CPRAutofireRoll, true, "instanceof still identifies autofire, like CPR's own code");

const LOGGER = { debug() {} };
const SystemUtils = { hasMixin: (type, mixin) => ["weapon", "itemUpgrade", "cyberware"].includes(type) && ["loadable", "attackable"].includes(mixin),
  getMixins: () => ["attackable", "loadable"] };
const Rules = { lawyer() {} };

const Loadable = new Function("CPRRolls", "LOGGER", "SystemUtils", `return (${loadableMixin});`)(CPRRolls, LOGGER, SystemUtils);
const Attackable = new Function("CPRRolls", "LOGGER", "SystemUtils", "Rules", `return (${attackableMixin});`)(CPRRolls, LOGGER, SystemUtils, Rules);

// CPR 0.93 (CPR_SRC=<0.93 src/modules>): setWeaponAmmo uses Foundry's Math.clamp and item.update.
Math.clamp ??= (n, min, max) => Math.min(Math.max(n, min), max);

// Base item class: prepareDerivedData -> loadMixins (CPR pattern) and confirmRoll, all verbatim from CPR.
const makeBase = () => new Function("SystemUtils", "Attackable", "Loadable", "CPRRolls", `
  return class StubCPRItem {
    ${loadMixinsSrc}
    prepareDerivedData() { this.loadMixins(); }
    ${confirmSrc}
  };`)(SystemUtils, Attackable, Loadable, CPRRolls);
const Base = makeBase();

const makeWeapon = (B) => class extends B {
  constructor({ magazine = 30, flags = {}, type = "weapon" } = {}) {
    super();
    this.type = type; this.flags = flags; this.system = { isRanged: true, magazine: { value: magazine, max: 30 } };
    this.actor = { updateEmbeddedDocuments: async () => {} };
    this.getInstalledItems = () => []; // container mixin (loaded ammo lookup inside confirmRoll)
    this.prepareDerivedData(); // Foundry prepares on construction
  }
  getFlag(s, k) { return this.flags[s]?.[k]; }
  async update(data) { if ("system.magazine.value" in data) this.system.magazine.value = data["system.magazine.value"]; return this; }
};
const Weapon = makeWeapon(Base);
const W = (f) => ({ world: f });

// The real spend path: CPR's confirmRoll (called by the actor sheet, chat card handlers and macros).
async function fire(item, roll) { item.confirmRoll(roll); await new Promise((r) => setImmediate(r)); return item.system.magazine.value; }

const results = [];
async function test(name, fn) { try { await fn(); results.push([true, name]); } catch (e) { results.push([false, name, e]); if (process.env.DEBUG) console.error(e); } }

const handle = install({ itemProto: Base.prototype, log: { warn() {} } });

await test("mangled roll class names: CPR itself still spends 10 for autofire with no module flag", async () => {
  const w = new Weapon({ magazine: 30 });
  assert.equal(await fire(w, AUTOFIRE()), 20);
});
await test("REGRESSION: autofire attack through confirmRoll spends the per-weapon autofire value (6), not 10", async () => {
  const w = new Weapon({ magazine: 30, flags: W({ [FLAG.autofire]: 6 }) });
  assert.equal(w.bulletConsumption.__sanctumBullets, true, "weapon is wrapped after prepare");
  assert.equal(await fire(w, AUTOFIRE()), 24);
});
await test("REGRESSION: suppressive fire through confirmRoll follows the autofire value (6)", async () => {
  const w = new Weapon({ magazine: 30, flags: W({ [FLAG.autofire]: 6 }) });
  assert.equal(await fire(w, SUPPRESSIVE()), 24);
});
await test("single and aimed shots through confirmRoll use bulletsSingle (3)", async () => {
  const w = new Weapon({ magazine: 30, flags: W({ [FLAG.single]: 3, [FLAG.autofire]: 6 }) });
  assert.equal(await fire(w, SINGLE()), 27);
  assert.equal(await fire(w, AIMED()), 24);
});
await test("charged shot (Tech + Charged) through confirmRoll uses bulletsCharged (5)", async () => {
  const w = new Weapon({ magazine: 30, flags: W({ isTechWeapon: true, isCharged: true, [FLAG.charged]: 5, [FLAG.single]: 2 }) });
  assert.equal(await fire(w, SINGLE()), 25);
});
await test("hasAmmo (CPR's out-of-ammo check) sees the autofire value: 8 in mag, 6 per autofire passes; stock needs 10", () => {
  assert.equal(new Weapon({ magazine: 8, flags: W({ [FLAG.autofire]: 6 }) }).hasAmmo(AUTOFIRE()), true);
  assert.equal(new Weapon({ magazine: 8 }).hasAmmo(AUTOFIRE()), false);
});
await test("another module's amount (base 3) is left unchanged by roundsFor", async () => {
  const { roundsFor } = await import("../scripts/bulletspershot.js");
  const w = new Weapon({ flags: W({ [FLAG.single]: 2, [FLAG.autofire]: 6 }) });
  assert.equal(roundsFor(w, 3), 3);
  assert.equal(roundsFor(w, 0), 0);
});
await test("repeated prepareDerivedData: re-wrapped each time, exactly one layer, no growth", async () => {
  const w = new Weapon({ magazine: 30, flags: W({ [FLAG.autofire]: 6 }) });
  for (let i = 0; i < 5; i += 1) w.prepareDerivedData();
  assert.equal(w.bulletConsumption.__sanctumBullets, true);
  assert.equal(w.bulletConsumption.__sanctumOriginal.__sanctumBullets, undefined, "original is CPR's, not another wrap");
  assert.equal(await fire(w, AUTOFIRE()), 24);
});
await test("install() twice does not stack loadMixins wraps", async () => {
  const before = Base.prototype.loadMixins;
  install({ itemProto: Base.prototype, log: { warn() {} } });
  assert.equal(Base.prototype.loadMixins, before);
  const w = new Weapon({ magazine: 30, flags: W({ [FLAG.autofire]: 6 }) });
  assert.equal(w.bulletConsumption.__sanctumOriginal.__sanctumBullets, undefined);
  assert.equal(await fire(w, AUTOFIRE()), 24);
});
await test("stale wrapped method that outlives loadMixins: patching it again does not stack wraps", async () => {
  const w = new Weapon({ magazine: 30, flags: W({ [FLAG.autofire]: 6 }) });
  // CPR's loadMixins assigns nothing this time, so our stale wrapper stays on the item but loses its marker.
  const stale = w.bulletConsumption;
  const unmarked = function (...a) { return stale.apply(this, a); };
  unmarked.__sanctumOriginal = stale;
  w.bulletConsumption = unmarked;
  Base.prototype.loadMixins.call(Object.create(null)); // no-op sanity
  const realLoad = w.loadMixins;
  w.loadMixins = function () {};          // mixin assigns nothing
  w.prepareDerivedData = function () { this.loadMixins(); };
  // re-run install's existing-items pass, which calls patchItem
  install({ itemProto: Base.prototype, existingItems: [w], log: { warn() {} } });
  assert.equal(w.bulletConsumption.__sanctumBullets, true);
  assert.equal(w.bulletConsumption.__sanctumOriginal.__sanctumBullets, undefined, "skips the inner wrap");
  assert.equal(await fire(w, AUTOFIRE()), 24);
  w.loadMixins = realLoad;
});
await test("items that existed before install get wrapped (world load order)", async () => {
  handle.uninstall();
  const w = new Weapon({ magazine: 30, flags: W({ [FLAG.autofire]: 4 }) });
  assert.equal(w.bulletConsumption.__sanctumBullets, undefined);
  install({ itemProto: Base.prototype, existingItems: [w], log: { warn() {} } });
  assert.equal(await fire(w, AUTOFIRE()), 26);
});


// ---- the live 1.7.0 failure -----------------------------------------------------------------------
// Live evidence: flag saved on the actor's item, item.bulletConsumption NOT wrapped, Cyberskull (installed first) fine.
// 1.7.0 built the "existing items" list with Object.values(game.actors.tokens).flatMap((a) => Array.from(a.items)).
// game.actors.tokens can hold null entries, so that threw a TypeError before installRounds() ran; the catch
// swallowed it, loadMixins was never wrapped, and no item was ever wrapped.
await test("1.7.0 failure reproduced: the old item-collection expression throws on a null token actor", () => {
  const tokens = { a: null, b: { items: [] } };
  assert.throws(() => Object.values(tokens ?? {}).flatMap((a) => Array.from(a.items)), TypeError);
});
await test("collectExistingItems survives null / item-less token actors and collects world, actor and token items", () => {
  const w1 = new Weapon(), w2 = new Weapon(), w3 = new Weapon();
  const g = { items: { contents: [w1] }, actors: { contents: [{ items: [w2] }, null, {}], tokens: { x: null, y: undefined, z: { items: [w3] }, q: {} } } };
  assert.deepEqual(collectExistingItems(g), [w1, w2, w3]);
  assert.deepEqual(collectExistingItems({}), []);
  assert.deepEqual(collectExistingItems(null), []);
});
await test("REGRESSION (live path): world with null token entry -> install -> existing actor weapon is wrapped and autofire spends the flag value", async () => {
  const B = makeBase(); const Wp = makeWeapon(B);
  const live = new Wp({ magazine: 10, flags: W({ [FLAG.autofire]: 20 }) });
  const g = { items: { contents: [] }, actors: { contents: [{ items: [live] }], tokens: { gone: null } } };
  const h = install({ itemProto: B.prototype, existingItems: collectExistingItems(g), log: { warn() {} } });
  assert.equal(live.bulletConsumption.__sanctumBullets, true);
  assert.equal(live.hasAmmo(AUTOFIRE()), false, "Recluse's case: 20 per autofire attack but only 10 in the magazine -> CPR's check now uses 20");
  live.system.magazine.value = 30;
  assert.equal(await fire(live, AUTOFIRE()), 10, "30 - 20");
  h.uninstall();
});
await test("separate module copy: imported class is NOT the live items' class -> live prototype is found from the items and patched", async () => {
  const LiveBase = makeBase(), ImportedCopy = makeBase();   // two copies of CPRItem, as with a differently-resolved import URL
  const LiveWeapon = makeWeapon(LiveBase);
  const live = new LiveWeapon({ magazine: 30, flags: W({ [FLAG.autofire]: 6 }) });
  const h = install({ itemProto: ImportedCopy.prototype, existingItems: [live], log: { warn() {} } });
  assert.ok(h.protos.includes(LiveBase.prototype), "owner of loadMixins found via the live item");
  assert.ok(h.protos.includes(ImportedCopy.prototype));
  assert.equal(live.bulletConsumption.__sanctumBullets, true);
  live.prepareDerivedData(); live.prepareDerivedData();                    // CPR re-prepares on every update
  assert.equal(live.bulletConsumption.__sanctumBullets, true, "still wrapped after re-prepare (live prototype patched)");
  assert.equal(await fire(live, AUTOFIRE()), 24);
  const later = new LiveWeapon({ magazine: 30, flags: W({ [FLAG.autofire]: 5 }) });   // item created after install
  assert.equal(await fire(later, AUTOFIRE()), 25);
  h.uninstall();
});
await test("typed subclass chain / proxy-style dispatch: loadMixins owned by a parent several levels up is still found", async () => {
  const B = makeBase();
  class Mid extends B {}
  class WeaponLike extends makeWeapon(Mid) {}
  const live = new WeaponLike({ magazine: 30, flags: W({ [FLAG.autofire]: 7 }) });
  assert.deepEqual(findLoadMixinsOwners([live, null, 5, {}]), [B.prototype]);
  const h = install({ itemProto: undefined, existingItems: [live], log: { warn() {} } });
  assert.equal(await fire(live, AUTOFIRE()), 23);
  h.uninstall();
});
await test("a throwing existing item does not stop the others from being wrapped", () => {
  const B = makeBase(); const Wp = makeWeapon(B);
  const bad = new Wp({ flags: W({}) });
  Object.defineProperty(bad, "bulletConsumption", { get() { throw new Error("boom"); }, configurable: true });
  const ok = new Wp({ flags: W({ [FLAG.autofire]: 4 }) });
  const h = install({ itemProto: B.prototype, existingItems: [bad, ok], log: { warn() {} } });
  assert.equal(ok.bulletConsumption.__sanctumBullets, true);
  h.uninstall();
});
await test("install with no loadMixins anywhere fails loudly (so the glue can log it)", () => {
  assert.throws(() => install({ itemProto: {}, existingItems: [] }), /loadMixins not found/);
});

let failed = 0;
for (const [ok, name, err] of results) {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}`);
  if (!ok) { failed += 1; console.log(`      ${err?.stack?.split("\n").slice(0, 5).join(" | ")}`); }
}
console.log(`\nautofire regression: ${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
