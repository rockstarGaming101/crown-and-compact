import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { createInitialGameState, createRegiment, generateWorldMap } from '../src/game/worldData';
import {
  getFactionFoodBalance,
  getSettlementFoodConsumption,
  getSettlementFoodOutput,
} from '../src/game/foodEconomy';
import {
  createEmptyDeal,
  declareWarDirect,
  evaluateDeal,
  executeDeal,
  getAttitudeBreakdown,
  getRelation,
  makeDealWork,
  requestPapalAction,
} from '../src/game/diplomacyEngine';
import {
  endPlayerTurn,
  finalizeBuildingUpgrade,
  getArmyMaxMp,
  getFactionEconomyRates,
  GRANARY_CAP,
  marchOutGarrison,
  MAX_ARMY_REGIMENTS,
  recruitGeneral,
  spawnTrainedUnit,
  upgradeSettlementBuilding,
} from '../src/game/simulation';
import {
  advanceEventQueue,
  castPapalVote,
  checkHistoricalEvents,
  ensurePapacyState,
  enqueueEvent,
  getPreferati,
  joinCrusadeWithArmy,
  leaveCrusadeWithArmy,
  proclaimCrusade,
  resolveCrusadeCapture,
  stepPapacyAndCrusadeTurn,
  triggerPapalConclave,
} from '../src/game/papacyAndEvents';
import {
  CAMPAIGN_END_YEAR,
  CAMPAIGN_START_YEAR,
  getVictoryProgress,
  LONG_CAMPAIGN_TURN_LIMIT,
  SHORT_CAMPAIGN_TURN_LIMIT,
  YEARS_PER_TURN,
} from '../src/game/medieval2Data';
import {
  assignSquad,
  createTacticalBattle,
  issueOrderChargeNearest,
  issueOrderStop,
  recallSquad,
  stepTacticalBattle,
  toggleRunMode,
} from '../src/game/battleEngine';
import { buildCommanderSpeech } from '../src/game/commanderSpeech';

function freshState(faction: 'england' | 'france' | 'hre' | 'spain' | 'egypt' = 'england') {
  return createInitialGameState(faction, 'long');
}

describe('World Map & Data Integrity', () => {
  it('generates valid terrain tiles and all settlements sit on land with valid owners and neighbors', () => {
    const state = freshState();
    const tiles = generateWorldMap(state.settlements);
    const mapH = tiles.length;
    const mapW = tiles[0].length;
    assert.ok(mapW > 20 && mapH > 20, 'world map should have non-trivial dimensions');

    const ids = new Set<string>();
    for (const s of state.settlements) {
      assert.equal(ids.has(s.id), false, `duplicate settlement id: ${s.id}`);
      ids.add(s.id);
      assert.ok(state.factions[s.ownerId], `invalid owner ${s.ownerId} for ${s.name}`);

      const col = Math.max(0, Math.min(mapW - 1, Math.round(s.x)));
      const row = Math.max(0, Math.min(mapH - 1, Math.round(s.y)));
      const tile = tiles[row][col];
      assert.ok(
        tile.terrain !== 'deep_water' && tile.terrain !== 'water',
        `settlement ${s.name} at (${s.x},${s.y}) is on ${tile.terrain} instead of land`
      );
    }

    for (const s of state.settlements) {
      for (const nid of s.neighbors) {
        assert.ok(ids.has(nid), `settlement ${s.name} references unknown neighbor ${nid}`);
      }
    }

    for (const f of Object.values(state.factions)) {
      if (f.id === 'rebels') continue;
      assert.ok(ids.has(f.capitalId), `faction ${f.id} capital ${f.capitalId} missing`);
    }
  });
});

describe('Three Kingdoms-style Food Economy (tuned for Medieval II)', () => {
  it('computes settlement output with gentle winter dip, siege halt, farm bonus, and grain specialty', () => {
    const state = freshState();
    const s = state.settlements.find((st) => st.ownerId === 'england')!;
    s.siegedByArmyId = null;
    s.buildings.farms = 1;
    s.specialty = 'timber';
    const summer = getSettlementFoodOutput(s, 'Summer');
    const winter = getSettlementFoodOutput(s, 'Winter');
    assert.ok(summer > 0);
    assert.ok(winter < summer, 'winter should gently reduce output');
    assert.ok(winter >= Math.floor(summer * 0.8), 'winter dip should remain gentle for Medieval II');

    s.buildings.farms = 3;
    const upgraded = getSettlementFoodOutput(s, 'Summer');
    assert.ok(upgraded > summer, 'upgrading farms must increase food output');

    s.specialty = 'grain';
    const grainBoost = getSettlementFoodOutput(s, 'Summer');
    assert.ok(grainBoost > upgraded, 'grain specialty must boost food output');

    s.siegedByArmyId = 'enemy_army';
    assert.equal(getSettlementFoodOutput(s, 'Summer'), 0, 'besieged settlement yields 0 food');
  });

  it('computes consumption, net balance, urgency, and famine status cleanly', () => {
    const state = freshState();
    const s = state.settlements.find((st) => st.ownerId === 'england')!;
    const use = getSettlementFoodConsumption(s);
    assert.ok(use > 0);

    // Force surplus with Lv.3 farms and full granary
    for (const st of state.settlements) {
      if (st.ownerId === 'england') st.buildings.farms = 3;
    }
    state.factions.england.food = GRANARY_CAP;
    const rich = getFactionFoodBalance(state, 'england');
    assert.ok(rich.net > 0);
    assert.ok(rich.status === 'abundant' || rich.status === 'surplus');

    // Force famine with empty granary and high consumption
    for (const st of state.settlements) {
      if (st.ownerId === 'england') {
        st.buildings.farms = 0;
        st.population = 18000;
        st.tier = 4;
      }
    }
    state.factions.england.food = 0;
    const starved = getFactionFoodBalance(state, 'england');
    assert.ok(starved.net < 0);
    assert.equal(starved.status, 'famine');
    assert.ok(starved.urgency > rich.urgency, 'famine urgency must exceed surplus urgency');
  });
});

describe('Diplomacy & Food Trade Leverage', () => {
  it('rewards active Food Trade Partners with attitude bonus and clears tribute on war', () => {
    const state = freshState();
    const rel = getRelation(state, 'england', 'france')!;
    rel.status = 'neutral';
    rel.foodTributeFrom = 'england';
    rel.foodTributeAmount = 40;
    rel.foodTributeRemaining = 10;

    const breakdown = getAttitudeBreakdown(state, 'england', 'france');
    const foodFactor = breakdown.find((f) => f.label.includes('Food'));
    assert.ok(foodFactor && foodFactor.value >= 10, 'active food trade must add positive attitude factor');

    declareWarDirect(state, 'england', 'france', 'test');
    assert.equal(rel.status, 'war');
    assert.equal(rel.foodTributeFrom, null);
    assert.equal(rel.foodTributeAmount, 0);
    assert.equal(rel.foodTributeRemaining, 0);
  });

  it('makeDealWork uses 10-turn Food-per-turn leverage for deficit/famine realms before exhausting gold', () => {
    const state = freshState('france');
    // Make France flush with food surplus
    for (const s of state.settlements) {
      if (s.ownerId === 'france') s.buildings.farms = 3;
    }
    state.factions.france.food = GRANARY_CAP;
    state.factions.france.gold = 4000;

    // Make England starving / deficit
    for (const s of state.settlements) {
      if (s.ownerId === 'england') {
        s.buildings.farms = 0;
        stSetTier4(s);
      }
    }
    state.factions.england.food = 0;

    const relFE = getRelation(state, 'france', 'england')!;
    relFE.attitude = -15;
    relFE.status = 'neutral';
    const deal = createEmptyDeal('france', 'england');
    deal.tributeSeasons = 10;
    deal.clauses.push({ id: 'c1', kind: 'defensive_ally', label: 'Defensive Pact' });
    assert.ok(evaluateDeal(state, deal).score < 0, 'baseline defensive pact should need leverage');
    const worked = makeDealWork(state, deal);
    assert.ok(worked, 'makeDealWork should find an acceptable deal');
    assert.ok(evaluateDeal(state, worked).score >= 0, 'worked deal must be accepted');
    assert.ok((worked.offerFoodPerTurn ?? 0) > 0, 'hungry realm deal should leverage Food-per-turn first');
  });

  it('executeDeal establishes 10-turn food tribute accurately', () => {
    const state = freshState('england');
    for (const s of state.settlements) {
      if (s.ownerId === 'england') s.buildings.farms = 3;
    }
    state.factions.england.food = GRANARY_CAP;
    const rel = getRelation(state, 'england', 'spain')!;
    rel.status = 'neutral';
    const deal = createEmptyDeal('england', 'spain');
    deal.offerFoodPerTurn = 30;
    deal.tributeSeasons = 10;
    deal.clauses.push({ id: 'c1', kind: 'trade', label: 'Trade Charter' });
    const res = executeDeal(state, deal, true);
    assert.equal(res.accepted, true);
    assert.equal(rel.foodTributeFrom, 'england');
    assert.equal(rel.foodTributeAmount, 30);
    assert.equal(rel.foodTributeRemaining, 10);
  });
});

function stSetTier4(s: { tier: number; population: number }) {
  s.tier = 4;
  s.population = 18000;
}

describe('Settlement Queues, Garrison March, Commander Recruit & Turn Loop', () => {
  it('finalizeBuildingUpgrade updates walls, abbey order, and city tiers', () => {
    const state = freshState();
    const s = state.settlements.find((st) => st.ownerId === 'england')!;
    const origMaxFort = s.maxFortHp;
    finalizeBuildingUpgrade(s, 'walls', s.buildings.walls + 1);
    assert.equal(s.maxFortHp, origMaxFort + 460);

    s.publicOrder = 60;
    finalizeBuildingUpgrade(s, 'abbey', s.buildings.abbey + 1);
    assert.equal(s.publicOrder, 68);

    finalizeBuildingUpgrade(s, 'farms', 3);
    finalizeBuildingUpgrade(s, 'market', 3);
    finalizeBuildingUpgrade(s, 'barracks', 3);
    finalizeBuildingUpgrade(s, 'abbey', 3);
    assert.equal(s.tier, 4, 'total building levels >= 12 must upgrade settlement to tier 4');
  });

  it('spawnTrainedUnit respects MAX_ARMY_REGIMENTS and creates a field host when needed', () => {
    const state = freshState();
    const s = state.settlements.find((st) => st.ownerId === 'england')!;
    // Remove existing player armies at s to test fresh creation
    state.armies = state.armies.filter((a) => a.settlementId !== s.id);
    for (let i = 0; i < MAX_ARMY_REGIMENTS + 2; i++) {
      spawnTrainedUnit(state, s, 'spear_militia');
    }
    const hosts = state.armies.filter((a) => a.settlementId === s.id && a.ownerId === 'england');
    assert.equal(hosts.length, 2, 'overflow beyond MAX_ARMY_REGIMENTS should spawn second host');
    assert.equal(hosts[0].regiments.length, MAX_ARMY_REGIMENTS);
    assert.equal(hosts[1].regiments.length, 2);
  });

  it('marchOutGarrison moves garrison regiments into a field army leaving 1 watch', () => {
    const state = freshState();
    const s = state.settlements.find((st) => st.ownerId === 'england')!;
    s.siegedByArmyId = null;
    s.garrison = [
      createRegiment('spear_militia', 'england'),
      createRegiment('crossbowmen', 'england'),
      createRegiment('armored_sergeants', 'england'),
    ];
    const res = marchOutGarrison(state, s.id, true);
    assert.equal(res.ok, true);
    assert.ok(res.armyId);
    assert.equal(s.garrison.length, 1, 'should leave 1 watch regiment behind');
    const army = state.armies.find((a) => a.id === res.armyId);
    assert.ok(army && army.regiments.length >= 2);
  });

  it('recruitGeneral knights a commander, charges 350g, and attaches or raises bodyguard host', () => {
    const state = freshState();
    const s = state.settlements.find((st) => st.ownerId === 'england')!;
    const beforeGold = state.factions.england.gold;
    const res = recruitGeneral(state, 'england', s.id, { attachToArmy: true, raiseBodyguardIfNone: true });
    assert.equal(res.ok, true);
    assert.equal(state.factions.england.gold, beforeGold - 350);
    assert.ok(res.character && res.armyId);
  });

  it('endPlayerTurn advances Medieval II clock by 2 yrs, alternates season, and clamps granary', () => {
    const state = freshState();
    state.factions.england.food = GRANARY_CAP + 500;
    const startYear = state.year;
    const startSeason = state.season;
    const res = endPlayerTurn(state);
    assert.ok(Array.isArray(res.summary));
    assert.equal(state.year, startYear + YEARS_PER_TURN);
    assert.notEqual(state.season, startSeason);
    assert.ok(state.factions.england.food <= GRANARY_CAP, 'granary must be clamped to GRANARY_CAP');
    assert.ok(state.factions.england.food >= 0, 'granary must never go negative');
  });

  it('upgradeSettlementBuilding queues construction cleanly', () => {
    const state = freshState();
    const s = state.settlements.find((st) => st.ownerId === 'england')!;
    state.factions.england.gold = 5000;
    s.constructionQueue = [];
    const r = upgradeSettlementBuilding(state, s.id, 'farms');
    assert.equal(r.ok, true);
    assert.equal(s.constructionQueue.length, 1);
  });
});

describe('Medieval II Campaign Victory Conditions', () => {
  it('matches exact 1080→1530 AD (225 turn) duration for short and long campaigns', () => {
    assert.equal(CAMPAIGN_START_YEAR, 1080);
    assert.equal(CAMPAIGN_END_YEAR, 1530);
    assert.equal(YEARS_PER_TURN, 2);
    assert.equal(SHORT_CAMPAIGN_TURN_LIMIT, 225);
    assert.equal(LONG_CAMPAIGN_TURN_LIMIT, 225);

    const sLong = createInitialGameState('england', 'long');
    const pLong = getVictoryProgress(sLong, 'england');
    assert.equal(pLong.targetRegions, 45);
    assert.ok(pLong.missingCities.includes('Jerusalem'));

    const sShort = createInitialGameState('england', 'short');
    const pShort = getVictoryProgress(sShort, 'england');
    assert.equal(pShort.targetRegions, 15);
    assert.ok(pShort.remainingRivals.includes('Scotland'));
    assert.ok(pShort.remainingRivals.includes('France'));
  });
});

describe('Papacy, College of Cardinals, Conclave, Crusades & Historical Events', () => {
  it('initializes 12 cardinals and exactly 3 Preferati', () => {
    const state = freshState();
    const papacy = ensurePapacyState(state);
    assert.equal(papacy.cardinals.length, 12);
    assert.equal(papacy.cardinals.filter((c) => c.isPreferati).length, 3);
    assert.equal(getPreferati(state).length, 3);
  });

  it('proclaims a Crusade, allows 4+ reg army to Take the Cross (+40% MP, free upkeep, zealots), and resolves capture', () => {
    const state = freshState('england');
    state.factions.england.gold = 3000;
    state.factions.england.popeFavor = 80;
    const jer = state.settlements.find((s) => s.id === 'jerusalem')!;
    assert.notEqual(state.factions[jer.ownerId].religion, 'catholic');

    const call = proclaimCrusade(state, 'england', 'jerusalem');
    assert.equal(call.ok, true);
    assert.equal(state.crusadeTargetId, 'jerusalem');
    assert.equal(state.crusade?.rewardGold, 2500);

    const army = state.armies.find((a) => a.ownerId === 'england')!;
    while (army.regiments.length < 4) army.regiments.push(createRegiment('spear_militia', 'england'));
    const baseMp = getArmyMaxMp(army, state.season);
    const upkeepBefore = getFactionEconomyRates(state, 'england').upkeep;
    const regsBefore = army.regiments.length;

    const join = joinCrusadeWithArmy(state, army.id);
    assert.equal(join.ok, true);
    assert.equal(army.isCrusading, true);
    assert.ok(army.regiments.length >= regsBefore, 'zealots may join army');
    assert.ok(getArmyMaxMp(army, state.season) > baseMp, 'crusading army gets +40% MP');
    const upkeepAfter = getFactionEconomyRates(state, 'england').upkeep;
    assert.ok(upkeepAfter < upkeepBefore, 'crusading army must pay zero gold upkeep');

    // Leave crusade restores penalty
    const goldBeforeWin = state.factions.england.gold;
    resolveCrusadeCapture(state, 'england', jer, army);
    assert.equal(state.crusadeTargetId, null);
    assert.equal(state.crusade, null);
    assert.equal(army.isCrusading, false);
    assert.equal(state.factions.england.gold, goldBeforeWin + 2500);
    assert.equal(state.factions.england.popeFavor, 100);

    // Leaving non-crusading army fails cleanly
    assert.equal(leaveCrusadeWithArmy(state, army.id).ok, false);
  });

  it('runs a full Papal Conclave ballot, elects a new Pope, updates rulerName, and refills 12 cardinals', () => {
    const state = freshState('england');
    const papacy = ensurePapacyState(state);
    const prevPope = papacy.currentPopeName;
    triggerPapalConclave(state, 'Test passing');
    assert.equal(papacy.pendingConclave, true);
    const pick = papacy.conclaveCandidates![0];
    const res = castPapalVote(state, pick.id);
    assert.equal(res.ok, true);
    assert.ok(res.result);
    assert.equal(papacy.pendingConclave, false);
    assert.notEqual(papacy.currentPopeName, prevPope);
    assert.equal(state.factions.papal.rulerName, papacy.currentPopeName);
    assert.equal(papacy.cardinals.length, 12, 'college must replenish back to 12 seats');
    const totalVotes = res.result!.tallies.reduce((sum, t) => sum + t.votes, 0);
    assert.ok(totalVotes >= 12, 'all 12 cardinals must cast a vote');
  });

  it('stepPapacyAndCrusadeTurn ages Pope and Cardinals and fires Papal actions safely', () => {
    const state = freshState('england');
    const papacy = ensurePapacyState(state);
    const startPopeAge = papacy.popeAge;
    const summary: string[] = [];
    stepPapacyAndCrusadeTurn(state, summary);
    assert.equal(papacy.popeAge, startPopeAge + YEARS_PER_TURN);

    state.factions.england.gold = 2000;
    state.factions.england.popeFavor = 80;
    const ex = requestPapalAction(state, 'england', 'excommunicate', 'france');
    assert.equal(ex.ok, true);
    assert.equal(state.factions.france.excommunicated, true);
  });

  it('fires authentic historical events once without duplicates and manages event queue', () => {
    const state = freshState('england');
    state.pendingEvent = null;
    state.eventQueue = [];
    const summary: string[] = [];

    state.year = 1096;
    checkHistoricalEvents(state, summary);
    assert.equal(state.crusadeTargetId, 'jerusalem', '1096 First Crusade must target Jerusalem');
    const countAfter1096 = state.triggeredEvents!.length;
    checkHistoricalEvents(state, summary);
    assert.equal(state.triggeredEvents!.length, countAfter1096, 'historical events must not trigger twice');

    state.year = 1492;
    checkHistoricalEvents(state, summary);
    assert.ok(state.triggeredEvents!.includes('m2_gunpowder_1290'));
    assert.ok(state.triggeredEvents!.includes('m2_black_death_1348'));
    assert.ok(state.triggeredEvents!.includes('m2_new_world_1492'));

    // Event queue advances FIFO cleanly
    state.pendingEvent = null;
    state.eventQueue = [];
    enqueueEvent(state, { id: 'e1', title: '1', subtitle: '', body: '', artUrl: '', tone: 'diplomacy' });
    enqueueEvent(state, { id: 'e2', title: '2', subtitle: '', body: '', artUrl: '', tone: 'diplomacy' });
    const getPendingId = () => (state as { pendingEvent?: { id: string } | null }).pendingEvent?.id;
    assert.equal(getPendingId(), 'e1');
    assert.equal(state.eventQueue.length, 1);
    advanceEventQueue(state);
    assert.equal(getPendingId(), 'e2');
    advanceEventQueue(state);
    assert.equal((state as { pendingEvent?: { id: string } | null }).pendingEvent, null);
  });
});

describe('Tactical Battle Engine & Commander Speech', () => {
  it('freezes battle during commander speech and steps properly once dismissed', () => {
    const state = freshState('england');
    const att = state.armies.find((a) => a.ownerId === 'england')!;
    const def = state.armies.find((a) => a.ownerId === 'france')!;
    const fieldSettlement = state.settlements.find((s) => s.ownerId === 'france')!;
    const battle = createTacticalBattle(state, att, def, fieldSettlement, false);
    battle.playerSide = 'attacker';
    battle.speechDismissed = false;
    assert.ok(battle.units.length > 0);
    assert.equal(battle.speechDismissed, false);

    const speech = buildCommanderSpeech(state, battle);
    assert.ok(speech.lines.length >= 2);
    assert.ok(speech.battleCry.length > 0);
    assert.ok(['valor', 'dread', 'balanced'].includes(speech.temperament));

    // Frozen while speech is showing
    const t0 = battle.elapsed;
    stepTacticalBattle(battle, 0.05, 'England', 'France');
    assert.equal(battle.elapsed, t0, 'battle must stay paused during commander speech');

    // Dismiss speech & unpause -> advances smoothly
    battle.speechDismissed = true;
    battle.prepPhase = false;
    battle.paused = false;
    stepTacticalBattle(battle, 0.05, 'England', 'France');
    assert.ok(battle.elapsed > t0, 'battle must advance after speech dismissed');

    // Squads, run/walk, orders work cleanly
    const pIds = battle.units.filter((u) => u.side === battle.playerSide).map((u) => u.id);
    assert.ok(pIds.length > 0);
    assert.ok(assignSquad(battle, 1, pIds) > 0);
    assert.deepEqual(recallSquad(battle, 1), pIds);
    const run = toggleRunMode(battle, pIds);
    assert.equal(typeof run, 'boolean');
    issueOrderChargeNearest(battle, pIds);
    issueOrderStop(battle, pIds);
  });
});
