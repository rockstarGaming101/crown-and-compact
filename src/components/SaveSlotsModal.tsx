import React, { useState } from 'react';
import { Clock, FolderOpen, Save, Trash2, X } from 'lucide-react';
import { GameState, SaveSlotMeta } from '../game/types';
import { clearAllSaves, deleteSaveSlot, listSaveSlots, MAX_MANUAL_SLOTS, saveCampaignToSlot } from '../game/saveManager';
import { sound } from '../game/audioEngine';

interface SaveSlotsModalProps {
  mode: 'both' | 'load';
  state?: GameState;
  onClose: () => void;
  onLoad: (slotId: string) => void;
  onSaved?: (meta: SaveSlotMeta) => void;
}

function formatTime(iso: string): string {
  try {
    const d = new Date(iso);
    return d.toLocaleString(undefined, {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}

export const SaveSlotsModal: React.FC<SaveSlotsModalProps> = ({
  mode,
  state,
  onClose,
  onLoad,
  onSaved,
}) => {
  const [slots, setSlots] = useState(() => listSaveSlots());
  const [label, setLabel] = useState('');
  const [confirmOverwrite, setConfirmOverwrite] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [confirmClearAll, setConfirmClearAll] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  const hasSavedSlots = slots.some((s) => s.meta !== null);
  const refresh = () => setSlots(listSaveSlots());

  const handleSave = (slotId: string, hasExisting: boolean) => {
    if (!state) return;
    if (hasExisting && confirmOverwrite !== slotId) {
      sound.playClick();
      setConfirmOverwrite(slotId);
      return;
    }
    const res = saveCampaignToSlot(state, slotId, label);
    if (res.ok && res.meta) {
      sound.playSeal();
      setLabel('');
      setConfirmOverwrite(null);
      setFeedback(`Saved to ${slotId === 'autosave' ? 'Autosave' : slotId.replace('_', ' ').toUpperCase()}.`);
      refresh();
      onSaved?.(res.meta);
    } else {
      sound.playReject();
      setFeedback('Could not save (storage may be full).');
    }
  };

  const handleDelete = (slotId: string) => {
    if (confirmDelete !== slotId) {
      sound.playClick();
      setConfirmOverwrite(null);
      setConfirmClearAll(false);
      setConfirmDelete(slotId);
      return;
    }
    sound.playClick();
    deleteSaveSlot(slotId);
    setConfirmOverwrite(null);
    setConfirmDelete(null);
    setFeedback(`${slotId === 'autosave' ? 'Autosave' : `Slot ${slotId.split('_')[1]}`} deleted.`);
    refresh();
  };

  const handleClearAll = () => {
    if (!confirmClearAll) {
      sound.playClick();
      setConfirmDelete(null);
      setConfirmOverwrite(null);
      setConfirmClearAll(true);
      return;
    }
    sound.playClick();
    clearAllSaves();
    setConfirmClearAll(false);
    setConfirmDelete(null);
    setConfirmOverwrite(null);
    setFeedback('All saved campaigns deleted.');
    refresh();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/72 backdrop-blur-sm p-3 sm:p-5">
      <div className="w-full max-w-xl max-h-[88dvh] flex flex-col rounded-xl bg-[#18130e] border border-[#c49e5c]/55 shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between px-4 py-3 bg-[#120e0a] border-b border-[#c49e5c]/30 shrink-0">
          <div>
            <h2 className="font-display text-base sm:text-lg font-bold text-[#f6ecd6]">
              {mode === 'load' ? 'Load Campaign' : 'Save & Load Slots'}
            </h2>
            <p className="text-[11px] text-[#b9ab92]">
              {mode === 'load'
                ? 'Choose a saved campaign to resume, or delete old saves.'
                : `${MAX_MANUAL_SLOTS} manual save slots plus autosave. Delete any slot anytime.`}
            </p>
          </div>
          <div className="flex items-center gap-1.5">
            {hasSavedSlots && (
              <button
                onClick={handleClearAll}
                className={`px-2.5 h-8 rounded-lg text-[10.5px] font-bold flex items-center gap-1 border whitespace-nowrap ${
                  confirmClearAll
                    ? 'bg-[#9b3434] border-[#f87171] text-white'
                    : 'bg-[#2a1d1a] border-[#b84a4b]/40 text-[#e8a3a0] hover:bg-[#472424]'
                }`}
              >
                <Trash2 className="w-3 h-3" />
                {confirmClearAll ? 'Confirm Clear' : 'Delete All'}
              </button>
            )}
            <button
              onClick={onClose}
              aria-label="Close save slots"
              className="w-9 h-9 flex items-center justify-center rounded-lg text-[#d6c8ae] hover:bg-[#2a2219]"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Optional Custom Name when Saving */}
        {mode === 'both' && state && (
          <div className="px-4 py-2.5 bg-[#1f1912] border-b border-[#c49e5c]/20 flex items-center gap-2 shrink-0">
            <input
              type="text"
              value={label}
              maxLength={32}
              onChange={(e) => setLabel(e.target.value)}
              placeholder={`Optional label (e.g. Before Siege of Paris)`}
              className="flex-1 px-3 py-2 rounded-lg bg-[#120e0a] border border-[#c49e5c]/30 text-xs text-[#f5ecd9] placeholder:text-[#7f725d] focus:outline-none focus:border-[#dfb85d]"
            />
          </div>
        )}

        {feedback && (
          <div className="px-4 py-1.5 bg-[#2a2216] border-b border-[#c49e5c]/25 text-[11px] font-semibold text-[#f3d78a] shrink-0">
            {feedback}
          </div>
        )}

        {/* Slot List */}
        <div className="flex-1 overflow-y-auto scroll-medieval p-3 space-y-2">
          {slots.map(({ slotId, meta, isAutosave }) => {
            const slotName = isAutosave ? 'Autosave' : `Slot ${slotId.split('_')[1]}`;
            const canSaveHere = mode === 'both' && Boolean(state) && !isAutosave;
            const awaitingConfirm = confirmOverwrite === slotId;

            return (
              <div
                key={slotId}
                className={`flex items-center gap-3 p-2.5 rounded-lg border transition-colors ${
                  meta
                    ? 'bg-[#221c15] border-[#c49e5c]/35'
                    : 'bg-[#15110c] border-[#c49e5c]/15'
                }`}
              >
                {/* Portrait or Empty Crest */}
                {meta ? (
                  <img
                    src={meta.portraitUrl}
                    alt={meta.rulerName}
                    referrerPolicy="no-referrer"
                    className="w-12 h-12 rounded-md object-cover object-top border border-[#c49e5c]/45 shrink-0"
                  />
                ) : (
                  <div className="w-12 h-12 rounded-md bg-[#1d1711] border border-dashed border-[#c49e5c]/25 flex items-center justify-center text-[#7c6f59] text-[10px] font-bold shrink-0">
                    EMPTY
                  </div>
                )}

                {/* Details */}
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2">
                    <span
                      className={`text-[10px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded ${
                        isAutosave
                          ? 'bg-[#362c1e] text-[#e5c26b]'
                          : 'bg-[#2b241c] text-[#cbbda2]'
                      }`}
                    >
                      {slotName}
                    </span>
                    <span className="text-xs font-bold text-[#f6ecd6] truncate">
                      {meta ? meta.label : 'Available Slot'}
                    </span>
                  </div>

                  {meta ? (
                    <>
                      <div className="text-[11px] text-[#d6c8ae] mt-0.5 tabular-nums truncate">
                        {meta.factionName} · Turn {meta.turnNumber} · {meta.season} {meta.year}
                      </div>
                      <div className="flex items-center gap-2.5 text-[10px] text-[#a99b83] mt-0.5 tabular-nums">
                        <span className="text-[#f0cb72]">{meta.gold}g</span>
                        <span>{meta.provinces} prov</span>
                        <span className="flex items-center gap-1 truncate">
                          <Clock className="w-2.5 h-2.5" />
                          {formatTime(meta.savedAt)}
                        </span>
                      </div>
                    </>
                  ) : (
                    <div className="text-[11px] text-[#847762] mt-1">
                      {canSaveHere ? 'Tap Save to record your campaign here.' : 'No save recorded yet.'}
                    </div>
                  )}
                </div>

                {/* Actions */}
                <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-1.5 shrink-0">
                  {canSaveHere && (
                    <button
                      onClick={() => handleSave(slotId, Boolean(meta))}
                      className={`flex items-center justify-center gap-1 px-2.5 py-2 rounded-md text-[11px] font-bold min-h-[36px] whitespace-nowrap ${
                        awaitingConfirm
                          ? 'bg-[#9b3434] text-white'
                          : 'bg-[#b38632] hover:bg-[#c99940] text-[#140f08]'
                      }`}
                    >
                      <Save className="w-3.5 h-3.5" />
                      {awaitingConfirm ? 'Confirm?' : meta ? 'Overwrite' : 'Save'}
                    </button>
                  )}
                  {meta && (
                    <button
                      onClick={() => {
                        sound.playClick();
                        onLoad(slotId);
                      }}
                      className="flex items-center justify-center gap-1 px-2.5 py-2 rounded-md bg-[#2f4b63] hover:bg-[#3a5d7a] text-[#eef6ff] text-[11px] font-bold min-h-[36px]"
                    >
                      <FolderOpen className="w-3.5 h-3.5" />
                      Load
                    </button>
                  )}
                  {meta && (
                    <button
                      onClick={() => handleDelete(slotId)}
                      aria-label={`Delete ${slotName}`}
                      title={`Delete ${slotName}`}
                      className={`flex items-center justify-center gap-1 rounded-md border text-[10.5px] font-bold min-h-[36px] ${
                        confirmDelete === slotId
                          ? 'px-2.5 bg-[#9b3434] border-[#f87171] text-white'
                          : 'w-9 bg-[#2b201d] hover:bg-[#4f2424] text-[#d69895] border-[#c49e5c]/15'
                      }`}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      {confirmDelete === slotId && <span>Sure?</span>}
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
