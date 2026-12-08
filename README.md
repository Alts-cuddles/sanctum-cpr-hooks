# sanctum-cpr-hooks
Ammo modifiers, Machine Gun / Subcompact SMG / Machine Pistol Autofire DV, and Speedware Dodge Tracker for Cyberpunk RED (bear a bitch)

## Cyberskull (scripts/cyberskull.js)
If the target has an installed cyberware item with "Cyberskull" in its name (case, spaces and hyphens ignored, so "Cyber Skull" works), an aimed head shot that gets through armor is no longer doubled. Head SP, ablation, crit bonus, damage reduction and the non-lethal rule all stay as CPR does them.

## Rounds per shot (scripts/bulletspershot.js)
GMs get a small block on a weapon's settings tab under "Autofire Maximum Multiplier": Rounds per Single Shot, Rounds per Autofire Attack, and (for weapons with Has Tech Rebuild) Rounds per Charged Shot. Empty uses CPR's default (1, 10, and the single-shot amount for charged). The same number is used for CPR's "not enough bullets" check and for the magazine decrement. Suppressive fire uses the same Rounds per Autofire Attack value (empty = 10).
