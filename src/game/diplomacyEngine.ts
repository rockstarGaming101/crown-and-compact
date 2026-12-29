import {
  ChronicleEvent,
  DealClause,
  DealClauseKind,
  DealEvaluation,
  DealFactor,
  DiplomaticDeal,
  DiplomaticRelation,
  FactionId,
  GameState,
  PendingEnvoy,
  Settlement,
} from './types';
import { createRegiment, getArmyPower } from './worldData';
import { getFactionFoodBalance } from './foodEconomy';

export function getRelation(
  state: GameState,
  a: FactionId,
  b: FactionId
): DiplomaticRelation | undefined {
  return state.relations.find(
    (r) => (r.a === a && r.b === b) || (r.a === b && r.b === a)
  );
}

export function isAtWar(state: GameState, a: FactionId, b: FactionId): boolean {
  if (a === b) return false;
  if (a === 'rebels' || b === 'rebels') return true;
  return getRelation(state, a, b)?.status === 'war';
}

export function isAllied(state: GameState, a: FactionId, b: FactionId): boolean {
  if (a === b) return true;
  if (a === 'rebels' || b === 'rebels') return false;
  const rel = getRelation(state, a, b);
  return rel?.status === 'defensive_ally' || rel?.status === 'military_ally';
}

export function getFactionMilitaryPower(state: GameState, factionId: FactionId): number {
  let power = 0;
  for (const a of state.armies) {
    if (a.ownerId === factionId) power += getArmyPower(a.regiments);
  }
  for (const s of state.settlements) {
    if (s.ownerId === factionId) power += getArmyPower(s.garrison) * 0.52 + s.tier * 28;
  }
  for (const f of Object.values(state.factions)) {
    if (f.vassalOf === factionId && !f.isEliminated) {
      power += getFactionMilitaryPowerRaw(state, f.id) * 0.45;
    }
  }
  return Math.max(40, Math.round(power));
}

function getFactionMilitaryPowerRaw(state: GameState, factionId: FactionId): number {
  let p = 0;
  for (const a of state.armies) if (a.ownerId === factionId) p += getArmyPower(a.regiments);
  for (const s of state.settlements) if (s.ownerId === factionId) p += getArmyPower(s.garrison) * 0.5;
  return p;
}

export function getFactionSettlements(state: GameState, factionId: FactionId): Settlement[] {
  return state.settlements.filter((s) => s.ownerId === factionId);
}

export function getControlledWithVassalsCount(state: GameState, factionId: FactionId): number {
  let count = 0;
  for (const s of state.settlements) {
    if (s.ownerId === factionId) count++;
    else if (state.factions[s.ownerId]?.vassalOf === factionId) count++;
  }
  return count;
}

export function estimateSettlementValue(state: GameState, s: Settlement, viewerId: FactionId): number {
  let val = 32 + s.tier * 16 + (s.isCapital ? 58 : 0) + (s.isCastle ? 12 : 0);
  if (s.specialty === 'silver' || s.specialty === 'silk' || s.specialty === 'relic') val += 16;
  if (s.specialty === 'iron' || s.specialty === 'horses') val += 11;
  if (s.hasPort) val += 8;
  if (s.id === 'jerusalem' || s.id === 'constantinople' || s.id === 'rome') val += 45;
  val += (s.buildings.farms + s.buildings.market + s.buildings.barracks + s.buildings.walls + s.buildings.abbey) * 5;
  const ownsNeighbor = s.neighbors.some(
    (nid) => state.settlements.find((ns) => ns.id === nid)?.ownerId === viewerId
  );
  if (ownsNeighbor) val += 14;
  return val;
}

export function getAttitudeBreakdown(
  state: GameState,
  fromId: FactionId,
  toId: FactionId
): DealFactor[] {
  const rel = getRelation(state, fromId, toId);
  const from = state.factions[fromId];
  const to = state.factions[toId];
  if (!rel || !from || !to) return [];

  const factors: DealFactor[] = [];
  if (rel.trustMemory !== 0) factors.push({ label: 'Diplomatic History', value: Math.round(rel.trustMemory) });
  if (from.religion === to.religion) factors.push({ label: 'Shared Faith', value: 12 });
  else factors.push({ label: 'Religious Divide', value: -16 });

  if (from.excommunicated && to.religion === 'catholic') {
    factors.push({ label: 'Excommunicated by Rome', value: -34 });
  }
  if (to.excommunicated && from.religion === 'catholic') {
    factors.push({ label: 'Target Excommunicated', value: -18 });
  }
  if (rel.treatyAgeSeasons > 0) {
    factors.push({ label: 'Honored Treaties', value: Math.min(30, rel.treatyAgeSeasons * 4) });
  }
  if (rel.marriageAlliance) factors.push({ label: 'Dynastic Marriage', value: 28 });
  if (rel.hostageFrom) factors.push({ label: 'Noble Hostage Exchange', value: 14 });
  if (rel.tradeAgreement) factors.push({ label: 'Trade Charter', value: 14 });
  if (rel.foodTributeFrom && (rel.foodTributeRemaining ?? 0) > 0 && (rel.foodTributeAmount ?? 0) > 0) {
    const amt = rel.foodTributeAmount ?? 0;
    const recipientFood = getFactionFoodBalance(state, rel.foodTributeFrom === fromId ? toId : fromId);
    const needBonus = recipientFood.status === 'famine' ? 10 : recipientFood.status === 'deficit' ? 6 : 0;
    const val = Math.min(26, 8 + Math.round(amt / 12) + needBonus);
    factors.push({
      label: rel.foodTributeFrom === fromId ? `Food Supplier (+${amt}/t)` : `Food Trade Partner (${amt}/t)`,
      value: val,
    });
  }
  if (rel.status === 'defensive_ally') factors.push({ label: 'Defensive Pact', value: 24 });
  else if (rel.status === 'military_ally') factors.push({ label: 'Military Alliance', value: 34 });
  else if (rel.status === 'war') factors.push({ label: 'Active Warfare', value: -48 });
  if (to.vassalOf === fromId) factors.push({ label: 'Overlord Bond', value: 22 });

  let commonEnemies = 0;
  let alliedWithEnemy = 0;
  for (const otherId of Object.keys(state.factions) as FactionId[]) {
    if (otherId === 'rebels' || otherId === fromId || otherId === toId || state.factions[otherId].isEliminated) continue;
    if (isAtWar(state, fromId, otherId) && isAtWar(state, toId, otherId)) commonEnemies++;
    if (isAtWar(state, toId, otherId) && isAllied(state, fromId, otherId)) alliedWithEnemy++;
  }
  if (commonEnemies > 0) factors.push({ label: 'Shared Wars', value: commonEnemies * 18 });
  if (alliedWithEnemy > 0) factors.push({ label: 'Allied with Their Foe', value: -alliedWithEnemy * 22 });

  const trustDelta = Math.round((from.trustworthiness - 70) * 0.48);
  if (Math.abs(trustDelta) >= 2) {
    factors.push({ label: from.trustworthiness >= 70 ? 'Sterling Credibility' : 'Treachery Penalty', value: trustDelta });
  }
  if (from.chivalry >= 70) factors.push({ label: 'High Chivalry', value: Math.round((from.chivalry - 55) * 0.35) });
  if (rel.recentGrievance > 0) factors.push({ label: 'Recent Grievances', value: -Math.round(rel.recentGrievance) });

  return factors;
}

export function recalculateAttitudes(state: GameState) {
  for (const rel of state.relations) {
    const fA = state.factions[rel.a];
    const fB = state.factions[rel.b];
    if (!fA || !fB || fA.isEliminated || fB.isEliminated) continue;
    const target = Math.max(-100, Math.min(100, getAttitudeBreakdown(state, rel.a, rel.b).reduce((s, f) => s + f.value, 0)));
    rel.attitude = Math.round(rel.attitude * 0.72 + target * 0.28);
  }
}

export function createEmptyDeal(fromId: FactionId, toId: FactionId): DiplomaticDeal {
  return {
    fromId, toId,
    clauses: [],
    offerGold: 0, demandGold: 0,
    offerFood: 0, demandFood: 0,
    offerTribute: 0, demandTribute: 0,
    offerFoodPerTurn: 0, demandFoodPerTurn: 0,
    tributeSeasons: 10,
    isUltimatum: false,
  };
}

/** Authentic Three Kingdoms credibility / trustworthiness tier label & guidance. */
export function getCredibilityTier(trust: number): { label: string; color: string; note: string } {
  if (trust >= 85) return { label: 'Trustworthy', color: '#4ade80', note: 'Courts readily seal alliances, marriages & federations.' };
  if (trust >= 68) return { label: 'Reliable', color: '#86efac', note: 'Word honored across most kingdoms.' };
  if (trust >= 48) return { label: 'Shaky', color: '#fbbf24', note: 'Recent breaches make monarchs cautious.' };
  if (trust >= 28) return { label: 'Untrustworthy', color: '#fb923c', note: 'Severe deal penalties — honor pacts to recover.' };
  return { label: 'Treacherous', color: '#f87171', note: 'All realms distrust your seal; expect coalitions.' };
}

/** Helper to cleanly hand a city over diplomatically, clearing active sieges and evicting foreign armies. */
function transferSettlementPeacefully(state: GameState, s: Settlement, newOwnerId: FactionId) {
  const oldOwnerId = s.ownerId;
  s.ownerId = newOwnerId;
  s.siegedByArmyId = null;
  s.siegeProgress = 0;
  s.publicOrder = Math.max(54, Math.min(82, s.publicOrder - 8));
  s.garrison = [createRegiment('spear_militia', newOwnerId)];
  for (const a of state.armies) {
    if (a.settlementId === s.id && a.ownerId === oldOwnerId) {
      a.settlementId = null;
      a.x += 0.7;
      a.y += 0.4;
    }
  }
}

export function evaluateDeal(state: GameState, deal: DiplomaticDeal): DealEvaluation {
  const from = state.factions[deal.fromId];
  const to = state.factions[deal.toId];
  const rel = getRelation(state, deal.fromId, deal.toId);
  const factors: DealFactor[] = [];

  if (!rel || !from || !to || from.isEliminated || to.isEliminated || deal.toId === 'rebels') {
    return {
      score: -100, threshold: 0, verdict: 'reject', ultimatumSuccessChance: 0,
      factors: [{ label: 'No Valid Court', value: -100 }], trustImpactOnFrom: 0,
      summaryText: 'No diplomatic envoy can treat with this party.',
    };
  }

  const fromPower = getFactionMilitaryPower(state, deal.fromId);
  const toPower = getFactionMilitaryPower(state, deal.toId);
  const powerRatio = fromPower / Math.max(1, toPower);
  const toSettlements = getFactionSettlements(state, deal.toId);

  factors.push({ label: `Attitude (${rel.attitude >= 0 ? '+' : ''}${rel.attitude})`, value: Math.round(rel.attitude * 0.3) });
  if (from.trustworthiness < 65) {
    factors.push({ label: 'Tarnished Credibility', value: Math.round((from.trustworthiness - 65) * 0.55) });
  } else if (from.trustworthiness > 82) {
    factors.push({ label: 'Respected Word', value: Math.round((from.trustworthiness - 75) * 0.3) });
  }
  if (from.dread > 55) {
    factors.push({ label: 'Fearsome Dread', value: Math.round((from.dread - 50) * 0.28) });
  }
  if (from.excommunicated && to.religion === 'catholic') {
    factors.push({ label: 'Papal Excommunication', value: -24 });
  }

  for (const clause of deal.clauses) {
    switch (clause.kind) {
      case 'peace': {
        const ws = rel.a === deal.toId ? rel.warScoreA : -rel.warScoreA;
        factors.push({
          label: 'Peace Treaty',
          value: Math.round(to.warExhaustion * 0.78) + Math.round((powerRatio - 1) * 24) - Math.round(ws * 0.35) + 4,
        });
        break;
      }
      case 'nap':
        factors.push({ label: 'Non-Aggression Pact', value: 5 + (powerRatio > 1.25 ? 10 : 0) + (to.personality === 'Expansionist' ? -10 : 5) });
        break;
      case 'trade': {
        const mutual = Math.min(30, getFactionSettlements(state, deal.fromId).length * 4 + toSettlements.length * 4);
        factors.push({ label: 'Trade Charter', value: mutual + (to.personality === 'Mercantile' ? 12 : 2) + (rel.status === 'war' ? -60 : 0) });
        break;
      }
      case 'military_access':
        factors.push({ label: 'Military Access', value: -12 + Math.round(rel.attitude * 0.26) + (isAllied(state, deal.fromId, deal.toId) ? 24 : 0) });
        break;
      case 'defensive_ally':
        factors.push({ label: 'Defensive Alliance', value: -20 + Math.round(rel.attitude * 0.45) + (powerRatio > 1.25 ? 12 : 4) });
        break;
      case 'military_ally':
        factors.push({ label: 'Military Alliance', value: -36 + Math.round(rel.attitude * 0.52) + (rel.marriageAlliance ? 16 : 0) + (rel.hostageFrom ? 10 : 0) });
        break;
      case 'marriage':
        factors.push({ label: 'Royal Marriage', value: -6 + Math.round(rel.attitude * 0.35) + (from.religion === to.religion ? 10 : -14) });
        break;
      case 'exchange_hostage':
        factors.push({ label: 'Noble Hostages (8 seasons)', value: 8 + Math.round(rel.attitude * 0.15) });
        break;
      case 'make_vassal': {
        const fear = Math.round((powerRatio - 1.2) * 44);
        const small = toSettlements.length <= 2 ? 22 : toSettlements.length <= 3 ? 4 : -30;
        factors.push({ label: 'Demand Vassalage', value: -52 + fear + small + Math.round(to.warExhaustion * 0.6) + (from.dread - 35) * 0.25 });
        break;
      }
      case 'become_vassal':
        factors.push({ label: 'Swear Fealty', value: 70 });
        break;
      case 'annex_vassal':
        factors.push({
          label: 'Peaceful Annexation',
          value: to.vassalOf === deal.fromId ? -28 + Math.round(rel.attitude * 0.55) + Math.round((powerRatio - 1) * 26) - toSettlements.length * 15 : -140,
        });
        break;
      case 'confederate': {
        const sharedFaith = from.religion === to.religion ? 16 : -14;
        const sharedCulture = from.culture === to.culture ? 18 : 0;
        const sameCoal = from.coalitionId && from.coalitionId === to.coalitionId ? 20 : 0;
        const allyBonus = rel.status === 'military_ally' ? 24 : rel.status === 'defensive_ally' ? 12 : -22;
        const fearBonus = Math.round((powerRatio - 1.3) * 28);
        const sizePen = -Math.max(1, toSettlements.length) * 14;
        const marriageB = rel.marriageAlliance ? 16 : 0;
        factors.push({
          label: 'Unify / Confederate Realm',
          value: -46 + sharedFaith + sharedCulture + sameCoal + allyBonus + fearBonus + sizePen + marriageB + Math.round(rel.attitude * 0.45),
        });
        break;
      }
      case 'guarantee_independence':
        factors.push({
          label: 'Guarantee Independence',
          value: rel.status === 'war' ? -60 : 18 + (powerRatio > 1.2 ? 14 : 4) + (toSettlements.length <= 3 ? 12 : 0),
        });
        break;
      case 'broker_peace': {
        const rival = clause.targetFactionId ? state.factions[clause.targetFactionId] : undefined;
        factors.push({
          label: `Broker Peace w/ ${rival?.shortName ?? 'Rival'}`,
          value: -10 + Math.round(to.warExhaustion * 0.72) + Math.round((from.trustworthiness - 50) * 0.35) + (rel.attitude >= 0 ? 12 : 0),
        });
        break;
      }
      case 'liberate_vassal':
        factors.push({ label: 'Grant Independence', value: to.vassalOf === deal.fromId ? 85 : -30 });
        break;
      case 'support_independence':
        factors.push({ label: 'Support Independence', value: to.vassalOf ? 40 + (rel.attitude > 0 ? 12 : 0) : -35 });
        break;
      case 'form_coalition': {
        const leader = findLeadingPower(state, deal.fromId);
        factors.push({ label: 'Form Coalition', value: -10 + Math.round(rel.attitude * 0.3) + (leader && leader !== deal.toId ? 24 : -8) });
        break;
      }
      case 'join_coalition':
        factors.push({ label: 'Join Coalition', value: -8 + Math.round(rel.attitude * 0.36) + 16 });
        break;
      case 'give_settlement': {
        const s = state.settlements.find((st) => st.id === clause.settlementId);
        if (s) factors.push({ label: `Cede ${s.name}`, value: estimateSettlementValue(state, s, deal.toId) });
        break;
      }
      case 'demand_settlement': {
        const s = state.settlements.find((st) => st.id === clause.settlementId);
        if (s) {
          factors.push({
            label: `Demand ${s.name}`,
            value: toSettlements.length <= 1 ? -220 : -Math.round(estimateSettlementValue(state, s, deal.toId) * 1.2),
          });
        }
        break;
      }
      case 'declare_war_on':
      case 'invite_war_against': {
        if (clause.targetFactionId) {
          const target = state.factions[clause.targetFactionId];
          const tr = getRelation(state, deal.toId, clause.targetFactionId);
          const ratio = toPower / Math.max(1, getFactionMilitaryPower(state, clause.targetFactionId));
          const enmity = tr ? Math.round(-tr.attitude * 0.45) : 0;
          const already = isAtWar(state, deal.toId, clause.targetFactionId) ? -90 : 0;
          factors.push({
            label: `${clause.kind === 'declare_war_on' ? 'Proxy War' : 'Join War'} vs ${target.shortName}`,
            value: (clause.kind === 'invite_war_against' ? -18 : -28) + enmity + Math.round((ratio - 1) * 20) + (to.personality === 'Scheming' ? 10 : 0) + (isAllied(state, deal.fromId, deal.toId) ? 20 : 0) + already,
          });
        }
        break;
      }
      case 'war_coord': {
        const target = state.settlements.find((st) => st.id === clause.settlementId);
        factors.push({
          label: `Coordinate: ${target?.name ?? 'Target'}`,
          value: isAllied(state, deal.fromId, deal.toId) || to.vassalOf === deal.fromId ? 24 : -50,
        });
        break;
      }
    }
  }

  const toFood = getFactionFoodBalance(state, deal.toId);
  const fromFood = getFactionFoodBalance(state, deal.fromId);
  const toFoodTag =
    toFood.status === 'famine'
      ? ' · Shortage!'
      : toFood.status === 'deficit'
      ? ' · Deficit'
      : toFood.status === 'abundant'
      ? ' · Surplus'
      : '';

  if (deal.offerGold > 0) {
    const mult = to.gold < 700 ? 1.45 : to.gold < 1400 ? 1.15 : 0.88;
    factors.push({ label: `Gold Offered (${deal.offerGold}g)`, value: Math.round((deal.offerGold / 30) * mult) });
  }
  if (deal.demandGold > 0) {
    factors.push({ label: `Gold Demanded (${deal.demandGold}g)`, value: -Math.round((deal.demandGold / 25) * (to.gold < deal.demandGold ? 2.4 : 1.08)) });
  }
  if (deal.offerFood > 0) {
    factors.push({
      label: `Grain Offered (${deal.offerFood}${toFoodTag})`,
      value: Math.round((deal.offerFood / 28) * toFood.urgency),
    });
  }
  if (deal.demandFood > 0) {
    const reservePen = toFood.stock < deal.demandFood + 180 ? 2.45 : toFood.stock < deal.demandFood + 420 ? 1.45 : 1.0;
    const sellMult = Math.max(0.8, toFood.urgency * 0.92 * reservePen);
    factors.push({
      label: `Grain Demanded (${deal.demandFood}${toFood.status === 'abundant' || toFood.status === 'surplus' ? ' · Exporter' : ''})`,
      value: -Math.round((deal.demandFood / 28) * sellMult),
    });
  }
  if (deal.offerTribute > 0) {
    factors.push({ label: `Gold Tribute (${deal.offerTribute}/s × ${deal.tributeSeasons}s)`, value: Math.round((deal.offerTribute * deal.tributeSeasons) / 28) });
  }
  if (deal.demandTribute > 0) {
    factors.push({ label: `Demand Tribute (${deal.demandTribute}/s × ${deal.tributeSeasons}s)`, value: -Math.round((deal.demandTribute * deal.tributeSeasons) / 24) });
  }
  if ((deal.offerFoodPerTurn ?? 0) > 0) {
    const reliabilityMult = fromFood.status === 'famine' ? 0.65 : from.trustworthiness < 50 ? 0.78 : 1.0;
    factors.push({
      label: `Grain Tribute (${deal.offerFoodPerTurn}/s × ${deal.tributeSeasons}s${toFoodTag})`,
      value: Math.round((((deal.offerFoodPerTurn ?? 0) * deal.tributeSeasons) / 28) * toFood.urgency * reliabilityMult),
    });
  }
  if ((deal.demandFoodPerTurn ?? 0) > 0) {
    const amt = deal.demandFoodPerTurn ?? 0;
    const surplusRatio = toFood.net > amt ? 0.85 : toFood.net > 0 ? 1.25 : 2.15;
    factors.push({
      label: `Demand Grain (${amt}/s × ${deal.tributeSeasons}s)`,
      value: -Math.round(((amt * deal.tributeSeasons) / 26) * Math.max(0.82, toFood.urgency * surplusRatio)),
    });
  }

  const score = Math.round(factors.reduce((sum, f) => sum + f.value, 0) * 10) / 10;
  const ultimatumSuccessChance = Math.max(
    5,
    Math.min(96, Math.round(42 + (powerRatio - 1) * 44 + (from.dread - 35) * 0.45 + score * 1.05 + to.warExhaustion * 0.42))
  );
  const verdict: DealEvaluation['verdict'] = score >= 0 ? 'accept' : score >= -16 ? 'close' : 'reject';

  return {
    score, threshold: 0, verdict, ultimatumSuccessChance, factors,
    trustImpactOnFrom: deal.isUltimatum ? -10 : 0,
    summaryText:
      verdict === 'accept'
        ? `${to.rulerName} will affix the seal to these terms.`
        : verdict === 'close'
        ? `${to.rulerName} weighs the offer — raise the purse, offer a hostage, or press an ultimatum.`
        : `${to.rulerName} rejects these terms as beneath the crown.`,
  };
}

export function makeDealWork(state: GameState, deal: DiplomaticDeal): DiplomaticDeal | null {
  const from = state.factions[deal.fromId];
  const to = state.factions[deal.toId];
  const copy: DiplomaticDeal = {
    ...deal,
    clauses: [...deal.clauses],
    offerFoodPerTurn: deal.offerFoodPerTurn ?? 0,
    demandFoodPerTurn: deal.demandFoodPerTurn ?? 0,
  };

  if (evaluateDeal(state, copy).score >= 0) return copy;

  // Step 1: Trim any demanded gold / food / tribute first
  if (copy.demandGold > 0) {
    const def = Math.abs(evaluateDeal(state, copy).score) + 1.5;
    copy.demandGold = Math.max(0, copy.demandGold - Math.ceil(def * 28));
    if (evaluateDeal(state, copy).score >= 0) return copy;
  }
  if (copy.demandFood > 0) {
    const def = Math.abs(evaluateDeal(state, copy).score) + 1.5;
    copy.demandFood = Math.max(0, copy.demandFood - Math.ceil(def * 32));
    if (evaluateDeal(state, copy).score >= 0) return copy;
  }

  const fromFood = getFactionFoodBalance(state, deal.fromId);
  const toFood = getFactionFoodBalance(state, deal.toId);

  // Step 2: Three Kingdoms style — when partner is short on food and sender has surplus,
  // try offering a 10-turn Food-per-turn pact FIRST before draining royal gold!
  if ((toFood.status === 'famine' || toFood.status === 'deficit') && fromFood.net >= 10) {
    const maxSafePerTurn = Math.min(200, Math.max(10, Math.floor((fromFood.net * 0.85) / 10) * 10));
    const currentFT = copy.offerFoodPerTurn ?? 0;
    if (currentFT < maxSafePerTurn) {
      const needFT = Math.ceil(((Math.abs(evaluateDeal(state, copy).score) + 1.5) * 28) / (copy.tributeSeasons * toFood.urgency) / 10) * 10;
      copy.offerFoodPerTurn = Math.min(maxSafePerTurn, currentFT + Math.max(10, needFT));
      if (evaluateDeal(state, copy).score >= 0) return copy;
    }
  }

  // Step 3: Offer lump-sum gold from treasury
  const mult = to.gold < 700 ? 1.45 : to.gold < 1400 ? 1.15 : 0.88;
  const needG = Math.ceil(((Math.abs(evaluateDeal(state, copy).score) + 1.5) * 30) / mult / 10) * 10;
  if (copy.offerGold + needG <= from.gold) {
    copy.offerGold += needG;
    if (evaluateDeal(state, copy).score >= 0) return copy;
  }
  copy.offerGold = Math.max(copy.offerGold, Math.floor(from.gold / 10) * 10);
  if (evaluateDeal(state, copy).score >= 0) return copy;

  // Step 4: Offer surplus granary reserve lump-sum
  if (from.food > 250 && fromFood.status !== 'famine') {
    const needF = Math.ceil(((Math.abs(evaluateDeal(state, copy).score) + 1.5) * 28) / toFood.urgency / 25) * 25;
    const keepBuffer = fromFood.net < 0 ? 300 : 120;
    const maxFoodOffer = Math.max(0, Math.floor((from.food - keepBuffer) / 25) * 25);
    if (copy.offerFood + needF <= maxFoodOffer) {
      copy.offerFood += needF;
      if (evaluateDeal(state, copy).score >= 0) return copy;
    } else if (maxFoodOffer > copy.offerFood) {
      copy.offerFood = maxFoodOffer;
      if (evaluateDeal(state, copy).score >= 0) return copy;
    }
  }

  // Step 5: Offer gold per turn tribute
  const needTrib = Math.ceil(((Math.abs(evaluateDeal(state, copy).score) + 2) * 28) / copy.tributeSeasons / 10) * 10;
  if (copy.offerTribute + needTrib <= 320) {
    copy.offerTribute += needTrib;
    if (evaluateDeal(state, copy).score >= 0) return copy;
  }
  copy.offerTribute = Math.max(copy.offerTribute, Math.min(320, copy.offerTribute + needTrib));
  if (evaluateDeal(state, copy).score >= 0) return copy;

  // Step 6: Offer remaining safe grain per turn tribute (for stable/surplus realms too)
  if (fromFood.net > 10) {
    const maxSafePerTurn = Math.min(200, Math.max(10, Math.floor((fromFood.net * 0.85) / 10) * 10));
    const currentFT = copy.offerFoodPerTurn ?? 0;
    if (currentFT < maxSafePerTurn) {
      const needFT = Math.ceil(((Math.abs(evaluateDeal(state, copy).score) + 2) * 28) / (copy.tributeSeasons * toFood.urgency) / 10) * 10;
      copy.offerFoodPerTurn = Math.min(maxSafePerTurn, currentFT + Math.max(10, needFT));
      if (evaluateDeal(state, copy).score >= 0) return copy;
    }
  }
  return null;
}

export function findLeadingPower(state: GameState, excludeId?: FactionId): FactionId | null {
  let best: FactionId | null = null;
  let bestScore = -1;
  for (const f of Object.values(state.factions)) {
    if (f.id === 'rebels' || f.isEliminated || f.id === excludeId) continue;
    const sc = getControlledWithVassalsCount(state, f.id) * 100 + getFactionMilitaryPower(state, f.id);
    if (sc > bestScore) { bestScore = sc; best = f.id; }
  }
  return best;
}

export function addChronicle(
  state: GameState,
  category: ChronicleEvent['category'],
  headline: string,
  detail: string,
  factionIds: FactionId[],
  focusSettlementId?: string
) {
  state.chronicle.unshift({
    id: `chr_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    year: state.year, season: state.season, day: Math.floor(state.day),
    category, headline, detail, factionIds, focusSettlementId,
  });
  if (state.chronicle.length > 80) state.chronicle.length = 80;
}

export function declareWarDirect(state: GameState, attackerId: FactionId, defenderId: FactionId, reason = 'ambition') {
  if (attackerId === 'rebels' || defenderId === 'rebels') return;
  const rel = getRelation(state, attackerId, defenderId);
  if (!rel || rel.status === 'war') return;

  const attacker = state.factions[attackerId];
  const defender = state.factions[defenderId];

  let betrayal = 0;
  if (rel.status === 'military_ally' || rel.status === 'defensive_ally') betrayal += 34;
  else if (rel.status === 'nap') betrayal += 20;
  else if (rel.tradeAgreement) betrayal += 8;
  if (rel.hostageFrom) { betrayal += 16; rel.hostageFrom = null; rel.hostageSeasons = 0; }
  if (defender.vassalOf === attackerId) { betrayal += 28; defender.vassalOf = null; }
  if (attacker.vassalOf === defenderId) { betrayal += 12; attacker.vassalOf = null; }

  // Attacking a Papal ally costs Pope Favor!
  if (attacker.religion === 'catholic' && defenderId === 'papal') {
    attacker.popeFavor = Math.max(0, attacker.popeFavor - 45);
    attacker.excommunicated = true;
    addChronicle(state, 'papacy', `${attacker.name} Excommunicated!`, `For marching on Rome, Pope Gregory VII cast ${attacker.rulerName} outside Christendom.`, [attackerId, 'papal'], 'rome');
  } else if (defender.excommunicated && attacker.religion === 'catholic') {
    betrayal = 0; // Attacking excommunicated monarchs carries zero dishonor!
  }

  rel.status = 'war';
  rel.tradeAgreement = false;
  rel.militaryAccessAB = false;
  rel.militaryAccessBA = false;
  rel.marriageAlliance = false;
  rel.tributeFrom = null;
  rel.tributeAmount = 0;
  rel.tributeRemaining = 0;
  rel.foodTributeFrom = null;
  rel.foodTributeAmount = 0;
  rel.foodTributeRemaining = 0;
  rel.warStartYear = state.year;
  rel.warScoreA = 0;
  rel.treatyAgeSeasons = 0;
  rel.recentGrievance = Math.min(90, rel.recentGrievance + 36);
  rel.trustMemory = Math.max(-95, rel.trustMemory - 28);
  rel.lastActionNote = `War declared (${reason})`;

  if (betrayal > 0) {
    attacker.trustworthiness = Math.max(0, attacker.trustworthiness - betrayal);
    attacker.chivalry = Math.max(0, attacker.chivalry - 14);
    attacker.dread = Math.min(100, attacker.dread + 14);
    addChronicle(state, 'betrayal', `${attacker.shortName} Breaks Sacred Oath`, `${attacker.rulerName} betrayed ${defender.name} (-${betrayal} Credibility). All European courts take warning.`, [attackerId, defenderId]);
  } else {
    addChronicle(state, 'war', `${attacker.shortName} Declares War on ${defender.shortName}`, `${attacker.rulerName} opens hostilities (${reason}).`, [attackerId, defenderId]);
  }

  for (const other of Object.values(state.factions)) {
    if (other.id === 'rebels' || other.isEliminated || other.id === attackerId || other.id === defenderId) continue;
    const ar = getRelation(state, other.id, defenderId);
    const guaranteed = ar?.guaranteeBy === other.id;
    if ((guaranteed || ar?.status === 'defensive_ally' || ar?.status === 'military_ally' || other.vassalOf === defenderId) && !isAtWar(state, other.id, attackerId)) {
      declareWarDirect(
        state,
        other.id,
        attackerId,
        guaranteed ? `defending independence of ${defender.shortName}` : `honoring pact with ${defender.shortName}`
      );
    }
  }
}

export function executeDeal(state: GameState, deal: DiplomaticDeal, bypassEval = false): { accepted: boolean; message: string } {
  const from = state.factions[deal.fromId];
  const to = state.factions[deal.toId];
  const rel = getRelation(state, deal.fromId, deal.toId);
  if (!rel) return { accepted: false, message: 'No diplomatic channel.' };

  const ev = evaluateDeal(state, deal);
  let accepted = bypassEval || ev.verdict === 'accept';

  if (!accepted && deal.isUltimatum) {
    from.trustworthiness = Math.max(0, from.trustworthiness - 10);
    from.dread = Math.min(100, from.dread + 12);
    from.chivalry = Math.max(0, from.chivalry - 8);
    if (Math.random() * 100 < ev.ultimatumSuccessChance) {
      accepted = true;
    } else {
      rel.recentGrievance += 30;
      declareWarDirect(state, deal.toId, deal.fromId, 'defied ultimatum');
      return { accepted: false, message: `${to.rulerName} defied your ultimatum! War erupts.` };
    }
  }

  if (!accepted) return { accepted: false, message: `${to.rulerName} rejected the compact.` };

  const gSend = Math.min(from.gold, Math.max(0, deal.offerGold));
  const gTake = Math.min(to.gold, Math.max(0, deal.demandGold));
  from.gold += gTake - gSend;
  to.gold += gSend - gTake;
  const fSend = Math.min(from.food, Math.max(0, deal.offerFood));
  const fTake = Math.min(to.food, Math.max(0, deal.demandFood));
  from.food += fTake - fSend;
  to.food += fSend - fTake;

  if (deal.offerTribute > 0) {
    rel.tributeFrom = deal.fromId; rel.tributeAmount = deal.offerTribute; rel.tributeRemaining = deal.tributeSeasons;
  } else if (deal.demandTribute > 0) {
    rel.tributeFrom = deal.toId; rel.tributeAmount = deal.demandTribute; rel.tributeRemaining = deal.tributeSeasons;
  }
  if ((deal.offerFoodPerTurn ?? 0) > 0) {
    rel.foodTributeFrom = deal.fromId; rel.foodTributeAmount = deal.offerFoodPerTurn; rel.foodTributeRemaining = deal.tributeSeasons;
  } else if ((deal.demandFoodPerTurn ?? 0) > 0) {
    rel.foodTributeFrom = deal.toId; rel.foodTributeAmount = deal.demandFoodPerTurn; rel.foodTributeRemaining = deal.tributeSeasons;
  }

  const names: string[] = [];
  for (const cl of deal.clauses) {
    switch (cl.kind) {
      case 'peace':
        rel.status = 'neutral'; rel.warStartYear = null; rel.warScoreA = 0;
        from.warExhaustion = Math.max(0, from.warExhaustion - 14);
        to.warExhaustion = Math.max(0, to.warExhaustion - 14);
        rel.trustMemory += 10;
        for (const s of state.settlements) {
          if (s.ownerId === from.id || s.ownerId === to.id) {
            const sg = state.armies.find((a) => a.id === s.siegedByArmyId);
            if (sg && ((sg.ownerId === from.id && s.ownerId === to.id) || (sg.ownerId === to.id && s.ownerId === from.id))) {
              s.siegedByArmyId = null; s.siegeProgress = 0;
            }
          }
        }
        names.push('Peace Treaty');
        break;
      case 'nap':
        if (rel.status === 'neutral' || rel.status === 'war') rel.status = 'nap';
        rel.trustMemory += 8; names.push('Non-Aggression Pact'); break;
      case 'trade':
        rel.tradeAgreement = true; rel.trustMemory += 12; names.push('Trade Charter'); break;
      case 'military_access':
        rel.militaryAccessAB = true; rel.militaryAccessBA = true; rel.trustMemory += 6; names.push('Military Access'); break;
      case 'defensive_ally':
        if (rel.status !== 'military_ally') rel.status = 'defensive_ally';
        rel.tradeAgreement = true; rel.trustMemory += 18; names.push('Defensive Alliance'); break;
      case 'military_ally':
        rel.status = 'military_ally'; rel.tradeAgreement = true; rel.militaryAccessAB = true; rel.militaryAccessBA = true;
        rel.trustMemory += 24; names.push('Military Alliance'); break;
      case 'marriage': {
        rel.marriageAlliance = true; rel.trustMemory += 28; from.chivalry = Math.min(100, from.chivalry + 6);
        if (cl.marriageCharacterId && from.family) {
          const ch = from.family.find((c) => c.id === cl.marriageCharacterId);
          if (ch) { ch.spouseName = `House of ${to.shortName}`; ch.loyalty = Math.min(10, ch.loyalty + 2); }
        }
        names.push('Royal Marriage');
        break;
      }
      case 'exchange_hostage':
        rel.hostageFrom = deal.fromId; rel.hostageSeasons = 8; rel.trustMemory += 14;
        names.push('Noble Hostage Pledge'); break;
      case 'guarantee_independence':
        rel.guaranteeBy = from.id; rel.trustMemory += 18; from.chivalry = Math.min(100, from.chivalry + 6);
        names.push(`Guaranteed ${to.shortName}`); break;
      case 'broker_peace': {
        if (cl.targetFactionId) {
          const r2 = getRelation(state, to.id, cl.targetFactionId);
          if (r2 && r2.status === 'war') {
            r2.status = 'neutral'; r2.warStartYear = null; r2.warScoreA = 0;
            r2.lastActionNote = `Peace brokered by ${from.shortName}`;
            const rival = state.factions[cl.targetFactionId];
            to.warExhaustion = Math.max(0, to.warExhaustion - 18);
            rival.warExhaustion = Math.max(0, rival.warExhaustion - 18);
            const rWithRival = getRelation(state, from.id, cl.targetFactionId);
            if (rWithRival) rWithRival.trustMemory += 16;
            rel.trustMemory += 18;
            from.trustworthiness = Math.min(100, from.trustworthiness + 6);
            from.chivalry = Math.min(100, from.chivalry + 8);
            names.push(`Peace Brokered (${to.shortName}–${rival.shortName})`);
          }
        }
        break;
      }
      case 'make_vassal':
        to.vassalOf = from.id; rel.status = 'defensive_ally'; rel.tradeAgreement = true;
        rel.militaryAccessAB = true; rel.militaryAccessBA = true; rel.warStartYear = null;
        if (from.id === state.playerFactionId) state.totalVassalsGained++;
        names.push(`${to.shortName} Vassalized`); break;
      case 'become_vassal':
        from.vassalOf = to.id; rel.status = 'defensive_ally'; names.push(`Fealty to ${to.shortName}`); break;
      case 'liberate_vassal':
        to.vassalOf = null; from.chivalry = Math.min(100, from.chivalry + 10); from.trustworthiness = Math.min(100, from.trustworthiness + 8);
        names.push(`${to.shortName} Liberated`); break;
      case 'support_independence':
        if (to.vassalOf) {
          const oldRel = getRelation(state, to.vassalOf, from.id);
          if (oldRel) oldRel.recentGrievance += 28;
          to.vassalOf = null; rel.status = 'defensive_ally'; rel.trustMemory += 28;
          names.push(`Freed ${to.shortName}`);
        }
        break;
      case 'annex_vassal':
      case 'confederate': {
        let absorbed = 0;
        for (const s of state.settlements) {
          if (s.ownerId === to.id) {
            transferSettlementPeacefully(state, s, from.id);
            absorbed++;
          }
        }
        for (const a of state.armies) {
          if (a.ownerId === to.id) {
            a.ownerId = from.id;
            for (const reg of a.regiments) reg.factionId = from.id;
          }
        }
        from.gold += Math.round(to.gold * 0.72);
        from.food += Math.round(to.food * 0.65);
        to.gold = 0; to.food = 0; to.vassalOf = null; to.isEliminated = true;
        if (from.id === state.playerFactionId) state.totalLandBought += absorbed;
        names.push(`${cl.kind === 'confederate' ? 'Unified' : 'Annexed'} ${to.name} (+${absorbed} provinces)`);
        break;
      }
      case 'form_coalition': {
        const cid = `coal_${Date.now()}`;
        state.coalitions.push({ id: cid, name: `${from.shortName}-${to.shortName} League`, leaderId: from.id, members: [from.id, to.id], targetId: findLeadingPower(state, from.id) });
        from.coalitionId = cid; to.coalitionId = cid; rel.trustMemory += 18;
        names.push('Formed Coalition'); break;
      }
      case 'join_coalition':
        if (from.coalitionId) {
          const coal = state.coalitions.find((c) => c.id === from.coalitionId);
          if (coal && !coal.members.includes(to.id)) { coal.members.push(to.id); to.coalitionId = coal.id; names.push(`Joined ${coal.name}`); }
        }
        break;
      case 'give_settlement': {
        const s = state.settlements.find((st) => st.id === cl.settlementId);
        if (s && s.ownerId === from.id) {
          transferSettlementPeacefully(state, s, to.id);
          rel.trustMemory += 22;
          names.push(`Ceded ${s.name}`);
        }
        break;
      }
      case 'demand_settlement': {
        const s = state.settlements.find((st) => st.id === cl.settlementId);
        if (s && s.ownerId === to.id) {
          transferSettlementPeacefully(state, s, from.id);
          if (from.id === state.playerFactionId) state.totalLandBought++;
          names.push(`Acquired ${s.name}`);
        }
        break;
      }
      case 'declare_war_on':
      case 'invite_war_against':
        if (cl.targetFactionId) {
          declareWarDirect(state, to.id, cl.targetFactionId, cl.kind === 'declare_war_on' ? `proxy war arranged by ${from.shortName}` : `allied call from ${from.shortName}`);
          names.push(`War vs ${state.factions[cl.targetFactionId].shortName}`);
        }
        break;
      case 'war_coord': {
        const t = state.settlements.find((st) => st.id === cl.settlementId);
        if (t) {
          for (const a of state.armies) if (a.ownerId === to.id && !a.inBattleId) a.warCoordTargetId = t.id;
          names.push(`Target: ${t.name}`);
        }
        break;
      }
    }
  }

  if (deal.fromId === state.playerFactionId || deal.toId === state.playerFactionId) {
    state.totalTreatiesSigned++;
    from.authority += 5;
  }
  if (fSend > 0) {
    const toFoodNow = getFactionFoodBalance(state, deal.toId);
    if (names.length === 0) {
      rel.trustMemory += Math.min(28, Math.round((fSend / 40) * (toFoodNow.urgency >= 1.8 ? 1.45 : 0.9)));
    }
    names.push(`Sent ${fSend} Grain`);
  }
  if (fTake > 0) names.push(`Bought ${fTake} Grain`);
  if ((deal.offerFoodPerTurn ?? 0) > 0) names.push(`Grain Tribute (${deal.offerFoodPerTurn}/s × ${deal.tributeSeasons}s)`);
  if ((deal.demandFoodPerTurn ?? 0) > 0) names.push(`Import Grain (${deal.demandFoodPerTurn}/s × ${deal.tributeSeasons}s)`);
  if (fSend > 0) {
    const toFoodNow = getFactionFoodBalance(state, deal.toId);
    if (names.length === 0) {
      rel.trustMemory += Math.min(28, Math.round((fSend / 40) * (toFoodNow.urgency >= 1.8 ? 1.45 : 0.9)));
    }
    names.push(`Sent ${fSend} Grain`);
  }
  if (fTake > 0) names.push(`Bought ${fTake} Grain`);
  if ((deal.offerFoodPerTurn ?? 0) > 0) names.push(`Grain Tribute (${deal.offerFoodPerTurn}/s × ${deal.tributeSeasons}s)`);
  if ((deal.demandFoodPerTurn ?? 0) > 0) names.push(`Import Grain (${deal.demandFoodPerTurn}/s × ${deal.tributeSeasons}s)`);
  if (deal.offerGold > 0 && names.length === 0) {
    rel.trustMemory += Math.min(24, Math.round(deal.offerGold / 45));
    names.push(`Gift (${deal.offerGold}g)`);
  }
  recalculateAttitudes(state);

  const summary = names.join(' · ') || 'Diplomatic Accord';
  addChronicle(state, 'diplomacy', `${from.shortName} & ${to.shortName}: ${summary}`, deal.isUltimatum ? `${to.rulerName} yielded to an ultimatum.` : `${from.rulerName} and ${to.rulerName} affixed the wax seal.`, [from.id, to.id]);
  return { accepted: true, message: `Sealed: ${summary}` };
}

// --- COVERT ESPIONAGE & MEDIEVAL II STATECRAFT ---
export function bribeSettlementGovernor(state: GameState, buyerId: FactionId, settlementId: string): { ok: boolean; message: string } {
  const buyer = state.factions[buyerId];
  const s = state.settlements.find((st) => st.id === settlementId);
  if (!s || s.ownerId === buyerId) return { ok: false, message: 'Select a foreign holding.' };
  if (s.isCapital) return { ok: false, message: 'Capital citadels cannot be bribed.' };
  const cost = Math.round(estimateSettlementValue(state, s, buyerId) * 26);
  if (buyer.gold < cost) return { ok: false, message: `Governor demands ${cost}g in secret silver.` };

  const oldOwner = state.factions[s.ownerId];
  buyer.gold -= cost;
  buyer.dread = Math.min(100, buyer.dread + 6);
  buyer.chivalry = Math.max(0, buyer.chivalry - 6);
  transferSettlementPeacefully(state, s, buyerId);
  s.publicOrder = 60;
  if (buyerId === state.playerFactionId) {
    state.totalBribes++;
    state.totalLandBought++;
  }
  const rel = getRelation(state, buyerId, oldOwner.id);
  if (rel) rel.recentGrievance += 32;
  addChronicle(state, 'espionage', `${s.name} Bought by Gold!`, `Agents of ${buyer.name} bribed the governor of ${s.name} (${cost}g).`, [buyerId, oldOwner.id], s.id);
  return { ok: true, message: `${s.name} surrendered quietly for ${cost}g!` };
}

export function sowDiscord(state: GameState, spyId: FactionId, a: FactionId, b: FactionId): { ok: boolean; message: string } {
  const spy = state.factions[spyId];
  const rel = getRelation(state, a, b);
  if (!rel) return { ok: false, message: 'Invalid targets.' };
  const cost = 350;
  if (spy.gold < cost) return { ok: false, message: `Requires ${cost}g to plant forged letters.` };
  spy.gold -= cost;
  rel.recentGrievance += 28;
  rel.trustMemory -= 16;
  rel.attitude = Math.max(-100, rel.attitude - 28);
  addChronicle(state, 'espionage', `Forged Letters Strain ${state.factions[a].shortName} & ${state.factions[b].shortName}`, `Unseen agents poisoned talks between both courts (-28 attitude).`, [a, b]);
  return { ok: true, message: `Relations between ${state.factions[a].shortName} and ${state.factions[b].shortName} soured (-28).` };
}

export function inciteRevolt(state: GameState, spyId: FactionId, settlementId: string): { ok: boolean; message: string } {
  const spy = state.factions[spyId];
  const s = state.settlements.find((st) => st.id === settlementId);
  if (!s || s.ownerId === spyId) return { ok: false, message: 'Select a foreign city.' };
  const cost = 420;
  if (spy.gold < cost) return { ok: false, message: `Requires ${cost}g to fund rebels.` };
  spy.gold -= cost;
  s.publicOrder = Math.max(5, s.publicOrder - 42);
  if (s.publicOrder <= 22 && !s.isCapital) {
    const old = s.ownerId;
    s.ownerId = 'rebels';
    s.garrison = [createRegiment('spear_militia', 'rebels'), createRegiment('crossbowmen', 'rebels')];
    addChronicle(state, 'espionage', `Rebellion Topples ${s.name}!`, `Insurgents expelled ${state.factions[old].shortName} from ${s.name}!`, [old], s.id);
    return { ok: true, message: `${s.name} erupted in open revolt and declared independence!` };
  }
  addChronicle(state, 'espionage', `Unrest in ${s.name}`, `Agitators destabilized public order (${Math.round(s.publicOrder)}%).`, [s.ownerId], s.id);
  return { ok: true, message: `Public order in ${s.name} dropped to ${Math.round(s.publicOrder)}%.` };
}

export function requestPapalAction(
  state: GameState,
  callerId: FactionId,
  action: 'excommunicate' | 'reconcile' | 'crusade',
  targetId: FactionId | string
): { ok: boolean; message: string } {
  const caller = state.factions[callerId];
  if (caller.religion !== 'catholic') return { ok: false, message: 'Only Catholic realms may petition Rome.' };

  if (action === 'reconcile') {
    const cost = 500;
    if (caller.gold < cost) return { ok: false, message: `Rome demands ${cost}g penance.` };
    caller.gold -= cost;
    caller.excommunicated = false;
    caller.popeFavor = Math.min(100, caller.popeFavor + 28);
    addChronicle(state, 'papacy', `${caller.shortName} Reconciled with Rome`, `Pope Gregory VII lifted sanctions upon ${caller.rulerName}.`, [callerId, 'papal'], 'rome');
    return { ok: true, message: 'Excommunication lifted and papal favor restored.' };
  }

  if (action === 'excommunicate') {
    const target = state.factions[targetId as FactionId];
    if (!target || target.religion !== 'catholic') return { ok: false, message: 'Target must be Catholic.' };
    if (caller.gold < 450 || caller.popeFavor < 55) return { ok: false, message: 'Need 450g and 55+ Papal Favor.' };
    caller.gold -= 450;
    target.excommunicated = true;
    target.popeFavor = Math.max(0, target.popeFavor - 40);
    addChronicle(state, 'papacy', `${target.name} Excommunicated!`, `At the urging of ${caller.shortName}, Rome cast out ${target.rulerName}.`, [callerId, target.id, 'papal'], target.capitalId);
    return { ok: true, message: `${target.name} is now excommunicated! Invade without dishonor.` };
  }

  // Call Crusade on Jerusalem, Antioch, Damascus, Cairo, or Granada!
  const city = state.settlements.find((s) => s.id === targetId);
  if (!city) return { ok: false, message: 'Choose a Crusade city.' };
  if (caller.gold < 600 || caller.popeFavor < 60) return { ok: false, message: 'Need 600g and 60+ Papal Favor.' };
  caller.gold -= 600;
  state.crusadeTargetId = city.id;
  for (const f of Object.values(state.factions)) {
    if (f.religion === 'catholic' && !f.isEliminated) f.chivalry = Math.min(100, f.chivalry + 8);
  }
  addChronicle(state, 'papacy', `Crusade Called for ${city.name}!`, `Rome rallies Christendom to liberate ${city.name}!`, [callerId, 'papal'], city.id);
  return { ok: true, message: `Crusade proclaimed against ${city.name}!` };
}

export function getQuickDealScore(state: GameState, fromId: FactionId, toId: FactionId, kind: DealClauseKind): number {
  const deal = createEmptyDeal(fromId, toId);
  deal.clauses.push({ id: 'qd', kind, label: kind });
  return evaluateDeal(state, deal).score;
}

export function getAvailableClauses(state: GameState, fromId: FactionId, toId: FactionId) {
  const rel = getRelation(state, fromId, toId);
  const from = state.factions[fromId];
  const to = state.factions[toId];
  if (!rel || !from || !to || from.isEliminated || to.isEliminated || toId === 'rebels') return [];

  const list: Array<{ kind: DealClauseKind; label: string; description: string; settlementId?: string; targetFactionId?: FactionId }> = [];

  if (rel.status === 'war') {
    list.push({ kind: 'peace', label: 'Peace Treaty', description: 'End open war immediately.' });
  } else {
    if (rel.status === 'neutral') list.push({ kind: 'nap', label: 'Non-Aggression Pact', description: 'Bind both realms to peace.' });
    if (!rel.tradeAgreement) list.push({ kind: 'trade', label: 'Trade Charter', description: 'Open mutual land and galley trade routes.' });
    if (!rel.militaryAccessAB) list.push({ kind: 'military_access', label: 'Military Access', description: 'Cross their borders with your armies.' });
    if (!rel.marriageAlliance) list.push({ kind: 'marriage', label: 'Royal Marriage', description: '+28 dynastic trust & chivalry.' });
    if (!rel.hostageFrom) list.push({ kind: 'exchange_hostage', label: 'Noble Hostage', description: 'Deters betrayal for 8 seasons (+trust).' });
    if (rel.guaranteeBy !== fromId) list.push({ kind: 'guarantee_independence', label: 'Guarantee Independence', description: 'Swear to defend them if attacked (+trust & chivalry).' });
    if (rel.status !== 'defensive_ally' && rel.status !== 'military_ally') list.push({ kind: 'defensive_ally', label: 'Defensive Alliance', description: 'Mutual defense against invaders.' });
    if (rel.status !== 'military_ally') list.push({ kind: 'military_ally', label: 'Military Alliance', description: 'Full war coordination & joint wars.' });
    if (!from.coalitionId && !to.coalitionId) list.push({ kind: 'form_coalition', label: 'Form Coalition', description: 'Unite against the strongest empire.' });
    else if (from.coalitionId && !to.coalitionId) list.push({ kind: 'join_coalition', label: 'Join Coalition', description: 'Expand your league against hegemony.' });
    if (!to.vassalOf && !from.vassalOf) list.push({ kind: 'confederate', label: 'Unify / Confederate', description: 'Peacefully absorb their entire realm & armies!' });
  }

  if (to.vassalOf === fromId) {
    list.push({ kind: 'annex_vassal', label: 'Annex Vassal', description: 'Absorb all castles & hosts peacefully.' });
    list.push({ kind: 'liberate_vassal', label: 'Grant Independence', description: 'Free vassal (+Chivalry & Credibility).' });
  } else if (!to.vassalOf && !from.vassalOf) {
    list.push({ kind: 'make_vassal', label: 'Demand Vassalage', description: 'Collect 25% tribute and command their armies.' });
  } else if (to.vassalOf && to.vassalOf !== fromId) {
    list.push({ kind: 'support_independence', label: 'Support Independence', description: 'Detach vassal from their overlord.' });
  }

  // Broker Peace for any wars this partner is currently fighting!
  for (const oid of Object.keys(state.factions) as FactionId[]) {
    if (oid === 'rebels' || oid === fromId || oid === toId || state.factions[oid].isEliminated) continue;
    if (isAtWar(state, toId, oid)) {
      const o = state.factions[oid];
      list.push({
        kind: 'broker_peace',
        targetFactionId: oid,
        label: `Broker Peace w/ ${o.shortName}`,
        description: `End ${to.shortName}–${o.shortName} war (+Credibility & +attitude with both).`,
      });
    }
  }

  // Rank strongest relevant third parties for Proxy Wars / Call to War
  const thirdParties = (Object.keys(state.factions) as FactionId[])
    .filter((id) => id !== 'rebels' && id !== fromId && id !== toId && !state.factions[id].isEliminated && !isAtWar(state, toId, id))
    .sort((a, b) => getFactionMilitaryPower(state, b) - getFactionMilitaryPower(state, a))
    .slice(0, 6);

  for (const oid of thirdParties) {
    const o = state.factions[oid];
    if (isAtWar(state, fromId, oid)) {
      list.push({ kind: 'invite_war_against', targetFactionId: oid, label: `Call to War vs ${o.shortName}`, description: `Invite ${to.shortName} into your war.` });
    } else {
      list.push({ kind: 'declare_war_on', targetFactionId: oid, label: `Proxy War vs ${o.shortName}`, description: `Pay ${to.shortName} to strike ${o.shortName}.` });
    }
  }

  if (isAllied(state, fromId, toId) || to.vassalOf === fromId) {
    for (const ts of state.settlements.filter((s) => isAtWar(state, fromId, s.ownerId)).slice(0, 4)) {
      list.push({ kind: 'war_coord', settlementId: ts.id, label: `Target ${ts.name}`, description: `Direct ${to.shortName}'s hosts against ${ts.name}.` });
    }
  }

  return list;
}

export function runAiDiplomacy(state: GameState) {
  const aiList = Object.values(state.factions).filter((f) => f.id !== 'rebels' && !f.isEliminated && f.id !== state.playerFactionId);
  if (aiList.length < 2) return;
  state.envoys = state.envoys.filter((e) => e.expiresAtDay > state.day);

  const actor = aiList[Math.floor(Math.random() * aiList.length)];
  const player = state.factions[state.playerFactionId];

  if (state.envoys.length < 3 && Math.random() < 0.42 && !player.isEliminated) {
    const rel = getRelation(state, actor.id, player.id);
    if (rel && !state.envoys.some((e) => e.fromId === actor.id)) {
      let proposal: PendingEnvoy | null = null;
      const actorFood = getFactionFoodBalance(state, actor.id);
      const playerFood = getFactionFoodBalance(state, player.id);
      if (rel.status === 'war' && actor.warExhaustion > 34) {
        const deal = createEmptyDeal(actor.id, player.id);
        deal.clauses.push({ id: 'p_peace', kind: 'peace', label: 'Peace Treaty' });
        deal.offerGold = Math.min(actor.gold, 360);
        proposal = {
          id: `env_${Date.now()}`, fromId: actor.id, toId: player.id, deal,
          message: `Our levies bleed across the marches. Accept peace and ${deal.offerGold}g in reparations.`,
          tone: 'urgent', createdAtDay: state.day, expiresAtDay: state.day + 45,
        };
      } else if (rel.status !== 'war' && (actorFood.status === 'famine' || actorFood.status === 'deficit') && actor.gold >= 180 && playerFood.net >= 25) {
        const reqPerTurn = Math.min(40, Math.max(10, Math.floor((playerFood.net * 0.5) / 10) * 10));
        const payGoldPerTurn = Math.min(180, Math.max(20, Math.round((reqPerTurn * actorFood.urgency * 0.95) / 10) * 10));
        const deal = createEmptyDeal(actor.id, player.id);
        deal.demandFoodPerTurn = reqPerTurn;
        deal.offerTribute = payGoldPerTurn;
        deal.tributeSeasons = 10;
        proposal = {
          id: `env_grain_${Date.now()}`, fromId: actor.id, toId: player.id, deal,
          message: `Our realms run a ${actorFood.net}/t food deficit. Supply +${reqPerTurn} Food/turn for 10 turns and we pay +${payGoldPerTurn}g/turn.`,
          tone: 'urgent', createdAtDay: state.day, expiresAtDay: state.day + 45,
        };
      } else if (rel.status !== 'war' && (playerFood.status === 'famine' || playerFood.status === 'deficit') && actorFood.net >= 20) {
        const shipPerTurn = Math.min(40, Math.max(10, Math.floor((actorFood.net * 0.5) / 10) * 10));
        const askGoldPerTurn = Math.max(20, Math.round((shipPerTurn * 1.1) / 10) * 10);
        const deal = createEmptyDeal(actor.id, player.id);
        deal.offerFoodPerTurn = shipPerTurn;
        deal.demandTribute = askGoldPerTurn;
        deal.tributeSeasons = 10;
        proposal = {
          id: `env_sellgrain_${Date.now()}`, fromId: actor.id, toId: player.id, deal,
          message: `We have surplus harvests to spare. Take +${shipPerTurn} Food/turn for 10 turns in exchange for ${askGoldPerTurn}g/turn.`,
          tone: 'friendly', createdAtDay: state.day, expiresAtDay: state.day + 45,
        };
      } else if (rel.status !== 'war' && !rel.tradeAgreement && rel.attitude >= -8) {
        const deal = createEmptyDeal(actor.id, player.id);
        deal.clauses.push({ id: 'p_trade', kind: 'trade', label: 'Trade Charter' });
        proposal = {
          id: `env_${Date.now()}`, fromId: actor.id, toId: player.id, deal,
          message: `Our merchants seek royal charter between our cities. Shall we seal a Trade Agreement?`,
          tone: 'friendly', createdAtDay: state.day, expiresAtDay: state.day + 45,
        };
      }
      if (proposal) { state.envoys.push(proposal); return; }
    }
  }

  // Autonomous AI wars / treaties across varied real rivals (not just array index 0!)
  const otherAis = aiList.filter((f) => f.id !== actor.id);
  const target = otherAis[Math.floor(Math.random() * otherAis.length)];
  if (!target) return;
  const rel = getRelation(state, actor.id, target.id);
  if (!rel) return;

  if (rel.status === 'war' && actor.warExhaustion > 52 && target.warExhaustion > 42) {
    rel.status = 'neutral'; rel.warStartYear = null;
    actor.warExhaustion = Math.max(0, actor.warExhaustion - 22);
    target.warExhaustion = Math.max(0, target.warExhaustion - 22);
    addChronicle(state, 'diplomacy', `${actor.shortName} & ${target.shortName} Sign Peace`, `Both courts agreed to cease hostilities.`, [actor.id, target.id]);
  } else if (rel.status === 'neutral' && actor.personality === 'Expansionist' && getFactionMilitaryPower(state, actor.id) > getFactionMilitaryPower(state, target.id) * 1.35 && Math.random() < 0.14) {
    declareWarDirect(state, actor.id, target.id, 'territorial claim');
  } else if (rel.status === 'neutral' && !rel.tradeAgreement && rel.attitude > 12 && Math.random() < 0.18) {
    rel.tradeAgreement = true;
    addChronicle(state, 'diplomacy', `${actor.shortName} & ${target.shortName} Trade`, `Merchants opened a new royal trade route.`, [actor.id, target.id]);
  }
}

export function buildClauseObject(kind: DealClauseKind, label: string, settlementId?: string, targetFactionId?: FactionId, marriageCharacterId?: string): DealClause {
  return { id: `cl_${kind}_${settlementId || ''}_${targetFactionId || ''}`, kind, label, settlementId, targetFactionId, marriageCharacterId };
}

export type QuickDealFilter = 'trade' | 'buy_grain' | 'sell_grain' | 'buy_city' | 'vassal' | 'confederate' | 'peace' | 'ally' | 'coalition';

export interface QuickDealOffer {
  id: string;
  partnerId: FactionId;
  label: string;
  sublabel: string;
  deal: DiplomaticDeal;
  score: number;
  balancedDeal: DiplomaticDeal | null;
  valueHint: string;
}

/** Total War: Three Kingdoms signature Quick Deal Finder — scan ALL realms & cities instantly! */
export function getQuickDeals(state: GameState, fromId: FactionId, filter: QuickDealFilter): QuickDealOffer[] {
  const offers: QuickDealOffer[] = [];
  const partners = (Object.keys(state.factions) as FactionId[]).filter(
    (id) => id !== 'rebels' && id !== fromId && !state.factions[id].isEliminated
  );

  for (const pid of partners) {
    const p = state.factions[pid];
    const rel = getRelation(state, fromId, pid);
    if (!rel) continue;

    if (filter === 'trade' && rel.status !== 'war' && !rel.tradeAgreement) {
      const d = createEmptyDeal(fromId, pid);
      d.clauses.push(buildClauseObject('trade', 'Trade Charter'));
      const ev = evaluateDeal(state, d);
      const bal = ev.score >= 0 ? d : makeDealWork(state, d);
      offers.push({
        id: `qd_tr_${pid}`,
        partnerId: pid,
        label: p.name,
        sublabel: `${p.personality} · Attitude ${rel.attitude >= 0 ? '+' : ''}${rel.attitude}`,
        deal: d,
        score: ev.score,
        balancedDeal: bal,
        valueHint: `+${estimateTradeValue(state, fromId, pid)}g/turn`,
      });
    } else if (filter === 'buy_grain' && rel.status !== 'war') {
      const pFood = getFactionFoodBalance(state, pid);
      if (pFood.net < 15) continue;
      const buyPerTurn = Math.min(50, Math.max(10, Math.floor((pFood.net * 0.5) / 10) * 10));
      const d = createEmptyDeal(fromId, pid);
      d.demandFoodPerTurn = buyPerTurn;
      d.tributeSeasons = 10;
      const ev = evaluateDeal(state, d);
      const bal = makeDealWork(state, d);
      offers.push({
        id: `qd_bg_${pid}`,
        partnerId: pid,
        label: `${p.name} (+${buyPerTurn} Food/t)`,
        sublabel: `10-turn trade · Balance ${pFood.net >= 0 ? '+' : ''}${pFood.net}/t (${pFood.statusLabel})`,
        deal: d,
        score: ev.score + (pFood.net >= 38 ? 8 : 0),
        balancedDeal: bal,
        valueHint: bal ? (bal.offerTribute ? `Pay ${bal.offerTribute}g/t` : `Pay ${bal.offerGold}g`) : 'Needs more gold',
      });
    } else if (filter === 'sell_grain' && rel.status !== 'war') {
      const myFood = getFactionFoodBalance(state, fromId);
      const pFood = getFactionFoodBalance(state, pid);
      if (pFood.status === 'abundant' || myFood.net < 10) continue;
      const sellPerTurn = Math.min(50, Math.max(10, Math.floor((myFood.net * 0.5) / 10) * 10));
      const askPerTurn = Math.max(10, Math.round((sellPerTurn * pFood.urgency * 0.9) / 10) * 10);
      const d = createEmptyDeal(fromId, pid);
      d.offerFoodPerTurn = sellPerTurn;
      d.demandTribute = askPerTurn;
      d.tributeSeasons = 10;
      const ev = evaluateDeal(state, d);
      let finalDeal: DiplomaticDeal | null = d;
      if (ev.score < 0) {
        const trimmedAsk = Math.max(10, Math.floor((askPerTurn + (ev.score * 24) / 10) / 10) * 10);
        const trimmed = { ...d, demandTribute: trimmedAsk };
        finalDeal = evaluateDeal(state, trimmed).score >= 0 ? trimmed : null;
      }
      offers.push({
        id: `qd_sg_${pid}`,
        partnerId: pid,
        label: `${p.name} (Send ${sellPerTurn}/t)`,
        sublabel: `10-turn trade · Balance ${pFood.net >= 0 ? '+' : ''}${pFood.net}/t (${pFood.statusLabel})`,
        deal: d,
        score: ev.score + (pFood.status === 'famine' ? 20 : pFood.status === 'deficit' ? 12 : 0),
        balancedDeal: finalDeal,
        valueHint: finalDeal ? `Earn +${finalDeal.demandTribute}g/t` : `Low appetite (${pFood.statusLabel})`,
      });
    } else if (filter === 'peace' && rel.status === 'war') {
      const d = createEmptyDeal(fromId, pid);
      d.clauses.push(buildClauseObject('peace', 'Peace Treaty'));
      const ev = evaluateDeal(state, d);
      offers.push({
        id: `qd_pe_${pid}`,
        partnerId: pid,
        label: p.name,
        sublabel: `War Exhaustion ${p.warExhaustion}%`,
        deal: d,
        score: ev.score,
        balancedDeal: ev.score >= 0 ? d : makeDealWork(state, d),
        valueHint: ev.score >= 0 ? 'Ready!' : `Need ${Math.abs(Math.round(ev.score))}`,
      });
    } else if (filter === 'ally' && rel.status !== 'war' && rel.status !== 'military_ally') {
      const kind: DealClauseKind = rel.status === 'defensive_ally' ? 'military_ally' : 'defensive_ally';
      const d = createEmptyDeal(fromId, pid);
      d.clauses.push(buildClauseObject(kind, kind === 'military_ally' ? 'Military Alliance' : 'Defensive Alliance'));
      const ev = evaluateDeal(state, d);
      offers.push({
        id: `qd_al_${pid}`,
        partnerId: pid,
        label: p.name,
        sublabel: `Power ${getFactionMilitaryPower(state, pid)} · ${p.religion}`,
        deal: d,
        score: ev.score,
        balancedDeal: ev.score >= 0 ? d : makeDealWork(state, d),
        valueHint: kind === 'military_ally' ? 'Military' : 'Defensive',
      });
    } else if (filter === 'coalition' && rel.status !== 'war' && !p.coalitionId) {
      const from = state.factions[fromId];
      const kind: DealClauseKind = from.coalitionId ? 'join_coalition' : 'form_coalition';
      const d = createEmptyDeal(fromId, pid);
      d.clauses.push(buildClauseObject(kind, kind === 'form_coalition' ? 'Form Coalition' : 'Join Coalition'));
      const ev = evaluateDeal(state, d);
      offers.push({
        id: `qd_co_${pid}`,
        partnerId: pid,
        label: p.name,
        sublabel: `Attitude ${rel.attitude >= 0 ? '+' : ''}${rel.attitude}`,
        deal: d,
        score: ev.score,
        balancedDeal: ev.score >= 0 ? d : makeDealWork(state, d),
        valueHint: kind === 'form_coalition' ? 'New League' : 'Invite',
      });
    } else if (filter === 'vassal' && !p.vassalOf && !state.factions[fromId].vassalOf) {
      const d = createEmptyDeal(fromId, pid);
      d.clauses.push(buildClauseObject('make_vassal', 'Demand Vassalage'));
      const ev = evaluateDeal(state, d);
      offers.push({
        id: `qd_va_${pid}`,
        partnerId: pid,
        label: p.name,
        sublabel: `${getFactionSettlements(state, pid).length} cities · Power ${getFactionMilitaryPower(state, pid)}`,
        deal: d,
        score: ev.score,
        balancedDeal: ev.score >= 0 ? d : makeDealWork(state, d),
        valueHint: ev.score >= 0 ? 'Willing!' : `${Math.round(ev.ultimatumSuccessChance)}% Coerce`,
      });
    } else if (filter === 'confederate' && (p.vassalOf === fromId || (!p.vassalOf && !state.factions[fromId].vassalOf && rel.status !== 'war'))) {
      const kind: DealClauseKind = p.vassalOf === fromId ? 'annex_vassal' : 'confederate';
      const d = createEmptyDeal(fromId, pid);
      d.clauses.push(buildClauseObject(kind, kind === 'annex_vassal' ? 'Annex Vassal' : 'Unify / Confederate'));
      const ev = evaluateDeal(state, d);
      const cnt = getFactionSettlements(state, pid).length;
      offers.push({
        id: `qd_cf_${pid}`,
        partnerId: pid,
        label: `${p.name} (+${cnt})`,
        sublabel: `${p.vassalOf === fromId ? 'Vassal' : p.culture === state.factions[fromId].culture ? 'Same Culture' : p.religion}`,
        deal: d,
        score: ev.score,
        balancedDeal: ev.score >= 0 ? d : makeDealWork(state, d),
        valueHint: `+${cnt} Provinces`,
      });
    } else if (filter === 'buy_city') {
      const theirCities = getFactionSettlements(state, pid);
      if (theirCities.length <= 1) continue;
      for (const s of theirCities) {
        if (s.isCapital) continue;
        const d = createEmptyDeal(fromId, pid);
        d.clauses.push(buildClauseObject('demand_settlement', `Demand ${s.name}`, s.id));
        const ev = evaluateDeal(state, d);
        const bal = ev.score >= 0 ? d : makeDealWork(state, d);
        const isBorder = s.neighbors.some((nid) => state.settlements.find((ns) => ns.id === nid)?.ownerId === fromId);
        offers.push({
          id: `qd_ct_${s.id}`,
          partnerId: pid,
          label: s.name,
          sublabel: `${p.shortName} · Tier ${s.tier}${isBorder ? ' · Border!' : ''}`,
          deal: d,
          score: ev.score + (isBorder ? 1 : 0),
          balancedDeal: bal,
          valueHint: bal ? `${bal.offerGold}g${bal.offerFood ? ` + ${bal.offerFood}f` : ''}${bal.offerTribute ? ` + ${bal.offerTribute}/s` : ''}` : `Value ${Math.round(estimateSettlementValue(state, s, pid) * 1.2)}`,
        });
      }
    }
  }

  return offers.sort((a, b) => {
    const aCan = a.balancedDeal ? 1 : 0;
    const bCan = b.balancedDeal ? 1 : 0;
    if (aCan !== bCan) return bCan - aCan;
    return b.score - a.score;
  }).slice(0, filter === 'buy_city' ? 24 : 18);
}

/** Calculate the cheapest peaceful Gold/Food deal for a single foreign city. */
export function buildCityBuyDeal(state: GameState, fromId: FactionId, toId: FactionId, settlementId: string): DiplomaticDeal | null {
  const s = state.settlements.find((st) => st.id === settlementId);
  if (!s) return null;
  const d = createEmptyDeal(fromId, toId);
  d.clauses.push(buildClauseObject('demand_settlement', `Demand ${s.name}`, s.id));
  return evaluateDeal(state, d).score >= 0 ? d : makeDealWork(state, d);
}

/** Exact estimated florins/turn profit for signing a Trade Charter between two realms. */
export function estimateTradeValue(state: GameState, aId: FactionId, bId: FactionId): number {
  const aCities = state.settlements.filter((s) => s.ownerId === aId);
  const bCities = state.settlements.filter((s) => s.ownerId === bId);
  const aPorts = aCities.filter((s) => s.hasPort).length;
  const bPorts = bCities.filter((s) => s.hasPort).length;
  const base = Math.min(aCities.length, bCities.length) * 32 + (aPorts > 0 && bPorts > 0 ? 75 + Math.min(aPorts, bPorts) * 28 : 20);
  const merchantBonus = state.factions[aId]?.personality === 'Mercantile' || state.factions[bId]?.personality === 'Mercantile' ? 1.25 : 1.0;
  return Math.round(base * merchantBonus);
}

/** Concise actionable diplomacy strategy hint tailored to a monarch's personality. */
export function getPersonalityHint(personality: string): string {
  switch (personality) {
    case 'Mercantile':
      return 'Values florins, Trade Charters & sea-port access above military threats.';
    case 'Expansionist':
      return 'Respects raw army power. Form Defensive Coalitions or trigger Proxy Wars.';
    case 'Honorable':
      return 'Rewards high Credibility & Chivalry. Betrayals leave lasting grievances.';
    case 'Scheming':
      return 'Susceptible to gold bribes & leverage, but may break weak pacts.';
    case 'Zealous':
      return 'Strongly swayed by shared religion, Papal favor & holy war targets.';
    case 'Defensive':
      return 'Prefers Non-Aggression Pacts, Royal Marriages & mutual defense guarantees.';
    default:
      return 'Weighs treasury balance, military strength & shared rivals.';
  }
}

/** Covert Op: Hire an assassin to eliminate the target realm's field general, shaking morale & authority. */
export function assassinateGeneral(
  state: GameState,
  fromId: FactionId,
  targetId: FactionId
): { ok: boolean; message: string } {
  const from = state.factions[fromId];
  const target = state.factions[targetId];
  const cost = 450;
  if (!from || !target || from.gold < cost) {
    return { ok: false, message: `Requires ${cost}g to dispatch a royal assassin.` };
  }
  const army = state.armies.find((a) => a.ownerId === targetId);
  if (!army) return { ok: false, message: `${target.shortName} has no field general exposed.` };

  from.gold -= cost;
  const chance = 0.46 + (from.dread > 50 ? 0.14 : 0) + (from.personality === 'Scheming' ? 0.12 : 0);
  if (Math.random() <= chance) {
    const slain = army.generalName;
    army.generalName = 'Interim Captain';
    for (const r of army.regiments) {
      r.morale = Math.max(15, r.morale - 22);
    }
    target.authority = Math.max(0, target.authority - 25);
    addChronicle(state, 'espionage', `${slain} Assassinated`, `A hooded blade struck down ${target.shortName}'s commander.`, [fromId, targetId]);
    return { ok: true, message: `Success! ${slain} assassinated — ${army.name} morale shattered.` };
  }
  const rel = getRelation(state, fromId, targetId);
  if (rel) {
    rel.attitude = Math.max(-100, rel.attitude - 28);
    rel.recentGrievance += 24;
  }
  from.trustworthiness = Math.max(0, from.trustworthiness - 12);
  addChronicle(state, 'betrayal', `Assassin Caught in ${target.shortName}`, `${from.shortName}'s plot was uncovered at court.`, [fromId, targetId]);
  return { ok: false, message: `Plot foiled! Agent captured (-28 attitude, -12 credibility).` };
}

/** Covert Op: Sabotage enemy settlement walls, granaries, and public order before a siege. */
export function sabotageSettlement(
  state: GameState,
  fromId: FactionId,
  settlementId: string
): { ok: boolean; message: string } {
  const from = state.factions[fromId];
  const s = state.settlements.find((st) => st.id === settlementId);
  const cost = 350;
  if (!from || !s || s.ownerId === fromId) return { ok: false, message: 'Invalid sabotage target.' };
  if (from.gold < cost) return { ok: false, message: `Requires ${cost}g to fund saboteurs.` };

  from.gold -= cost;
  s.fortHp = Math.max(150, Math.round(s.fortHp * 0.55));
  s.publicOrder = Math.max(15, s.publicOrder - 28);
  for (const g of s.garrison) {
    g.men = Math.max(10, Math.round(g.men * 0.78));
  }
  const rel = getRelation(state, fromId, s.ownerId);
  if (rel) {
    rel.attitude = Math.max(-100, rel.attitude - 16);
    rel.lastActionNote = `Sabotage struck ${s.name}.`;
  }
  addChronicle(state, 'espionage', `Sabotage at ${s.name}`, `Walls breached and granaries burned inside ${s.name}.`, [fromId, s.ownerId]);
  return { ok: true, message: `${s.name} sabotaged: walls -45%, order -28, garrison weakened!` };
}

/** Covert Op (Three Kingdoms Grand Manipulation!): Bribe an enemy field army to defect to your banner! */
export function bribeArmyToDefect(
  state: GameState,
  fromId: FactionId,
  targetId: FactionId
): { ok: boolean; message: string } {
  const from = state.factions[fromId];
  const target = state.factions[targetId];
  const army = state.armies.find((a) => a.ownerId === targetId && a.regiments.length > 0);
  if (!from || !target || !army) {
    return { ok: false, message: `${target?.shortName ?? 'Target'} has no mercenary host to sway.` };
  }
  const cost = 900 + army.regiments.length * 160;
  if (from.gold < cost) {
    return { ok: false, message: `Requires ${cost.toLocaleString()}g to buy ${army.generalName}'s loyalty.` };
  }
  from.gold -= cost;
  army.ownerId = fromId;
  army.name = `${from.shortName} Defectors`;
  army.settlementId = null;
  for (const r of army.regiments) {
    r.factionId = fromId;
  }
  const rel = getRelation(state, fromId, targetId);
  if (rel) {
    rel.attitude = Math.max(-100, rel.attitude - 40);
    rel.recentGrievance += 35;
  }
  state.totalBribes += 1;
  addChronicle(state, 'espionage', `${army.generalName} Defects!`, `Gold bought the loyalty of an entire ${target.shortName} army.`, [fromId, targetId]);
  return { ok: true, message: `Masterstroke! ${army.generalName} and ${army.regiments.length} regiments defected to ${from.shortName}!` };
}
