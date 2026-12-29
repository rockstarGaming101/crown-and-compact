import {
  ActiveBattle,
  Army,
  ArmyGroupPreset,
  ArmyLayoutPreset,
  ArmyStancePreset,
  BattleCommanderSnapshot,
  BattleFormation,
  BattleTerrainFeature,
  BattleUnit,
  GameState,
  Regiment,
  Settlement,
  SquadAiMode,
} from './types';
import {
  UNIT_STATS,
  getEffectiveUnitArmor,
  getUnitBaseArmorTier,
  isFirearmWeapon,
  isGunpowderArtilleryWeapon,
} from './worldData';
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
    if (!u.guardMode) {
      u.guardAnchorX = undefined;
      u.guardAnchorY = undefined;
    }
    u.running = true;
    releaseSquadAiForUnits(battle, [u.id]);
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
  battle.squads[slot] = { id: slot, name: `Squad ${slot}`, unitIds: valid, locked: true, aiControlled: false, aiMode: 'manual' };
  return valid.length;
}

export const FORMATION_INFO: Record<
  BattleFormation,
  { label: string; shortCode: string; shortDesc: string }
> = {
  line: { label: 'Line', shortCode: '', shortDesc: 'Balanced rank-and-file frontage' },
  loose: { label: 'Loose', shortCode: 'LSE', shortDesc: 'Spread ranks: −45% missile hits' },
  square: { label: 'Square', shortCode: 'SQR', shortDesc: 'Tight block: braces against cavalry' },
  wedge: { label: 'Wedge', shortCode: 'WDG', shortDesc: 'Cavalry arrowhead: +10 Atk charge, −5 Def' },
  shield_wall: { label: 'Shield Wall', shortCode: 'SHW', shortDesc: 'Locked shields: +10 Def & missile block, slower' },
  pike_wall: { label: 'Pike Wall', shortCode: 'PIK', shortDesc: 'Lowered pikes: halts & impales cavalry charges' },
  schiltrom: { label: 'Schiltrom', shortCode: 'SCH', shortDesc: '360° spear ring: immune to flanks, weak to artillery' },
};

export function getAvailableFormations(u: BattleUnit): BattleFormation[] {
  const s = UNIT_STATS[u.type];
  if (u.role === 'siege') return ['line'];
  if (u.role === 'cavalry') return ['line', 'wedge', 'loose'];
  if (u.role === 'horse_archer') return ['line', 'loose', 'wedge'];
  if (u.role === 'missile') return ['line', 'loose'];
  if (u.role === 'polearm' || s?.antiCavalry) {
    return ['line', 'pike_wall', 'schiltrom', 'square', 'loose'];
  }
  return ['line', 'shield_wall', 'square', 'loose'];
}

export function setUnitFormation(
  battle: ActiveBattle,
  unitIds: string[],
  formation: BattleFormation
): { count: number; message: string } {
  let count = 0;
  for (const id of unitIds) {
    const u = battle.units.find((bu) => bu.id === id);
    if (!u || u.men <= 0 || u.routing) continue;
    const allowed = getAvailableFormations(u);
    if (!allowed.includes(formation)) continue;
    u.formation = formation;
    u.shieldWall = formation === 'shield_wall';
    if (formation === 'shield_wall' || formation === 'pike_wall' || formation === 'schiltrom' || formation === 'square') {
      u.charging = false;
    }
    count++;
  }
  const info = FORMATION_INFO[formation];
  return {
    count,
    message: count > 0
      ? `${info.label} (${count}): ${info.shortDesc}`
      : `Selected units cannot form ${info.label}`,
  };
}

export function canDeployStakes(u: BattleUnit): boolean {
  if (u.men <= 0 || u.routing || u.onWall) return false;
  return u.role === 'missile' && (u.stakesRemaining ?? 0) > 0;
}

export function deployWoodenStakes(
  battle: ActiveBattle,
  unitIds: string[]
): { count: number; message: string } {
  if (!battle.stakeTraps) battle.stakeTraps = [];
  let count = 0;
  for (const id of unitIds) {
    const u = battle.units.find((bu) => bu.id === id);
    if (!u || !canDeployStakes(u)) continue;
    const fx = u.x + Math.cos(u.facing) * 52;
    const fy = u.y + Math.sin(u.facing) * 52;
    battle.stakeTraps.push({
      id: `stk_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      side: u.side,
      x: Math.max(70, Math.min(BATTLE_W - 70, fx)),
      y: Math.max(90, Math.min(BATTLE_H - 90, fy)),
      facing: u.facing,
      halfWidth: 48,
      hp: 120,
      maxHp: 120,
      placedByUnitId: u.id,
    });
    u.stakesRemaining = Math.max(0, (u.stakesRemaining ?? 1) - 1);
    pushBattleEvent(battle, fx, fy - 24, 'STAKES PLANTED!', '#fde68a');
    count++;
  }
  if (count > 0) sound.playClick();
  return {
    count,
    message: count > 0
      ? `Planted wooden stakes in front of ${count} archer regiment${count > 1 ? 's' : ''}!`
      : 'No eligible archers with stakes ready (must be off walls).',
  };
}

export const SQUAD_AI_INFO: Record<
  Exclude<SquadAiMode, 'manual'>,
  { label: string; shortDesc: string }
> = {
  balanced: { label: 'Balanced', shortDesc: 'Skirmishers kite, infantry screens, cavalry flanks' },
  skirmish: { label: 'Skirmish', shortDesc: 'Fire at range, retreat from charges, dodge volleys' },
  defend: { label: 'Defend', shortDesc: 'Hold line strictly, brace shields, never chase' },
  attack: { label: 'Attack', shortDesc: 'Advance aggressively, flank & charge exposed foes' },
};

export function getUnitAiSquad(battle: ActiveBattle, u: BattleUnit) {
  if (!u.squadId || !battle.squads) return null;
  const sq = battle.squads[u.squadId];
  if (!sq || !sq.aiControlled || !sq.aiMode || sq.aiMode === 'manual') return null;
  return sq;
}

export function setSquadAiControl(
  battle: ActiveBattle,
  slot: number,
  aiControlled: boolean,
  mode?: SquadAiMode
): { ok: boolean; message: string } {
  const sq = battle.squads?.[slot];
  if (!sq) return { ok: false, message: `Squad ${slot} is empty.` };
  const aliveUnits = battle.units.filter((u) => sq.unitIds.includes(u.id) && u.men > 0 && !u.routing);
  if (aliveUnits.length === 0) {
    delete battle.squads![slot];
    return { ok: false, message: `Squad ${slot} has no active units.` };
  }

  if (!aiControlled || mode === 'manual') {
    sq.aiControlled = false;
    sq.aiMode = 'manual';
    for (const u of aliveUnits) {
      u.targetUnitId = null;
      u.targetX = u.x;
      u.targetY = u.y;
      u.manualOrder = true;
      u.orderQueueKind = 'hold';
      u.guardMode = true;
      u.guardAnchorX = u.x;
      u.guardAnchorY = u.y;
      u.charging = false;
    }
    return { ok: true, message: `Squad ${slot} returned to manual control.` };
  }

  const nextMode: Exclude<SquadAiMode, 'manual'> =
    mode ?? (sq.aiMode && sq.aiMode !== 'manual' ? sq.aiMode : 'balanced');

  sq.aiControlled = true;
  sq.aiMode = nextMode;

  for (const u of aliveUnits) {
    const isRanged = u.role === 'missile' || u.role === 'horse_archer' || u.role === 'siege';
    u.manualOrder = false;
    u.orderQueueKind = undefined;
    u.feignedRetreat = false;
    u.feignedTimer = 0;

    if (nextMode === 'defend') {
      u.guardMode = true;
      u.guardAnchorX = u.x;
      u.guardAnchorY = u.y;
      u.targetUnitId = null;
      u.charging = false;
      if (isRanged) u.fireAtWill = true;
      u.skirmishMode = false;
    } else if (nextMode === 'skirmish') {
      u.guardMode = false;
      u.guardAnchorX = undefined;
      u.guardAnchorY = undefined;
      if (isRanged) {
        u.fireAtWill = true;
        u.skirmishMode = u.role !== 'siege';
      } else if (u.role === 'cavalry') {
        u.skirmishMode = true;
      }
    } else if (nextMode === 'attack') {
      u.guardMode = false;
      u.guardAnchorX = undefined;
      u.guardAnchorY = undefined;
      if (isRanged) {
        u.fireAtWill = true;
        u.skirmishMode = u.role === 'horse_archer';
      }
    } else {
      // balanced
      u.guardAnchorX = nextMode === 'balanced' && (u.role === 'infantry' || u.role === 'polearm') ? u.x : undefined;
      u.guardAnchorY = nextMode === 'balanced' && (u.role === 'infantry' || u.role === 'polearm') ? u.y : undefined;
      u.guardMode = u.role === 'infantry' || u.role === 'polearm';
      if (isRanged) {
        u.fireAtWill = true;
        u.skirmishMode = u.role !== 'siege';
      }
    }
  }

  return {
    ok: true,
    message: `Squad ${slot} AI Commander: ${SQUAD_AI_INFO[nextMode].label}`,
  };
}

export function releaseSquadAiForUnits(battle: ActiveBattle, unitIds: string[]): number[] {
  if (!battle.squads) return [];
  const released: number[] = [];
  for (const key of Object.keys(battle.squads)) {
    const slot = Number(key);
    const sq = battle.squads[slot];
    if (sq && sq.aiControlled && sq.unitIds.some((id) => unitIds.includes(id))) {
      sq.aiControlled = false;
      sq.aiMode = 'manual';
      released.push(slot);
    }
  }
  return released;
}

export function setUnitGuardMode(battle: ActiveBattle, unitIds: string[], on: boolean): number {
  let count = 0;
  for (const id of unitIds) {
    const u = battle.units.find((bu) => bu.id === id);
    if (!u || u.men <= 0 || u.routing) continue;
    u.guardMode = on;
    if (on) {
      u.guardAnchorX = u.x;
      u.guardAnchorY = u.y;
      u.targetX = u.x;
      u.targetY = u.y;
      u.targetUnitId = null;
      u.manualOrder = true;
      u.orderQueueKind = 'hold';
      u.charging = false;
    } else {
      u.guardAnchorX = undefined;
      u.guardAnchorY = undefined;
    }
    count++;
  }
  return count;
}

export function setUnitSkirmishMode(battle: ActiveBattle, unitIds: string[], on: boolean): number {
  let count = 0;
  for (const id of unitIds) {
    const u = battle.units.find((bu) => bu.id === id);
    if (!u || u.men <= 0 || u.routing) continue;
    u.skirmishMode = on;
    if (on) {
      if (u.orderQueueKind === 'hold') {
        u.manualOrder = false;
        u.orderQueueKind = undefined;
      }
      u.guardMode = false;
      u.guardAnchorX = undefined;
      u.guardAnchorY = undefined;
    }
    count++;
  }
  return count;
}

export function setUnitFireAtWill(battle: ActiveBattle, unitIds: string[], on: boolean): number {
  let count = 0;
  for (const id of unitIds) {
    const u = battle.units.find((bu) => bu.id === id);
    if (!u || u.men <= 0 || u.routing) continue;
    u.fireAtWill = on;
    count++;
  }
  return count;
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

const DEFAULT_BATTLE_PLAN_KEY = 'cc_default_battle_plan';

export interface DefaultBattlePlan {
  layout: ArmyLayoutPreset;
  stance: ArmyStancePreset;
  group: ArmyGroupPreset;
}

export function loadDefaultBattlePlan(): DefaultBattlePlan {
  const fallback: DefaultBattlePlan = { layout: 'balanced', stance: 'defensive', group: 'role_groups' };
  try {
    if (typeof window === 'undefined' || !window.localStorage) return fallback;
    const raw = window.localStorage.getItem(DEFAULT_BATTLE_PLAN_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<DefaultBattlePlan>;
    const validLayouts = new Set<string>(['balanced', 'cavalry_flanks', 'archer_screen', 'spear_wall', 'refused_right', 'triple_line', 'wedge_charge', 'circle_defense']);
    const validStances = new Set<string>(['defensive', 'skirmish', 'aggressive', 'anti_cavalry']);
    const validGroups = new Set<string>(['none', 'role_groups', 'ai_wings', 'ai_full']);
    return {
      layout: parsed.layout && validLayouts.has(parsed.layout) ? parsed.layout : fallback.layout,
      stance: parsed.stance && validStances.has(parsed.stance) ? parsed.stance : fallback.stance,
      group: parsed.group && validGroups.has(parsed.group) ? parsed.group : fallback.group,
    };
  } catch {
    return fallback;
  }
}

export function saveDefaultBattlePlan(plan: Partial<DefaultBattlePlan>) {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    const current = loadDefaultBattlePlan();
    const next: DefaultBattlePlan = {
      layout: plan.layout ?? current.layout,
      stance: plan.stance ?? current.stance,
      group: plan.group ?? current.group,
    };
    window.localStorage.setItem(DEFAULT_BATTLE_PLAN_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota or restricted-mode errors
  }
}

export const ARMY_LAYOUT_PRESETS: Array<{ id: ArmyLayoutPreset; label: string; desc: string }> = [
  { id: 'balanced', label: 'Balanced Line', desc: 'Infantry center, archers behind, cavalry on flanks' },
  { id: 'cavalry_flanks', label: 'Hammer & Anvil', desc: 'Tight center line with wide forward cavalry wings' },
  { id: 'archer_screen', label: 'Archer Screen', desc: 'Missiles forward to harass behind main line' },
  { id: 'spear_wall', label: 'Defensive Wall', desc: 'Packed polearms & shields braced in deep wall' },
  { id: 'refused_right', label: 'Refused Flank', desc: 'Diagonal echelon swinging strong right wing' },
  { id: 'triple_line', label: 'Triple Echelon', desc: 'Three ranked lines with knights in reserve' },
  { id: 'wedge_charge', label: 'Spearhead', desc: 'Pointed V vanguard led by shock cavalry' },
  { id: 'circle_defense', label: 'All-Round Box', desc: 'Outward-facing square guarding center missiles' },
];

export const ARMY_STANCE_PRESETS: Array<{ id: ArmyStancePreset; label: string; desc: string }> = [
  { id: 'defensive', label: 'Hold & Brace', desc: 'Guard mode + Shield/Pike wall, fire at will' },
  { id: 'skirmish', label: 'Skirmish & Kite', desc: 'Loose archers evade charges, infantry guards' },
  { id: 'aggressive', label: 'Shock Assault', desc: 'Cavalry in Wedge, ready to advance freely' },
  { id: 'anti_cavalry', label: 'Anti-Cavalry', desc: 'Pike wall & Schiltrom braced against horses' },
];

export const ARMY_GROUP_PRESETS: Array<{ id: ArmyGroupPreset; label: string; desc: string }> = [
  { id: 'none', label: 'Manual', desc: 'No groups — command every regiment yourself' },
  { id: 'role_groups', label: 'By Role', desc: 'S1 Inf, S2 Archers, S3 Cav, S4 Siege (Manual)' },
  { id: 'ai_wings', label: 'AI Commanders', desc: 'S1 Defend, S2 Skirmish, S3 Attack, S4 Balanced' },
  { id: 'ai_full', label: 'Full AI Plan', desc: 'Balanced line, skirmishing bows, flanking cav' },
];

export function computeDeploymentZone(
  isSiege: boolean,
  playerSide: 'attacker' | 'defender' | null
): { minX: number; maxX: number; minY: number; maxY: number } {
  if (isSiege) {
    if (playerSide === 'defender') {
      return { minX: FORT_LEFT_X + 55, maxX: FORT_RIGHT_X - 55, minY: 165, maxY: WALL_Y - 58 };
    }
    return { minX: 110, maxX: BATTLE_W - 110, minY: WALL_Y + 260, maxY: BATTLE_H - 115 };
  }
  if (playerSide === 'defender') {
    return { minX: 110, maxX: BATTLE_W - 110, minY: 120, maxY: 880 };
  }
  return { minX: 110, maxX: BATTLE_W - 110, minY: 1200, maxY: BATTLE_H - 110 };
}

export function clampToDeploymentZone(
  battle: ActiveBattle,
  x: number,
  y: number
): { x: number; y: number } {
  const z = battle.deploymentZone ?? computeDeploymentZone(battle.isSiege, battle.playerSide);
  return {
    x: Math.max(z.minX, Math.min(z.maxX, x)),
    y: Math.max(z.minY, Math.min(z.maxY, y)),
  };
}

export function applyArmyLayoutPreset(battle: ActiveBattle, preset: ArmyLayoutPreset): number {
  const side = battle.playerSide;
  if (!side) return 0;
  const units = battle.units.filter((u) => u.side === side && u.men > 0);
  if (units.length === 0) return 0;

  battle.armyLayoutPreset = preset;
  const z = battle.deploymentZone ?? computeDeploymentZone(battle.isSiege, side);
  battle.deploymentZone = z;

  const isAtt = side === 'attacker';
  const dirToEnemy = isAtt ? -1 : 1; // attacker faces north (-Y), defender faces south (+Y)
  const baseFacing = isAtt ? -Math.PI / 2 : Math.PI / 2;
  const centerX = (z.minX + z.maxX) * 0.5;
  const zoneW = z.maxX - z.minX;
  const zoneH = z.maxY - z.minY;
  // Front edge faces enemy, rear edge is behind
  const frontY = isAtt ? z.minY + Math.min(95, zoneH * 0.18) : z.maxY - Math.min(95, zoneH * 0.18);
  const placeUnit = (u: BattleUnit, px: number, py: number, facing = baseFacing, keepWall = false) => {
    if (keepWall && battle.isSiege && side === 'defender' && u.onWall) {
      u.facing = facing;
      u.targetX = u.x;
      u.targetY = u.y;
      return;
    }
    const clamped = clampToDeploymentZone(battle, px, py);
    u.onWall = false;
    u.onHighGround = false;
    u.x = clamped.x;
    u.y = clamped.y;
    u.targetX = clamped.x;
    u.targetY = clamped.y;
    u.facing = facing;
    if (u.guardMode) {
      u.guardAnchorX = clamped.x;
      u.guardAnchorY = clamped.y;
    }
  };

  // Helper to lay out a list horizontally around centerX
  const spreadRow = (list: BattleUnit[], rowY: number, maxGap = 155, facing = baseFacing, wallOk = false) => {
    const n = list.length;
    if (n === 0) return;
    const gap = Math.min(maxGap, Math.max(92, (zoneW - 140) / Math.max(1, n)));
    list.forEach((u, i) => {
      const x = centerX + (i - (n - 1) * 0.5) * gap;
      placeUnit(u, x, rowY, facing, wallOk);
    });
  };

  const inf = units.filter((u) => u.role === 'infantry' || u.role === 'polearm');
  const mis = units.filter((u) => u.role === 'missile');
  const cav = units.filter((u) => u.role === 'cavalry' || u.role === 'horse_archer');
  const sie = units.filter((u) => u.role === 'siege');

  // If defending a siege, keep archers on intact stone ramparts automatically!
  const intactWalls = battle.isSiege && side === 'defender' && battle.wallSections
    ? battle.wallSections.filter((w) => !w.isGate && w.hp > 0)
    : [];
  const wallArchers: BattleUnit[] = [];
  const groundMis: BattleUnit[] = [];
  if (intactWalls.length > 0 && preset !== 'circle_defense') {
    mis.forEach((u, idx) => {
      if (idx < intactWalls.length) {
        const sec = intactWalls[idx];
        u.onWall = true;
        u.onHighGround = true;
        u.x = clampXInsideWallSection(sec, (sec.x1 + sec.x2) * 0.5, 62);
        u.y = WALL_Y;
        u.targetX = u.x;
        u.targetY = WALL_Y;
        u.facing = Math.PI / 2;
        wallArchers.push(u);
      } else {
        groundMis.push(u);
      }
    });
  } else {
    groundMis.push(...mis);
  }

  const backStep = -dirToEnemy; // +1 for attacker (south), -1 for defender (north)
  const splitFlanks = (list: BattleUnit[], wingY: number, startOffsetX: number, gap = 128) => {
    list.forEach((u, i) => {
      const isLeft = i % 2 === 0;
      const tier = Math.floor(i / 2);
      const sx = centerX + (isLeft ? -1 : 1) * (startOffsetX + tier * gap);
      placeUnit(u, sx, wingY, baseFacing);
    });
  };

  if (preset === 'balanced') {
    spreadRow(inf, frontY + backStep * 75, 148);
    spreadRow(groundMis, frontY + backStep * 200, 148);
    const halfSpan = Math.max(220, Math.min(zoneW * 0.38, Math.max(2, inf.length) * 88 + 115));
    splitFlanks(cav, frontY + backStep * 95, halfSpan, 128);
    spreadRow(sie, frontY + backStep * 320, 165);
  } else if (preset === 'cavalry_flanks') {
    spreadRow(inf, frontY + backStep * 115, 120);
    spreadRow(groundMis, frontY + backStep * 235, 130);
    const halfSpan = Math.max(280, Math.min(zoneW * 0.42, Math.max(2, inf.length) * 76 + 155));
    splitFlanks(cav, frontY + backStep * 20, halfSpan, 132);
    spreadRow(sie, frontY + backStep * 345, 165);
  } else if (preset === 'archer_screen') {
    spreadRow(groundMis, frontY + backStep * 15, 145);
    spreadRow(inf, frontY + backStep * 135, 140);
    const halfSpan = Math.max(240, Math.min(zoneW * 0.39, Math.max(2, Math.max(inf.length, groundMis.length)) * 84 + 120));
    splitFlanks(cav, frontY + backStep * 120, halfSpan, 128);
    spreadRow(sie, frontY + backStep * 275, 165);
  } else if (preset === 'spear_wall') {
    // Pack polearms in very front tight wall, other infantry right behind, cavalry in rear reserve
    const poles = inf.filter((u) => u.role === 'polearm');
    const swords = inf.filter((u) => u.role !== 'polearm');
    if (poles.length > 0 && swords.length > 0) {
      spreadRow(poles, frontY + backStep * 45, 108);
      spreadRow(swords, frontY + backStep * 145, 118);
    } else {
      spreadRow(inf, frontY + backStep * 55, 108);
    }
    spreadRow(groundMis, frontY + backStep * 235, 135);
    spreadRow(cav, frontY + backStep * 335, 145);
    spreadRow(sie, frontY + backStep * 415, 165);
  } else if (preset === 'refused_right') {
    // Diagonal echelon: left wing held back, right wing & cavalry pushed aggressively forward
    const line = [...inf];
    const gap = Math.min(148, Math.max(96, (zoneW - 220) / Math.max(1, line.length)));
    line.forEach((u, i) => {
      const frac = line.length > 1 ? i / (line.length - 1) : 0.5;
      const x = centerX + (i - (line.length - 1) * 0.5) * gap;
      const y = frontY + backStep * (210 - frac * 175);
      placeUnit(u, x, y, baseFacing + (isAtt ? 0.14 : -0.14));
    });
    groundMis.forEach((u, i) => {
      const frac = groundMis.length > 1 ? i / (groundMis.length - 1) : 0.5;
      const x = centerX - 110 + (i - (groundMis.length - 1) * 0.5) * 135;
      const y = frontY + backStep * (300 - frac * 140);
      placeUnit(u, x, y, baseFacing + (isAtt ? 0.1 : -0.1));
    });
    cav.forEach((u, i) => {
      const x = centerX + Math.min(zoneW * 0.42, 260 + i * 115);
      const y = frontY + backStep * (10 + (i % 2) * 90);
      placeUnit(u, x, y, baseFacing);
    });
    spreadRow(sie, frontY + backStep * 355, 165);
  } else if (preset === 'triple_line') {
    const frontLine = inf.slice(0, Math.ceil(inf.length * 0.5));
    const reserveInf = inf.slice(Math.ceil(inf.length * 0.5));
    spreadRow(groundMis.length > 0 ? groundMis : frontLine, frontY + backStep * 25, 142);
    spreadRow(groundMis.length > 0 ? frontLine : reserveInf, frontY + backStep * 145, 138);
    const thirdRow = [...(groundMis.length > 0 ? reserveInf : []), ...cav];
    spreadRow(thirdRow, frontY + backStep * 275, 145);
    spreadRow(sie, frontY + backStep * 380, 165);
  } else if (preset === 'wedge_charge') {
    // Pointed V spearhead: cavalry leading the apex, infantry forming wings behind, missiles trailing
    cav.forEach((u, i) => {
      const sideSign = i === 0 ? 0 : i % 2 === 1 ? -1 : 1;
      const rank = i === 0 ? 0 : Math.ceil(i / 2);
      const x = centerX + sideSign * rank * 125;
      const y = frontY + backStep * (15 + rank * 92);
      placeUnit(u, x, y, baseFacing);
    });
    inf.forEach((u, i) => {
      const sideSign = i % 2 === 0 ? -1 : 1;
      const rank = Math.floor(i / 2);
      const x = centerX + sideSign * (135 + rank * 125);
      const y = frontY + backStep * (125 + rank * 82);
      placeUnit(u, x, y, baseFacing);
    });
    spreadRow(groundMis, frontY + backStep * 290, 140);
    spreadRow(sie, frontY + backStep * 385, 165);
  } else {
    // circle_defense: outward-facing protective ring guarding archers & siege inside
    const ringY = frontY + backStep * Math.min(220, zoneH * 0.42);
    const outer = [...inf, ...cav];
    const rx = Math.max(150, Math.min(zoneW * 0.36, 120 + outer.length * 28));
    const ry = Math.max(120, Math.min(zoneH * 0.34, 95 + outer.length * 20));
    outer.forEach((u, i) => {
      const ang = (i / Math.max(1, outer.length)) * Math.PI * 2 - Math.PI / 2;
      const px = centerX + Math.cos(ang) * rx;
      const py = ringY + Math.sin(ang) * ry;
      placeUnit(u, px, py, ang);
    });
    const inner = [...groundMis, ...sie];
    spreadRow(inner, ringY, 108, baseFacing);
  }

  return units.length;
}

export function applyArmyStancePreset(battle: ActiveBattle, preset: ArmyStancePreset): number {
  const side = battle.playerSide;
  if (!side) return 0;
  const units = battle.units.filter((u) => u.side === side && u.men > 0);
  if (units.length === 0) return 0;
  battle.armyStancePreset = preset;

  for (const u of units) {
    const allowed = getAvailableFormations(u);
    const isRanged = u.role === 'missile' || u.role === 'horse_archer' || u.role === 'siege';
    if (preset === 'defensive') {
      u.guardMode = true;
      u.guardAnchorX = u.x;
      u.guardAnchorY = u.y;
      u.skirmishMode = false;
      u.fireAtWill = isRanged;
      const f: BattleFormation = allowed.includes('shield_wall')
        ? 'shield_wall'
        : allowed.includes('pike_wall')
        ? 'pike_wall'
        : allowed.includes('line')
        ? 'line'
        : allowed[0];
      u.formation = f;
      u.shieldWall = f === 'shield_wall';
    } else if (preset === 'skirmish') {
      u.fireAtWill = isRanged;
      if (isRanged && u.role !== 'siege') {
        u.guardMode = false;
        u.guardAnchorX = undefined;
        u.guardAnchorY = undefined;
        u.skirmishMode = true;
        u.formation = allowed.includes('loose') ? 'loose' : 'line';
      } else {
        u.guardMode = u.role === 'infantry' || u.role === 'polearm';
        if (u.guardMode) {
          u.guardAnchorX = u.x;
          u.guardAnchorY = u.y;
        }
        u.skirmishMode = u.role === 'cavalry';
        u.formation = allowed.includes('line') ? 'line' : allowed[0];
      }
      u.shieldWall = false;
    } else if (preset === 'aggressive') {
      u.guardMode = false;
      u.guardAnchorX = undefined;
      u.guardAnchorY = undefined;
      u.skirmishMode = u.role === 'horse_archer';
      u.fireAtWill = isRanged;
      const f: BattleFormation =
        u.role === 'cavalry' && allowed.includes('wedge') ? 'wedge' : allowed.includes('line') ? 'line' : allowed[0];
      u.formation = f;
      u.shieldWall = false;
    } else {
      // anti_cavalry
      u.guardMode = u.role !== 'cavalry' && u.role !== 'horse_archer';
      if (u.guardMode) {
        u.guardAnchorX = u.x;
        u.guardAnchorY = u.y;
      }
      u.skirmishMode = u.role === 'missile' || u.role === 'horse_archer';
      u.fireAtWill = isRanged;
      const f: BattleFormation = allowed.includes('pike_wall')
        ? 'pike_wall'
        : allowed.includes('schiltrom')
        ? 'schiltrom'
        : allowed.includes('shield_wall')
        ? 'shield_wall'
        : allowed.includes('loose') && isRanged
        ? 'loose'
        : allowed[0];
      u.formation = f;
      u.shieldWall = f === 'shield_wall';
    }
  }
  return units.length;
}

export function applyArmyGroupPreset(battle: ActiveBattle, preset: ArmyGroupPreset): void {
  const side = battle.playerSide;
  if (!side) return;
  battle.armyGroupPreset = preset;
  // Clear existing squads first
  for (const k of [1, 2, 3, 4]) {
    clearSquad(battle, k);
  }
  if (preset === 'none') return;

  const units = battle.units.filter((u) => u.side === side && u.men > 0);
  const infIds = units.filter((u) => u.role === 'infantry' || u.role === 'polearm').map((u) => u.id);
  const misIds = units.filter((u) => u.role === 'missile' || u.role === 'horse_archer').map((u) => u.id);
  const cavIds = units.filter((u) => u.role === 'cavalry').map((u) => u.id);
  const sieIds = units.filter((u) => u.role === 'siege').map((u) => u.id);

  if (infIds.length > 0) assignSquad(battle, 1, infIds);
  if (misIds.length > 0) assignSquad(battle, 2, misIds);
  if (cavIds.length > 0) assignSquad(battle, 3, cavIds);
  if (sieIds.length > 0) assignSquad(battle, 4, sieIds);

  if (battle.squads) {
    if (battle.squads[1]) battle.squads[1].name = 'Main Line';
    if (battle.squads[2]) battle.squads[2].name = 'Skirmishers';
    if (battle.squads[3]) battle.squads[3].name = 'Cavalry';
    if (battle.squads[4]) battle.squads[4].name = 'Siege';
  }

  if (preset === 'ai_wings') {
    if (infIds.length > 0) setSquadAiControl(battle, 1, true, 'defend');
    if (misIds.length > 0) setSquadAiControl(battle, 2, true, 'skirmish');
    if (cavIds.length > 0) setSquadAiControl(battle, 3, true, 'attack');
    if (sieIds.length > 0) setSquadAiControl(battle, 4, true, 'balanced');
  } else if (preset === 'ai_full') {
    if (infIds.length > 0) setSquadAiControl(battle, 1, true, 'balanced');
    if (misIds.length > 0) setSquadAiControl(battle, 2, true, 'skirmish');
    if (cavIds.length > 0) setSquadAiControl(battle, 3, true, 'attack');
    if (sieIds.length > 0) setSquadAiControl(battle, 4, true, 'balanced');
  }
}

export function rotateUnitsFacing(battle: ActiveBattle, unitIds: string[], deltaRad: number): number {
  let count = 0;
  for (const id of unitIds) {
    const u = battle.units.find((bu) => bu.id === id);
    if (!u || u.men <= 0) continue;
    u.facing += deltaRad;
    count++;
  }
  return count;
}

export function faceUnitsTowardEnemy(battle: ActiveBattle, unitIds: string[]): number {
  let count = 0;
  for (const id of unitIds) {
    const u = battle.units.find((bu) => bu.id === id);
    if (!u || u.men <= 0) continue;
    const foes = battle.units.filter((f) => f.side !== u.side && f.men > 0);
    if (foes.length > 0) {
      let cx = 0;
      let cy = 0;
      for (const f of foes) {
        cx += f.x;
        cy += f.y;
      }
      cx /= foes.length;
      cy /= foes.length;
      u.facing = Math.atan2(cy - u.y, cx - u.x);
    } else {
      u.facing = u.side === 'attacker' ? -Math.PI / 2 : Math.PI / 2;
    }
    count++;
  }
  return count;
}

export function advanceBattleToSpeech(battle: ActiveBattle) {
  battle.battlePhase = 'speech';
  battle.speechDismissed = false;
}

export function advanceBattleToDeploy(battle: ActiveBattle) {
  battle.battlePhase = 'deploy';
  battle.speechDismissed = true;
}

export function startBattleFighting(battle: ActiveBattle) {
  battle.battlePhase = 'fighting';
  battle.speechDismissed = true;
  battle.prepPhase = false;
  battle.paused = false;
  for (const u of battle.units) {
    if (u.side === battle.playerSide && u.guardMode) {
      u.guardAnchorX = u.x;
      u.guardAnchorY = u.y;
    }
  }
  sound.playWarHorn();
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
  isSiege: boolean,
  opts?: { isSallyOut?: boolean }
): ActiveBattle {
  const units: BattleUnit[] = [];
  const isSallyOut = Boolean(opts?.isSallyOut && !isSiege);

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
        s.role === 'siege' ? (s.weapon === 'ribault' ? 18 : 22)
        : isFirearmWeapon(s.weapon) ? (s.weapon === 'pistol' ? 16 : s.fireByRank ? 22 : 18)
        : s.weapon === 'crossbow' ? 18
        : s.role === 'horse_archer' ? 20
        : s.role === 'missile' ? 24
        : 0;
      const startOnWall = isSiege && side === 'defender' && s.role === 'missile';
      const maxMorale = Math.round(Math.max(60, s.morale) + cmdMoraleBonus);
      const effArmorLevel = Math.max(getUnitBaseArmorTier(s.type), r.armorLevel ?? getUnitBaseArmorTier(s.type));
      const effArmorVal = getEffectiveUnitArmor(s.type, effArmorLevel);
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
        hpPerMan: 16 + effArmorVal * 1.9 + s.defense * 1.35,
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
        armorLevel: effArmorLevel,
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
        stakesRemaining: s.role === 'missile' ? 1 : 0,
      });
    });
  };

  spawn(attackerArmy.regiments, 'attacker', attackerArmy.ownerId, isSiege ? 1660 : 1580, attackerCommander);
  const defRegs: Regiment[] = [];
  if (defenderArmy) defRegs.push(...defenderArmy.regiments);
  if (isSiege || isSallyOut) defRegs.push(...settlement.garrison);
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

  const battleObj: ActiveBattle = {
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
    battlePhase: playerSide === null ? 'fighting' : 'speech',
    deploymentZone: computeDeploymentZone(isSiege, playerSide),
    armyLayoutPreset: 'balanced',
    armyStancePreset: 'defensive',
    armyGroupPreset: 'role_groups',
    settlementName: settlement.name,
    settlementBuildings: { ...settlement.buildings },
    wallLevel: settlement.buildings.walls,
    settlementTier: settlement.tier,
    hasPort: settlement.hasPort,
    isSallyOut,
    stakeTraps: [],
    battleMapId,
    battleMapName: isSallyOut ? `Sally Out — Fields of ${settlement.name}` : battleMapName,
    isCastleSiege: isSiege && settlement.isCastle,
    river,
    oasis,
    coastSide,
  };
  if (playerSide !== null) {
    const plan = loadDefaultBattlePlan();
    applyArmyLayoutPreset(battleObj, plan.layout);
    applyArmyStancePreset(battleObj, plan.stance);
    applyArmyGroupPreset(battleObj, plan.group);
  }
  return battleObj;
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
    battle.battlePhase === 'setup' ||
    battle.battlePhase === 'speech' ||
    battle.battlePhase === 'deploy' ||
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
    const isHeavyArt = pr.kind === 'boulder' || pr.kind === 'cannonball' || pr.kind === 'shell';
    const isGunShot = pr.kind === 'bullet' || pr.kind === 'grapeshot' || pr.kind === 'cannonball' || pr.kind === 'shell';
    const arcHeight =
      pr.kind === 'shell' ? 295
      : pr.kind === 'boulder' ? 235
      : pr.kind === 'cannonball' ? 62
      : pr.kind === 'bullet' ? 12
      : pr.kind === 'grapeshot' ? 16
      : pr.kind === 'bolt' ? 46
      : 118;
    pr.z = Math.sin(t * Math.PI) * arcHeight;

    if ((pr.kind === 'boulder' || pr.kind === 'shell') && Math.random() < 0.72) {
      particle(battle, pr.x, pr.y, pr.z, (Math.random() - 0.5) * 14, (Math.random() - 0.5) * 14, 18, 0.55, 6.5, Math.random() > 0.35 ? '#f59e0b' : '#57534e', 'smoke');
    } else if (pr.kind === 'cannonball' && Math.random() < 0.68) {
      particle(battle, pr.x, pr.y, pr.z, (Math.random() - 0.5) * 10, (Math.random() - 0.5) * 10, 12, 0.48, 5.5, '#cbd5e1', 'smoke');
    } else if (pr.burning && Math.random() < 0.45) {
      particle(battle, pr.x, pr.y, pr.z, (Math.random() - 0.5) * 8, (Math.random() - 0.5) * 8, 8, 0.25, 3, '#fb923c', 'spark');
    }

    if (pr.progress >= 1) {
      if (isHeavyArt) {
        if (pr.kind === 'cannonball' || pr.kind === 'shell') sound.playCannonBoom();
        else sound.playBoulderHit();
        decal(battle, pr.targetX, pr.targetY, 'crater', pr.kind === 'shell' ? 32 : 26, 'rgba(42,36,30,0.72)');
        particle(battle, pr.targetX, pr.targetY, 0, 0, 0, 0, 0.78, pr.kind === 'shell' ? 34 : 28, 'rgba(245,210,135,0.82)', 'ring');
        const blastCount = pr.kind === 'shell' ? 24 : 18;
        for (let k = 0; k < blastCount; k++) {
          const ang = Math.random() * Math.PI * 2;
          const spd = 30 + Math.random() * 90;
          particle(
            battle,
            pr.targetX,
            pr.targetY,
            8,
            Math.cos(ang) * spd,
            Math.sin(ang) * spd,
            72 + Math.random() * 82,
            1.0,
            pr.kind === 'cannonball' ? 10 : 9,
            k % 3 === 0 ? '#f59e0b' : pr.kind === 'boulder' ? '#8f7d62' : '#d6d3d1',
            k % 2 === 0 ? 'smoke' : 'dust'
          );
        }
        if (battle.isSiege && pr.side === 'attacker' && battle.wallSections) {
          // Cannons, Basilisks & Bombards tear apart stone walls based on their AP/siege power!
          const wallDmg =
            pr.kind === 'cannonball'
              ? Math.max(150, pr.apDamage * 1.45)
              : pr.kind === 'shell'
              ? Math.max(110, pr.apDamage * 0.95)
              : 125;
          for (const ws of battle.wallSections) {
            if (ws.hp > 0 && Math.abs(pr.targetY - WALL_Y) < 125 && pr.targetX >= ws.x1 - 48 && pr.targetX <= ws.x2 + 48) {
              ws.hp = Math.max(0, ws.hp - wallDmg);
              if (ws.hp <= 0) {
                sound.playBreach();
                pushBattleEvent(battle, (ws.x1 + ws.x2) * 0.5, WALL_Y, ws.isGate ? 'GATE BREACHED!' : 'WALL BREACHED!', '#fbbf24');
              }
            }
          }
          syncTotalWallHp(battle);
        }
      } else if (pr.kind === 'bullet' || pr.kind === 'grapeshot') {
        particle(battle, pr.targetX, pr.targetY, 10, (Math.random() - 0.5) * 20, (Math.random() - 0.5) * 20, 26, 0.42, 4.5, '#e2e8f0', 'smoke');
        particle(battle, pr.targetX, pr.targetY, 12, (Math.random() - 0.5) * 28, (Math.random() - 0.5) * 28, 36, 0.25, 3, '#fde047', 'spark');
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
          const effArmor = getEffectiveUnitArmor(tgt.type, tgt.armorLevel ?? 0);
          const dm = Math.max(0.3, 1 - d / (rad * 1.45));
          const looseMit = tgt.formation === 'loose' ? 0.55 : 1.0;
          const shieldMit = tgt.shieldWall || tgt.formation === 'shield_wall'
            ? (isGunShot ? 0.80 : 0.48) // Bullets punch through wooden shields!
            : tgt.formation === 'pike_wall' ? 0.68 : 1.0;
          const schiltromArtilleryVuln = tgt.formation === 'schiltrom' && isHeavyArt ? 1.55 : 1.0;
          const forestMit = tgt.concealed ? 0.65 : 1.0;
          const wallCover =
            tgt.onWall && !isHeavyArt ? 0.34
            : battle.isSiege && tgt.side === 'defender' && tgt.y < WALL_Y && battle.wallHp > 0 && pr.kind !== 'boulder' && pr.kind !== 'shell'
              ? (pr.kind === 'cannonball' ? 0.82 : 0.55)
              : 1.0;
          // Gunpowder ignores most armor (authentic Medieval II armor-piercing lead shot!)
          const apFactor = isGunShot ? 0.92 : 0.7;
          const armorSlope = isGunShot ? 0.065 : 0.14;
          const armorMit = 1 / (1 + Math.max(0, effArmor - pr.apDamage * apFactor) * armorSlope);
          // Rain dampens bowstrings (0.86) and wet black powder even more (0.72)!
          const weatherMit =
            battle.weather === 'rain' && !isHeavyArt
              ? (pr.kind === 'bullet' || pr.kind === 'grapeshot' ? 0.72 : 0.86)
              : 1.0;
          const hpDmg = (pr.damage + pr.apDamage * (isGunShot ? 1.45 : 1.2)) * dm * looseMit * shieldMit * schiltromArtilleryVuln * forestMit * wallCover * armorMit * weatherMit * 0.48;
          const menLost = hpDmg / Math.max(14, tgt.hpPerMan);
          tgt.men = Math.max(0, tgt.men - menLost);
          const formMoraleMit = tgt.formation === 'schiltrom' ? 0.65 : tgt.formation === 'pike_wall' ? 0.78 : 1.0;
          const moraleShock =
            pr.kind === 'shell' ? 6.2
            : pr.kind === 'cannonball' ? 5.4
            : pr.kind === 'boulder' ? 3.8
            : pr.kind === 'grapeshot' ? 2.4
            : pr.kind === 'bullet' ? 1.65
            : pr.burning && battle.weather !== 'rain' ? 1.15 : 0.42;
          tgt.morale = Math.max(0, tgt.morale - moraleShock * formMoraleMit);
          tgt.lastHitTime = battle.elapsed;
          if ((pr.kind === 'bullet' || pr.kind === 'cannonball') && Math.random() < 0.08) {
            pushBattleEvent(battle, tgt.x, tgt.y - 28, pr.kind === 'cannonball' ? 'CANNON SHOCK!' : 'GUNPOWDER PANIC!', '#e2e8f0');
          }
          if (Math.random() < 0.22) {
            decal(battle, tgt.x + (Math.random() - 0.5) * 32, tgt.y + (Math.random() - 0.5) * 20, 'corpse', 5.5, '#592020');
          }
        }
      }
    }
  }
  battle.projectiles = battle.projectiles.filter((p) => p.progress < 1);

  // Wooden Stakes Trap Collision Physics (Medieval II Longbowmen stakes impale enemy cavalry!)
  if (battle.stakeTraps && battle.stakeTraps.length > 0) {
    for (const trap of battle.stakeTraps) {
      if (trap.hp <= 0) continue;
      const nx = Math.cos(trap.facing);
      const ny = Math.sin(trap.facing);
      const tx = -ny;
      const ty = nx;
      for (const u of battle.units) {
        if (u.side === trap.side || u.men <= 0 || u.onWall) continue;
        const dx = u.x - trap.x;
        const dy = u.y - trap.y;
        const perp = Math.abs(dx * nx + dy * ny);
        const along = Math.abs(dx * tx + dy * ty);
        if (perp < 28 && along < trap.halfWidth + 24) {
          if (u.role === 'cavalry' || u.role === 'horse_archer') {
            const chargeMult = u.charging ? 1.65 : 1.0;
            const lost = Math.min(u.men, Math.max(2.5, (u.maxMen * 0.16) * chargeMult));
            u.men = Math.max(0, u.men - lost);
            u.morale = Math.max(0, u.morale - 18 * chargeMult);
            u.charging = false;
            u.lastHitTime = battle.elapsed;
            // Knock riders backward off the stakes
            const sideSign = dx * nx + dy * ny >= 0 ? 1 : -1;
            u.x = Math.max(55, Math.min(BATTLE_W - 55, u.x + nx * sideSign * 26));
            u.y = Math.max(70, Math.min(BATTLE_H - 65, u.y + ny * sideSign * 26));
            trap.hp = Math.max(0, trap.hp - 36);
            sound.playCharge();
            pushBattleEvent(battle, trap.x, trap.y - 26, 'IMPALED ON STAKES!', '#ef4444');
            particle(battle, u.x, u.y, 12, 0, 0, 28, 0.45, 5.5, '#b91c1c', 'blood');
            decal(battle, u.x, u.y, 'corpse', 6, '#592020');
          } else {
            // Infantry dismantle wooden stakes slowly as they push through
            trap.hp = Math.max(0, trap.hp - 16 * dt);
          }
        }
      }
    }
    battle.stakeTraps = battle.stakeTraps.filter((t) => t.hp > 0);
  }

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

    const getEnemyFacingAngle = (unit: BattleUnit): number => {
      let nearestEnemyDist = Infinity;
      let faceAngle = unit.side === 'attacker' ? -Math.PI / 2 : Math.PI / 2;
      for (const e of battle.units) {
        if (e.side === unit.side || e.men <= 0 || e.routing) continue;
        const d = Math.hypot(e.x - unit.x, e.y - unit.y);
        if (d < nearestEnemyDist) {
          nearestEnemyDist = d;
          faceAngle = Math.atan2(e.y - unit.y, e.x - unit.x);
        }
      }
      return faceAngle;
    };

    if (u.feignedRetreat) {
      u.feignedTimer -= dt;
      // Fighting withdrawal: step directly away from the nearest enemy (or toward own deployment edge) while staying inside the battlefield
      const enemyFace = getEnemyFacingAngle(u);
      const backAngle = enemyFace + Math.PI;
      const edgeBiasY = u.side === 'attacker' ? 0.55 : -0.55;
      const rx = Math.cos(backAngle);
      const ry = Math.sin(backAngle) + edgeBiasY;
      const rLen = Math.max(0.01, Math.hypot(rx, ry));
      u.targetX = Math.max(70, Math.min(BATTLE_W - 70, u.x + (rx / rLen) * 185));
      u.targetY = Math.max(90, Math.min(BATTLE_H - 90, u.y + (ry / rLen) * 185));
      if (u.feignedTimer <= 0) {
        u.feignedRetreat = false;
        u.morale = Math.min(u.maxMorale, u.morale + 14);
        // After withdrawing, HOLD position facing the enemy instead of exposing the rear!
        u.targetX = u.x;
        u.targetY = u.y;
        u.targetUnitId = null;
        u.manualOrder = true;
        u.orderQueueKind = 'hold';
        u.guardMode = true;
        u.facing = enemyFace;
      }
    }

    if (u.morale <= 8 && !u.routing) {
      u.routing = true;
      u.feignedRetreat = false;
      u.feignedTimer = 0;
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
    const aiSquad = u.side === battle.playerSide ? getUnitAiSquad(battle, u) : null;
    const isAI = u.side !== battle.playerSide;
    const isAiControlled = isAI || Boolean(aiSquad);
    const aiMode = aiSquad?.aiMode ?? 'balanced';
    const isDefendAi = Boolean(aiSquad && aiMode === 'defend');
    const isSkirmishAi = Boolean(aiSquad && aiMode === 'skirmish');

    if (u.guardMode && u.guardAnchorX === undefined && u.guardAnchorY === undefined) {
      u.guardAnchorX = u.x;
      u.guardAnchorY = u.y;
    }

    // Track smart evasion so skirmishers keep facing their threat while kiting!
    let evadingThreat = false;
    let gx = u.targetX;
    let gy = u.targetY;

    // 2.5 Smart Skirmish Kiting & Incoming Projectile Avoidance
    // - Fires for player units with skirmishMode ON, and AI squad members in skirmish/balanced mode
    // - NEVER overrides an explicit player Hold/Move/Climb order or wall position
    const allowSkirmish =
      !u.onWall &&
      !u.feignedRetreat &&
      !isPlayerManualHoldOrMove &&
      !isDefendAi &&
      (
        (u.skirmishMode && (u.role === 'missile' || u.role === 'horse_archer' || u.role === 'cavalry')) ||
        ((isSkirmishAi || (aiSquad && aiMode === 'balanced')) && (u.role === 'missile' || u.role === 'horse_archer'))
      );

    if (allowSkirmish) {
      let evadeX = 0;
      let evadeY = 0;
      let closestThreatDist = Infinity;
      const isCavSkirmisher = u.role === 'horse_archer' || u.role === 'cavalry';

      for (const e of battle.units) {
        if (e.side === u.side || e.men <= 0 || e.routing) continue;
        const d = Math.hypot(e.x - u.x, e.y - u.y);
        // Larger danger bubble against fast or charging cavalry!
        const isFastThreat = e.role === 'cavalry' || e.role === 'horse_archer' || e.charging;
        const threatRadius = isCavSkirmisher
          ? isFastThreat ? 270 : 215
          : isFastThreat ? 235 : 165;
        if (d < threatRadius) {
          const w = (threatRadius - d) / threatRadius;
          const inv = 1 / Math.max(1, d);
          evadeX += (u.x - e.x) * inv * w * (isFastThreat ? 1.45 : 1.0);
          evadeY += (u.y - e.y) * inv * w * (isFastThreat ? 1.45 : 1.0);
          if (d < closestThreatDist) closestThreatDist = d;
        }
      }

      if (closestThreatDist < Infinity) {
        // Gently bias retreat toward nearest friendly infantry support instead of backing blindly into a corner
        let supportX = 0;
        let supportY = 0;
        let bestSupD = Infinity;
        for (const ally of battle.units) {
          if (ally.side !== u.side || ally.id === u.id || ally.men <= 0 || ally.routing) continue;
          if (ally.role !== 'infantry' && ally.role !== 'polearm') continue;
          const ad = Math.hypot(ally.x - u.x, ally.y - u.y);
          if (ad > 65 && ad < 480 && ad < bestSupD) {
            bestSupD = ad;
            supportX = (ally.x - u.x) / ad;
            supportY = (ally.y - u.y) / ad;
          }
        }
        const edgeY = u.side === 'attacker' ? 0.25 : -0.25;
        const combX = evadeX + supportX * 0.38;
        const combY = evadeY + supportY * 0.38 + edgeY;
        const cLen = Math.max(0.01, Math.hypot(combX, combY));
        gx = Math.max(70, Math.min(BATTLE_W - 70, u.x + (combX / cLen) * 145));
        gy = Math.max(85, Math.min(BATTLE_H - 85, u.y + (combY / cLen) * 145));
        u.targetX = gx;
        u.targetY = gy;
        u.running = true;
        u.charging = false;
        evadingThreat = true;
      }
    }

    // Dodge incoming enemy projectiles for nimble skirmishers & AI-commanded groups (never breaks melee or player hold!)
    const canDodgeProjectiles =
      !evadingThreat &&
      !u.onWall &&
      !u.feignedRetreat &&
      !isPlayerManualHoldOrMove &&
      !isDefendAi &&
      u.role !== 'siege' &&
      (u.skirmishMode || isSkirmishAi || (aiSquad && aiMode === 'balanced' && (isRangedRole || u.role === 'cavalry')));

    if (canDodgeProjectiles && battle.projectiles.length > 0) {
      let nearMelee = false;
      for (const e of battle.units) {
        if (e.side !== u.side && e.men > 0 && !e.routing && Math.hypot(e.x - u.x, e.y - u.y) < 72) {
          nearMelee = true;
          break;
        }
      }
      if (!nearMelee) {
        for (const p of battle.projectiles) {
          if (p.side === u.side || p.progress > 0.94) continue;
          const impactDist = Math.hypot(p.targetX - u.x, p.targetY - u.y);
          if (impactDist < (p.kind === 'boulder' ? 115 : 64)) {
            const shotAng = Math.atan2(p.targetY - p.startY, p.targetX - p.startX);
            const perpSign = u.animSeed >= 5 ? 1 : -1;
            const sideAng = shotAng + perpSign * Math.PI * 0.5;
            gx = Math.max(70, Math.min(BATTLE_W - 70, u.x + Math.cos(sideAng) * 90));
            gy = Math.max(85, Math.min(BATTLE_H - 85, u.y + Math.sin(sideAng) * 90));
            u.targetX = gx;
            u.targetY = gy;
            u.running = true;
            evadingThreat = true;
            break;
          }
        }
      }
    }

    let target = u.targetUnitId ? battle.units.find((e) => e.id === u.targetUnitId && e.men > 0 && !e.routing) : undefined;
    if (!target && u.targetUnitId) {
      u.targetUnitId = null;
      // If a player unit finished/routed its assigned target while in Guard Mode, hold ground immediately!
      if (!isAiControlled && u.guardMode && u.orderQueueKind === 'attack') {
        u.targetX = u.x;
        u.targetY = u.y;
        u.guardAnchorX = u.x;
        u.guardAnchorY = u.y;
        u.manualOrder = true;
        u.orderQueueKind = 'hold';
        u.charging = false;
      }
    }

    // Strict Guard / Defense Stance check: never chase an assigned enemy that pulls far away!
    if (!isAiControlled && u.guardMode && target && !isRangedRole) {
      const td = Math.hypot(target.x - u.x, target.y - u.y);
      const anchorDist = Math.hypot(u.x - (u.guardAnchorX ?? u.x), u.y - (u.guardAnchorY ?? u.y));
      if (td > stats.range + 115 || anchorDist > 90) {
        u.targetUnitId = null;
        target = undefined;
        u.charging = false;
      }
    }

    // 3. Smart Total War target selection
    // - Holding/Guard player melee units NEVER abandon their post to chase distant foes!
    // - Holding/Guard ranged/siege units with Fire-at-Will DO pick targets IN RANGE to shoot/shell without moving a foot!
    // - Holding/Guard melee units fight back against enemies physically within melee reach without chasing!
    const unitCanCross = hasAnyCrossingForUnit(battle, u);
    const hasManualMove = isPlayerManualHoldOrMove && !isPlayerHolding;
    const allowAutoAcquire =
      isAiControlled ||
      (!u.guardMode && !isPlayerManualHoldOrMove) ||
      ((isPlayerHolding || u.guardMode) && isRangedRole && u.fireAtWill) ||
      ((isPlayerHolding || u.guardMode) && !isRangedRole);

    if (!target && !hasManualMove && allowAutoAcquire) {
      let bestScore = Infinity;
      const effRangeForAcquire = stats.range + (u.onWall ? 125 : u.onHighGround && isRangedRole ? 85 : 0);
      for (const e of battle.units) {
        if (e.side === u.side || e.men <= 0 || e.routing) continue;
        const d = Math.hypot(e.x - u.x, e.y - u.y);
        if (e.concealed && d > 210) continue;
        // Player holding ground or in Guard Mode: ranged only targets enemies inside firing range; melee only defends immediate contact!
        if ((!isAiControlled && (isPlayerHolding || u.guardMode)) || (isDefendAi && !isRangedRole)) {
          if (isRangedRole) {
            if (d > effRangeForAcquire + 24) continue;
          } else {
            const defendReach = isDefendAi ? 155 : stats.range + 42;
            if (d > defendReach || Boolean(u.onWall) !== Boolean(e.onWall)) continue;
          }
        }
        // Cavalry attackers NEVER auto-target wall archers or unreachable enemies when no breach/gate is open!
        if (battle.isSiege && u.side === 'attacker' && isMountedOrSiege(u) && u.role !== 'siege' && !unitCanCross && e.y <= WALL_Y + 28) {
          continue;
        }
        const ts = UNIT_STATS[e.type];
        let score = d;
        // Smart target prioritization for cavalry, spears, and AI skirmishers
        if (u.role === 'cavalry') {
          if (e.role === 'missile' || e.role === 'siege') score *= 0.58;
          else if (ts?.antiCavalry && !e.flankedUntil && !e.rearAttackedUntil) score *= 1.65;
        }
        if (isRangedRole && (isSkirmishAi || aiSquad)) {
          // Prefer soft targets & enemy missile troops first
          if (e.role === 'missile' || e.role === 'horse_archer') score *= 0.78;
          else if (!e.shieldWall && (ts?.armor ?? 0) <= 6) score *= 0.85;
        }
        if (stats.antiCavalry && e.role === 'cavalry') score *= 0.7;
        if (battle.isSiege && u.side === 'defender' && e.y > WALL_Y + 60 && !u.onWall && u.role !== 'missile') {
          score += 520;
        }
        if (score < bestScore) { bestScore = score; target = e; }
      }
      // Only lock persistent targetUnitId for non-defend AI or non-guarding attackers!
      // Holding/Guard units keep target in local variable so they fight/shoot in place without ever chasing.
      if (target && ((isAiControlled && !isDefendAi) || (!u.guardMode && !isPlayerHolding))) {
        u.targetUnitId = target.id;
      }
    }

    const hasManual = isPlayerManualHoldOrMove && !u.targetUnitId;

    // 4. Smart Siege & Field Battle AI Positioning (both enemy AI & player's AI-commanded squads!)
    if (isAiControlled && !u.feignedRetreat && !evadingThreat && battle.isSiege) {
      if (isDefendAi && u.guardAnchorX !== undefined && u.guardAnchorY !== undefined && (!target || Math.hypot(target.x - u.guardAnchorX, target.y - u.guardAnchorY) > (u.role === 'cavalry' ? 240 : 155))) {
        gx = u.guardAnchorX;
        gy = u.guardAnchorY;
      } else if (u.side === 'attacker') {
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
          const intact = battle.wallSections?.filter((w) => !w.isGate && w.hp > 0) ?? [];
          if (intact.length > 0 && u.climbTargetWallId === null) {
            const sec = intact[Math.floor(u.animSeed) % intact.length];
            u.climbTargetWallId = sec.id;
            u.targetX = clampXInsideWallSection(sec, (sec.x1 + sec.x2) * 0.5, 58);
            u.targetY = WALL_Y - 38;
          }
        } else if (!u.onWall && (u.role === 'infantry' || u.role === 'polearm')) {
          if (battle.townSquare && battle.townSquare.heldBy !== 'defender' && battle.townSquare.captureProgress > 5) {
            gx = battle.townSquare.x + Math.sin(u.animSeed * 4) * 32;
            gy = battle.townSquare.y + Math.cos(u.animSeed * 3) * 32;
          } else if (!attackersInside) {
            gx = breachCenterX + (Math.sin(u.animSeed * 3) * 85);
            gy = WALL_Y - 115;
          }
        } else if (u.role === 'cavalry' && !attackersInside) {
          gx = breachCenterX + (u.x < BATTLE_W * 0.5 ? -160 : 160);
          gy = WALL_Y - 260;
          target = undefined;
        }
      }
    } else if (isAiControlled && !u.feignedRetreat && !evadingThreat && !battle.isSiege) {
      // SMART FIELD BATTLE AI (enemy & player AI-commanded squads!)
      if (isDefendAi) {
        const ax = u.guardAnchorX ?? u.x;
        const ay = u.guardAnchorY ?? u.y;
        const nearestCav = battle.units.find(
          (e) => e.side !== u.side && e.men > 0 && !e.routing && e.role === 'cavalry' && Math.hypot(e.x - u.x, e.y - u.y) < 320
        );
        if ((u.role === 'infantry' || u.role === 'polearm') && nearestCav) {
          u.shieldWall = true;
        }
        if (target && u.role === 'cavalry' && Math.hypot(target.x - ax, target.y - ay) < 240) {
          // Local defensive counter-charge only!
          gx = target.x;
          gy = target.y;
          u.charging = true;
          u.running = true;
        } else {
          // Hold defended ground strictly without chasing!
          gx = ax;
          gy = ay;
        }
      } else if (target) {
        const d = Math.hypot(target.x - u.x, target.y - u.y);
        const effRange = stats.range + (u.onHighGround && isRangedRole ? 85 : 0);

        if (u.role === 'cavalry') {
          // True flanking maneuver: swing perpendicular / rear of target's facing before charging!
          const flankSide = u.x < target.x ? -1 : 1;
          const targetFrontAng = target.facing;
          const vecToMe = Math.atan2(u.y - target.y, u.x - target.x);
          const frontDot = Math.cos(vecToMe - targetFrontAng);
          const ts = UNIT_STATS[target.type];
          const needsFlank = frontDot > 0.35 && (Boolean(ts?.antiCavalry) || target.shieldWall || aiMode === 'attack' || aiMode === 'balanced' || isSkirmishAi);
          if (d > 195 && (needsFlank || target.role === 'missile' || target.role === 'siege')) {
            const flankAng = targetFrontAng + flankSide * Math.PI * 0.72;
            gx = Math.max(100, Math.min(BATTLE_W - 100, target.x + Math.cos(flankAng) * 210));
            gy = Math.max(100, Math.min(BATTLE_H - 100, target.y + Math.sin(flankAng) * 210));
            u.running = true;
          } else if (d <= 220 && d > 48 && !u.charging && !isSkirmishAi) {
            u.charging = true;
            u.running = true;
          }
        } else if (isRangedRole && u.role !== 'siege') {
          // Keep optimal firing standoff, avoid standing inside closer enemy archers' kill-zone if idle
          const optimalDist = effRange * (isSkirmishAi ? 0.90 : 0.84);
          if (d > effRange + 8) {
            gx = target.x + (u.x - target.x) / Math.max(1, d) * optimalDist;
            gy = target.y + (u.y - target.y) / Math.max(1, d) * optimalDist;
          } else if (isSkirmishAi && d < optimalDist * 0.72) {
            // Pull back toward maximum safe range so we stay outside enemy short/counter range!
            const backX = (u.x - target.x) / Math.max(1, d);
            const backY = (u.y - target.y) / Math.max(1, d);
            gx = Math.max(70, Math.min(BATTLE_W - 70, u.x + backX * 110));
            gy = Math.max(85, Math.min(BATTLE_H - 85, u.y + backY * 110));
            evadingThreat = true;
          }
        } else if ((u.role === 'infantry' || u.role === 'polearm') && isSkirmishAi) {
          // Infantry in a Skirmish AI group screens the group's ranged units instead of diving alone!
          const groupArcher = battle.units.find(
            (ally) =>
              ally.side === u.side &&
              ally.squadId === u.squadId &&
              (ally.role === 'missile' || ally.role === 'horse_archer') &&
              ally.men > 0 &&
              !ally.routing
          );
          if (groupArcher && Math.hypot(target.x - groupArcher.x, target.y - groupArcher.y) > 220) {
            const toThreatAng = Math.atan2(target.y - groupArcher.y, target.x - groupArcher.x);
            gx = Math.max(80, Math.min(BATTLE_W - 80, groupArcher.x + Math.cos(toThreatAng) * 95));
            gy = Math.max(90, Math.min(BATTLE_H - 90, groupArcher.y + Math.sin(toThreatAng) * 95));
          }
        }
      }
    }

    // Avoid standing in front of an unscreened enemy artillery / archer kill-zone while idle in AI mode
    if (isAiControlled && !evadingThreat && !isDefendAi && !u.onWall && target && isRangedRole && u.role !== 'siege') {
      const targetStats = UNIT_STATS[target.type];
      const enemyIsRanged = target.role === 'missile' || target.role === 'horse_archer';
      if (enemyIsRanged && targetStats && targetStats.range > stats.range + 45) {
        const d = Math.hypot(target.x - u.x, target.y - u.y);
        if (d < targetStats.range + 30 && d > stats.range + 20) {
          // Advance obliquely rather than straight into arrow rain!
          const ang = Math.atan2(target.y - u.y, target.x - u.x);
          const sideSign = u.animSeed >= 5 ? 1 : -1;
          gx = Math.max(70, Math.min(BATTLE_W - 70, u.x + Math.cos(ang + sideSign * 0.55) * 140));
          gy = Math.max(85, Math.min(BATTLE_H - 85, u.y + Math.sin(ang + sideSign * 0.55) * 140));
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
          const isGunArt = isGunpowderArtilleryWeapon(stats.weapon);
          const isMortar = stats.weapon === 'mortar';
          u.attackCooldown = stats.weapon === 'cannon' || stats.weapon === 'culverin' ? 4.1 : 4.8;
          if (isGunArt) {
            sound.playCannonBoom();
            // Thick black-powder muzzle blast & smoke cloud!
            for (let mk = 0; mk < 8; mk++) {
              particle(
                battle,
                u.x + Math.cos(u.facing) * 22 + (Math.random() - 0.5) * 14,
                u.y + Math.sin(u.facing) * 22 + (Math.random() - 0.5) * 14,
                16,
                Math.cos(u.facing) * (25 + Math.random() * 45) + (Math.random() - 0.5) * 18,
                Math.sin(u.facing) * (25 + Math.random() * 45) + (Math.random() - 0.5) * 18,
                12 + Math.random() * 18,
                0.85 + Math.random() * 0.45,
                mk < 3 ? 6 : 12,
                mk < 3 ? '#fbbf24' : '#e2e8f0',
                mk < 3 ? 'spark' : 'smoke'
              );
            }
          }
          battle.projectiles.push({
            id: `pr_${Date.now()}_${Math.random()}`,
            kind: isMortar ? 'shell' : isGunArt ? 'cannonball' : 'boulder',
            side: u.side,
            startX: u.x,
            startY: u.y,
            x: u.x,
            y: u.y,
            z: 32,
            targetX: wx + (Math.random() - 0.5) * 22,
            targetY: wy + (Math.random() - 0.5) * 18,
            progress: 0,
            duration: isMortar ? 1.95 : isGunArt ? 0.92 : 1.75,
            damage: stats.attack * (isGunArt ? 2.8 : 2.4),
            apDamage: stats.apDamage * (isGunArt ? 2.5 : 2.2),
            splash: isMortar ? 105 : 88,
            color: isGunArt ? '#f59e0b' : '#8c8373',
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
        if (!isPlayerManualHoldOrMove && !evadingThreat) { gx = u.x; gy = u.y; }
        if (u.attackCooldown <= 0) {
          if (u.ammo !== undefined && u.ammo > 0) u.ammo = Math.max(0, u.ammo - 1);
          const isFirearm = isFirearmWeapon(stats.weapon);
          const isGunArt = isGunpowderArtilleryWeapon(stats.weapon);
          const isRibault = stats.weapon === 'ribault';
          const isMortar = stats.weapon === 'mortar';
          u.attackCooldown =
            isRibault ? 3.8
            : u.role === 'siege' ? (stats.weapon === 'cannon' || stats.weapon === 'culverin' ? 4.1 : 4.8)
            : isFirearm ? (stats.fireByRank ? 2.4 : stats.weapon === 'pistol' ? 2.8 : stats.weapon === 'arquebus' ? 3.2 : 3.6)
            : stats.weapon === 'crossbow' ? 3.1
            : 2.5;
          if (isGunArt) sound.playCannonBoom();
          else if (isFirearm) sound.playMusketVolley();
          else if (u.role !== 'siege') sound.playArrowVolley();

          // Dramatic muzzle flash & black-powder smoke bank!
          if (isFirearm || isGunArt) {
            const pCount = isGunArt ? 10 : 7;
            const spreadRightX0 = -Math.sin(u.facing);
            const spreadRightY0 = Math.cos(u.facing);
            for (let mk = 0; mk < pCount; mk++) {
              const offLat = isGunArt ? (Math.random() - 0.5) * 16 : (mk / Math.max(1, pCount - 1) - 0.5) * 58;
              particle(
                battle,
                u.x + Math.cos(u.facing) * 22 + spreadRightX0 * offLat,
                u.y + Math.sin(u.facing) * 22 + spreadRightY0 * offLat,
                16,
                Math.cos(u.facing) * (22 + Math.random() * 40),
                Math.sin(u.facing) * (22 + Math.random() * 40),
                10 + Math.random() * 14,
                0.75 + Math.random() * 0.45,
                mk % 3 === 0 ? 5.5 : isGunArt ? 11 : 7.5,
                mk % 3 === 0 ? '#fde047' : '#e2e8f0',
                mk % 3 === 0 ? 'spark' : 'smoke'
              );
            }
          }

          const isSiegeShot = u.role === 'siege';
          const shots =
            isRibault ? 9
            : isSiegeShot ? 1
            : Math.min(12, Math.max(7, Math.round((u.men / Math.max(1, u.maxMen)) * 12)));
          const dmgNorm = isRibault ? 0.34 : isSiegeShot ? 1 : 5 / shots;
          const baseDur =
            isMortar ? 1.95
            : isRibault ? 0.44
            : isGunArt ? 0.88
            : isSiegeShot ? 1.85
            : isFirearm ? 0.34
            : stats.weapon === 'crossbow' ? 0.62
            : 0.94;
          const spreadRightX = -Math.sin(u.facing);
          const spreadRightY = Math.cos(u.facing);
          for (let s = 0; s < shots; s++) {
            const volleyStr = Math.max(0.28, u.men / u.maxMen) * (1 + u.experience * 0.08) * (u.onHighGround ? 1.22 : 1.0);
            const lane = shots > 1 ? (s / (shots - 1) - 0.5) * 2 : 0;
            const sx = u.x + spreadRightX * (lane * (isRibault ? 14 : 42) + (Math.random() - 0.5) * 14) + Math.cos(u.facing) * (Math.random() - 0.5) * 14;
            const sy = u.y + spreadRightY * (lane * (isRibault ? 14 : 42) + (Math.random() - 0.5) * 14) + Math.sin(u.facing) * (Math.random() - 0.5) * 14;
            const projKind =
              isMortar ? 'shell'
              : isRibault ? 'grapeshot'
              : isGunArt ? 'cannonball'
              : isSiegeShot ? 'boulder'
              : isFirearm ? 'bullet'
              : stats.weapon === 'crossbow' ? 'bolt'
              : 'arrow';
            battle.projectiles.push({
              id: `pr_${Date.now()}_${s}_${Math.random()}`,
              kind: projKind,
              side: u.side,
              startX: sx,
              startY: sy,
              x: sx,
              y: sy,
              z: u.onHighGround ? 38 : 24,
              targetX: target.x + (lane * (isRibault ? 48 : 28)) + (Math.random() - 0.5) * (isSiegeShot && !isRibault ? 20 : 34),
              targetY: target.y + (Math.random() - 0.5) * (isSiegeShot && !isRibault ? 16 : 30),
              progress: 0,
              duration: baseDur * (0.9 + Math.random() * 0.24),
              damage: stats.attack * volleyStr * (isSiegeShot ? (isRibault ? 1.35 : 2.65) : isFirearm ? 1.32 : 1.22) * dmgNorm,
              apDamage: stats.apDamage * (isSiegeShot ? 2.25 : isFirearm ? 1.15 : 0.8) * dmgNorm,
              splash: isMortar ? 105 : isSiegeShot && !isRibault ? 86 : 38,
              color:
                isMortar || isGunArt ? '#f59e0b'
                : isFirearm ? '#fde68a'
                : isSiegeShot ? '#8c8373'
                : battle.fireArrows && battle.weather !== 'rain' ? '#fb923c'
                : '#f4e9cf',
              burning: isMortar || (isSiegeShot && !isRibault) || (u.side === battle.playerSide && Boolean(battle.fireArrows) && battle.weather !== 'rain'),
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
          const isSchiltrom = target.formation === 'schiltrom';
          // Authentic Medieval II Schiltrom grants full 360° flank/rear immunity!
          const isRear = !isSchiltrom && facingDot < -0.38;
          const isFlank = !isSchiltrom && !isRear && Math.abs(facingDot) <= 0.38;
          const flankMult = isRear ? 1.62 : isFlank ? 1.36 : 1.0;

          let mult = 1.0;
          if (u.formation === 'schiltrom') mult *= 0.74; // Fewer ring fighters active at once
          if (u.charging && (u.role === 'cavalry' || u.formation === 'wedge')) {
            mult = u.formation === 'wedge' ? 2.45 : 1.95;
            if (cmd) mult += cmd.command * 0.04;
            const isPikeWall = target.formation === 'pike_wall';
            const isShieldWall = target.shieldWall || target.formation === 'shield_wall';
            const targetBraced = isSchiltrom || (!isRear && !isFlank && (ts.antiCavalry || target.formation === 'square' || isShieldWall || isPikeWall));
            if (targetBraced) {
              mult = isPikeWall ? 0.22 : isSchiltrom ? 0.28 : 0.45;
              // Authentic spear/pike wall & schiltrom counter-impale against cavalry charge!
              if (u.role === 'cavalry') {
                const impaleScale = isPikeWall ? 3.25 : isSchiltrom ? 2.65 : ts.antiCavalry ? 2.35 : 1.15;
                const impaleLoss = Math.max(0.8, impaleScale * (target.men / Math.max(1, target.maxMen)));
                u.men = Math.max(0, u.men - impaleLoss);
                u.morale = Math.max(0, u.morale - (isPikeWall ? 11 : 7.5));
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
              targetBraced
                ? (isPikeWall ? 'PIKE WALL IMPALE!' : isSchiltrom ? 'SCHILTROM HOLD!' : ts.antiCavalry && u.role === 'cavalry' ? 'IMPALED!' : 'BRACED!')
                : isRear ? 'REAR CHARGE!' : u.formation === 'wedge' ? 'WEDGE BREAKTHROUGH!' : 'CAVALRY CHARGE!',
              targetBraced ? '#93c5fd' : isRear ? '#fb923c' : '#fde047'
            );
            particle(battle, target.x, target.y, 12, 0, 0, 0, 0.45, 18, 'rgba(235,205,135,0.72)', 'ring');
          }
          if ((stats.antiCavalry || u.formation === 'pike_wall' || u.formation === 'schiltrom') && target.role === 'cavalry') {
            mult *= u.formation === 'pike_wall' ? 1.85 : u.formation === 'schiltrom' ? 1.68 : 1.58;
          }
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
          const wedgeAtkBonus = u.formation === 'wedge' ? 10 : 0;
          const basePower = ((stats.attack + wedgeAtkBonus) * mult + stats.apDamage * 1.15) * (activeFighters / 20);
          const shieldWallDef = (target.shieldWall || target.formation === 'shield_wall') && !isRear && !isFlank ? 10 : 0;
          const wedgeDefPen = target.formation === 'wedge' ? -5 : 0;
          const effDef = Math.max(0, ts.defense + shieldWallDef + wedgeDefPen);
          const effArmor = getEffectiveUnitArmor(target.type, target.armorLevel ?? 0) * ((target.shieldWall || target.formation === 'shield_wall') && !isRear && !isFlank ? 1.38 : 1.0);
          const armorMit = 1 / (1 + Math.max(0, effArmor - stats.apDamage * 0.6) * 0.11 + effDef * 0.045);
          const hpDmg = basePower * flankMult * fatPen * (1 + u.experience * 0.08) * 1.38 * armorMit;
          const lost = Math.max(0.18, hpDmg / Math.max(16, target.hpPerMan));
          target.men = Math.max(0, target.men - lost);
          u.kills += lost;
          const dreadBonus = cmd ? cmd.dread * 0.06 : 0;
          const moraleFormRes = target.formation === 'schiltrom' ? 0.62 : target.formation === 'pike_wall' ? 0.78 : 1.0;
          const moraleHit = ((u.role === 'cavalry' ? 1.5 : 0.64) * (isRear ? 1.85 : isFlank ? 1.38 : 1.0) * (lost > 2.2 ? 1.22 : 1.0) + dreadBonus) * moraleFormRes;
          target.morale = Math.max(0, target.morale - moraleHit);
          target.lastHitTime = battle.elapsed;
          sound.playSwordClash();
          particle(battle, (u.x + target.x) * 0.5, (u.y + target.y) * 0.5, 16, (Math.random() - 0.5) * 30, (Math.random() - 0.5) * 24, 42, 0.28, 3.0, '#f5cc7a', 'spark');
          if (Math.random() < 0.24) {
            decal(battle, target.x + (Math.random() - 0.5) * 32, target.y + (Math.random() - 0.5) * 22, 'corpse', 5.5, '#592020');
          }
        }
      } else if (!evadingThreat && !isPlayerManualHoldOrMove && !u.guardMode && !isDefendAi && !(isAiControlled && u.role === 'cavalry' && d > 195)) {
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
      const formSpd =
        u.formation === 'schiltrom' ? 0.25
        : u.formation === 'pike_wall' ? 0.62
        : u.formation === 'shield_wall' ? 0.68
        : u.formation === 'square' ? 0.65
        : u.formation === 'wedge' ? 1.12
        : 1.0;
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
      const shieldSlow = u.shieldWall && u.formation !== 'shield_wall' ? 0.72 : 1.0;
      const spd = stats.speed * (u.feignedRetreat ? 0.78 : runMult) * formSpd * waterMult * (u.charging ? 1.48 : shieldSlow) * (1 - u.fatigue * 0.002);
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
      // Fighting withdrawal & skirmish kiting keep facing locked toward the enemy instead of exposing the unit's back!
      const moveAngle = u.feignedRetreat || evadingThreat ? getEnemyFacingAngle(u) : Math.atan2(dy, dx);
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
    } else if (u.feignedRetreat || (u.guardMode && !evadingThreat)) {
      u.facing = turnTowardAngle(u.facing, getEnemyFacingAngle(u), dt * 6.4);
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
      capturedSettlement: attWon && (battle.isSiege || Boolean(battle.isSallyOut)),
      summary: timeExpired
        ? `${defName} outlasted the assault until nightfall and held the field!`
        : squareCaptured
        ? `${attName} captured the Town Square and seized the stronghold!`
        : battle.isSallyOut
        ? attWon
          ? `${attName} shattered the sallying garrison and seized the stronghold!`
          : `${defName} sallied forth and broke the siege in open battle!`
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
  releaseSquadAiForUnits(battle, unitIds);
  let count = 0;
  for (const id of unitIds) {
    const u = battle.units.find((bu) => bu.id === id);
    if (!u || u.men <= 0 || u.routing) continue;
    u.targetX = u.x;
    u.targetY = u.y;
    u.guardAnchorX = u.x;
    u.guardAnchorY = u.y;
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
  releaseSquadAiForUnits(battle, unitIds);
  let count = 0;
  for (const id of unitIds) {
    const u = battle.units.find((bu) => bu.id === id);
    if (!u || u.men <= 0 || u.routing || u.side !== battle.playerSide) continue;
    u.targetUnitId = null;
    u.climbTargetWallId = null;
    u.charging = false;
    u.shieldWall = false;
    u.guardAnchorX = undefined;
    u.guardAnchorY = undefined;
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
  releaseSquadAiForUnits(battle, unitIds);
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
    u.guardAnchorX = undefined;
    u.guardAnchorY = undefined;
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
      u.guardAnchorX = u.x < BATTLE_W * 0.5 ? 280 : BATTLE_W - 280;
      u.guardAnchorY = WALL_Y + 350;
      u.targetX = u.guardAnchorX;
      u.targetY = u.guardAnchorY;
    } else {
      u.orderQueueKind = 'move';
      u.manualOrder = true;
      u.targetY = u.side === 'attacker' ? Math.max(90, u.y - 220) : Math.min(BATTLE_H - 90, u.y + 220);
    }
  }
  return engaged;
}

export function issueOrderChargeNearest(battle: ActiveBattle, unitIds: string[]): number {
  releaseSquadAiForUnits(battle, unitIds);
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
    u.guardAnchorX = undefined;
    u.guardAnchorY = undefined;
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
      u.guardAnchorX = u.x < BATTLE_W * 0.5 ? 280 : BATTLE_W - 280;
      u.guardAnchorY = WALL_Y + 350;
      u.targetX = u.guardAnchorX;
      u.targetY = u.guardAnchorY;
    } else {
      u.orderQueueKind = 'move';
      u.manualOrder = true;
      u.targetY = u.side === 'attacker' ? Math.max(90, u.y - 260) : Math.min(BATTLE_H - 90, u.y + 260);
    }
  }
  return charged;
}
