// ============================================
// Sanctum - Foundry glue for cyberskull.js and bulletspershot.js
// (CPR 0.92.4 / Foundry v12)
// ============================================
import { FLAG_SCOPE, getElement, logError, LOG_PREFIX } from "./shared.js";
import { install as installCyberskull } from "./cyberskull.js";
import { install as installRounds, collectExistingItems, FLAG, parseCount } from "./bulletspershot.js";

const SYS = "cyberpunk-red-core";

// ---------------- Item sheet: rounds per shot ----------------

const ROWS = [
  { key: FLAG.single, label: "Rounds per Single Shot", hint: "1" },
  { key: FLAG.autofire, label: "Rounds per Autofire Attack", hint: "10" },
  { key: FLAG.charged, label: "Rounds per Charged Shot", hint: "same as single", techOnly: true },
];

export function injectRounds(app, html) {
  const item = app.item ?? app.document;
  if (!item || item.type !== "weapon" || !game.user.isGM) return false;
  const el = getElement(html) ?? getElement(app.element);
  if (!el) return false;
  if (el.querySelector(".sanctum-rounds-per-shot")) return true;
  // Anchor on CPR's own autofire multiplier input (not on translated text).
  const anchor = el.querySelector('input[name="system.fireModes.autoFire"]')?.closest("li");
  if (!anchor) return false;

  const isTech = !!item.getFlag(FLAG_SCOPE, "isTechWeapon");
  let after = anchor;
  for (const row of ROWS) {
    if (row.techOnly && !isTech) continue;
    const current = item.getFlag(FLAG_SCOPE, row.key);
    const li = document.createElement("li");
    li.className = "item flexrow sanctum-rounds-per-shot";
    li.innerHTML = `
      <div class="item flexrow setting-name text-nowrap">${row.label}</div>
      <div class="item flexrow setting-value text-nowrap item-end">
        <input type="number" min="1" step="1" data-sanctum-flag="${row.key}"
               placeholder="${row.hint}" value="${parseCount(current) ?? ""}"
               ${app.isEditable === false ? "disabled" : ""}/>
      </div>`;
    const input = li.querySelector("input");
    input.addEventListener("change", async (ev) => {
      ev.stopPropagation();
      try {
        const n = parseCount(input.value);
        if (n === null) await item.unsetFlag(FLAG_SCOPE, row.key);
        else await item.setFlag(FLAG_SCOPE, row.key, n);
      } catch (err) {
        logError(`save ${row.key}`, err, true);
      }
    });
    after.insertAdjacentElement("afterend", li);
    after = li;
  }
  return true;
}

function tryInjectRounds(app, html) {
  if (injectRounds(app, html)) return;
  setTimeout(() => injectRounds(app, getElement(app.element) ?? html), 100);
}

// ---------------- Install the CPR wraps ----------------

async function setup() {
  if (game.system.id !== SYS) return;
  if (globalThis._sanctumHeadshotRoundsInstalled) return;
  const route = (p) => foundry.utils.getRoute(`systems/${SYS}/modules/${p}`);
  try {
    // Each import is independent: one failing must not switch off the other feature.
    const [actorMod, chatMod, itemMod] = await Promise.allSettled([
      import(route("actor/cpr-actor.js")),
      import(route("chat/cpr-chat.js")),
      import(route("item/cpr-item.js")),
    ]);
    const CPRActor = actorMod.value?.default;
    const CPRChat = chatMod.value?.default;
    const CPRItem = itemMod.value?.default;
    for (const [name, r] of [["cpr-actor.js", actorMod], ["cpr-chat.js", chatMod], ["cpr-item.js", itemMod]]) {
      if (r.status === "rejected") console.warn(`${LOG_PREFIX} could not import CPR ${name}`, r.reason);
    }

    if (typeof CPRActor?.prototype?._applyDamage === "function" && typeof CPRChat?.RenderDamageApplicationCard === "function") {
      installCyberskull({
        actorProto: CPRActor.prototype,
        Chat: CPRChat,
        // The card says "Headshot Damage (x2):" whenever location is head; relabel it when it was not doubled.
        fixCardText: async (message) => {
          const from = game.i18n.localize("CPR.chat.damageApplication.damageDealtHeadshot");
          const to = game.i18n.localize("CPR.chat.damageApplication.damageDealt");
          if (message?.content?.includes(from)) await message.update({ content: message.content.replace(from, to) });
        },
      });
      console.log(`${LOG_PREFIX} Cyberskull active (CPR ${game.system.version})`);
    } else {
      console.error(`${LOG_PREFIX} CPR ${game.system.version} lacks _applyDamage / RenderDamageApplicationCard; Cyberskull is off.`);
    }

    // Rounds per shot is installed on its own so a problem here can never block, or be blocked by, Cyberskull.
    try {
      const handle = installRounds({
        // Patch what live items really use: the owner of loadMixins found on every existing item, plus the class
        // we imported and CONFIG.Item.documentClass (items created later).
        itemProto: CPRItem?.prototype,
        itemProtos: [CONFIG.Item?.documentClass?.prototype],
        existingItems: collectExistingItems(game),
      });
      console.log(`${LOG_PREFIX} Rounds per shot active (CPR ${game.system.version}, ${handle.protos.length} item prototype(s) patched)`);
    } catch (err) {
      logError("Rounds per shot setup (rounds per shot is off)", err, true);
    }
    globalThis._sanctumHeadshotRoundsInstalled = true;
  } catch (err) {
    logError("Cyberskull / rounds per shot setup", err);
  }
}

if (globalThis._sanctumRoundsHooks) for (const [name, id] of globalThis._sanctumRoundsHooks) Hooks.off(name, id);
globalThis._sanctumRoundsHooks = [
  ["renderItemSheet", Hooks.on("renderItemSheet", tryInjectRounds)],
  ["renderItemSheetV2", Hooks.on("renderItemSheetV2", tryInjectRounds)],
];

if (game.ready) setup();
else Hooks.once("ready", setup);
