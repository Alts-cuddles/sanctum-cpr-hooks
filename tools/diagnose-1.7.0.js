// READ-ONLY. Paste into the F12 console on the live world (works on 1.7.0 and later). Changes nothing.
(async () => {
  const live = (a) => a && a.items;
  const tokenEntries = Object.values(game.actors.tokens ?? {});
  const items = [
    ...game.items,
    ...game.actors.filter(live).flatMap((a) => [...a.items]),
    ...tokenEntries.filter(live).flatMap((a) => [...a.items]),
  ];
  const weapons = items.filter((i) => i.type === "weapon");
  const w = weapons.find((i) => i.flags?.world?.bulletsAutofire != null) ?? weapons[0];
  const report = {
    sanctumHooksVersion: game.modules.get("sanctum-cpr-hooks")?.version,
    cprVersion: game.system.version,
    roundsInstalledFlag: globalThis._sanctumHeadshotRoundsInstalled ?? "(not set)",
    tokenActorEntries: tokenEntries.length,
    tokenEntriesNullOrNoItems: tokenEntries.filter((a) => !live(a)).length,
  };
  // The 1.7.0 setup code collected items with exactly this expression:
  try { Object.values(game.actors.tokens ?? {}).flatMap((a) => Array.from(a.items)); report.old170ItemCollection = "ok"; }
  catch (e) { report.old170ItemCollection = `THROWS: ${e.message}`; }
  console.log("Sanctum rounds diagnosis:", report);
  if (!w) return console.warn("No weapon item found.");
  const chain = [];
  for (let p = Object.getPrototypeOf(w); p && p !== Object.prototype; p = Object.getPrototypeOf(p)) {
    const own = Object.prototype.hasOwnProperty.call(p, "loadMixins");
    chain.push({
      proto: p.constructor?.name, ownsLoadMixins: own,
      loadMixinsWrappedBySanctum: own ? !!p.loadMixins.__sanctumBullets : "",
      loadMixinsSrc: own ? String(p.loadMixins).slice(0, 80).replace(/\s+/g, " ") : "",
    });
  }
  console.log(`Item: ${w.parent?.name} / ${w.name}  constructor=${w.constructor?.name}  flags.world=`, w.flags?.world);
  console.table(chain);
  console.log("item.bulletConsumption wrapped (__sanctumBullets):", !!w.bulletConsumption?.__sanctumBullets);
  console.log("bulletConsumption source:", String(w.bulletConsumption).slice(0, 200));
  const docProto = CONFIG.Item.documentClass?.prototype;
  console.log("CONFIG.Item.documentClass.prototype.loadMixins === live item's loadMixins:", docProto?.loadMixins === w.loadMixins,
    "| documentClass.prototype wrapped:", !!docProto?.loadMixins?.__sanctumBullets);
  try {
    const mod = await import(foundry.utils.getRoute("systems/cyberpunk-red-core/modules/item/cpr-item.js"));
    const imported = mod.default?.prototype;
    console.log("Imported cpr-item.js prototype is in the live item's chain:", imported ? imported.isPrototypeOf(w) : "(no default export)",
      "| imported loadMixins wrapped:", !!imported?.loadMixins?.__sanctumBullets);
  } catch (e) { console.warn("import of cpr-item.js failed:", e.message); }
  return report;
})()
