import React, { useState } from 'react';
import { Crown, FolderOpen, Play, RotateCcw } from 'lucide-react';
import { FactionId } from '../game/types';
import { createInitialGameState, TITLE_BACKDROP_URL, UNIT_STATS } from '../game/worldData';
import { CampaignMode, M2_VICTORY_CONDITIONS } from '../game/medieval2Data';

interface TitleScreenProps {
  hasSavedGame: boolean;
  onStartNew: (factionId: FactionId, mode: CampaignMode) => void;
  onContinue: () => void;
  onOpenSaves: () => void;
}

const PREVIEW = createInitialGameState('england');
const PLAYABLE_FACTIONS = (Object.keys(PREVIEW.factions) as FactionId[]).filter(
  (id) => PREVIEW.factions[id].isPlayable
);

export const TitleScreen: React.FC<TitleScreenProps> = ({
  hasSavedGame,
  onStartNew,
  onContinue,
  onOpenSaves,
}) => {
  const [selectedId, setSelectedId] = useState<FactionId>('england');
  const [campaignMode, setCampaignMode] = useState<CampaignMode>('long');
  const faction = PREVIEW.factions[selectedId];
  const vc = M2_VICTORY_CONDITIONS[selectedId];

  return (
    <div className="relative w-full h-[100dvh] overflow-hidden bg-[#111519] text-[#f2ead7]">
      <img
        src={TITLE_BACKDROP_URL}
        alt="Medieval European stronghold overlooking sunlit valley and bridge"
        referrerPolicy="no-referrer"
        className="absolute inset-0 w-full h-full object-cover object-center"
      />
      <div className="absolute inset-0 bg-gradient-to-t from-[#0f0d0a] via-[#12100d]/72 to-[#0d141a]/62" />

      <div className="relative z-10 flex flex-col justify-between w-full h-full max-w-6xl mx-auto px-4 sm:px-8 py-4 sm:py-7">
        <header className="flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <Crown className="w-6 h-6 text-[#d8b054]" />
            <span className="font-display text-xl sm:text-2xl font-bold tracking-[0.09em] text-[#f6ecd6]">
              Crown &amp; Compact
            </span>
          </div>
          <span className="hidden sm:inline text-xs text-[#cec1a8]">
            1080–1530 AD · 225 Turns · 2 Yrs/Turn · 112 Provinces · 17 Realms
          </span>
        </header>

        <div className="flex flex-col gap-4">
          <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
            <div className="flex items-center gap-4">
              <img
                src={faction.portraitUrl}
                alt={faction.rulerName}
                referrerPolicy="no-referrer"
                className="w-20 h-20 sm:w-28 sm:h-28 rounded-md object-cover object-top border border-[#c49e5c]/70 shadow-2xl shrink-0"
              />
              <div className="min-w-0">
                <div className="text-[11px] uppercase tracking-[0.12em] text-[#d8b054] font-semibold">
                  {faction.religion} · {faction.personality}
                </div>
                <h1 className="font-display text-2xl sm:text-4xl font-bold text-[#f8f1df] leading-tight">
                  {faction.name}
                </h1>
                <div className="text-xs sm:text-sm text-[#d4c6ac] mt-0.5">
                  {faction.rulerName} — {faction.rulerTitle}
                </div>
                <div className="text-xs text-[#e0bd68] mt-1 font-medium">
                  {faction.bonusLabel}
                </div>
              </div>
            </div>

            <div className="flex flex-col items-start md:items-end gap-2 shrink-0">
              {/* Long / Short Campaign Selector */}
              <div className="flex items-center gap-1 p-1 rounded-lg bg-[#14110d]/90 border border-[#c49e5c]/30">
                <button
                  onClick={() => setCampaignMode('long')}
                  className={`px-3 py-1.5 rounded text-[11px] font-bold whitespace-nowrap ${
                    campaignMode === 'long' ? 'bg-[#b38632] text-[#140f08]' : 'text-[#d6c8ae]'
                  }`}
                >
                  Long Campaign
                </button>
                <button
                  onClick={() => setCampaignMode('short')}
                  className={`px-3 py-1.5 rounded text-[11px] font-bold whitespace-nowrap ${
                    campaignMode === 'short' ? 'bg-[#b38632] text-[#140f08]' : 'text-[#d6c8ae]'
                  }`}
                >
                  Short Campaign
                </button>
              </div>
              <div className="flex items-center gap-2 shrink-0 flex-wrap">
                {hasSavedGame && (
                  <button
                    onClick={onContinue}
                    className="flex items-center justify-center gap-1.5 px-3.5 py-3 min-h-[46px] rounded-md bg-[#231d17]/92 border border-[#c49e5c]/55 text-[#f2e6cc] text-sm font-semibold hover:bg-[#30271f] whitespace-nowrap"
                  >
                    <RotateCcw className="w-4 h-4 text-[#d8b054]" /> Continue
                  </button>
                )}
                <button
                  onClick={onOpenSaves}
                  className="flex items-center justify-center gap-1.5 px-3.5 py-3 min-h-[46px] rounded-md bg-[#1f1a14]/92 border border-[#c49e5c]/40 text-[#e4d5b7] text-sm font-semibold hover:bg-[#2d251d] whitespace-nowrap"
                >
                  <FolderOpen className="w-4 h-4 text-[#c9b382]" /> Saves
                </button>
                <button
                  onClick={() => onStartNew(selectedId, campaignMode)}
                  className="flex items-center justify-center gap-2 px-5 py-3 min-h-[46px] rounded-md bg-[#b38632] hover:bg-[#c99940] text-[#140f08] text-sm font-bold whitespace-nowrap shadow-xl"
                >
                  <Play className="w-4 h-4 fill-current" /> Begin Campaign
                </button>
              </div>
            </div>
          </div>

          {/* Authentic Medieval II Victory Conditions & Roster Preview */}
          <div className="space-y-1 text-[11px] text-[#cdc0a7] font-serif-body">
            <div>
              <span className="text-[#f0cb72] font-sans font-semibold">Victory ({campaignMode === 'long' ? 'Long' : 'Short'} · 1080–1530 AD): </span>
              <span>{campaignMode === 'long' ? vc.longSummary : vc.shortSummary} by 1530 AD</span>
              <span className="mx-2 text-[#786b56]">·</span>
              <span className="font-sans text-[#b8aa90] tabular-nums">
                Treasury {faction.gold}g · Chivalry {faction.chivalry} · Dread {faction.dread}
              </span>
            </div>
            <div>
              <span className="text-[#d8b054] font-sans font-semibold">Faction Army: </span>
              {faction.roster.slice(0, 6).map((ut) => UNIT_STATS[ut]?.name).filter(Boolean).join(' · ')}
            </div>
          </div>

          {/* All 15 Playable Medieval II Factions Strip */}
          <div className="flex gap-2 overflow-x-auto pb-1.5 scroll-medieval border-t border-[#c49e5c]/25 pt-3">
            {PLAYABLE_FACTIONS.map((fid) => {
              const f = PREVIEW.factions[fid];
              const active = selectedId === fid;
              return (
                <button
                  key={fid}
                  onClick={() => setSelectedId(fid)}
                  className={`shrink-0 flex items-center gap-2 px-2.5 py-2 rounded-md border text-left min-w-[138px] min-h-[54px] transition-colors ${
                    active
                      ? 'bg-[#2a221a]/96 border-[#dfb85d]'
                      : 'bg-[#17130f]/80 border-[#c49e5c]/22 hover:border-[#c49e5c]/55'
                  }`}
                >
                  <img
                    src={f.portraitUrl}
                    alt={f.rulerName}
                    referrerPolicy="no-referrer"
                    className="w-9 h-9 rounded object-cover object-top border border-[#c49e5c]/35 shrink-0"
                  />
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="w-2 h-2 rounded-[1px] shrink-0" style={{ backgroundColor: f.color }} />
                      <span className="font-display text-[11px] font-bold text-[#f5ecd9] truncate">
                        {f.shortName}
                      </span>
                    </div>
                    <div className="text-[10px] text-[#b9ab92] truncate">{f.religion}</div>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
};
