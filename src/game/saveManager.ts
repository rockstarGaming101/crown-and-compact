import { GameState, SaveSlotMeta } from './types';
import { getFactionSettlements } from './diplomacyEngine';

export const MAX_MANUAL_SLOTS = 10;
const INDEX_KEY = 'crown_compact_m2_saves_index_v1';
const SLOT_PREFIX = 'crown_compact_m2_slot_';

export const AUTOSAVE_SLOT_ID = 'autosave';

function readIndex(): Record<string, SaveSlotMeta> {
  try {
    const raw = localStorage.getItem(INDEX_KEY);
    if (!raw) return {};
    return JSON.parse(raw) as Record<string, SaveSlotMeta>;
  } catch {
    return {};
  }
}

function writeIndex(idx: Record<string, SaveSlotMeta>) {
  try {
    localStorage.setItem(INDEX_KEY, JSON.stringify(idx));
  } catch {
    // ignore quota issues
  }
}

export function listSaveSlots(): Array<{ slotId: string; meta: SaveSlotMeta | null; isAutosave: boolean }> {
  const idx = readIndex();
  const list: Array<{ slotId: string; meta: SaveSlotMeta | null; isAutosave: boolean }> = [
    { slotId: AUTOSAVE_SLOT_ID, meta: idx[AUTOSAVE_SLOT_ID] ?? null, isAutosave: true },
  ];
  for (let i = 1; i <= MAX_MANUAL_SLOTS; i++) {
    const id = `slot_${i}`;
    list.push({ slotId: id, meta: idx[id] ?? null, isAutosave: false });
  }
  return list;
}

export function hasAnySave(): boolean {
  const idx = readIndex();
  return Object.keys(idx).length > 0;
}

export function getLatestSaveId(): string | null {
  const idx = readIndex();
  const entries = Object.values(idx);
  if (entries.length === 0) return null;
  entries.sort((a, b) => new Date(b.savedAt).getTime() - new Date(a.savedAt).getTime());
  return entries[0].slotId;
}

export function saveCampaignToSlot(state: GameState, slotId: string, customLabel?: string): { ok: boolean; meta?: SaveSlotMeta } {
  try {
    const player = state.factions[state.playerFactionId];
    const cleanState: GameState = { ...state, activeBattle: null };
    localStorage.setItem(`${SLOT_PREFIX}${slotId}`, JSON.stringify(cleanState));
    const meta: SaveSlotMeta = {
      slotId,
      label: customLabel?.trim() || (slotId === AUTOSAVE_SLOT_ID ? 'Autosave' : `${player.shortName} · Turn ${state.turnNumber ?? 1}`),
      isAutosave: slotId === AUTOSAVE_SLOT_ID,
      factionId: player.id,
      factionName: player.name,
      rulerName: player.rulerName,
      portraitUrl: player.portraitUrl,
      turnNumber: state.turnNumber ?? 1,
      year: state.year,
      season: state.season,
      gold: Math.round(player.gold),
      provinces: getFactionSettlements(state, player.id).length,
      savedAt: new Date().toISOString(),
    };
    const idx = readIndex();
    idx[slotId] = meta;
    writeIndex(idx);
    return { ok: true, meta };
  } catch {
    return { ok: false };
  }
}

export function loadCampaignFromSlot(slotId: string): GameState | null {
  try {
    const raw = localStorage.getItem(`${SLOT_PREFIX}${slotId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as GameState;
    if (!parsed.factions || !parsed.settlements) return null;
    // Backfill turn-based defaults cleanly
    parsed.turnNumber = parsed.turnNumber ?? 1;
    parsed.lastTurnSummary = parsed.lastTurnSummary ?? [];
    for (const a of parsed.armies) {
      if (a.maxMovePoints == null) a.maxMovePoints = 100;
      if (a.movePoints == null) a.movePoints = a.maxMovePoints;
    }
    for (const s of parsed.settlements) {
      s.taxLevel = s.taxLevel ?? 'normal';
      s.constructionQueue = s.constructionQueue ?? [];
      s.recruitmentQueue = s.recruitmentQueue ?? [];
      if (s.governorId === undefined) s.governorId = null;
      if (s.autoManage && s.autoManage.policy === undefined) {
        s.autoManage.policy = 'balanced';
      }
    }
    return parsed;
  } catch {
    return null;
  }
}

export function deleteSaveSlot(slotId: string) {
  try {
    localStorage.removeItem(`${SLOT_PREFIX}${slotId}`);
    const idx = readIndex();
    delete idx[slotId];
    writeIndex(idx);
  } catch {
    // ignore
  }
}

export function clearAllSaves() {
  try {
    const idx = readIndex();
    for (const id of Object.keys(idx)) {
      localStorage.removeItem(`${SLOT_PREFIX}${id}`);
    }
    localStorage.removeItem(`${SLOT_PREFIX}${AUTOSAVE_SLOT_ID}`);
    for (let i = 1; i <= MAX_MANUAL_SLOTS; i++) {
      localStorage.removeItem(`${SLOT_PREFIX}slot_${i}`);
    }
    localStorage.removeItem(INDEX_KEY);
  } catch {
    // ignore
  }
}
