import React from 'react';
import { Crown, MapPin, Shield, Sparkles, X } from 'lucide-react';
import { GameState, PendingEventData } from '../game/types';

interface EventModalProps {
  state: GameState;
  event: PendingEventData;
  queuedCount?: number;
  onClose: () => void;
  onVoteConclave?: (cardinalId: string) => void;
  onFocusSettlement?: (settlementId: string) => void;
  onOpenPapacy?: () => void;
}

export const EventModal: React.FC<EventModalProps> = ({
  state,
  event,
  queuedCount = 0,
  onClose,
  onVoteConclave,
  onFocusSettlement,
  onOpenPapacy,
}) => {
  const isConclave = event.kind === 'conclave' && (event.conclaveCandidates?.length ?? 0) > 0;
  const isCrusadeCall = event.kind === 'crusade' && Boolean(event.crusadeTargetId);
  const playerFactionId = state.playerFactionId;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/82 backdrop-blur-sm p-3 sm:p-5">
      <div className="w-full max-w-2xl max-h-[92dvh] flex flex-col rounded-xl m2-panel border-2 border-[#d8b054]/75 overflow-hidden">
        {/* Museum-grade 16:9 historical oil painting */}
        <div className="relative aspect-video w-full bg-[#120e0a] overflow-hidden shrink-0 border-b border-[#d8b054]/30">
          <img
            src={event.artUrl}
            alt={event.title}
            referrerPolicy="no-referrer"
            className="w-full h-full object-cover object-center"
          />
          <div className="absolute inset-0 m2-vignette pointer-events-none" />
          <div className="absolute inset-2 border border-[#f2d282]/22 rounded-sm pointer-events-none" />
          <div className="absolute inset-0 bg-gradient-to-t from-[#16120e] via-[#16120e]/24 to-transparent" />
          {!isConclave && (
            <button
              onClick={onClose}
              aria-label="Close event"
              className="absolute top-3 right-3 w-9 h-9 rounded-lg bg-[#120e0a]/75 hover:bg-[#1f1912] border border-[#c49e5c]/40 text-[#f5ecd9] flex items-center justify-center"
            >
              <X className="w-4 h-4" />
            </button>
          )}
          <div className="absolute bottom-3 left-4 right-4">
            <div className="flex items-center gap-2">
              <span className="text-[11px] font-semibold tracking-wider text-[#e5c26b] uppercase">
                {event.subtitle}
              </span>
              {queuedCount > 0 && (
                <span className="px-1.5 py-0.5 rounded bg-[#272017]/90 border border-[#c49e5c]/40 text-[9.5px] font-bold text-[#f5d78c]">
                  +{queuedCount} more
                </span>
              )}
            </div>
            <h2 className="font-display text-2xl sm:text-3xl font-bold text-[#f8f1df] leading-tight">
              {event.title}
            </h2>
          </div>
        </div>

        {/* Chronicle Body, Effects, Conclave Ballot & Actions */}
        <div className="px-5 py-4 space-y-3.5 overflow-y-auto scroll-medieval">
          <p className="font-serif-body text-sm sm:text-[15px] leading-relaxed text-[#dfd2b8]">
            {event.body}
          </p>

          {event.effectsSummary && event.effectsSummary.length > 0 && (
            <div className="p-3 rounded-lg bg-[#1f1912] border border-[#c49e5c]/30 space-y-1">
              <div className="flex items-center gap-1.5 text-[10.5px] font-bold uppercase tracking-wider text-[#d8b054]">
                <Sparkles className="w-3.5 h-3.5" /> Chronicle Effects
              </div>
              {event.effectsSummary.map((line, i) => (
                <div key={i} className="text-xs text-[#ece0c6] flex items-start gap-2">
                  <span className="text-[#d8b054] font-bold">·</span>
                  <span>{line}</span>
                </div>
              ))}
            </div>
          )}

          {/* Interactive Papal Conclave Ballot */}
          {isConclave && event.conclaveCandidates && onVoteConclave && (
            <div className="space-y-2">
              <div className="flex items-center gap-1.5 text-xs font-display font-bold text-[#f5d78c]">
                <Crown className="w-4 h-4 text-[#f0cb72]" /> Cast Your Royal Endorsement (Preferati)
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                {event.conclaveCandidates.map((cand) => {
                  const fac = state.factions[cand.factionId];
                  const isMine = cand.factionId === playerFactionId;
                  return (
                    <button
                      key={cand.id}
                      onClick={() => onVoteConclave(cand.id)}
                      className={`p-3 rounded-lg border text-left transition-colors ${
                        isMine
                          ? 'bg-[#2b2416] hover:bg-[#382f1b] border-[#e5c26b]'
                          : 'bg-[#211b14] hover:bg-[#2d241b] border-[#c49e5c]/35'
                      }`}
                    >
                      <div className="flex items-center gap-1.5 mb-1">
                        <span
                          className="w-2.5 h-2.5 rounded-[2px] shrink-0"
                          style={{ backgroundColor: fac?.color ?? '#d8b054' }}
                        />
                        <span className="text-[10.5px] font-bold text-[#d8b054] truncate">
                          {fac?.shortName ?? cand.factionId}
                        </span>
                        {isMine && (
                          <span className="ml-auto text-[9px] font-bold px-1 rounded bg-[#423519] text-[#fde68a]">
                            Yours
                          </span>
                        )}
                      </div>
                      <div className="font-display text-xs font-bold text-[#f7efde] truncate">
                        {cand.name}
                      </div>
                      <div className="text-[10.5px] text-[#cbbda2] mt-1 tabular-nums">
                        Piety {cand.piety}/10 · Age {cand.age}
                      </div>
                      <div className="mt-2 text-[10px] font-bold text-[#89cfa2]">
                        Vote for {fac?.shortName ?? 'Cardinal'} →
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Action Buttons */}
          {!isConclave && (
            <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
              {isCrusadeCall && event.crusadeTargetId && onFocusSettlement && (
                <button
                  onClick={() => {
                    onFocusSettlement(event.crusadeTargetId!);
                    onClose();
                  }}
                  className="px-4 py-2.5 min-h-[42px] rounded-md bg-[#2b2217] hover:bg-[#3a2e1f] border border-[#c49e5c]/45 text-[#f5d78c] text-xs font-bold flex items-center gap-1.5"
                >
                  <MapPin className="w-3.5 h-3.5" /> Focus Target
                </button>
              )}
              {isCrusadeCall && onOpenPapacy && (
                <button
                  onClick={() => {
                    onClose();
                    onOpenPapacy();
                  }}
                  className="px-4 py-2.5 min-h-[42px] rounded-md bg-[#2a3022] hover:bg-[#37402c] border border-[#89cfa2]/45 text-[#d9f5e1] text-xs font-bold flex items-center gap-1.5"
                >
                  <Shield className="w-3.5 h-3.5" /> View Papacy
                </button>
              )}
              <button
                onClick={onClose}
                className="px-6 py-2.5 min-h-[42px] rounded-md m2-btn-gold text-xs sm:text-sm font-bold"
              >
                {queuedCount > 0 ? 'Next Dispatch' : 'Continue'}
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
