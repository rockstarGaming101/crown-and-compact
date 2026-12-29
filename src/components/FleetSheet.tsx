import React from 'react';
import { Anchor, Compass, Ship, X } from 'lucide-react';
import { GameState, NavalFleet } from '../game/types';
import { SHIP_INFO, commandFleetToPort, disembarkArmyFromFleet, embarkArmyOnFleet } from '../game/simulation';
import { getArmyMen } from '../game/worldData';
import { isAtWar } from '../game/diplomacyEngine';
import { sound } from '../game/audioEngine';

interface FleetSheetProps {
  state: GameState;
  fleet: NavalFleet;
  onClose: () => void;
  onMutate: (msg?: string) => void;
}

export const FleetSheet: React.FC<FleetSheetProps> = ({ state, fleet, onClose, onMutate }) => {
  const owner = state.factions[fleet.ownerId];
  const isMine = fleet.ownerId === state.playerFactionId;
  const info = SHIP_INFO[fleet.shipType];
  const cargo = fleet.embarkedArmyId
    ? state.armies.find((a) => a.id === fleet.embarkedArmyId)
    : undefined;
  const port = fleet.portSettlementId
    ? state.settlements.find((s) => s.id === fleet.portSettlementId)
    : undefined;
  const mpPct = Math.round((fleet.movePoints / Math.max(1, fleet.maxMovePoints)) * 100);

  const stationedHere = port
    ? state.armies.filter((a) => a.ownerId === state.playerFactionId && a.settlementId === port.id && !a.embarkedOnFleetId)
    : [];

  // List nearest reachable coastal ports (friendly & hostile!)
  const reachablePorts = port
    ? state.settlements
        .filter((s) => s.hasPort && s.id !== port.id)
        .map((s) => ({ s, dist: Math.hypot(s.x - port.x, s.y - port.y) }))
        .filter((x) => x.dist <= 28)
        .sort((a, b) => a.dist - b.dist)
        .slice(0, 10)
    : [];

  return (
    <div className="fixed bottom-16 left-0 right-0 sm:left-4 sm:bottom-20 sm:w-[400px] z-30 mx-2 sm:mx-0 rounded-xl bg-[#111922]/96 border border-[#7dd3fc]/45 shadow-2xl overflow-hidden">
      <div className="flex items-start justify-between gap-2 px-3.5 py-2.5 bg-[#0c1218] border-b border-[#7dd3fc]/25">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <Ship className="w-4 h-4 text-[#7dd3fc] shrink-0" />
            <h3 className="font-display text-sm font-bold text-[#f0f9ff] truncate">{fleet.name}</h3>
          </div>
          <div className="text-[10.5px] text-[#9fb7ca] mt-0.5 tabular-nums">
            {owner.shortName} · {info.name} ({fleet.ships} ships) · {port ? `Docked at ${port.name}` : 'At Sea'}
          </div>
        </div>
        <button
          onClick={onClose}
          aria-label="Close fleet sheet"
          className="w-8 h-8 flex items-center justify-center rounded text-[#c5d7e5] hover:bg-[#1e2c38]"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="p-3 space-y-2.5">
        {/* Movement points bar */}
        <div>
          <div className="flex justify-between text-[10px] text-[#9fb7ca] mb-1 tabular-nums">
            <span>Sea Range (MP)</span>
            <span>{Math.round(fleet.movePoints)} / {fleet.maxMovePoints}</span>
          </div>
          <div className="h-1.5 w-full rounded bg-[#0a0f14] overflow-hidden">
            <div className="h-full bg-[#38bdf8]" style={{ width: `${mpPct}%` }} />
          </div>
        </div>

        {/* Embarked Army Cargo */}
        {cargo ? (
          <div className="flex items-center justify-between gap-2 p-2 rounded bg-[#18242e] border border-[#d8b054]/40">
            <div className="min-w-0">
              <div className="text-xs font-bold text-[#f5d78c] truncate">{cargo.name}</div>
              <div className="text-[10px] text-[#c9bba2] tabular-nums">{getArmyMen(cargo.regiments)} men embarked</div>
            </div>
            {isMine && port && (
              <button
                onClick={() => {
                  const res = disembarkArmyFromFleet(state, fleet.id);
                  sound.playMarch();
                  onMutate(res.message);
                }}
                className="px-2.5 py-1.5 rounded bg-[#2c5d87] text-white text-[10.5px] font-bold whitespace-nowrap"
              >
                Disembark
              </button>
            )}
          </div>
        ) : (
          isMine && stationedHere.length > 0 && (
            <button
              onClick={() => {
                const res = embarkArmyOnFleet(state, fleet.id, stationedHere[0].id);
                sound.playMarch();
                onMutate(res.message);
              }}
              className="w-full py-2 rounded bg-[#362b1f] border border-[#d8b054]/50 text-[#f5d78c] text-xs font-bold flex items-center justify-center gap-1.5"
            >
              <Anchor className="w-3.5 h-3.5" /> Embark {stationedHere[0].name}
            </button>
          )
        )}

        {/* Sail to Coastal Ports */}
        {isMine && port && (
          <div className="space-y-1">
            <div className="flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-[#7dd3fc]">
              <Compass className="w-3 h-3" /> Set Sail For Port
            </div>
            <div className="grid grid-cols-2 gap-1.5 max-h-36 overflow-y-auto scroll-medieval">
              {reachablePorts.map(({ s }) => {
                const hostile = isAtWar(state, state.playerFactionId, s.ownerId);
                return (
                  <button
                    key={s.id}
                    disabled={fleet.movePoints <= 0}
                    onClick={() => {
                      const res = commandFleetToPort(state, fleet.id, s.id);
                      if (res.ok) sound.playMarch();
                      else sound.playReject();
                      onMutate(res.message);
                    }}
                    className={`px-2 py-2 rounded text-left text-[11px] font-bold border disabled:opacity-40 ${
                      hostile
                        ? 'bg-[#3b1c1e] border-[#f87171]/45 text-[#fecaca]'
                        : 'bg-[#172430] border-[#7dd3fc]/30 text-[#e0f2fe]'
                    }`}
                  >
                    <div className="truncate">{s.name}</div>
                    <div className="text-[9.5px] font-normal opacity-80 truncate">
                      {hostile ? 'Amphibious Attack' : state.factions[s.ownerId].shortName}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
