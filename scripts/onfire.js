import { FLAG_SCOPE, logError } from "./shared.js";

// ============================================
// Sanctum - On Fire Damage (End of Turn Only)
// The user who applied the On Fire effect owns the tick (like the Speedware
// dodge tracker). If that user is offline, or the effect has no owner flag
// (applied before 1.7.2), the active GM handles it.
// Ignores backward rounds
// ============================================

console.log("%cSanctum On Fire | Loading", "color: #ff6b00; font-weight: bold");

(() => {
  if (globalThis.sanctumOnFireRegistered) return;
  globalThis.sanctumOnFireRegistered = true;

  if (globalThis.sanctumOnFireHook) {
    Hooks.off("updateCombat", globalThis.sanctumOnFireHook);
  }
  if (globalThis.sanctumOnFireCreateHook) {
    Hooks.off("preCreateActiveEffect", globalThis.sanctumOnFireCreateHook);
  }

  globalThis.sanctumLastCombatantId = null;
  globalThis.sanctumLastRound = null;

  const FIRE_EFFECTS = {
    "On Fire (Mild)": 2,
    "On Fire (Strong)": 4,
    "On Fire (Deadly)": 6
  };
  const OWNER_FLAG = "onFireOwnerId";

  // Ticks this client already handled (same client, same end-of-turn).
  const handledTicks = new Set();

  function fireIntensity(effect) {
    if (!effect) return null;
    const name = String(effect.name ?? "").toLowerCase();
    for (const key of Object.keys(FIRE_EFFECTS)) {
      if (name === key.toLowerCase()) return key;
    }
    return null;
  }

  // preCreateActiveEffect only runs on the client creating the effect, so
  // game.user is the user applying it.
  globalThis.sanctumOnFireCreateHook = Hooks.on("preCreateActiveEffect", (effect) => {
    try {
      if (!fireIntensity(effect)) return;
      effect.updateSource({ [`flags.${FLAG_SCOPE}.${OWNER_FLAG}`]: game.user.id });
    } catch (err) {
      logError("On Fire owner stamp", err);
    }
  });

  function activeGMId() {
    return game.users?.activeGM?.id ?? null;
  }

  /** The one user who runs this tick: the applier if online, else the active GM. */
  function tickOwnerId(effect) {
    const applierId = effect?.getFlag?.(FLAG_SCOPE, OWNER_FLAG) ?? effect?.flags?.[FLAG_SCOPE]?.[OWNER_FLAG];
    if (applierId && game.users?.get(applierId)?.active) return applierId;
    return activeGMId();
  }

  globalThis.sanctumOnFireHook = async (combat, changed) => {
    if (!("turn" in changed) && !("round" in changed)) return;

    const currentRound = combat.round ?? 0;
    const currentCombatantId = combat.combatant?.id ?? null;

    if (globalThis.sanctumLastRound !== null && currentRound < globalThis.sanctumLastRound) {
      globalThis.sanctumLastRound = currentRound;
      globalThis.sanctumLastCombatantId = currentCombatantId;
      return;
    }

    const finishedId = globalThis.sanctumLastCombatantId;

    globalThis.sanctumLastCombatantId = currentCombatantId;
    globalThis.sanctumLastRound = currentRound;

    if (!finishedId) return;
    if (finishedId === currentCombatantId) return;

    const combatant = combat.combatants.get(finishedId);
    if (!combatant?.token) return;

    const token = combatant.token.object ?? canvas.tokens.get(combatant.token.id);
    if (!token?.actor) return;

    const actor = token.actor;

    // First matching intensity, in Mild / Strong / Deadly order (as before).
    let damage = 0;
    let intensity = null;
    let fireEffect = null;

    for (const [name, dmg] of Object.entries(FIRE_EFFECTS)) {
      const effect = actor.effects.find((e) =>
        !e.disabled && String(e.name ?? "").toLowerCase() === name.toLowerCase()
      );
      if (effect) {
        damage = dmg;
        intensity = name;
        fireEffect = effect;
        break;
      }
    }

    if (!damage) return;

    const ownerId = tickOwnerId(fireEffect);
    if (!ownerId || ownerId !== game.user.id) return;

    const tickKey = `${combat.id}-${finishedId}-${currentRound}`;
    if (handledTicks.has(tickKey)) return;
    handledTicks.add(tickKey);

    const hpPath = "system.derivedStats.hp.value";
    const currentHP = foundry.utils.getProperty(actor, hpPath) ?? 0;
    const newHP = Math.max(0, currentHP - damage);

    try {
      await actor.update({ [hpPath]: newHP });
    } catch (err) {
      logError("On Fire HP update", err);
      return;
    }

    ChatMessage.create({
      type: "base",
      style: 0,
      whisper: [],
      flavor: "",
      speaker: {
        scene: null,
        actor: actor.id,
        token: null,
        alias: token.name
      },
      content: `
        <div class="cpr-block" style="padding:10px;background-color:#3a1500;border:1px solid #ff6b00;">
          <b><i class="fas fa-fire" style="color:#ff6b00;"></i> ${token.name} is burning!</b><br>
          <b>${intensity}</b> → <b>${damage}</b> damage direct to HP
        </div>
      `
    }, { chatBubble: false });
  };

  Hooks.on("updateCombat", globalThis.sanctumOnFireHook);

  if (game.combat?.combatant) {
    globalThis.sanctumLastCombatantId = game.combat.combatant.id;
    globalThis.sanctumLastRound = game.combat.round ?? 0;
  }

  Hooks.on("combatStart", (combat) => {
    globalThis.sanctumLastCombatantId = combat.combatant?.id ?? null;
    globalThis.sanctumLastRound = combat.round ?? 0;
  });

  console.log("%cSanctum On Fire | Ready (applier owns the tick, active GM fallback)", "color: #ff6b00; font-weight: bold");
})();
