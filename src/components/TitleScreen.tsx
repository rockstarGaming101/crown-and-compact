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

const EMBERS: Array<{ left: string; bottom: string; size: number; delay: string; dur: string }> = [
  { left: '12%', bottom: '8%', size: 4, delay: '0s', dur: '7.5s' },
  { left: '24%', bottom: '4%', size: 3, delay: '1.8s', dur: '9s' },
  { left: '38%', bottom: '12%', size: 5, delay: '0.9s', dur: '6.8s' },
  { left: '52%', bottom: '6%', size: 3, delay: '3.2s', dur: '8.4s' },
  { left: '66%', bottom: '10%', size: 4, delay: '2.1s', dur: '7.2s' },
  { left: '78%', bottom: '5%', size: 4, delay: '0.4s', dur: '8.8s' },
  { left: '89%', bottom: '14%', size: 3, delay: '2.8s', dur: '6.5s' },
  { left: '46%', bottom: '18%', size: 3, delay: '4.1s', dur: '9.5s' },
  { left: '71%', bottom: '16%', size: 5, delay: '1.2s', dur: '7.9s' },
];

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
        alt="Armored medieval knights, roaring bronze cannons, and stone citadel at golden hour"
        referrerPolicy="no-referrer"
        className="absolute inset-0 w-full h-full object-cover object-center animate-title-pan"
      />
      <div className="absolute inset-0 bg-gradient-to-t from-[#090705]/96 via-[#0e0b08]/48 to-[#0b1017]/38" />
      <div className="absolute inset-0 m2-vignette pointer-events-none" />
      {/* Subtle antique brass edge frame */}
      <div className="hidden sm:block absolute inset-3 pointer-events-none border border-[#d8b054]/22 rounded-sm" />
      {/* Drifting golden battlefield embers */}
      <div className="absolute inset-0 overflow-hidden pointer-events-none" aria-hidden="true">
        {EMBERS.map((e, idx) => (
          <span
            key={idx}
            className="ember-mote"
            style={{
              left: e.left,
              bottom: e.bottom,
              width: e.size,
              height: e.size,
              animationDelay: e.delay,
              animationDuration: e.dur,
            }}
          />
        ))}
      </div>

      <div className="relative z-10 flex flex-col justify-between w-full h-full max-w-6xl mx-auto px-4 sm:px-8 py-4 sm:py-7">
        <header className="flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <Crown className="w-6 h-6 text-[#ecc76a] drop-shadow-[0_2px_10px_rgba(236,199,106,0.5)]" />
            <span className="font-display text-xl sm:text-2xl font-bold tracking-[0.11em] text-[#fbf2dd] drop-shadow-[0_2px_12px_rgba(0,0,0,0.85)]">
              Crown &amp; Compact
            </span>
          </div>
          <span className="hidden sm:inline text-xs text-[#e6dac2] drop-shadow-[0_1px_6px_rgba(0,0,0,0.9)] tracking-wide">
            1080–1530 AD · 225 Turns · 2 Yrs/Turn · 112 Provinces · 17 Realms
          </span>
        </header>

        <div className="flex flex-col gap-4">
          <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
            <div className="flex items-center gap-4">
              <div className="relative shrink-0 p-[2px] rounded-md bg-gradient-to-b from-[#f3d17e] via-[#b88b3a] to-[#614518] shadow-[0_10px_32px_rgba(0,0,0,0.75)]">
                <img
                  src={faction.portraitUrl}
                  alt={faction.rulerName}
                  referrerPolicy="no-referrer"
                  className="w-20 h-20 sm:w-28 sm:h-28 rounded-[4px] object-cover object-top block"
                />
              </div>
              <div className="min-w-0 drop-shadow-[0_2px_10px_rgba(0,0,0,0.8)]">
                <div className="text-[11px] uppercase tracking-[0.14em] text-[#e6c166] font-semibold">
                  {faction.religion} · {faction.personality}
                </div>
                <h1 className="font-display text-2xl sm:text-4xl font-bold text-[#fbf4e4] leading-tight">
                  {faction.name}
                </h1>
                <div className="text-xs sm:text-sm text-[#dcd0b6] mt-0.5">
                  {faction.rulerName} — {faction.rulerTitle}
                </div>
                <div className="text-xs text-[#eed082] mt-1 font-medium">
                  {faction.bonusLabel}
                </div>
              </div>
            </div>

            <div className="flex flex-col items-start md:items-end gap-2 shrink-0">
              {/* Long / Short Campaign Selector */}
              <div className="flex items-center gap-1 p-1 rounded-lg bg-[#14100c]/92 border border-[#c49e5c]/38 m2-bevel">
                <button
                  onClick={() => setCampaignMode('long')}
                  className={`px-3 py-1.5 rounded text-[11px] font-bold whitespace-nowrap transition-colors ${
                    campaignMode === 'long' ? 'm2-btn-gold' : 'text-[#d6c8ae] hover:text-[#f5ebd4]'
                  }`}
                >
                  Long Campaign
                </button>
                <button
                  onClick={() => setCampaignMode('short')}
                  className={`px-3 py-1.5 rounded text-[11px] font-bold whitespace-nowrap transition-colors ${
                    campaignMode === 'short' ? 'm2-btn-gold' : 'text-[#d6c8ae] hover:text-[#f5ebd4]'
                  }`}
                >
                  Short Campaign
                </button>
              </div>
              <div className="flex items-center gap-2 shrink-0 flex-wrap">
                {hasSavedGame && (
                  <button
                    onClick={onContinue}
                    className="flex items-center justify-center gap-1.5 px-3.5 py-3 min-h-[46px] rounded-md bg-[#231d17]/94 border border-[#c49e5c]/55 text-[#f2e6cc] text-sm font-semibold hover:bg-[#32281f] whitespace-nowrap m2-bevel"
                  >
                    <RotateCcw className="w-4 h-4 text-[#e2be62]" /> Continue
                  </button>
                )}
                <button
                  onClick={onOpenSaves}
                  className="flex items-center justify-center gap-1.5 px-3.5 py-3 min-h-[46px] rounded-md bg-[#1f1914]/94 border border-[#c49e5c]/42 text-[#e4d5b7] text-sm font-semibold hover:bg-[#2d251d] whitespace-nowrap m2-bevel"
                >
                  <FolderOpen className="w-4 h-4 text-[#d2ba86]" /> Saves
                </button>
                <button
                  onClick={() => onStartNew(selectedId, campaignMode)}
                  className="flex items-center justify-center gap-2 px-5 py-3 min-h-[46px] rounded-md m2-btn-gold text-sm font-bold whitespace-nowrap"
                >
                  <Play className="w-4 h-4 fill-current" /> Begin Campaign
                </button>
              </div>
            </div>
          </div>

          {/* Authentic Medieval II Victory Conditions & Roster Preview */}
          <div className="space-y-1 text-[11px] text-[#d6cab0] font-serif-body drop-shadow-[0_1px_4px_rgba(0,0,0,0.85)]">
            <div>
              <span className="text-[#f3cf74] font-sans font-semibold">Victory ({campaignMode === 'long' ? 'Long' : 'Short'} · 1080–1530 AD): </span>
              <span>{campaignMode === 'long' ? vc.longSummary : vc.shortSummary} by 1530 AD</span>
              <span className="mx-2 text-[#887a62]">·</span>
              <span className="font-sans text-[#c6b89d] tabular-nums">
                Treasury {faction.gold}g · Chivalry {faction.chivalry} · Dread {faction.dread}
              </span>
            </div>
            <div>
              <span className="text-[#e0b85c] font-sans font-semibold">Faction Army: </span>
              {faction.roster.slice(0, 6).map((ut) => UNIT_STATS[ut]?.name).filter(Boolean).join(' · ')}
            </div>
          </div>

          {/* All 15 Playable Medieval II Factions Strip */}
          <div className="flex gap-2 overflow-x-auto pb-1.5 scroll-medieval border-t border-[#d8b054]/30 pt-3">
            {PLAYABLE_FACTIONS.map((fid) => {
              const f = PREVIEW.factions[fid];
              const active = selectedId === fid;
              return (
                <button
                  key={fid}
                  onClick={() => setSelectedId(fid)}
                  className={`shrink-0 flex items-center gap-2 px-2.5 py-2 rounded-md border text-left min-w-[138px] min-h-[54px] transition-all ${
                    active
                      ? 'bg-[#2e2418]/96 border-[#ecc76a] m2-bevel'
                      : 'bg-[#17130f]/82 border-[#c49e5c]/24 hover:border-[#d8b054]/62'
                  }`}
                >
                  <img
                    src={f.portraitUrl}
                    alt={f.rulerName}
                    referrerPolicy="no-referrer"
                    className="w-9 h-9 rounded object-cover object-top border border-[#c49e5c]/45 shrink-0"
                  />
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="w-2 h-2 rounded-[1px] shrink-0" style={{ backgroundColor: f.color }} />
                      <span className="font-display text-[11px] font-bold text-[#f8f0dc] truncate">
                        {f.shortName}
                      </span>
                    </div>
                    <div className="text-[10px] text-[#c2b399] truncate">{f.religion}</div>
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
