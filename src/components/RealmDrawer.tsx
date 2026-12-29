import React, { useState } from 'react';
import { Bot, Castle, Crown, Heart, Shield, UserPlus, Users, X } from 'lucide-react';
import { GameState, SettlementPolicy } from '../game/types';
import {
  SETTLEMENT_POLICY_INFO,
  appointHeir,
  assignCommanderToArmy,
  ensureFactionFamily,
  getFactionEconomyRates,
  getSettlementGovernor,
  marryCharacter,
  recruitGeneral,
  runAutoManageAllSettlements,
  setAllSettlementsAutoManage,
  setSettlementAutoManage,
} from '../game/simulation';
import {
  getControlledWithVassalsCount,
  getFactionMilitaryPower,
  getFactionSettlements,
} from '../game/diplomacyEngine';
import { getArmyMen, getArmyPower } from '../game/worldData';
import { getVictoryProgress } from '../game/medieval2Data';
import { getFactionFoodBalance } from '../game/foodEconomy';
import { sound } from '../game/audioEngine';

interface RealmDrawerProps {
  state: GameState;
  onClose: () => void;
  onFocusSettlement: (id: string) => void;
  onFocusArmy: (id: string) => void;
  onMutate?: (msg?: string) => void;
}

export const RealmDrawer: React.FC<RealmDrawerProps> = ({
  state,
  onClose,
  onFocusSettlement,
  onFocusArmy,
  onMutate,
}) => {
  const [tab, setTab] = useState<'ledger' | 'family'>('ledger');
  const [, setLocalTick] = useState(0);
  const player = state.factions[state.playerFactionId];
  const rates = getFactionEconomyRates(state, player.id);
  const owned = getFactionSettlements(state, player.id);
  const armies = state.armies.filter((a) => a.ownerId === player.id);
  const totalHoldings = getControlledWithVassalsCount(state, player.id);
  const vp = getVictoryProgress(state, player.id);
  const foodBal = getFactionFoodBalance(state, player.id);
  const family = ensureFactionFamily(state, player.id).filter((c) => c.isAlive);

  const notify = (msg?: string) => {
    setLocalTick((t) => t + 1);
    onMutate?.(msg);
  };

  return (
    <div className="fixed inset-0 z-40 flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-xs p-0 sm:p-4">
      <div className="flex flex-col w-full max-w-xl max-h-[85dvh] bg-[#1c1712] border border-[#c49e5c]/45 rounded-t-2xl sm:rounded-xl overflow-hidden shadow-2xl">
        <div className="flex items-center justify-between px-4 py-3 bg-[#15110d] border-b border-[#c49e5c]/30">
          <div className="flex items-center gap-2">
            <Castle className="w-5 h-5 text-[#dfb85d]" />
            <h2 className="font-display text-base font-bold text-[#f7efde]">
              {player.name}
            </h2>
          </div>
          <button onClick={onClose} className="w-9 h-9 flex items-center justify-center rounded text-[#d8cbb2] hover:bg-[#2b231b]">
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Clean Tab Switcher: Ledger | Family & Generals */}
        <div className="grid grid-cols-2 gap-1.5 px-4 py-2 bg-[#16120e] border-b border-[#c49e5c]/20 shrink-0">
          <button
            onClick={() => setTab('ledger')}
            className={`py-2 rounded text-xs font-bold flex items-center justify-center gap-1.5 border ${
              tab === 'ledger'
                ? 'bg-[#362b1f] border-[#e0b85c] text-[#f5d78c]'
                : 'bg-[#211b15] border-[#c49e5c]/20 text-[#bcae96]'
            }`}
          >
            <Castle className="w-3.5 h-3.5" /> Realm Ledger
          </button>
          <button
            onClick={() => setTab('family')}
            className={`py-2 rounded text-xs font-bold flex items-center justify-center gap-1.5 border ${
              tab === 'family'
                ? 'bg-[#362b1f] border-[#e0b85c] text-[#f5d78c]'
                : 'bg-[#211b15] border-[#c49e5c]/20 text-[#bcae96]'
            }`}
          >
            <Users className="w-3.5 h-3.5" /> Family & Generals ({family.length})
          </button>
        </div>

        <div className="overflow-y-auto scroll-medieval p-4 space-y-4">
          {tab === 'ledger' ? (
            <>
              {/* Authentic Medieval II Turn-Limited Victory Conditions */}
              <div className="p-3.5 rounded-lg bg-[#241d15] border border-[#c49e5c]/40 text-xs space-y-2.5">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <span className="font-display font-bold text-[#f0cb72]">
                    {vp.mode === 'short' ? 'Short Campaign' : 'Long Campaign'} Objective
                  </span>
                  <span
                    className={`font-bold tabular-nums px-2 py-0.5 rounded text-[10.5px] ${
                      vp.turnsRemaining <= 20
                        ? 'bg-[#5a1f1f] text-[#fca5a5] border border-[#ef4444]/50'
                        : 'bg-[#1a1510] text-[#e5c26b] border border-[#c49e5c]/30'
                    }`}
                  >
                    Turn {vp.turnNumber}/{vp.turnLimit} · {state.season} {state.year} AD
                  </span>
                </div>
                <div className="text-[11px] text-[#d6c8ae]">
                  {vp.summaryText}
                  <span className="text-[#a89a82]">
                    {' '}({vp.turnsRemaining} turns left · 2 yrs/turn{vp.mode === 'short' ? ' · same 225-turn span as Long' : ''})
                  </span>
                </div>

                <div className="space-y-1">
                  <div className="flex justify-between text-[10.5px] tabular-nums">
                    <span className="text-[#cbbda2]">Regions Controlled (incl. Vassals)</span>
                    <span className={vp.regionsHeld >= vp.targetRegions ? 'text-[#89cfa2] font-bold' : 'text-[#f5ecd9] font-bold'}>
                      {vp.regionsHeld} / {vp.targetRegions}
                    </span>
                  </div>
                  <div className="h-2 rounded-full bg-[#120e0a] overflow-hidden border border-[#c49e5c]/25">
                    <div
                      className="h-full bg-gradient-to-r from-[#b88934] to-[#f0cb72] transition-all"
                      style={{ width: `${Math.min(100, (vp.regionsHeld / Math.max(1, vp.targetRegions)) * 100)}%` }}
                    />
                  </div>
                </div>

                {vp.mode === 'long' && vp.cityStatuses.length > 0 && (
                  <div className="space-y-1 pt-1 border-t border-[#c49e5c]/15">
                    <div className="text-[10px] uppercase tracking-wider text-[#b8aa90] font-semibold">Key Regions</div>
                    {vp.cityStatuses.map((c) => (
                      <div key={c.id} className="flex items-center justify-between text-[11px]">
                        <span className={c.held ? 'text-[#89cfa2] font-semibold' : 'text-[#f3a6a2]'}>
                          {c.held ? '✓' : '○'} {c.label}
                        </span>
                        <span className="text-[#a89a82] text-[10px]">
                          {c.held ? 'Controlled' : `Held by ${c.ownerName}`}
                        </span>
                      </div>
                    ))}
                  </div>
                )}

                {vp.mode === 'short' && vp.rivalStatuses.length > 0 && (
                  <div className="space-y-1 pt-1 border-t border-[#c49e5c]/15">
                    <div className="text-[10px] uppercase tracking-wider text-[#b8aa90] font-semibold">Rivals to Outlast</div>
                    {vp.rivalStatuses.map((r) => (
                      <div key={r.id} className="flex items-center justify-between text-[11px]">
                        <span className={r.subdued ? 'text-[#89cfa2] font-semibold' : 'text-[#f3a6a2]'}>
                          {r.subdued ? '✓' : '○'} {r.name}
                        </span>
                        <span className="text-[#a89a82] text-[10px]">{r.statusLabel}</span>
                      </div>
                    ))}
                  </div>
                )}

                {state.campaignWonContinued && (
                  <div className="text-[10.5px] text-[#e5c26b] font-semibold pt-1 border-t border-[#c49e5c]/15">
                    Campaign Victory Claimed — Ruling in Sandbox Mode
                  </div>
                )}
              </div>

              {/* Seasonal Income Breakdown */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs tabular-nums">
                <div className="p-2.5 rounded-lg bg-[#251e18] border border-[#c49e5c]/20">
                  <div className="text-[#a89a82]">Gold / Season</div>
                  <div className="font-bold text-[#f0cb72] text-sm mt-0.5">
                    {rates.gold >= 0 ? '+' : ''}
                    {rates.gold}
                  </div>
                </div>
                <div className="p-2.5 rounded-lg bg-[#251e18] border border-[#c49e5c]/20">
                  <div className="text-[#a89a82]">Trade Revenue</div>
                  <div className="font-bold text-[#89cfa2] text-sm mt-0.5">+{rates.trade}</div>
                </div>
                <div className="p-2.5 rounded-lg bg-[#251e18] border border-[#c49e5c]/20">
                  <div className="text-[#a89a82]">Credibility</div>
                  <div className="font-bold text-[#f5ecd9] text-sm mt-0.5">{player.trustworthiness}/100</div>
                  <div className="text-[10px] text-[#b8aa90] mt-0.5">Chv {player.chivalry} · Drd {player.dread}</div>
                </div>
                <div className="p-2.5 rounded-lg bg-[#251e18] border border-[#c49e5c]/20">
                  <div className="text-[#a89a82]">Hegemony Goal</div>
                  <div className="font-bold text-[#e5c26b] text-sm mt-0.5">
                    {totalHoldings}/{vp.targetRegions}
                  </div>
                </div>
              </div>

              {/* Food Balance (Three Kingdoms Style · Tuned for Medieval II) */}
              <div
                className="p-3 rounded-lg bg-[#241d17] border space-y-2 text-xs tabular-nums"
                style={{
                  borderColor:
                    foodBal.status === 'famine'
                      ? 'rgba(240,128,128,0.55)'
                      : foodBal.status === 'deficit'
                      ? 'rgba(240,185,90,0.45)'
                      : 'rgba(196,158,92,0.22)',
                }}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-display font-bold text-[#e5c26b]">
                    Food Balance ({state.season})
                  </span>
                  <span className="font-bold" style={{ color: foodBal.statusColor }}>
                    {foodBal.net >= 0 ? `+${foodBal.net}` : foodBal.net}/turn · {foodBal.statusLabel}
                  </span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
                  <div>
                    <div className="text-[#a89a82]">Farms &amp; Grain</div>
                    <div className="font-bold text-[#89cfa2]">
                      +{foodBal.income}
                      {foodBal.winterPenaltyPct > 0 ? (
                        <span className="text-[#f0b95a] font-normal ml-1">(-{foodBal.winterPenaltyPct}%)</span>
                      ) : null}
                    </div>
                  </div>
                  <div>
                    <div className="text-[#a89a82]">City Size</div>
                    <div className="font-bold text-[#e3a88a]">-{foodBal.cityConsumption}</div>
                  </div>
                  <div>
                    <div className="text-[#a89a82]">Armies (Light)</div>
                    <div className="font-bold text-[#e3a88a]">-{foodBal.armyUpkeep}</div>
                  </div>
                  <div>
                    <div className="text-[#a89a82]">Granary Reserve</div>
                    <div className="font-bold text-[#f5ecd9]">
                      {foodBal.stock}/1200
                      {foodBal.tributeNet !== 0 ? (
                        <span className="text-[#cbbda2] font-normal ml-1">
                          ({foodBal.tributeNet >= 0 ? '+' : ''}{foodBal.tributeNet} trade)
                        </span>
                      ) : null}
                    </div>
                  </div>
                </div>
                <div className="text-[10.5px] text-[#cbbda2] border-t border-[#c49e5c]/15 pt-1.5">
                  {foodBal.status === 'famine'
                    ? 'Shortage active: mild -3% attrition, -5 public order & replenishment paused. Sign a 10-turn Food Trade in Diplomacy!'
                    : foodBal.status === 'deficit'
                    ? `Deficit draws from granary (${Number.isFinite(foodBal.turnsLeft) ? `~${foodBal.turnsLeft} turns buffered` : 'draining'}). -2 order until balanced.`
                    : foodBal.status === 'abundant'
                    ? 'Abundant surplus: +3 public order, +20% growth & +15% replenishment. Trade excess Food/turn for gold!'
                    : foodBal.status === 'surplus'
                    ? 'Surplus bonus: +1 public order, +10% growth & +10% replenishment.'
                    : 'Food balanced. Upgrade Granary & Fields before expanding major cities.'}
                </div>
              </div>

              {/* Kingdom-Wide AI Auto-Management (Medieval II Style) */}
              <div className="p-3 rounded-lg bg-[#162028] border border-[#7dd3fc]/35 space-y-2">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <span className="font-display text-xs font-bold text-[#bae6fd] flex items-center gap-1.5">
                    <Bot className="w-4 h-4" /> AI Settlement Management
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      onClick={() => {
                        const res = setAllSettlementsAutoManage(
                          state,
                          player.id,
                          !player.autoManageAll,
                          player.defaultPolicy ?? 'balanced'
                        );
                        sound.playClick();
                        notify(res.message);
                      }}
                      className={`px-2.5 py-1 rounded text-[10.5px] font-bold border ${
                        player.autoManageAll
                          ? 'bg-[#2c5d87] border-[#7dd3fc] text-white'
                          : 'bg-[#1d2b36] border-[#7dd3fc]/40 text-[#bae6fd]'
                      }`}
                    >
                      {player.autoManageAll ? 'AI Manage All: ON' : 'Let AI Manage All'}
                    </button>
                    {owned.some((st) => st.autoManage?.enabled) && (
                      <button
                        onClick={() => {
                          const res = runAutoManageAllSettlements(state, player.id);
                          sound.playClick();
                          notify(res.message);
                        }}
                        className="px-2 py-1 rounded bg-[#234358] hover:bg-[#2c546e] border border-[#7dd3fc]/45 text-[#e0f2fe] text-[10.5px] font-bold"
                      >
                        Run Now
                      </button>
                    )}
                  </div>
                </div>
                <div className="grid grid-cols-4 gap-1.5">
                  {(['balanced', 'financial', 'military', 'growth'] as SettlementPolicy[]).map((pol) => {
                    const active = (player.defaultPolicy ?? 'balanced') === pol;
                    return (
                      <button
                        key={pol}
                        onClick={() => {
                          const res = setAllSettlementsAutoManage(state, player.id, true, pol);
                          sound.playClick();
                          notify(res.message);
                        }}
                        className={`py-1 rounded text-[10px] font-bold border ${
                          active
                            ? 'bg-[#364d63] border-[#93c5fd] text-[#e0f2fe]'
                            : 'bg-[#131b22] border-[#7dd3fc]/15 text-[#94a3b8]'
                        }`}
                      >
                        {SETTLEMENT_POLICY_INFO[pol].label}
                      </button>
                    );
                  })}
                </div>
                <div className="text-[10px] text-[#9ec5dc]">
                  Toggle AI per stronghold below, or let the AI manage taxes, buildings, repairs, and recruitment across every settlement.
                </div>
              </div>

              {/* Owned Settlements */}
              <div>
                <h3 className="font-display text-xs font-bold text-[#e5c26b] mb-2">
                  Strongholds ({owned.length})
                </h3>
                <div className="space-y-1.5">
                  {owned.map((s) => {
                    const gov = getSettlementGovernor(state, s);
                    const am = s.autoManage;
                    return (
                      <div
                        key={s.id}
                        className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-[#241d17] hover:bg-[#30271e] border border-[#c49e5c]/20"
                      >
                        <button
                          onClick={() => onFocusSettlement(s.id)}
                          className="flex-1 min-w-0 text-left"
                        >
                          <div className="text-xs font-bold text-[#f5ecd9] truncate">
                            {s.name} <span className="text-[#dfb85d]">T{s.tier}</span>
                            {gov ? (
                              <span className="ml-1.5 text-[10px] font-normal text-[#f0cb72]">
                                · Gov: {gov.name.split(' ')[0]}
                              </span>
                            ) : null}
                          </div>
                          <div className="text-[11px] text-[#b8aa90]">
                            {s.region} · {s.specialty} · Order {Math.round(s.publicOrder)}% · Gar {getArmyMen(s.garrison)}
                          </div>
                        </button>
                        <button
                          onClick={() => {
                            const res = setSettlementAutoManage(state, s.id, { enabled: !am?.enabled });
                            sound.playClick();
                            notify(res.message);
                          }}
                          className={`px-2 py-1 rounded border text-[10px] font-bold shrink-0 ${
                            am?.enabled
                              ? 'bg-[#25638b] border-[#7dd3fc]/70 text-white'
                              : 'bg-[#1a1510] border-[#c49e5c]/25 text-[#a89a82]'
                          }`}
                        >
                          {am?.enabled ? `AI · ${SETTLEMENT_POLICY_INFO[am.policy].label}` : 'Manual'}
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Active Armies */}
              <div>
                <h3 className="font-display text-xs font-bold text-[#e5c26b] mb-2 flex items-center gap-1.5">
                  <Shield className="w-3.5 h-3.5" /> Field Armies ({armies.length})
                </h3>
                <div className="space-y-1.5">
                  {armies.map((a) => (
                    <button
                      key={a.id}
                      onClick={() => onFocusArmy(a.id)}
                      className="w-full flex items-center justify-between px-3 py-2.5 rounded-lg bg-[#241d17] hover:bg-[#30271e] border border-[#c49e5c]/20 text-left"
                    >
                      <div>
                        <div className="text-xs font-bold text-[#f5ecd9]">{a.name}</div>
                        <div className="text-[11px] text-[#b8aa90]">
                          {a.generalName} · {a.isMarching ? 'Marching' : 'Stationed'}
                        </div>
                      </div>
                      <span className="text-xs font-bold text-[#f0cb72] tabular-nums">
                        {getArmyMen(a.regiments)} men · Pwr {getArmyPower(a.regiments)}
                      </span>
                    </button>
                  ))}
                </div>
              </div>

              {/* World Power Standings */}
              <div>
                <h3 className="font-display text-xs font-bold text-[#e5c26b] mb-2">
                  Realm Standings
                </h3>
                <div className="space-y-1.5">
                  {Object.values(state.factions)
                    .filter((f) => !f.isEliminated && f.id !== 'rebels')
                    .sort((a, b) => getControlledWithVassalsCount(state, b.id) - getControlledWithVassalsCount(state, a.id))
                    .map((f) => (
                      <div
                        key={f.id}
                        className="flex items-center justify-between px-3 py-2 rounded-lg bg-[#211b15] text-xs tabular-nums"
                      >
                        <div className="flex items-center gap-2">
                          <span className="w-2.5 h-2.5 rounded-[2px]" style={{ backgroundColor: f.color }} />
                          <span className="font-semibold text-[#f5ecd9]">{f.name}</span>
                          {f.vassalOf && (
                            <span className="text-[10px] text-[#dfb85d]">
                              Vassal of {state.factions[f.vassalOf].shortName}
                            </span>
                          )}
                        </div>
                        <span className="text-[#cbbda2]">
                          {getFactionSettlements(state, f.id).length} · Pwr {getFactionMilitaryPower(state, f.id)}
                        </span>
                      </div>
                    ))}
                </div>
              </div>
            </>
          ) : (
            <div className="space-y-3">
              {/* Top Recruit General Action */}
              <div className="flex items-center justify-between gap-2 p-3 rounded-lg bg-[#241d15] border border-[#c49e5c]/35">
                <div>
                  <div className="font-display text-xs font-bold text-[#f0cb72]">Royal Dynasty & Retinue</div>
                  <div className="text-[10.5px] text-[#cbbda2]">
                    Command Stars boost army movement (+3 MP/★), battle morale, charge impact & rally radius.
                  </div>
                </div>
                <button
                  onClick={() => {
                    const res = recruitGeneral(state, player.id, owned[0]?.id ?? null);
                    if (res.ok) sound.playBuild();
                    else sound.playReject();
                    notify(res.message);
                  }}
                  className="px-3 py-2 rounded bg-[#b38632] hover:bg-[#c99940] text-[#140f08] text-[11px] font-bold flex items-center gap-1 shrink-0 whitespace-nowrap"
                >
                  <UserPlus className="w-3.5 h-3.5" /> Recruit (350g)
                </button>
              </div>

              {/* Family & Generals Cards */}
              <div className="space-y-2">
                {family.map((ch) => {
                  const isCommander = ch.role !== 'princess' && ch.role !== 'consort';
                  const assignedArmy = armies.find((a) => a.commanderId === ch.id);
                  const badgeCol =
                    ch.role === 'leader'
                      ? 'bg-[#6e4f16] text-[#fde68a] border-[#f5d78c]/60'
                      : ch.role === 'heir'
                      ? 'bg-[#2c4d66] text-[#bae6fd] border-[#7dd3fc]/50'
                      : ch.role === 'princess'
                      ? 'bg-[#5a2a47] text-[#fbcfe8] border-[#f9a8d4]/40'
                      : 'bg-[#2c251d] text-[#e5d6ba] border-[#c49e5c]/30';
                  return (
                    <div
                      key={ch.id}
                      className="p-3 rounded-lg bg-[#231c15] border border-[#c49e5c]/30 space-y-2"
                    >
                      <div className="flex items-start justify-between gap-2.5">
                        <div className="flex items-start gap-2.5 min-w-0">
                          <img
                            src={ch.portraitUrl}
                            alt={ch.name}
                            referrerPolicy="no-referrer"
                            className="w-11 h-11 rounded object-cover object-top border border-[#c49e5c]/45 shrink-0"
                          />
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="font-display text-xs font-bold text-[#f7efde] truncate">
                                {ch.name}
                              </span>
                              <span className={`px-1.5 py-0.5 rounded border text-[9px] font-bold uppercase ${badgeCol}`}>
                                {ch.role}
                              </span>
                            </div>
                            <div className="text-[10.5px] text-[#cbbda2] mt-0.5 tabular-nums">
                              Age {ch.age} · {ch.title}
                              {ch.spouseName ? ` · Wed to ${ch.spouseName}` : ''}
                            </div>
                            {isCommander && (
                              <div className="text-[10.5px] text-[#dfd1b5] mt-0.5 tabular-nums">
                                Cmd <span className="text-[#f0cb72]">{'★'.repeat(Math.min(10, ch.command))}</span>
                                {' '}· Chv {ch.chivalry} · Drd {ch.dread} · Loy {ch.loyalty}/10
                              </div>
                            )}
                            {ch.traits.length > 0 && (
                              <div className="text-[9.5px] text-[#a89a82] mt-0.5">
                                {ch.traits.join(' · ')}
                              </div>
                            )}
                          </div>
                        </div>
                      </div>

                      {/* Character Actions */}
                      <div className="flex flex-wrap gap-1.5 pt-1 border-t border-[#c49e5c]/15">
                        {isCommander && ch.role !== 'leader' && ch.role !== 'heir' && (
                          <button
                            onClick={() => {
                              const res = appointHeir(state, player.id, ch.id);
                              sound.playClick();
                              notify(res.message);
                            }}
                            className="px-2 py-1 rounded bg-[#273847] hover:bg-[#31485c] border border-[#7dd3fc]/40 text-[#e0f2fe] text-[10px] font-bold flex items-center gap-1"
                          >
                            <Crown className="w-3 h-3" /> Name Heir
                          </button>
                        )}
                        {!ch.spouseName && (
                          <button
                            onClick={() => {
                              const res = marryCharacter(state, player.id, ch.id);
                              sound.playFanfare();
                              notify(res.message);
                            }}
                            className="px-2 py-1 rounded bg-[#4f263c] hover:bg-[#66304e] border border-[#f9a8d4]/40 text-[#fce7f3] text-[10px] font-bold flex items-center gap-1"
                          >
                            <Heart className="w-3 h-3" /> {ch.role === 'princess' ? 'Arrange Marriage (+320g & Gen)' : 'Wed (+180g)'}
                          </button>
                        )}
                        {isCommander && armies.length > 0 && (
                          <div className="flex items-center gap-1 flex-wrap">
                            {armies.map((arm) => (
                              <button
                                key={arm.id}
                                onClick={() => {
                                  const res = assignCommanderToArmy(state, ch.id, arm.id);
                                  sound.playClick();
                                  notify(res.message);
                                }}
                                className={`px-2 py-1 rounded text-[10px] font-bold border ${
                                  assignedArmy?.id === arm.id
                                    ? 'bg-[#364d36] border-[#86efac]/60 text-[#dcfce7]'
                                    : 'bg-[#2a221a] border-[#c49e5c]/30 text-[#e5d6ba] hover:bg-[#382d22]'
                                }`}
                              >
                                {assignedArmy?.id === arm.id ? `Leading ${arm.name}` : `Lead ${arm.name}`}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
