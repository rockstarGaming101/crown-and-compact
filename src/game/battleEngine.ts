import {
  ActiveBattle,
  Army,
  BattleCommanderSnapshot,
  BattleTerrainFeature,
  BattleUnit,
  GameState,
  Regiment,
  Settlement,
} from './types';
import { UNIT_STATS } from './worldData';
import { sound } from './audioEngine';

// Vertical bottom-to-front tactical battlefield:
// Attacker spawns at bottom (high Y -> +Z in 3D near camera) marching North (-Y -> -Z forward)
// Defender & horizontal Siege Fortress Wall sit at top/front (low Y -> -Z in 3D)
export const BATTLE_W = 1920;
export const BATTLE_H = 2160;
export const WALL_Y = 760;
export const NORTH_WALL_Y = 120;
export const FORT_LEFT_X = 240;
export const FORT_RIGHT_X = 1680;

/** Returns the intact non-gate wall section strictly beneath `x` (with safe edge margin so regiments never overhang). */
export function getIntactWallSectionAt(battle: ActiveBattle, x: number, margin = 44) {
  if (!battle.isSiege || !battle.wallSections) return undefined;
  return battle.wallSections.find(
    (w) => !w.isGate && w.hp > 0 && x >= w.x1 + margin && x <= w.x2 - margin
  );
}

/** Clamps an X coordinate strictly inside an intact non-gate wall section so an entire regiment fits on solid stone. */
export function clampXInsideWallSection(
  sec: { x1: number; x2: number },
  x: number,
  margin = 62
): number {
  const lo = sec.x1 + Math.min(margin, (sec.x2 - sec.x1) * 0.42);
  const hi = sec.x2 - Math.min(margin, (sec.x2 - sec.x1) * 0.42);
  return Math.max(lo, Math.min(hi, x));
}

export const SIEGE_ENGINE_COSTS = {
  ram: { name: 'Battering Ram', cost: 20, desc: 'Heavy roofed ram that smashes the Gatehouse.' },
  ladder: { name: 'Scaling Ladders', cost: 15, desc: 'Twin ladders allowing infantry to climb intact walls.' },
  tower: { name: 'Siege Tower', cost: 35, desc: 'Armored wooden tower with drop-bridge onto stone ramparts.' },
  trebuchet: { name: 'Trebuchet', cost: 45, desc: 'Long-range counterweight engine hurling burning boulders.' },
} as const;

export type SiegeEngineKind = keyof typeof SIEGE_ENGINE_COSTS;

export function buildSiegeEngine(
  battle: ActiveBattle,
  kind: SiegeEngineKind,
  attackerFactionId: ActiveBattle['attackerFactionId']
): { ok: boolean; message: string } {
  if (!battle.isSiege) return { ok: false, message: 'No siege fortifications here.' };
  const cost = SIEGE_ENGINE_COSTS[kind].cost;
  const pts = battle.siegePoints ?? 0;
  if (pts < cost) return { ok: false, message: `Need ${cost} Siege Pts (have ${pts}).` };

  battle.siegePoints = pts - cost;
  if (!battle.siegeRams) battle.siegeRams = [];
  if (!battle.siegeTowers) battle.siegeTowers = [];
  if (!battle.siegeLadders) battle.siegeLadders = [];

  if (kind === 'ram') {
    const idx = battle.siegeRams.length;
    const rx = BATTLE_W * 0.5 + (idx === 0 ? 0 : idx % 2 === 1 ? -58 : 58);
    battle.siegeRams.push({
      id: `ram_${Date.now()}_${idx}`,
      x: rx,
      y: 1380 + (idx > 0 ? 55 : 0),
      hp: 820,
      maxHp: 820,
      active: true,
      docked: false,
    });
    battle.siegeRam = battle.siegeRams[0];
    return { ok: true, message: 'Battering Ram wheeled onto the causeway!' };
  }

  if (kind === 'ladder') {
    const slots = [640, 1280, 420, 1500, 260, 1660];
    const lx = slots[battle.siegeLadders.length % slots.length];
    battle.siegeLadders.push({
      id: `lad_${Date.now()}_${battle.siegeLadders.length}`,
      x: lx,
      y: 1340,
      targetX: lx,
      deployed: false,
      active: true,
    });
    return { ok: true, message: 'Scaling Ladders prepared for the wall assault!' };
  }

  if (kind === 'tower') {
    const slots = [660, 1260, 390, 1530];
    const tx = slots[battle.siegeTowers.length % slots.length];
    battle.siegeTowers.push({
      id: `twr_${Date.now()}_${battle.siegeTowers.length}`,
      x: tx,
      y: 1410,
      targetX: tx,
      hp: 980,
      maxHp: 980,
      active: true,
      docked: false,
      bridgeProgress: 0,
    });
    return { ok: true, message: 'Siege Tower rolled up behind the line!' };
  }

  // Trebuchet spawns directly as a player artillery regiment!
  const tCount = battle.units.filter((u) => u.side === 'attacker' && u.role === 'siege').length;
  const tx = BATTLE_W * 0.5 + (tCount % 2 === 0 ? -240 : 240) + Math.floor(tCount / 2) * 85;
  const ty = 1880;
  const stats = UNIT_STATS.trebuchet ?? {
    type: 'trebuchet',
    name: 'Trebuchet',
    role: 'siege' as const,
    attack: 42,
    apDamage: 32,
    armor: 2,
    defense: 2,
    range: 720,
    speed: 22,
    morale: 85,
  };
  battle.units.push({
    id: `bu_att_siege_${Date.now()}_${tCount}`,
    regimentId: `tmp_treb_${tCount}`,
    side: 'attacker',
    factionId: attackerFactionId,
    type: stats.type,
    role: 'siege',
    x: tx,
    y: ty,
    targetX: tx,
    targetY: ty,
    facing: -Math.PI / 2,
    men: 16,
    maxMen: 16,
    hpPerMan: 26,
    morale: 85,
    maxMorale: 85,
    fatigue: 0,
    routing: false,
    feignedRetreat: false,
    feignedTimer: 0,
    charging: false,
    shieldWall: false,
    formation: 'line',
    fireAtWill: true,
    guardMode: true,
    skirmishMode: false,
    concealed: false,
    onHighGround: false,
    volleyReady: 0,
    attackCooldown: 1.2,
    targetUnitId: null,
    lastHitTime: -10,
    experience: 0,
    rallyCooldown: 0,
    kills: 0,
    animSeed: Math.random() * 10,
  });
  return { ok: true, message: 'Counterweight Trebuchet assembled!' };
}

export function startSiegeAssault(battle: ActiveBattle) {
  battle.prepPhase = false;
  battle.paused = false;
  sound.playWarHorn();
}

export function placeUnitsOnWalls(battle: ActiveBattle, unitIds: string[]): number {
  if (!battle.isSiege || !battle.wallSections) return 0;
  const intact = battle.wallSections.filter((w) => !w.isGate && w.hp > 0);
  if (intact.length === 0) return 0;
  let placed = 0;
  for (const id of unitIds) {
    const u = battle.units.find((bu) => bu.id === id);
    if (!u || u.men <= 0 || u.routing) continue;
    if (u.role === 'cavalry' || u.role === 'horse_archer' || u.role === 'siege') continue;
    if (u.side === 'defender') {
      const sec = intact[placed % intact.length];
      const wx = clampXInsideWallSection(sec, (sec.x1 + sec.x2) * 0.5, 62);
      if (battle.prepPhase) {
        u.x = wx;
        u.y = WALL_Y;
        u.targetX = wx;
        u.targetY = WALL_Y;
        u.facing = Math.PI / 2;
        u.onWall = true;
        u.onHighGround = true;
      } else {
        // Walk up the rear stone stairs smoothly instead of teleporting!
        u.climbTargetWallId = sec.id;
        u.targetX = wx;
        u.targetY = WALL_Y - 38;
        u.targetUnitId = null;
        u.manualOrder = true;
        u.orderQueueKind = 'climb';
        u.running = true;
      }
      placed++;
    } else {
      // Attacker infantry climbs nearest deployed ladder or docked tower!
      const climbX = findNearestInfantryClimbPoint(battle, u.x);
      if (climbX !== null) {
        const sec = getIntactWallSectionAt(battle, climbX, 20) ?? intact[0];
        u.climbTargetWallId = sec.id;
        u.targetX = climbX;
        u.targetY = WALL_Y + 34;
        u.targetUnitId = null;
        u.manualOrder = true;
        u.orderQueueKind = 'climb';
        u.running = true;
        placed++;
      }
    }
  }
  if (placed > 0) {
    sound.playClick();
    pushBattleEvent(battle, BATTLE_W * 0.5, WALL_Y - 30, 'TO THE WALLS!', '#93c5fd');
  }
  return placed;
}

export function issueOrderClimbWall(battle: ActiveBattle, unitIds: string[], preferredX?: number): number {
  if (!battle.isSiege || !battle.wallSections) return 0;
  const intact = battle.wallSections.filter((w) => !w.isGate && w.hp > 0);
  if (intact.length === 0) return 0;
  let ordered = 0;
  for (const id of unitIds) {
    const u = battle.units.find((bu) => bu.id === id);
    if (!u || u.men <= 0 || u.routing) continue;
    if (u.role === 'cavalry' || u.role === 'horse_archer' || u.role === 'siege') continue;
    if (u.side === 'defender') {
      const refX = preferredX ?? u.x;
      const sorted = [...intact].sort((a, b) => Math.abs((a.x1 + a.x2) * 0.5 - refX) - Math.abs((b.x1 + b.x2) * 0.5 - refX));
      const sec = sorted[ordered % Math.min(2, sorted.length)] ?? sorted[0];
      const wx = clampXInsideWallSection(sec, preferredX !== undefined ? preferredX : (sec.x1 + sec.x2) * 0.5, 62);
      u.climbTargetWallId = sec.id;
      u.targetX = wx;
      u.targetY = WALL_Y - 38;
      u.targetUnitId = null;
      u.manualOrder = true;
      u.orderQueueKind = 'climb';
      u.charging = false;
      u.running = true;
      ordered++;
    } else {
      const cx = findNearestInfantryClimbPoint(battle, preferredX ?? u.x);
      if (cx !== null) {
        const sec = getIntactWallSectionAt(battle, cx, 12) ?? intact[0];
        u.climbTargetWallId = sec.id;
        u.targetX = cx;
        u.targetY = WALL_Y + 34;
        u.targetUnitId = null;
        u.manualOrder = true;
        u.orderQueueKind = 'climb';
        u.charging = false;
        u.running = true;
        ordered++;
      }
    }
  }
  if (ordered > 0) {
    sound.playMarch();
    pushBattleEvent(battle, preferredX ?? BATTLE_W * 0.5, WALL_Y - 26, 'CLIMBING WALLS!', '#7dd3fc');
  }
  return ordered;
}

export function issueOrderDisembarkWall(battle: ActiveBattle, unitIds: string[]): number {
  let count = 0;
  for (const id of unitIds) {
    const u = battle.units.find((bu) => bu.id === id);
    if (!u || u.men <= 0 || u.routing) continue;
    if (u.onWall || u.climbTargetWallId !== undefined && u.climbTargetWallId !== null) {
      u.onWall = false;
      u.onHighGround = false;
      u.climbTargetWallId = null;
      u.y = u.side === 'defender' ? WALL_Y - 54 : WALL_Y + 54;
      u.targetX = u.x;
      u.targetY = u.side === 'defender' ? WALL_Y - 120 : WALL_Y + 120;
      u.manualOrder = true;
      u.orderQueueKind = 'move';
      count++;
    }
  }
  if (count > 0) sound.playMarch();
  return count;
}

export function issueOrderAttackUnit(
  battle: ActiveBattle,
  unitIds: string[],
  targetUnitId: string
): { ok: boolean; blockedCavalry: boolean; message: string } {
  const target = battle.units.find((e) => e.id === targetUnitId && e.men > 0 && !e.routing);
  if (!target) return { ok: false, blockedCavalry: false, message: 'Target unavailable.' };
  let ordered = 0;
  let blockedCav = false;
  for (const id of unitIds) {
    const u = battle.units.find((bu) => bu.id === id);
    if (!u || u.men <= 0 || u.routing || u.side !== battle.playerSide) continue;
    // If mounted attacker tries to attack defender behind/on intact walls with NO breach/gate, warn & hold outside!
    if (
      battle.isSiege &&
      u.side === 'attacker' &&
      isMountedOrSiege(u) &&
      u.role !== 'siege' &&
      u.y > WALL_Y + 20 &&
      target.y <= WALL_Y + 28 &&
      !hasAnyCrossingForUnit(battle, u)
    ) {
      blockedCav = true;
      u.targetUnitId = null;
      u.manualOrder = true;
      u.orderQueueKind = 'hold';
      u.targetX = u.x < BATTLE_W * 0.5 ? 280 : BATTLE_W - 280;
      u.targetY = WALL_Y + 360;
      u.charging = false;
      continue;
    }
    u.targetUnitId = target.id;
    u.targetX = target.x;
    u.targetY = target.y;
    u.manualOrder = false;
    u.feignedRetreat = false;
    u.feignedTimer = 0;
    u.orderQueueKind = 'attack';
    u.climbTargetWallId = null;
    u.guardMode = false;
    u.running = true;
    if (u.onWall && Math.abs(target.y - WALL_Y) > 48) {
      u.onWall = false;
      u.y = u.side === 'defender' ? WALL_Y - 46 : WALL_Y + 46;
    }
    if (u.role === 'cavalry' || u.formation === 'wedge') {
      u.charging = true;
      u.shieldWall = false;
    }
    ordered++;
  }
  const tName = UNIT_STATS[target.type]?.name ?? target.type;
  if (ordered > 0) sound.playCharge();
  if (blockedCav && ordered === 0) {
    return {
      ok: false,
      blockedCavalry: true,
      message: 'Gate & walls still intact — cavalry holding safely out of arrow range!',
    };
  }
  if (blockedCav) {
    return {
      ok: true,
      blockedCavalry: true,
      message: `Infantry attacking ${tName} · Cavalry awaiting breach!`,
    };
  }
  return { ok: ordered > 0, blockedCavalry: false, message: `Attacking ${tName}!` };
}

export function toggleRunMode(battle: ActiveBattle, unitIds: string[]): boolean {
  const units = battle.units.filter((u) => unitIds.includes(u.id) && u.men > 0 && !u.routing);
  if (units.length === 0) return false;
  const nextRun = !units.every((u) => u.running !== false);
  for (const u of units) u.running = nextRun;
  return nextRun;
}

export function assignSquad(battle: ActiveBattle, slot: number, unitIds: string[]): number {
  if (!battle.squads) battle.squads = {};
  const valid = battle.units
    .filter((u) => unitIds.includes(u.id) && u.side === battle.playerSide && u.men > 0 && !u.routing)
    .map((u) => u.id);
  if (valid.length === 0) return 0;
  // Clear previous squad tags for units moving into this squad
  for (const key of Object.keys(battle.squads)) {
    const k = Number(key);
    if (k !== slot && battle.squads[k]) {
      battle.squads[k].unitIds = battle.squads[k].unitIds.filter((id) => !valid.includes(id));
      if (battle.squads[k].unitIds.length === 0) delete battle.squads[k];
    }
  }
  for (const u of battle.units) {
    if (u.squadId === slot && !valid.includes(u.id)) u.squadId = null;
    if (valid.includes(u.id)) u.squadId = slot;
  }
  battle.squads[slot] = { id: slot, name: `Squad ${slot}`, unitIds: valid, locked: true };
  return valid.length;
}

export function recallSquad(battle: ActiveBattle, slot: number): string[] {
  const sq = battle.squads?.[slot];
  if (!sq) return [];
  const alive = sq.unitIds.filter((id) => {
    const u = battle.units.find((bu) => bu.id === id);
    return Boolean(u && u.men > 0 && !u.routing);
  });
  sq.unitIds = alive;
  if (alive.length === 0) {
    delete battle.squads![slot];
    return [];
  }
  battle.selectedUnitIds = [...alive];
  return alive;
}

export function clearSquad(battle: ActiveBattle, slot: number) {
  if (!battle.squads?.[slot]) return;
  for (const u of battle.units) {
    if (u.squadId === slot) u.squadId = null;
  }
  delete battle.squads[slot];
}

export function computeMoraleState(u: BattleUnit): string {
  if (u.shattered) return 'Shattered';
  if (u.routing) return 'Broken';
  const pct = (u.morale / Math.max(1, u.maxMorale)) * 100;
  if (pct >= 88) return 'Eager';
  if (pct >= 62) return 'Steady';
  if (pct >= 38) return 'Shaken';
  return 'Wavering';
}

export function computeFatigueState(u: BattleUnit): string {
  if (u.fatigue < 18) return 'Fresh';
  if (u.fatigue < 38) return 'Active';
  if (u.fatigue < 58) return 'Winded';
  if (u.fatigue < 78) return 'Tired';
  return 'Exhausted';
}

export function createTacticalBattle(
  state: GameState,
  attackerArmy: Army,
  defenderArmy: Army | null,
  settlement: Settlement,
  isSiege: boolean
): ActiveBattle {
  const units: BattleUnit[] = [];

  // Curated Total War: Medieval II Battle Maps based on settlement biome, castle status & province seed!
  const seedHash = settlement.id.split('').reduce((acc, ch) => acc + ch.charCodeAt(0), 0) + (state.turnNumber ?? 0);
  let battleMapId: NonNullable<ActiveBattle['battleMapId']>;
  let battleMapName: string;
  let river: ActiveBattle['river'] = undefined;
  let oasis: ActiveBattle['oasis'] = undefined;
  let coastSide: ActiveBattle['coastSide'] = undefined;
  let features: BattleTerrainFeature[];

  if (isSiege) {
    if (settlement.isCastle) {
      battleMapId = 'square_castle';
      battleMapName = `${settlement.name} Citadel`;
    } else {
      battleMapId = 'square_city';
      battleMapName = `Walled City of ${settlement.name}`;
    }
    features = [
      { kind: 'forest', x: 250, y: 1360, rx: 160, ry: 135 },
      { kind: 'forest', x: 1670, y: 1380, rx: 160, ry: 135 },
      { kind: 'forest', x: 150, y: 1020, rx: 105, ry: 95 },
      { kind: 'forest', x: 1770, y: 1030, rx: 105, ry: 95 },
      { kind: 'hill', x: 960, y: 1560, rx: 280, ry: 145 },
      { kind: 'rock', x: 520, y: 1110, rx: 46, ry: 38 },
      { kind: 'rock', x: 1410, y: 1120, rx: 44, ry: 36 },
    ];
  } else if (settlement.biome === 'river' || (settlement.biome === 'meadow' && seedHash % 3 === 0)) {
    battleMapId = 'river_ford';
    battleMapName = 'Stony River Ford';
    river = {
      y: 1060,
      halfWidth: 92,
      bridgeX: BATTLE_W * 0.5,
      bridgeHalfW: 115,
      fordXs: [430, 1490],
      fordHalfW: 95,
    };
    features = [
      { kind: 'forest', x: 220, y: 690, rx: 155, ry: 120 },
      { kind: 'forest', x: 1700, y: 710, rx: 155, ry: 120 },
      { kind: 'forest', x: 250, y: 1460, rx: 150, ry: 115 },
      { kind: 'forest', x: 1670, y: 1440, rx: 150, ry: 115 },
      { kind: 'rock', x: 670, y: 1040, rx: 42, ry: 34 },
      { kind: 'rock', x: 1250, y: 1080, rx: 42, ry: 34 },
    ];
  } else if (settlement.biome === 'forest') {
    battleMapId = 'forest_ambush';
    battleMapName = 'Greenwood Clearing';
    features = [
      { kind: 'forest', x: 260, y: 1060, rx: 260, ry: 220 },
      { kind: 'forest', x: 1660, y: 1040, rx: 260, ry: 220 },
      { kind: 'forest', x: 340, y: 610, rx: 210, ry: 160 },
      { kind: 'forest', x: 1580, y: 620, rx: 210, ry: 160 },
      { kind: 'forest', x: 350, y: 1540, rx: 200, ry: 150 },
      { kind: 'forest', x: 1570, y: 1550, rx: 200, ry: 150 },
      { kind: 'hill', x: 960, y: 980, rx: 240, ry: 140 },
      { kind: 'rock', x: 760, y: 1190, rx: 38, ry: 30 },
    ];
  } else if (settlement.biome === 'highland') {
    battleMapId = 'highland_pass';
    battleMapName = 'Highland Glen';
    features = [
      { kind: 'hill', x: 960, y: 1060, rx: 340, ry: 185 },
      { kind: 'hill', x: 340, y: 820, rx: 280, ry: 190 },
      { kind: 'hill', x: 1580, y: 1260, rx: 280, ry: 190 },
      { kind: 'forest', x: 280, y: 1380, rx: 160, ry: 130 },
      { kind: 'forest', x: 1640, y: 680, rx: 160, ry: 130 },
      { kind: 'rock', x: 640, y: 910, rx: 52, ry: 40 },
      { kind: 'rock', x: 1280, y: 1180, rx: 52, ry: 40 },
      { kind: 'rock', x: 960, y: 690, rx: 46, ry: 36 },
    ];
  } else if (settlement.biome === 'arid') {
    battleMapId = 'arid_oasis';
    battleMapName = 'Desert Oasis Dunes';
    oasis = { x: 960, y: 1060, radius: 135 };
    features = [
      { kind: 'hill', x: 420, y: 860, rx: 290, ry: 175 },
      { kind: 'hill', x: 1520, y: 1260, rx: 310, ry: 185 },
      { kind: 'forest', x: 830, y: 980, rx: 85, ry: 72 },
      { kind: 'forest', x: 1100, y: 1120, rx: 85, ry: 72 },
      { kind: 'rock', x: 640, y: 1340, rx: 48, ry: 38 },
      { kind: 'rock', x: 1320, y: 760, rx: 48, ry: 38 },
    ];
  } else if (settlement.biome === 'coastal') {
    battleMapId = 'coastal_cliff';
    battleMapName = 'Coastal Bluff';
    coastSide = seedHash % 2 === 0 ? 'west' : 'east';
    const landX = coastSide === 'west' ? 1480 : 440;
    features = [
      { kind: 'hill', x: coastSide === 'west' ? 1140 : 780, y: 1040, rx: 310, ry: 195 },
      { kind: 'forest', x: landX, y: 720, rx: 165, ry: 135 },
      { kind: 'forest', x: landX, y: 1410, rx: 165, ry: 135 },
      { kind: 'rock', x: coastSide === 'west' ? 540 : 1380, y: 960, rx: 52, ry: 40 },
      { kind: 'rock', x: coastSide === 'west' ? 590 : 1330, y: 1290, rx: 48, ry: 38 },
    ];
  } else if (settlement.biome === 'steppe') {
    battleMapId = 'steppe_plains';
    battleMapName = 'Great Steppe Plains';
    features = [
      { kind: 'hill', x: 620, y: 1080, rx: 280, ry: 150 },
      { kind: 'hill', x: 1340, y: 980, rx: 260, ry: 140 },
      { kind: 'rock', x: 960, y: 1080, rx: 42, ry: 34 },
      { kind: 'rock', x: 420, y: 660, rx: 40, ry: 32 },
      { kind: 'rock', x: 1500, y: 1480, rx: 40, ry: 32 },
    ];
  } else {
    battleMapId = 'meadow_ridge';
    battleMapName = 'Green Ridge Fields';
    features = [
      { kind: 'forest', x: 310, y: 1060, rx: 190, ry: 150 },
      { kind: 'forest', x: 1610, y: 1030, rx: 190, ry: 150 },
      { kind: 'forest', x: 460, y: 520, rx: 140, ry: 110 },
      { kind: 'forest', x: 1460, y: 1610, rx: 140, ry: 110 },
      { kind: 'hill', x: 960, y: 1060, rx: 320, ry: 170 },
      { kind: 'rock', x: 640, y: 740, rx: 40, ry: 32 },
      { kind: 'rock', x: 1280, y: 1420, rx: 40, ry: 32 },
    ];
  }

  const getCommanderSnap = (army: Army | null, fid: ActiveBattle['attackerFactionId']): BattleCommanderSnapshot | null => {
    const fac = state.factions[fid];
    if (!fac) return null;
    if (army?.commanderId && fac.family) {
      const ch = fac.family.find((c) => c.id === army.commanderId && c.isAlive);
      if (ch) {
        return {
          name: ch.name,
          title: ch.title,
          command: ch.command,
          chivalry: ch.chivalry,
          dread: ch.dread,
          piety: ch.piety,
          traits: ch.traits,
          portraitUrl: ch.portraitUrl || fac.portraitUrl,
        };
      }
    }
    if (fac.family) {
      const lead = fac.family.find((c) => c.isAlive && (c.role === 'leader' || c.role === 'heir' || c.role === 'general'));
      if (lead && army) {
        return {
          name: army.generalName || lead.name,
          title: lead.title,
          command: Math.max(2, lead.command - 1),
          chivalry: lead.chivalry,
          dread: lead.dread,
          piety: lead.piety,
          traits: lead.traits,
          portraitUrl: lead.portraitUrl || fac.portraitUrl,
        };
      }
    }
    if (army) {
      return {
        name: army.generalName,
        title: 'Captain',
        command: 2,
        chivalry: Math.round(fac.chivalry / 15),
        dread: Math.round(fac.dread / 18),
        portraitUrl: fac.portraitUrl,
      };
    }
    return null;
  };

  const defFaction = defenderArmy?.ownerId ?? settlement.ownerId;
  const attackerCommander = getCommanderSnap(attackerArmy, attackerArmy.ownerId);
  const defenderCommander = getCommanderSnap(defenderArmy, defFaction);

  const spawn = (
    regs: Regiment[],
    side: 'attacker' | 'defender',
    factionId: ActiveBattle['attackerFactionId'],
    baseY: number,
    cmd: BattleCommanderSnapshot | null
  ) => {
    const cmdMoraleBonus = (cmd?.command ?? 2) * 2.5 + (cmd?.chivalry ?? 0) * 1.4;
    const count = regs.length;
    regs.forEach((r, idx) => {
      const s = UNIT_STATS[r.type] ?? UNIT_STATS.spear_militia;
      const depthRow = idx % 2;
      const slot = Math.floor(idx / 2);
      const totalSlots = Math.max(1, Math.ceil(count / 2));
      const spacing = Math.min(205, (BATTLE_W - 360) / Math.max(1, totalSlots));
      const ux = Math.max(
        130,
        Math.min(BATTLE_W - 130, BATTLE_W * 0.5 + (slot - (totalSlots - 1) * 0.5) * spacing)
      );
      const roleOff = isSiege && side === 'defender'
        ? (s.role === 'missile' ? 110 : s.role === 'cavalry' ? -240 : -75)
        : s.role === 'siege' ? (side === 'attacker' ? 210 : -180)
        : s.role === 'missile' ? (side === 'attacker' ? 120 : -115)
        : s.role === 'cavalry' || s.role === 'horse_archer' ? (side === 'attacker' ? 48 : -48)
        : 0;
      const rowOff = side === 'attacker' ? depthRow * 105 : -depthRow * 105;
      const uy = Math.max(145, Math.min(BATTLE_H - 130, baseY + roleOff + rowOff));
      const maxAmmo =
        s.role === 'siege' ? 22
        : s.weapon === 'crossbow' ? 18
        : s.role === 'horse_archer' ? 20
        : s.role === 'missile' ? 24
        : 0;
      const startOnWall = isSiege && side === 'defender' && s.role === 'missile';
      const maxMorale = Math.round(Math.max(60, s.morale) + cmdMoraleBonus);
      units.push({
        id: `bu_${side}_${r.id}`,
        regimentId: r.id,
        side,
        factionId,
        type: s.type,
        role: s.role,
        x: ux,
        y: startOnWall ? WALL_Y : uy,
        targetX: ux,
        targetY: startOnWall ? WALL_Y : uy,
        facing: side === 'attacker' ? -Math.PI / 2 : Math.PI / 2,
        men: Math.max(1, Math.round(r.men)),
        maxMen: r.maxMen,
        hpPerMan: 16 + s.armor * 1.9 + s.defense * 1.35,
        morale: maxMorale,
        maxMorale,
        fatigue: 0,
        routing: false,
        feignedRetreat: false,
        feignedTimer: 0,
        charging: false,
        shieldWall: isSiege && side === 'defender' && (s.role === 'polearm' || s.role === 'infantry'),
        formation: s.role === 'missile' || s.role === 'horse_archer' ? 'loose' : s.role === 'cavalry' ? 'wedge' : 'line',
        fireAtWill: s.role === 'missile' || s.role === 'horse_archer' || s.role === 'siege',
        guardMode: true,
        skirmishMode: s.role === 'missile' || s.role === 'horse_archer',
        concealed: false,
        onHighGround: startOnWall,
        onWall: startOnWall,
        manualOrder: true,
        orderQueueKind: 'hold',
        ammo: maxAmmo,
        maxAmmo,
        moraleState: 'Steady',
        fatigueState: 'Fresh',
        moraleModifiers: startOnWall ? ['Defending Walls'] : [],
        volleyReady: 0,
        attackCooldown: Math.random() * 0.65,
        targetUnitId: null,
        lastHitTime: -10,
        experience: r.experience,
        rallyCooldown: 0,
        kills: 0,
        animSeed: Math.random() * 10,
        running: true,
        squadId: null,
        climbTargetWallId: null,
      });
    });
  };

  spawn(attackerArmy.regiments, 'attacker', attackerArmy.ownerId, isSiege ? 1660 : 1580, attackerCommander);
  const defRegs: Regiment[] = [];
  if (defenderArmy) defRegs.push(...defenderArmy.regiments);
  if (isSiege) defRegs.push(...settlement.garrison);
  spawn(defRegs, 'defender', defFaction, isSiege ? 580 : 540, defenderCommander);

  // Assign each side's elite cavalry (or strongest infantry) as the Commander's Royal Bodyguard!
  for (const side of ['attacker', 'defender'] as const) {
    const sideUnits = units.filter((u) => u.side === side);
    const bg =
      sideUnits.find((u) => u.role === 'cavalry') ??
      sideUnits.find((u) => u.role === 'infantry') ??
      sideUnits[0];
    if (bg) {
      bg.commanderBodyguard = true;
      bg.maxMorale = Math.round(bg.maxMorale * 1.18);
      bg.morale = bg.maxMorale;
      bg.hpPerMan = Math.round(bg.hpPerMan * 1.25);
    }
  }

  const playerSide =
    attackerArmy.ownerId === state.playerFactionId ? 'attacker'
    : defFaction === state.playerFactionId ? 'defender'
    : null;

  const baseSecHp = Math.max(820, Math.round(settlement.fortHp * 0.68));
  const gateMaxHp = Math.max(1050, Math.round(settlement.fortHp * 0.65));

  const wallSections = isSiege
    ? [
        { id: 0, x1: FORT_LEFT_X, x2: 455, hp: baseSecHp, maxHp: baseSecHp },
        { id: 1, x1: 455, x2: 660, hp: baseSecHp, maxHp: baseSecHp },
        { id: 2, x1: 660, x2: 865, hp: baseSecHp, maxHp: baseSecHp },
        { id: 3, x1: 865, x2: 1055, hp: gateMaxHp, maxHp: gateMaxHp, isGate: true },
        { id: 4, x1: 1055, x2: 1260, hp: baseSecHp, maxHp: baseSecHp },
        { id: 5, x1: 1260, x2: 1465, hp: baseSecHp, maxHp: baseSecHp },
        { id: 6, x1: 1465, x2: FORT_RIGHT_X, hp: baseSecHp, maxHp: baseSecHp },
      ]
    : undefined;

  const towers = isSiege
    ? [
        { id: 0, x: 455, y: WALL_Y, cooldown: 1.4, range: 520 },
        { id: 1, x: 660, y: WALL_Y, cooldown: 1.1, range: 540 },
        { id: 2, x: 855, y: WALL_Y, cooldown: 0.8, range: 560 },
        { id: 3, x: 1065, y: WALL_Y, cooldown: 1.2, range: 560 },
        { id: 4, x: 1260, y: WALL_Y, cooldown: 1.5, range: 540 },
        { id: 5, x: 1465, y: WALL_Y, cooldown: 1.7, range: 520 },
      ]
    : undefined;

  const townSquare = isSiege
    ? { x: BATTLE_W * 0.5, y: 420, radius: 145, captureProgress: 0, heldBy: 'defender' as const }
    : undefined;

  // Carry over siege equipment constructed during the multi-turn campaign siege!
  const campEq = settlement.siegeEquipment;
  const ramCount = isSiege ? Math.max(1, campEq?.rams ?? 0) : 0;
  const initialRams = Array.from({ length: ramCount }, (_, idx) => ({
    id: `ram_${idx}`,
    x: BATTLE_W * 0.5 + (idx === 0 ? 0 : idx % 2 === 1 ? -64 : 64),
    y: 1380 + idx * 50,
    hp: 820,
    maxHp: 820,
    active: true,
    docked: false,
  }));
  const towerSlots = [660, 1260, 390, 1530];
  const initialTowers = isSiege
    ? Array.from({ length: Math.min(4, campEq?.towers ?? 0) }, (_, idx) => ({
        id: `twr_${idx}`,
        x: towerSlots[idx],
        y: 1410,
        targetX: towerSlots[idx],
        hp: 980,
        maxHp: 980,
        active: true,
        docked: false,
        bridgeProgress: 0,
      }))
    : [];
  const ladderSlots = [640, 1280, 420, 1500, 260, 1660];
  const initialLadders = isSiege
    ? Array.from({ length: Math.min(6, campEq?.ladders ?? 0) }, (_, idx) => ({
        id: `lad_${idx}`,
        x: ladderSlots[idx],
        y: 1340,
        targetX: ladderSlots[idx],
        deployed: false,
        active: true,
      }))
    : [];

  // Ensure initial defending missile units are centered strictly atop intact stone wall ramparts
  if (isSiege && wallSections) {
    const intactNonGate = wallSections.filter((w) => !w.isGate && w.hp > 0);
    let wi = 0;
    for (const u of units) {
      if (u.side === 'defender' && u.onWall && intactNonGate.length > 0) {
        if (wi < intactNonGate.length) {
          const sec = intactNonGate[wi];
          u.x = clampXInsideWallSection(sec, (sec.x1 + sec.x2) * 0.5, 62);
          u.y = WALL_Y;
          u.targetX = u.x;
          u.targetY = WALL_Y;
        } else {
          // Excess missile units stand solidly on the cobblestone courtyard behind the walls (never stacked off-edge!)
          u.onWall = false;
          u.onHighGround = false;
          u.y = WALL_Y - 120 - (wi % 2) * 75;
          u.targetY = u.y;
        }
        wi++;
      } else if (u.onWall) {
        u.onWall = false;
        u.onHighGround = false;
      }
    }
  }

  return {
    id: `btl_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    settlementId: settlement.id,
    biome: settlement.biome,
    culture: settlement.culture,
    isSiege,
    attackerArmyId: attackerArmy.id,
    defenderArmyId: defenderArmy?.id ?? null,
    attackerFactionId: attackerArmy.ownerId,
    defenderFactionId: defFaction,
    wallHp: isSiege ? baseSecHp * 6 + gateMaxHp : 0,
    maxWallHp: isSiege ? baseSecHp * 6 + gateMaxHp : 0,
    gateHp: isSiege ? gateMaxHp : 0,
    maxGateHp: isSiege ? gateMaxHp : 0,
    wallSections,
    towers,
    townSquare,
    siegeRam: initialRams[0] ?? null,
    siegeRams: initialRams,
    siegeTowers: initialTowers,
    siegeLadders: initialLadders,
    siegePoints: isSiege ? 120 : 0,
    // Enter Total War siege prep builder automatically when player is besieging!
    prepPhase: isSiege && playerSide === 'attacker',
    weather:
      settlement.biome === 'arid'
        ? 'golden'
        : settlement.biome === 'highland'
        ? (state.seasonIndex % 2 === 0 ? 'mist' : 'rain')
        : state.season === 'Winter' || state.season === 'Autumn'
        ? (state.seasonIndex % 2 === 0 ? 'rain' : 'mist')
        : state.season === 'Summer'
        ? 'golden'
        : 'clear',
    features,
    units,
    projectiles: [],
    particles: [],
    decals: [],
    elapsed: 0,
    paused: false,
    speed: 1,
    selectedUnitIds: units.filter((u) => u.side === playerSide).slice(0, 1).map((u) => u.id),
    outcome: null,
    playerSide,
    resolvedOnMap: false,
    screenShake: 0, // Camera shake permanently disabled per user preference
    fireArrows: false,
    battleEvents: [],
    squads: {},
    attackerCommander,
    defenderCommander,
    timeLimitSec: isSiege ? 1500 : 1200,
    attackerGeneralSlain: false,
    defenderGeneralSlain: false,
    speechDismissed: playerSide === null,
    settlementName: settlement.name,
    battleMapId,
    battleMapName,
    isCastleSiege: isSiege && settlement.isCastle,
    river,
    oasis,
    coastSide,
  };
}

function particle(
  b: ActiveBattle,
  x: number,
  y: number,
  z: number,
  vx: number,
  vy: number,
  vz: number,
  life: number,
  size: number,
  color: string,
  kind: ActiveBattle['particles'][number]['kind']
) {
  if (b.particles.length > 360) return;
  b.particles.push({ x, y, z, vx, vy, vz, life, maxLife: life, size, color, kind });
}

function decal(
  b: ActiveBattle,
  x: number,
  y: number,
  kind: ActiveBattle['decals'][number]['kind'],
  size: number,
  color: string
) {
  if (b.decals.length > 260) b.decals.shift();
  b.decals.push({ x, y, kind, angle: Math.random() * Math.PI * 2, size, color });
}

function pushBattleEvent(b: ActiveBattle, x: number, y: number, text: string, color: string) {
  if (!b.battleEvents) b.battleEvents = [];
  if (b.battleEvents.length > 18) b.battleEvents.shift();
  b.battleEvents.push({
    id: `bev_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
    x,
    y,
    text,
    color,
    age: 0,
    maxAge: 2.2,
  });
}

export function isMountedOrSiege(u: BattleUnit): boolean {
  return u.role === 'cavalry' || u.role === 'horse_archer' || u.role === 'siege';
}

export function hasAnyBreachOrGateOpen(battle: ActiveBattle): boolean {
  if (!battle.isSiege || !battle.wallSections) return true;
  return battle.wallSections.some((w) => w.hp <= 0);
}

export function findNearestInfantryClimbPoint(battle: ActiveBattle, x: number): number | null {
  if (!battle.isSiege) return null;
  let bestX: number | null = null;
  let bestD = Infinity;
  battle.siegeTowers?.forEach((tw) => {
    if (tw.active && tw.docked && tw.bridgeProgress >= 0.8) {
      const d = Math.abs(tw.targetX - x);
      if (d < bestD) { bestD = d; bestX = tw.targetX; }
    }
  });
  battle.siegeLadders?.forEach((ld) => {
    if (ld.active && ld.deployed) {
      const d = Math.abs(ld.targetX - x);
      if (d < bestD) { bestD = d; bestX = ld.targetX; }
    }
  });
  return bestX;
}

export function hasAnyCrossingForUnit(battle: ActiveBattle, u: BattleUnit): boolean {
  if (!battle.isSiege || !battle.wallSections) return true;
  if (hasAnyBreachOrGateOpen(battle)) return true;
  // Cavalry, horse archers & siege engines can NEVER climb ladders or siege towers!
  if (isMountedOrSiege(u)) return false;
  return findNearestInfantryClimbPoint(battle, u.x) !== null;
}

export function canUnitCrossWallAtX(battle: ActiveBattle, u: BattleUnit, x: number): boolean {
  if (!battle.isSiege || !battle.wallSections) return true;
  // Breached section or destroyed gate allows ALL units (including cavalry!)
  for (const ws of battle.wallSections) {
    if (x >= ws.x1 + 10 && x <= ws.x2 - 10 && ws.hp <= 0) return true;
  }
  if (isMountedOrSiege(u)) return false;
  // Docked Siege Tower drawbridge?
  if (battle.siegeTowers?.some((tw) => tw.active && tw.docked && tw.bridgeProgress >= 0.8 && Math.abs(x - tw.targetX) <= 58)) {
    return true;
  }
  // Deployed Scaling Ladders?
  if (battle.siegeLadders?.some((ld) => ld.active && ld.deployed && Math.abs(x - ld.targetX) <= 46)) {
    return true;
  }
  return false;
}

export function findNearestCrossingXForUnit(battle: ActiveBattle, u: BattleUnit, x: number): number | null {
  if (!battle.isSiege) return x;
  let bestX: number | null = null;
  let bestD = Infinity;
  const check = (cx: number, bias = 0) => {
    const d = Math.abs(cx - x) + bias;
    if (d < bestD) { bestD = d; bestX = cx; }
  };
  // Breaches and destroyed gates are always top priority (bias = -120 so infantry prefer wide breaches too!)
  battle.wallSections?.forEach((ws) => {
    if (ws.hp <= 0) check((ws.x1 + ws.x2) * 0.5, -120);
  });
  if (!isMountedOrSiege(u)) {
    battle.siegeTowers?.forEach((tw) => {
      if (tw.active && tw.docked && tw.bridgeProgress >= 0.8) check(tw.targetX, -20);
    });
    battle.siegeLadders?.forEach((ld) => {
      if (ld.active && ld.deployed) check(ld.targetX, 0);
    });
  }
  return bestX;
}

function syncTotalWallHp(battle: ActiveBattle) {
  if (!battle.wallSections) return;
  battle.wallHp = battle.wallSections.reduce((s, w) => s + Math.max(0, w.hp), 0);
  const gate = battle.wallSections.find((w) => w.isGate);
  battle.gateHp = gate ? Math.max(0, gate.hp) : 0;
}

function turnTowardAngle(current: number, target: number, maxDelta: number): number {
  let diff = ((target - current + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (diff < -Math.PI) diff += Math.PI * 2;
  if (Math.abs(diff) <= maxDelta) return target;
  return current + Math.sign(diff) * maxDelta;
}

export function stepTacticalBattle(battle: ActiveBattle, rawDt: number, attName: string, defName: string) {
  // Always keep camera shake strictly zero
  battle.screenShake = 0;
  if (
    battle.paused ||
    battle.prepPhase ||
    (battle.playerSide !== null && battle.speechDismissed === false) ||
    battle.outcome
  ) {
    return;
  }

  const dt = Math.min(0.05, rawDt) * battle.speed;
  const prevElapsed = battle.elapsed;
  battle.elapsed += dt;

  if (battle.battleEvents && battle.battleEvents.length > 0) {
    for (const ev of battle.battleEvents) ev.age += rawDt;
    battle.battleEvents = battle.battleEvents.filter((ev) => ev.age < ev.maxAge);
  }

  // Particles
  for (const p of battle.particles) {
    p.life -= dt;
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.z = Math.max(0, p.z + p.vz * dt);
    if (p.kind === 'dust' || p.kind === 'smoke') p.size += dt * 10;
    else if (p.kind !== 'ring') p.vz -= 210 * dt;
  }
  battle.particles = battle.particles.filter((p) => p.life > 0);

  // Battering Rams advance and hammer the Gatehouse (and smoke if damaged!)
  if (battle.isSiege && battle.siegeRams && battle.wallSections) {
    const gate = battle.wallSections.find((w) => w.isGate);
    for (const ram of battle.siegeRams) {
      if (!ram.active) continue;
      if (ram.hp < ram.maxHp * 0.6 && Math.random() < 0.25) {
        particle(battle, ram.x + (Math.random() - 0.5) * 18, ram.y, 18, (Math.random() - 0.5) * 12, -6, 38, 0.85, 7, Math.random() < 0.4 ? '#f97316' : '#57534e', 'smoke');
      }
      if (gate && gate.hp > 0) {
        if (ram.y > WALL_Y + 56) {
          ram.y -= 32 * dt;
          if (Math.random() < 0.14) {
            particle(battle, ram.x + (Math.random() - 0.5) * 20, ram.y + 18, 2, (Math.random() - 0.5) * 8, 12, 8, 0.55, 5, 'rgba(185,168,136,0.38)', 'dust');
          }
        } else {
          ram.docked = true;
          if (Math.floor(prevElapsed * 0.58) < Math.floor(battle.elapsed * 0.58)) {
            gate.hp = Math.max(0, gate.hp - 44);
            syncTotalWallHp(battle);
            sound.playBoulderHit();
            particle(battle, ram.x, WALL_Y + 12, 16, (Math.random() - 0.5) * 32, 24, 42, 0.55, 8, '#b59a6e', 'dust');
            if (gate.hp <= 0) {
              sound.playBreach();
              pushBattleEvent(battle, BATTLE_W * 0.5, WALL_Y - 12, 'GATE FALLEN!', '#fbbf24');
              decal(battle, BATTLE_W * 0.5, WALL_Y + 8, 'crater', 48, 'rgba(55,46,35,0.68)');
              for (let k = 0; k < 28; k++) {
                particle(battle, BATTLE_W * 0.5, WALL_Y, 16, (Math.random() - 0.5) * 125, (Math.random() - 0.5) * 95, 65 + Math.random() * 90, 1.0, 9, k % 3 === 0 ? '#f59e0b' : '#8a7254', 'smoke');
              }
            }
          }
        }
      } else {
        ram.active = false;
      }
    }
    battle.siegeRam = battle.siegeRams[0] ?? null;
  }

  // Siege Towers roll North toward intact curtain wall, dock, and lower boarding drawbridges!
  if (battle.isSiege && battle.siegeTowers) {
    for (const tw of battle.siegeTowers) {
      if (!tw.active) continue;
      if (tw.hp < tw.maxHp * 0.6 && Math.random() < 0.25) {
        particle(battle, tw.x + (Math.random() - 0.5) * 20, tw.y, 26, (Math.random() - 0.5) * 12, -5, 42, 0.9, 8, Math.random() < 0.4 ? '#f97316' : '#57534e', 'smoke');
      }
      if (!tw.docked) {
        if (tw.y > WALL_Y + 52) {
          tw.y -= 28 * dt;
          if (Math.random() < 0.12) {
            particle(battle, tw.x, tw.y + 20, 3, (Math.random() - 0.5) * 10, 12, 8, 0.55, 6, 'rgba(185,168,136,0.34)', 'dust');
          }
        } else {
          tw.docked = true;
          sound.playBoulderHit();
          pushBattleEvent(battle, tw.targetX, WALL_Y - 18, 'TOWER DOCKED!', '#93c5fd');
        }
      } else if (tw.bridgeProgress < 1) {
        tw.bridgeProgress = Math.min(1, tw.bridgeProgress + dt * 1.4);
      }
    }
  }

  // Scaling Ladders deploy rapidly against the curtain wall!
  if (battle.isSiege && battle.siegeLadders) {
    for (const ld of battle.siegeLadders) {
      if (!ld.active || ld.deployed) continue;
      if (ld.y > WALL_Y + 28) {
        ld.y -= 52 * dt;
      } else {
        ld.deployed = true;
        pushBattleEvent(battle, ld.targetX, WALL_Y - 14, 'LADDERS RAISED!', '#f5d78c');
      }
    }
  }

  // Boiling Oil Trap from intact Gatehouse machicolations (classic Medieval II defense!)
  if (battle.isSiege && battle.wallSections) {
    const gate = battle.wallSections.find((w) => w.isGate);
    if (gate && gate.hp > 0 && Math.floor(prevElapsed / 6.5) < Math.floor(battle.elapsed / 6.5)) {
      const victims = battle.units.filter(
        (u) =>
          u.side === 'attacker' &&
          u.men > 0 &&
          !u.routing &&
          Math.abs(u.x - BATTLE_W * 0.5) < 125 &&
          u.y > WALL_Y - 10 &&
          u.y < WALL_Y + 115
      );
      if (victims.length > 0) {
        pushBattleEvent(battle, BATTLE_W * 0.5, WALL_Y + 24, 'BOILING OIL!', '#fb923c');
        sound.playBoulderHit();
        for (let k = 0; k < 22; k++) {
          particle(
            battle,
            BATTLE_W * 0.5 + (Math.random() - 0.5) * 65,
            WALL_Y + 34 + Math.random() * 24,
            26,
            (Math.random() - 0.5) * 35,
            Math.random() * 25,
            -65 - Math.random() * 30,
            0.85,
            8,
            k % 2 === 0 ? '#ff6a00' : '#facc15',
            'smoke'
          );
        }
        for (const v of victims) {
          v.men = Math.max(0, v.men - Math.max(2, v.men * 0.08));
          v.morale = Math.max(0, v.morale - 9);
          v.lastHitTime = battle.elapsed;
        }
      }
    }
  }

  // Defensive Settlement Wall Towers fire flaming ballista bolts (punishing siege engines & storming troops!)
  if (battle.isSiege && battle.towers && battle.wallSections) {
    for (const tw of battle.towers) {
      const nearWall = battle.wallSections.find((w) => tw.x >= w.x1 - 32 && tw.x <= w.x2 + 32 && w.hp > 0);
      if (!nearWall) continue;
      tw.cooldown -= dt;
      if (tw.cooldown <= 0) {
        // Occasionally chip approaching Battering Rams or Siege Towers with flaming bolts!
        const ramTgt = battle.siegeRams?.find((r) => r.active && Math.hypot(r.x - tw.x, r.y - tw.y) <= tw.range);
        const twrTgt = battle.siegeTowers?.find((t) => t.active && Math.hypot(t.x - tw.x, t.y - tw.y) <= tw.range);
        const tgt = battle.units.find(
          (u) => u.side === 'attacker' && u.men > 0 && !u.routing && Math.hypot(u.x - tw.x, u.y - tw.y) <= tw.range
        );
        if (tgt || ramTgt || twrTgt) {
          const tx = tgt ? tgt.x : ramTgt ? ramTgt.x : twrTgt!.x;
          const ty = tgt ? tgt.y : ramTgt ? ramTgt.y : twrTgt!.y;
          if (ramTgt && Math.random() < 0.35) {
            ramTgt.hp = Math.max(0, ramTgt.hp - 18);
            if (ramTgt.hp <= 0) {
              ramTgt.active = false;
              pushBattleEvent(battle, ramTgt.x, ramTgt.y, 'RAM BURNED!', '#f87171');
            }
          } else if (twrTgt && Math.random() < 0.3) {
            twrTgt.hp = Math.max(0, twrTgt.hp - 20);
            if (twrTgt.hp <= 0) {
              twrTgt.active = false;
              pushBattleEvent(battle, twrTgt.x, twrTgt.y, 'TOWER DESTROYED!', '#f87171');
            }
          }
          tw.cooldown = 2.6;
          battle.projectiles.push({
            id: `tw_${Date.now()}_${Math.random()}`,
            kind: 'bolt',
            side: 'defender',
            startX: tw.x,
            startY: tw.y,
            x: tw.x,
            y: tw.y,
            z: 62,
            targetX: tx + (Math.random() - 0.5) * 28,
            targetY: ty + (Math.random() - 0.5) * 22,
            progress: 0,
            duration: 0.68,
            damage: 36,
            apDamage: 14,
            splash: 38,
            color: '#f2e0b4',
            burning: true,
          });
        } else {
          tw.cooldown = 0.5;
        }
      }
    }
  }

  // Projectiles
  for (const pr of battle.projectiles) {
    pr.progress += dt / pr.duration;
    const t = Math.min(1, pr.progress);
    pr.x = pr.startX + (pr.targetX - pr.startX) * t;
    pr.y = pr.startY + (pr.targetY - pr.startY) * t;
    pr.z = Math.sin(t * Math.PI) * (pr.kind === 'boulder' ? 235 : pr.kind === 'bolt' ? 46 : 118);

    if (pr.kind === 'boulder' && Math.random() < 0.7) {
      particle(battle, pr.x, pr.y, pr.z, (Math.random() - 0.5) * 14, (Math.random() - 0.5) * 14, 18, 0.52, 6, Math.random() > 0.35 ? '#f59e0b' : '#57534e', 'smoke');
    } else if (pr.burning && Math.random() < 0.45) {
      particle(battle, pr.x, pr.y, pr.z, (Math.random() - 0.5) * 8, (Math.random() - 0.5) * 8, 8, 0.25, 3, '#fb923c', 'spark');
    }

    if (pr.progress >= 1) {
      if (pr.kind === 'boulder') {
        sound.playBoulderHit();
        decal(battle, pr.targetX, pr.targetY, 'crater', 26, 'rgba(56,46,34,0.62)');
        particle(battle, pr.targetX, pr.targetY, 0, 0, 0, 0, 0.72, 26, 'rgba(235,195,120,0.75)', 'ring');
        for (let k = 0; k < 18; k++) {
          const ang = Math.random() * Math.PI * 2;
          const spd = 28 + Math.random() * 82;
          particle(battle, pr.targetX, pr.targetY, 8, Math.cos(ang) * spd, Math.sin(ang) * spd, 72 + Math.random() * 75, 0.95, 9, k % 3 === 0 ? '#f59e0b' : '#8f7d62', 'dust');
        }
        if (battle.isSiege && pr.side === 'attacker' && battle.wallSections) {
          for (const ws of battle.wallSections) {
            if (ws.hp > 0 && Math.abs(pr.targetY - WALL_Y) < 120 && pr.targetX >= ws.x1 - 45 && pr.targetX <= ws.x2 + 45) {
              ws.hp = Math.max(0, ws.hp - 125);
              if (ws.hp <= 0) {
                sound.playBreach();
                pushBattleEvent(battle, (ws.x1 + ws.x2) * 0.5, WALL_Y, ws.isGate ? 'GATE BREACHED!' : 'WALL BREACHED!', '#fbbf24');
              }
            }
          }
          syncTotalWallHp(battle);
        }
      } else {
        decal(battle, pr.targetX, pr.targetY, 'arrow_stuck', 6, pr.burning ? '#f97316' : '#d9cbb0');
        if (pr.burning && Math.random() < 0.65) {
          particle(battle, pr.targetX, pr.targetY, 4, (Math.random() - 0.5) * 18, (Math.random() - 0.5) * 18, 28, 0.45, 4, '#fb923c', 'spark');
        }
      }

      const rad = pr.splash > 0 ? pr.splash : 46;
      for (const tgt of battle.units) {
        if (tgt.side === pr.side || tgt.men <= 0) continue;
        const d = Math.hypot(tgt.x - pr.targetX, tgt.y - pr.targetY);
        if (d <= rad) {
          const s = UNIT_STATS[tgt.type] ?? UNIT_STATS.spear_militia;
          const dm = Math.max(0.3, 1 - d / (rad * 1.45));
          const looseMit = tgt.formation === 'loose' ? 0.55 : 1.0;
          const shieldMit = tgt.shieldWall ? 0.46 : 1.0;
          const forestMit = tgt.concealed ? 0.65 : 1.0;
          const wallCover =
            tgt.onWall && pr.kind !== 'boulder' ? 0.34
            : battle.isSiege && tgt.side === 'defender' && tgt.y < WALL_Y && battle.wallHp > 0 && pr.kind !== 'boulder'
              ? 0.55
              : 1.0;
          const armorMit = 1 / (1 + Math.max(0, s.armor - pr.apDamage * 0.7) * 0.14);
          // Rain dampens bowstrings & reduces missile effectiveness just like Medieval II
          const weatherMit = battle.weather === 'rain' && pr.kind !== 'boulder' ? 0.86 : 1.0;
          // Calibrated Medieval II lethality so missile duels soften lines over minutes rather than seconds
          const hpDmg = (pr.damage + pr.apDamage * 1.2) * dm * looseMit * shieldMit * forestMit * wallCover * armorMit * weatherMit * 0.48;
          const menLost = hpDmg / Math.max(14, tgt.hpPerMan);
          tgt.men = Math.max(0, tgt.men - menLost);
          tgt.morale = Math.max(0, tgt.morale - (pr.kind === 'boulder' ? 3.8 : pr.burning && battle.weather !== 'rain' ? 1.15 : 0.42));
          tgt.lastHitTime = battle.elapsed;
          if (Math.random() < 0.22) {
            decal(battle, tgt.x + (Math.random() - 0.5) * 32, tgt.y + (Math.random() - 0.5) * 20, 'corpse', 5.5, '#592020');
          }
        }
      }
    }
  }
  battle.projectiles = battle.projectiles.filter((p) => p.progress < 1);

  // Units AI, formations, wall climbing, breach routing & sustained melee combat
  const anyBreach = hasAnyBreachOrGateOpen(battle);
  const firstBreachSec = battle.isSiege ? battle.wallSections?.find((w) => w.hp <= 0) : undefined;
  const breachCenterX = firstBreachSec ? (firstBreachSec.x1 + firstBreachSec.x2) * 0.5 : BATTLE_W * 0.5;
  const attackersInside = battle.isSiege && battle.units.some((e) => e.side === 'attacker' && e.men > 0 && !e.routing && e.y < WALL_Y - 8);

  for (const u of battle.units) {
    if (u.men <= 0) continue;
    const stats = UNIT_STATS[u.type] ?? UNIT_STATS.spear_militia;
    u.attackCooldown = Math.max(0, u.attackCooldown - dt);
    u.rallyCooldown = Math.max(0, u.rallyCooldown - dt);

    // 1. Real Wall Climbing from inside courtyard (defenders) OR outside ladders/towers (attackers)
    if (battle.isSiege && u.climbTargetWallId !== null && u.climbTargetWallId !== undefined && !isMountedOrSiege(u)) {
      const targetSec = battle.wallSections?.find((w) => w.id === u.climbTargetWallId && !w.isGate && w.hp > 0);
      if (!targetSec) {
        // Wall breached before climbing — abort cleanly and hold ground for player units!
        u.climbTargetWallId = null;
        if (u.orderQueueKind === 'climb') {
          if (u.side === battle.playerSide) {
            u.targetX = u.x;
            u.targetY = u.y;
            u.orderQueueKind = 'hold';
            u.manualOrder = true;
            u.guardMode = true;
          } else {
            u.orderQueueKind = 'move';
            u.manualOrder = false;
          }
        }
      } else {
        const climbGoalX = clampXInsideWallSection(targetSec, u.targetX, 58);
        if (u.side === 'defender') {
          // Walk behind intact wall section via rear stone stairs, then mount rampart!
          const stairsY = WALL_Y - 38;
          if (Math.hypot(u.x - climbGoalX, u.y - stairsY) <= 36) {
            u.x = climbGoalX;
            u.y = WALL_Y;
            u.targetX = climbGoalX;
            u.targetY = WALL_Y;
            u.onWall = true;
            u.onHighGround = true;
            u.facing = Math.PI / 2;
            u.climbTargetWallId = null;
            u.manualOrder = u.side === battle.playerSide;
            u.orderQueueKind = 'hold';
            u.guardMode = true;
            pushBattleEvent(battle, u.x, WALL_Y - 18, 'WALL MANNED!', '#93c5fd');
          } else {
            u.targetX = climbGoalX;
            u.targetY = stairsY;
          }
        } else {
          // Attacker infantry climbs nearest deployed ladder or docked tower onto the stone rampart!
          const climbPt = findNearestInfantryClimbPoint(battle, u.x);
          if (climbPt === null) {
            u.climbTargetWallId = null;
            if (u.side === battle.playerSide) {
              u.targetX = u.x;
              u.targetY = u.y;
              u.manualOrder = true;
              u.orderQueueKind = 'hold';
              u.guardMode = true;
            } else {
              u.manualOrder = false;
            }
          } else if (Math.hypot(u.x - climbPt, u.y - (WALL_Y + 34)) <= 38) {
            const onSec = getIntactWallSectionAt(battle, climbPt, 16) ?? targetSec;
            u.x = clampXInsideWallSection(onSec, climbPt, 46);
            u.y = WALL_Y;
            u.targetX = u.x;
            u.targetY = WALL_Y;
            u.onWall = true;
            u.onHighGround = true;
            u.facing = -Math.PI / 2;
            u.climbTargetWallId = null;
            u.manualOrder = u.side === battle.playerSide;
            u.orderQueueKind = 'hold';
            u.guardMode = true;
            pushBattleEvent(battle, u.x, WALL_Y - 18, 'SCALING WALLS!', '#fbbf24');
          } else {
            u.targetX = climbPt;
            u.targetY = WALL_Y + 34;
          }
        }
      }
    }

    // 2. Keep wall-stationed units (BOTH defender AND attacker who scaled up!) strictly atop intact non-gate walls
    const wantsOffWall =
      Boolean(u.manualOrder && u.orderQueueKind === 'move' && Math.abs(u.targetY - WALL_Y) > 48) ||
      (u.targetUnitId !== null && Boolean(battle.units.find((e) => e.id === u.targetUnitId && Math.abs(e.y - WALL_Y) > 48 && Math.hypot(e.x - u.x, e.y - u.y) < 120)));
    const wallSecUnder =
      !wantsOffWall &&
      battle.isSiege &&
      !isMountedOrSiege(u) &&
      u.onWall &&
      Math.abs(u.y - WALL_Y) < 42
        ? getIntactWallSectionAt(battle, u.x, 32)
        : undefined;
    u.onWall = Boolean(wallSecUnder);
    if (wallSecUnder) {
      u.x = clampXInsideWallSection(wallSecUnder, u.x, 54);
      u.y = WALL_Y;
      if (!u.manualOrder || u.orderQueueKind !== 'move') {
        u.targetX = clampXInsideWallSection(wallSecUnder, u.targetX, 54);
      } else {
        u.targetX = clampXInsideWallSection(wallSecUnder, u.targetX, 54);
      }
    } else if (u.onWall && wantsOffWall) {
      u.onWall = false;
      u.y = u.targetY < WALL_Y ? WALL_Y - 46 : WALL_Y + 46;
    }

    u.concealed = !u.onWall && battle.features.some((f) => f.kind === 'forest' && Math.hypot((u.x - f.x) / f.rx, (u.y - f.y) / f.ry) < 1);
    u.onHighGround =
      u.onWall ||
      (battle.isSiege && u.side === 'defender' && u.y < WALL_Y && battle.wallHp > 0) ||
      battle.features.some((f) => f.kind === 'hill' && Math.hypot((u.x - f.x) / f.rx, (u.y - f.y) / f.ry) < 1);

    // Rich Total War morale & fatigue state breakdown + Commander Bodyguard aura!
    const mods: string[] = [];
    if (u.onWall) mods.push('Defending Walls');
    else if (u.onHighGround) mods.push('High Ground');
    if (u.shieldWall) mods.push('Shield Wall');
    if (u.men < u.maxMen * 0.5) mods.push('Heavy Casualties');
    if (u.rearAttackedUntil && battle.elapsed < u.rearAttackedUntil) mods.push('Rear Attacked!');
    else if (u.flankedUntil && battle.elapsed < u.flankedUntil) mods.push('Flank Exposed!');
    if (battle.elapsed - u.lastHitTime < 2.2) mods.push('Under Attack');
    if (u.fatigue > 68) mods.push('Fatigued');
    if (battle.weather === 'golden') {
      u.morale = Math.min(u.maxMorale, u.morale + dt * 0.12);
    }
    const cmd = u.side === 'attacker' ? battle.attackerCommander : battle.defenderCommander;
    const generalSlain = u.side === 'attacker' ? battle.attackerGeneralSlain : battle.defenderGeneralSlain;
    const bodyguard = battle.units.find((bg) => bg.side === u.side && bg.commanderBodyguard && bg.men > 0 && !bg.routing);
    if (u.commanderBodyguard) {
      mods.push('Royal Bodyguard');
    } else if (bodyguard && Math.hypot(bodyguard.x - u.x, bodyguard.y - u.y) < 380) {
      const auraBonus = 0.45 + (cmd?.command ?? 2) * 0.12 + (cmd?.chivalry ?? 0) * 0.08;
      u.morale = Math.min(u.maxMorale, u.morale + dt * auraBonus);
      mods.push(`General Nearby ★${cmd?.command ?? 2}`);
    } else if (generalSlain) {
      mods.push('General Slain!');
    } else if (cmd && cmd.command >= 4) {
      mods.push(`${cmd.name.split(' ')[0]} ★${cmd.command}`);
    }
    u.moraleModifiers = mods;
    u.moraleState = computeMoraleState(u);
    u.fatigueState = computeFatigueState(u);

    if (u.feignedRetreat) {
      u.feignedTimer -= dt;
      u.targetY = u.side === 'attacker' ? Math.min(BATTLE_H - 90, u.y + 185) : Math.max(90, u.y - 185);
      if (u.feignedTimer <= 0) {
        u.feignedRetreat = false;
        u.morale = Math.min(u.maxMorale, u.morale + 14);
        // After withdrawing, HOLD position instead of charging blindly back into combat!
        u.targetX = u.x;
        u.targetY = u.y;
        u.targetUnitId = null;
        u.manualOrder = true;
        u.orderQueueKind = 'hold';
        u.guardMode = true;
      }
    }

    if (u.morale <= 8 && !u.routing) {
      u.routing = true;
      u.timesRouted = (u.timesRouted ?? 0) + 1;
      // Authentic Medieval II Shattering: routing twice OR below 20% strength shatters permanently!
      const shouldShatter = u.timesRouted >= 2 || u.men <= u.maxMen * 0.20;
      if (shouldShatter) u.shattered = true;
      u.shieldWall = false;
      u.charging = false;
      u.targetUnitId = null;
      u.climbTargetWallId = null;
      let fleeAngle = u.side === 'attacker' ? Math.PI / 2 : -Math.PI / 2;
      let nearest = Infinity;
      for (const e of battle.units) {
        if (e.side === u.side || e.men <= 0) continue;
        const d = Math.hypot(e.x - u.x, e.y - u.y);
        if (d < nearest) { nearest = d; fleeAngle = Math.atan2(u.y - e.y, u.x - e.x); }
      }
      u.targetX = u.x + Math.cos(fleeAngle) * 1400;
      u.targetY = u.y + Math.sin(fleeAngle) * 1400;
      pushBattleEvent(battle, u.x, u.y - 24, shouldShatter ? 'SHATTERED!' : 'ROUTING!', shouldShatter ? '#ef4444' : '#f87171');
    }
    if (u.routing) {
      // Routing units below 20% strength or fleeing again become permanently shattered
      if (!u.shattered && u.men <= u.maxMen * 0.18) {
        u.shattered = true;
        pushBattleEvent(battle, u.x, u.y - 24, 'SHATTERED!', '#ef4444');
      }
      const dx = u.targetX - u.x;
      const dy = u.targetY - u.y;
      const d = Math.max(1, Math.hypot(dx, dy));
      u.x += (dx / d) * stats.speed * 0.92 * dt;
      u.y += (dy / d) * stats.speed * 0.92 * dt;
      u.facing = turnTowardAngle(u.facing, Math.atan2(dy, dx), dt * 6.0);
      if (u.x < 10 || u.x > BATTLE_W - 10 || u.y < 10 || u.y > BATTLE_H - 10) u.men = 0;
      continue;
    }

    if (battle.elapsed - u.lastHitTime > 4.0) {
      u.morale = Math.min(u.maxMorale, u.morale + dt * 1.9);
      u.fatigue = Math.max(0, u.fatigue - dt * (u.running === false ? 2.8 : 1.5));
    }

    // Complete manual move order by transitioning cleanly to HOLD at that exact ground!
    // That way units NEVER wander off aimlessly after reaching the spot you ordered.
    const manualDist = Math.hypot(u.targetX - u.x, u.targetY - u.y);
    if (u.manualOrder && u.orderQueueKind === 'move' && manualDist <= 22) {
      u.targetX = u.x;
      u.targetY = u.y;
      u.orderQueueKind = 'hold';
      u.guardMode = true;
      u.charging = false;
    }
    const isPlayerHolding =
      u.side === battle.playerSide &&
      Boolean(u.manualOrder) &&
      u.orderQueueKind === 'hold';
    const isPlayerManualHoldOrMove =
      u.side === battle.playerSide &&
      Boolean(u.manualOrder) &&
      (u.orderQueueKind === 'move' || u.orderQueueKind === 'climb' || u.orderQueueKind === 'hold');

    const isRangedRole = u.role === 'missile' || u.role === 'horse_archer' || u.role === 'siege';

    // Skirmish mode NEVER hijacks an explicit player Hold, Move, or Climb order!
    if (
      u.skirmishMode &&
      !isPlayerManualHoldOrMove &&
      !u.onWall &&
      (u.role === 'missile' || u.role === 'horse_archer') &&
      !u.feignedRetreat
    ) {
      const nearestThreat = battle.units.find(
        (e) => e.side !== u.side && e.men > 0 && !e.routing && Math.hypot(e.x - u.x, e.y - u.y) < (u.role === 'horse_archer' ? 165 : 105)
      );
      if (nearestThreat) {
        const awayX = u.x - nearestThreat.x;
        const awayY = u.y - nearestThreat.y;
        const d = Math.max(1, Math.hypot(awayX, awayY));
        u.targetX = Math.max(70, Math.min(BATTLE_W - 70, u.x + (awayX / d) * 95));
        u.targetY = Math.max(85, Math.min(BATTLE_H - 85, u.y + (awayY / d) * 95));
      }
    }

    const isAI = u.side !== battle.playerSide;

    let target = u.targetUnitId ? battle.units.find((e) => e.id === u.targetUnitId && e.men > 0 && !e.routing) : undefined;
    if (!target && u.targetUnitId) {
      u.targetUnitId = null;
      // If a player unit finished its assigned target while in Guard Mode, hold ground immediately!
      if (!isAI && u.guardMode && u.orderQueueKind === 'attack') {
        u.targetX = u.x;
        u.targetY = u.y;
        u.manualOrder = true;
        u.orderQueueKind = 'hold';
        u.charging = false;
      }
    }

    // 3. Smart Total War target selection
    // - Holding/Moving player melee units NEVER abandon their post to chase distant foes!
    // - Holding ranged/siege units with Fire-at-Will DO pick targets IN RANGE to shoot/shell without moving a foot!
    // - Holding melee units fight back against enemies physically within melee reach without chasing!
    const unitCanCross = hasAnyCrossingForUnit(battle, u);
    const hasManualMove = isPlayerManualHoldOrMove && !isPlayerHolding;
    const allowAutoAcquire =
      isAI ||
      (!u.guardMode && !isPlayerManualHoldOrMove) ||
      (isPlayerHolding && isRangedRole && u.fireAtWill) ||
      (isPlayerHolding && !isRangedRole);

    if (!target && !hasManualMove && allowAutoAcquire) {
      let bestScore = Infinity;
      const effRangeForAcquire = stats.range + (u.onWall ? 125 : u.onHighGround && isRangedRole ? 85 : 0);
      for (const e of battle.units) {
        if (e.side === u.side || e.men <= 0 || e.routing) continue;
        const d = Math.hypot(e.x - u.x, e.y - u.y);
        if (e.concealed && d > 210) continue;
        // Player holding ground: ranged only targets enemies inside firing range; melee only defends immediate contact!
        if (!isAI && isPlayerHolding) {
          if (isRangedRole) {
            if (d > effRangeForAcquire + 24) continue;
          } else {
            if (d > stats.range + 42 || Boolean(u.onWall) !== Boolean(e.onWall)) continue;
          }
        }
        // Cavalry attackers NEVER auto-target wall archers or unreachable enemies when no breach/gate is open!
        if (battle.isSiege && u.side === 'attacker' && isMountedOrSiege(u) && u.role !== 'siege' && !unitCanCross && e.y <= WALL_Y + 28) {
          continue;
        }
        let score = d;
        if (u.role === 'cavalry' && (e.role === 'missile' || e.role === 'siege')) score *= 0.65;
        if (stats.antiCavalry && e.role === 'cavalry') score *= 0.72;
        if (battle.isSiege && u.side === 'defender' && e.y > WALL_Y + 60 && !u.onWall && u.role !== 'missile') {
          score += 520;
        }
        if (score < bestScore) { bestScore = score; target = e; }
      }
      // Only lock persistent targetUnitId for AI, non-guarding attackers, or explicit pursuit!
      // Holding player units keep target in local variable so they fight/shoot in place without ever chasing.
      if (target && (isAI || (!u.guardMode && !isPlayerHolding))) {
        u.targetUnitId = target.id;
      }
    }

    const hasManual = isPlayerManualHoldOrMove && !u.targetUnitId;

    let gx = u.targetX;
    let gy = u.targetY;

    // 4. Smart Siege & Field Battle AI Positioning
    if (isAI && !u.feignedRetreat && battle.isSiege) {
      if (u.side === 'attacker') {
        if (isMountedOrSiege(u) && u.role !== 'siege' && !anyBreach) {
          // Hold cavalry safely OUT of enemy wall archer range on the flanks until breach/gate falls!
          const flankX = u.x < BATTLE_W * 0.5 ? 280 : BATTLE_W - 280;
          gx = flankX;
          gy = Math.max(WALL_Y + 350, 1180);
          u.targetUnitId = null;
          target = undefined;
        } else if (u.role !== 'siege' && !u.onWall && u.y > WALL_Y + 24) {
          if (unitCanCross) {
            const cx = findNearestCrossingXForUnit(battle, u, u.x);
            if (cx !== null && (!target || target.y <= WALL_Y + 40 || (u.role === 'infantry' || u.role === 'polearm'))) {
              gx = cx;
              gy = WALL_Y - 120;
            }
          } else if (u.role === 'missile') {
            // Archers advance to bow range (~310px south of wall), not blindly into the wall base!
            gx = u.x;
            gy = WALL_Y + 320;
          } else {
            // Infantry stands by approaching ram/tower/ladders outside boiling oil zone!
            gx = BATTLE_W * 0.5 + (u.animSeed - 5) * 44;
            gy = WALL_Y + 220;
          }
        } else if (u.side === 'attacker' && u.y <= WALL_Y + 10 && battle.townSquare && (!target || Math.hypot(target.x - u.x, target.y - u.y) > 260)) {
          // Once inside the settlement, push directly onto the Town Square!
          gx = battle.townSquare.x;
          gy = battle.townSquare.y;
        }
      } else {
        // SMART DEFENDER AI:
        if (u.role === 'missile' && !u.onWall && !attackersInside) {
          // If an intact wall section is free, climb up from inside courtyard via stairs!
          const intact = battle.wallSections?.filter((w) => !w.isGate && w.hp > 0) ?? [];
          if (intact.length > 0 && u.climbTargetWallId === null) {
            const sec = intact[Math.floor(u.animSeed) % intact.length];
            u.climbTargetWallId = sec.id;
            u.targetX = clampXInsideWallSection(sec, (sec.x1 + sec.x2) * 0.5, 58);
            u.targetY = WALL_Y - 38;
          }
        } else if (!u.onWall && (u.role === 'infantry' || u.role === 'polearm')) {
          if (battle.townSquare && battle.townSquare.heldBy !== 'defender' && battle.townSquare.captureProgress > 5) {
            // Urgently rush to contest the Town Square before losing the siege!
            gx = battle.townSquare.x + Math.sin(u.animSeed * 4) * 32;
            gy = battle.townSquare.y + Math.cos(u.animSeed * 3) * 32;
          } else if (!attackersInside) {
            // Plug the breach or gatehouse kill-zone inside the courtyard!
            gx = breachCenterX + (Math.sin(u.animSeed * 3) * 85);
            gy = WALL_Y - 115;
          }
        } else if (u.role === 'cavalry' && !attackersInside) {
          // Reserve cavalry safely inside courtyard ready to counter-charge breachers!
          gx = breachCenterX + (u.x < BATTLE_W * 0.5 ? -160 : 160);
          gy = WALL_Y - 260;
          target = undefined;
        }
      }
    } else if (isAI && !u.feignedRetreat && !battle.isSiege && target) {
      // SMART FIELD BATTLE AI: hammer-and-anvil cavalry flanks wide and charges when aligned!
      const d = Math.hypot(target.x - u.x, target.y - u.y);
      if (u.role === 'cavalry') {
        if (d > 240 && (target.role === 'missile' || Math.abs(target.x - u.x) < 180)) {
          const flankSide = u.x < BATTLE_W * 0.5 ? -1 : 1;
          gx = Math.max(100, Math.min(BATTLE_W - 100, target.x + flankSide * 220));
          gy = target.y;
        } else if (d <= 220 && d > 48 && !u.charging) {
          u.charging = true;
          u.running = true;
        }
      }
    }

    const standingWallTarget =
      battle.isSiege && u.side === 'attacker' && u.role === 'siege' && battle.wallSections?.find((w) => w.isGate && w.hp > 0)
      || (battle.isSiege && u.side === 'attacker' && u.role === 'siege' ? battle.wallSections?.find((w) => w.hp > 0) : undefined);

    if (standingWallTarget && u.fireAtWill && (!hasManualMove) && (!isPlayerHolding || Math.hypot((standingWallTarget.x1 + standingWallTarget.x2) * 0.5 - u.x, WALL_Y - u.y) <= stats.range + 65)) {
      const wx = (standingWallTarget.x1 + standingWallTarget.x2) * 0.5;
      const wy = WALL_Y;
      const d = Math.hypot(wx - u.x, wy - u.y);
      u.facing = turnTowardAngle(u.facing, Math.atan2(wy - u.y, wx - u.x), dt * 3.2);
      if (d <= stats.range + 65) {
        if (!isPlayerHolding) { gx = u.x; gy = u.y; }
        if (u.attackCooldown <= 0) {
          u.attackCooldown = 4.6;
          battle.projectiles.push({
            id: `pr_${Date.now()}_${Math.random()}`,
            kind: 'boulder',
            side: u.side,
            startX: u.x,
            startY: u.y,
            x: u.x,
            y: u.y,
            z: 32,
            targetX: wx + (Math.random() - 0.5) * 24,
            targetY: wy + (Math.random() - 0.5) * 20,
            progress: 0,
            duration: 1.75,
            damage: stats.attack * 2.4,
            apDamage: stats.apDamage * 2.2,
            splash: 88,
            color: '#8c8373',
            burning: true,
          });
        }
      } else if (!hasManual && !isPlayerHolding) {
        gx = wx;
        gy = wy + stats.range * 0.78;
      }
    } else if (!u.feignedRetreat && target && (!hasManualMove || isRangedRole)) {
      const d = Math.hypot(target.x - u.x, target.y - u.y);
      const weatherRangeMult = battle.weather === 'rain' ? 0.86 : battle.weather === 'mist' ? 0.90 : 1.0;
      const effRange = (stats.range + (u.onWall ? 125 : u.onHighGround && (u.role === 'missile' || u.role === 'horse_archer') ? 85 : 0)) * (isRangedRole && u.role !== 'siege' ? weatherRangeMult : 1.0);
      const hasAmmo = u.ammo === undefined || u.ammo > 0;

      if (isRangedRole && u.fireAtWill && hasAmmo && d <= effRange + 24) {
        u.facing = turnTowardAngle(u.facing, Math.atan2(target.y - u.y, target.x - u.x), dt * 4.8);
        if (!isPlayerManualHoldOrMove) { gx = u.x; gy = u.y; }
        if (u.attackCooldown <= 0) {
          if (u.ammo !== undefined && u.ammo > 0) u.ammo = Math.max(0, u.ammo - 1);
          u.attackCooldown = u.role === 'siege' ? 4.8 : stats.weapon === 'crossbow' ? 3.1 : 2.5;
          if (u.role !== 'siege') sound.playArrowVolley();
          const isSiegeShot = u.role === 'siege';
          const shots = isSiegeShot
            ? 1
            : Math.min(12, Math.max(7, Math.round((u.men / Math.max(1, u.maxMen)) * 12)));
          const dmgNorm = isSiegeShot ? 1 : 5 / shots;
          const baseDur = isSiegeShot ? 1.85 : stats.weapon === 'crossbow' ? 0.62 : 0.94;
          const spreadRightX = -Math.sin(u.facing);
          const spreadRightY = Math.cos(u.facing);
          for (let s = 0; s < shots; s++) {
            const volleyStr = Math.max(0.28, u.men / u.maxMen) * (1 + u.experience * 0.08) * (u.onHighGround ? 1.22 : 1.0);
            const lane = shots > 1 ? (s / (shots - 1) - 0.5) * 2 : 0;
            const sx = u.x + spreadRightX * (lane * 42 + (Math.random() - 0.5) * 14) + Math.cos(u.facing) * (Math.random() - 0.5) * 16;
            const sy = u.y + spreadRightY * (lane * 42 + (Math.random() - 0.5) * 14) + Math.sin(u.facing) * (Math.random() - 0.5) * 16;
            battle.projectiles.push({
              id: `pr_${Date.now()}_${s}_${Math.random()}`,
              kind: isSiegeShot ? 'boulder' : stats.weapon === 'crossbow' ? 'bolt' : 'arrow',
              side: u.side,
              startX: sx,
              startY: sy,
              x: sx,
              y: sy,
              z: u.onHighGround ? 38 : 24,
              targetX: target.x + (lane * 28) + (Math.random() - 0.5) * (isSiegeShot ? 20 : 34),
              targetY: target.y + (Math.random() - 0.5) * (isSiegeShot ? 16 : 30),
              progress: 0,
              duration: baseDur * (0.9 + Math.random() * 0.24),
              damage: stats.attack * volleyStr * (isSiegeShot ? 2.6 : 1.22) * dmgNorm,
              apDamage: stats.apDamage * (isSiegeShot ? 2.2 : 0.8) * dmgNorm,
              splash: isSiegeShot ? 85 : 38,
              color: isSiegeShot ? '#8c8373' : battle.fireArrows && battle.weather !== 'rain' ? '#fb923c' : '#f4e9cf',
              burning: isSiegeShot || (u.side === battle.playerSide && Boolean(battle.fireArrows) && battle.weather !== 'rain'),
            });
          }
        }
      } else if (!hasManualMove && d <= stats.range + (isPlayerHolding ? 42 : 30) && Boolean(u.onWall) === Boolean(target.onWall)) {
        if (!isPlayerHolding) { gx = u.x; gy = u.y; }
        u.facing = turnTowardAngle(u.facing, Math.atan2(target.y - u.y, target.x - u.x), dt * (u.role === 'cavalry' ? 4.4 : 5.2));
        if (u.attackCooldown <= 0) {
          u.attackCooldown = u.role === 'cavalry' ? 1.35 : u.role === 'polearm' ? 1.32 : 1.2;
          u.fatigue = Math.min(100, u.fatigue + 0.85);
          const ts = UNIT_STATS[target.type] ?? UNIT_STATS.spear_militia;
          // True Medieval II positional flanking vector: attacker position relative to defender facing!
          const attackVecAngle = Math.atan2(u.y - target.y, u.x - target.x);
          const facingDot = Math.cos(attackVecAngle - target.facing);
          const isRear = facingDot < -0.38;
          const isFlank = !isRear && Math.abs(facingDot) <= 0.38;
          const flankMult = isRear ? 1.62 : isFlank ? 1.36 : 1.0;

          let mult = 1.0;
          if (u.charging && (u.role === 'cavalry' || u.formation === 'wedge')) {
            mult = u.formation === 'wedge' ? 2.35 : 1.95;
            if (cmd) mult += cmd.command * 0.04;
            const targetBraced = !isRear && !isFlank && (ts.antiCavalry || target.formation === 'square' || target.shieldWall);
            if (targetBraced) {
              mult = 0.45;
              // Authentic spear/pike wall counter-impale against frontal cavalry charge!
              if (u.role === 'cavalry') {
                const impaleLoss = Math.max(0.6, (ts.antiCavalry ? 2.35 : 1.15) * (target.men / Math.max(1, target.maxMen)));
                u.men = Math.max(0, u.men - impaleLoss);
                u.morale = Math.max(0, u.morale - 6.5);
                u.lastHitTime = battle.elapsed;
                target.kills += impaleLoss;
              }
            }
            u.charging = false;
            sound.playCharge();
            pushBattleEvent(
              battle,
              target.x,
              target.y - 30,
              targetBraced ? (ts.antiCavalry && u.role === 'cavalry' ? 'IMPALED!' : 'BRACED!') : isRear ? 'REAR CHARGE!' : 'CAVALRY CHARGE!',
              targetBraced ? '#93c5fd' : isRear ? '#fb923c' : '#fde047'
            );
            particle(battle, target.x, target.y, 12, 0, 0, 0, 0.45, 18, 'rgba(235,205,135,0.72)', 'ring');
          }
          if (stats.antiCavalry && target.role === 'cavalry') mult *= 1.58;
          if (u.onHighGround && !target.onHighGround) mult *= 1.2;
          if (isRear) {
            target.rearAttackedUntil = battle.elapsed + 3.2;
            if (Math.random() < 0.28) pushBattleEvent(battle, target.x, target.y - 26, 'REAR ATTACK!', '#fb923c');
          } else if (isFlank) {
            target.flankedUntil = battle.elapsed + 2.8;
            if (Math.random() < 0.22) pushBattleEvent(battle, target.x, target.y - 26, 'FLANKED!', '#fcd34d');
          }
          if (target.formation === 'square') mult *= 0.82;
          const fatPen = 1 - u.fatigue * 0.0028;
          const activeFighters = Math.max(10, Math.min(u.men, 26));
          const basePower = (stats.attack * mult + stats.apDamage * 1.15) * (activeFighters / 20);
          const armorMit = 1 / (1 + Math.max(0, ts.armor * (target.shieldWall ? 1.45 : 1.0) - stats.apDamage * 0.6) * 0.11 + ts.defense * 0.045);
          const hpDmg = basePower * flankMult * fatPen * (1 + u.experience * 0.08) * 1.38 * armorMit;
          const lost = Math.max(0.18, hpDmg / Math.max(16, target.hpPerMan));
          target.men = Math.max(0, target.men - lost);
          u.kills += lost;
          const dreadBonus = cmd ? cmd.dread * 0.06 : 0;
          const moraleHit = (u.role === 'cavalry' ? 1.5 : 0.64) * (isRear ? 1.85 : isFlank ? 1.38 : 1.0) * (lost > 2.2 ? 1.22 : 1.0) + dreadBonus;
          target.morale = Math.max(0, target.morale - moraleHit);
          target.lastHitTime = battle.elapsed;
          sound.playSwordClash();
          particle(battle, (u.x + target.x) * 0.5, (u.y + target.y) * 0.5, 16, (Math.random() - 0.5) * 30, (Math.random() - 0.5) * 24, 42, 0.28, 3.0, '#f5cc7a', 'spark');
          if (Math.random() < 0.24) {
            decal(battle, target.x + (Math.random() - 0.5) * 32, target.y + (Math.random() - 0.5) * 22, 'corpse', 5.5, '#592020');
          }
        }
      } else if (!isPlayerManualHoldOrMove && (!u.guardMode || d < 250)) {
        // FIX: Notice target.y <= WALL_Y + 28 catches archers STANDING ON the wall!
        const targetOnOrBeyondWall =
          battle.isSiege &&
          u.side === 'attacker' &&
          !u.onWall &&
          u.y > WALL_Y + 22 &&
          (target.onWall || target.y <= WALL_Y + 28);
        if (targetOnOrBeyondWall) {
          const crossX = findNearestCrossingXForUnit(battle, u, u.x);
          if (crossX !== null) {
            if (!isMountedOrSiege(u) && target.onWall && !anyBreach) {
              // Infantry attacking wall archers via ladder/tower climbs up onto the wall!
              const sec = getIntactWallSectionAt(battle, crossX, 16);
              if (sec) {
                u.climbTargetWallId = sec.id;
                gx = crossX;
                gy = WALL_Y + 34;
              } else {
                gx = crossX;
                gy = WALL_Y - 110;
              }
            } else {
              // Route directly through the breached wall/gate coordinate!
              if (Math.abs(u.x - crossX) > 44) {
                gx = crossX;
                gy = WALL_Y + 46;
              } else {
                gx = crossX;
                gy = WALL_Y - 120;
              }
            }
          } else if (isMountedOrSiege(u)) {
            // Cavalry NEVER sits beneath intact archer walls! Pull safely to the flank.
            gx = u.x < BATTLE_W * 0.5 ? 280 : BATTLE_W - 280;
            gy = Math.max(WALL_Y + 350, u.y);
            u.targetUnitId = null;
          } else {
            gx = BATTLE_W * 0.5;
            gy = WALL_Y + 185;
          }
        } else {
          gx = target.x;
          gy = target.y;
        }
      }
    }

    // 5. Universal Siege Wall-Crossing Pathing Guard (strictly unit-type aware!)
    if (battle.isSiege && !u.onWall && u.climbTargetWallId === null) {
      const wantCross =
        (u.y > WALL_Y + 26 && gy <= WALL_Y + 18) ||
        (u.y < WALL_Y - 26 && gy >= WALL_Y - 18);
      if (wantCross && !canUnitCrossWallAtX(battle, u, gx)) {
        const crossX = findNearestCrossingXForUnit(battle, u, u.x);
        if (crossX !== null) {
          if (Math.abs(u.x - crossX) > 42) {
            // Slide cleanly ALONG the wall outside the arrow-wall trap toward the breach!
            gx = crossX;
            gy = u.y > WALL_Y ? WALL_Y + 52 : WALL_Y - 52;
          } else {
            gx = crossX;
            gy = u.y > WALL_Y ? WALL_Y - 95 : WALL_Y + 95;
          }
        } else if (isMountedOrSiege(u) && u.side === 'attacker') {
          // Hold cavalry safely out of wall arrow range until a breach opens
          gx = u.x < BATTLE_W * 0.5 ? 280 : BATTLE_W - 280;
          gy = WALL_Y + 350;
        } else {
          gx = u.x;
          gy = u.y > WALL_Y ? WALL_Y + 82 : WALL_Y - 82;
        }
      }
    }

    const dx = gx - u.x;
    const dy = gy - u.y;
    const dist = Math.hypot(dx, dy);
    if (dist > 6) {
      const formSpd = u.formation === 'square' ? 0.65 : u.formation === 'wedge' ? 1.12 : 1.0;
      const runMult = u.running === false ? 0.72 : 1.24;
      let waterMult = 1.0;
      if (battle.river && Math.abs(u.y - battle.river.y) <= battle.river.halfWidth) {
        const onBridge = Math.abs(u.x - battle.river.bridgeX) <= battle.river.bridgeHalfW;
        const onFord = battle.river.fordXs.some((fx) => Math.abs(u.x - fx) <= battle.river!.fordHalfW);
        if (!onBridge && !onFord) {
          waterMult = 0.58;
          u.fatigue = Math.min(100, u.fatigue + dt * 1.4);
        }
      }
      const spd = stats.speed * runMult * formSpd * waterMult * (u.charging ? 1.48 : u.shieldWall ? 0.72 : 1.0) * (1 - u.fatigue * 0.002);
      const step = Math.min(dist, spd * dt);
      const nx = u.x + (dx / dist) * step;
      let ny = u.y + (dy / dist) * step;

      if (battle.isSiege && !u.onWall) {
        const crossingWall =
          (u.y > WALL_Y + 22 && ny <= WALL_Y + 22) ||
          (u.y < WALL_Y - 22 && ny >= WALL_Y - 22);
        if (crossingWall && !canUnitCrossWallAtX(battle, u, nx)) {
          ny = u.y > WALL_Y ? WALL_Y + 24 : WALL_Y - 24;
        }
      }

      u.x = nx;
      u.y = ny;
      const moveAngle = Math.atan2(dy, dx);
      u.facing = turnTowardAngle(
        u.facing,
        moveAngle,
        dt * (u.role === 'cavalry' || u.role === 'horse_archer' ? 7.2 : u.role === 'siege' ? 3.2 : 8.4)
      );
      if (u.charging || (u.running !== false && u.role !== 'siege')) {
        const rainFat = battle.weather === 'rain' ? 1.22 : 1.0;
        u.fatigue = Math.min(100, u.fatigue + dt * (u.charging ? 1.6 : 0.75) * rainFat);
      }
      if (Math.random() < (u.role === 'cavalry' ? 0.28 : 0.16)) {
        particle(battle, u.x - Math.cos(u.facing) * 14, u.y - Math.sin(u.facing) * 14, 2, -Math.cos(u.facing) * 14, -Math.sin(u.facing) * 14, 12, 0.48, u.role === 'cavalry' ? 7 : 5, 'rgba(195,176,142,0.42)', 'dust');
      }
    }

    u.x = Math.max(55, Math.min(BATTLE_W - 55, u.x));
    u.y = Math.max(70, Math.min(BATTLE_H - 65, u.y));
  }

  for (let i = 0; i < battle.units.length; i++) {
    const a = battle.units[i];
    if (a.men <= 0 || a.routing || a.onWall) continue;
    for (let j = i + 1; j < battle.units.length; j++) {
      const b = battle.units[j];
      if (b.men <= 0 || b.routing || b.onWall) continue;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const d = Math.hypot(dx, dy);
      const md = a.side === b.side ? 56 : 38;
      if (d > 0.1 && d < md) {
        const aHold = a.side === battle.playerSide && a.manualOrder && a.orderQueueKind === 'hold';
        const bHold = b.side === battle.playerSide && b.manualOrder && b.orderQueueKind === 'hold';
        const push = (md - d) * 0.22;
        if (!aHold && !bHold) {
          a.x -= (dx / d) * push; a.y -= (dy / d) * push;
          b.x += (dx / d) * push; b.y += (dy / d) * push;
        } else if (aHold && !bHold) {
          b.x += (dx / d) * push * 1.4; b.y += (dy / d) * push * 1.4;
        } else if (!aHold && bHold) {
          a.x -= (dx / d) * push * 1.4; a.y -= (dy / d) * push * 1.4;
        } else {
          // Both holding: minimal separation so formations never slide far off their ordered spot
          a.x -= (dx / d) * push * 0.2; a.y -= (dy / d) * push * 0.2;
          b.x += (dx / d) * push * 0.2; b.y += (dy / d) * push * 0.2;
        }
      }
    }
  }

  let squareCaptured = false;
  if (battle.isSiege && battle.townSquare) {
    const sq = battle.townSquare;
    const attIn = battle.units.some((u) => u.side === 'attacker' && u.men > 0 && !u.routing && Math.hypot(u.x - sq.x, u.y - sq.y) <= sq.radius);
    const defIn = battle.units.some((u) => u.side === 'defender' && u.men > 0 && !u.routing && Math.hypot(u.x - sq.x, u.y - sq.y) <= sq.radius);
    if (attIn && !defIn) {
      sq.heldBy = 'attacker';
      sq.captureProgress = Math.min(100, sq.captureProgress + dt * 5.0);
      if (sq.captureProgress >= 100) squareCaptured = true;
    } else if (defIn && !attIn) {
      sq.heldBy = 'defender';
      sq.captureProgress = Math.max(0, sq.captureProgress - dt * 4.0);
    } else if (attIn && defIn) {
      sq.heldBy = 'contested';
    }
  }

  // Authentic Medieval II Commander Slain morale shock!
  if (!battle.attackerGeneralSlain) {
    const attBg = battle.units.find((u) => u.side === 'attacker' && u.commanderBodyguard);
    if (attBg && (attBg.men <= 0 || attBg.routing)) {
      battle.attackerGeneralSlain = true;
      pushBattleEvent(battle, attBg.x, attBg.y - 36, `${attName.toUpperCase()} GENERAL SLAIN!`, '#fbbf24');
      sound.playWarHorn();
      for (const a of battle.units) {
        if (a.side === 'attacker' && a.men > 0) a.morale = Math.max(0, a.morale - 18);
      }
    }
  }
  if (!battle.defenderGeneralSlain) {
    const defBg = battle.units.find((u) => u.side === 'defender' && u.commanderBodyguard);
    if (defBg && (defBg.men <= 0 || defBg.routing)) {
      battle.defenderGeneralSlain = true;
      pushBattleEvent(battle, defBg.x, defBg.y - 36, `${defName.toUpperCase()} GENERAL SLAIN!`, '#fbbf24');
      sound.playWarHorn();
      for (const d of battle.units) {
        if (d.side === 'defender' && d.men > 0) d.morale = Math.max(0, d.morale - 18);
      }
    }
  }

  const timeExpired = Boolean(battle.timeLimitSec && battle.timeLimitSec > 0 && battle.elapsed >= battle.timeLimitSec);
  const attA = battle.units.filter((u) => u.side === 'attacker' && u.men > 0 && !u.routing);
  const defA = battle.units.filter((u) => u.side === 'defender' && u.men > 0 && !u.routing);
  if (attA.length === 0 || defA.length === 0 || squareCaptured || timeExpired) {
    const attWon = !timeExpired && (squareCaptured || (defA.length === 0 && attA.length > 0));
    const attL = battle.units.filter((u) => u.side === 'attacker').reduce((s, u) => s + Math.round(u.maxMen - Math.max(0, u.men)), 0);
    const defL = battle.units.filter((u) => u.side === 'defender').reduce((s, u) => s + Math.round(u.maxMen - Math.max(0, u.men)), 0);
    battle.outcome = {
      winnerSide: attWon ? 'attacker' : 'defender',
      winnerFactionId: attWon ? battle.attackerFactionId : battle.defenderFactionId,
      attackerLosses: attL,
      defenderLosses: defL,
      lootGold: attWon ? 320 + Math.round(defL * 0.7) : 100,
      capturedSettlement: attWon && battle.isSiege,
      summary: timeExpired
        ? `${defName} outlasted the assault until nightfall and held the field!`
        : squareCaptured
        ? `${attName} captured the Town Square and seized the stronghold!`
        : attWon
        ? `${attName} shattered the enemy battle line.`
        : `${defName} held the settlement and broke the assault.`,
    };
    if (attWon === (battle.playerSide === 'attacker')) sound.playFanfare();
    else sound.playWarHorn();
  }
}

export function triggerRally(
  battle: ActiveBattle,
  unitIds: string[]
): { count: number; cooldownLeft: number } {
  let count = 0;
  let minCd = Infinity;
  for (const id of unitIds) {
    const u = battle.units.find((bu) => bu.id === id);
    if (!u || u.men <= 0) continue;
    if (u.rallyCooldown > 0) {
      minCd = Math.min(minCd, u.rallyCooldown);
      continue;
    }
    const cmd = u.side === 'attacker' ? battle.attackerCommander : battle.defenderCommander;
    const stars = cmd?.command ?? 2;
    u.rallyCooldown = Math.max(8, 15 - stars * 0.7);
    const radius = 280 + stars * 24;
    particle(battle, u.x, u.y, 8, 0, 0, 0, 0.75, 34, 'rgba(235,205,130,0.82)', 'ring');
    for (const ally of battle.units) {
      if (ally.side === u.side && ally.men > 0 && !ally.shattered && Math.hypot(ally.x - u.x, ally.y - u.y) < radius) {
        ally.morale = Math.min(ally.maxMorale, ally.morale + 32 + stars * 2.5);
        if (ally.routing && ally.morale > 18) {
          ally.routing = false;
          ally.targetX = ally.x;
          ally.targetY = ally.y;
          ally.manualOrder = true;
          ally.orderQueueKind = 'hold';
          pushBattleEvent(battle, ally.x, ally.y - 24, 'RALLIED!', '#86efac');
        }
        count++;
      }
    }
  }
  if (count > 0) sound.playWarHorn();
  else sound.playReject();
  return { count, cooldownLeft: count === 0 && Number.isFinite(minCd) ? Math.ceil(minCd) : 0 };
}

export function issueOrderStop(battle: ActiveBattle, unitIds: string[]): number {
  let count = 0;
  for (const id of unitIds) {
    const u = battle.units.find((bu) => bu.id === id);
    if (!u || u.men <= 0 || u.routing) continue;
    u.targetX = u.x;
    u.targetY = u.y;
    u.targetUnitId = null;
    u.climbTargetWallId = null;
    u.charging = false;
    u.feignedRetreat = false;
    u.feignedTimer = 0;
    u.skirmishMode = false; // Explicit HOLD strictly pins the unit here!
    u.manualOrder = true;
    u.orderQueueKind = 'hold';
    u.guardMode = true;
    count++;
  }
  return count;
}

export function issueOrderRetreat(battle: ActiveBattle, unitIds: string[]): number {
  let count = 0;
  for (const id of unitIds) {
    const u = battle.units.find((bu) => bu.id === id);
    if (!u || u.men <= 0 || u.routing || u.side !== battle.playerSide) continue;
    u.targetUnitId = null;
    u.climbTargetWallId = null;
    u.charging = false;
    u.shieldWall = false;
    u.manualOrder = false;
    u.orderQueueKind = 'move';
    u.feignedRetreat = true;
    u.feignedTimer = 5;
    u.running = true;
    if (u.onWall) {
      u.onWall = false;
      u.onHighGround = false;
      u.y = u.side === 'defender' ? WALL_Y - 52 : WALL_Y + 52;
    }
    count++;
  }
  return count;
}

export function issueOrderEngageNearest(battle: ActiveBattle, unitIds: string[]): number {
  let engaged = 0;
  for (const id of unitIds) {
    const u = battle.units.find((bu) => bu.id === id);
    if (!u || u.men <= 0 || u.routing || u.side !== battle.playerSide) continue;
    const unitCanCross = hasAnyCrossingForUnit(battle, u);
    let best: BattleUnit | null = null;
    let bestD = Infinity;
    for (const e of battle.units) {
      if (e.side === u.side || e.men <= 0 || e.routing) continue;
      if (battle.isSiege && u.side === 'attacker' && isMountedOrSiege(u) && u.role !== 'siege' && !unitCanCross && e.y <= WALL_Y + 28) {
        continue;
      }
      const d = Math.hypot(e.x - u.x, e.y - u.y);
      if (d < bestD) { bestD = d; best = e; }
    }
    u.charging = false; // Engage advances steadily in formation (preserves stamina!)
    u.feignedRetreat = false;
    u.feignedTimer = 0;
    u.guardMode = false;
    u.manualOrder = false;
    u.climbTargetWallId = null;
    if (u.onWall && best && Math.abs(best.y - WALL_Y) > 48 && u.role !== 'missile') {
      u.onWall = false;
      u.onHighGround = false;
      u.y = u.side === 'defender' ? WALL_Y - 46 : WALL_Y + 46;
    }
    if (best) {
      u.orderQueueKind = 'attack';
      u.targetUnitId = best.id;
      u.targetX = best.x;
      u.targetY = best.y;
      engaged++;
    } else if (battle.isSiege && u.side === 'attacker' && isMountedOrSiege(u) && !unitCanCross) {
      u.orderQueueKind = 'hold';
      u.manualOrder = true;
      u.guardMode = true;
      u.targetX = u.x < BATTLE_W * 0.5 ? 280 : BATTLE_W - 280;
      u.targetY = WALL_Y + 350;
    } else {
      u.orderQueueKind = 'move';
      u.manualOrder = true;
      u.targetY = u.side === 'attacker' ? Math.max(90, u.y - 220) : Math.min(BATTLE_H - 90, u.y + 220);
    }
  }
  return engaged;
}

export function issueOrderChargeNearest(battle: ActiveBattle, unitIds: string[]): number {
  let charged = 0;
  for (const id of unitIds) {
    const u = battle.units.find((bu) => bu.id === id);
    if (!u || u.men <= 0 || u.routing || u.side !== battle.playerSide) continue;
    const unitCanCross = hasAnyCrossingForUnit(battle, u);
    let best: BattleUnit | null = null;
    let bestD = Infinity;
    for (const e of battle.units) {
      if (e.side === u.side || e.men <= 0 || e.routing) continue;
      if (battle.isSiege && u.side === 'attacker' && isMountedOrSiege(u) && u.role !== 'siege' && !unitCanCross && e.y <= WALL_Y + 28) {
        continue;
      }
      const d = Math.hypot(e.x - u.x, e.y - u.y);
      if (d < bestD) { bestD = d; best = e; }
    }
    u.charging = true;
    u.running = true;
    u.shieldWall = false;
    u.guardMode = false;
    u.manualOrder = false;
    u.feignedRetreat = false;
    u.feignedTimer = 0;
    u.climbTargetWallId = null;
    if (best) {
      u.orderQueueKind = 'attack';
      u.targetUnitId = best.id;
      u.targetX = best.x;
      u.targetY = best.y;
      charged++;
    } else if (battle.isSiege && u.side === 'attacker' && isMountedOrSiege(u) && !unitCanCross) {
      u.charging = false;
      u.orderQueueKind = 'hold';
      u.manualOrder = true;
      u.guardMode = true;
      u.targetX = u.x < BATTLE_W * 0.5 ? 280 : BATTLE_W - 280;
      u.targetY = WALL_Y + 350;
    } else {
      u.orderQueueKind = 'move';
      u.manualOrder = true;
      u.targetY = u.side === 'attacker' ? Math.max(90, u.y - 260) : Math.min(BATTLE_H - 90, u.y + 260);
    }
  }
  return charged;
}
