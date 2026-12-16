/**
 * Reserved ids shared between modules that are written separately. Whoever produces an id (plays
 * a sound, places an interactable, names an icon) and whoever consumes it (the audio synth, the
 * flow director, the HUD) both read it from here, so they agree without talking to each other.
 *
 * The lists are the agreed vocabulary, not a limit: an id that is missing from a list still
 * works everywhere (services ignore unknown ids). Prefer an id from the list when one fits.
 */

// ---- sounds (IAudio.play) --------------------------------------------------------------------------

/**
 * '<group>.<name>'. The first block is played by the foundation today; the second block is
 * reserved for content that is added in its own files.
 */
export const SOUND_IDS = [
  // UI (UIRoot.button / UIRoot.sound)
  'ui.click',
  'ui.hover',
  'ui.back',
  'ui.denied',
  // hero
  'player.step',
  'player.dash',
  'player.hurt',
  'level.up',
  // hero combat (PlayerCombat)
  'combat.swing.light',
  'combat.swing.heavy',
  'combat.hit.light',
  'combat.hit.heavy',
  'combat.hit.crit',
  'combat.blocked',
  // visor (VisorSystem)
  'visor.on',
  'visor.off',
  'visor.denied',
  // enemies (EnemyController / EnemyStates)
  'enemy.alert',
  'enemy.windup',
  'enemy.swing',
  'enemy.down',
  'enemy.ziptie',
  // projectiles (ProjectileSystem)
  'projectile.fire',
  'projectile.hit',
  'projectile.reflect',
  // interaction (InteractionSystem, coffee machine, exit lift)
  'interact.start',
  'interact.done',
  'pickup.coffee',
  'lift.ding',

  // ---- reserved for content ----
  'visor.jam',
  'visor.pickup',
  'enemy.shot',
  'enemy.guard',
  'enemy.guardBreak',
  'enemy.deploy',
  'enemy.jam',
  'boss.roar',
  'boss.phase',
  'boss.slam',
  'pickup.medkit',
  'pickup.cash',
  'pickup.item',
  'prop.glassBreak',
  'prop.break',
  'trap.laser',
  'trap.disarm',
  'extinguisher.spray',
  'cart.push',
  'vent.open',
  'door.open',
  'door.close',
  'gadget.coffee',
  'gadget.shield.on',
  'gadget.shield.off',
  'gadget.shield.block',
  'gadget.taser',
  'gadget.pulse',
  'gadget.denied',
  'colleague.greet',
  'colleague.freed',
  'colleague.hurt',
  'wave.start',
  'wave.cleared',
  'floor.cleared',
  'alarm.start',
  'alarm.stop',
  'upgrade.buy',
  'score.tick',
  'game.over',
  'game.victory',
] as const;
export type KnownSoundId = (typeof SOUND_IDS)[number];

/** Music tracks (IAudio.playMusic, FloorDefinition.music). A floor's track id is its floor id. */
export const MUSIC_TRACKS = ['menu', 'routine', 'lobby', 'vault', 'offices', 'roof', 'boss', 'summary', 'hub'] as const;
export type KnownMusicTrack = (typeof MUSIC_TRACKS)[number];

// ---- icons (GadgetDefinition.icon, UpgradeDefinition.icon, ARMarkerSpec.icon, hudNotice.icon) --------

/** The HUD maps each id to a glyph; an unknown id falls back to a generic dot. */
export const ICON_IDS = [
  // gadgets
  'coffee',
  'shield',
  'taser',
  'pulse',
  // stats and upgrades
  'health',
  'stamina',
  'visor',
  'damage',
  'crit',
  'combo',
  'karma',
  'speed',
  'dash',
  'xp',
  'currency',
  'armor',
  'heal',
  // world
  'enemy',
  'boss',
  'colleague',
  'loot',
  'cash',
  'medkit',
  'extinguisher',
  'cart',
  'vent',
  'trap',
  'panel',
  'exit',
  'lift',
  'objective',
  'weakPoint',
  'jam',
  'lock',
  'warning',
] as const;
export type KnownIconId = (typeof ICON_IDS)[number];

// ---- content ids -----------------------------------------------------------------------------------

/** Enemy type ids (src/ai/types/<id>.ts). */
export const ENEMY_TYPE_IDS = ['thug', 'gunner', 'brute', 'tech', 'chief'] as const;
/** A deployable the `tech` puts down (its own enemy type file). */
export const DEPLOYABLE_TYPE_IDS = ['drone', 'turret'] as const;

/** Floor ids in play order (src/level/floors/<id>.ts, FloorDefinition.order 0..3). */
export const FLOOR_IDS = ['lobby', 'vault', 'offices', 'roof'] as const;

/** Interactable kind ids (src/level/interactables/<id>.ts). The first two ship with the foundation. */
export const INTERACTABLE_KINDS = [
  'coffee-machine',
  'exit-lift',
  'visor-pickup',
  'medkit',
  'extinguisher',
  'cart',
  'vent',
  'laser-trap',
  'disarm-panel',
  'cash-bag',
  'colleague',
] as const;
export type KnownInteractableKind = (typeof INTERACTABLE_KINDS)[number];

/** Inventory item ids (Inventory, GadgetDefinition.chargeItem, pickupCollected.itemId). */
export const ITEM_IDS = ['coffee', 'medkit', 'cash', 'taser-cell'] as const;
export type KnownItemId = (typeof ITEM_IDS)[number];

/** Gadget ids and their quick slots (src/player/gadgets/<id>.ts). */
export const GADGET_SLOTS = { coffee: 1, 'holo-shield': 2, taser: 3, 'energy-pulse': 4 } as const;
export type KnownGadgetId = keyof typeof GADGET_SLOTS;

/**
 * SpawnPoint.tags a floor may carry (Level.spawnPointsWithTag). The flow director and the loot
 * spawner look points up by tag, never by coordinates.
 *
 *   player          where the hero stands at the start of the routine (the teller desk)
 *   routine         a routine waypoint
 *   respawn         where respawn() stands the hero up
 *   cover           a spot behind cover (AI, colleagues)
 *   loot            where the loot spawner may put a pickup
 *   ally            where a colleague stands or hides
 *   enemy           an enemy spawn for floors without entry doors
 *   visor-pickup    where the visor case lies in the routine intro
 *   routine-trigger where the hero has to be for the robbery to begin
 *   boss            the boss's starting spot
 */
export const SPAWN_TAGS = [
  'player',
  'routine',
  'respawn',
  'cover',
  'loot',
  'ally',
  'enemy',
  'visor-pickup',
  'routine-trigger',
  'boss',
] as const;
export type KnownSpawnTag = (typeof SPAWN_TAGS)[number];

/** Damage / collider tags with a shared meaning. */
export const COLLIDER_TAGS = ['wall', 'glass', 'counter', 'column', 'door', 'plant', 'prop'] as const;

/** `save.getModule(id)` / `setModule(id, data)` bags, one per module, so nobody collides. */
export const SAVE_MODULE_IDS = ['flow', 'audio', 'ui', 'gadgets', 'upgrades', 'leaderboard', 'tutorial', 'platform'] as const;
