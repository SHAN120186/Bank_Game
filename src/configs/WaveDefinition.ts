/**
 * Wave data (TZ WaveManager). Plain data: a floor lists its waves in order; the wave manager
 * spawns the groups through the floor's enemy entry doors.
 */
export interface WaveGroup {
  /** Enemy type id from the enemy registry ('thug', 'gunner', 'brute', 'tech', 'chief'). */
  enemyType: string;
  /** Base head count on day 1 (scaled by balance.scaledWaveCount for later days). */
  count: number;
  /** Id of a FloorDefinition.enemyEntries door, or 'any' to rotate through all of them. */
  entry: string;
  /** Seconds after the wave starts before this group begins to spawn. Default 0. */
  delay?: number;
  /** Seconds between two spawns of this group. Default 0.8. */
  interval?: number;
  /** Added to the enemy's base level (on top of the day bonus). Default 0. */
  levelBonus?: number;
  /** Patrol route the group walks until it notices the hero; omit to head straight in. */
  patrolRoute?: string;
}

export interface WaveDefinition {
  id: string;
  /** Seconds between the previous wave being cleared (or the floor starting) and this wave. */
  startDelay: number;
  groups: WaveGroup[];
  /** Loc key announced when the wave starts (e.g. 'waves.lobby.second'). */
  announceKey?: string;
  /** Cap on simultaneously fighting enemies of this wave; the rest wait outside. Default: no cap. */
  maxAlive?: number;
  /** Marks a boss wave (music, UI). */
  boss?: boolean;
  /** Bonus granted when the wave is cleared (before day scaling). */
  reward?: { xp?: number; currency?: number };
}
