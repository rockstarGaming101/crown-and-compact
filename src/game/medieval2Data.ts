import { FactionId, GameState } from './types';
import { getControlledWithVassalsCount } from './diplomacyEngine';

export const BATTLE_BACKDROP_TEMPERATE =
  '/src/assets/images/battle_field_grass_iso_1797845127439.jpg';
export const BATTLE_BACKDROP_ARID =
  '/src/assets/images/battle_field_desert_iso_1797845126912.jpg';
export const BATTLE_BACKDROP_SIEGE =
  '/src/assets/images/battle_field_siege_iso_1797845129139.jpg';

export const EVENT_ART_VICTORY =
  '/src/assets/images/event_battle_victory_v2_1798365076769.jpg';
export const EVENT_ART_DIPLOMACY =
  '/src/assets/images/event_diplomacy_council_v2_1798365076280.jpg';
export const EVENT_ART_SIEGE =
  '/src/assets/images/event_crusade_siege_v2_1798365076963.jpg';
export const EVENT_ART_GUNPOWDER =
  '/src/assets/images/event_gunpowder_siege_1798365072913.jpg';
export const EVENT_ART_PLATE_ARMOUR =
  '/src/assets/images/event_plate_armour_smithy_1798365076036.jpg';

export type CampaignMode = 'long' | 'short';

export interface M2VictoryRule {
  longRegions: number;
  longTargets: string[]; // settlement IDs that must be controlled or vassal-held
  longTargetLabels: string[];
  shortRegions: number;
  shortOutlast: FactionId[]; // rival factions that must be eliminated or vassalized
  shortSummary: string;
  longSummary: string;
}

export const M2_VICTORY_CONDITIONS: Record<FactionId, M2VictoryRule> = {
  england: {
    longRegions: 45, longTargets: ['jerusalem'], longTargetLabels: ['Jerusalem'],
    shortRegions: 15, shortOutlast: ['scotland', 'france'],
    shortSummary: 'Hold 15 regions and outlast Scotland & France',
    longSummary: 'Hold 45 regions including Jerusalem',
  },
  scotland: {
    longRegions: 45, longTargets: ['jerusalem'], longTargetLabels: ['Jerusalem'],
    shortRegions: 15, shortOutlast: ['england'],
    shortSummary: 'Hold 15 regions and outlast England',
    longSummary: 'Hold 45 regions including Jerusalem',
  },
  france: {
    longRegions: 45, longTargets: ['jerusalem'], longTargetLabels: ['Jerusalem'],
    shortRegions: 15, shortOutlast: ['england'],
    shortSummary: 'Hold 15 regions and outlast England',
    longSummary: 'Hold 45 regions including Jerusalem',
  },
  hre: {
    longRegions: 45, longTargets: ['rome'], longTargetLabels: ['Rome'],
    shortRegions: 15, shortOutlast: ['milan', 'denmark'],
    shortSummary: 'Hold 15 regions and outlast Milan & Denmark',
    longSummary: 'Hold 45 regions including Rome',
  },
  spain: {
    longRegions: 45, longTargets: ['jerusalem', 'granada'], longTargetLabels: ['Jerusalem', 'Granada'],
    shortRegions: 15, shortOutlast: ['moors', 'portugal'],
    shortSummary: 'Hold 15 regions and outlast Moors & Portugal',
    longSummary: 'Hold 45 regions including Jerusalem & Granada',
  },
  portugal: {
    longRegions: 45, longTargets: ['jerusalem', 'granada'], longTargetLabels: ['Jerusalem', 'Granada'],
    shortRegions: 15, shortOutlast: ['spain', 'moors'],
    shortSummary: 'Hold 15 regions and outlast Spain & Moors',
    longSummary: 'Hold 45 regions including Jerusalem & Granada',
  },
  venice: {
    longRegions: 45, longTargets: ['constantinople'], longTargetLabels: ['Constantinople'],
    shortRegions: 15, shortOutlast: ['milan', 'byzantine'],
    shortSummary: 'Hold 15 regions and outlast Milan & Byzantium',
    longSummary: 'Hold 45 regions including Constantinople',
  },
  milan: {
    longRegions: 45, longTargets: ['rome'], longTargetLabels: ['Rome'],
    shortRegions: 15, shortOutlast: ['hre', 'venice'],
    shortSummary: 'Hold 15 regions and outlast HRE & Venice',
    longSummary: 'Hold 45 regions including Rome',
  },
  sicily: {
    longRegions: 45, longTargets: ['jerusalem'], longTargetLabels: ['Jerusalem'],
    shortRegions: 15, shortOutlast: ['venice', 'milan'],
    shortSummary: 'Hold 15 regions and outlast Venice & Milan',
    longSummary: 'Hold 45 regions including Jerusalem',
  },
  papal: {
    longRegions: 45, longTargets: ['jerusalem'], longTargetLabels: ['Jerusalem'],
    shortRegions: 15, shortOutlast: ['hre'],
    shortSummary: 'Hold 15 regions and outlast HRE',
    longSummary: 'Hold 45 regions including Jerusalem',
  },
  byzantine: {
    longRegions: 45, longTargets: ['constantinople', 'jerusalem'], longTargetLabels: ['Constantinople', 'Jerusalem'],
    shortRegions: 15, shortOutlast: ['venice', 'turks'],
    shortSummary: 'Hold 15 regions and outlast Venice & Seljuk Turks',
    longSummary: 'Hold 45 regions including Constantinople & Jerusalem',
  },
  poland: {
    longRegions: 45, longTargets: ['jerusalem'], longTargetLabels: ['Jerusalem'],
    shortRegions: 15, shortOutlast: ['hungary', 'rus'],
    shortSummary: 'Hold 15 regions and outlast Hungary & Russia',
    longSummary: 'Hold 45 regions including Jerusalem',
  },
  hungary: {
    longRegions: 45, longTargets: ['jerusalem'], longTargetLabels: ['Jerusalem'],
    shortRegions: 15, shortOutlast: ['poland', 'hre'],
    shortSummary: 'Hold 15 regions and outlast Poland & HRE',
    longSummary: 'Hold 45 regions including Jerusalem',
  },
  denmark: {
    longRegions: 45, longTargets: ['jerusalem'], longTargetLabels: ['Jerusalem'],
    shortRegions: 20, shortOutlast: ['hre'],
    shortSummary: 'Hold 20 regions and outlast HRE',
    longSummary: 'Hold 45 regions including Jerusalem',
  },
  rus: {
    longRegions: 45, longTargets: ['jerusalem'], longTargetLabels: ['Jerusalem'],
    shortRegions: 15, shortOutlast: ['poland', 'hungary'],
    shortSummary: 'Hold 15 regions and outlast Poland & Hungary',
    longSummary: 'Hold 45 regions including Jerusalem',
  },
  turks: {
    longRegions: 45, longTargets: ['constantinople', 'jerusalem'], longTargetLabels: ['Constantinople', 'Jerusalem'],
    shortRegions: 20, shortOutlast: ['byzantine'],
    shortSummary: 'Hold 20 regions and outlast Byzantium',
    longSummary: 'Hold 45 regions including Constantinople & Jerusalem',
  },
  egypt: {
    longRegions: 45, longTargets: ['jerusalem'], longTargetLabels: ['Jerusalem'],
    shortRegions: 15, shortOutlast: ['moors', 'turks'],
    shortSummary: 'Hold 15 regions and outlast Moors & Turks',
    longSummary: 'Hold 45 regions including Jerusalem',
  },
  moors: {
    longRegions: 45, longTargets: ['jerusalem', 'toledo'], longTargetLabels: ['Jerusalem', 'Toledo'],
    shortRegions: 15, shortOutlast: ['spain', 'portugal'],
    shortSummary: 'Hold 15 regions and outlast Spain & Portugal',
    longSummary: 'Hold 45 regions including Jerusalem & Toledo',
  },
  rebels: {
    longRegions: 45, longTargets: ['jerusalem'], longTargetLabels: ['Jerusalem'],
    shortRegions: 15, shortOutlast: [],
    shortSummary: 'Hold 15 regions',
    longSummary: 'Hold 45 regions including Jerusalem',
  },
};

export const CAMPAIGN_START_YEAR = 1080;
export const CAMPAIGN_END_YEAR = 1530;
export const YEARS_PER_TURN = 2;
// Authentic vanilla Medieval II Grand Campaign: 1080 AD → 1530 AD (450 years / 2 yrs per turn = 225 turns)
export const SHORT_CAMPAIGN_TURN_LIMIT = 225;
export const LONG_CAMPAIGN_TURN_LIMIT = 225;

export function getVictoryProgress(state: GameState, factionId: FactionId) {
  const mode: CampaignMode = state.campaignMode ?? 'long';
  const rule = M2_VICTORY_CONDITIONS[factionId] ?? M2_VICTORY_CONDITIONS.england;
  const regionsHeld = getControlledWithVassalsCount(state, factionId);
  const targetRegions = mode === 'short' ? rule.shortRegions : rule.longRegions;
  const turnNumber = state.turnNumber ?? 1;
  const turnLimit = mode === 'short' ? SHORT_CAMPAIGN_TURN_LIMIT : LONG_CAMPAIGN_TURN_LIMIT;
  const turnsRemaining = Math.max(0, turnLimit - turnNumber);
  const deadlineYear = CAMPAIGN_END_YEAR;
  const expired = turnNumber > turnLimit || state.year > deadlineYear;

  const cityStatuses: Array<{ id: string; label: string; held: boolean; ownerName: string }> = [];
  const missingCities: string[] = [];
  if (mode === 'long') {
    rule.longTargets.forEach((sid, idx) => {
      const s = state.settlements.find((st) => st.id === sid);
      if (!s) return;
      const owner = state.factions[s.ownerId];
      const controlled = s.ownerId === factionId || owner?.vassalOf === factionId;
      const label = rule.longTargetLabels[idx] ?? s.name;
      cityStatuses.push({ id: sid, label, held: controlled, ownerName: owner?.shortName ?? s.ownerId });
      if (!controlled) missingCities.push(label);
    });
  }

  const rivalStatuses: Array<{ id: FactionId; name: string; subdued: boolean; statusLabel: string }> = [];
  const remainingRivals: string[] = [];
  if (mode === 'short') {
    for (const rid of rule.shortOutlast) {
      const rf = state.factions[rid];
      if (!rf) continue;
      const subdued = rf.isEliminated || rf.vassalOf === factionId;
      const statusLabel = rf.isEliminated ? 'Eliminated' : rf.vassalOf === factionId ? 'Vassalized' : 'Standing';
      rivalStatuses.push({ id: rid, name: rf.shortName, subdued, statusLabel });
      if (!subdued) remainingRivals.push(rf.shortName);
    }
  }

  const achieved =
    regionsHeld >= targetRegions &&
    missingCities.length === 0 &&
    remainingRivals.length === 0;

  return {
    mode,
    regionsHeld,
    targetRegions,
    turnNumber,
    turnLimit,
    turnsRemaining,
    deadlineYear,
    expired,
    cityStatuses,
    missingCities,
    rivalStatuses,
    remainingRivals,
    achieved,
    summaryText: mode === 'short'
      ? `${rule.shortSummary} by ${deadlineYear} AD`
      : `${rule.longSummary} by ${deadlineYear} AD`,
  };
}
