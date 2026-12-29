import React, { useState } from 'react';
import { Crown, HeartPulse, Navigation, Shield, Swords, Trash2, UserCheck, X } from 'lucide-react';
import { Army, GameState } from '../game/types';
import {
  UNIT_STATS,
  getArmorTierInfo,
  getArmyMen,
  getArmyPower,
  getUnitBaseArmorTier,
} from '../game/worldData';
import {
  assignCommanderToArmy,
  disbandArmy,
  disbandRegiment,
  ensureFactionFamily,
  getArmyCommander,
  getArmyHealingRate,
  getArmyMaxMp,
  getMoveCost,
  getPathTurnEta,
  getRegimentArmorUpgradeInfo,
  getRegimentRetrainCost,
  hasSiegeArtillery,
  retrainArmy,
} from '../game/simulation';
import { isAtWar } from '../game/diplomacyEngine';
import { joinCrusadeWithArmy, leaveCrusadeWithArmy } from '../game/papacyAndEvents';
import { sound } from '../game/audioEngine';

interface ArmySheetProps {
  state: GameState;
  army: Army;
  onClose: () => void;
  onSelectMarchTarget: (settlementId: string) => void;
  onChangeStance: (stance: Army['stance']) => void;
  onMutate: (msg?: string) => void;
  onArmyDisbanded?: () => void;
}

export const ArmySheet: React.FC<ArmySheetProps> = ({
  state,
  army,
  onClose,
  onSelectMarchTarget,
  onChangeStance,
  onMutate,
  onArmyDisbanded,
}) => {
  const [confirmDisbandArmy, setConfirmDisbandArmy] = useState(false);
  const [showCommanderPicker, setShowCommanderPicker] = useState(false);

  const owner = state.factions[army.ownerId];
  const isMine = army.ownerId === state.playerFactionId;
  const men = getArmyMen(army.regiments);
  const power = getArmyPower(army.regiments);
  const commander = getArmyCommander(state, army);
  const horseTrait = commander?.traits.includes('Master of Horse') ? 1.12 : 1.0;
  const maxMp = Math.round((getArmyMaxMp(army, state.season) + (commander ? commander.command * 4 : 0)) * horseTrait);
  const mp = Math.max(0, Math.round(army.movePoints ?? maxMp));
  const mpPct = Math.min(100, Math.round((mp / Math.max(1, maxMp)) * 100));
  const heal = getArmyHealingRate(state, army);

  const currentSettlement = army.settlementId
    ? state.settlements.find((s) => s.id === army.settlementId)
    : undefined;
  const canRetrain = Boolean(
    isMine && currentSettlement && currentSettlement.ownerId === army.ownerId && !currentSettlement.siegedByArmyId
  );
  const armourerLv = currentSettlement?.buildings.armourer ?? 0;
  const missingTotal = army.regiments.reduce((sum, r) => sum + Math.max(0, Math.round(r.maxMen - r.men)), 0);
  const armorUpgradesTotal = currentSettlement
    ? army.regiments.filter((r) => getRegimentArmorUpgradeInfo(r, armourerLv).canUpgrade).length
    : 0;
  const retrainGoldTotal = currentSettlement
    ? army.regiments.reduce(
        (sum, r) => sum + getRegimentRetrainCost(r, currentSettlement.buildings.barracks, armourerLv).gold,
        0
      )
    : 0;

  const neighbors = currentSettlement
    ? currentSettlement.neighbors
        .map((id) => state.settlements.find((s) => s.id === id)!)
        .filter(Boolean)
    : [];

  const eligibleCommanders = isMine
    ? ensureFactionFamily(state, army.ownerId).filter(
        (c) => c.isAlive && c.role !== 'princess' && c.role !== 'consort'
      )
    : [];

  return (
    <div className="fixed bottom-16 left-0 right-0 sm:left-4 sm:bottom-20 sm:w-[440px] z-30 mx-2 sm:mx-0 rounded-xl bg-[#1b1612]/96 border border-[#c49e5c]/45 shadow-2xl backdrop-blur-md overflow-hidden max-h-[72dvh] flex flex-col">
      <div className="flex items-start justify-between gap-2 px-3.5 py-2.5 bg-[#15110d] border-b border-[#c49e5c]/25 shrink-0">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="w-2.5 h-2.5 rounded-[2px] shrink-0" style={{ backgroundColor: owner.color }} />
            <h3 className="font-display text-sm font-bold text-[#f7efde] truncate">
              {army.name}
            </h3>
          </div>
          <div className="text-[11px] text-[#b9ab92] mt-0.5 tabular-nums">
            {men} men · Power {power}
            {army.isMarching ? ' · Marching' : ''}
            {hasSiegeArtillery(army) ? ' · Siege Artillery' : ''}
          </div>
          {army.queuedDestinationId && (
            <div className="text-[10px] text-[#f5d78c] mt-0.5 tabular-nums">
              Queued march → {state.settlements.find((st) => st.id === army.queuedDestinationId)?.name ?? army.queuedDestinationId}
            </div>
          )}
        </div>
        <button
          onClick={onClose}
          aria-label="Close army panel"
          className="flex items-center justify-center w-8 h-8 rounded text-[#cfc2a8] hover:bg-[#2a221b]"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="p-3 space-y-2.5 overflow-y-auto scroll-medieval">
        {/* Assigned Commander Card */}
        <div className="flex items-center justify-between gap-2 p-2 rounded-lg bg-[#231c15] border border-[#c49e5c]/30">
          <div className="flex items-center gap-2 min-w-0">
            <Crown className="w-4 h-4 text-[#f0cb72] shrink-0" />
            <div className="min-w-0">
              <div className="text-[11.5px] font-bold text-[#f7efde] truncate">
                {commander ? commander.name : army.generalName}
              </div>
              <div className="text-[10px] text-[#cbbda2] tabular-nums">
                {commander ? (
                  <>
                    <span className="text-[#f0cb72]">{'★'.repeat(Math.min(10, commander.command))}</span>
                    {' '}· Chv {commander.chivalry} · Drd {commander.dread} · +{commander.command * 4} MP
                  </>
                ) : (
                  'Captain (No royal commander assigned)'
                )}
              </div>
            </div>
          </div>
          {isMine && (
            <button
              onClick={() => setShowCommanderPicker((v) => !v)}
              className="px-2 py-1 rounded bg-[#33291e] hover:bg-[#443525] border border-[#c49e5c]/40 text-[10px] font-bold text-[#f5d78c] shrink-0 flex items-center gap-1"
            >
              <UserCheck className="w-3 h-3" /> {commander ? 'Swap' : 'Assign'}
            </button>
          )}
        </div>

        {/* Commander Picker Dropdown */}
        {isMine && showCommanderPicker && (
          <div className="p-2 rounded-lg bg-[#16120e] border border-[#c49e5c]/35 space-y-1 max-h-36 overflow-y-auto scroll-medieval">
            <div className="text-[10px] font-bold uppercase tracking-wider text-[#d8b054] mb-1">
              Assign Royal Commander
            </div>
            {eligibleCommanders.map((ch) => (
              <button
                key={ch.id}
                onClick={() => {
                  const res = assignCommanderToArmy(state, ch.id, army.id);
                  sound.playClick();
                  setShowCommanderPicker(false);
                  onMutate(res.message);
                }}
                className={`w-full flex items-center justify-between px-2 py-1.5 rounded text-left text-[10.5px] border ${
                  army.commanderId === ch.id
                    ? 'bg-[#362b1f] border-[#e0b85c] text-[#f5d78c]'
                    : 'bg-[#221c16] border-[#c49e5c]/20 text-[#efe3c8] hover:bg-[#2d251d]'
                }`}
              >
                <span className="truncate font-semibold">{ch.name} ({ch.role})</span>
                <span className="text-[#f0cb72] tabular-nums shrink-0 ml-1">★{ch.command}</span>
              </button>
            ))}
          </div>
        )}

        {/* Movement Points Bar */}
        {isMine && (
          <div>
            <div className="flex items-center justify-between text-[10.5px] mb-1 tabular-nums">
              <span className="text-[#d6c8ae] font-semibold">Movement Points</span>
              <span className={mp > 0 ? 'text-[#89cfa2] font-bold' : 'text-[#df8683] font-bold'}>
                {mp} / {maxMp} MP
              </span>
            </div>
            <div className="h-2 rounded-full bg-[#120e0a] border border-[#c49e5c]/20 overflow-hidden">
              <div
                className="h-full transition-all duration-200"
                style={{
                  width: `${mpPct}%`,
                  backgroundColor: mp > 0 ? '#5ea86b' : '#b84a4a',
                }}
              />
            </div>
          </div>
        )}

        {/* Active Papal Crusade Control */}
        {isMine && state.crusadeTargetId && owner.religion === 'catholic' && (() => {
          const target = state.settlements.find((s) => s.id === state.crusadeTargetId);
          if (!target) return null;
          const canJoin = !army.isCrusading && army.regiments.length >= 4 && !owner.excommunicated;
          return (
            <div className="flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg bg-[#2f1d19] border border-[#e5c26b]/55 text-[10.5px]">
              <div className="min-w-0">
                <div className="font-bold text-[#fde68a] truncate">
                  {army.isCrusading ? `On Crusade → ${target.name}` : `Crusade Active: ${target.name}`}
                </div>
                <div className="text-[9.5px] text-[#e0cbb0]">
                  {army.isCrusading
                    ? 'Free upkeep · +40% MP · Keep marching!'
                    : owner.excommunicated
                    ? 'Reconcile with Rome to join'
                    : army.regiments.length < 4
                    ? 'Need 4+ regiments to Take the Cross'
                    : '+40% MP, Free Upkeep & up to 2 Zealot regiments'}
                </div>
              </div>
              {army.isCrusading ? (
                <button
                  onClick={() => {
                    const res = leaveCrusadeWithArmy(state, army.id);
                    sound.playClick();
                    onMutate(res.message);
                  }}
                  className="px-2 py-1 rounded bg-[#462020] hover:bg-[#5b2828] border border-[#f87171]/40 text-[#fecaca] text-[10px] font-bold shrink-0"
                >
                  Leave
                </button>
              ) : (
                <button
                  disabled={!canJoin}
                  onClick={() => {
                    const res = joinCrusadeWithArmy(state, army.id);
                    if (res.ok) sound.playWarHorn();
                    else sound.playReject();
                    onMutate(res.message);
                  }}
                  className="px-2.5 py-1 rounded bg-[#b88934] hover:bg-[#cca044] disabled:opacity-40 text-[#140f08] text-[10px] font-bold shrink-0"
                >
                  Take Cross
                </button>
              )}
            </div>
          );
        })()}

        {/* Healing & Replenishment Status + Instant Retrain */}
        {isMine && (
          <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-[#1d2219] border border-[#5ea86b]/35 text-[10.5px]">
            <div className="flex items-center gap-1.5 min-w-0 text-[#b7deb5]">
              <HeartPulse className="w-3.5 h-3.5 shrink-0 text-[#72c77d]" />
              <span className="truncate">{heal.label}</span>
            </div>
            {canRetrain && (missingTotal > 0 || armorUpgradesTotal > 0) && (
              <button
                onClick={() => {
                  const res = retrainArmy(state, currentSettlement!.id, army.id);
                  if (res.ok) sound.playBuild();
                  else sound.playReject();
                  onMutate(res.message);
                }}
                className="px-2 py-1 rounded bg-[#2d5d36] hover:bg-[#377543] border border-[#72c77d]/50 text-[#ecfdf5] text-[10px] font-bold shrink-0 whitespace-nowrap"
              >
                {armorUpgradesTotal > 0 ? `Retrain +Armour (${retrainGoldTotal}g)` : `Retrain (${retrainGoldTotal}g)`}
              </button>
            )}
          </div>
        )}

        {/* Compact Regiments Roster with Disband Per-Regiment */}
        <div className="space-y-1 max-h-36 overflow-y-auto scroll-medieval">
          {army.regiments.map((r) => {
            const pct = Math.round((Math.max(0, r.men) / Math.max(1, r.maxMen)) * 100);
            const depleted = r.men < r.maxMen;
            const uStats = UNIT_STATS[r.type];
            const armorTierLv = Math.max(getUnitBaseArmorTier(r.type), r.armorLevel ?? 0);
            const armorBadge = getArmorTierInfo(armorTierLv);
            return (
              <div
                key={r.id}
                className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded bg-[#261f18] border border-[#c49e5c]/22 text-[11px] text-[#f2e8d4]"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-1 tabular-nums">
                    <span className="truncate font-semibold flex items-center gap-1">
                      <span className="truncate">{uStats?.name ?? r.type}</span>
                      {uStats?.gunpowder && (
                        <span className="text-[8.5px] font-bold px-1 rounded bg-[#4a2b14] border border-[#f59e0b]/50 text-[#fde68a] shrink-0">
                          Gun
                        </span>
                      )}
                      {armorTierLv > 0 && (
                        <span
                          className="text-[8.5px] font-bold px-1 rounded border inline-flex items-center gap-0.5 shrink-0"
                          style={{
                            borderColor: `${armorBadge.badgeColor}66`,
                            color: armorBadge.badgeColor,
                            backgroundColor: `${armorBadge.badgeColor}18`,
                          }}
                          title={`${armorBadge.name} (Tier ${armorTierLv})`}
                        >
                          <Shield className="w-2.5 h-2.5" />
                          {armorBadge.shortName}
                        </span>
                      )}
                      {r.experience > 0 && (
                        <span className="text-[#f0cb72] text-[9px] shrink-0">
                          {'★'.repeat(Math.min(3, r.experience))}
                        </span>
                      )}
                    </span>
                    <span className={depleted ? 'text-[#f5c77e] text-[10.5px] shrink-0' : 'text-[#9fd6a7] text-[10.5px] shrink-0'}>
                      {Math.round(r.men)}/{r.maxMen}
                    </span>
                  </div>
                  <div className="h-1 mt-1 rounded bg-[#14100c] overflow-hidden">
                    <div
                      className="h-full"
                      style={{
                        width: `${pct}%`,
                        backgroundColor: pct > 70 ? '#4d9c66' : pct > 40 ? '#d9a441' : '#c94a4a',
                      }}
                    />
                  </div>
                </div>
                {isMine && (
                  <button
                    onClick={() => {
                      const res = disbandRegiment(state, army.id, r.id);
                      sound.playClick();
                      if (res.armyRemoved) onArmyDisbanded?.();
                      onMutate(res.message);
                    }}
                    title="Disband regiment (+50% manpower returned)"
                    className="w-6 h-6 rounded bg-[#361e1e] hover:bg-[#522727] text-[#f3a6a2] flex items-center justify-center shrink-0 text-xs font-bold"
                  >
                    ×
                  </button>
                )}
              </div>
            );
          })}
        </div>

        {isMine && (
          <>
            {/* Stance Selector */}
            <div className="grid grid-cols-3 gap-1.5">
              {(
                [
                  ['balanced', 'Balanced'],
                  ['forced', 'Forced March'],
                  ['fortify', 'Fortify'],
                ] as Array<[Army['stance'], string]>
              ).map(([st, label]) => (
                <button
                  key={st}
                  onClick={() => onChangeStance(st)}
                  className={`py-1.5 rounded-md text-[11px] font-semibold min-h-[34px] border ${
                    army.stance === st
                      ? 'bg-[#362c20] border-[#e0b85c] text-[#f5d78c]'
                      : 'bg-[#221c16] border-[#c49e5c]/20 text-[#bcae96]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {/* Quick Adjacent March Buttons */}
            {neighbors.length > 0 && (
              <div>
                <div className="text-[11px] text-[#b9ab92] mb-1.5 flex items-center gap-1">
                  <Navigation className="w-3 h-3 text-[#dfb85d]" />
                  March or Attack Neighbor
                </div>
                <div className="grid grid-cols-2 gap-1.5 max-h-24 overflow-y-auto scroll-medieval">
                  {neighbors.map((ns) => {
                    const war = isAtWar(state, state.playerFactionId, ns.ownerId);
                    const cost = currentSettlement ? getMoveCost(currentSettlement, ns, state.season) : 35;
                    const eta = getPathTurnEta(state, army, ns.id);
                    return (
                      <button
                        key={ns.id}
                        disabled={mp <= 0}
                        onClick={() => onSelectMarchTarget(ns.id)}
                        className={`flex items-center justify-between gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold border min-h-[38px] disabled:opacity-40 ${
                          war
                            ? 'bg-[#4f1f1f] hover:bg-[#662626] border-[#b34949]/60 text-[#fdecec]'
                            : 'bg-[#251f18] hover:bg-[#312920] border-[#c49e5c]/25 text-[#f2e8d4]'
                        }`}
                      >
                        <div className="min-w-0 text-left">
                          <div className="truncate">{ns.name}</div>
                          <div className="text-[9.5px] opacity-75 tabular-nums">{cost} MP · {eta.turns}T</div>
                        </div>
                        {war ? <Swords className="w-3.5 h-3.5 shrink-0 text-[#f39c99]" /> : <Shield className="w-3.5 h-3.5 shrink-0 text-[#c9b795]" />}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Disband Entire Army (inline confirmation — never window.confirm!) */}
            <div className="pt-1 border-t border-[#c49e5c]/20">
              {!confirmDisbandArmy ? (
                <button
                  onClick={() => setConfirmDisbandArmy(true)}
                  className="w-full flex items-center justify-center gap-1.5 py-1.5 rounded bg-[#2d1a1a] hover:bg-[#422323] border border-[#b84a4b]/40 text-[#f3a6a2] text-[11px] font-bold"
                >
                  <Trash2 className="w-3.5 h-3.5" /> Disband Army (+{Math.round(men * 0.5)} MP refund)
                </button>
              ) : (
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => {
                      const res = disbandArmy(state, army.id);
                      sound.playClick();
                      onArmyDisbanded?.();
                      onMutate(res.message);
                    }}
                    className="flex-1 py-1.5 rounded bg-[#8f292a] hover:bg-[#a83233] text-white text-[11px] font-bold"
                  >
                    Confirm Disband
                  </button>
                  <button
                    onClick={() => setConfirmDisbandArmy(false)}
                    className="px-3 py-1.5 rounded bg-[#261f18] border border-[#c49e5c]/30 text-[#d8cbb0] text-[11px] font-bold"
                  >
                    Cancel
                  </button>
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
};
