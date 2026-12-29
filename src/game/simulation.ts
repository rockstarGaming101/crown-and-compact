import {
  ActiveBattle,
  Army,
  BuildingKey,
  Character,
  FactionId,
  GameState,
  NavalFleet,
  NavalShipType,
  Regiment,
  Season,
  Settlement,
  SettlementAutoManage,
  SettlementPolicy,
  TaxLevel,
  UnitType,
} from './types';
import {
  addChronicle,
  getControlledWithVassalsCount,
  getFactionSettlements,
  getRelation,
  isAllied,
  isAtWar,
  recalculateAttitudes,
  runAiDiplomacy,
} from './diplomacyEngine';
import {
  ARMOUR_TIERS,
  BUILDING_INFO,
  GUNSMITH_TIERS,
  UNIT_STATS,
  createRegiment,
  getArmorTierInfo,
  getArmyMen,
  getArmyPower,
  getRequiredArmourerYear,
  getRequiredGunsmithYear,
  getUnitBaseArmorTier,
  getUnitMaxArmorTier,
  getUnitUnlockStatus,
  isGunpowderUnlocked,
} from './worldData';
import { createTacticalBattle } from './battleEngine';
import {
  CAMPAIGN_END_YEAR,
  EVENT_ART_DIPLOMACY,
  EVENT_ART_SIEGE,
  EVENT_ART_VICTORY,
  YEARS_PER_TURN,
  getVictoryProgress,
} from './medieval2Data';
import { FoodStatus, getFactionFoodBalance } from './foodEconomy';
import {
  checkHistoricalEvents,
  ensurePapacyState,
  resolveCrusadeCapture,
  stepPapacyAndCrusadeTurn,
} from './papacyAndEvents';

const SEASONS: Season[] = ['Summer', 'Winter'];
export const DAYS_PER_SEASON = 182;
export const MAX_ARMY_REGIMENTS = 12;
export const GRANARY_CAP = 1200;

export const TAX_INFO: Record<TaxLevel, { label: string; goldMult: number; orderDelta: number }> = {
  low: { label: 'Low', goldMult: 0.72, orderDelta: 6 },
  normal: { label: 'Normal', goldMult: 1.0, orderDelta: 1 },
  high: { label: 'High', goldMult: 1.32, orderDelta: -5 },
  very_high: { label: 'Very High', goldMult: 1.65, orderDelta: -12 },
};

export const SETTLEMENT_POLICY_INFO: Record<
  SettlementPolicy,
  { label: string; shortDesc: string; targetGarrison: number; weights: Record<BuildingKey, number> }
> = {
  balanced: {
    label: 'Balanced',
    shortDesc: 'Mixes income, food, order & defense',
    targetGarrison: 4,
    weights: { farms: 1.2, market: 1.15, abbey: 1.0, barracks: 0.95, walls: 0.9, armourer: 0.78, gunsmith: 0.7 },
  },
  financial: {
    label: 'Financial',
    shortDesc: 'Maximizes trade, markets & safe taxes',
    targetGarrison: 3,
    weights: { market: 1.6, farms: 1.2, abbey: 1.05, walls: 0.6, barracks: 0.45, armourer: 0.4, gunsmith: 0.3 },
  },
  military: {
    label: 'Military',
    shortDesc: 'Prioritizes barracks, armour, guns & walls',
    targetGarrison: 6,
    weights: { barracks: 1.6, walls: 1.45, armourer: 1.45, gunsmith: 1.35, farms: 0.9, abbey: 0.75, market: 0.7 },
  },
  growth: {
    label: 'Growth',
    shortDesc: 'Low taxes, granaries & abbey order',
    targetGarrison: 4,
    weights: { farms: 1.65, abbey: 1.35, market: 1.0, walls: 0.7, barracks: 0.6, armourer: 0.45, gunsmith: 0.35 },
  },
};

export function getSettlementGovernor(state: GameState, s: Settlement): Character | null {
  if (!s.governorId) return null;
  const fam = state.factions[s.ownerId]?.family ?? [];
  const ch = fam.find((c) => c.id === s.governorId && c.isAlive);
  if (!ch) return null;
  return ch;
}

export function getGovernorBonuses(gov: Character | null): {
  taxBonusPct: number;
  orderBonus: number;
  growthBonusPct: number;
  buildDiscountPct: number;
} {
  if (!gov) {
    return { taxBonusPct: 0, orderBonus: 0, growthBonusPct: 0, buildDiscountPct: 0 };
  }
  const taxBonusPct = Math.min(35, 5 + Math.round((gov.chivalry + gov.piety) * 1.8));
  const orderBonus = Math.min(12, 2 + Math.floor(Math.max(gov.chivalry, gov.dread) * 0.6) + Math.floor(gov.piety * 0.3));
  const growthBonusPct = Math.min(28, 6 + gov.chivalry * 2);
  const buildDiscountPct = Math.min(20, Math.round((gov.command + gov.piety) * 1.5));
  return { taxBonusPct, orderBonus, growthBonusPct, buildDiscountPct };
}

export function getEffectiveBuildingCost(state: GameState, s: Settlement, key: BuildingKey, targetLvl: number): number {
  const base = BUILDING_INFO[key].baseCost * targetLvl;
  const gov = getSettlementGovernor(state, s);
  const disc = getGovernorBonuses(gov).buildDiscountPct;
  return Math.max(50, Math.round(base * (1 - disc / 100)));
}

export function assignGovernorToSettlement(
  state: GameState,
  settlementId: string,
  characterId: string | null
): { ok: boolean; message: string } {
  const s = state.settlements.find((st) => st.id === settlementId);
  if (!s) return { ok: false, message: 'Settlement not found.' };
  const f = state.factions[s.ownerId];
  const fam = ensureFactionFamily(state, f.id);

  // Clear previous governor link on this settlement
  if (s.governorId) {
    const prev = fam.find((c) => c.id === s.governorId);
    if (prev && prev.assignedSettlementId === s.id) {
      prev.assignedSettlementId = null;
    }
    s.governorId = null;
  }

  if (!characterId) {
    return { ok: true, message: `Governor removed from ${s.name}.` };
  }

  const ch = fam.find((c) => c.id === characterId && c.isAlive);
  if (!ch) return { ok: false, message: 'Character not available.' };
  if (ch.role === 'princess' || ch.role === 'consort') {
    return { ok: false, message: `${ch.name} cannot be appointed governor.` };
  }

  // A character governs one settlement at a time (Medieval II style)
  for (const other of state.settlements) {
    if (other.id !== s.id && other.governorId === ch.id) {
      other.governorId = null;
    }
  }
  s.governorId = ch.id;
  ch.assignedSettlementId = s.id;
  const bon = getGovernorBonuses(ch);
  return {
    ok: true,
    message: `${ch.name} governs ${s.name} (+${bon.taxBonusPct}% tax, +${bon.orderBonus} order, -${bon.buildDiscountPct}% build).`,
  };
}

export function ensureSettlementAutoManage(s: Settlement, fallbackPolicy: SettlementPolicy = 'balanced'): SettlementAutoManage {
  if (!s.autoManage) {
    s.autoManage = {
      enabled: false,
      policy: fallbackPolicy,
      autoBuild: false,
      autoRecruit: false,
      autoTax: false,
    };
  }
  return s.autoManage;
}

export function setSettlementAutoManage(
  state: GameState,
  settlementId: string,
  patch: Partial<SettlementAutoManage>
): { ok: boolean; message: string } {
  const s = state.settlements.find((st) => st.id === settlementId);
  if (!s) return { ok: false, message: 'Settlement not found.' };
  const f = state.factions[s.ownerId];
  const cur = ensureSettlementAutoManage(s, f?.defaultPolicy ?? 'balanced');
  const next: SettlementAutoManage = {
    enabled: cur.enabled,
    policy: patch.policy ?? cur.policy,
    autoBuild: patch.autoBuild ?? cur.autoBuild,
    autoRecruit: patch.autoRecruit ?? cur.autoRecruit,
    autoTax: patch.autoTax ?? cur.autoTax,
  };

  if (patch.enabled === true && patch.autoBuild === undefined && patch.autoRecruit === undefined && patch.autoTax === undefined) {
    next.enabled = true;
    next.autoBuild = true;
    next.autoRecruit = true;
    next.autoTax = true;
  } else if (patch.enabled === false && patch.autoBuild === undefined && patch.autoRecruit === undefined && patch.autoTax === undefined) {
    next.enabled = false;
    next.autoBuild = false;
    next.autoRecruit = false;
    next.autoTax = false;
  } else {
    next.enabled = next.autoBuild || next.autoRecruit || next.autoTax;
  }

  s.autoManage = next;
  if (f) {
    const owned = getFactionSettlements(state, f.id);
    f.autoManageAll = owned.length > 0 && owned.every((st) => Boolean(st.autoManage?.enabled));
  }

  if (!next.enabled) {
    return { ok: true, message: `${s.name} set to manual control.` };
  }
  const activeParts = [
    next.autoTax ? 'tax' : null,
    next.autoBuild ? 'build' : null,
    next.autoRecruit ? 'recruit' : null,
  ].filter(Boolean).join(', ');
  return {
    ok: true,
    message: `${s.name}: AI managing ${activeParts} (${SETTLEMENT_POLICY_INFO[next.policy].label}).`,
  };
}

export function setAllSettlementsAutoManage(
  state: GameState,
  factionId: FactionId,
  enabled: boolean,
  policy?: SettlementPolicy
): { ok: boolean; message: string } {
  const f = state.factions[factionId];
  if (!f) return { ok: false, message: 'Faction not found.' };
  const owned = getFactionSettlements(state, factionId);
  const usePolicy = policy ?? f.defaultPolicy ?? 'balanced';
  f.autoManageAll = enabled;
  f.defaultPolicy = usePolicy;
  for (const s of owned) {
    s.autoManage = {
      enabled,
      policy: usePolicy,
      autoBuild: enabled,
      autoRecruit: enabled,
      autoTax: enabled,
    };
  }
  return {
    ok: true,
    message: enabled
      ? `AI now manages all ${owned.length} settlements (${SETTLEMENT_POLICY_INFO[usePolicy].label}).`
      : `All ${owned.length} settlements returned to manual control.`,
  };
}

function chooseAutoTaxLevel(s: Settlement, policy: SettlementPolicy, isStarving: boolean): TaxLevel {
  if (s.publicOrder < 62 || isStarving) return 'low';
  if (s.publicOrder < 76) return 'normal';
  if (policy === 'growth') {
    return s.publicOrder < 90 ? 'low' : 'normal';
  }
  if (policy === 'financial') {
    if (s.publicOrder >= 92) return 'very_high';
    if (s.publicOrder >= 80) return 'high';
    return 'normal';
  }
  if (s.publicOrder >= 86) return 'high';
  return 'normal';
}

export function runAutoManageForSettlement(
  state: GameState,
  s: Settlement,
  summary?: string[],
  foodStatusOverride?: FoodStatus
): number {
  const am = s.autoManage;
  if (!am || !am.enabled) return 0;
  const f = state.factions[s.ownerId];
  if (!f || f.isEliminated) return 0;
  const policyInfo = SETTLEMENT_POLICY_INFO[am.policy ?? 'balanced'];
  const foodStatus = foodStatusOverride ?? getFactionFoodBalance(state, f.id).status;
  const isStarving = foodStatus === 'famine';
  const isDeficit = foodStatus === 'deficit';
  let actions = 0;

  // 1. Auto-Tax
  if (am.autoTax) {
    const desiredTax = chooseAutoTaxLevel(s, am.policy, isStarving);
    if ((s.taxLevel ?? 'normal') !== desiredTax) {
      s.taxLevel = desiredTax;
      actions++;
      summary?.push(`${s.name} (AI): Taxes → ${TAX_INFO[desiredTax].label}`);
    }
  }

  // Skip physical building & recruitment while besieged
  if (s.siegedByArmyId) return actions;

  // 2. Auto-Repair Walls & Auto-Build
  if (am.autoBuild) {
    const missingFort = Math.max(0, s.maxFortHp - s.fortHp);
    if (missingFort > 120) {
      const repCost = Math.max(40, Math.round(missingFort * 0.22));
      if (f.gold >= repCost + 180) {
        const res = repairSettlementWalls(state, s.id);
        if (res.ok) {
          actions++;
          summary?.push(`${s.name} (AI): Repaired walls`);
        }
      }
    }

    s.constructionQueue = s.constructionQueue ?? [];
    if (s.constructionQueue.length === 0) {
      const keys: BuildingKey[] = ['farms', 'market', 'barracks', 'walls', 'abbey', 'armourer', 'gunsmith'];
      let bestKey: BuildingKey | null = null;
      let bestScore = -1;
      for (const k of keys) {
        const info = BUILDING_INFO[k];
        const nextLvl = (s.buildings[k] ?? 0) + 1;
        if (nextLvl > info.maxLevel) continue;
        if (!getBuildingUpgradeStatus(state, k, nextLvl).unlocked) continue;
        const cost = getEffectiveBuildingCost(state, s, k, nextLvl);
        const reserve = isStarving && k === 'farms' ? 0 : s.publicOrder < 58 && k === 'abbey' ? 0 : 180;
        if (f.gold < cost + reserve) continue;

        let score = policyInfo.weights[k] * (k === 'armourer' ? (7 - nextLvl) * 0.55 : 4 - nextLvl);
        if (k === 'farms' && (isStarving || isDeficit)) score += isStarving ? 6 : 3;
        if (k === 'abbey' && s.publicOrder < 68) score += 4.5;
        if (k === 'market' && !s.isCastle) score += 0.45;
        if (k === 'barracks' && s.isCastle) score += 0.55;
        if (score > bestScore) {
          bestScore = score;
          bestKey = k;
        }
      }
      if (bestKey) {
        const res = upgradeSettlementBuilding(state, s.id, bestKey);
        if (res.ok) {
          actions++;
          summary?.push(`${s.name} (AI): Building ${BUILDING_INFO[bestKey].name}`);
        }
      }
    }
  }

  // 3. Auto-Recruit sensible garrison unit
  if (am.autoRecruit && !isStarving) {
    s.recruitmentQueue = s.recruitmentQueue ?? [];
    const targetGar = policyInfo.targetGarrison + (s.isCastle ? 1 : 0);
    if (s.recruitmentQueue.length === 0 && s.garrison.length < targetGar && f.roster.length > 0) {
      // Pick affordable unit preferring free-upkeep militia in Cities and elite troops in Castles/Military policy
      const candidates = f.roster
        .map((ut) => UNIT_STATS[ut])
        .filter((st): st is NonNullable<typeof st> => Boolean(st))
        .filter((st) => {
          if (!getUnitUnlockStatus(state, s, st.type).unlocked) return false;
          const cost = f.id === 'milan' && (st.role === 'missile' || st.role === 'siege')
            ? Math.round(st.costGold * 0.85)
            : st.costGold;
          return f.gold >= cost + 220 && f.manpower >= st.costManpower + 60;
        });

      if (candidates.length > 0) {
        const preferMilitia = !s.isCastle && am.policy !== 'military';
        candidates.sort((a, b) => {
          if (preferMilitia) {
            const amil = a.type === 'spear_militia' || a.type === 'crossbowmen' || a.type === 'armored_sergeants' ? 1 : 0;
            const bmil = b.type === 'spear_militia' || b.type === 'crossbowmen' || b.type === 'armored_sergeants' ? 1 : 0;
            if (amil !== bmil) return bmil - amil;
            return a.upkeepGold - b.upkeepGold;
          }
          // Prefer balanced melee/archer/cavalry mix
          return b.attack + b.defense + b.armor - (a.attack + a.defense + a.armor);
        });
        const pick = candidates[0];
        const res = recruitRegimentIntoArmy(state, s.id, null, pick.type);
        if (res.ok) {
          actions++;
          summary?.push(`${s.name} (AI): Recruiting ${pick.name}`);
        }
      }
    }
  }

  return actions;
}

export function runAutoManageAllSettlements(
  state: GameState,
  factionId: FactionId,
  summary?: string[]
): { ok: boolean; actions: number; message: string } {
  const owned = getFactionSettlements(state, factionId).filter((s) => s.autoManage?.enabled);
  if (owned.length === 0) {
    return { ok: false, actions: 0, message: 'No settlements have AI management enabled.' };
  }
  const foodStatus = getFactionFoodBalance(state, factionId).status;
  let total = 0;
  for (const s of owned) {
    total += runAutoManageForSettlement(state, s, summary, foodStatus);
  }
  return {
    ok: true,
    actions: total,
    message: total > 0
      ? `AI issued ${total} order${total > 1 ? 's' : ''} across ${owned.length} settlement${owned.length > 1 ? 's' : ''}.`
      : `AI checked ${owned.length} settlement${owned.length > 1 ? 's' : ''} — all on track.`,
  };
}

export function findRoadPath(settlements: Settlement[], startId: string, goalId: string): string[] {
  if (startId === goalId) return [];
  const byId = new Map<string, Settlement>();
  for (const s of settlements) byId.set(s.id, s);
  const queue: string[][] = [[startId]];
  const visited = new Set<string>([startId]);
  while (queue.length > 0) {
    const path = queue.shift()!;
    const node = byId.get(path[path.length - 1]);
    if (!node) continue;
    for (const next of node.neighbors) {
      if (next === goalId) return [...path, next];
      if (!visited.has(next)) { visited.add(next); queue.push([...path, next]); }
    }
  }
  return [];
}

export const SHIP_INFO: Record<
  NavalShipType,
  { name: string; costGold: number; upkeep: number; maxMp: number; capacity: string; desc: string }
> = {
  cog: {
    name: 'Transport Cog',
    costGold: 240,
    upkeep: 18,
    maxMp: 160,
    capacity: '1 Army',
    desc: 'Broad-beamed medieval merchant cog rigged to ferry royal armies across open seas.',
  },
  galley: {
    name: 'War Galley',
    costGold: 360,
    upkeep: 28,
    maxMp: 210,
    capacity: '1 Army (Fast)',
    desc: 'Oar-driven Mediterranean war galley swift enough to outrun coastal storms.',
  },
  carrack: {
    name: 'Royal Carrack',
    costGold: 520,
    upkeep: 38,
    maxMp: 190,
    capacity: '1 Army (Armored)',
    desc: 'Towering multi-deck Atlantic flagship built for long-range amphibious crusades.',
  },
};

export function findSeaPortPath(settlements: Settlement[], startId: string, goalId: string): string[] {
  if (startId === goalId) return [];
  const ports = settlements.filter((s) => s.hasPort);
  const byId = new Map<string, Settlement>();
  for (const s of ports) byId.set(s.id, s);
  const start = byId.get(startId);
  const goal = byId.get(goalId);
  if (!start || !goal) return [];
  // Direct shortest sea-hop Dijkstra across coastal port hubs (max single hop distance ~28 grid cells)
  const dist = new Map<string, number>();
  const prev = new Map<string, string | null>();
  const unvisited = new Set<string>(ports.map((p) => p.id));
  for (const p of ports) { dist.set(p.id, Infinity); prev.set(p.id, null); }
  dist.set(startId, 0);
  while (unvisited.size > 0) {
    let u: string | null = null;
    let best = Infinity;
    for (const id of unvisited) {
      const d = dist.get(id)!;
      if (d < best) { best = d; u = id; }
    }
    if (!u || best === Infinity) break;
    if (u === goalId) break;
    unvisited.delete(u);
    const su = byId.get(u)!;
    for (const v of unvisited) {
      const sv = byId.get(v)!;
      const d = Math.hypot(sv.x - su.x, sv.y - su.y);
      if (d <= 28) {
        const alt = best + d;
        if (alt < dist.get(v)!) {
          dist.set(v, alt);
          prev.set(v, u);
        }
      }
    }
  }
  const path: string[] = [];
  let cur: string | null = goalId;
  while (cur) {
    path.unshift(cur);
    cur = prev.get(cur) ?? null;
  }
  return path[0] === startId ? path : [];
}

export function recruitNavalFleet(
  state: GameState,
  settlementId: string,
  shipType: NavalShipType
): { ok: boolean; message: string; fleetId?: string } {
  const s = state.settlements.find((st) => st.id === settlementId);
  if (!s) return { ok: false, message: 'Settlement not found.' };
  if (!s.hasPort) return { ok: false, message: `${s.name} has no coastal port.` };
  const f = state.factions[s.ownerId];
  const info = SHIP_INFO[shipType];
  if (f.gold < info.costGold) return { ok: false, message: `Need ${info.costGold}g to build ${info.name}.` };
  f.gold -= info.costGold;
  if (!state.fleets) state.fleets = [];
  const fleet: NavalFleet = {
    id: `flt_${f.id}_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
    name: `${s.name} ${shipType === 'carrack' ? 'Armada' : shipType === 'galley' ? 'Squadron' : 'Flotilla'}`,
    ownerId: f.id,
    shipType,
    ships: shipType === 'carrack' ? 4 : shipType === 'galley' ? 6 : 5,
    x: s.x,
    y: s.y + 0.8,
    portSettlementId: s.id,
    embarkedArmyId: null,
    targetSettlementId: null,
    path: [],
    segmentProgress: 0,
    fromX: s.x,
    fromY: s.y + 0.8,
    toX: s.x,
    toY: s.y + 0.8,
    facing: 0,
    isSailing: false,
    movePoints: info.maxMp,
    maxMovePoints: info.maxMp,
  };
  state.fleets.push(fleet);
  return { ok: true, message: `${info.name} launched at ${s.name}!`, fleetId: fleet.id };
}

export function embarkArmyOnFleet(state: GameState, fleetId: string, armyId: string): { ok: boolean; message: string } {
  const flt = state.fleets?.find((f) => f.id === fleetId);
  const army = state.armies.find((a) => a.id === armyId);
  if (!flt || !army) return { ok: false, message: 'Fleet or army not found.' };
  if (flt.embarkedArmyId) return { ok: false, message: 'Fleet is already carrying an army.' };
  if (!flt.portSettlementId || army.settlementId !== flt.portSettlementId) {
    return { ok: false, message: 'Army must be stationed at the same port.' };
  }
  flt.embarkedArmyId = army.id;
  army.embarkedOnFleetId = flt.id;
  army.settlementId = null;
  army.isMarching = false;
  army.path = [];
  army.x = flt.x;
  army.y = flt.y;
  return { ok: true, message: `${army.name} embarked aboard ${flt.name}.` };
}

export function disembarkArmyFromFleet(state: GameState, fleetId: string): { ok: boolean; message: string } {
  const flt = state.fleets?.find((f) => f.id === fleetId);
  if (!flt || !flt.embarkedArmyId) return { ok: false, message: 'No army aboard this fleet.' };
  const army = state.armies.find((a) => a.id === flt.embarkedArmyId);
  const port = state.settlements.find((s) => s.id === flt.portSettlementId);
  if (!army || !port) return { ok: false, message: 'Fleet must dock at a coastal port to land troops.' };
  flt.embarkedArmyId = null;
  army.embarkedOnFleetId = null;
  army.x = port.x;
  army.y = port.y;
  army.settlementId = port.id;
  army.movePoints = Math.max(25, army.movePoints ?? 50);
  return { ok: true, message: `${army.name} landed at ${port.name}!` };
}

export function commandFleetToPort(state: GameState, fleetId: string, portId: string): { ok: boolean; message: string } {
  const flt = state.fleets?.find((f) => f.id === fleetId);
  const dest = state.settlements.find((s) => s.id === portId && s.hasPort);
  if (!flt || !dest || !flt.portSettlementId || flt.portSettlementId === portId) {
    return { ok: false, message: 'Select a valid destination port.' };
  }
  if (flt.movePoints <= 0) return { ok: false, message: 'Fleet movement exhausted — End Turn.' };
  const path = findSeaPortPath(state.settlements, flt.portSettlementId, portId);
  if (path.length < 2) return { ok: false, message: 'No sea lane connects those ports.' };
  const byId = new Map<string, Settlement>();
  for (const s of state.settlements) byId.set(s.id, s);
  const reachable = path.slice(1);
  const first = byId.get(reachable[0])!;
  const totalDist = path.slice(1).reduce((acc, id, i) => {
    const a = byId.get(path[i])!;
    const b = byId.get(id)!;
    return acc + Math.hypot(b.x - a.x, b.y - a.y);
  }, 0);
  flt.movePoints = Math.max(0, flt.movePoints - Math.round(totalDist * 3.8));
  flt.portSettlementId = null;
  flt.targetSettlementId = dest.id;
  flt.path = reachable;
  flt.fromX = flt.x;
  flt.fromY = flt.y;
  flt.toX = first.x;
  flt.toY = first.y + 0.8;
  flt.facing = Math.atan2(flt.toY - flt.y, flt.toX - flt.x);
  flt.segmentProgress = 0;
  flt.isSailing = true;
  return { ok: true, message: `${flt.name} setting sail for ${dest.name}!` };
}

export function getArmyMaxMp(army: Army, season?: GameState['season']): number {
  let hasSiege = false;
  let hasInfantry = false;
  let hasCavalry = false;
  for (const r of army.regiments) {
    const role = UNIT_STATS[r.type]?.role ?? 'infantry';
    if (role === 'siege') hasSiege = true;
    else if (role === 'cavalry' || role === 'horse_archer') hasCavalry = true;
    else hasInfantry = true;
  }
  let base = hasSiege ? 68 : !hasInfantry && hasCavalry ? 136 : 100;
  if (army.stance === 'forced') base = Math.round(base * 1.28);
  else if (army.stance === 'fortify') base = Math.round(base * 0.72);
  if (army.ownerId === 'sicily') base = Math.round(base * 1.15);
  if (army.isCrusading) base = Math.round(base * 1.4);
  // Authentic Medieval II seasonal campaigning penalties
  if (season === 'Winter') base = Math.round(base * 0.78);
  else if (season === 'Autumn') base = Math.round(base * 0.92);
  else if (season === 'Summer') base = Math.round(base * 1.06);
  return Math.max(46, base);
}

// =========================================================================
// Royal Family, Commanders, Disband & Retraining/Healing (Medieval II!)
// =========================================================================

const CULTURED_MALE_NAMES: Record<string, string[]> = {
  western: ['Edward', 'Richard', 'Henry', 'Geoffrey', 'William', 'Robert', 'Philip', 'Charles', 'Hugh', 'Stephen'],
  imperial: ['Heinrich', 'Friedrich', 'Otto', 'Konrad', 'Ludwig', 'Siegfried', 'Albrecht', 'Dietrich'],
  italian: ['Lorenzo', 'Marco', 'Matteo', 'Federico', 'Giacomo', 'Andrea', 'Enrico', 'Baldassare'],
  byzantine: ['Alexios', 'John', 'Manuel', 'Andronikos', 'Constantine', 'Theodore', 'Nikephoros'],
  islamic: ['Saladin', 'Tariq', 'Malik', 'Yusuf', 'Karim', 'Zahir', 'Mansur', 'Hassan'],
  nordic: ['Harald', 'Canute', 'Erik', 'Magnus', 'Olaf', 'Sven', 'Sigurd', 'Ragnar'],
  eastern: ['Casimir', 'Boleslaw', 'Wladyslaw', 'Yaroslav', 'Sviatoslav', 'Istvan', 'Laszlo'],
};

const CULTURED_FEMALE_NAMES: Record<string, string[]> = {
  western: ['Eleanor', 'Matilda', 'Isabella', 'Blanche', 'Marguerite', 'Adela', 'Beatrice'],
  imperial: ['Adelaide', 'Kunigunde', 'Mechthild', 'Gisela', 'Hedwig', 'Sophia'],
  italian: ['Caterina', 'Bianca', 'Violante', 'Elena', 'Lucrezia', 'Giovanna'],
  byzantine: ['Anna', 'Irene', 'Theodora', 'Zoe', 'Eudokia', 'Maria'],
  islamic: ['Amina', 'Fatima', 'Layla', 'Yasmin', 'Zaynab', 'Noor'],
  nordic: ['Astrid', 'Ingrid', 'Freya', 'Signe', 'Ragnhild', 'Thora'],
  eastern: ['Jadwiga', 'Anastasia', 'Olga', 'Dobrawa', 'Katalin', 'Zofia'],
};

const GENERAL_TRAITS = [
  'Natural Leader',
  'Siege Engineer',
  'Chivalrous Knight',
  'Feared Tactician',
  'Night Fighter',
  'Disciplinarian',
  'Master of Horse',
  'Pious Crusader',
];

function pickCultureName(culture: string, isFemale: boolean, seedIdx: number): string {
  const pool = isFemale
    ? (CULTURED_FEMALE_NAMES[culture] ?? CULTURED_FEMALE_NAMES.western)
    : (CULTURED_MALE_NAMES[culture] ?? CULTURED_MALE_NAMES.western);
  return pool[Math.abs(seedIdx) % pool.length];
}

/** Lazily ensures any faction (including pre-existing localStorage saves) has a full Royal Family & General corps! */
export function ensureFactionFamily(state: GameState, factionId: FactionId): Character[] {
  const f = state.factions[factionId];
  if (!f) return [];
  if (f.family && f.family.length > 0) return f.family;

  const seed = factionId.split('').reduce((s, ch) => s + ch.charCodeAt(0), 0);
  const surname = f.shortName;
  const leaderId = `ch_${factionId}_leader`;
  const heirId = `ch_${factionId}_heir`;
  const genId = `ch_${factionId}_gen1`;
  const princessId = `ch_${factionId}_prin1`;

  const leader: Character = {
    id: leaderId,
    name: f.rulerName,
    title: f.rulerTitle || 'Sovereign',
    role: 'leader',
    age: 42 + (seed % 10),
    isAlive: true,
    command: 5 + (seed % 3),
    chivalry: Math.min(10, Math.round(f.chivalry / 12)),
    dread: Math.min(10, Math.round(f.dread / 12)),
    piety: Math.min(10, Math.max(2, Math.round(f.popeFavor / 14))),
    loyalty: 10,
    traits: ['Royal Sovereign', GENERAL_TRAITS[seed % GENERAL_TRAITS.length]],
    portraitUrl: f.portraitUrl,
    spouseName: `${pickCultureName(f.culture, true, seed + 2)} of ${surname}`,
  };

  const heir: Character = {
    id: heirId,
    name: `${pickCultureName(f.culture, false, seed + 1)} of ${surname}`,
    title: 'Crown Prince',
    role: 'heir',
    age: 22 + (seed % 6),
    isAlive: true,
    command: 4 + ((seed + 1) % 3),
    chivalry: 4 + (seed % 3),
    dread: 2,
    piety: 4,
    loyalty: 9,
    traits: ['Heir Apparent', GENERAL_TRAITS[(seed + 3) % GENERAL_TRAITS.length]],
    portraitUrl: f.portraitUrl,
    fatherId: leaderId,
  };

  const gen: Character = {
    id: genId,
    name: `Marshal ${pickCultureName(f.culture, false, seed + 4)}`,
    title: 'High Marshal',
    role: 'general',
    age: 31 + (seed % 8),
    isAlive: true,
    command: 4 + ((seed + 2) % 4),
    chivalry: 3,
    dread: 3 + (seed % 3),
    piety: 2,
    loyalty: 8,
    traits: [GENERAL_TRAITS[(seed + 5) % GENERAL_TRAITS.length]],
    portraitUrl: f.portraitUrl,
  };

  const princess: Character = {
    id: princessId,
    name: `Lady ${pickCultureName(f.culture, true, seed + 3)}`,
    title: 'Royal Princess',
    role: 'princess',
    age: 19 + (seed % 5),
    isAlive: true,
    command: 1,
    chivalry: 6,
    dread: 0,
    piety: 6,
    loyalty: 10,
    traits: ['Noble Blood', 'Graceful Envoy'],
    portraitUrl: f.portraitUrl,
    fatherId: leaderId,
    spouseName: null,
  };

  f.family = [leader, heir, gen, princess];

  // Link any existing armies belonging to this faction to the leader / heir / marshal
  const myArmies = state.armies.filter((a) => a.ownerId === factionId);
  const commanders = [leader, heir, gen];
  myArmies.forEach((a, idx) => {
    if (!a.commanderId && commanders[idx]) {
      a.commanderId = commanders[idx].id;
      a.generalName = commanders[idx].name;
      commanders[idx].assignedArmyId = a.id;
    }
  });

  return f.family;
}

export function getArmyCommander(state: GameState, army: Army): Character | null {
  const fam = ensureFactionFamily(state, army.ownerId);
  if (army.commanderId) {
    const ch = fam.find((c) => c.id === army.commanderId && c.isAlive);
    if (ch) return ch;
  }
  return null;
}

export function appointHeir(state: GameState, factionId: FactionId, charId: string): { ok: boolean; message: string } {
  const fam = ensureFactionFamily(state, factionId);
  const target = fam.find((c) => c.id === charId && c.isAlive);
  if (!target) return { ok: false, message: 'Character not found.' };
  if (target.role === 'leader') return { ok: false, message: 'Already the ruling sovereign.' };
  if (target.role === 'princess' || target.role === 'consort') {
    return { ok: false, message: 'Only a prince or general may be named Heir.' };
  }
  for (const c of fam) {
    if (c.role === 'heir') {
      c.role = 'general';
      c.title = 'Royal General';
    }
  }
  target.role = 'heir';
  target.title = 'Crown Prince';
  target.loyalty = Math.min(10, target.loyalty + 2);
  addChronicle(state, 'diplomacy', `${target.name} Named Heir`, `${state.factions[factionId].shortName} proclaimed a new successor to the throne.`, [factionId]);
  return { ok: true, message: `${target.name} is now Heir Apparent!` };
}

export function assignCommanderToArmy(state: GameState, charId: string, armyId: string): { ok: boolean; message: string } {
  const army = state.armies.find((a) => a.id === armyId);
  if (!army) return { ok: false, message: 'Army not found.' };
  const fam = ensureFactionFamily(state, army.ownerId);
  const ch = fam.find((c) => c.id === charId && c.isAlive);
  if (!ch) return { ok: false, message: 'Commander not found.' };
  if (ch.role === 'princess' || ch.role === 'consort') {
    return { ok: false, message: 'Princesses cannot command field armies.' };
  }
  // Detach from any previous army
  for (const other of state.armies) {
    if (other.ownerId === army.ownerId && other.commanderId === ch.id) {
      other.commanderId = null;
      other.generalName = `Captain of ${other.name}`;
    }
  }
  // Detach previous commander of this army
  if (army.commanderId) {
    const prev = fam.find((c) => c.id === army.commanderId);
    if (prev) prev.assignedArmyId = null;
  }
  army.commanderId = ch.id;
  army.generalName = ch.name;
  ch.assignedArmyId = army.id;
  return { ok: true, message: `${ch.name} (★${ch.command}) now commands ${army.name}!` };
}

export function recruitGeneral(
  state: GameState,
  factionId: FactionId,
  settlementId?: string | null,
  options?: { attachToArmy?: boolean; raiseBodyguardIfNone?: boolean }
): { ok: boolean; message: string; character?: Character; armyId?: string } {
  const f = state.factions[factionId];
  const cost = 350;
  if (f.gold < cost) return { ok: false, message: `Need ${cost}g to knight a noble commander.` };
  const fam = ensureFactionFamily(state, factionId);
  if (fam.filter((c) => c.isAlive && c.role !== 'princess' && c.role !== 'consort').length >= 10) {
    return { ok: false, message: 'Royal court already has maximum active commanders.' };
  }
  const s = settlementId
    ? state.settlements.find((st) => st.id === settlementId && st.ownerId === factionId)
    : state.settlements.find((st) => st.id === f.capitalId && st.ownerId === factionId);
  f.gold -= cost;
  const idx = fam.length + Math.floor(Math.random() * 10);
  const newGen: Character = {
    id: `ch_${factionId}_gen_${Date.now()}`,
    name: `Sir ${pickCultureName(f.culture, false, idx)} of ${f.shortName}`,
    title: 'Field Commander',
    role: 'general',
    age: 24 + (idx % 12),
    isAlive: true,
    command: 3 + (idx % 4),
    chivalry: 2 + (idx % 4),
    dread: 1 + (idx % 4),
    piety: 2,
    loyalty: 8,
    traits: [GENERAL_TRAITS[idx % GENERAL_TRAITS.length]],
    portraitUrl: f.portraitUrl,
    assignedSettlementId: s?.id ?? settlementId ?? f.capitalId,
  };
  fam.push(newGen);

  let attachedArmyId: string | undefined;
  if (s && options?.attachToArmy) {
    const stationed = state.armies.find(
      (a) => a.ownerId === factionId && a.settlementId === s.id && !a.inBattleId && !a.commanderId
    );
    if (stationed) {
      assignCommanderToArmy(state, stationed.id, newGen.id);
      attachedArmyId = stationed.id;
    } else if (options.raiseBodyguardIfNone) {
      const unitType: UnitType = f.roster.includes('mailed_knights')
        ? 'mailed_knights'
        : f.roster.includes('feudal_knights')
        ? 'feudal_knights'
        : f.roster[0] ?? 'spear_militia';
      const newArmy: Army = {
        id: `army_${factionId}_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
        name: `${newGen.name}'s Host`,
        ownerId: factionId,
        commanderId: newGen.id,
        generalName: newGen.name,
        x: s.x,
        y: s.y,
        settlementId: s.id,
        targetSettlementId: null,
        path: [],
        segmentProgress: 0,
        fromX: s.x,
        fromY: s.y,
        toX: s.x,
        toY: s.y,
        facing: 1,
        stance: 'balanced',
        regiments: [createRegiment(unitType, factionId, 1)],
        inBattleId: null,
        isMarching: false,
        supply: 100,
        movePoints: 100,
        maxMovePoints: 100,
      };
      state.armies.push(newArmy);
      newGen.assignedArmyId = newArmy.id;
      attachedArmyId = newArmy.id;
    }
  }

  addChronicle(state, 'diplomacy', `Commander Knighted`, `${newGen.name} joined the retinue of ${f.shortName}.`, [factionId], s?.id);
  const attachNote = attachedArmyId
    ? ` & took field command at ${s?.name ?? 'capital'}`
    : '';
  return {
    ok: true,
    message: `Knighted ${newGen.name} (★${newGen.command})${attachNote}!`,
    character: newGen,
    armyId: attachedArmyId,
  };
}

export function marchOutGarrison(
  state: GameState,
  settlementId: string,
  keepOneGuard = true
): { ok: boolean; message: string; armyId?: string } {
  const s = state.settlements.find((st) => st.id === settlementId);
  if (!s) return { ok: false, message: 'Settlement not found.' };
  if (s.ownerId !== state.playerFactionId) return { ok: false, message: 'You do not hold this settlement.' };
  if (s.siegedByArmyId) return { ok: false, message: 'Cannot sortie garrison normally while besieged — sally forth from siege controls.' };
  if (s.garrison.length === 0) return { ok: false, message: 'No garrison regiments left to march out.' };

  const leaveBehind = keepOneGuard && s.garrison.length > 1 ? 1 : 0;
  const maxMoveable = s.garrison.length - leaveBehind;
  if (maxMoveable <= 0) return { ok: false, message: 'Only 1 watch regiment remains.' };

  const stationed = state.armies.find(
    (a) => a.ownerId === s.ownerId && a.settlementId === s.id && !a.inBattleId && a.regiments.length < MAX_ARMY_REGIMENTS
  );

  let targetArmy: Army;
  if (stationed) {
    targetArmy = stationed;
  } else {
    targetArmy = {
      id: `army_${s.ownerId}_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
      name: `${s.name} Field Host`,
      ownerId: s.ownerId,
      generalName: `Marshal of ${s.name}`,
      x: s.x,
      y: s.y,
      settlementId: s.id,
      targetSettlementId: null,
      path: [],
      segmentProgress: 0,
      fromX: s.x,
      fromY: s.y,
      toX: s.x,
      toY: s.y,
      facing: 1,
      stance: 'balanced',
      regiments: [],
      inBattleId: null,
      isMarching: false,
      supply: 100,
      movePoints: 100,
      maxMovePoints: 100,
    };
    state.armies.push(targetArmy);
  }

  const freeSlots = MAX_ARMY_REGIMENTS - targetArmy.regiments.length;
  const takeCount = Math.min(maxMoveable, freeSlots);
  if (takeCount <= 0) {
    return { ok: false, message: `${targetArmy.name} is already at max size (${MAX_ARMY_REGIMENTS} regiments).` };
  }

  // Leave the weakest/smallest militia behind as city watch, march the strongest units out
  const sorted = [...s.garrison].sort((a, b) => b.men - a.men);
  const marchingRegs = sorted.slice(0, takeCount);
  const stayingRegs = sorted.slice(takeCount);
  targetArmy.regiments.push(...marchingRegs);
  s.garrison = stayingRegs;
  if ((targetArmy.movePoints ?? 0) < 100 && targetArmy.path.length === 0) {
    // Allow immediate orders if freshly formed
    targetArmy.movePoints = Math.max(targetArmy.movePoints ?? 0, stationed ? (targetArmy.movePoints ?? 0) : 100);
  }

  return {
    ok: true,
    message: `Marched ${takeCount} regiment${takeCount > 1 ? 's' : ''} from ${s.name} into ${targetArmy.name} — tap any target to move!`,
    armyId: targetArmy.id,
  };
}

export function marryCharacter(state: GameState, factionId: FactionId, charId: string): { ok: boolean; message: string } {
  const f = state.factions[factionId];
  const fam = ensureFactionFamily(state, factionId);
  const ch = fam.find((c) => c.id === charId && c.isAlive);
  if (!ch) return { ok: false, message: 'Royal member not found.' };
  if (ch.spouseName) return { ok: false, message: `${ch.name} is already wed.` };

  const idx = fam.length + Math.floor(Math.random() * 8);
  if (ch.role === 'princess') {
    const husbandName = `Lord ${pickCultureName(f.culture, false, idx)} de ${f.shortName}`;
    ch.spouseName = husbandName;
    const dowry = 320;
    f.gold += dowry;
    f.chivalry = Math.min(100, f.chivalry + 6);
    const sonInLaw: Character = {
      id: `ch_${factionId}_sil_${Date.now()}`,
      name: husbandName,
      title: 'Royal Consort-General',
      role: 'general',
      age: 24 + (idx % 8),
      isAlive: true,
      command: 4 + (idx % 3),
      chivalry: 5,
      dread: 1,
      piety: 4,
      loyalty: 9,
      traits: ['Adopted Son-in-Law', GENERAL_TRAITS[idx % GENERAL_TRAITS.length]],
      portraitUrl: f.portraitUrl,
      spouseName: ch.name,
    };
    fam.push(sonInLaw);
    addChronicle(state, 'diplomacy', `Royal Wedding`, `${ch.name} wed ${husbandName}, strengthening the house (+${dowry}g).`, [factionId]);
    return { ok: true, message: `${ch.name} wed ${husbandName}! +${dowry}g & new General joined court.` };
  }

  ch.spouseName = `${pickCultureName(f.culture, true, idx)} of ${f.shortName}`;
  ch.loyalty = Math.min(10, ch.loyalty + 2);
  ch.chivalry = Math.min(10, ch.chivalry + 1);
  f.gold += 180;
  return { ok: true, message: `${ch.name} wed ${ch.spouseName} (+180g dowry, +2 Loyalty).` };
}

export function disbandRegiment(state: GameState, armyId: string, regimentId: string): { ok: boolean; message: string; armyRemoved?: boolean } {
  const armyIdx = state.armies.findIndex((a) => a.id === armyId);
  if (armyIdx === -1) return { ok: false, message: 'Army not found.' };
  const army = state.armies[armyIdx];
  const regIdx = army.regiments.findIndex((r) => r.id === regimentId);
  if (regIdx === -1) return { ok: false, message: 'Regiment not found.' };
  const [reg] = army.regiments.splice(regIdx, 1);
  const refundMen = Math.max(0, Math.round(reg.men * 0.5));
  const f = state.factions[army.ownerId];
  if (f) f.manpower = Math.min(8000, f.manpower + refundMen);

  const name = UNIT_STATS[reg.type]?.name ?? reg.type;
  if (army.regiments.length === 0) {
    disbandArmy(state, army.id);
    return { ok: true, message: `Disbanded last regiment (${name}, +${refundMen} MP). Army dissolved.`, armyRemoved: true };
  }
  return { ok: true, message: `Disbanded ${name} (+${refundMen} manpower returned).` };
}

export function disbandArmy(state: GameState, armyId: string): { ok: boolean; message: string } {
  const armyIdx = state.armies.findIndex((a) => a.id === armyId);
  if (armyIdx === -1) return { ok: false, message: 'Army not found.' };
  const [army] = state.armies.splice(armyIdx, 1);
  const totalMen = getArmyMen(army.regiments);
  const refundMen = Math.round(totalMen * 0.5);
  const f = state.factions[army.ownerId];
  if (f) f.manpower = Math.min(8000, f.manpower + refundMen);

  // Release any assigned commander back to the court
  if (army.commanderId && f?.family) {
    const ch = f.family.find((c) => c.id === army.commanderId);
    if (ch) ch.assignedArmyId = null;
  }
  // Lift any siege this army maintained
  for (const s of state.settlements) {
    if (s.siegedByArmyId === army.id) {
      s.siegedByArmyId = null;
      s.siegeTurns = 0;
      s.siegeProgress = 0;
      s.siegeHoldoutTurns = undefined;
      s.siegeEquipment = undefined;
    }
  }
  return { ok: true, message: `Disbanded ${army.name} (+${refundMen} manpower returned to realm pool).` };
}

export function getArmyHealingRate(state: GameState, army: Army): { menPerRegiment: number; label: string; inFriendlySettlement: boolean } {
  if (army.inBattleId) return { menPerRegiment: 0, label: 'In Battle', inFriendlySettlement: false };
  const fb = getFactionFoodBalance(state, army.ownerId);
  if (fb.status === 'famine') {
    return { menPerRegiment: 0, label: 'Food Shortage — replenishment paused', inFriendlySettlement: false };
  }
  const foodBonus = fb.status === 'abundant' ? 1.15 : fb.status === 'surplus' ? 1.1 : 1.0;
  const s = army.settlementId ? state.settlements.find((st) => st.id === army.settlementId) : undefined;
  if (s && s.ownerId === army.ownerId && !s.siegedByArmyId) {
    const rate = Math.round((20 + s.buildings.barracks * 10 + (s.isCastle ? 8 : 0)) * foodBonus);
    return {
      menPerRegiment: rate,
      label: `${s.name} (+${rate}/reg${foodBonus > 1 ? ' · Surplus' : ''})`,
      inFriendlySettlement: true,
    };
  }
  if (army.stance === 'fortify') {
    const rate = Math.round(8 * foodBonus);
    return { menPerRegiment: rate, label: `Camp Fortified (+${rate}/reg per turn)`, inFriendlySettlement: false };
  }
  return { menPerRegiment: 0, label: 'In Field (0/turn — camp or garrison)', inFriendlySettlement: false };
}

export function getRegimentArmorUpgradeInfo(
  reg: Regiment,
  settlementArmourerLevel = 0
): { canUpgrade: boolean; currentLevel: number; targetLevel: number; goldCost: number } {
  const baseTier = getUnitBaseArmorTier(reg.type);
  const maxTier = getUnitMaxArmorTier(reg.type);
  const cur = Math.max(baseTier, reg.armorLevel ?? baseTier);
  const target = Math.min(maxTier, settlementArmourerLevel);
  if (target <= cur) return { canUpgrade: false, currentLevel: cur, targetLevel: cur, goldCost: 0 };
  const diff = target - cur;
  return {
    canUpgrade: true,
    currentLevel: cur,
    targetLevel: target,
    goldCost: 35 + diff * 30,
  };
}

export function getRegimentRetrainCost(
  reg: Regiment,
  barracksLevel = 0,
  armourerLevel = 0
): { missing: number; gold: number; manpower: number; armorUpgradeLevel: number } {
  const missing = Math.max(0, Math.round(reg.maxMen - reg.men));
  const armorInfo = getRegimentArmorUpgradeInfo(reg, armourerLevel);
  if (missing <= 0 && !armorInfo.canUpgrade) {
    return { missing: 0, gold: 0, manpower: 0, armorUpgradeLevel: 0 };
  }
  const st = UNIT_STATS[reg.type] ?? UNIT_STATS.spear_militia;
  const frac = missing > 0 ? missing / Math.max(1, reg.maxMen) : 0;
  const discount = Math.max(0.7, 1 - barracksLevel * 0.08);
  const menGold = missing > 0 ? Math.max(12, Math.round(st.costGold * frac * 0.55 * discount)) : 0;
  return {
    missing,
    gold: menGold + armorInfo.goldCost,
    manpower: missing > 0 ? Math.max(1, Math.round(missing * 0.6)) : 0,
    armorUpgradeLevel: armorInfo.canUpgrade ? armorInfo.targetLevel : 0,
  };
}

export function retrainRegiment(
  state: GameState,
  settlementId: string,
  armyId: string,
  regimentId: string
): { ok: boolean; message: string } {
  const s = state.settlements.find((st) => st.id === settlementId);
  const army = state.armies.find((a) => a.id === armyId);
  if (!s || !army) return { ok: false, message: 'Settlement or army not found.' };
  if (s.ownerId !== army.ownerId) return { ok: false, message: 'Must be in a friendly settlement to retrain.' };
  if (s.siegedByArmyId) return { ok: false, message: 'Cannot retrain while under siege!' };
  const reg = army.regiments.find((r) => r.id === regimentId);
  if (!reg) return { ok: false, message: 'Regiment not found.' };
  const cost = getRegimentRetrainCost(reg, s.buildings.barracks, s.buildings.armourer ?? 0);
  if (cost.missing <= 0 && cost.armorUpgradeLevel <= 0) {
    return { ok: false, message: 'Regiment is already at full strength & max armour.' };
  }
  const f = state.factions[army.ownerId];
  if (f.gold < cost.gold) return { ok: false, message: `Need ${cost.gold}g to retrain.` };
  if (f.manpower < cost.manpower) return { ok: false, message: `Need ${cost.manpower} manpower to retrain.` };

  f.gold -= cost.gold;
  f.manpower -= cost.manpower;
  reg.men = reg.maxMen;
  if (cost.armorUpgradeLevel > 0) reg.armorLevel = cost.armorUpgradeLevel;
  if (s.buildings.barracks >= 2 && reg.experience < 5 && cost.missing > 0) reg.experience += 1;
  const armorNote =
    cost.armorUpgradeLevel > 0
      ? `, armour → ${getArmorTierInfo(cost.armorUpgradeLevel).shortName}`
      : '';
  return {
    ok: true,
    message: `Retrained ${UNIT_STATS[reg.type]?.name ?? reg.type} (+${cost.missing} men${armorNote}, -${cost.gold}g).`,
  };
}

export function retrainArmy(
  state: GameState,
  settlementId: string,
  armyId: string
): { ok: boolean; message: string } {
  const s = state.settlements.find((st) => st.id === settlementId);
  const army = state.armies.find((a) => a.id === armyId);
  if (!s || !army) return { ok: false, message: 'Settlement or army not found.' };
  if (s.ownerId !== army.ownerId) return { ok: false, message: 'Must be stationed in a friendly settlement to retrain.' };
  if (s.siegedByArmyId) return { ok: false, message: 'Cannot retrain while under siege!' };
  const f = state.factions[army.ownerId];
  let healedRegs = 0;
  let armorUpgrades = 0;
  let totalMen = 0;
  let totalGold = 0;
  for (const reg of army.regiments) {
    const cost = getRegimentRetrainCost(reg, s.buildings.barracks, s.buildings.armourer ?? 0);
    if (cost.missing <= 0 && cost.armorUpgradeLevel <= 0) continue;
    if (f.gold < cost.gold || f.manpower < cost.manpower) break;
    f.gold -= cost.gold;
    f.manpower -= cost.manpower;
    reg.men = reg.maxMen;
    if (cost.armorUpgradeLevel > 0) {
      reg.armorLevel = cost.armorUpgradeLevel;
      armorUpgrades++;
    }
    if (s.buildings.barracks >= 2 && reg.experience < 5 && cost.missing > 0) reg.experience += 1;
    healedRegs++;
    totalMen += cost.missing;
    totalGold += cost.gold;
  }
  if (healedRegs === 0) {
    const anyWork = army.regiments.some(
      (r) => r.men < r.maxMen || getRegimentArmorUpgradeInfo(r, s.buildings.armourer ?? 0).canUpgrade
    );
    return {
      ok: false,
      message: anyWork ? 'Not enough gold or manpower to retrain.' : 'All regiments are already at full strength & max armour!',
    };
  }
  const armNote = armorUpgrades > 0 ? `, ${armorUpgrades} armour upgraded` : '';
  return {
    ok: true,
    message: `Retrained ${healedRegs} regiment${healedRegs > 1 ? 's' : ''} (+${totalMen} men${armNote}, -${totalGold}g)!`,
  };
}

export function getMoveCost(a: Settlement, b: Settlement, season?: GameState['season']): number {
  const dist = Math.hypot(a.x - b.x, a.y - b.y);
  // Higher-tier & market/capital settlements have paved Roman/royal roads reducing march cost!
  const roadLevel = (a.isCapital ? 2 : a.tier >= 3 ? 1 : 0) + (b.isCapital ? 2 : b.tier >= 3 ? 1 : 0) + (a.buildings.market >= 2 ? 1 : 0) + (b.buildings.market >= 2 ? 1 : 0);
  const roadDiscount = Math.max(0.64, 1.0 - roadLevel * 0.068);
  let terrainPen = 0;
  if (b.biome === 'highland' || a.biome === 'highland') terrainPen += season === 'Winter' ? 34 : 20;
  if (b.biome === 'forest') terrainPen += 12;
  if (b.biome === 'arid') terrainPen += season === 'Summer' ? 18 : 13;
  if (b.biome === 'river') terrainPen += 10;
  if (b.biome === 'coastal' && a.biome === 'coastal' && a.hasPort && b.hasPort) terrainPen -= 4;
  return Math.max(20, Math.min(96, Math.round((dist * 8.0 + terrainPen) * roadDiscount)));
}

export interface RoutePreviewHop {
  fromId: string;
  toId: string;
  cost: number;
  turn: number;
  hostile: boolean;
}

export function getArmyRoutePreview(
  state: GameState,
  army: Army,
  targetSettlementId: string
): RoutePreviewHop[] {
  const byId = new Map<string, Settlement>();
  for (const s of state.settlements) byId.set(s.id, s);
  let startId = army.settlementId;
  if (!startId) {
    let bestD = 999;
    for (const s of state.settlements) {
      const d = Math.hypot(s.x - army.x, s.y - army.y);
      if (d < bestD) { bestD = d; startId = s.id; }
    }
  }
  if (!startId || startId === targetSettlementId) return [];
  const path = findRoadPath(state.settlements, startId, targetSettlementId);
  if (path.length < 2) return [];
  const maxMp = getArmyMaxMp(army, state.season);
  let mpLeft = army.movePoints ?? maxMp;
  let turn = 1;
  const hops: RoutePreviewHop[] = [];
  for (let i = 1; i < path.length; i++) {
    const prev = byId.get(path[i - 1]);
    const nxt = byId.get(path[i]);
    if (!prev || !nxt) break;
    const cost = getMoveCost(prev, nxt, state.season);
    if (mpLeft < cost && (i > 1 || mpLeft < Math.min(cost, maxMp * 0.25))) {
      turn += 1;
      mpLeft = maxMp;
    }
    mpLeft = Math.max(0, mpLeft - cost);
    const hostile = isAtWar(state, army.ownerId, nxt.ownerId);
    hops.push({ fromId: prev.id, toId: nxt.id, cost, turn, hostile });
    if (hostile) break;
  }
  return hops;
}

export function getPathTurnEta(state: GameState, army: Army, targetSettlementId: string): { totalCost: number; turns: number } {
  const hops = getArmyRoutePreview(state, army, targetSettlementId);
  if (hops.length === 0) return { totalCost: 0, turns: 0 };
  const totalCost = hops.reduce((acc, h) => acc + h.cost, 0);
  return { totalCost, turns: hops[hops.length - 1].turn };
}

export const SIEGE_BUILD_COSTS: Record<'ram' | 'ladder' | 'tower', number> = {
  ladder: 15,
  ram: 22,
  tower: 38,
};

export const SIEGE_BUILD_TURNS: Record<'ram' | 'ladder' | 'tower', number> = {
  ladder: 1,
  ram: 1,
  tower: 2,
};

export function hasSiegeArtillery(army: Army): boolean {
  return army.regiments.some((r) => r.men > 0 && (UNIT_STATS[r.type]?.role ?? 'infantry') === 'siege');
}

export function getArmySiegeBuildPoints(army: Army, state?: GameState): number {
  let pts = 0;
  for (const r of army.regiments) {
    const role = UNIT_STATS[r.type]?.role ?? 'infantry';
    if (role === 'cavalry' || role === 'horse_archer') pts += r.men * 0.015;
    else if (role === 'siege') pts += r.men * 0.095;
    else pts += r.men * 0.055; // Infantry / polearms / archers build siege gear!
  }
  if (state) {
    const cmd = getArmyCommander(state, army);
    if (cmd) {
      pts += cmd.command * 2.5;
      if (cmd.traits.includes('Siege Engineer')) pts *= 1.25;
    }
  }
  return Math.max(12, Math.round(pts));
}

export function getSiegeBuildEtaTurns(army: Army | undefined, kind: 'ram' | 'ladder' | 'tower'): number {
  const cost = SIEGE_BUILD_COSTS[kind];
  const pts = army ? getArmySiegeBuildPoints(army) : 16;
  return Math.max(1, Math.ceil(cost / Math.max(1, pts)));
}

export function canLaunchSiegeAssault(army: Army, settlement: Settlement): boolean {
  if (settlement.fortHp <= 0) return true;
  if (hasSiegeArtillery(army)) return true;
  const eq = settlement.siegeEquipment;
  if (!eq) return false;
  return eq.rams > 0 || eq.ladders > 0 || eq.towers > 0;
}

export function beginSiege(state: GameState, armyId: string, settlementId: string): { ok: boolean; message: string } {
  const army = state.armies.find((a) => a.id === armyId);
  const s = state.settlements.find((st) => st.id === settlementId);
  if (!army || !s) return { ok: false, message: 'Army or settlement not found.' };
  if (s.siegedByArmyId === army.id) return { ok: true, message: `Maintaining siege of ${s.name}.` };

  const cmd = getArmyCommander(state, army);
  const dreadReduction = cmd ? Math.floor(cmd.dread / 3) : 0;
  const baseHoldout = Math.max(3, (s.isCastle ? 7 : 5) + Math.min(4, Math.floor((s.tier + s.buildings.farms) * 0.65)) - dreadReduction);
  s.siegedByArmyId = army.id;
  s.siegeTurns = 0;
  s.siegeProgress = 0;
  s.siegeHoldoutTurns = baseHoldout;
  s.siegeEquipment = {
    rams: 0,
    ladders: 0,
    towers: 0,
    building: null,
    buildTurnsLeft: 0,
    buildProgress: 0,
    buildCost: 0,
    queued: [],
  };
  army.settlementId = null;
  army.isMarching = false;
  army.path = [];
  army.targetSettlementId = null;
  army.queuedDestinationId = null;
  army.queuedPath = [];
  // Position siege camp right outside the walls
  army.x = s.x - 0.55;
  army.y = s.y + 0.45;
  army.movePoints = 0;
  const hasArt = hasSiegeArtillery(army);
  addChronicle(
    state,
    'war',
    `Siege of ${s.name}`,
    hasArt
      ? `${state.factions[army.ownerId].shortName} encircles ${s.name} with siege artillery — immediate assault possible!`
      : `${state.factions[army.ownerId].shortName} encircles ${s.name} (Holdout: ${baseHoldout}T). Build siege engines to storm the walls.`,
    [army.ownerId, s.ownerId],
    s.id
  );
  addCallout(state, s.x, s.y - 0.7, hasArt ? 'SIEGE · ASSAULT READY' : 'BESIEGED', hasArt ? '#22c55e' : '#f59e0b');
  return {
    ok: true,
    message: hasArt
      ? `${army.name} laid siege to ${s.name} — Artillery allows immediate assault!`
      : `${army.name} laid siege to ${s.name} (Holdout: ${baseHoldout}T). Build ladders, ram, or tower first.`,
  };
}

export function queueCampaignSiegeBuild(
  state: GameState,
  settlementId: string,
  kind: 'ram' | 'ladder' | 'tower'
): { ok: boolean; message: string } {
  const s = state.settlements.find((st) => st.id === settlementId);
  if (!s || !s.siegedByArmyId) return { ok: false, message: 'Settlement is not under siege.' };
  const army = state.armies.find((a) => a.id === s.siegedByArmyId);
  if (!s.siegeEquipment) {
    s.siegeEquipment = { rams: 0, ladders: 0, towers: 0, building: null, buildTurnsLeft: 0, buildProgress: 0, buildCost: 0, queued: [] };
  }
  const eq = s.siegeEquipment;
  eq.queued = eq.queued ?? [];
  const label = kind === 'ram' ? 'Battering Ram' : kind === 'ladder' ? 'Scaling Ladders' : 'Siege Tower';
  const cost = SIEGE_BUILD_COSTS[kind];
  const eta = getSiegeBuildEtaTurns(army, kind);

  if (!eq.building) {
    eq.building = kind;
    eq.buildProgress = 0;
    eq.buildCost = cost;
    eq.buildTurnsLeft = eta;
    return { ok: true, message: `Constructing ${label} (~${eta} turn${eta > 1 ? 's' : ''}, ${cost} pts).` };
  }
  if (eq.queued.length >= 3) {
    return { ok: false, message: 'Siege workshop queue is full (max 4 engines).' };
  }
  eq.queued.push(kind);
  return { ok: true, message: `Queued ${label} (${eq.queued.length + 1} in build queue).` };
}

export function cancelCampaignSiegeBuild(state: GameState, settlementId: string): { ok: boolean; message: string } {
  const s = state.settlements.find((st) => st.id === settlementId);
  const eq = s?.siegeEquipment;
  if (!s || !eq || !eq.building) return { ok: false, message: 'No siege engine under construction.' };
  eq.queued = eq.queued ?? [];
  if (eq.queued.length > 0) {
    const next = eq.queued.shift()!;
    const army = s.siegedByArmyId ? state.armies.find((a) => a.id === s.siegedByArmyId) : undefined;
    eq.building = next;
    eq.buildProgress = 0;
    eq.buildCost = SIEGE_BUILD_COSTS[next];
    eq.buildTurnsLeft = getSiegeBuildEtaTurns(army, next);
  } else {
    eq.building = null;
    eq.buildProgress = 0;
    eq.buildCost = 0;
    eq.buildTurnsLeft = 0;
  }
  return { ok: true, message: 'Siege construction cancelled.' };
}

export function liftSiege(state: GameState, settlementId: string): { ok: boolean; message: string } {
  const s = state.settlements.find((st) => st.id === settlementId);
  if (!s || !s.siegedByArmyId) return { ok: false, message: 'No active siege.' };
  const army = state.armies.find((a) => a.id === s.siegedByArmyId);
  s.siegedByArmyId = null;
  s.siegeTurns = 0;
  s.siegeProgress = 0;
  s.siegeHoldoutTurns = undefined;
  s.siegeEquipment = undefined;
  if (army) army.movePoints = Math.max(25, Math.round(getArmyMaxMp(army, state.season) * 0.4));
  return { ok: true, message: `Siege of ${s.name} lifted.` };
}

export function launchSiegeAssault(state: GameState, settlementId: string): { ok: boolean; message: string; battle?: ActiveBattle } {
  const s = state.settlements.find((st) => st.id === settlementId);
  if (!s || !s.siegedByArmyId) return { ok: false, message: 'No army is besieging this settlement.' };
  const army = state.armies.find((a) => a.id === s.siegedByArmyId);
  if (!army) return { ok: false, message: 'Besieging army not found.' };
  if (!canLaunchSiegeAssault(army, s)) {
    return { ok: false, message: 'Build Ladders, a Ram, or a Siege Tower first — or bring Catapults / Trebuchets.' };
  }
  const defenders = state.armies.filter(
    (o) => o.id !== army.id && o.settlementId === s.id && !o.inBattleId && isAtWar(state, army.ownerId, o.ownerId)
  );
  const battle = createTacticalBattle(state, army, defenders[0] ?? null, s, true);
  state.activeBattle = battle;
  state.pendingMapBattleId = battle.id;
  army.inBattleId = battle.id;
  if (defenders[0]) defenders[0].inBattleId = battle.id;
  return { ok: true, message: `Assaulting ${s.name}!`, battle };
}

export function sallyOutFromSettlement(
  state: GameState,
  settlementId: string
): { ok: boolean; message: string; battle?: ActiveBattle } {
  const s = state.settlements.find((st) => st.id === settlementId);
  if (!s || !s.siegedByArmyId) return { ok: false, message: 'Settlement is not under siege.' };
  const besieger = state.armies.find((a) => a.id === s.siegedByArmyId);
  if (!besieger) {
    s.siegedByArmyId = null;
    s.siegeTurns = 0;
    s.siegeHoldoutTurns = undefined;
    return { ok: false, message: 'Besieging army is no longer present.' };
  }
  const defArmies = state.armies.filter(
    (o) => o.id !== besieger.id && o.settlementId === s.id && !o.inBattleId && o.ownerId === s.ownerId
  );
  const defArmy = defArmies[0] ?? null;
  if (!defArmy && s.garrison.length === 0) {
    return acceptSiegeSurrender(state, settlementId);
  }
  const battle = createTacticalBattle(state, besieger, defArmy, s, false, { isSallyOut: true });
  state.activeBattle = battle;
  state.pendingMapBattleId = battle.id;
  state.pendingSiegeDecision = null;
  besieger.inBattleId = battle.id;
  if (defArmy) defArmy.inBattleId = battle.id;
  return {
    ok: true,
    message: `${s.name} garrison sallies forth to face ${besieger.name} in the open field!`,
    battle,
  };
}

export function acceptSiegeSurrender(
  state: GameState,
  settlementId: string
): { ok: boolean; message: string } {
  const s = state.settlements.find((st) => st.id === settlementId);
  if (!s || !s.siegedByArmyId) return { ok: false, message: 'Settlement is not under siege.' };
  const besieger = state.armies.find((a) => a.id === s.siegedByArmyId);
  if (!besieger) return { ok: false, message: 'Besieging army not found.' };
  const oldOwner = s.ownerId;
  s.ownerId = besieger.ownerId;
  s.siegedByArmyId = null;
  s.siegeTurns = 0;
  s.siegeProgress = 0;
  s.siegeHoldoutTurns = undefined;
  s.siegeEquipment = undefined;
  s.constructionQueue = [];
  s.recruitmentQueue = [];
  s.publicOrder = 60;
  s.garrison = [createRegiment('spear_militia', besieger.ownerId)];
  besieger.settlementId = s.id;
  besieger.x = s.x;
  besieger.y = s.y;
  besieger.inBattleId = null;
  // Disband trapped defending armies that surrendered with the fortress
  state.armies = state.armies.filter(
    (a) => !(a.ownerId === oldOwner && a.settlementId === s.id && a.id !== besieger.id)
  );
  if (state.pendingSiegeDecision?.settlementId === s.id) {
    state.pendingSiegeDecision = null;
  }
  addChronicle(
    state,
    'war',
    `${s.name} Surrendered`,
    `Starved garrison yielded ${s.name} to ${state.factions[besieger.ownerId].shortName}.`,
    [besieger.ownerId, oldOwner],
    s.id
  );
  return {
    ok: true,
    message: `${s.name} surrendered to ${state.factions[besieger.ownerId].shortName}.`,
  };
}

export function getSettlementFreeUpkeepSlots(s: Settlement): number {
  if (s.isCastle) return 0;
  return 1 + s.tier;
}

export function getFactionEconomyRates(state: GameState, factionId: FactionId) {
  const faction = state.factions[factionId];
  const owned = getFactionSettlements(state, factionId);
  let goldIncome = 60;
  let authorityIncome = 8;
  let manpowerIncome = 42;
  let tradeIncome = 0;

  for (const s of owned) {
    const tax = TAX_INFO[s.taxLevel ?? 'normal'];
    const om = 0.62 + (s.publicOrder / 100) * 0.48;
    const castleTaxPen = s.isCastle ? 0.68 : 1.0;
    const govBonus = getGovernorBonuses(getSettlementGovernor(state, s));
    const govTaxMult = 1 + govBonus.taxBonusPct / 100;
    goldIncome += (38 + s.tier * 28 + s.buildings.market * 42 + (s.specialty === 'silver' || s.specialty === 'silk' ? 36 : 0) + (s.hasPort ? 22 : 0)) * om * tax.goldMult * castleTaxPen * govTaxMult;
    authorityIncome += 2 + s.buildings.abbey * 4 + (s.isCapital ? 6 : 0);
    manpowerIncome += 22 + s.tier * 12 + s.buildings.barracks * 26 + (s.isCastle ? 24 : 0) + (s.specialty === 'iron' ? 16 : 0);
  }

  for (const rel of state.relations) {
    if (!rel.tradeAgreement) continue;
    if (rel.a === factionId || rel.b === factionId) {
      const oid = rel.a === factionId ? rel.b : rel.a;
      if (state.factions[oid]?.isEliminated) continue;
      tradeIncome += 32 + Math.min(owned.length, getFactionSettlements(state, oid).length) * 20;
    }
  }
  if (factionId === 'venice') tradeIncome *= 1.3;
  if (factionId === 'portugal') tradeIncome *= 1.15;
  if (factionId === 'egypt') goldIncome *= 1.25;

  let vassalTribute = 0;
  for (const other of Object.values(state.factions)) {
    if (other.vassalOf === factionId && !other.isEliminated) vassalTribute += getFactionSettlements(state, other.id).length * 32;
  }
  if (faction.vassalOf) goldIncome *= 0.8;

  let tributeDelta = 0;
  for (const rel of state.relations) {
    if (rel.tributeFrom && rel.tributeRemaining > 0) {
      if (rel.tributeFrom === factionId) tributeDelta -= rel.tributeAmount;
      else if (rel.a === factionId || rel.b === factionId) tributeDelta += rel.tributeAmount;
    }
  }

  // Upkeep with authentic M2TW City Free Militia Upkeep!
  let goldUpkeep = 0;
  const byId = new Map<string, Settlement>();
  for (const s of owned) byId.set(s.id, s);

  for (const a of state.armies) {
    if (a.ownerId !== factionId) continue;
    // Authentic Medieval II Crusade perk: Crusader armies pay zero gold upkeep!
    if (a.isCrusading) continue;
    const city = a.settlementId ? byId.get(a.settlementId) : undefined;
    let freeLeft = city ? getSettlementFreeUpkeepSlots(city) : 0;
    for (const r of a.regiments) {
      const st = UNIT_STATS[r.type] ?? UNIT_STATS.spear_militia;
      const frac = Math.max(0.25, r.men / Math.max(1, r.maxMen));
      const isMilitia = r.type === 'spear_militia' || r.type === 'crossbowmen' || r.type === 'armored_sergeants';
      if (freeLeft > 0 && isMilitia) {
        freeLeft--;
      } else {
        goldUpkeep += st.upkeepGold * frac;
      }
    }
  }

  const foodBal = getFactionFoodBalance(state, factionId);

  return {
    gold: Math.round(goldIncome + tradeIncome + vassalTribute + tributeDelta - goldUpkeep),
    food: foodBal.net,
    foodIncome: foodBal.income,
    foodUpkeep: foodBal.armyUpkeep + foodBal.cityConsumption,
    foodTribute: foodBal.tributeNet,
    foodStatus: foodBal.status,
    foodTurnsLeft: foodBal.turnsLeft,
    authority: Math.round(authorityIncome),
    manpower: Math.round(manpowerIncome),
    trade: Math.round(tradeIncome),
    upkeep: Math.round(goldUpkeep),
  };
}

export function setSettlementTaxLevel(state: GameState, settlementId: string, level: TaxLevel): { ok: boolean; message: string } {
  const s = state.settlements.find((st) => st.id === settlementId);
  if (!s) return { ok: false, message: 'Settlement not found.' };
  s.taxLevel = level;
  return { ok: true, message: `${s.name} taxes set to ${TAX_INFO[level].label}.` };
}

export function convertSettlementType(state: GameState, settlementId: string): { ok: boolean; message: string } {
  const s = state.settlements.find((st) => st.id === settlementId);
  if (!s) return { ok: false, message: 'Settlement not found.' };
  const f = state.factions[s.ownerId];
  const cost = 450;
  if (f.gold < cost) return { ok: false, message: `Need ${cost}g to convert settlement.` };
  f.gold -= cost;
  s.isCastle = !s.isCastle;
  if (s.isCastle) {
    s.maxFortHp += 380;
    s.fortHp = Math.min(s.maxFortHp, s.fortHp + 380);
    s.publicOrder = Math.min(100, s.publicOrder + 10);
  } else {
    s.maxFortHp = Math.max(650, s.maxFortHp - 380);
    s.fortHp = Math.min(s.maxFortHp, s.fortHp);
  }
  return { ok: true, message: `${s.name} converted into a ${s.isCastle ? 'Castle' : 'City'}.` };
}

export function repairSettlementWalls(state: GameState, settlementId: string): { ok: boolean; message: string } {
  const s = state.settlements.find((st) => st.id === settlementId);
  if (!s) return { ok: false, message: 'Settlement not found.' };
  const missing = s.maxFortHp - s.fortHp;
  if (missing <= 0) return { ok: false, message: 'Walls are fully intact.' };
  const cost = Math.max(40, Math.round(missing * 0.22));
  const f = state.factions[s.ownerId];
  if (f.gold < cost) return { ok: false, message: `Need ${cost}g to repair walls.` };
  f.gold -= cost;
  s.fortHp = s.maxFortHp;
  return { ok: true, message: `${s.name} curtain walls fully repaired.` };
}

export function getBuildingUpgradeStatus(
  state: Pick<GameState, 'year' | 'gunpowderUnlocked' | 'artilleryEra' | 'plateEra'>,
  key: BuildingKey,
  targetLvl: number
): { unlocked: boolean; reason?: string; tierName?: string } {
  if (key === 'gunsmith') {
    const tier = GUNSMITH_TIERS.find((g) => g.level === targetLvl);
    const reqYear = getRequiredGunsmithYear(targetLvl);
    const ok =
      (targetLvl === 1 && isGunpowderUnlocked(state)) ||
      (targetLvl === 2 && (state.year >= reqYear || (state.artilleryEra ?? 0) >= 2)) ||
      (targetLvl >= 3 && (state.year >= reqYear || (state.artilleryEra ?? 0) >= 3));
    return ok
      ? { unlocked: true, tierName: tier?.name }
      : { unlocked: false, reason: `Discovered ${reqYear} AD`, tierName: tier?.name };
  }
  if (key === 'armourer') {
    const tier = ARMOUR_TIERS[targetLvl];
    const reqYear = getRequiredArmourerYear(targetLvl);
    const ok =
      targetLvl <= 3 ||
      (targetLvl === 4 && (state.year >= reqYear || (state.plateEra ?? 0) >= 1)) ||
      (targetLvl === 5 && (state.year >= reqYear || (state.plateEra ?? 0) >= 2)) ||
      (targetLvl >= 6 && (state.year >= reqYear || (state.plateEra ?? 0) >= 3));
    return ok
      ? { unlocked: true, tierName: tier?.buildingName }
      : { unlocked: false, reason: `Discovered ${reqYear} AD`, tierName: tier?.buildingName };
  }
  return { unlocked: true };
}

export function upgradeSettlementBuilding(state: GameState, settlementId: string, key: BuildingKey): { ok: boolean; message: string } {
  const s = state.settlements.find((st) => st.id === settlementId);
  if (!s) return { ok: false, message: 'Settlement not found.' };
  const f = state.factions[s.ownerId];
  const info = BUILDING_INFO[key];
  s.constructionQueue = s.constructionQueue ?? [];
  const queued = s.constructionQueue.filter((q) => q.key === key).length;
  const targetLvl = (s.buildings[key] ?? 0) + queued + 1;
  if (targetLvl > info.maxLevel) return { ok: false, message: `${info.name} is already max level or queued.` };
  const status = getBuildingUpgradeStatus(state, key, targetLvl);
  if (!status.unlocked) {
    return { ok: false, message: `${status.tierName ?? info.name} locked (${status.reason}).` };
  }
  if (s.constructionQueue.length >= 3) return { ok: false, message: 'Construction queue is full (max 3).' };
  const cost = getEffectiveBuildingCost(state, s, key, targetLvl);
  if (f.gold < cost) return { ok: false, message: `Need ${cost}g.` };

  f.gold -= cost;
  const turns = targetLvl === 1 ? 1 : targetLvl === 2 ? 2 : targetLvl >= 5 ? 3 : 2;
  s.constructionQueue.push({ key, targetLevel: targetLvl, turnsLeft: turns, costGold: cost });
  const label = status.tierName ? `${status.tierName} (Lv.${targetLvl})` : `${info.name} Lv.${targetLvl}`;
  return { ok: true, message: `Queued ${label} (${turns} turn${turns > 1 ? 's' : ''}).` };
}

export function cancelConstructionItem(state: GameState, settlementId: string, index: number): { ok: boolean; message: string } {
  const s = state.settlements.find((st) => st.id === settlementId);
  if (!s || !s.constructionQueue || !s.constructionQueue[index]) return { ok: false, message: 'Nothing to cancel.' };
  const [item] = s.constructionQueue.splice(index, 1);
  state.factions[s.ownerId].gold += item.costGold;
  return { ok: true, message: `Cancelled construction (+${item.costGold}g refunded).` };
}

export function recruitRegimentIntoArmy(state: GameState, settlementId: string, _armyId: string | null, unitType: UnitType): { ok: boolean; message: string; armyId?: string } {
  const s = state.settlements.find((st) => st.id === settlementId);
  if (!s) return { ok: false, message: 'Settlement not found.' };
  const f = state.factions[s.ownerId];
  const stats = UNIT_STATS[unitType];
  if (!stats) return { ok: false, message: 'Unknown unit type.' };
  const unlock = getUnitUnlockStatus(state, s, unitType);
  if (!unlock.unlocked) {
    return { ok: false, message: `${stats.name} locked (${unlock.reason}).` };
  }
  s.recruitmentQueue = s.recruitmentQueue ?? [];
  if (s.recruitmentQueue.length >= 4) return { ok: false, message: 'Recruitment queue is full (max 4).' };
  const costGold = f.id === 'milan' && (stats.role === 'missile' || stats.role === 'siege') ? Math.round(stats.costGold * 0.85) : stats.costGold;
  if (f.gold < costGold) return { ok: false, message: `Need ${costGold}g.` };
  if (f.manpower < stats.costManpower) return { ok: false, message: `Need ${stats.costManpower} manpower.` };

  f.gold -= costGold;
  f.manpower -= stats.costManpower;
  const turns = unitType === 'catapult' ? 1 : stats.role === 'siege' ? 2 : 1;
  s.recruitmentQueue.push({ unitType, turnsLeft: turns, costGold, costManpower: stats.costManpower });
  return { ok: true, message: `Training ${stats.name} (${turns} turn${turns > 1 ? 's' : ''}).` };
}

export function cancelRecruitmentItem(state: GameState, settlementId: string, index: number): { ok: boolean; message: string } {
  const s = state.settlements.find((st) => st.id === settlementId);
  if (!s || !s.recruitmentQueue || !s.recruitmentQueue[index]) return { ok: false, message: 'Nothing to cancel.' };
  const [item] = s.recruitmentQueue.splice(index, 1);
  const f = state.factions[s.ownerId];
  f.gold += item.costGold;
  f.manpower += item.costManpower;
  return { ok: true, message: `Cancelled recruitment (+${item.costGold}g).` };
}

export function commandArmyToSettlement(state: GameState, armyId: string, targetSettlementId: string): boolean {
  const army = state.armies.find((a) => a.id === armyId);
  const target = state.settlements.find((s) => s.id === targetSettlementId);
  if (!army || !target || army.inBattleId) return false;
  if (army.settlementId === targetSettlementId) return false;

  army.maxMovePoints = army.maxMovePoints ?? getArmyMaxMp(army, state.season);
  army.movePoints = army.movePoints ?? army.maxMovePoints;
  if (army.movePoints <= 0) return false;

  let startId = army.settlementId;
  if (!startId) {
    let bestD = 999;
    for (const s of state.settlements) {
      const d = Math.hypot(s.x - army.x, s.y - army.y);
      if (d < bestD) { bestD = d; startId = s.id; }
    }
  }
  if (!startId) return false;

  const fullPath = findRoadPath(state.settlements, startId, targetSettlementId);
  if (fullPath.length < 2) return false;

  // Compute how many hops the army can reach using its remaining Movement Points this turn
  const byId = new Map<string, Settlement>();
  for (const s of state.settlements) byId.set(s.id, s);

  const reachable: string[] = [];
  const remainingQueue: string[] = [];
  let mpLeft = army.movePoints;
  let prev = byId.get(startId)!;
  let hitWar = false;
  for (let i = 1; i < fullPath.length; i++) {
    const nxt = byId.get(fullPath[i])!;
    const cost = getMoveCost(prev, nxt, state.season);
    if (!hitWar && (mpLeft >= cost || reachable.length === 0)) {
      mpLeft = Math.max(0, mpLeft - cost);
      reachable.push(nxt.id);
      prev = nxt;
      if (isAtWar(state, army.ownerId, nxt.ownerId)) hitWar = true; // Stop at hostile province to siege/battle!
    } else if (!hitWar) {
      remainingQueue.push(nxt.id);
    } else {
      break;
    }
  }

  if (reachable.length === 0) return false;
  for (const s of state.settlements) {
    if (s.siegedByArmyId === army.id) {
      s.siegedByArmyId = null;
      s.siegeTurns = 0;
      s.siegeProgress = 0;
      s.siegeHoldoutTurns = undefined;
      s.siegeEquipment = undefined;
    }
  }

  const firstNext = byId.get(reachable[0])!;
  army.movePoints = mpLeft;
  army.settlementId = null;
  army.targetSettlementId = reachable[reachable.length - 1];
  army.path = reachable;
  army.queuedDestinationId = remainingQueue.length > 0 ? remainingQueue[remainingQueue.length - 1] : null;
  army.queuedPath = remainingQueue;
  army.segmentProgress = 0;
  army.fromX = army.x;
  army.fromY = army.y;
  army.toX = firstNext.x;
  army.toY = firstNext.y;
  army.facing = Math.atan2(firstNext.y - army.y, firstNext.x - army.x);
  army.isMarching = true;
  return true;
}

export function addCallout(state: GameState, x: number, y: number, text: string, color = '#f3ead8') {
  state.callouts.push({ id: `co_${Date.now()}_${Math.random()}`, x, y, text, color, age: 0, maxAge: 2.3 });
}

export function finalizeBuildingUpgrade(s: Settlement, key: BuildingKey, targetLevel: number) {
  if (targetLevel <= (s.buildings[key] ?? 0)) return;
  s.buildings[key] = targetLevel;
  if (key === 'walls') {
    s.maxFortHp += 460;
    s.fortHp = Math.min(s.maxFortHp, s.fortHp + 460);
  }
  if (key === 'abbey') s.publicOrder = Math.min(100, s.publicOrder + 8);
  const tot =
    s.buildings.farms +
    s.buildings.market +
    s.buildings.barracks +
    s.buildings.walls +
    s.buildings.abbey +
    Math.min(3, s.buildings.armourer ?? 0) +
    (s.buildings.gunsmith ?? 0);
  if (tot >= 12 && s.tier < 4) s.tier = 4;
  else if (tot >= 8 && s.tier < 3) s.tier = 3;
  else if (tot >= 5 && s.tier < 2) s.tier = 2;
}

export function spawnTrainedUnit(state: GameState, s: Settlement, unitType: UnitType) {
  const f = state.factions[s.ownerId];
  const exp = s.buildings.barracks >= 3 ? 2 : s.buildings.barracks >= 2 ? 1 : 0;
  const reg = createRegiment(unitType, f.id, exp, s.buildings.armourer ?? 0);
  const army = state.armies.find((a) => a.ownerId === f.id && a.settlementId === s.id && a.regiments.length < MAX_ARMY_REGIMENTS);
  if (army) {
    army.regiments.push(reg);
  } else {
    state.armies.push({
      id: `army_${f.id}_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
      name: `${s.name} Host`, ownerId: f.id, generalName: `Marshal of ${s.name}`,
      x: s.x, y: s.y, settlementId: s.id, targetSettlementId: null, path: [], segmentProgress: 0,
      fromX: s.x, fromY: s.y, toX: s.x, toY: s.y, facing: 1, stance: 'balanced',
      regiments: [reg], inBattleId: null, isMarching: false, supply: 100,
      movePoints: 100, maxMovePoints: 100,
    });
  }
}

export function endPlayerTurn(state: GameState): { triggerBattle?: ActiveBattle; summary: string[] } {
  if (state.phase !== 'playing') return { summary: [] };

  const summary: string[] = [];
  let triggerBattle: ActiveBattle | undefined;

  // Complete any in-flight player army animations safely before turn processing
  for (const a of state.armies) {
    if (a.isMarching && a.path.length > 0 && !a.inBattleId) {
      const dest = state.settlements.find((s) => s.id === a.path[a.path.length - 1]);
      if (dest) {
        a.x = dest.x;
        a.y = dest.y;
        a.path = [];
        a.isMarching = false;
        a.segmentProgress = 0;
        a.targetSettlementId = null;
        if (isAtWar(state, a.ownerId, dest.ownerId)) {
          const defenders = state.armies.filter(
            (o) => o.id !== a.id && o.settlementId === dest.id && !o.inBattleId && isAtWar(state, a.ownerId, o.ownerId)
          );
          if (a.ownerId === state.playerFactionId && (defenders.length > 0 || getArmyMen(dest.garrison) > 0)) {
            a.settlementId = dest.id;
            beginSiege(state, a.id, dest.id);
            summary.push(`Siege Camp established outside ${dest.name}`);
          } else if (defenders.length > 0 || getArmyMen(dest.garrison) > 0) {
            const battle = createTacticalBattle(state, a, defenders[0] ?? null, dest, true);
            const playerDefending = dest.ownerId === state.playerFactionId || defenders.some((d) => d.ownerId === state.playerFactionId);
            if (playerDefending && !triggerBattle && !state.activeBattle) {
              a.x = dest.x - 0.6; a.y = dest.y; a.settlementId = null;
              state.activeBattle = battle; state.pendingMapBattleId = battle.id;
              a.inBattleId = battle.id; if (defenders[0]) defenders[0].inBattleId = battle.id;
              triggerBattle = battle;
            } else if (!playerDefending) {
              resolveBattleInstant(state, battle);
            }
          } else {
            dest.ownerId = a.ownerId;
            dest.constructionQueue = [];
            dest.recruitmentQueue = [];
            dest.garrison = [createRegiment('spear_militia', a.ownerId)];
            a.settlementId = dest.id;
          }
        } else {
          a.settlementId = dest.id;
        }
      }
    }
  }

  // Complete any in-flight sailing fleets before refreshing naval movement points
  if (state.fleets) {
    for (const flt of state.fleets) {
      if (flt.isSailing && flt.path.length > 0) {
        const dest = state.settlements.find((s) => s.id === flt.path[flt.path.length - 1]);
        if (dest) {
          flt.x = dest.x;
          flt.y = dest.y + 0.8;
          flt.portSettlementId = dest.id;
        }
        flt.path = [];
        flt.isSailing = false;
        flt.segmentProgress = 0;
        flt.targetSettlementId = null;
      }
    }
  }

  // Authentic Medieval II Grand Campaign clock: 2 years per turn, alternating Summer / Winter (1080 → 1530 AD)
  state.turnNumber = (state.turnNumber ?? 1) + 1;
  state.seasonIndex += 1;
  state.season = SEASONS[state.seasonIndex % SEASONS.length];
  state.year += YEARS_PER_TURN;
  state.day += DAYS_PER_SEASON;
  ensurePapacyState(state);

  // 1a. Execute real Grain/Rice tribute transfers (no phantom grain if sender runs dry!)
  const tributeDeltas = new Map<FactionId, number>();
  for (const rel of state.relations) {
    if (rel.status === 'war') continue;
    const amt = rel.foodTributeAmount ?? 0;
    const rem = rel.foodTributeRemaining ?? 0;
    if (!rel.foodTributeFrom || rem <= 0 || amt <= 0) continue;
    const senderId = rel.foodTributeFrom;
    const receiverId = rel.a === senderId ? rel.b : rel.a;
    const sender = state.factions[senderId];
    const receiver = state.factions[receiverId];
    if (!sender || !receiver || sender.isEliminated || receiver.isEliminated) continue;

    const actual = Math.min(Math.max(0, Math.round(sender.food)), amt);
    sender.food = Math.max(0, sender.food - actual);
    receiver.food += actual;
    tributeDeltas.set(senderId, (tributeDeltas.get(senderId) ?? 0) - actual);
    tributeDeltas.set(receiverId, (tributeDeltas.get(receiverId) ?? 0) + actual);

    if (actual < amt) {
      sender.trustworthiness = Math.max(0, sender.trustworthiness - 4);
      rel.recentGrievance = Math.min(90, rel.recentGrievance + 12);
      rel.lastActionNote = `Defaulted on grain tribute (${actual}/${amt})`;
      if (senderId === state.playerFactionId || receiverId === state.playerFactionId) {
        addChronicle(
          state,
          'diplomacy',
          `${sender.shortName} Defaulted on Grain`,
          `${sender.shortName} could deliver only ${actual} of ${amt} promised grain to ${receiver.shortName}.`,
          [senderId, receiverId]
        );
        summary.push(
          senderId === state.playerFactionId
            ? `DEFAULT: Sent only ${actual}/${amt} grain to ${receiver.shortName} (-4 Credibility)`
            : `SHORTFALL: ${sender.shortName} sent only ${actual}/${amt} promised grain`
        );
      }
    } else if (senderId === state.playerFactionId) {
      summary.push(`Grain Tribute: -${actual} delivered to ${receiver.shortName}`);
    } else if (receiverId === state.playerFactionId) {
      summary.push(`Grain Tribute: +${actual} received from ${sender.shortName}`);
    }
  }

  // 1b. Economy & treasury tick for all realms (food tribute already applied above!)
  const famineFactions = new Set<FactionId>();
  const deficitFactions = new Set<FactionId>();
  const abundantFactions = new Set<FactionId>();
  const surplusFactions = new Set<FactionId>();
  const wasPlayerStarving = getFactionFoodBalance(state, state.playerFactionId).status === 'famine';
  const GRANARY_CAP = 1200;

  for (const faction of Object.values(state.factions)) {
    if (faction.id === 'rebels' || faction.isEliminated) continue;
    const r = getFactionEconomyRates(state, faction.id);
    const fb = getFactionFoodBalance(state, faction.id);
    const ownFoodNet = Math.round(fb.income - fb.armyUpkeep - fb.cityConsumption);
    const totalFoodDelta = ownFoodNet + (tributeDeltas.get(faction.id) ?? 0);

    faction.gold = Math.max(0, faction.gold + r.gold);
    // Keep granary reserve softly capped so surplus/deficit balance always stays meaningful
    faction.food = Math.max(0, Math.min(GRANARY_CAP, faction.food + ownFoodNet));
    faction.authority = Math.min(999, faction.authority + r.authority);
    faction.manpower = Math.min(8000, faction.manpower + r.manpower);
    if (faction.trustworthiness < 80) faction.trustworthiness = Math.min(80, faction.trustworthiness + 2);
    const atWarAny = Object.keys(state.factions).some((o) => o !== 'rebels' && o !== faction.id && isAtWar(state, faction.id, o as FactionId));
    faction.warExhaustion = atWarAny ? Math.min(100, faction.warExhaustion + 3) : Math.max(0, faction.warExhaustion - 6);

    const postFood = getFactionFoodBalance(state, faction.id);
    if (postFood.status === 'famine') {
      famineFactions.add(faction.id);
    } else if (postFood.status === 'deficit') {
      deficitFactions.add(faction.id);
    } else if (postFood.status === 'abundant') {
      abundantFactions.add(faction.id);
    } else if (postFood.status === 'surplus') {
      surplusFactions.add(faction.id);
    }

    if (faction.id === state.playerFactionId) {
      summary.push(
        `Treasury ${r.gold >= 0 ? '+' : ''}${r.gold}g · Food ${totalFoodDelta >= 0 ? '+' : ''}${totalFoodDelta}/t (${postFood.statusLabel}) · Manpower +${r.manpower}`
      );
      if (postFood.status === 'famine') {
        summary.push('Food Shortage: reserve empty — mild attrition (-3%), unrest (-5 order) & replenishment paused.');
        if (!wasPlayerStarving || state.turnNumber % 4 === 0) {
          state.pendingEvent = {
            id: `ev_famine_${state.turnNumber}`,
            title: 'Grain Shortage in the Realm',
            subtitle: `${state.season} ${state.year} · Negative Food Balance`,
            body: `Your food balance is negative and the royal granary is empty. Arrange a 10-turn Food Trade in Diplomacy or upgrade Granary & Fields to restore surplus.`,
            artUrl: EVENT_ART_SIEGE,
            tone: 'warning',
          };
        }
      } else if (postFood.status === 'deficit') {
        const leftTxt = Number.isFinite(postFood.turnsLeft) ? `~${postFood.turnsLeft} turn${postFood.turnsLeft === 1 ? '' : 's'} of reserve` : 'drawing down granary';
        summary.push(`Food Deficit (${postFood.net}/t): ${leftTxt} — trade for Food/turn or build farms.`);
      }
    }
  }

  // 2. Settlement queues, taxes, public order, growth & rebellions
  for (const s of state.settlements) {
    if (s.constructionQueue && s.constructionQueue.length > 0) {
      const head = s.constructionQueue[0];
      head.turnsLeft -= 1;
      if (head.turnsLeft <= 0) {
        s.constructionQueue.shift();
        finalizeBuildingUpgrade(s, head.key, head.targetLevel);
        if (s.ownerId === state.playerFactionId) {
          summary.push(`${s.name}: ${BUILDING_INFO[head.key].name} Lv.${head.targetLevel} complete`);
        }
      }
    }
    if (s.recruitmentQueue && s.recruitmentQueue.length > 0) {
      const head = s.recruitmentQueue[0];
      head.turnsLeft -= 1;
      if (head.turnsLeft <= 0) {
        s.recruitmentQueue.shift();
        spawnTrainedUnit(state, s, head.unitType);
        if (s.ownerId === state.playerFactionId) {
          summary.push(`${s.name}: ${UNIT_STATS[head.unitType]?.name ?? head.unitType} ready`);
        }
      }
    }

    // Clear stale/dead governor references automatically
    const gov = getSettlementGovernor(state, s);
    if (s.governorId && !gov) s.governorId = null;
    const govBonus = getGovernorBonuses(gov);

    const tax = TAX_INFO[s.taxLevel ?? 'normal'];
    const garrisonOrder = Math.min(18, Math.floor(getArmyMen(s.garrison) / 40) * 2);
    const isStarving = famineFactions.has(s.ownerId);
    const isDeficit = deficitFactions.has(s.ownerId);
    const isAbundant = abundantFactions.has(s.ownerId);
    const hasSurplus = surplusFactions.has(s.ownerId);
    // Tuned-down Three Kingdoms food modifiers on public order & growth
    const foodOrderDelta = isStarving ? -10 : isDeficit ? -4 : isAbundant ? 6 : hasSurplus ? 2 : 0;
    const orderDelta = tax.orderDelta + s.buildings.abbey * 2 + (s.isCastle ? 4 : 0) + garrisonOrder + govBonus.orderBonus + foodOrderDelta - (s.siegedByArmyId ? 10 : 0);
    s.publicOrder = Math.max(5, Math.min(100, s.publicOrder + Math.max(-14, Math.min(8, orderDelta * 0.45))));

    if (!s.siegedByArmyId) {
      s.fortHp = Math.min(s.maxFortHp, s.fortHp + 110);
      if (isStarving) {
        s.population = Math.max(500, Math.round(s.population * 0.98));
        for (const g of s.garrison) {
          if (g.men > 1) g.men = Math.max(1, Math.round(g.men * 0.97));
        }
      } else {
        const baseGrowth = isAbundant ? 1.032 : hasSurplus ? 1.028 : isDeficit ? 1.015 : 1.025;
        const growthRate = 1 + (baseGrowth - 1) * (1 + govBonus.growthBonusPct / 100);
        const healAmt = isAbundant ? 18 : hasSurplus ? 16 : 14;
        s.population = Math.min(s.maxPopulation, Math.round(s.population * growthRate + s.buildings.farms * 120));
        for (const g of s.garrison) if (g.men < g.maxMen) g.men = Math.min(g.maxMen, g.men + healAmt);
      }
    } else {
      // Authentic Medieval II multi-turn siege holdout, construction & starvation attrition!
      const besieger = state.armies.find((a) => a.id === s.siegedByArmyId);
      if (!besieger || besieger.inBattleId) {
        s.siegedByArmyId = null;
        s.siegeTurns = 0;
        s.siegeHoldoutTurns = undefined;
        s.siegeEquipment = undefined;
      } else {
        s.siegeTurns = (s.siegeTurns ?? 0) + 1;
        s.siegeHoldoutTurns = Math.max(0, (s.siegeHoldoutTurns ?? 5) - 1);
        s.siegeProgress = Math.min(100, s.siegeProgress + 20);
        if (s.siegeEquipment?.building) {
          const eq = s.siegeEquipment;
          eq.queued = eq.queued ?? [];
          let ptsLeft = getArmySiegeBuildPoints(besieger, state);
          while (ptsLeft > 0 && eq.building) {
            const cost = eq.buildCost ?? SIEGE_BUILD_COSTS[eq.building];
            const cur = eq.buildProgress ?? 0;
            const need = Math.max(1, cost - cur);
            if (ptsLeft >= need) {
              ptsLeft -= need;
              const b = eq.building;
              if (b === 'ram') eq.rams += 1;
              else if (b === 'ladder') eq.ladders += 1;
              else if (b === 'tower') eq.towers += 1;
              if (besieger.ownerId === state.playerFactionId) {
                summary.push(`Siege of ${s.name}: ${b === 'ram' ? 'Battering Ram' : b === 'ladder' ? 'Scaling Ladders' : 'Siege Tower'} ready!`);
              }
              if (eq.queued.length > 0) {
                const nxt = eq.queued.shift()!;
                eq.building = nxt;
                eq.buildProgress = 0;
                eq.buildCost = SIEGE_BUILD_COSTS[nxt];
                eq.buildTurnsLeft = getSiegeBuildEtaTurns(besieger, nxt);
              } else {
                eq.building = null;
                eq.buildProgress = 0;
                eq.buildCost = 0;
                eq.buildTurnsLeft = 0;
              }
            } else {
              eq.buildProgress = cur + ptsLeft;
              eq.buildCost = cost;
              eq.buildTurnsLeft = Math.max(1, Math.ceil((cost - eq.buildProgress) / Math.max(1, getArmySiegeBuildPoints(besieger, state))));
              ptsLeft = 0;
            }
          }
        }
        // Winter siege attrition affects besiegers exposed outside the walls!
        if (state.season === 'Winter' && s.biome !== 'arid') {
          for (const r of besieger.regiments) {
            if (r.men > 8) r.men = Math.max(8, Math.round(r.men * 0.965));
          }
        }
        // Starvation attrition when supplies run critically low
        if (s.siegeTurns >= 2 && s.siegeHoldoutTurns <= 2) {
          for (const g of s.garrison) g.men = Math.max(1, Math.round(g.men * 0.86));
        }
        const defenderStarving =
          (state.factions[s.ownerId]?.food ?? 100) <= 0 && (s.siegeTurns ?? 0) >= 1;
        if (s.siegeHoldoutTurns <= 0 || defenderStarving) {
          if (s.ownerId === state.playerFactionId && !state.pendingSiegeDecision) {
            // Player must choose: Accept Surrender OR Sally Out into an open-field battle!
            s.siegeHoldoutTurns = 0;
            state.pendingSiegeDecision = {
              settlementId: s.id,
              besiegerArmyId: besieger.id,
              reason: defenderStarving ? 'no_food' : 'starvation',
            };
            summary.push(`URGENT: ${s.name} is out of provisions — Surrender or Sally Out!`);
          } else if (besieger.ownerId === state.playerFactionId && !state.activeBattle) {
            // Medieval II: starved AI garrison is forced to sally out to break the siege!
            const res = sallyOutFromSettlement(state, s.id);
            if (res.battle) {
              summary.push(`${s.name} garrison is starving and forced to sally out!`);
            } else {
              summary.push(`${s.name} surrendered due to starvation!`);
            }
          } else if (s.ownerId !== state.playerFactionId) {
            const sur = acceptSiegeSurrender(state, s.id);
            if (sur.ok && besieger.ownerId === state.playerFactionId) {
              summary.push(`${s.name} surrendered due to starvation!`);
            }
          }
        } else if (besieger.ownerId === state.playerFactionId || s.ownerId === state.playerFactionId) {
          summary.push(`Siege of ${s.name}: ${s.siegeHoldoutTurns} turn${s.siegeHoldoutTurns > 1 ? 's' : ''} of provisions remain`);
        }
      }
    }

    // Riot / Rebellion if public order collapses!
    if (s.ownerId !== 'rebels' && s.publicOrder <= 18 && !s.isCapital) {
      const prev = s.ownerId;
      s.ownerId = 'rebels';
      s.constructionQueue = [];
      s.recruitmentQueue = [];
      s.publicOrder = 65;
      s.garrison = [createRegiment('spear_militia', 'rebels'), createRegiment('crossbowmen', 'rebels')];
      addChronicle(state, 'betrayal', `Rebellion in ${s.name}!`, `Tax unrest drove ${state.factions[prev].shortName} from the city.`, [prev], s.id);
      if (prev === state.playerFactionId) {
        summary.push(`ALERT: ${s.name} rebelled!`);
        state.pendingEvent = {
          id: `ev_rebel_${s.id}_${state.turnNumber}`,
          title: `Uprising in ${s.name}`,
          subtitle: `${state.season} ${state.year} · Settlement Lost`,
          body: `Public order collapsed beneath crushing unrest. Local barons seized the citadel and cast out the garrison of ${state.factions[prev].shortName}.`,
          artUrl: EVENT_ART_SIEGE,
          tone: 'warning',
        };
      }
    }
  }

  // 3. Replenishment (settlement/barracks/fortify), Movement Points refresh & auto-resume multi-turn queued marches!
  for (const a of state.armies) {
    const cmd = getArmyCommander(state, a);
    const horseTrait = cmd?.traits.includes('Master of Horse') ? 1.12 : 1.0;
    a.maxMovePoints = Math.round((getArmyMaxMp(a, state.season) + (cmd ? cmd.command * 4 : 0)) * horseTrait);
    a.movePoints = a.maxMovePoints;
    if (!a.inBattleId) {
      const f = state.factions[a.ownerId];
      if (famineFactions.has(a.ownerId)) {
        // Tuned-down Three Kingdoms shortage: gentle 3% attrition instead of harsh 6%
        for (const r of a.regiments) {
          if (r.men > 8) r.men = Math.max(8, Math.round(r.men * 0.97));
        }
      } else {
        const heal = getArmyHealingRate(state, a);
        const discMult = cmd?.traits.includes('Disciplinarian') ? 1.25 : 1.0;
        if (heal.menPerRegiment > 0 && f) {
          for (const r of a.regiments) {
            if (r.men < r.maxMen && f.manpower >= 4) {
              const add = Math.min(r.maxMen - r.men, Math.round(heal.menPerRegiment * discMult));
              r.men += add;
              f.manpower = Math.max(0, f.manpower - Math.round(add * 0.4));
            }
          }
        }
      }
      if (a.settlementId && a.ownerId === state.playerFactionId && a.queuedDestinationId && a.queuedDestinationId !== a.settlementId) {
        const destId = a.queuedDestinationId;
        const ok = commandArmyToSettlement(state, a.id, destId);
        if (ok) {
          const destName = state.settlements.find((st) => st.id === destId)?.name ?? destId;
          summary.push(`${a.name} continues march toward ${destName}`);
        } else {
          a.queuedDestinationId = null;
          a.queuedPath = [];
        }
      }
    }
  }
  if (state.fleets) {
    for (const flt of state.fleets) {
      flt.movePoints = flt.maxMovePoints;
    }
  }

  // 3b. Royal Family aging (+2 yrs/turn matching Medieval II 1080–1530 AD) & coming-of-age succession
  for (const f of Object.values(state.factions)) {
    if (f.id === 'rebels' || f.isEliminated) continue;
    const fam = ensureFactionFamily(state, f.id);
    for (const ch of fam) {
      if (!ch.isAlive) continue;
      ch.age += YEARS_PER_TURN;
      // Elderly character natural death chance (68+)
      if (ch.age >= 68 && Math.random() < (ch.age - 65) * 0.095) {
        ch.isAlive = false;
        // Detach from armies
        for (const arm of state.armies) {
          if (arm.commanderId === ch.id) {
            arm.commanderId = null;
            arm.generalName = `Captain of ${arm.name}`;
          }
        }
        if (ch.role === 'leader') {
          const heir = fam.find((c) => c.isAlive && c.role === 'heir') ?? fam.find((c) => c.isAlive && c.role === 'general');
          if (heir) {
            heir.role = 'leader';
            heir.title = f.rulerTitle || 'Sovereign';
            f.rulerName = heir.name;
            const nextHeir = fam.find((c) => c.isAlive && c.id !== heir.id && c.role === 'general');
            if (nextHeir) {
              nextHeir.role = 'heir';
              nextHeir.title = 'Crown Prince';
            }
            addChronicle(state, 'diplomacy', `Succession in ${f.shortName}`, `${ch.name} passed peacefully at age ${ch.age}. ${heir.name} ascends the throne!`, [f.id]);
            if (f.id === state.playerFactionId) {
              summary.push(`SUCCESSION: ${heir.name} ascends the throne of ${f.shortName}!`);
              state.pendingEvent = {
                id: `ev_succ_${f.id}_${state.year}`,
                title: `Long Live ${heir.name}`,
                subtitle: `Royal Succession · Year ${state.year}`,
                body: `${ch.name} passed peacefully at age ${ch.age}. The nobles of ${f.name} have acclaimed ${heir.name} as the rightful sovereign.`,
                artUrl: EVENT_ART_DIPLOMACY,
                tone: 'diplomacy',
              };
            }
          }
        } else if (f.id === state.playerFactionId) {
          summary.push(`${ch.name} passed away at age ${ch.age}.`);
        }
      }
    }
    // Keep dynasties viable across 450 years (1080–1530 AD): coming-of-age nobles & heirs
    const living = fam.filter((c) => c.isAlive);
    if (living.length < 3) {
      const pool = CULTURED_MALE_NAMES[f.culture] ?? CULTURED_MALE_NAMES.western;
      const newName = `${pool[Math.floor(Math.random() * pool.length)]} of ${f.shortName}`;
      const hasLeader = living.some((c) => c.role === 'leader');
      const hasHeir = living.some((c) => c.role === 'heir');
      const role = !hasLeader ? 'leader' : !hasHeir ? 'heir' : 'general';
      const ch: Character = {
        id: `char_${f.id}_${state.year}_${Math.random().toString(36).slice(2, 6)}`,
        name: newName,
        title: role === 'leader' ? f.rulerTitle : role === 'heir' ? 'Crown Prince' : 'Royal Captain',
        role,
        age: 18 + Math.floor(Math.random() * 7),
        isAlive: true,
        command: 2 + Math.floor(Math.random() * 4),
        chivalry: 2 + Math.floor(Math.random() * 4),
        dread: 1 + Math.floor(Math.random() * 3),
        piety: 2 + Math.floor(Math.random() * 3),
        loyalty: 7 + Math.floor(Math.random() * 3),
        traits: ['Coming of Age'],
        portraitUrl: f.portraitUrl,
      };
      fam.push(ch);
      if (role === 'leader') f.rulerName = ch.name;
      if (f.id === state.playerFactionId) {
        summary.push(`${ch.name} (${ch.title}) has come of age.`);
      }
    }
  }

  // 3c. Authentic Medieval II Papacy (Cardinals, Conclave, Crusades, Missions) & Historical Events
  stepPapacyAndCrusadeTurn(state, summary);
  checkHistoricalEvents(state, summary);

  // 4. Diplomacy counters
  for (const rel of state.relations) {
    if (rel.status !== 'war' && (rel.status !== 'neutral' || rel.tradeAgreement)) rel.treatyAgeSeasons += 1;
    if (rel.recentGrievance > 0) rel.recentGrievance = Math.max(0, rel.recentGrievance - 3);
    if (rel.hostageSeasons > 0) {
      rel.hostageSeasons -= 1;
      if (rel.hostageSeasons === 0) rel.hostageFrom = null;
    }
    if (rel.tributeRemaining > 0) {
      rel.tributeRemaining -= 1;
      if (rel.tributeRemaining <= 0) { rel.tributeFrom = null; rel.tributeAmount = 0; }
    }
    if ((rel.foodTributeRemaining ?? 0) > 0) {
      rel.foodTributeRemaining = (rel.foodTributeRemaining ?? 0) - 1;
      if ((rel.foodTributeRemaining ?? 0) <= 0) { rel.foodTributeFrom = null; rel.foodTributeAmount = 0; }
    }
  }
  recalculateAttitudes(state);

  // 5. AI Faction Turns (economy, buildings, recruitment, marching, battles & diplomacy!)
  for (const f of Object.values(state.factions)) {
    if (f.id === 'rebels' || f.id === 'papal' || f.isEliminated || f.id === state.playerFactionId) continue;
    const owned = getFactionSettlements(state, f.id);
    if (owned.length === 0) continue;

    const aiFood = getFactionFoodBalance(state, f.id);
    if ((aiFood.status === 'famine' || aiFood.status === 'deficit') && f.gold > 250) {
      const farmCity = owned.find((st) => st.buildings.farms < 3) ?? owned[0];
      upgradeSettlementBuilding(state, farmCity.id, 'farms');
    } else if (f.gold > 550) {
      const s = owned[Math.floor(Math.random() * owned.length)];
      const keys: BuildingKey[] = aiFood.net < 15
        ? ['farms', 'farms', 'market', 'barracks', 'walls', 'armourer']
        : ['farms', 'market', 'barracks', 'walls', 'abbey', 'armourer', 'gunsmith'];
      upgradeSettlementBuilding(state, s.id, keys[Math.floor(Math.random() * keys.length)]);
    }
    const armies = state.armies.filter((a) => a.ownerId === f.id);
    if (f.gold > 320 && f.manpower > 150 && f.roster.length > 0 && !famineFactions.has(f.id)) {
      const unlockedRoster = f.roster.filter((ut) => getUnitUnlockStatus(state, owned[0], ut).unlocked);
      const pool = unlockedRoster.length > 0 ? unlockedRoster : f.roster;
      const pick = pool[Math.floor(Math.random() * pool.length)];
      recruitRegimentIntoArmy(state, owned[0].id, armies[0]?.id ?? null, pick);
    }

    for (const army of armies) {
      if (army.inBattleId || army.regiments.length < 3 || !army.settlementId) continue;
      const curS = state.settlements.find((s) => s.id === army.settlementId);
      if (!curS) continue;
      const adjEnemies = curS.neighbors
        .map((id) => state.settlements.find((s) => s.id === id)!)
        .filter((s) => s && s.ownerId !== f.id && isAtWar(state, f.id, s.ownerId));
      if (adjEnemies.length > 0) {
        const tgt = adjEnemies[0];
        if (getArmyPower(army.regiments) >= getArmyPower(tgt.garrison) * 0.78) {
          // Move immediately and resolve battle/siege!
          const defenders = state.armies.filter((o) => o.id !== army.id && o.settlementId === tgt.id && !o.inBattleId && isAtWar(state, f.id, o.ownerId));
          const isPlayerDefending = tgt.ownerId === state.playerFactionId || defenders.some((d) => d.ownerId === state.playerFactionId);
          if (defenders.length > 0 || getArmyMen(tgt.garrison) > 0) {
            const battle = createTacticalBattle(state, army, defenders[0] ?? null, tgt, true);
            if (isPlayerDefending && !triggerBattle && !state.activeBattle) {
              army.x = tgt.x - 0.6; army.y = tgt.y; army.settlementId = null;
              state.activeBattle = battle; state.pendingMapBattleId = battle.id;
              army.inBattleId = battle.id; if (defenders[0]) defenders[0].inBattleId = battle.id;
              triggerBattle = battle;
              summary.push(`DEFEND: ${f.shortName} assaults ${tgt.name}!`);
            } else if (!isPlayerDefending) {
              resolveBattleInstant(state, battle);
            }
          }
        }
      }
    }
  }

  // Run AI management for player settlements opted into Auto-Manage (per-settlement or all!)
  runAutoManageAllSettlements(state, state.playerFactionId, summary);

  // Run AI Diplomacy envoys cleanly every turn!
  runAiDiplomacy(state);
  if (state.envoys.length > 0) {
    summary.push(`${state.envoys.length} diplomatic envoy${state.envoys.length > 1 ? 's' : ''} await your seal`);
  }

  checkVictory(state);
  const vpAfter = getVictoryProgress(state, state.playerFactionId);
  if (state.phase === 'playing' && !state.campaignWonContinued && [20, 10, 5, 3, 1].includes(vpAfter.turnsRemaining)) {
    summary.push(
      `DEADLINE: ${vpAfter.turnsRemaining} turn${vpAfter.turnsRemaining === 1 ? '' : 's'} left before ${CAMPAIGN_END_YEAR} AD (${vpAfter.regionsHeld}/${vpAfter.targetRegions} regions).`
    );
  }
  state.lastTurnSummary = summary;
  return { triggerBattle, summary };
}

export function resolveBattleInstant(state: GameState, battle: ActiveBattle) {
  let attP = 0, defP = battle.isSiege ? battle.wallHp * 0.22 : 0;
  for (const u of battle.units) {
    const s = UNIT_STATS[u.type] ?? UNIT_STATS.spear_militia;
    const p = (u.men / Math.max(1, u.maxMen)) * (s.attack + s.apDamage + s.armor * 0.8 + s.defense + s.chargeBonus * 0.4) * (u.role === 'cavalry' ? 2.1 : u.role === 'siege' ? 3 : 1);
    if (u.side === 'attacker') attP += p; else defP += p;
  }
  const attWins = attP * (0.9 + Math.random() * 0.2) >= defP;
  const winnerSide = attWins ? 'attacker' : 'defender';
  const ratio = attWins ? Math.max(0.18, Math.min(0.68, defP / Math.max(1, attP))) : Math.max(0.18, Math.min(0.68, attP / Math.max(1, defP)));
  let attL = 0, defL = 0;
  for (const u of battle.units) {
    const lf = u.side === winnerSide ? ratio * 0.42 : Math.min(0.88, 0.52 + (1 - ratio) * 0.3);
    const lost = Math.round(u.men * lf);
    u.men = Math.max(0, u.men - lost);
    if (u.side === 'attacker') attL += lost; else defL += lost;
  }
  battle.outcome = {
    winnerSide,
    winnerFactionId: attWins ? battle.attackerFactionId : battle.defenderFactionId,
    attackerLosses: attL, defenderLosses: defL,
    lootGold: attWins ? 280 + Math.round(Math.random() * 200) : 80,
    capturedSettlement: attWins && (battle.isSiege || Boolean(battle.isSallyOut)),
    summary: attWins ? `${state.factions[battle.attackerFactionId].shortName} broke the enemy line.` : `${state.factions[battle.defenderFactionId].shortName} held the settlement.`,
  };
  applyBattleOutcomeToCampaign(state, battle);
}

export function applyBattleOutcomeToCampaign(state: GameState, battle: ActiveBattle) {
  if (!battle.outcome || battle.resolvedOnMap) return;
  battle.resolvedOnMap = true;

  const attArmy = state.armies.find((a) => a.id === battle.attackerArmyId);
  const defArmy = battle.defenderArmyId ? state.armies.find((a) => a.id === battle.defenderArmyId) : undefined;
  const s = state.settlements.find((st) => st.id === battle.settlementId);

  const sync = (army: Army | undefined, side: 'attacker' | 'defender') => {
    if (!army) return;
    army.inBattleId = null;
    for (const u of battle.units) {
      if (u.side !== side) continue;
      const r = army.regiments.find((rg) => rg.id === u.regimentId);
      if (r) { r.men = Math.round(u.men); if (battle.outcome?.winnerSide === side && r.men > 0) r.experience = Math.min(5, r.experience + 1); }
    }
    army.regiments = army.regiments.filter((r) => r.men > 3);
  };
  sync(attArmy, 'attacker');
  sync(defArmy, 'defender');

  if (s) {
    for (const u of battle.units) {
      if (u.side === 'defender') {
        const g = s.garrison.find((rg) => rg.id === u.regimentId);
        if (g) g.men = Math.round(u.men);
      }
    }
    s.garrison = s.garrison.filter((r) => r.men > 3);
    s.siegedByArmyId = null; s.siegeProgress = 0; s.siegeTurns = 0; s.siegeHoldoutTurns = undefined; s.siegeEquipment = undefined;
    if (state.pendingSiegeDecision?.settlementId === s.id) state.pendingSiegeDecision = null;
  }

  const wid = battle.outcome.winnerFactionId;
  const lid = wid === battle.attackerFactionId ? battle.defenderFactionId : battle.attackerFactionId;
  const rel = getRelation(state, battle.attackerFactionId, battle.defenderFactionId);
  if (rel) rel.warScoreA = Math.max(-100, Math.min(100, rel.warScoreA + (rel.a === wid ? 18 : -18)));

  state.factions[wid].gold += battle.outcome.lootGold;
  state.factions[lid].warExhaustion = Math.min(100, state.factions[lid].warExhaustion + 10);
  if (wid === state.playerFactionId) state.totalBattlesWon++;

  if (battle.outcome.capturedSettlement && s) {
    const oldOwner = s.ownerId;
    s.ownerId = battle.attackerFactionId;
    s.publicOrder = 58; s.fortHp = Math.round(s.maxFortHp * 0.45);
    s.constructionQueue = []; s.recruitmentQueue = [];
    s.garrison = [createRegiment('spear_militia', battle.attackerFactionId)];
    if (attArmy) { attArmy.settlementId = s.id; attArmy.x = s.x; attArmy.y = s.y; attArmy.isMarching = false; attArmy.path = []; attArmy.targetSettlementId = null; }
    if (state.crusadeTargetId === s.id) {
      resolveCrusadeCapture(state, battle.attackerFactionId, s, attArmy);
    } else if (battle.attackerFactionId === state.playerFactionId) {
      state.pendingEvent = {
        id: `ev_cap_${s.id}_${state.turnNumber}`,
        title: `${s.name} Captured`,
        subtitle: `${state.season} ${state.year} · Siege Victory`,
        body: `Your forces have wrested ${s.name} from ${state.factions[oldOwner].name}. Garrison the walls, restore order, and appoint your tax decree.`,
        artUrl: EVENT_ART_VICTORY,
        tone: 'victory',
      };
    }
    addChronicle(state, 'war', `${state.factions[battle.attackerFactionId].shortName} Captures ${s.name}`, `Taken from ${state.factions[oldOwner].shortName}.`, [battle.attackerFactionId, oldOwner], s.id);
    addCallout(state, s.x, s.y - 0.6, 'CAPTURED', state.factions[battle.attackerFactionId].accentColor);
  } else {
    addChronicle(state, 'war', `Battle near ${s?.name ?? 'the Pass'}`, `${state.factions[wid].shortName} defeated ${state.factions[lid].shortName}.`, [wid, lid], s?.id);
  }

  const loserArmy = battle.outcome.winnerSide === 'attacker' ? defArmy : attArmy;
  if (loserArmy && loserArmy.regiments.length > 0) {
    const home = state.settlements.find((st) => st.ownerId === loserArmy.ownerId);
    if (home && loserArmy.settlementId !== home.id) {
      loserArmy.settlementId = home.id; loserArmy.x = home.x; loserArmy.y = home.y;
      loserArmy.isMarching = false; loserArmy.path = [];
    }
  }
  state.armies = state.armies.filter((a) => a.regiments.length > 0);
  if (state.pendingMapBattleId === battle.id) state.pendingMapBattleId = null;
  checkVictory(state);
}

export function checkVictory(state: GameState) {
  for (const f of Object.values(state.factions)) {
    if (f.id === 'rebels') continue;
    if (getFactionSettlements(state, f.id).length === 0 && !f.isEliminated) {
      f.isEliminated = true; f.vassalOf = null;
      state.armies = state.armies.filter((a) => a.ownerId !== f.id);
      addChronicle(state, 'war', `${f.name} Extinguished`, `Their final stronghold has fallen.`, [f.id]);
      if (f.id !== state.playerFactionId && !state.pendingEvent) {
        state.pendingEvent = {
          id: `ev_elim_${f.id}_${state.turnNumber}`,
          title: `Fall of ${f.name}`,
          subtitle: `${state.season} ${state.year} · Realm Extinguished`,
          body: `With no citadel left to shelter its banners, the dynasty of ${f.rulerName} passes into the annals of history.`,
          artUrl: EVENT_ART_DIPLOMACY,
          tone: 'diplomacy',
        };
      }
    }
  }
  if (state.factions[state.playerFactionId].isEliminated && state.phase === 'playing') {
    state.phase = 'defeat'; state.victoryReason = 'Your final stronghold has fallen.'; return;
  }
  const prog = getVictoryProgress(state, state.playerFactionId);
  state.victoryTarget = prog.targetRegions;
  if (prog.achieved && state.phase === 'playing' && !state.campaignWonContinued) {
    state.phase = 'victory';
    state.victoryReason =
      prog.mode === 'short'
        ? `Short Campaign Victory in ${state.season} ${state.year} AD (Turn ${prog.turnNumber}/${prog.turnLimit}) — ${prog.summaryText} (${prog.regionsHeld} regions held).`
        : `Imperial Long Campaign Victory in ${state.season} ${state.year} AD (Turn ${prog.turnNumber}/${prog.turnLimit}) — ${prog.summaryText} (${prog.regionsHeld} regions held).`;
  } else if (prog.expired && state.phase === 'playing' && !state.campaignWonContinued) {
    state.phase = 'defeat';
    state.victoryReason = `The year ${prog.deadlineYear} AD has passed (Turn ${prog.turnLimit}). Held ${prog.regionsHeld}/${prog.targetRegions} regions${
      prog.missingCities.length > 0 ? ` (missing ${prog.missingCities.join(', ')})` : ''
    }${prog.remainingRivals.length > 0 ? ` (rivals standing: ${prog.remainingRivals.join(', ')})` : ''}.`;
  }
}

// Smooth animation loop ONLY (strictly TURN-BASED — no auto-advancing days or AI timers!)
export function stepCampaign(state: GameState, dtSeconds: number): { triggerBattle?: ActiveBattle; siegedSettlementId?: string } {
  for (const co of state.callouts) co.age += dtSeconds;
  state.callouts = state.callouts.filter((co) => co.age < co.maxAge);

  if (state.phase !== 'playing') return {};

  let triggerBattle: ActiveBattle | undefined;
  let siegedSettlementId: string | undefined;
  for (const army of state.armies) {
    if (army.inBattleId) continue;
    if (army.isMarching && army.path.length > 0) {
      const next = state.settlements.find((s) => s.id === army.path[0]);
      if (!next) { army.isMarching = false; army.path = []; continue; }
      const dist = Math.max(0.6, Math.hypot(army.toX - army.fromX, army.toY - army.fromY));
      army.segmentProgress += (dtSeconds * 11) / dist;
      army.x = army.fromX + (army.toX - army.fromX) * Math.min(1, army.segmentProgress);
      army.y = army.fromY + (army.toY - army.fromY) * Math.min(1, army.segmentProgress);

      if (army.segmentProgress >= 1) {
        army.x = next.x; army.y = next.y; army.path.shift(); army.segmentProgress = 0;
        if (army.path.length === 0) {
          army.isMarching = false; army.settlementId = next.id; army.targetSettlementId = null;
          if (isAtWar(state, army.ownerId, next.ownerId)) {
            const defenders = state.armies.filter((o) => o.id !== army.id && o.settlementId === next.id && !o.inBattleId && isAtWar(state, army.ownerId, o.ownerId));
            const playerAttacking = army.ownerId === state.playerFactionId;
            if (playerAttacking && (defenders.length > 0 || getArmyMen(next.garrison) > 0)) {
              // Authentic Medieval II flow: marching onto a fortified city lays siege camp first!
              beginSiege(state, army.id, next.id);
              siegedSettlementId = next.id;
            } else if (defenders.length > 0 || getArmyMen(next.garrison) > 0) {
              const playerDefending = next.ownerId === state.playerFactionId || defenders.some((d) => d.ownerId === state.playerFactionId);
              const battle = createTacticalBattle(state, army, defenders[0] ?? null, next, true);
              if (playerDefending && !state.activeBattle) {
                state.activeBattle = battle; state.pendingMapBattleId = battle.id;
                army.inBattleId = battle.id; if (defenders[0]) defenders[0].inBattleId = battle.id;
                triggerBattle = battle;
              } else if (!playerDefending) resolveBattleInstant(state, battle);
            } else {
              next.ownerId = army.ownerId; next.garrison = [createRegiment('spear_militia', army.ownerId)];
              checkVictory(state);
            }
          }
        } else {
          const sub = state.settlements.find((s) => s.id === army.path[0]);
          if (sub) { army.fromX = army.x; army.fromY = army.y; army.toX = sub.x; army.toY = sub.y; army.facing = Math.atan2(sub.y - army.y, sub.x - army.x); }
        }
      }
    }
  }

  for (let i = 0; i < state.armies.length; i++) {
    const a = state.armies[i];
    if (a.inBattleId || a.isMarching) continue;
    for (let j = i + 1; j < state.armies.length; j++) {
      const b = state.armies[j];
      if (b.inBattleId || b.isMarching || !isAtWar(state, a.ownerId, b.ownerId) || isAllied(state, a.ownerId, b.ownerId)) continue;
      if (Math.hypot(a.x - b.x, a.y - b.y) < 0.6) {
        let near = state.settlements[0], bd = 999;
        for (const s of state.settlements) { const d = Math.hypot(s.x - a.x, s.y - a.y); if (d < bd) { bd = d; near = s; } }
        const battle = createTacticalBattle(state, a, b, near, false);
        if ((a.ownerId === state.playerFactionId || b.ownerId === state.playerFactionId) && !state.activeBattle) {
          state.activeBattle = battle; state.pendingMapBattleId = battle.id;
          a.inBattleId = battle.id; b.inBattleId = battle.id;
          triggerBattle = battle;
        } else if (a.ownerId !== state.playerFactionId && b.ownerId !== state.playerFactionId) resolveBattleInstant(state, battle);
      }
    }
  }

  // Animate sailing Naval Fleets & carried embarked armies across oceans
  if (state.fleets) {
    for (const flt of state.fleets) {
      if (!flt.isSailing || flt.path.length === 0) continue;
      const next = state.settlements.find((s) => s.id === flt.path[0]);
      if (!next) { flt.isSailing = false; flt.path = []; continue; }
      const dist = Math.max(0.8, Math.hypot(flt.toX - flt.fromX, flt.toY - flt.fromY));
      flt.segmentProgress += (dtSeconds * 14) / dist;
      flt.x = flt.fromX + (flt.toX - flt.fromX) * Math.min(1, flt.segmentProgress);
      flt.y = flt.fromY + (flt.toY - flt.fromY) * Math.min(1, flt.segmentProgress);
      if (flt.embarkedArmyId) {
        const arm = state.armies.find((a) => a.id === flt.embarkedArmyId);
        if (arm) { arm.x = flt.x; arm.y = flt.y; }
      }
      if (flt.segmentProgress >= 1) {
        flt.x = next.x; flt.y = next.y + 0.8; flt.path.shift(); flt.segmentProgress = 0;
        if (flt.path.length === 0) {
          flt.isSailing = false; flt.portSettlementId = next.id; flt.targetSettlementId = null;
          // Auto-trigger amphibious assault if carrying an army to a hostile port!
          if (flt.embarkedArmyId && isAtWar(state, flt.ownerId, next.ownerId)) {
            const arm = state.armies.find((a) => a.id === flt.embarkedArmyId);
            if (arm) {
              flt.embarkedArmyId = null;
              arm.embarkedOnFleetId = null;
              arm.x = next.x; arm.y = next.y; arm.settlementId = next.id;
              const defenders = state.armies.filter((o) => o.id !== arm.id && o.settlementId === next.id && !o.inBattleId && isAtWar(state, arm.ownerId, o.ownerId));
              if (defenders.length > 0 || getArmyMen(next.garrison) > 0) {
                const battle = createTacticalBattle(state, arm, defenders[0] ?? null, next, true);
                if (arm.ownerId === state.playerFactionId && !state.activeBattle) {
                  state.activeBattle = battle; state.pendingMapBattleId = battle.id;
                  arm.inBattleId = battle.id; if (defenders[0]) defenders[0].inBattleId = battle.id;
                  triggerBattle = battle;
                }
              }
            }
          }
        } else {
          const sub = state.settlements.find((s) => s.id === flt.path[0]);
          if (sub) { flt.fromX = flt.x; flt.fromY = flt.y; flt.toX = sub.x; flt.toY = sub.y + 0.8; flt.facing = Math.atan2(flt.toY - flt.y, flt.toX - flt.x); }
        }
      }
    }
  }

  return { triggerBattle, siegedSettlementId };
}
