// ============================================
// Sanctum - Rounds spent per shot (single, autofire, Tech charged)
// ============================================
// CPR 0.92.4 spends ammo through one method, `item.bulletConsumption(cprRoll)` (Loadable mixin):
// 10 for CPRAutofireRoll / CPRSuppressiveFireRoll, 1 for everything else. Both
// `item.dischargeItem()` (the real magazine decrement when the attack roll is confirmed) and
// `item.hasAmmo()` (the "not enough bullets" check when the attack roll is built) call it, so
// replacing only that number keeps CPR's whole ammo flow, including its out-of-ammo check.
//
// The mixin methods are assigned onto each item instance every time the item prepares its data
// (CPRItem.prepareDerivedData -> loadMixins), so the wrap goes on CPRItem.prototype.loadMixins and
// re-wraps the fresh instance method each time. Items that already exist at install are wrapped too.
//
// Per-weapon item flags (scope "world", like isTechWeapon / isCharged):
//   bulletsSingle   rounds per single / aimed shot      (empty = CPR: 1)
//   bulletsAutofire rounds per autofire attack          (empty = CPR: 10)
//   bulletsCharged  rounds per Tech & Power charged shot (empty = same as a single shot)
// Suppressive fire uses the same autofire amount (bulletsAutofire, empty = CPR: 10).

export const FLAG_SCOPE = "world";
export const FLAG = { single: "bulletsSingle", autofire: "bulletsAutofire", charged: "bulletsCharged" };

/** A whole number >= 1, or null (empty / invalid means "use CPR's number"). */
export function parseCount(value) {
  if (value === undefined || value === null || value === "") return null;
  const n = Math.floor(Number(value));
  return Number.isFinite(n) && n >= 1 ? n : null;
}

/** "autofire" | "suppressive" | "single" from the roll's class chain (works with CPR's real classes and test stubs). */
export function rollKind(cprRoll) {
  const names = [];
  for (let p = cprRoll ? Object.getPrototypeOf(cprRoll) : null; p && p !== Object.prototype; p = Object.getPrototypeOf(p)) {
    if (p.constructor?.name) names.push(p.constructor.name);
  }
  if (names.includes("CPRSuppressiveFireRoll")) return "suppressive";
  if (names.includes("CPRAutofireRoll")) return "autofire";
  return "single";
}

/** Rounds to spend for this roll, or null to let CPR decide. */
export function bulletsFor(item, cprRoll) {
  if (!item?.getFlag) return null;
  const read = (key) => parseCount(item.getFlag(FLAG_SCOPE, key));
  switch (rollKind(cprRoll)) {
    case "autofire":
    case "suppressive":
      return read(FLAG.autofire);
    default: {
      const charged = !!item.getFlag(FLAG_SCOPE, "isTechWeapon") && !!item.getFlag(FLAG_SCOPE, "isCharged");
      return (charged ? read(FLAG.charged) : null) ?? read(FLAG.single);
    }
  }
}

function patchItem(item, log) {
  if (item?.type !== "weapon" || typeof item.bulletConsumption !== "function" || item.bulletConsumption.__sanctumBullets) return;
  const orig = item.bulletConsumption;
  const wrapped = function sanctumBulletConsumption(cprRoll, ...rest) {
    try {
      const n = bulletsFor(item, cprRoll);
      if (n !== null) return n;
    } catch (e) {
      log.warn?.("Sanctum Rounds Per Shot | using CPR's amount", e);
    }
    return orig.call(this, cprRoll, ...rest);
  };
  wrapped.__sanctumBullets = true;
  item.bulletConsumption = wrapped;
}

/**
 * @param {object} deps
 * @param {object} deps.itemProto  CPRItem.prototype (has loadMixins)
 * @param {Iterable} [deps.existingItems] every item already prepared (world items + actor items)
 */
export function install({ itemProto, existingItems = [], log = console }) {
  const origLoad = itemProto.loadMixins;
  if (typeof origLoad !== "function") throw new Error("CPRItem.loadMixins not found");
  itemProto.loadMixins = function sanctumLoadMixins(...args) {
    const result = origLoad.apply(this, args);
    try { patchItem(this, log); } catch (e) { log.warn?.("Sanctum Rounds Per Shot | patch failed", e); }
    return result;
  };
  for (const item of existingItems) patchItem(item, log);
  return {
    uninstall() { itemProto.loadMixins = origLoad; },
  };
}
