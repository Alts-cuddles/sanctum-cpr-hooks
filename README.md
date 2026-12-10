# sanctum-cpr-hooks
Ammo modifiers, Machine Gun / Subcompact SMG / Machine Pistol Autofire DV, and Speedware Dodge Tracker for Cyberpunk RED (bear a bitch)

## Cyberskull (scripts/cyberskull.js)
If the target has an installed cyberware item with "Cyberskull" in its name (case, spaces and hyphens ignored, so "Cyber Skull" works), an aimed head shot that gets through armor is no longer doubled. Head SP, ablation, crit bonus, damage reduction and the non-lethal rule all stay as CPR does them.

## Rounds per shot (scripts/bulletspershot.js)
GMs get a small block on a weapon's settings tab under "Autofire Maximum Multiplier": Rounds per Single Shot, Rounds per Autofire Attack, and (for weapons with Has Tech Rebuild) Rounds per Charged Shot. Empty uses CPR's default (1, 10, and the single-shot amount for charged). The same number is used for CPR's "not enough bullets" check and for the magazine decrement. Suppressive fire uses the same Rounds per Autofire Attack value (empty = 10).

## On Fire (scripts/onfire.js) - 1.7.2
Fixes On Fire duplicating (two HP losses and/or two chat posts) when more than one GM is logged in. When an "On Fire (Mild/Strong/Deadly)" effect is applied, the applying user's id is saved on the effect (`flags.world.onFireOwnerId`). At the end of the burning combatant's turn, only that user takes the burn damage off HP and posts the chat message, like the Speedware dodge tracker. If the applier is offline, or the effect has no owner flag (applied before 1.7.2), the active GM does it. The old "who controls the token" check and the Combat-flag lock are gone.

## Foundry V12 + V13 - 1.7.3
Works on Foundry V12 with CPR 0.92.4 and Foundry V13 with CPR 0.93. On CPR 0.93 the roll dialog is an ApplicationV2 and the cards show Foundry's own dice, so High Precision / Tracer / Explosive to-hit and the Aimed cap read the new dialog, and Explosive crits, Red Lace crits and the ammo reminders read the dice from the roll attached to the message. Chat button binding uses renderChatMessageHTML on V13. V12 behavior is unchanged. Tests: `CPR_SRC=<CPR 0.93 src/modules>` runs rounds, autofire-regression and cyberskull against CPR 0.93; `node --experimental-vm-modules tests/onfire-multiclient-test.mjs` on Node 22+; `JSDOM_NODE_MODULES=<folder with jsdom> node tests/v13helpers-test.mjs`.
