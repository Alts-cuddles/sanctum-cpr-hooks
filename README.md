# sanctum-cpr-hooks
Ammo modifiers, Machine Gun / Subcompact SMG / Machine Pistol Autofire DV, and Speedware Dodge Tracker for Cyberpunk RED (bear a bitch)

## Cyberskull (scripts/cyberskull.js)
If the target has an installed cyberware item with "Cyberskull" in its name (case, spaces and hyphens ignored, so "Cyber Skull" works), an aimed head shot that gets through armor is no longer doubled. Head SP, ablation, crit bonus, damage reduction and the non-lethal rule all stay as CPR does them.

## Rounds per shot (scripts/bulletspershot.js)
GMs get a small block on a weapon's settings tab under "Autofire Maximum Multiplier": Rounds per Single Shot, Rounds per Autofire Attack, and (for weapons with Has Tech Rebuild) Rounds per Charged Shot. Empty uses CPR's default (1, 10, and the single-shot amount for charged). The same number is used for CPR's "not enough bullets" check and for the magazine decrement. Suppressive fire uses the same Rounds per Autofire Attack value (empty = 10).

## On Fire (scripts/onfire.js) - 1.7.2
Fixes On Fire duplicating (two HP losses and/or two chat posts) when more than one GM is logged in. When an "On Fire (Mild/Strong/Deadly)" effect is applied, the applying user's id is saved on the effect (`flags.world.onFireOwnerId`). At the end of the burning combatant's turn, only that user takes the burn damage off HP and posts the chat message, like the Speedware dodge tracker. If the applier is offline, or the effect has no owner flag (applied before 1.7.2), the active GM does it. The old "who controls the token" check and the Combat-flag lock are gone.
