// READ-ONLY. Paste into the F12 console AFTER installing the fixed version and reloading the world. Changes nothing.
(() => {
  const actors = [...game.actors, ...Object.values(game.actors.tokens ?? {})].filter((a) => a?.items);
  const out = [];
  for (const a of actors) for (const w of a.items) {
    if (w.type !== "weapon") continue;
    const f = w.flags?.world ?? {};
    const hasAny = f.bulletsAutofire != null || f.bulletsSingle != null || f.bulletsCharged != null;
    const wrapped = !!w.bulletConsumption?.__sanctumBullets;
    if (!hasAny && wrapped) continue; // only list weapons with a rounds setting, plus any weapon that is NOT wrapped
    out.push({
      actor: a.name, item: w.name,
      flagSingle: f.bulletsSingle, flagAutofire: f.bulletsAutofire, flagCharged: f.bulletsCharged,
      wrapped,
      loadMixinsWrapped: !!w.loadMixins?.__sanctumBullets,
      fireMode: a.getFlag("cyberpunk-red-core", `firetype-${w.id}`),
      magazine: w.system?.magazine?.value,
    });
  }
  console.table(out);
  const bad = out.filter((r) => !r.wrapped || !r.loadMixinsWrapped);
  console.log(bad.length ? "PROBLEM: some weapons are not wrapped:" : "OK: every weapon with a rounds setting is wrapped and loadMixins is patched.", bad);
  // Autofire spend preview using CPR's own rule (a roll that is an instance of CPRAutofireRoll returns 10 from CPR's method):
  const w = actors.flatMap((a) => [...a.items]).find((i) => i.type === "weapon" && i.flags?.world?.bulletsAutofire != null);
  if (w) {
    const fake = {}; // not an autofire roll: CPR returns 1, so this shows the single/charged amount
    console.log(`${w.name}: single/aimed spends`, w.bulletConsumption(fake), "| autofire attack will spend", w.flags.world.bulletsAutofire, "(magazine", w.system.magazine.value + ")");
    if (w.system.magazine.value < w.flags.world.bulletsAutofire) console.warn("Magazine is smaller than the autofire amount: CPR will warn 'out of bullets' and the magazine will go to 0.");
  }
  return out;
})()
