// Item-sheet block for rounds per shot, with a tiny fake DOM and Foundry stubs.
import assert from "node:assert/strict";

globalThis.Hooks = { on: () => 1, once: () => {}, off: () => {} };
globalThis.game = { ready: false, system: { id: "cyberpunk-red-core" }, user: { isGM: true } };
globalThis.HTMLElement = class {};
globalThis.document = {
  createElement() {
    const el = { className: "", _html: "", inserted: null, listeners: {}, children: [] };
    Object.defineProperty(el, "innerHTML", { set(v) { el._html = v; }, get() { return el._html; } });
    el.querySelector = (sel) => {
      if (sel !== "input") return null;
      const m = /data-sanctum-flag="([^"]+)"[^>]*value="([^"]*)"/s.exec(el._html);
      const input = { dataset: { sanctumFlag: m[1] }, value: m[2], disabled: /disabled/.test(el._html),
        addEventListener: (ev, fn) => { input.fire = (v) => { input.value = v; return fn({ stopPropagation() {} }); }; } };
      el._input = input; return input;
    };
    return el;
  },
};
const { injectRounds } = await import("../scripts/headshot-and-rounds.js");

function sheet({ tech = false, flags = {}, hasAnchor = true } = {}) {
  const inserted = [];
  const li = { insertAdjacentElement: (_w, n) => { inserted.push(n); li.next = n; n.insertAdjacentElement = li.insertAdjacentElement; } };
  const root = new HTMLElement();
  root.querySelector = (sel) => {
    if (sel === ".sanctum-rounds-per-shot") return inserted[0] ?? null;
    if (sel.includes("system.fireModes.autoFire")) return hasAnchor ? { closest: () => li } : null;
    return null;
  };
  const f = { ...(tech ? { isTechWeapon: true } : {}), ...flags };
  const calls = [];
  const item = { type: "weapon", getFlag: (s, k) => f[k], setFlag: async (s, k, v) => { calls.push(["set", s, k, v]); f[k] = v; },
    unsetFlag: async (s, k) => { calls.push(["unset", s, k]); delete f[k]; } };
  return { app: { item, element: root, isEditable: true }, root, inserted, calls };
}
const results = [];
async function test(name, fn) { try { await fn(); results.push([true, name]); } catch (e) { results.push([false, name, e]); } }

await test("non-tech weapon: single + autofire rows only", () => {
  const s = sheet(); assert.equal(injectRounds(s.app, s.root), true);
  assert.deepEqual(s.inserted.map((r) => r._input.dataset.sanctumFlag), ["bulletsSingle", "bulletsAutofire"]);
});
await test("Tech weapon: charged row added", () => {
  const s = sheet({ tech: true }); injectRounds(s.app, s.root);
  assert.deepEqual(s.inserted.map((r) => r._input.dataset.sanctumFlag), ["bulletsSingle", "bulletsAutofire", "bulletsCharged"]);
});
await test("existing values show; empty shows blank (placeholder = CPR default)", () => {
  const s = sheet({ flags: { bulletsAutofire: 6 } }); injectRounds(s.app, s.root);
  assert.equal(s.inserted[0]._input.value, ""); assert.equal(s.inserted[1]._input.value, "6");
  assert.match(s.inserted[1]._html, /placeholder="10"/); assert.match(s.inserted[0]._html, /placeholder="1"/);
});
await test("typing saves a flag; clearing removes it; junk removes it", async () => {
  const s = sheet(); injectRounds(s.app, s.root);
  await s.inserted[0]._input.fire("3");
  await s.inserted[0]._input.fire("");
  await s.inserted[1]._input.fire("0");
  assert.deepEqual(s.calls, [["set", "world", "bulletsSingle", 3], ["unset", "world", "bulletsSingle"], ["unset", "world", "bulletsAutofire"]]);
});
await test("players get no block; no anchor (not a ranged weapon sheet) -> nothing, returns false", () => {
  game.user.isGM = false; const p = sheet(); assert.equal(injectRounds(p.app, p.root), false); assert.equal(p.inserted.length, 0);
  game.user.isGM = true; const n = sheet({ hasAnchor: false }); assert.equal(injectRounds(n.app, n.root), false);
});
await test("not injected twice on re-render", () => {
  const s = sheet(); injectRounds(s.app, s.root); const n = s.inserted.length; assert.equal(injectRounds(s.app, s.root), true); assert.equal(s.inserted.length, n);
});

let failed = 0;
for (const [ok, name, err] of results) { console.log(`${ok ? "PASS" : "FAIL"}  ${name}`); if (!ok) { failed += 1; console.log(`      ${err?.message}`); } }
console.log(`\nsheet: ${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
