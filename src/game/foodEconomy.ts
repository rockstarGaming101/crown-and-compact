import { FactionId, GameState, Season, Settlement } from './types';
import { UNIT_STATS } from './worldData';

export type FoodStatus = 'abundant' | 'surplus' | 'stable' | 'deficit' | 'famine';

export interface FoodBalance {
  stock: number; // Royal granary reserve buffer (absorbs temporary deficits / winter dips)
  income: number; // Farms, settlement arable land, and grain specialty provinces
  armyUpkeep: number; // Tuned-down field supply cost so Medieval II armies remain fun
  cityConsumption: number; // Primary consumer (Three Kingdoms style: driven by city tier & population)
  tributeIn: number; // Active 10-turn incoming food trade contracts
  tributeOut: number; // Active 10-turn outgoing food trade contracts
  tributeNet: number;
  net: number; // Headline Three Kingdoms Food Balance (+surplus / -deficit per turn)
  turnsLeft: number; // Turns before granary reserve empties when net < 0
  status: FoodStatus;
  statusLabel: string;
  statusColor: string;
  urgency: number; // Diplomacy valuation multiplier (deficit realms pay heavily for Food/turn)
  winterPenaltyPct: number;
}

/**
 * Settlement Food Production (Three Kingdoms style, tuned for Medieval II).
 * - Driven by Granary & Fields, arable land tier, and Grain specialty provinces.
 * - Gentle winter dip (-12% temperate, -4% arid) so winter adds flavor without punishing micromanagement.
 * - Halts completely while under siege.
 */
export function getSettlementFoodOutput(s: Settlement, season: Season): number {
  if (s.siegedByArmyId) return 0;
  const orderMult = 0.72 + (s.publicOrder / 100) * 0.33;
  const seasonMult = season === 'Winter' ? (s.biome === 'arid' ? 0.96 : 0.88) : 1.0;
  const base = 12 + s.tier * 4 + s.buildings.farms * 24 + (s.specialty === 'grain' ? 28 : 0);
  return Math.round(base * orderMult * seasonMult);
}

/**
 * Settlement Food Consumption (Three Kingdoms style).
 * - Big cities eat noticeably more food (tier + population), rewarding balanced expansion.
 * - Castles consume slightly less than booming merchant cities.
 */
export function getSettlementFoodConsumption(s: Settlement): number {
  const tierCost = s.isCastle ? s.tier * 5 : s.tier * 9;
  const popCost = Math.round(s.population / 950);
  return Math.max(4, tierCost + popCost);
}

/**
 * Computes a faction's Three Kingdoms-style Food Balance (tuned down for Medieval II):
 * - Headline stat is `net` (+surplus / -deficit per turn).
 * - `stock` acts as a quiet Royal Granary buffer so small deficits warn instead of instantly wiping armies.
 * - Active Food-per-turn diplomatic contracts flow directly into `tributeNet` & `net`.
 */
export function getFactionFoodBalance(state: GameState, factionId: FactionId): FoodBalance {
  const faction = state.factions[factionId];
  const stock = Math.max(0, Math.round(faction?.food ?? 0));
  const owned = state.settlements.filter((s) => s.ownerId === factionId);

  let income = faction && faction.id !== 'rebels' ? 18 : 0; // Royal demesne estates
  let cityConsumption = 0;
  let aridCount = 0;

  for (const s of owned) {
    income += getSettlementFoodOutput(s, state.season);
    cityConsumption += getSettlementFoodConsumption(s);
    if (s.biome === 'arid') aridCount++;
  }

  // Light army supply upkeep (~60% lighter than full hardcore survival sim)
  let armyUpkeep = 0;
  const ownedIds = new Set(owned.map((s) => s.id));
  for (const a of state.armies) {
    if (a.ownerId !== factionId) continue;
    const inFriendlyCity = Boolean(a.settlementId && ownedIds.has(a.settlementId));
    const supplyMult = inFriendlyCity ? 0.25 : 0.48;
    for (const r of a.regiments) {
      const st = UNIT_STATS[r.type] ?? UNIT_STATS.spear_militia;
      const frac = Math.max(0.25, r.men / Math.max(1, r.maxMen));
      armyUpkeep += st.upkeepFood * frac * supplyMult;
    }
  }

  // Active Food Trade agreements (only count deliverable incoming food — no phantom grain)
  let tributeIn = 0;
  let tributeOut = 0;
  for (const rel of state.relations) {
    if (rel.status === 'war') continue;
    if (!rel.foodTributeFrom || (rel.foodTributeRemaining ?? 0) <= 0 || (rel.foodTributeAmount ?? 0) <= 0) {
      continue;
    }
    const amt = rel.foodTributeAmount ?? 0;
    if (rel.foodTributeFrom === factionId) {
      tributeOut += amt;
    } else if (rel.a === factionId || rel.b === factionId) {
      const sender = state.factions[rel.foodTributeFrom];
      if (sender && !sender.isEliminated) {
        const senderStock = Math.max(0, Math.round(sender.food));
        tributeIn += senderStock > 0 ? Math.min(amt, senderStock) : 0;
      }
    }
  }

  const roundedArmyUpkeep = Math.round(armyUpkeep);
  const tributeNet = Math.round(tributeIn - tributeOut);
  const net = Math.round(income + tributeNet - roundedArmyUpkeep - cityConsumption);
  const turnsLeft = net < 0 ? Math.max(0, Math.floor(stock / Math.abs(net))) : Infinity;

  // Classic Three Kingdoms status driven primarily by per-turn net balance
  let status: FoodStatus = 'stable';
  if (net < 0 && stock <= 0) {
    status = 'famine';
  } else if (net < 0) {
    status = 'deficit';
  } else if (net >= 38) {
    status = 'abundant';
  } else if (net > 4) {
    status = 'surplus';
  }

  // Diplomacy urgency multiplier based mainly on per-turn balance (Three Kingdoms style!)
  let urgency = 0.95;
  if (status === 'famine') urgency = 2.65;
  else if (net <= -25) urgency = 2.3;
  else if (net < 0) urgency = 1.85;
  else if (net <= 10) urgency = 1.25;
  else if (net >= 45) urgency = 0.72;
  else if (net >= 25) urgency = 0.85;

  const statusMeta: Record<FoodStatus, { label: string; color: string }> = {
    abundant: { label: 'Abundant', color: '#6ee7b7' },
    surplus: { label: 'Surplus', color: '#89cfa2' },
    stable: { label: 'Balanced', color: '#d8cbb2' },
    deficit: { label: 'Deficit', color: '#f0b95a' },
    famine: { label: 'Shortage!', color: '#f08080' },
  };

  const winterPenaltyPct =
    state.season === 'Winter' && owned.length > 0
      ? Math.round(((owned.length - aridCount) * 12 + aridCount * 4) / owned.length)
      : 0;

  return {
    stock,
    income: Math.round(income),
    armyUpkeep: roundedArmyUpkeep,
    cityConsumption: Math.round(cityConsumption),
    tributeIn: Math.round(tributeIn),
    tributeOut: Math.round(tributeOut),
    tributeNet,
    net,
    turnsLeft,
    status,
    statusLabel: statusMeta[status].label,
    statusColor: statusMeta[status].color,
    urgency,
    winterPenaltyPct,
  };
}
