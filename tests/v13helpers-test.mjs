// Foundry V12 + V13 helpers in scripts/shared.js: dice reading (CPR 0.92.4 images / CPR 0.93 native roll),
// chat render hook choice, and jQuery wrapping of V13 ApplicationV2 render hook elements.
import assert from "node:assert/strict";
import { loadJSDOM } from "./jsdom-loader.mjs";

let n = 0;
const check = (c, m) => { assert.ok(c, m); n += 1; };
const { readD6Results, chatRenderHook, toJQuery } = await import("../scripts/shared.js");

// CPR 0.92.4 card: dice images, no roll on the message
const v12 = '<div class="d6-dice-div"><img src="systems/cyberpunk-red-core/icons/dice/black/d6_5.svg"/><img src="systems/cyberpunk-red-core/icons/dice/red/d6_6_preem.svg"/><img src="x/d6_2.svg"/></div>';
check(JSON.stringify(readD6Results({ content: v12 })) === "[5,6,2]", "V12: faces from the dice images");
// CPR 0.93 card: Foundry dice HTML, native roll attached (first d6 term)
const roll93 = { dice: [{ faces: 6, results: [{ result: 5, active: true }, { result: 5, active: true }, { result: 3, active: true }] }] };
check(JSON.stringify(readD6Results({ content: "<li class=\"roll die d6\">5</li>", rolls: [roll93] })) === "[5,5,3]", "V13: faces from message.rolls");
check(JSON.stringify(readD6Results({ content: v12, rolls: [roll93] })) === "[5,6,2]", "images win when present (V12 unchanged)");
check(readD6Results({ content: "", rolls: [{ dice: [{ faces: 10, results: [{ result: 7 }] }] }] }).length === 0, "d10 attack roll gives no d6 faces");
check(JSON.stringify(readD6Results({ content: "", rolls: [{ dice: [{ faces: 6, results: [{ result: 6, active: false }, { result: 4 }] }] }] })) === "[4]", "inactive results skipped");
check(readD6Results(null).length === 0, "no message, no dice");

// chat render hook
globalThis.game = { release: { generation: 12 } };
check(chatRenderHook() === "renderChatMessage", "V12 -> renderChatMessage");
globalThis.game = { release: { generation: 13 } };
check(chatRenderHook() === "renderChatMessageHTML", "V13 -> renderChatMessageHTML");
globalThis.game = {};
globalThis.foundry = { applications: { api: {} } };
check(chatRenderHook() === "renderChatMessage", "before game.release, V12 namespaces -> renderChatMessage");
globalThis.foundry = { applications: { api: {}, ux: {} } };
check(chatRenderHook() === "renderChatMessageHTML", "before game.release, V13 namespaces -> renderChatMessageHTML");

// toJQuery
const JSDOM = loadJSDOM();
if (JSDOM) {
  const { window } = new JSDOM("<!doctype html><body></body>");
  globalThis.HTMLElement = window.HTMLElement;
  globalThis.$ = (el) => ({ wrapped: el });
  const el = window.document.createElement("form");
  check(toJQuery(el).wrapped === el, "V13 HTMLElement is wrapped with $()");
  const jq = { find() {} };
  check(toJQuery(jq) === jq, "V12 jQuery passes through untouched");
} else {
  console.log("(toJQuery checks skipped: jsdom not found; set JSDOM_NODE_MODULES)");
}
console.log(`v13 helpers: ${n}/${n} passed`);
