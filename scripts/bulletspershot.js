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

/**
 * Rounds to spend, decided from the number CPR's own bulletConsumption returned for this roll
 * (10 = autofire / suppressive, 1 = everything else). No roll class names are used, so it does not
 * matter if the roll classes are renamed, minified or come from another copy of the module.
 * Anything else (another module changed the amount) is returned unchanged.
 */
export function roundsFor(item, base) {
  if ((base !== 1 && base !== 10) || !item?.getFlag) return base;
  const read = (key) => parseCount(item.getFlag(FLAG_SCOPE, key));
  if (base === 10) return read(FLAG.autofire) ?? base;
  const charged = !!item.getFlag(FLAG_SCOPE, "isTechWeapon") && !!item.getFlag(FLAG_SCOPE, "isCharged");
  return (charged ? read(FLAG.charged) : null) ?? read(FLAG.single) ?? base;
}

const WRAP_MARK = "__sanctumBullets";

// Every wrap remembers the CPR function it wraps. If a wrap is ever applied on top of another wrap
// (marker lost, double install), the inner wraps are skipped so CPR's own function is called exactly once.
function unwrap(fn) {
  while (fn && fn[WRAP_MARK] && typeof fn.__sanctumOriginal === "function") fn = fn.__sanctumOriginal;
  return fn;
}

function patchItem(item, log) {
  if (item?.type !== "weapon" || typeof item.bulletConsumption !== "function" || item.bulletConsumption[WRAP_MARK]) return;
  const orig = unwrap(item.bulletConsumption);
  const wrapped = function sanctumBulletConsumption(cprRoll, ...rest) {
    const base = orig.call(this, cprRoll, ...rest);
    try {
      return roundsFor(this, base);
    } catch (e) {
      log.warn?.("Sanctum Rounds Per Shot | using CPR's amount", e);
      return base;
    }
  };
  Object.defineProperty(wrapped, WRAP_MARK, { value: true });
  Object.defineProperty(wrapped, "__sanctumOriginal", { value: orig });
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
  if (!origLoad[WRAP_MARK]) {
    const wrappedLoad = function sanctumLoadMixins(...args) {
      const result = origLoad.apply(this, args);
      try { patchItem(this, log); } catch (e) { log.warn?.("Sanctum Rounds Per Shot | patch failed", e); }
      return result;
    };
    Object.defineProperty(wrappedLoad, WRAP_MARK, { value: true });
    itemProto.loadMixins = wrappedLoad;
  }
  for (const item of existingItems) patchItem(item, log);
  return {
    uninstall() { if (itemProto.loadMixins[WRAP_MARK]) itemProto.loadMixins = origLoad; },
  };
}
