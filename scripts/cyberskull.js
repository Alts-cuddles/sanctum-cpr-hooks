// ============================================
// Sanctum - Cyberskull: no double damage on head shots
// ============================================
// CPR 0.92.4 doubles head damage with a hard-coded `2 * (damage - armorSP)` inside
// CPRActor._applyDamage (location === "head"). There is no argument or setting to turn it
// off, so when the target has an installed Cyberskull this wraps _applyDamage and
// CPRChat.RenderDamageApplicationCard and makes CPR's own hit land with a x1 multiplier:
//
//   1. CPR runs unchanged (head SP, half-armor, ablation, crit bonus, damage reduction,
//      non-lethal rules, shields). Its HP write (`this.update({hp})`) is held back for this
//      one actor for the duration of the call.
//   2. CPR then posts the damage card. That card carries everything CPR worked out
//      (rawDamageDealt = 2 * (damage - SP), totalDamageDealt, totalDamageReduction,
//      damageLethal), so the x1 result is recomputed from it exactly and the single HP write
//      and the card are issued with the corrected numbers.
//
// Nothing here reads armor or arguments, so it chains with any other _applyDamage wrap
// (Sanctum Armor Changes, Tech/Power crit) in either load order.
// Deps are passed in so the same code runs in Foundry and in the Node tests.

const HP_PATH = "system.derivedStats.hp.value";

/** Lowercase, alphanumeric-only key: "Cyber Skull", "cyber-skull" and "Cyberskull" all match. */
export function normalizeName(s) {
  return String(s ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "");
}

export function isCyberskullName(name) {
  return normalizeName(name).includes("cyberskull");
}

function isInstalled(item) {
  const sys = item?.system;
  // isInstalledInActor follows nested installs (e.g. a skull installed in a cyberware parent).
  const nested = sys?.isInstalledInActor;
  if (typeof nested === "boolean") return nested;
  return sys?.isInstalled === true;
}

/** True when the actor has an installed cyberware item with "cyberskull" in its name. */
export function hasCyberskull(actor) {
  const list = actor?.itemTypes?.cyberware
    ?? Array.from(actor?.items ?? []).filter((i) => i.type === "cyberware");
  return list.some((i) => isCyberskullName(i.name) && isInstalled(i));
}

/**
 * Recompute CPR's damage card numbers for an x1 head hit.
 * Mirrors the tail of CPR's _applyDamage after `rawDamageDealt = 2 * (damage - armorSPRef)`.
 * @returns {object|null} corrected { rawDamageDealt, totalDamageDealt, hpReduction, newHp } or null if
 *   the card is not a head hit that got through armor.
 */
export function undoHeadshotDouble(card, currentHp) {
  if (!card || card.location !== "head") return null;
  const raw = Number(card.rawDamageDealt);
  if (!(raw > 0)) return null; // armor stopped it: nothing was doubled
  const rawDamageDealt = raw / 2; // raw is exactly 2 * (damage - SP)
  const totalDamageDealt = Number(card.totalDamageDealt) - rawDamageDealt;
  let hpReduction = Math.max(totalDamageDealt - (Number(card.totalDamageReduction) || 0), 0);
  // Same non-lethal rule CPR uses.
  if (hpReduction >= currentHp && !card.damageLethal) {
    hpReduction = currentHp - 1;
    if (currentHp <= 0) hpReduction = 0;
  }
  return { rawDamageDealt, totalDamageDealt, hpReduction, newHp: currentHp - hpReduction };
}

/**
 * @param {object} deps
 * @param {object} deps.actorProto  CPRActor.prototype
 * @param {object} deps.Chat        CPRChat (static RenderDamageApplicationCard)
 * @param {function} [deps.fixCardText] (message) => void; relabels the "Headshot Damage (x2)" line
 * @param {object} [deps.log]
 */
export function install({ actorProto, Chat, fixCardText, log = console }) {
  const holds = new Map(); // actor -> { held, pending, realUpdate }

  const origCard = Chat.RenderDamageApplicationCard;
  Chat.RenderDamageApplicationCard = function sanctumSkullCard(data, ...rest) {
    const hold = data?.actor ? holds.get(data.actor) : null;
    if (!hold || hold.done) return origCard.call(this, data, ...rest);
    hold.done = true;
    const run = async () => {
      let out = data;
      let corrected = null;
      try {
        const held = hold.held;
        hold.held = null;
        const currentHp = Number(data.actor.system?.derivedStats?.hp?.value);
        corrected = held && Number.isFinite(currentHp) ? undoHeadshotDouble(data, currentHp) : null;
        if (held) {
          const payload = corrected ? { ...held.data, [HP_PATH]: corrected.newHp } : held.data;
          await hold.realUpdate.call(data.actor, payload, ...held.rest);
        }
        if (corrected) {
          out = { ...data, rawDamageDealt: corrected.rawDamageDealt, totalDamageDealt: corrected.totalDamageDealt, hpReduction: corrected.hpReduction };
        }
      } catch (e) {
        log.error?.("Sanctum Cyberskull | could not correct the damage card; CPR's numbers stand", e);
        out = data;
      }
      const message = await origCard.call(this, out, ...rest);
      if (corrected) {
        try { await fixCardText?.(message); } catch (e) { log.warn?.("Sanctum Cyberskull | card label", e); }
      }
      return message;
    };
    hold.pending = run();
    return hold.pending;
  };

  const origApply = actorProto._applyDamage;
  actorProto._applyDamage = async function sanctumSkullApplyDamage(damage, bonusDamage, location, ...rest) {
    let skull = false;
    try { skull = location === "head" && hasCyberskull(this); } catch (e) { log.warn?.("Sanctum Cyberskull | lookup failed", e); }
    if (!skull || holds.has(this)) return origApply.call(this, damage, bonusDamage, location, ...rest);

    // Hold back this actor's HP write until CPR's damage card shows what the hit was.
    const hadOwn = Object.prototype.hasOwnProperty.call(this, "update");
    const ownUpdate = this.update;
    const hold = { held: null, pending: null, done: false, realUpdate: ownUpdate };
    const actor = this;
    this.update = function sanctumSkullUpdate(data, ...more) {
      const keys = Object.keys(data ?? {});
      if (!hold.done && !hold.held && keys.length === 1 && keys[0] === HP_PATH) {
        hold.held = { data, rest: more };
        return Promise.resolve(actor);
      }
      return ownUpdate.call(this, data, ...more);
    };
    holds.set(this, hold);
    try {
      return await origApply.call(this, damage, bonusDamage, location, ...rest);
    } finally {
      try {
        await hold.pending;
        if (hold.held) { // CPR never posted a card: do not lose the HP change
          const h = hold.held;
          hold.held = null;
          await ownUpdate.call(this, h.data, ...h.rest);
        }
      } catch (e) {
        log.error?.("Sanctum Cyberskull | could not finish the HP update", e);
      } finally {
        hold.done = true;
        holds.delete(this);
        if (hadOwn) this.update = ownUpdate;
        else delete this.update;
      }
    }
  };

  return {
    holds,
    uninstall() {
      Chat.RenderDamageApplicationCard = origCard;
      actorProto._applyDamage = origApply;
    },
  };
}
