// Node simulation of CPR 0.92.4's ammo spend with Rounds-per-shot installed.
// bulletConsumption / hasAmmo (Loadable mixin) and dischargeItem (Attackable mixin) are extracted verbatim
// from the 0.92.4 source and attached the way CPRItem.loadMixins does it (onto each instance, on every prepare).
import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import { install, roundsFor, parseCount, FLAG } from "../scripts/bulletspershot.js";

const CPR_SRC = process.env.CPR_SRC || "/workspace/cpr-study/fvtt-cpr-core-v0.92.4/src/modules";
function extract(src, signature) {
  const start = src.indexOf(signature);
  if (start < 0) throw new Error(`not found: ${signature}`);
  const re = /\)\s*\{/g; re.lastIndex = start;
  const m = re.exec(src);
  let i = m.index + m[0].length - 1, depth = 0;
  for (; i < src.length; i += 1) { if (src[i] === "{") depth += 1; else if (src[i] === "}") { depth -= 1; if (depth === 0) break; } }
  return src.slice(start, i + 1) + ";";
}
const loadableSrc = fs.readFileSync(path.join(CPR_SRC, "item/mixins/cpr-loadable.js"), "utf8");
const attackableSrc = fs.readFileSync(path.join(CPR_SRC, "item/mixins/cpr-attackable.js"), "utf8");
const itemSrc = fs.readFileSync(path.join(CPR_SRC, "item/cpr-item.js"), "utf8");
const bulletSrc = extract(loadableSrc, "this.bulletConsumption = function bulletConsumption(");
const hasAmmoSrc = extract(loadableSrc, "this.hasAmmo = function hasAmmo(");
const dischargeSrc = extract(attackableSrc, "this.dischargeItem = function dischargeItem(");
// CPR 0.93 (CPR_SRC=<0.93 src/modules>): dischargeItem spends through setWeaponAmmo (Math.clamp + item.update).
const setAmmoSrc = loadableSrc.includes("this.setWeaponAmmo = function setWeaponAmmo(") ? extract(loadableSrc, "this.setWeaponAmmo = function setWeaponAmmo(") : "";
Math.clamp ??= (n, min, max) => Math.min(Math.max(n, min), max); // Foundry's Math.clamp
assert.match(bulletSrc, /bulletCount = 10/, "CPR autofire = 10");
// confirmRoll is where CPR spends ammo: it must still call dischargeItem for ranged attack rolls
assert.match(itemSrc, /if \(cprItemData\.isRanged\) \{\s*this\.dischargeItem\(localCprRoll\);/, "confirmRoll -> dischargeItem");
assert.match(itemSrc, /prepareDerivedData\(\) \{\s*super\.prepareDerivedData\(\);\s*this\.loadMixins\(\);/, "prepareDerivedData -> loadMixins");

class CPRRoll {}
class CPRAttackRoll extends CPRRoll {}
class CPRAimedAttackRoll extends CPRAttackRoll {}
class CPRAutofireRoll extends CPRAttackRoll {}
class CPRSuppressiveFireRoll extends CPRAttackRoll {}
class CPRDamageRoll extends CPRRoll {}
const CPRRolls = { CPRAutofireRoll, CPRSuppressiveFireRoll };
const LOGGER = { debug() {} };

const attach = new Function("CPRRolls", "LOGGER", `return function loadMixins() { ${bulletSrc}\n${hasAmmoSrc}\n${dischargeSrc}\n${setAmmoSrc} };`)(CPRRolls, LOGGER);

class StubItem {
  constructor({ type = "weapon", magazine = 12, flags = {} } = {}) {
    this.type = type; this.flags = flags; this.system = { magazine: { value: magazine, max: 30 } };
    this.id = `i${Math.random()}`;
    this.actor = { updateEmbeddedDocuments: async (_t, list) => { this.lastUpdate = list; } };
    this.prepareDerivedData();
  }
  prepareDerivedData() { this.loadMixins(); }
  getMagazineCapacity() { return this.system.magazine.max; }
  async update(data) { if ("system.magazine.value" in data) this.system.magazine.value = data["system.magazine.value"]; return this; }
  loadMixins() { attach.call(this); }
  getFlag(s, k) { return this.flags[s]?.[k]; }
  setFlag(s, k, v) { (this.flags[s] ??= {})[k] = v; }
}
const W = (extra = {}) => ({ world: extra });

const results = [];
async function test(name, fn) { try { await fn(); results.push([true, name]); } catch (e) { results.push([false, name, e]); if (process.env.DEBUG) console.error(e); } }

// existing items built BEFORE install (as at world load), plus install
const preExisting = new StubItem({ flags: W({ [FLAG.single]: 3 }) });
const handle = install({ itemProto: StubItem.prototype, existingItems: [preExisting], log: { warn() {} } });
const mk = (flags, magazine = 12, type = "weapon") => new StubItem({ flags: W(flags), magazine, type });

await test("stock CPR numbers with no flags: single 1, aimed 1, autofire 10, suppressive 10", () => {
  const w = mk({});
  assert.equal(w.bulletConsumption(new CPRAttackRoll()), 1);
  assert.equal(w.bulletConsumption(new CPRAimedAttackRoll()), 1);
  assert.equal(w.bulletConsumption(new CPRAutofireRoll()), 10);
  assert.equal(w.bulletConsumption(new CPRSuppressiveFireRoll()), 10);
});
await test("items that existed before install are wrapped too", () => {
  assert.equal(preExisting.bulletConsumption(new CPRAttackRoll()), 3);
});
await test("single shot: 3 per shot is spent from the magazine and checked by hasAmmo", async () => {
  const w = mk({ [FLAG.single]: 3 }, 7);
  assert.equal(w.hasAmmo(new CPRAttackRoll()), true);
  await w.dischargeItem(new CPRAttackRoll());
  assert.equal(w.system.magazine.value, 4);
  await w.dischargeItem(new CPRAimedAttackRoll());
  assert.equal(w.system.magazine.value, 1);
  assert.equal(w.hasAmmo(new CPRAttackRoll()), false, "1 round left, needs 3 -> CPR's out-of-ammo check fails");
});
await test("hasAmmo boundary: exactly enough passes, one short fails", () => {
  assert.equal(mk({ [FLAG.single]: 4 }, 4).hasAmmo(new CPRAttackRoll()), true);
  assert.equal(mk({ [FLAG.single]: 4 }, 3).hasAmmo(new CPRAttackRoll()), false);
});
await test("autofire: 6 per attack replaces CPR's 10 for both the check and the spend", async () => {
  const w = mk({ [FLAG.autofire]: 6 }, 8);
  assert.equal(w.hasAmmo(new CPRAutofireRoll()), true);
  await w.dischargeItem(new CPRAutofireRoll());
  assert.equal(w.system.magazine.value, 2);
  assert.equal(w.hasAmmo(new CPRAutofireRoll()), false);
  assert.equal(mk({}, 8).hasAmmo(new CPRAutofireRoll()), false, "stock CPR needs 10");
});
await test("autofire flag does not touch single shots and vice versa", () => {
  const a = mk({ [FLAG.autofire]: 6 });
  assert.equal(a.bulletConsumption(new CPRAttackRoll()), 1);
  const s = mk({ [FLAG.single]: 2 });
  assert.equal(s.bulletConsumption(new CPRAutofireRoll()), 10);
});
await test("suppressive fire follows the autofire value (4), and is CPR's 10 when that is empty", () => {
  const w = mk({ [FLAG.autofire]: 4, [FLAG.single]: 2 });
  assert.equal(w.bulletConsumption(new CPRSuppressiveFireRoll()), 4);
  assert.equal(mk({ [FLAG.single]: 2 }).bulletConsumption(new CPRSuppressiveFireRoll()), 10);
});
await test("suppressive fire: autofire amount used by hasAmmo and dischargeItem", async () => {
  const w = mk({ [FLAG.autofire]: 6 }, 8);
  assert.equal(w.hasAmmo(new CPRSuppressiveFireRoll()), true);
  await w.dischargeItem(new CPRSuppressiveFireRoll());
  assert.equal(w.system.magazine.value, 2);
  assert.equal(w.hasAmmo(new CPRSuppressiveFireRoll()), false);
});
await test("charged (Tech + Charged on): uses the charged amount; falls back to single; autofire ignores it", () => {
  const w = mk({ isTechWeapon: true, isCharged: true, [FLAG.charged]: 5, [FLAG.single]: 2, [FLAG.autofire]: 7 });
  assert.equal(w.bulletConsumption(new CPRAttackRoll()), 5);
  assert.equal(w.bulletConsumption(new CPRAimedAttackRoll()), 5);
  assert.equal(w.bulletConsumption(new CPRAutofireRoll()), 7);
  const fb = mk({ isTechWeapon: true, isCharged: true, [FLAG.single]: 2 });
  assert.equal(fb.bulletConsumption(new CPRAttackRoll()), 2, "no charged amount -> single amount");
  const none = mk({ isTechWeapon: true, isCharged: true });
  assert.equal(none.bulletConsumption(new CPRAttackRoll()), 1, "nothing set -> CPR's 1");
});
await test("charged amount only when actually charged on a Tech weapon", () => {
  const notCharged = mk({ isTechWeapon: true, [FLAG.charged]: 5, [FLAG.single]: 2 });
  assert.equal(notCharged.bulletConsumption(new CPRAttackRoll()), 2);
  const notTech = mk({ isCharged: true, [FLAG.charged]: 5, [FLAG.single]: 2 });
  assert.equal(notTech.bulletConsumption(new CPRAttackRoll()), 2);
});
await test("charged shot is spent and checked like any other (3 per charged shot, 5 in the mag)", async () => {
  const w = mk({ isTechWeapon: true, isCharged: true, [FLAG.charged]: 3 }, 5);
  assert.equal(w.hasAmmo(new CPRAttackRoll()), true);
  await w.dischargeItem(new CPRAttackRoll());
  assert.equal(w.system.magazine.value, 2);
  assert.equal(w.hasAmmo(new CPRAttackRoll()), false);
});
await test("invalid values are ignored (0, negative, text, empty); decimals floor", () => {
  for (const bad of [0, -2, "abc", "", null, undefined, NaN]) assert.equal(parseCount(bad), null, String(bad));
  assert.equal(parseCount("4"), 4); assert.equal(parseCount(2.9), 2);
  assert.equal(mk({ [FLAG.single]: 0 }).bulletConsumption(new CPRAttackRoll()), 1);
  assert.equal(mk({ [FLAG.autofire]: "x" }).bulletConsumption(new CPRAutofireRoll()), 10);
});
await test("re-preparing the item (CPR does this on every update) neither double-wraps nor loses the wrap", () => {
  const w = mk({ [FLAG.single]: 3 });
  let calls = 0;
  const first = w.bulletConsumption;
  w.prepareDerivedData(); w.prepareDerivedData();
  assert.notEqual(w.bulletConsumption, first, "CPR re-assigned a fresh method");
  assert.equal(w.bulletConsumption.__sanctumBullets, true);
  assert.equal(w.bulletConsumption(new CPRAttackRoll()), 3);
  void calls;
});
await test("flag edits take effect immediately (read live, no cache)", () => {
  const w = mk({});
  assert.equal(w.bulletConsumption(new CPRAttackRoll()), 1);
  w.setFlag("world", FLAG.single, 4); assert.equal(w.bulletConsumption(new CPRAttackRoll()), 4);
  w.setFlag("world", FLAG.single, undefined); assert.equal(w.bulletConsumption(new CPRAttackRoll()), 1);
});
await test("only weapons are wrapped (item upgrades, ammo, etc. stay stock)", () => {
  const up = mk({ [FLAG.single]: 9 }, 12, "itemUpgrade");
  assert.equal(up.bulletConsumption.__sanctumBullets, undefined);
  assert.equal(up.bulletConsumption(new CPRAttackRoll()), 1);
});
await test("a throwing flag read falls back to CPR's number", () => {
  const w = mk({});
  w.getFlag = () => { throw new Error("nope"); };
  assert.equal(w.bulletConsumption(new CPRAutofireRoll()), 10);
});
await test("discharge never goes below 0 (CPR's own clamp)", async () => {
  const w = mk({ [FLAG.single]: 5 }, 2);
  await w.dischargeItem(new CPRAttackRoll());
  assert.equal(w.system.magazine.value, 0);
});
await test("roundsFor helper: base 10 -> autofire flag, base 1 -> charged/single, other bases unchanged", () => {
  const it = (flags) => ({ getFlag: (s, k) => ({ world: flags })[s]?.[k] });
  assert.equal(roundsFor(it({ bulletsAutofire: 4 }), 10), 4);
  assert.equal(roundsFor(it({}), 10), 10);
  assert.equal(roundsFor(it({ bulletsSingle: 2 }), 1), 2);
  assert.equal(roundsFor(it({ isTechWeapon: true, isCharged: true, bulletsCharged: 5, bulletsSingle: 2 }), 1), 5);
  assert.equal(roundsFor(it({ bulletsAutofire: 4 }), 3), 3, "another module's amount is left alone");
  assert.equal(roundsFor({}, 10), 10);
});
await test("uninstall restores CPR's loadMixins", () => {
  handle.uninstall();
  const w = new StubItem({ flags: W({ [FLAG.single]: 3 }) });
  assert.equal(w.bulletConsumption(new CPRAttackRoll()), 1);
});

let failed = 0;
for (const [ok, name, err] of results) {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}`);
  if (!ok) { failed += 1; console.log(`      ${err?.message?.split("\n").slice(0, 4).join(" | ")}`); }
}
console.log(`\nrounds: ${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
