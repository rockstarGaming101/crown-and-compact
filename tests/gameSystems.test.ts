import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  createInitialGameState,
  createRegiment,
  generateWorldMap,
  getEffectiveUnitArmor,
  getUnitMaxArmorTier,
  getUnitUnlockStatus,
  UNIT_STATS,
} from '../src/game/worldData';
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
  assignGovernorToSettlement,
  endPlayerTurn,
  finalizeBuildingUpgrade,
  getArmyMaxMp,
  getBuildingUpgradeStatus,
  getEffectiveBuildingCost,
  getFactionEconomyRates,
  getGovernorBonuses,
  getRegimentArmorUpgradeInfo,
  getSettlementGovernor,
  GRANARY_CAP,
  marchOutGarrison,
  MAX_ARMY_REGIMENTS,
  recruitGeneral,
  retrainArmy,
  runAutoManageAllSettlements,
  acceptSiegeSurrender,
  sallyOutFromSettlement,
  setAllSettlementsAutoManage,
  setSettlementAutoManage,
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
  advanceBattleToDeploy,
  advanceBattleToSpeech,
  applyArmyGroupPreset,
  applyArmyLayoutPreset,
  applyArmyStancePreset,
  assignSquad,
  clampToDeploymentZone,
  createTacticalBattle,
  deployWoodenStakes,
  getAvailableFormations,
  issueOrderChargeNearest,
  issueOrderRetreat,
  issueOrderStop,
  recallSquad,
  rotateUnitsFacing,
  setSquadAiControl,
  setUnitFormation,
  setUnitGuardMode,
  startBattleFighting,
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

  it('supports appointing governors and per-settlement or kingdom-wide AI management', () => {
    const state = freshState('england');
    const owned = state.settlements.filter((st) => st.ownerId === 'england');
    assert.ok(owned.length >= 2, 'england should start with at least 2 settlements');
    const s1 = owned[0];
    const s2 = owned[1];

    state.factions.england.gold = 5000;
    state.factions.england.manpower = 3000;

    // Recruit a noble and appoint as governor of s1
    const genRes = recruitGeneral(state, 'england', s1.id, { attachToArmy: false, raiseBodyguardIfNone: false });
    assert.equal(genRes.ok, true);
    const govChar = genRes.character!;
    const baseCost = getEffectiveBuildingCost(state, s1, 'market', 2);

    const assign1 = assignGovernorToSettlement(state, s1.id, govChar.id);
    assert.equal(assign1.ok, true);
    assert.equal(getSettlementGovernor(state, s1)?.id, govChar.id);
    const bon = getGovernorBonuses(govChar);
    assert.ok(bon.taxBonusPct > 0 && bon.orderBonus > 0 && bon.growthBonusPct > 0);
    assert.ok(getEffectiveBuildingCost(state, s1, 'market', 2) <= baseCost);

    // Moving governor to s2 clears s1 (one seat per governor)
    const assign2 = assignGovernorToSettlement(state, s2.id, govChar.id);
    assert.equal(assign2.ok, true);
    assert.equal(getSettlementGovernor(state, s1), null);
    assert.equal(getSettlementGovernor(state, s2)?.id, govChar.id);

    // Removing governor clears seat cleanly
    assert.equal(assignGovernorToSettlement(state, s2.id, null).ok, true);
    assert.equal(getSettlementGovernor(state, s2), null);

    // Per-settlement partial AI toggles
    assert.equal(setSettlementAutoManage(state, s1.id, { autoTax: true, autoBuild: false, autoRecruit: false }).ok, true);
    assert.equal(s1.autoManage?.enabled, true);
    assert.equal(s1.autoManage?.autoTax, true);
    assert.equal(s1.autoManage?.autoBuild, false);
    assert.equal(s1.autoManage?.autoRecruit, false);
    assert.equal(setSettlementAutoManage(state, s1.id, { autoTax: false }).ok, true);
    assert.equal(s1.autoManage?.enabled, false);

    // Kingdom-wide AI manage all + immediate execution
    s1.constructionQueue = [];
    s1.recruitmentQueue = [];
    s1.garrison = [s1.garrison[0]].filter(Boolean);
    s1.publicOrder = 95;
    s1.taxLevel = 'normal';
    s1.siegedByArmyId = null;
    for (const st of owned) {
      st.buildings.farms = 3;
      st.siegedByArmyId = null;
    }
    state.factions.england.food = GRANARY_CAP;

    const allOn = setAllSettlementsAutoManage(state, 'england', true, 'financial');
    assert.equal(allOn.ok, true);
    assert.equal(state.factions.england.autoManageAll, true);
    assert.equal(state.factions.england.defaultPolicy, 'financial');
    assert.ok(owned.every((st) => st.autoManage?.enabled && st.autoManage.policy === 'financial'));

    const summary: string[] = [];
    const run = runAutoManageAllSettlements(state, 'england', summary);
    assert.equal(run.ok, true);
    assert.ok(run.actions > 0, 'AI should execute tax/build/recruit orders');
    assert.equal(s1.taxLevel, 'very_high', 'financial policy with high order should raise taxes');
    assert.ok((s1.constructionQueue?.length ?? 0) > 0, 'AI should queue construction');
    assert.ok(summary.length > 0);

    // Return all settlements to manual control
    const allOff = setAllSettlementsAutoManage(state, 'england', false);
    assert.equal(allOff.ok, true);
    assert.equal(state.factions.england.autoManageAll, false);
    assert.ok(owned.every((st) => !st.autoManage?.enabled));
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
    startBattleFighting(battle);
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

  it('passes settlement buildings and wall level into siege battles and retreats facing the enemy', () => {
    const state = freshState('england');
    const att = state.armies.find((a) => a.ownerId === 'england')!;
    const def = state.armies.find((a) => a.ownerId === 'france')!;
    const target = state.settlements.find((s) => s.ownerId === 'france')!;
    target.buildings = { farms: 3, market: 0, barracks: 2, walls: 3, abbey: 0 };
    target.tier = 2;
    target.hasPort = true;

    const battle = createTacticalBattle(state, att, def, target, true);
    assert.deepEqual(battle.settlementBuildings, { farms: 3, market: 0, barracks: 2, walls: 3, abbey: 0 });
    assert.equal(battle.wallLevel, 3);
    assert.equal(battle.settlementTier, 2);
    assert.equal(battle.hasPort, true);

    battle.playerSide = 'attacker';
    startBattleFighting(battle);

    const attUnit = battle.units.find((u) => u.side === 'attacker')!;
    const defUnit = battle.units.find((u) => u.side === 'defender')!;
    attUnit.x = 960;
    attUnit.y = 1100;
    attUnit.facing = -Math.PI / 2;
    defUnit.x = 960;
    defUnit.y = 850;
    // Isolate 1v1 so facing math is deterministic
    battle.units = [attUnit, defUnit];

    const startY = attUnit.y;
    assert.equal(issueOrderRetreat(battle, [attUnit.id]), 1);
    for (let i = 0; i < 30; i++) {
      stepTacticalBattle(battle, 0.04, 'England', 'France');
    }
    assert.ok(attUnit.y > startY + 5, 'attacker should withdraw southward (increasing y)');
    const expectedFace = Math.atan2(defUnit.y - attUnit.y, defUnit.x - attUnit.x);
    let diff = ((attUnit.facing - expectedFace + Math.PI) % (Math.PI * 2)) - Math.PI;
    if (diff < -Math.PI) diff += Math.PI * 2;
    assert.ok(Math.abs(diff) < 0.35, `retreating unit must keep facing enemy (diff=${diff.toFixed(3)})`);
  });

  it('supports AI-commanded squads (skirmish kiting, projectile dodge, flanking) and strict guard stance', () => {
    const state = freshState('england');
    const att = state.armies.find((a) => a.ownerId === 'england')!;
    const def = state.armies.find((a) => a.ownerId === 'france')!;
    const fieldSettlement = state.settlements.find((s) => s.ownerId === 'france')!;
    const battle = createTacticalBattle(state, att, def, fieldSettlement, false);
    battle.playerSide = 'attacker';
    startBattleFighting(battle);

    const pArch = battle.units.find((u) => u.side === 'attacker' && (u.role === 'missile' || u.role === 'horse_archer'))
      ?? battle.units.find((u) => u.side === 'attacker')!;
    const pInf = battle.units.find((u) => u.side === 'attacker' && u.id !== pArch.id)!;
    const eCav = battle.units.find((u) => u.side === 'defender')!;

    // Convert test actors into deterministic skirmisher, guarding infantry, and charging enemy cav
    pArch.role = 'missile';
    pArch.type = 'crossbowmen';
    pArch.x = 960;
    pArch.y = 1200;
    pArch.targetX = 960;
    pArch.targetY = 1200;
    pArch.ammo = 20;
    pArch.maxAmmo = 20;
    pArch.facing = -Math.PI / 2;
    pArch.manualOrder = false;
    pArch.orderQueueKind = undefined;

    pInf.role = 'infantry';
    pInf.x = 600;
    pInf.y = 1200;
    pInf.targetX = 600;
    pInf.targetY = 1200;
    pInf.manualOrder = false;
    pInf.orderQueueKind = undefined;

    eCav.role = 'cavalry';
    eCav.type = 'mail_knights';
    eCav.x = 960;
    eCav.y = 1040; // inside threat bubble (160px north of skirmisher)
    eCav.charging = true;
    eCav.facing = Math.PI / 2;

    battle.units = [pArch, pInf, eCav];

    // 1. Assign Squad 1 to archer and enable Skirmish AI Commander
    assert.equal(assignSquad(battle, 1, [pArch.id]), 1);
    const aiOn = setSquadAiControl(battle, 1, true, 'skirmish');
    assert.equal(aiOn.ok, true);
    assert.equal(battle.squads?.[1]?.aiControlled, true);
    assert.equal(pArch.skirmishMode, true);
    assert.equal(pArch.fireAtWill, true);

    // 2. Enable strict Guard / Defense stance on infantry
    assert.equal(setUnitGuardMode(battle, [pInf.id], true), 1);
    assert.equal(pInf.guardMode, true);
    const infStartX = pInf.x;
    const infStartY = pInf.y;

    const archStartY = pArch.y;
    for (let i = 0; i < 20; i++) {
      stepTacticalBattle(battle, 0.04, 'England', 'France');
    }
    assert.ok(pArch.y > archStartY + 12, 'AI skirmisher must kite backward when charged by cavalry');
    assert.ok(
      Math.hypot(pInf.x - infStartX, pInf.y - infStartY) < 4,
      'Guard/Defense stance unit must hold its line and never chase'
    );

    // 3. Test incoming projectile dodge when no melee enemy is close
    eCav.x = 960;
    eCav.y = 400; // far away
    eCav.charging = false;
    const dodgeX0 = pArch.x;
    battle.projectiles.push({
      id: 'test_proj',
      kind: 'arrow',
      side: 'defender',
      startX: 960,
      startY: 500,
      x: 960,
      y: 900,
      z: 30,
      targetX: pArch.x,
      targetY: pArch.y,
      progress: 0.4,
      duration: 1.0,
      damage: 10,
      apDamage: 2,
      splash: 30,
      color: '#fff',
    });
    for (let i = 0; i < 12; i++) {
      stepTacticalBattle(battle, 0.04, 'England', 'France');
    }
    assert.ok(Math.abs(pArch.x - dodgeX0) > 6, 'AI skirmisher should sidestep incoming enemy projectile');

    // 4. Manual Hold order cleanly releases squad back to manual control
    assert.equal(issueOrderStop(battle, [pArch.id]), 1);
    assert.equal(battle.squads?.[1]?.aiControlled, false);
    assert.equal(battle.squads?.[1]?.aiMode, 'manual');
    assert.equal(pArch.guardMode, true);
  });

  it('supports Sally Out open-field battle, 0-turn starvation decision, Medieval II formations, and wooden stakes', () => {
    const state = freshState('england');
    const playerCity = state.settlements.find((s) => s.ownerId === 'england')!;
    const enemyArmy = state.armies.find((a) => a.ownerId === 'france')!;
    playerCity.garrison = [createRegiment('spear_militia', 'england'), createRegiment('crossbowmen', 'england')];
    playerCity.siegedByArmyId = enemyArmy.id;
    playerCity.siegeTurns = 3;
    playerCity.siegeHoldoutTurns = 1;
    state.pendingSiegeDecision = null;

    // 1. Starving out a player settlement triggers pendingSiegeDecision instead of silent capture
    endPlayerTurn(state);
    const decision = state.pendingSiegeDecision as { settlementId: string } | null;
    assert.equal(decision?.settlementId, playerCity.id);
    assert.equal(playerCity.ownerId, 'england', 'player must get to choose Sally Out or Surrender');

    // 2. Sally Out opens an open-field battle containing the settlement garrison
    const sally = sallyOutFromSettlement(state, playerCity.id);
    assert.equal(sally.ok, true);
    assert.ok(sally.battle);
    const b = sally.battle!;
    assert.equal(b.isSiege, false, 'sally out must be fought in the open field');
    assert.equal(b.isSallyOut, true);
    assert.ok(b.units.some((u) => u.side === 'defender' && u.regimentId === playerCity.garrison[0].id), 'garrison must sally out');
    assert.equal(state.pendingSiegeDecision, null);

    // 3. Test formations eligibility & switching
    const arch = b.units.find((u) => u.role === 'missile') ?? b.units[0];
    const inf = b.units.find((u) => u.role === 'polearm' || u.role === 'infantry') ?? b.units[0];
    const cav = b.units.find((u) => u.role === 'cavalry') ?? b.units[0];

    inf.role = 'polearm';
    cav.role = 'cavalry';
    arch.role = 'missile';
    arch.onWall = false;
    arch.stakesRemaining = 1;

    assert.ok(getAvailableFormations(inf).includes('pike_wall'));
    assert.ok(getAvailableFormations(inf).includes('schiltrom'));
    assert.ok(getAvailableFormations(cav).includes('wedge'));
    assert.equal(setUnitFormation(b, [inf.id], 'schiltrom').count, 1);
    assert.equal(inf.formation, 'schiltrom');
    assert.equal(setUnitFormation(b, [cav.id], 'schiltrom').count, 0, 'cavalry cannot form schiltrom');

    // 4. Plant wooden stakes and verify charging enemy cavalry gets impaled
    startBattleFighting(b);
    arch.x = 960;
    arch.y = 1200;
    arch.facing = -Math.PI / 2;
    const planted = deployWoodenStakes(b, [arch.id]);
    assert.equal(planted.count, 1);
    assert.equal(arch.stakesRemaining, 0);
    assert.equal(b.stakeTraps?.length, 1);

    const trap = b.stakeTraps![0];
    const enemyCav = b.units.find((u) => u.side !== arch.side)!;
    enemyCav.role = 'cavalry';
    enemyCav.x = trap.x;
    enemyCav.y = trap.y;
    enemyCav.charging = true;
    const cavStartMen = enemyCav.men;
    const cavStartMorale = enemyCav.morale;
    stepTacticalBattle(b, 0.04, 'France', 'England');
    assert.ok(enemyCav.men < cavStartMen, 'cavalry hitting wooden stakes must lose men');
    assert.ok(enemyCav.morale < cavStartMorale, 'cavalry hitting wooden stakes must suffer morale shock');
    assert.equal(enemyCav.charging, false, 'wooden stakes must halt cavalry charge');

    // 5. Surrender transfers ownership cleanly
    playerCity.siegedByArmyId = enemyArmy.id;
    playerCity.ownerId = 'england';
    const sur = acceptSiegeSurrender(state, playerCity.id);
    assert.equal(sur.ok, true);
    assert.equal(playerCity.ownerId, enemyArmy.ownerId);
    assert.equal(playerCity.siegedByArmyId, null);
  });

  it('supports pre-speech auto-arrange (position, stance, groups/AI), speech, custom layout deploy, and fight', () => {
    const state = freshState('england');
    const att = state.armies.find((a) => a.ownerId === 'england')!;
    const def = state.armies.find((a) => a.ownerId === 'france')!;
    const fieldSettlement = state.settlements.find((s) => s.ownerId === 'france')!;
    att.regiments = [
      createRegiment('spear_militia', 'england'),
      createRegiment('dismounted_knights', 'england'),
      createRegiment('english_longbowmen', 'england'),
      createRegiment('mailed_knights', 'england'),
    ];

    const battle = createTacticalBattle(state, att, def, fieldSettlement, false);
    assert.equal(battle.battlePhase, 'speech', 'player battles must start directly in speech with defaults already set behind the scenes');
    assert.equal(battle.speechDismissed, false);
    assert.ok(battle.deploymentZone, 'battle must define a player deployment zone');
    assert.equal(battle.armyLayoutPreset, 'balanced');
    assert.equal(battle.armyStancePreset, 'defensive');
    assert.equal(battle.armyGroupPreset, 'role_groups');
    assert.ok(battle.squads && Object.keys(battle.squads).length >= 3, 'role groups must be pre-assigned automatically');

    // Battle must remain frozen during speech
    stepTacticalBattle(battle, 0.05, 'England', 'France');
    assert.equal(battle.elapsed, 0);

    // Auto-arrange position, stance, and AI groups (e.g. from Custom Layout presets)
    assert.equal(applyArmyLayoutPreset(battle, 'cavalry_flanks'), 4);
    const pUnits = battle.units.filter((u) => u.side === 'attacker');
    const cav = pUnits.find((u) => u.role === 'cavalry')!;
    const arch = pUnits.find((u) => u.role === 'missile')!;
    const spear = pUnits.find((u) => u.role === 'polearm')!;
    assert.ok(
      pUnits.every((u) => {
        const c = clampToDeploymentZone(battle, u.x, u.y);
        return Math.abs(c.x - u.x) < 1 && Math.abs(c.y - u.y) < 1;
      }),
      'all auto-arranged units must stay inside deployment zone'
    );

    applyArmyStancePreset(battle, 'anti_cavalry');
    assert.equal(spear.formation, 'pike_wall');
    assert.equal(arch.skirmishMode, true);
    assert.equal(cav.guardMode, false);

    applyArmyGroupPreset(battle, 'ai_wings');
    assert.equal(battle.squads?.[1]?.aiMode, 'defend');
    assert.equal(battle.squads?.[2]?.aiMode, 'skirmish');
    assert.equal(battle.squads?.[3]?.aiMode, 'attack');

    // Transition: Setup -> Speech -> Custom Layout Deploy -> Fighting
    advanceBattleToSpeech(battle);
    assert.equal(battle.battlePhase, 'speech');
    assert.equal(battle.speechDismissed, false);
    stepTacticalBattle(battle, 0.05, 'England', 'France');
    assert.equal(battle.elapsed, 0, 'battle stays frozen during speech');

    advanceBattleToDeploy(battle);
    assert.equal(battle.battlePhase, 'deploy');
    assert.equal(battle.speechDismissed, true);
    const f0 = spear.facing;
    rotateUnitsFacing(battle, [spear.id], Math.PI / 4);
    assert.ok(Math.abs(spear.facing - (f0 + Math.PI / 4)) < 0.001);
    stepTacticalBattle(battle, 0.05, 'England', 'France');
    assert.equal(battle.elapsed, 0, 'battle stays frozen during custom layout deploy');

    startBattleFighting(battle);
    assert.equal(battle.battlePhase, 'fighting');
    stepTacticalBattle(battle, 0.05, 'England', 'France');
    assert.ok(battle.elapsed > 0, 'battle must advance once fighting starts');
  });

  it('implements Medieval II gunpowder timeline, armour tiers, retrain upgrades, and gunpowder projectiles', () => {
    const state = freshState('england');
    const summary: string[] = [];
    const city = state.settlements.find((s) => s.ownerId === 'england')!;
    const army = state.armies.find((a) => a.ownerId === 'england')!;
    army.settlementId = city.id;
    state.factions.england.gold = 20000;
    state.factions.england.manpower = 5000;

    // 1. In 1080 AD, gunpowder & partial/full plate buildings are locked
    state.year = 1080;
    assert.equal(getBuildingUpgradeStatus(state, 'gunsmith', 1).unlocked, false);
    assert.equal(getBuildingUpgradeStatus(state, 'armourer', 3).unlocked, true);
    assert.equal(getBuildingUpgradeStatus(state, 'armourer', 4).unlocked, false);
    assert.equal(getUnitUnlockStatus(state, city, 'handgunners').unlocked, false);

    // 2. 1290 AD unlocks Gunpowder Age (Alchemist / Gunsmith Lv.1, Handgunners, Bombard)
    state.year = 1290;
    checkHistoricalEvents(state, summary);
    assert.equal(state.gunpowderUnlocked, true);
    assert.ok((state.artilleryEra ?? 0) >= 1);
    assert.equal(getBuildingUpgradeStatus(state, 'gunsmith', 1).unlocked, true);
    assert.equal(getBuildingUpgradeStatus(state, 'gunsmith', 2).unlocked, false);
    city.buildings.gunsmith = 1;
    assert.equal(getUnitUnlockStatus(state, city, 'handgunners').unlocked, true);
    assert.equal(getUnitUnlockStatus(state, city, 'musketeers').unlocked, false);

    // 3. 1340, 1400, 1453, 1470 AD progress artillery & plate eras
    state.year = 1340;
    checkHistoricalEvents(state, summary);
    assert.ok((state.artilleryEra ?? 0) >= 2);
    assert.ok((state.plateEra ?? 0) >= 1);
    assert.equal(getBuildingUpgradeStatus(state, 'armourer', 4).unlocked, true);

    state.year = 1400;
    checkHistoricalEvents(state, summary);
    assert.equal(state.artilleryEra, 3);
    assert.ok((state.plateEra ?? 0) >= 2);
    assert.equal(getBuildingUpgradeStatus(state, 'armourer', 5).unlocked, true);
    assert.equal(getBuildingUpgradeStatus(state, 'gunsmith', 3).unlocked, true);

    state.year = 1453;
    checkHistoricalEvents(state, summary);
    assert.ok(state.triggeredEvents!.includes('m2_constantinople_1453'));

    state.year = 1470;
    checkHistoricalEvents(state, summary);
    assert.equal(state.plateEra, 3);
    assert.equal(getBuildingUpgradeStatus(state, 'armourer', 6).unlocked, true);
    city.buildings.gunsmith = 3;
    city.buildings.armourer = 6;
    assert.equal(getUnitUnlockStatus(state, city, 'musketeers').unlocked, true);
    assert.equal(getUnitUnlockStatus(state, city, 'ribault').unlocked, true);
    assert.equal(getUnitUnlockStatus(state, city, 'mortar').unlocked, true);
    assert.equal(getUnitUnlockStatus(state, city, 'basilisk').unlocked, true);
    assert.equal(UNIT_STATS.grand_bombard.gunpowder, true);
    assert.equal(UNIT_STATS.janissary_musketeers.gunpowder, true);

    // 4. Retraining at higher Armourer upgrades full-strength regiments up to unit max tier
    const spearReg = createRegiment('spear_militia', 'england', 0, 1);
    spearReg.men = spearReg.maxMen;
    const baseArmor = getEffectiveUnitArmor('spear_militia', spearReg.armorLevel);
    const upInfo = getRegimentArmorUpgradeInfo(spearReg, 6);
    assert.equal(upInfo.canUpgrade, true);
    assert.equal(upInfo.targetLevel, getUnitMaxArmorTier('spear_militia'));
    army.regiments = [spearReg];
    const retRes = retrainArmy(state, city.id, army.id);
    assert.equal(retRes.ok, true);
    assert.equal(spearReg.armorLevel, getUnitMaxArmorTier('spear_militia'));
    assert.ok(getEffectiveUnitArmor('spear_militia', spearReg.armorLevel) > baseArmor);

    // 5. Gunpowder battlefield projectiles (bullet, grapeshot, mortar shell) & armour HP bonus
    const defArmy = state.armies.find((a) => a.ownerId === 'france')!;
    const targetCity = state.settlements.find((s) => s.ownerId === 'france')!;
    army.regiments = [
      createRegiment('musketeers', 'england', 0, 5),
      createRegiment('ribault', 'england', 0, 2),
      createRegiment('mortar', 'england', 0, 2),
    ];
    defArmy.regiments = [createRegiment('spear_militia', 'france', 0, 1)];
    const b = createTacticalBattle(state, army, defArmy, targetCity, false);
    b.playerSide = 'attacker';
    startBattleFighting(b);

    const musk = b.units.find((u) => u.type === 'musketeers')!;
    const rib = b.units.find((u) => u.type === 'ribault')!;
    const mort = b.units.find((u) => u.type === 'mortar')!;
    const foe = b.units.find((u) => u.side === 'defender')!;

    musk.x = 960; musk.y = 850; musk.attackCooldown = 0; musk.targetUnitId = foe.id;
    rib.x = 880; rib.y = 850; rib.attackCooldown = 0; rib.targetUnitId = foe.id;
    mort.x = 1040; mort.y = 920; mort.attackCooldown = 0; mort.targetUnitId = foe.id;
    foe.x = 960; foe.y = 650;

    for (let i = 0; i < 6; i++) {
      stepTacticalBattle(b, 0.05, 'England', 'France');
    }
    const kinds = new Set(b.projectiles.map((p) => p.kind));
    assert.ok(kinds.has('bullet'), 'musketeers must fire bullet projectiles');
    assert.ok(kinds.has('grapeshot'), 'ribault must fire grapeshot spread');
    assert.ok(kinds.has('shell'), 'mortar must fire high-arc shell');

    // Verify upgraded armour grants extra HP per man over unarmoured equivalent
    const lowArmour = createRegiment('dismounted_knights', 'england', 0, 0);
    const highArmour = createRegiment('dismounted_knights', 'england', 0, 6);
    assert.ok(
      getEffectiveUnitArmor('dismounted_knights', highArmour.armorLevel) >
      getEffectiveUnitArmor('dismounted_knights', lowArmour.armorLevel)
    );
  });
});
