import {
  Army,
  Cardinal,
  FactionId,
  GameState,
  PapalElectionResult,
  PapalElectionTally,
  PapalState,
  PendingEventData,
  Settlement,
  UnitType,
} from './types';
import { createRegiment } from './worldData';
import {
  EVENT_ART_DIPLOMACY,
  EVENT_ART_GUNPOWDER,
  EVENT_ART_PLATE_ARMOUR,
  EVENT_ART_SIEGE,
  EVENT_ART_VICTORY,
  YEARS_PER_TURN,
} from './medieval2Data';
import { addChronicle, getRelation, isAtWar } from './diplomacyEngine';

export const CRUSADE_CANDIDATE_IDS = [
  'jerusalem',
  'antioch',
  'damascus',
  'cairo',
  'granada',
  'alexandria',
  'acre',
  'tripoli',
];

const CARDINAL_FIRST_NAMES = [
  'Anselm', 'Bernard', 'Bruno', 'Clement', 'Dominic', 'Etienne', 'Federico',
  'Geoffrey', 'Guido', 'Hildebrand', 'Hugh', 'Innocent', 'Lothar', 'Matteo',
  'Nicholas', 'Odo', 'Paolo', 'Peter', 'Raymond', 'Rinaldo', 'Stephen',
  'Thomas', 'Ubaldo', 'Walter',
];

const POPE_REGNAL_NAMES = [
  'Pope Urban II', 'Pope Paschal II', 'Pope Callixtus II', 'Pope Innocent II',
  'Pope Eugene III', 'Pope Alexander III', 'Pope Lucius III', 'Pope Innocent III',
  'Pope Honorius III', 'Pope Gregory IX', 'Pope Innocent IV', 'Pope Urban IV',
  'Pope Gregory X', 'Pope Nicholas III', 'Pope Boniface VIII', 'Pope Clement V',
  'Pope John XXII', 'Pope Benedict XII', 'Pope Clement VI', 'Pope Urban V',
  'Pope Gregory XI', 'Pope Martin V', 'Pope Eugene IV', 'Pope Nicholas V',
  'Pope Pius II', 'Pope Sixtus IV', 'Pope Julius II',
];

const DISPOSITIONS: PapalState['popeDisposition'][] = [
  'crusader', 'strict', 'lenient', 'political',
];

const MAX_ARMY_REGIMENTS_LOCAL = 12;

export function enqueueEvent(state: GameState, ev: PendingEventData) {
  if (!state.pendingEvent) {
    state.pendingEvent = ev;
    return;
  }
  state.eventQueue = state.eventQueue ?? [];
  if (!state.eventQueue.some((e) => e.id === ev.id) && state.pendingEvent.id !== ev.id) {
    state.eventQueue.push(ev);
  }
}

export function advanceEventQueue(state: GameState) {
  state.eventQueue = state.eventQueue ?? [];
  if (state.eventQueue.length > 0) {
    state.pendingEvent = state.eventQueue.shift() ?? null;
  } else {
    state.pendingEvent = null;
  }
}

function getCatholicFactions(state: GameState): FactionId[] {
  return (Object.keys(state.factions) as FactionId[]).filter(
    (fid) =>
      fid !== 'rebels' &&
      !state.factions[fid].isEliminated &&
      state.factions[fid].religion === 'catholic'
  );
}

function pickCardinalName(used: Set<string>, seed: number): string {
  for (let i = 0; i < CARDINAL_FIRST_NAMES.length; i++) {
    const candidate = `Cardinal ${CARDINAL_FIRST_NAMES[(seed + i) % CARDINAL_FIRST_NAMES.length]}`;
    if (!used.has(candidate)) {
      used.add(candidate);
      return candidate;
    }
  }
  return `Cardinal ${CARDINAL_FIRST_NAMES[seed % CARDINAL_FIRST_NAMES.length]} II`;
}

function refreshPreferati(papacy: PapalState) {
  const sorted = [...papacy.cardinals].sort(
    (a, b) => b.piety - a.piety || b.age - a.age || a.name.localeCompare(b.name)
  );
  const topIds = new Set(sorted.slice(0, 3).map((c) => c.id));
  for (const c of papacy.cardinals) {
    c.isPreferati = topIds.has(c.id);
  }
}

export function ensurePapacyState(state: GameState): PapalState {
  if (!state.papacy) {
    const catholics = getCatholicFactions(state);
    const usedNames = new Set<string>();
    const cardinals: Cardinal[] = [];
    // Seed 12 Cardinals distributed across Catholic kingdoms (Rome & major crowns start with seats)
    const priorityOrder: FactionId[] = [
      'papal', 'papal', 'france', 'hre', 'spain', 'england', 'venice', 'milan', 'sicily', 'poland', 'hungary', 'portugal',
    ];
    for (let i = 0; i < 12; i++) {
      const preferred = priorityOrder[i];
      const fid =
        preferred && catholics.includes(preferred)
          ? preferred
          : catholics[i % Math.max(1, catholics.length)] ?? 'papal';
      const piety = fid === 'papal' ? 7 + (i % 3) : 4 + ((i * 3) % 5);
      cardinals.push({
        id: `card_${fid}_${i}_${state.year}`,
        name: pickCardinalName(usedNames, i * 5 + 3),
        factionId: fid,
        piety: Math.min(10, piety),
        age: 38 + ((i * 7) % 24),
        isPreferati: false,
      });
    }

    state.papacy = {
      currentPopeName: 'Pope Gregory VII',
      popeFactionId: 'papal',
      popeAge: 58,
      popeReignStartYear: 1073,
      popePiety: 9,
      popeDisposition: 'strict',
      cardinals,
      pendingConclave: false,
      conclaveCandidates: [],
      crusadeCooldownTurns: 0,
      papalMissions: [],
    };
    refreshPreferati(state.papacy);
  }
  state.papacy.papalMissions = state.papacy.papalMissions ?? [];
  state.papacy.cardinals = state.papacy.cardinals ?? [];
  refreshPreferati(state.papacy);
  return state.papacy;
}

export function getPapalDispositionLabel(d: PapalState['popeDisposition']): string {
  switch (d) {
    case 'crusader': return 'Zealous Crusader';
    case 'strict': return 'Strict Inquisitor';
    case 'lenient': return 'Merciful Shepherd';
    case 'political': return 'Shrewd Diplomat';
  }
}

export function getPreferati(state: GameState): Cardinal[] {
  const papacy = ensurePapacyState(state);
  return [...papacy.cardinals]
    .sort((a, b) => b.piety - a.piety || b.age - a.age)
    .slice(0, 3);
}

/**
 * Proclaims a Medieval II Crusade against a non-Catholic strategic stronghold.
 */
export function proclaimCrusade(
  state: GameState,
  callerId: FactionId,
  targetSettlementId: string,
  options?: { freeEvent?: boolean; rewardGold?: number; durationTurns?: number }
): { ok: boolean; message: string } {
  const papacy = ensurePapacyState(state);
  const caller = state.factions[callerId];
  const city = state.settlements.find((s) => s.id === targetSettlementId);
  if (!city) return { ok: false, message: 'Crusade target settlement not found.' };
  const owner = state.factions[city.ownerId];
  if (owner.religion === 'catholic' && !owner.excommunicated) {
    return { ok: false, message: `${city.name} is already held by a faithful Catholic realm.` };
  }
  if (state.crusadeTargetId && !options?.freeEvent) {
    const existing = state.settlements.find((s) => s.id === state.crusadeTargetId);
    return { ok: false, message: `A Crusade is already active against ${existing?.name ?? 'a holy target'}.` };
  }

  if (!options?.freeEvent) {
    if (caller.religion !== 'catholic') {
      return { ok: false, message: 'Only Catholic realms may petition Rome for a Crusade.' };
    }
    if (papacy.crusadeCooldownTurns > 0) {
      return { ok: false, message: `Rome must recover (${papacy.crusadeCooldownTurns} turns before another Crusade).` };
    }
    if (caller.gold < 600 || caller.popeFavor < 60) {
      return { ok: false, message: 'Need 600g and 60+ Papal Favor to call a Crusade.' };
    }
    caller.gold -= 600;
  }

  // Clear previous crusade flags
  for (const a of state.armies) {
    a.isCrusading = false;
    a.crusadeStagnation = 0;
  }

  const duration = options?.durationTurns ?? 12;
  const rewardGold = options?.rewardGold ?? 2500;
  state.crusadeTargetId = city.id;
  state.crusade = {
    targetSettlementId: city.id,
    calledByFactionId: callerId,
    calledYear: state.year,
    expiresTurn: (state.turnNumber ?? 1) + duration,
    joinedArmyIds: [],
    joinedFactionIds: [],
    rewardGold,
  };

  for (const f of Object.values(state.factions)) {
    if (f.religion === 'catholic' && !f.isEliminated) {
      f.chivalry = Math.min(100, f.chivalry + 8);
    }
  }

  const callerLabel = callerId === 'papal' ? papacy.currentPopeName : `${caller.shortName} & ${papacy.currentPopeName}`;
  addChronicle(
    state,
    'papacy',
    `Crusade Called for ${city.name}!`,
    `${callerLabel} rallies all Catholic realms to liberate ${city.name} (+${rewardGold.toLocaleString()}g spoils)!`,
    [callerId, 'papal', city.ownerId],
    city.id
  );

  enqueueEvent(state, {
    id: `ev_crusade_call_${city.id}_${state.turnNumber ?? 1}`,
    title: `Crusade for ${city.name}!`,
    subtitle: `${papacy.currentPopeName} · ${state.year} AD · Deus Vult`,
    body: `${callerLabel} has proclaimed a Holy Crusade to wrest ${city.name} from ${owner.name}. Catholic armies with 4+ regiments may Take the Cross for +40% movement, free upkeep, and zealous Crusader volunteers. First realm to capture ${city.name} wins ${rewardGold.toLocaleString()} Florins and maximum Papal Favor!`,
    artUrl: EVENT_ART_SIEGE,
    tone: 'siege',
    kind: 'crusade',
    crusadeTargetId: city.id,
    effectsSummary: [
      `Target: ${city.name} (${owner.shortName}) · ${duration} turns`,
      `Crusader armies: +40% Movement & Free Gold Upkeep`,
      `Capture reward: +${rewardGold.toLocaleString()}g, 100 Papal Favor, +2 XP Chevrons`,
    ],
  });

  return { ok: true, message: `Crusade proclaimed against ${city.name}! Select any field army to Take the Cross.` };
}

/**
 * Joins a Catholic field army to the active Crusade with authentic Medieval II bonuses.
 */
export function joinCrusadeWithArmy(state: GameState, armyId: string): { ok: boolean; message: string } {
  const army = state.armies.find((a) => a.id === armyId);
  if (!army) return { ok: false, message: 'Army not found.' };
  const f = state.factions[army.ownerId];
  if (!state.crusadeTargetId || !state.crusade) {
    return { ok: false, message: 'No Crusade is currently active.' };
  }
  if (f.religion !== 'catholic') {
    return { ok: false, message: 'Only Catholic realms may join a Papal Crusade.' };
  }
  if (f.excommunicated) {
    return { ok: false, message: 'Excommunicated realms cannot join a Crusade — reconcile with Rome first!' };
  }
  if (army.isCrusading) {
    return { ok: false, message: `${army.name} has already taken the Cross!` };
  }
  if (army.regiments.length < 4) {
    return { ok: false, message: 'A Crusading host needs at least 4 regiments to take the Cross.' };
  }
  const target = state.settlements.find((s) => s.id === state.crusadeTargetId);
  if (!target) return { ok: false, message: 'Crusade target no longer exists.' };

  army.isCrusading = true;
  army.crusadeStagnation = 0;
  // Immediate Crusader march bonus & refill MP!
  army.maxMovePoints = Math.round((army.maxMovePoints ?? 100) * 1.4);
  army.movePoints = Math.max(army.movePoints ?? 0, army.maxMovePoints);

  // Authentic Medieval II Crusader Zealots rally to the banner (up to 2 free regiments)!
  let volunteers = 0;
  const zealotTypes: UnitType[] = ['feudal_knights', 'armored_sergeants'];
  for (const ut of zealotTypes) {
    if (army.regiments.length >= MAX_ARMY_REGIMENTS_LOCAL) break;
    const reg = createRegiment(ut, f.id, 1);
    army.regiments.push(reg);
    volunteers++;
  }

  if (!state.crusade.joinedArmyIds.includes(army.id)) state.crusade.joinedArmyIds.push(army.id);
  if (!state.crusade.joinedFactionIds.includes(f.id)) state.crusade.joinedFactionIds.push(f.id);

  // Fulfill any active "join_crusade" papal mission automatically!
  const papacy = ensurePapacyState(state);
  const completedMissions = papacy.papalMissions.filter((m) => m.kind === 'join_crusade');
  if (completedMissions.length > 0 && f.id === state.playerFactionId) {
    for (const m of completedMissions) {
      f.gold += m.rewardGold;
      f.popeFavor = Math.min(100, f.popeFavor + m.rewardFavor);
    }
    papacy.papalMissions = papacy.papalMissions.filter((m) => m.kind !== 'join_crusade');
  }

  f.popeFavor = Math.min(100, f.popeFavor + 12);
  f.chivalry = Math.min(100, f.chivalry + 6);

  addChronicle(
    state,
    'papacy',
    `${f.shortName} Takes the Cross!`,
    `${army.name} joined the Crusade for ${target.name}${volunteers > 0 ? ` (+${volunteers} zealous regiments)` : ''}.`,
    [f.id, 'papal'],
    target.id
  );
  return {
    ok: true,
    message: `${army.name} joined the Crusade for ${target.name}! +40% MP, free upkeep${volunteers > 0 ? `, +${volunteers} Crusader volunteers` : ''}, +12 Papal Favor!`,
  };
}

export function leaveCrusadeWithArmy(state: GameState, armyId: string): { ok: boolean; message: string } {
  const army = state.armies.find((a) => a.id === armyId);
  if (!army || !army.isCrusading) return { ok: false, message: 'Army is not on Crusade.' };
  army.isCrusading = false;
  army.crusadeStagnation = 0;
  const f = state.factions[army.ownerId];
  f.popeFavor = Math.max(0, f.popeFavor - 8);
  if (state.crusade) {
    state.crusade.joinedArmyIds = state.crusade.joinedArmyIds.filter((id) => id !== army.id);
  }
  return { ok: true, message: `${army.name} abandoned the Crusade (-8 Papal Favor).` };
}

export function resolveCrusadeCapture(
  state: GameState,
  attackerFactionId: FactionId,
  s: Settlement,
  attArmy?: Army
) {
  const papacy = ensurePapacyState(state);
  const reward = state.crusade?.rewardGold ?? 2500;
  const winner = state.factions[attackerFactionId];

  winner.gold += reward;
  winner.popeFavor = 100;
  winner.chivalry = Math.min(100, winner.chivalry + 15);
  winner.excommunicated = false;

  // Reward all crusading regiments with +2 XP chevrons!
  if (attArmy) {
    for (const r of attArmy.regiments) {
      r.experience = Math.min(9, r.experience + 2);
    }
  }
  for (const a of state.armies) {
    if (a.isCrusading && a.ownerId === attackerFactionId) {
      for (const r of a.regiments) {
        r.experience = Math.min(9, r.experience + 1);
      }
    }
    a.isCrusading = false;
    a.crusadeStagnation = 0;
  }

  state.crusadeTargetId = null;
  state.crusade = null;
  papacy.crusadeCooldownTurns = 8;

  addChronicle(
    state,
    'papacy',
    `Crusade Triumphant at ${s.name}!`,
    `${winner.name} liberated ${s.name} (+${reward.toLocaleString()}g, 100 Papal Favor, +2 XP)!`,
    [attackerFactionId, 'papal'],
    s.id
  );
  enqueueEvent(state, {
    id: `ev_crusade_won_${s.id}_${state.turnNumber ?? 1}`,
    title: `Crusade Triumphant at ${s.name}!`,
    subtitle: `Holy Mandate Fulfilled · +${reward.toLocaleString()} Florins`,
    body: `The victorious banners of ${winner.name} fly high over the sacred ramparts of ${s.name}. ${papacy.currentPopeName} declares a day of thanksgiving across Christendom and showers your crown with gold, relics, and absolute papal favor.`,
    artUrl: EVENT_ART_VICTORY,
    tone: 'victory',
    kind: 'crusade',
    effectsSummary: [
      `+${reward.toLocaleString()} Florins crusade spoils`,
      `Papal Favor set to 100/100 · Excommunication lifted`,
      `Surviving Crusader regiments gain +2 XP chevrons & +15 Chivalry`,
    ],
  });
}

/**
 * Initiates a Papal Conclave when the sitting Pope dies.
 * Lets the Catholic player cast a ballot directly in EventModal or Papacy tab!
 */
export function triggerPapalConclave(state: GameState, reason?: string) {
  const papacy = ensurePapacyState(state);
  const prevPope = papacy.currentPopeName;
  refreshPreferati(papacy);
  const candidates = getPreferati(state);
  if (candidates.length === 0) return;

  const player = state.factions[state.playerFactionId];
  const canPlayerVote = player.religion === 'catholic' && !player.excommunicated;

  papacy.pendingConclave = true;
  papacy.conclaveCandidates = candidates;

  if (canPlayerVote) {
    enqueueEvent(state, {
      id: `ev_conclave_${state.year}_${state.turnNumber ?? 1}`,
      title: 'Papal Conclave Convened',
      subtitle: `${prevPope} Has Passed · ${state.year} AD`,
      body: `${reason ?? `${prevPope} has passed away at age ${papacy.popeAge}.`} The College of ${papacy.cardinals.length} Cardinals has sealed the doors of the Vatican to elect a new Bishop of Rome from the three Preferati. Cast your royal endorsement to shape Christendom!`,
      artUrl: EVENT_ART_DIPLOMACY,
      tone: 'diplomacy',
      kind: 'conclave',
      conclaveCandidates: candidates,
      effectsSummary: [
        `If your faction's cardinal wins: 100 Favor, +800g tithe, Excommunication lifted`,
        `Backing the winning Pope grants +22 Papal Favor`,
        `Backing a losing candidate costs -10 Papal Favor`,
      ],
    });
  } else {
    // Auto-resolve Conclave silently for non-Catholic/excommunicated player
    castPapalVote(state, null);
  }
}

/**
 * Resolves the Papal Election vote tally across all living Cardinals.
 */
export function castPapalVote(
  state: GameState,
  playerVoteCardinalId: string | null
): { ok: boolean; message: string; result?: PapalElectionResult } {
  const papacy = ensurePapacyState(state);
  const candidates =
    papacy.conclaveCandidates && papacy.conclaveCandidates.length > 0
      ? papacy.conclaveCandidates
      : getPreferati(state);
  if (candidates.length === 0) return { ok: false, message: 'No eligible Preferati found.' };

  const tallyMap = new Map<string, number>();
  for (const c of candidates) tallyMap.set(c.id, 0);

  const playerId = state.playerFactionId;
  const playerFaction = state.factions[playerId];
  const playerCardinals = papacy.cardinals.filter((c) => c.factionId === playerId);

  for (const voter of papacy.cardinals) {
    // Player's own cardinals follow the royal endorsement!
    if (voter.factionId === playerId && playerVoteCardinalId && tallyMap.has(playerVoteCardinalId)) {
      tallyMap.set(playerVoteCardinalId, (tallyMap.get(playerVoteCardinalId) ?? 0) + 1);
      continue;
    }

    let bestId = candidates[0].id;
    let bestScore = -999;
    for (const cand of candidates) {
      let sc = cand.piety * 3.5;
      if (voter.factionId === cand.factionId) sc += 32; // Strong national loyalty
      const rel = getRelation(state, voter.factionId, cand.factionId);
      if (rel) sc += rel.attitude * 0.25;
      if (isAtWar(state, voter.factionId, cand.factionId)) sc -= 35;
      if (state.factions[cand.factionId]?.excommunicated) sc -= 40;
      if (voter.id === cand.id) sc += 14;
      sc += Math.random() * 8;
      if (sc > bestScore) {
        bestScore = sc;
        bestId = cand.id;
      }
    }
    tallyMap.set(bestId, (tallyMap.get(bestId) ?? 0) + 1);
  }

  // Player also gets 1 diplomatic voice bonus even if holding 0 cardinals when Catholic
  if (
    playerFaction.religion === 'catholic' &&
    !playerFaction.excommunicated &&
    playerCardinals.length === 0 &&
    playerVoteCardinalId &&
    tallyMap.has(playerVoteCardinalId)
  ) {
    tallyMap.set(playerVoteCardinalId, (tallyMap.get(playerVoteCardinalId) ?? 0) + 1);
  }

  const tallies: PapalElectionTally[] = candidates
    .map((c) => ({
      candidateId: c.id,
      candidateName: c.name,
      factionId: c.factionId,
      votes: tallyMap.get(c.id) ?? 0,
    }))
    .sort((a, b) => b.votes - a.votes);

  const winnerCard = candidates.find((c) => c.id === tallies[0].candidateId) ?? candidates[0];
  const runnerUpCard = candidates.find((c) => c.id === tallies[1]?.candidateId) ?? winnerCard;

  const regnalPool = POPE_REGNAL_NAMES.filter((n) => n !== papacy.currentPopeName);
  const newPopeName = regnalPool[Math.floor(Math.random() * regnalPool.length)] ?? 'Pope Innocent III';
  const newDisposition = DISPOSITIONS[Math.floor(Math.random() * DISPOSITIONS.length)];

  // Remove winning cardinal from college so a new cardinal fills their seat
  papacy.cardinals = papacy.cardinals.filter((c) => c.id !== winnerCard.id);
  papacy.currentPopeName = newPopeName;
  papacy.popeFactionId = winnerCard.factionId;
  papacy.popeAge = Math.min(72, Math.max(48, winnerCard.age));
  papacy.popeReignStartYear = state.year;
  papacy.popePiety = winnerCard.piety;
  papacy.popeDisposition = newDisposition;
  papacy.pendingConclave = false;
  papacy.conclaveCandidates = [];

  // Sync rulerName on Papal States faction so diplomacy & tooltips match the live Pope!
  if (state.factions.papal) {
    state.factions.papal.rulerName = newPopeName;
  }

  const result: PapalElectionResult = {
    year: state.year,
    popeName: newPopeName,
    popeFactionId: winnerCard.factionId,
    popeAge: papacy.popeAge,
    runnerUpName: runnerUpCard.name,
    runnerUpFactionId: runnerUpCard.factionId,
    tallies,
    playerVotedForId: playerVoteCardinalId,
  };
  papacy.lastElection = result;

  // Apply real Medieval II election rewards & penalties!
  let outcomeNote = '';
  const winnerFaction = state.factions[winnerCard.factionId];
  if (winnerFaction) {
    winnerFaction.popeFavor = 100;
    winnerFaction.excommunicated = false;
    winnerFaction.gold += 800;
    winnerFaction.chivalry = Math.min(100, winnerFaction.chivalry + 8);
  }
  if (playerFaction.religion === 'catholic') {
    if (winnerCard.factionId === playerId) {
      outcomeNote = ` Your own Cardinal ascended! Favor 100, +800g papal tithe!`;
    } else if (playerVoteCardinalId === winnerCard.id) {
      playerFaction.popeFavor = Math.min(100, playerFaction.popeFavor + 22);
      outcomeNote = ` You backed the victor (+22 Papal Favor).`;
    } else if (playerVoteCardinalId) {
      playerFaction.popeFavor = Math.max(0, playerFaction.popeFavor - 10);
      outcomeNote = ` Your rival won the tiara (-10 Papal Favor).`;
    }
  }

  // Replenish the vacated cardinal seat immediately
  replenishCardinals(state);

  addChronicle(
    state,
    'papacy',
    `Habemus Papam: ${newPopeName}!`,
    `${winnerCard.name} (${winnerFaction?.shortName ?? 'Papacy'}) elected with ${tallies[0].votes} votes.${outcomeNote}`,
    [winnerCard.factionId, 'papal'],
    'rome'
  );

  // If currently showing the conclave event, replace it with the Habemus Papam result!
  if (state.pendingEvent?.kind === 'conclave') {
    state.pendingEvent = {
      id: `ev_habemus_${state.year}_${state.turnNumber ?? 1}`,
      title: `Habemus Papam: ${newPopeName}`,
      subtitle: `Conclave Concluded · ${getPapalDispositionLabel(newDisposition)}`,
      body: `White smoke rises above St. Peter's! ${winnerCard.name} of ${winnerFaction?.name ?? 'Rome'} has been elected with ${tallies[0].votes} votes (${runnerUpCard.name} finished second with ${tallies[1]?.votes ?? 0}).${outcomeNote}`,
      artUrl: EVENT_ART_DIPLOMACY,
      tone: 'diplomacy',
      kind: 'standard',
      effectsSummary: tallies.map(
        (t) => `${t.candidateName} (${state.factions[t.factionId]?.shortName ?? t.factionId}): ${t.votes} votes`
      ),
    };
  }

  return {
    ok: true,
    message: `${newPopeName} (${winnerFaction?.shortName ?? 'Rome'}) elected with ${tallies[0].votes} votes!${outcomeNote}`,
    result,
  };
}

function replenishCardinals(state: GameState) {
  const papacy = ensurePapacyState(state);
  const catholics = getCatholicFactions(state);
  if (catholics.length === 0) return;

  const used = new Set(papacy.cardinals.map((c) => c.name));
  while (papacy.cardinals.length < 12) {
    // Weight toward pious realms with more Abbeys & higher Papal Favor
    let bestFid = catholics[0];
    let bestScore = -1;
    for (const fid of catholics) {
      const f = state.factions[fid];
      const existingCount = papacy.cardinals.filter((c) => c.factionId === fid).length;
      const abbeyScore = state.settlements
        .filter((s) => s.ownerId === fid)
        .reduce((sum, s) => sum + s.buildings.abbey, 0);
      const score = (fid === 'papal' ? 14 : 0) + abbeyScore * 2 + f.popeFavor * 0.14 - existingCount * 6 + Math.random() * 5;
      if (score > bestScore) {
        bestScore = score;
        bestFid = fid;
      }
    }
    papacy.cardinals.push({
      id: `card_${bestFid}_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
      name: pickCardinalName(used, Math.floor(Math.random() * CARDINAL_FIRST_NAMES.length)),
      factionId: bestFid,
      piety: 4 + Math.floor(Math.random() * 5),
      age: 36 + Math.floor(Math.random() * 14),
      isPreferati: false,
    });
  }
  refreshPreferati(papacy);
}

/**
 * Steps Pope aging, Cardinals, Conclaves, Crusades, AI Crusaders, and Papal Missions each turn.
 */
export function stepPapacyAndCrusadeTurn(state: GameState, summary: string[]) {
  const papacy = ensurePapacyState(state);
  const turn = state.turnNumber ?? 1;

  if (papacy.crusadeCooldownTurns > 0) papacy.crusadeCooldownTurns--;

  // 1. Age Pope & Cardinals (+2 yrs/turn matching Medieval II timeline)
  papacy.popeAge += YEARS_PER_TURN;
  for (let i = papacy.cardinals.length - 1; i >= 0; i--) {
    const c = papacy.cardinals[i];
    c.age += YEARS_PER_TURN;
    // Slight chance pious cardinals grow wiser
    if (c.piety < 10 && Math.random() < 0.08) c.piety++;
    if (c.age >= 68 && Math.random() < (c.age - 65) * 0.11) {
      papacy.cardinals.splice(i, 1);
    }
  }
  replenishCardinals(state);

  // 2. Check Pope natural death -> trigger Papal Conclave!
  if (!papacy.pendingConclave && papacy.popeAge >= 62 && Math.random() < (papacy.popeAge - 60) * 0.095) {
    summary.push(`PAPAL CONCLAVE: ${papacy.currentPopeName} passed away at age ${papacy.popeAge}!`);
    triggerPapalConclave(state);
  }

  // 3. Active Crusade progression: expiration & stagnant crusader warnings/desertion
  if (state.crusade && state.crusadeTargetId) {
    const target = state.settlements.find((s) => s.id === state.crusadeTargetId);
    if (!target) {
      state.crusade = null;
      state.crusadeTargetId = null;
    } else if (state.factions[target.ownerId]?.religion === 'catholic' && !state.factions[target.ownerId]?.excommunicated) {
      // Target returned to Catholic hands diplomatically!
      state.crusade = null;
      state.crusadeTargetId = null;
      papacy.crusadeCooldownTurns = 6;
      for (const a of state.armies) { a.isCrusading = false; a.crusadeStagnation = 0; }
      summary.push(`Crusade ended: ${target.name} is now in Catholic hands.`);
    } else if (turn >= state.crusade.expiresTurn) {
      // Failed crusade
      for (const fid of state.crusade.joinedFactionIds) {
        if (state.factions[fid]) {
          state.factions[fid].popeFavor = Math.max(0, state.factions[fid].popeFavor - 12);
        }
      }
      for (const a of state.armies) { a.isCrusading = false; a.crusadeStagnation = 0; }
      addChronicle(
        state,
        'papacy',
        `Crusade for ${target.name} Fails`,
        `After years of struggle, Christendom could not seize ${target.name}.`,
        ['papal'],
        target.id
      );
      enqueueEvent(state, {
        id: `ev_crusade_fail_${turn}`,
        title: `Crusade for ${target.name} Fails`,
        subtitle: `Papal Mandate Expired · ${state.year} AD`,
        body: `The banners of Christendom have drifted home without taking ${target.name}. ${papacy.currentPopeName} mourns the missed calling and will wait before proclaiming another holy war.`,
        artUrl: EVENT_ART_SIEGE,
        tone: 'warning',
        kind: 'crusade',
      });
      state.crusade = null;
      state.crusadeTargetId = null;
      papacy.crusadeCooldownTurns = 8;
    } else {
      // Check stagnation on crusading armies
      for (const a of state.armies) {
        if (!a.isCrusading) continue;
        if (a.targetSettlementId === target.id || target.siegedByArmyId === a.id || a.isMarching) {
          a.crusadeStagnation = 0;
        } else {
          a.crusadeStagnation = (a.crusadeStagnation ?? 0) + 1;
          if (a.crusadeStagnation >= 3 && a.regiments.length > 2) {
            a.regiments.pop();
            a.crusadeStagnation = 1;
            if (a.ownerId === state.playerFactionId) {
              summary.push(`CRUSADE DESERTION: ${a.name} stalled — zealous troops abandoned the march!`);
            }
          }
        }
      }
    }
  } else if (
    !papacy.pendingConclave &&
    papacy.crusadeCooldownTurns === 0 &&
    turn >= 8 &&
    papacy.popeDisposition === 'crusader' &&
    Math.random() < 0.08
  ) {
    // AI Crusader Pope occasionally proclaims a fresh Crusade against Jerusalem/Antioch/Damascus/Cairo!
    const validTargets = CRUSADE_CANDIDATE_IDS
      .map((id) => state.settlements.find((s) => s.id === id))
      .filter((s): s is Settlement => Boolean(s && state.factions[s.ownerId]?.religion !== 'catholic'));
    if (validTargets.length > 0) {
      const pick = validTargets[0];
      proclaimCrusade(state, 'papal', pick.id, { freeEvent: true, rewardGold: 2500, durationTurns: 12 });
      summary.push(`CRUSADE PROCLAIMED: ${papacy.currentPopeName} calls Christendom to ${pick.name}!`);
    }
  }

  // 4. Evaluate & generate Papal Missions for Catholic player
  const player = state.factions[state.playerFactionId];
  if (player.religion === 'catholic' && !player.isEliminated) {
    // Expire or complete active missions
    for (let i = papacy.papalMissions.length - 1; i >= 0; i--) {
      const m = papacy.papalMissions[i];
      if (m.kind === 'ceasefire' && m.targetFactionId) {
        if (!isAtWar(state, player.id, m.targetFactionId)) {
          player.gold += m.rewardGold;
          player.popeFavor = Math.min(100, player.popeFavor + m.rewardFavor);
          summary.push(`Papal Mission Completed: Peace kept with ${state.factions[m.targetFactionId].shortName} (+${m.rewardGold}g, +${m.rewardFavor} Favor)!`);
          papacy.papalMissions.splice(i, 1);
          continue;
        }
      }
      if (m.kind === 'build_church') {
        const hasChurch = state.settlements.some((s) => s.ownerId === player.id && s.buildings.abbey >= 2);
        if (hasChurch) {
          player.gold += m.rewardGold;
          player.popeFavor = Math.min(100, player.popeFavor + m.rewardFavor);
          summary.push(`Papal Mission Completed: Abbey consecrated (+${m.rewardGold}g, +${m.rewardFavor} Favor)!`);
          papacy.papalMissions.splice(i, 1);
          continue;
        }
      }
      if (turn >= m.deadlineTurn) {
        player.popeFavor = Math.max(0, player.popeFavor - m.penaltyFavor);
        summary.push(`Papal Mission Expired: ${m.title} (-${m.penaltyFavor} Papal Favor).`);
        papacy.papalMissions.splice(i, 1);
      }
    }

    // Issue a fresh papal mission every ~7 turns if none active
    if (papacy.papalMissions.length === 0 && turn >= 3 && turn % 7 === 0) {
      if (state.crusadeTargetId) {
        const t = state.settlements.find((s) => s.id === state.crusadeTargetId);
        if (t) {
          papacy.papalMissions.push({
            id: `pm_crus_${turn}`,
            kind: 'join_crusade',
            title: `Join the Crusade for ${t.name}`,
            description: `Have a field army of 4+ regiments Take the Cross before turn ${turn + 5}.`,
            deadlineTurn: turn + 5,
            rewardGold: 650,
            rewardFavor: 20,
            penaltyFavor: 12,
          });
        }
      } else {
        const catholicFoe = (Object.keys(state.factions) as FactionId[]).find(
          (fid) => fid !== player.id && fid !== 'rebels' && !state.factions[fid].isEliminated && state.factions[fid].religion === 'catholic' && isAtWar(state, player.id, fid)
        );
        if (catholicFoe) {
          const foeName = state.factions[catholicFoe].shortName;
          papacy.papalMissions.push({
            id: `pm_peace_${turn}`,
            kind: 'ceasefire',
            title: `Cease Hostilities with ${foeName}`,
            description: `${papacy.currentPopeName} commands peace with fellow Catholic ${foeName} within 5 turns.`,
            targetFactionId: catholicFoe,
            deadlineTurn: turn + 5,
            rewardGold: 500,
            rewardFavor: 18,
            penaltyFavor: 18,
          });
        } else {
          papacy.papalMissions.push({
            id: `pm_abbey_${turn}`,
            kind: 'build_church',
            title: `Build an Abbey (Lv.2)`,
            description: `Strengthen the faith by raising an Abbey to Lv.2 in any holding within 6 turns.`,
            deadlineTurn: turn + 6,
            rewardGold: 450,
            rewardFavor: 16,
            penaltyFavor: 8,
          });
        }
      }
    }
  }
}

interface HistoricalEventDef {
  id: string;
  year: number;
  title: string;
  subtitle: string;
  art: () => string;
  tone: PendingEventData['tone'];
  run: (state: GameState) => { body: string; effects: string[] };
}

const HISTORICAL_EVENTS: HistoricalEventDef[] = [
  {
    id: 'm2_first_crusade_1096',
    year: 1096,
    title: 'Council of Clermont · First Crusade',
    subtitle: 'Deus Vult · 1096 AD',
    art: () => EVENT_ART_SIEGE,
    tone: 'siege',
    run: (state) => {
      const jer = state.settlements.find((s) => s.id === 'jerusalem');
      if (jer && state.factions[jer.ownerId]?.religion !== 'catholic' && !state.crusadeTargetId) {
        proclaimCrusade(state, 'papal', 'jerusalem', { freeEvent: true, rewardGold: 2500, durationTurns: 14 });
        return {
          body: 'At Clermont, Rome cries "Deus Vult!" Thousands of knights sew crimson crosses onto their surcoats and march east toward Jerusalem.',
          effects: ['Active Crusade proclaimed for Jerusalem!', '+8 Chivalry for all Catholic crowns'],
        };
      }
      for (const f of Object.values(state.factions)) {
        if (f.religion === 'catholic' && !f.isEliminated) f.popeFavor = Math.min(100, f.popeFavor + 10);
      }
      return {
        body: 'Pilgrims and crusading knights stream through Europe toward the Holy Land, swelling the prestige of Rome.',
        effects: ['+10 Papal Favor for all Catholic realms'],
      };
    },
  },
  {
    id: 'm2_second_crusade_1144',
    year: 1144,
    title: 'Second Crusade Preached',
    subtitle: 'St. Bernard Calls the Kings · 1144 AD',
    art: () => EVENT_ART_SIEGE,
    tone: 'diplomacy',
    run: (state) => {
      for (const f of Object.values(state.factions)) {
        if (!f.isEliminated) f.manpower += 350;
      }
      const target = ['jerusalem', 'antioch', 'damascus'].find((id) => {
        const s = state.settlements.find((st) => st.id === id);
        return s && state.factions[s.ownerId]?.religion !== 'catholic';
      });
      if (target && !state.crusadeTargetId) {
        proclaimCrusade(state, 'papal', target, { freeEvent: true, rewardGold: 2500, durationTurns: 12 });
      }
      return {
        body: 'Fiery sermons sweep France, Germany, and the Mediterranean, inspiring nobles to rally new levies across Christendom and the Levant.',
        effects: ['+350 Manpower to all standing realms', target ? `Crusade zeal focused on ${target.toUpperCase()}` : 'High religious fervor across Europe'],
      };
    },
  },
  {
    id: 'm2_saladin_hattin_1187',
    year: 1187,
    title: 'The Horns of Hattin',
    subtitle: 'Triumph in the Levant · 1187 AD',
    art: () => EVENT_ART_VICTORY,
    tone: 'siege',
    run: (state) => {
      for (const fid of ['egypt', 'turks', 'moors'] as FactionId[]) {
        const f = state.factions[fid];
        if (f && !f.isEliminated) {
          f.gold += 800;
          f.chivalry = Math.min(100, f.chivalry + 10);
        }
      }
      return {
        body: 'Masterful desert warfare stuns the Crusader states! Word spreads from Cairo to Paris, prompting rulers to prepare fresh campaigns across the sea.',
        effects: ['+800g & +10 Chivalry to Egypt, Turks & Moors', 'Christendom eyes a Third Crusade'],
      };
    },
  },
  {
    id: 'm2_magna_carta_1215',
    year: 1215,
    title: 'The Great Charter & Guild Reforms',
    subtitle: 'Law of the Realm · 1215 AD',
    art: () => EVENT_ART_DIPLOMACY,
    tone: 'diplomacy',
    run: (state) => {
      for (const s of state.settlements) {
        if (state.factions[s.ownerId]?.religion === 'catholic') {
          s.publicOrder = Math.min(100, s.publicOrder + 8);
        }
      }
      state.factions[state.playerFactionId].gold += 600;
      return {
        body: 'Barons and burghers across Europe demand written charters limiting royal abuses, calming unrest and invigorating merchant guilds.',
        effects: ['+8 Public Order across Catholic cities', '+600g guild charter windfall'],
      };
    },
  },
  {
    id: 'm2_mongol_rumors_1220',
    year: 1220,
    title: 'Rumors of the Mongol Horde',
    subtitle: 'Storm From the Steppe · 1220 AD',
    art: () => EVENT_ART_SIEGE,
    tone: 'warning',
    run: (state) => {
      for (const fid of ['rus', 'poland', 'hungary', 'byzantine', 'turks'] as FactionId[]) {
        const f = state.factions[fid];
        if (f && !f.isEliminated) {
          f.gold += 700;
          f.manpower += 600;
        }
      }
      return {
        body: 'Terrified merchants arrive from the Volga warning of swift horse archers uniting under the Great Khan. Eastern courts rush to raise border levies and strengthen stone fortresses.',
        effects: ['+700g & +600 Manpower to Rus, Poland, Hungary, Byzantium & Turks', 'Fortify eastern borders!'],
      };
    },
  },
  {
    id: 'm2_gunpowder_1290',
    year: 1290,
    title: 'Gunpowder Is Discovered',
    subtitle: 'Black Powder & Bombards · 1290 AD',
    art: () => EVENT_ART_GUNPOWDER,
    tone: 'victory',
    run: (state) => {
      state.gunpowderUnlocked = true;
      state.artilleryEra = Math.max(1, state.artilleryEra ?? 0) as 0 | 1 | 2 | 3;
      for (const f of Object.values(state.factions)) {
        if (f.isEliminated || f.id === 'rebels') continue;
        f.gold += 500;
        f.manpower += 400;
      }
      return {
        body: 'Alchemists reveal the secret of black powder across the great workshops of Europe and the East! Cities may now construct Alchemists & Gunsmiths to muster Handgunners and iron Bombards.',
        effects: [
          'Unlocks Gunsmith Lv.1 (Alchemist) in all settlements',
          'Unlocks Handgunners & Royal Bombards',
          '+500g & +400 Manpower to every realm',
        ],
      };
    },
  },
  {
    id: 'm2_plate_artillery_1340',
    year: 1340,
    title: 'Cannon Founders & Partial Plate',
    subtitle: 'Heavy Armourers & Arquebuses · 1340 AD',
    art: () => EVENT_ART_PLATE_ARMOUR,
    tone: 'victory',
    run: (state) => {
      state.gunpowderUnlocked = true;
      state.artilleryEra = Math.max(2, state.artilleryEra ?? 0) as 0 | 1 | 2 | 3;
      state.plateEra = Math.max(1, state.plateEra ?? 0) as 0 | 1 | 2 | 3;
      for (const f of Object.values(state.factions)) {
        if (f.isEliminated || f.id === 'rebels') continue;
        f.gold += 450;
      }
      return {
        body: 'Master bronze founders cast trunnioned Field Cannons while steel smiths forge articulated Partial Plate harnesses! Matchlock Arquebusiers take the field alongside armored knights.',
        effects: [
          'Unlocks Gunsmith Lv.2 (Cannon Maker): Arquebusiers & Field Cannon',
          'Unlocks Armourer Lv.4 (Heavy Armourer): Partial Plate Tier',
          '+450g royal foundry grant',
        ],
      };
    },
  },
  {
    id: 'm2_hundred_years_1337',
    year: 1337,
    title: 'Shadows of the Hundred Years’ War',
    subtitle: 'Claim to the Crown · 1337 AD',
    art: () => EVENT_ART_DIPLOMACY,
    tone: 'warning',
    run: (state) => {
      const rel = getRelation(state, 'england', 'france');
      if (rel) {
        rel.attitude = Math.max(-100, rel.attitude - 30);
        rel.recentGrievance += 18;
      }
      if (!state.factions.england.isEliminated) state.factions.england.manpower += 650;
      if (!state.factions.france.isEliminated) state.factions.france.manpower += 650;
      return {
        body: 'Dynastic claims over the French throne ignite fierce rivalry across the English Channel. Longbowmen and heavily armored knights muster in record numbers.',
        effects: ['England–France relations drop by -30', '+650 Manpower to both England and France'],
      };
    },
  },
  {
    id: 'm2_black_death_1348',
    year: 1348,
    title: 'The Black Death Sweeps Europe',
    subtitle: 'Great Pestilence · 1348 AD',
    art: () => EVENT_ART_SIEGE,
    tone: 'warning',
    run: (state) => {
      for (const s of state.settlements) {
        s.publicOrder = Math.max(25, s.publicOrder - 10);
        s.population = Math.max(800, Math.round(s.population * 0.92));
      }
      for (const f of Object.values(state.factions)) {
        if (f.id === 'rebels' || f.isEliminated) continue;
        f.gold = Math.max(0, f.gold - Math.min(400, Math.round(f.gold * 0.08)));
      }
      return {
        body: 'Plague ships dock in Messina, Venice, and Marseille. Bells toll ceaselessly across crowded cities as trade slows and terrified citizens shutter their gates.',
        effects: ['-10 Public Order & -8% population in cities', '-8% treasury disruption (capped at 400g)'],
      };
    },
  },
  {
    id: 'm2_renaissance_1380',
    year: 1380,
    title: 'Dawn of the Renaissance',
    subtitle: 'Banking, Art & Civic Pride · 1380 AD',
    art: () => EVENT_ART_VICTORY,
    tone: 'victory',
    run: (state) => {
      for (const f of Object.values(state.factions)) {
        if (f.id === 'rebels' || f.isEliminated) continue;
        const cities = state.settlements.filter((s) => s.ownerId === f.id).length;
        if (cities >= 5 || ['venice', 'milan', 'sicily', 'papal'].includes(f.id)) {
          f.gold += 1000;
        }
      }
      for (const s of state.settlements) {
        if (s.tier >= 3) s.publicOrder = Math.min(100, s.publicOrder + 10);
      }
      return {
        body: 'Scholars revive classical engineering, banking houses finance grand cathedrals, and wealthy Italian republics flourish with unprecedented splendor.',
        effects: ['+1,000g to Italian & major realms (5+ holdings)', '+10 Public Order in Tier 3+ cities'],
      };
    },
  },
  {
    id: 'm2_gothic_culverin_1400',
    year: 1400,
    title: 'Culverins, Organ Guns & Gothic Plate',
    subtitle: 'High Forge & Artillery · 1400 AD',
    art: () => EVENT_ART_GUNPOWDER,
    tone: 'victory',
    run: (state) => {
      state.gunpowderUnlocked = true;
      state.artilleryEra = 3;
      state.plateEra = Math.max(2, state.plateEra ?? 0) as 0 | 1 | 2 | 3;
      for (const f of Object.values(state.factions)) {
        if (f.isEliminated || f.id === 'rebels') continue;
        f.gold += 600;
      }
      return {
        body: 'Master Armourers hammer gleaming fluted Full Gothic Plate across Germany and Italy, while Royal Foundries turn out long-range Culverins, multi-barrel Ribault organ guns, and arcing Siege Mortars!',
        effects: [
          'Unlocks Gunsmith Lv.3 (Royal Cannon Foundry): Culverin, Ribault & Mortar',
          'Unlocks Armourer Lv.5 (Master Armourer): Full Gothic Plate',
          'Ottoman Janissary Musketeers unlocked for the Turks',
        ],
      };
    },
  },
  {
    id: 'm2_constantinople_1453',
    year: 1453,
    title: 'Fate of Constantinople',
    subtitle: 'The Queen of Cities & The Great Basilisk · 1453 AD',
    art: () => EVENT_ART_GUNPOWDER,
    tone: 'victory',
    run: (state) => {
      state.gunpowderUnlocked = true;
      state.artilleryEra = 3;
      state.plateEra = Math.max(2, state.plateEra ?? 0) as 0 | 1 | 2 | 3;
      const c = state.settlements.find((s) => s.id === 'constantinople');
      const holder = c ? state.factions[c.ownerId] : undefined;
      if (holder) holder.gold += 1200;
      return {
        body: holder
          ? `Colossal bronze Basilisks and Grand Bombards echo across the Bosphorus. ${holder.name} holds the jewel of the ancient world, heralding the doom of tall medieval stone walls!`
          : 'Great bronze Basilisks thunder along the Golden Horn as stone castles give way to the cannon age.',
        effects: [
          'Unlocks Basilisk & Ottoman Grand Bombard heavy siege guns',
          holder ? `${holder.shortName} gains +1,200g imperial customs` : 'Imperial trade reshapes the East',
        ],
      };
    },
  },
  {
    id: 'm2_muskets_renaissance_1470',
    year: 1470,
    title: 'Matchlock Muskets & Renaissance Plate',
    subtitle: 'Dawn of Pike & Shot · 1470 AD',
    art: () => EVENT_ART_GUNPOWDER,
    tone: 'victory',
    run: (state) => {
      state.gunpowderUnlocked = true;
      state.artilleryEra = 3;
      state.plateEra = 3;
      for (const f of Object.values(state.factions)) {
        if (f.isEliminated || f.id === 'rebels') continue;
        f.gold += 650;
      }
      return {
        body: 'Heavy fire-by-rank Musketeers and wheellock Pistolier cavalry reshape European warfare, while Armour Foundries craft mirror-polished Advanced Renaissance Plate harnesses capable of turning glancing blows.',
        effects: [
          'Unlocks Musketeers (fire-by-rank) & Pistoliers / Reiters',
          'Unlocks Armourer Lv.6 (Armour Foundry): Advanced Renaissance Plate',
          '+650g treasury grant to all realms',
        ],
      };
    },
  },
  {
    id: 'm2_new_world_1492',
    year: 1492,
    title: 'The Age of Exploration',
    subtitle: 'The World Is Round · 1492 AD',
    art: () => EVENT_ART_VICTORY,
    tone: 'victory',
    run: (state) => {
      const recipients: string[] = [];
      for (const f of Object.values(state.factions)) {
        if (f.id === 'rebels' || f.isEliminated) continue;
        const ports = state.settlements.filter((s) => s.ownerId === f.id && s.hasPort).length;
        if (ports > 0) {
          const bonus = 600 + ports * 300;
          f.gold += bonus;
          recipients.push(f.shortName);
        }
      }
      return {
        body: 'Oceanic caravels brave uncharted western seas! Ports swell with exotic spices, timber, and New World silver as the Medieval era draws to a triumphant close.',
        effects: [`Maritime realms gain +600g + 300g per port`, `${recipients.slice(0, 5).join(', ')} reap the trade winds`],
      };
    },
  },
];

export function checkHistoricalEvents(state: GameState, summary: string[]) {
  state.triggeredEvents = state.triggeredEvents ?? [];
  for (const def of HISTORICAL_EVENTS) {
    if (state.year >= def.year && !state.triggeredEvents.includes(def.id)) {
      state.triggeredEvents.push(def.id);
      const outcome = def.run(state);
      summary.push(`HISTORIC EVENT (${def.year} AD): ${def.title}`);
      addChronicle(state, 'diplomacy', def.title, outcome.body, [state.playerFactionId]);
      // Don't double-queue the First Crusade event if proclaimCrusade already queued its rich crusade card
      if (!(def.id === 'm2_first_crusade_1096' && state.pendingEvent?.kind === 'crusade')) {
        enqueueEvent(state, {
          id: def.id,
          title: def.title,
          subtitle: def.subtitle,
          body: outcome.body,
          artUrl: def.art(),
          tone: def.tone,
          kind: 'historical',
          effectsSummary: outcome.effects,
        });
      }
    }
  }
}
