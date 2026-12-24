import React from 'react';
import { ScrollText, X } from 'lucide-react';
import { GameState } from '../game/types';

interface ChronicleDrawerProps {
  state: GameState;
  onClose: () => void;
  onFocusSettlement: (id: string) => void;
}

export const ChronicleDrawer: React.FC<ChronicleDrawerProps> = ({
  state,
  onClose,
  onFocusSettlement,
}) => {
  const catColor: Record<string, string> = {
    diplomacy: '#89cfa2',
    war: '#f08e8a',
    betrayal: '#f59e0b',
    economy: '#f0cb72',
    espionage: '#c084fc',
    papacy: '#fde68a',
    victory: '#e8c264',
  };

  return (
    <div className="fixed inset-0 z-40 flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-xs p-0 sm:p-4">
      <div className="flex flex-col w-full max-w-xl max-h-[82dvh] bg-[#1c1712] border border-[#c49e5c]/45 rounded-t-2xl sm:rounded-xl overflow-hidden shadow-2xl">
        <div className="flex items-center justify-between px-4 py-3 bg-[#15110d] border-b border-[#c49e5c]/30">
          <div className="flex items-center gap-2">
            <ScrollText className="w-5 h-5 text-[#dfb85d]" />
            <h2 className="font-display text-base font-bold text-[#f7efde]">
              Royal Chronicle
            </h2>
          </div>
          <button onClick={onClose} className="w-9 h-9 flex items-center justify-center rounded text-[#d8cbb2] hover:bg-[#2b231b]">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="overflow-y-auto scroll-medieval p-4 space-y-2.5">
          {state.chronicle.map((ev) => (
            <div
              key={ev.id}
              onClick={() => ev.focusSettlementId && onFocusSettlement(ev.focusSettlementId)}
              className={`p-3 rounded-lg bg-[#251e18] border border-[#c49e5c]/20 ${
                ev.focusSettlementId ? 'cursor-pointer hover:border-[#dfb85d]/55' : ''
              }`}
            >
              <div className="flex items-center justify-between gap-2 text-[11px]">
                <span className="font-bold uppercase tracking-wider" style={{ color: catColor[ev.category] || '#e5c26b' }}>
                  {ev.category}
                </span>
                <span className="text-[#a89a82] tabular-nums">
                  {ev.season} {ev.year}
                </span>
              </div>
              <div className="font-display text-sm font-bold text-[#f6ecd6] mt-1">
                {ev.headline}
              </div>
              <p className="text-xs text-[#cbbda2] font-serif-body mt-0.5 leading-relaxed">
                {ev.detail}
              </p>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
