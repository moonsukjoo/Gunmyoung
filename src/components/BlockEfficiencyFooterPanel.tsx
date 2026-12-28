import React, { useEffect, useState } from 'react';
import { BlockEfficiencyFooterStats, BlockEfficiencyTableResult } from '../types';
import {
  computeFooterSummaryNumbers,
  formatHours,
  formatPercent,
  makeDefaultFooterStats,
  saveMonthlyFooterStats,
} from '../services/blockEfficiencyService';
import {
  Calculator,
  Edit3,
  FileSpreadsheet,
  LayoutGrid,
  Loader2,
  Lock,
  Save,
  Sparkles,
  X,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { toast } from 'sonner';

interface BlockEfficiencyFooterPanelProps {
  result: BlockEfficiencyTableResult;
  footer: BlockEfficiencyFooterStats;
  /** 전월 진행중(미검사) 실투입 합계 — 자동 이월 제안/복원용 */
  prevMonthCarryOver?: number;
  /** 현재 footer에 전월 자동 이월값이 임시 반영 중인지 여부 */
  isAutoCarriedOver?: boolean;
  isLight: boolean;
  currentUser: { uid: string; name?: string };
  onSaved: (nextFooter: BlockEfficiencyFooterStats) => void;
}

type FooterViewMode = 'SIMPLE' | 'EXCEL';

export const BlockEfficiencyFooterPanel: React.FC<BlockEfficiencyFooterPanelProps> = ({
  result,
  footer,
  prevMonthCarryOver = 0,
  isAutoCarriedOver = false,
  isLight,
  currentUser,
  onSaved,
}) => {
  const [viewMode, setViewMode] = useState<FooterViewMode>('SIMPLE');
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [draft, setDraft] = useState<BlockEfficiencyFooterStats>(footer);

  useEffect(() => {
    setDraft(footer);
    setEditing(false);
  }, [footer, result.month]);

  const calc = computeFooterSummaryNumbers(result, editing ? draft : footer);

  const handleSave = async () => {
    setSaving(true);
    try {
      const saved = await saveMonthlyFooterStats({ ...draft, month: result.month }, currentUser);
      onSaved(saved);
      setEditing(false);
      toast.success(`${result.month} 하단 통계치(BLOCK 대비 · 기성 대비)가 저장되었습니다.`);
    } catch (err: any) {
      console.error('Footer save failed:', err);
      toast.error(`저장 실패: ${err?.message || '권한 또는 네트워크를 확인해주세요.'}`);
    } finally {
      setSaving(false);
    }
  };

  const handleResetAuto = () => {
    const base = makeDefaultFooterStats(result.month);
    if (prevMonthCarryOver > 0) {
      base.blockPrevMonthHours = prevMonthCarryOver;
    }
    setDraft(base);
  };

  const handleApplyCarryOver = () => {
    if (prevMonthCarryOver <= 0) return;
    setDraft((d) => ({ ...d, blockPrevMonthHours: prevMonthCarryOver }));
    toast.info(`전월 미검사 ${formatHours(prevMonthCarryOver, false)}H를 이월값으로 채웠습니다. [저장]을 눌러 확정하세요.`);
  };

  const cardCls = isLight ? 'bg-white border-slate-300' : 'bg-zinc-950 border-zinc-800';
  const subRowCls = isLight ? 'border-slate-200' : 'border-zinc-800/80';
  const headerBg = isLight ? 'bg-slate-100 text-slate-900' : 'bg-zinc-800/80 text-zinc-100';
  const sumBg = isLight
    ? 'bg-amber-50 text-amber-950 border-amber-300'
    : 'bg-amber-950/40 text-amber-200 border-amber-800/60';
  const inputCls = isLight
    ? 'bg-white border-slate-300 text-slate-900 focus:border-indigo-500'
    : 'bg-zinc-900 border-zinc-700 text-white focus:border-indigo-400';

  const renderNum = (val: number) => (val === 0 ? '-' : `${formatHours(val, false)}H`);
  const renderRawNum = (val: number) => (val === 0 ? '-' : formatHours(val, false));

  const renderOptionalInput = (
    value: number | undefined,
    autoVal: number,
    onChange: (next: number | undefined) => void
  ) => (
    <input
      type="number"
      step="0.5"
      value={value !== undefined ? value : ''}
      placeholder={`자동 ${formatHours(autoVal, false)}`}
      onChange={(e) => {
        const raw = e.target.value.trim();
        onChange(raw === '' ? undefined : Number(raw) || 0);
      }}
      className={`w-28 h-7 rounded-lg border px-2 text-right text-xs font-bold tabular-nums ${inputCls}`}
    />
  );

  const effTextColor = (eff: number | null) => {
    if (eff === null || eff <= 0) return 'text-muted-foreground';
    if (eff >= 1) return 'text-emerald-600 dark:text-emerald-400';
    if (eff >= 0.9) return 'text-amber-600 dark:text-amber-400';
    return 'text-rose-600 dark:text-rose-400';
  };

  return (
    <div className={`rounded-2xl border overflow-hidden shadow-sm ${cardCls}`}>
      {/* 상단 헤더 + 간단 보기/엑셀 원본 토글 + 입력 버튼 */}
      <div className="px-4 py-2.5 border-b border-border/60 flex flex-wrap items-center justify-between gap-2 bg-gradient-to-r from-amber-500/10 via-slate-500/5 to-transparent">
        <div className="flex flex-wrap items-center gap-2">
          <Calculator className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
          <h3 className="text-sm font-black">월 마감 통계치</h3>

          <div
            className={`inline-flex rounded-lg border p-0.5 text-[11px] font-black ${
              isLight ? 'bg-slate-100 border-slate-200' : 'bg-zinc-900 border-zinc-800'
            }`}
          >
            <button
              type="button"
              onClick={() => setViewMode('SIMPLE')}
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md transition-colors cursor-pointer ${
                viewMode === 'SIMPLE'
                  ? 'bg-indigo-600 text-white shadow-xs'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              <LayoutGrid className="w-3 h-3" />
              간단 보기
            </button>
            <button
              type="button"
              onClick={() => setViewMode('EXCEL')}
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md transition-colors cursor-pointer ${
                viewMode === 'EXCEL'
                  ? 'bg-indigo-600 text-white shadow-xs'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              <FileSpreadsheet className="w-3 h-3" />
              엑셀 원본 보기
            </button>
          </div>
        </div>

        <div className="flex items-center gap-1.5 flex-wrap">
          {!editing ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setEditing(true)}
              className="h-8 px-3 rounded-lg text-xs font-black gap-1.5 cursor-pointer"
            >
              <Edit3 className="w-3.5 h-3.5" />
              마감값 입력
            </Button>
          ) : (
            <>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={handleResetAuto}
                className="h-8 px-2.5 rounded-lg text-xs font-bold cursor-pointer"
              >
                자동값 복원
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => {
                  setDraft(footer);
                  setEditing(false);
                }}
                className="h-8 px-2.5 rounded-lg text-xs font-bold gap-1 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" /> 취소
              </Button>
              <Button
                type="button"
                size="sm"
                disabled={saving}
                onClick={handleSave}
                className="h-8 px-3 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black gap-1 cursor-pointer"
              >
                {saving ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Save className="w-3.5 h-3.5" />
                )}
                저장
              </Button>
            </>
          )}
        </div>
      </div>

      {viewMode === 'SIMPLE' ? (
        /* ==================== 간단 보기 (자동 vs 수기 분리) ==================== */
        <div className="p-4 space-y-3">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 text-xs">
            {/* 좌: 자동 집계 (잠금) */}
            <div
              className={`rounded-xl border overflow-hidden ${
                isLight ? 'bg-slate-50/60 border-slate-200' : 'bg-zinc-900/40 border-zinc-800'
              }`}
            >
              <div className="px-3.5 py-2 border-b border-border/50 flex items-center justify-between">
                <span className="font-black inline-flex items-center gap-1.5">
                  <Lock className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                  자동 집계 항목
                </span>
                <span className="text-[10px] font-black px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">
                  출면부 자동
                </span>
              </div>
              <div className="divide-y divide-border/40">
                <div className="px-3.5 py-2 flex items-center justify-between">
                  <span className="font-bold text-muted-foreground">{calc.curMonthNum}월 완료 블럭</span>
                  <span className="font-black tabular-nums">{renderNum(calc.completedActual)}</span>
                </div>
                <div className="px-3.5 py-2 flex items-center justify-between">
                  <span className="font-bold text-muted-foreground">{calc.curMonthNum}월 미검사(진행중)</span>
                  <span className="font-black tabular-nums">{renderNum(calc.gisungUninspected)}</span>
                </div>
                <div className="px-3.5 py-2 flex items-center justify-between">
                  <span className="font-bold text-muted-foreground">지원 작업 (직영 사상 등)</span>
                  <span className="font-black tabular-nums">{renderNum(calc.gisungDirectSasangSupport)}</span>
                </div>
                <div className="px-3.5 py-2 flex items-center justify-between">
                  <span className="font-bold text-muted-foreground">BLOCK A/S</span>
                  <span className="font-black tabular-nums">{renderNum(calc.gisungBlockAs)}</span>
                </div>
                <div className="px-3.5 py-2 flex items-center justify-between">
                  <span className="font-bold text-muted-foreground">교육 / 실투 제외</span>
                  <span className="font-black tabular-nums">{renderNum(calc.gisungEduEtc)}</span>
                </div>
              </div>
            </div>

            {/* 우: 월 1회 직접 입력 (핵심 3칸) */}
            <div
              className={`rounded-xl border overflow-hidden ${
                isLight ? 'bg-indigo-50/40 border-indigo-200' : 'bg-indigo-950/20 border-indigo-900/50'
              }`}
            >
              <div className="px-3.5 py-2 border-b border-indigo-200/70 dark:border-indigo-900/50 flex items-center justify-between gap-2">
                <span className="font-black inline-flex items-center gap-1.5 text-indigo-900 dark:text-indigo-200">
                  <Edit3 className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
                  월 마감 직접 입력 (핵심 3칸)
                </span>
                {prevMonthCarryOver > 0 && editing && (
                  <button
                    type="button"
                    onClick={handleApplyCarryOver}
                    className="inline-flex items-center gap-1 text-[10px] font-black px-2 py-0.5 rounded-full bg-indigo-600 text-white hover:bg-indigo-700 cursor-pointer"
                  >
                    <Sparkles className="w-2.5 h-2.5" />
                    전월 미검사 {formatHours(prevMonthCarryOver, false)}H 불러오기
                  </button>
                )}
              </div>

              <div className="divide-y divide-indigo-200/50 dark:divide-indigo-900/40">
                <div className="px-3.5 py-2.5 flex items-center justify-between gap-3">
                  <div>
                    <p className="font-black">기성 M/H</p>
                    <p className="text-[10px] font-medium text-muted-foreground">
                      비워두면 블럭 예산({formatHours(result.subtotal.totalBudget, false)}H) 사용
                    </p>
                  </div>
                  {editing ? (
                    <input
                      type="number"
                      step="1"
                      value={draft.gisungMH || ''}
                      placeholder={`${formatHours(result.subtotal.totalBudget, false)}`}
                      onChange={(e) =>
                        setDraft((d) => ({ ...d, gisungMH: Number(e.target.value) || 0 }))
                      }
                      className={`w-28 h-8 rounded-lg border px-2 text-right text-xs font-black tabular-nums shrink-0 ${inputCls}`}
                    />
                  ) : (
                    <span className="text-sm font-black tabular-nums text-indigo-700 dark:text-indigo-300 shrink-0">
                      {calc.gisungMH > 0
                        ? `${formatHours(calc.gisungMH, false)}H`
                        : `예산 ${formatHours(result.subtotal.totalBudget, false)}H`}
                    </span>
                  )}
                </div>

                <div className="px-3.5 py-2.5 flex items-center justify-between gap-3">
                  <div>
                    <p className="font-black">비호선 (간접인원)</p>
                    <p className="text-[10px] font-medium text-muted-foreground">
                      대표·실장·소장·총무·경리·직장·팀장·반장·안전
                    </p>
                  </div>
                  {editing ? (
                    <input
                      type="number"
                      step="0.5"
                      value={draft.gisungNonShipHours || ''}
                      placeholder="0"
                      onChange={(e) => {
                        const v = Number(e.target.value) || 0;
                        // 간단 보기에서는 BLOCK/기성 비호선 동일 적용해 중복 입력 제거
                        setDraft((d) => ({ ...d, blockNonShipHours: v, gisungNonShipHours: v }));
                      }}
                      className={`w-28 h-8 rounded-lg border px-2 text-right text-xs font-black tabular-nums shrink-0 ${inputCls}`}
                    />
                  ) : (
                    <span className="text-sm font-black tabular-nums shrink-0">
                      {renderNum(calc.gisungNonShip)}
                    </span>
                  )}
                </div>

                <div className="px-3.5 py-2.5 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <p className="font-black">{calc.prevMonthNum}월 이월 실투입</p>
                      {isAutoCarriedOver && !editing && (
                        <span className="text-[9px] font-black px-1.5 py-0.5 rounded bg-teal-500/15 text-teal-700 dark:text-teal-300">
                          전월 자동이월
                        </span>
                      )}
                    </div>
                    <p className="text-[10px] font-medium text-muted-foreground">
                      {prevMonthCarryOver > 0
                        ? `지난달 미검사 실투입: ${formatHours(prevMonthCarryOver, false)}H`
                        : '지난달 미검사(진행중) 실투입 없음'}
                    </p>
                  </div>
                  {editing ? (
                    <input
                      type="number"
                      step="0.5"
                      value={draft.blockPrevMonthHours || ''}
                      placeholder={prevMonthCarryOver > 0 ? `${formatHours(prevMonthCarryOver, false)}` : '0'}
                      onChange={(e) =>
                        setDraft((d) => ({ ...d, blockPrevMonthHours: Number(e.target.value) || 0 }))
                      }
                      className={`w-28 h-8 rounded-lg border px-2 text-right text-xs font-black tabular-nums shrink-0 ${inputCls}`}
                    />
                  ) : (
                    <span className="text-sm font-black tabular-nums shrink-0">
                      {renderNum(calc.blockPrevMonth)}
                    </span>
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* 핵심 결론 비교 1줄 */}
          <div className={`rounded-xl border p-3 grid grid-cols-1 sm:grid-cols-2 gap-3 ${sumBg}`}>
            <div className="flex items-center justify-between gap-2 sm:border-r sm:border-amber-300/60 dark:sm:border-amber-800/50 sm:pr-3">
              <div>
                <p className="text-[11px] font-black opacity-80">BLOCK 대비 능률 (비호선+이월+당월)</p>
                <p className="text-[10px] font-bold opacity-70 tabular-nums">
                  기성 {formatHours(calc.blockGisung, false)}H ÷ 투입 {formatHours(calc.blockTotalInput, false)}H
                </p>
              </div>
              <span className={`text-xl font-black tabular-nums ${effTextColor(calc.blockEff)}`}>
                {formatPercent(calc.blockEff)}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <div>
                <p className="text-[11px] font-black opacity-80">기성 대비 능률 (전체 월 실투입 기준)</p>
                <p className="text-[10px] font-bold opacity-70 tabular-nums">
                  기성 {formatHours(calc.gisungBaseForEff, false)}H ÷ 전체 {formatHours(calc.gisungTotalInput, false)}H
                </p>
              </div>
              <span className={`text-xl font-black tabular-nums ${effTextColor(calc.gisungEff)}`}>
                {formatPercent(calc.gisungEff)}
              </span>
            </div>
          </div>

          <p className="text-[10px] font-medium text-muted-foreground text-right">
            BLOCK/기성 비호선을 다르게 입력하거나 지원·A/S·교육 수치를 직접 덮어쓰려면 오른쪽 위 [엑셀 원본 보기]를 누르세요.
          </p>
        </div>
      ) : (
        /* ==================== 엑셀 원본 보기 (다운로드 양식 100% 동일) ==================== */
        <>
          <div className={`grid grid-cols-1 sm:grid-cols-3 border-b ${subRowCls}`}>
            <div
              className={`px-4 py-2.5 flex items-center justify-between gap-2 sm:border-r border-b sm:border-b-0 ${subRowCls}`}
            >
              <span className="text-xs font-black text-muted-foreground">기성M/H</span>
              {editing ? (
                <input
                  type="number"
                  step="1"
                  value={draft.gisungMH || ''}
                  placeholder={`기본 예산 ${formatHours(result.subtotal.totalBudget, false)}`}
                  onChange={(e) =>
                    setDraft((d) => ({ ...d, gisungMH: Number(e.target.value) || 0 }))
                  }
                  className={`w-32 h-7 rounded-lg border px-2 text-right text-xs font-black tabular-nums ${inputCls}`}
                />
              ) : (
                <span className="text-sm font-black tabular-nums text-indigo-600 dark:text-indigo-400">
                  {calc.gisungMH > 0
                    ? `${formatHours(calc.gisungMH, false)}H`
                    : `예산 ${formatHours(result.subtotal.totalBudget, false)}H`}
                </span>
              )}
            </div>
            <div
              className={`px-4 py-2.5 flex items-center justify-between gap-2 sm:border-r border-b sm:border-b-0 ${subRowCls}`}
            >
              <span className="text-xs font-black text-muted-foreground">직영사상M/H</span>
              {editing ? (
                <input
                  type="number"
                  step="0.5"
                  value={draft.directSasangMH || ''}
                  placeholder="0"
                  onChange={(e) =>
                    setDraft((d) => ({ ...d, directSasangMH: Number(e.target.value) || 0 }))
                  }
                  className={`w-28 h-7 rounded-lg border px-2 text-right text-xs font-black tabular-nums ${inputCls}`}
                />
              ) : (
                <span className="text-sm font-black tabular-nums">
                  {renderRawNum(calc.directSasangMH)}
                </span>
              )}
            </div>
            <div className="px-4 py-2.5 flex items-center justify-between gap-2">
              <span className="text-xs font-black text-muted-foreground">안전+외국인 교육</span>
              {editing ? (
                <input
                  type="number"
                  step="0.5"
                  value={draft.safetyForeignEduMH || ''}
                  placeholder="0"
                  onChange={(e) =>
                    setDraft((d) => ({ ...d, safetyForeignEduMH: Number(e.target.value) || 0 }))
                  }
                  className={`w-28 h-7 rounded-lg border px-2 text-right text-xs font-black tabular-nums ${inputCls}`}
                />
              ) : (
                <span className="text-sm font-black tabular-nums">
                  {renderRawNum(calc.safetyForeignEduMH)}
                </span>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 divide-y lg:divide-y-0 lg:divide-x divide-border/60 text-xs">
            {/* 좌측: BLOCK 대비 */}
            <div className="flex flex-col">
              <div className={`px-4 py-2 font-black border-b ${subRowCls} ${headerBg}`}>
                BLOCK 대비
              </div>
              <div className="flex-1 divide-y divide-border/40">
                <div className="px-4 py-2 flex items-center justify-between gap-3">
                  <span className="font-bold">
                    비호선{' '}
                    <span className="text-[11px] font-medium text-muted-foreground">
                      (대표, 실장, 소장, 총무, 경리, 직장, 팀장, 반장, 안전)
                    </span>
                  </span>
                  {editing ? (
                    <input
                      type="number"
                      step="0.5"
                      value={draft.blockNonShipHours || ''}
                      placeholder="0"
                      onChange={(e) =>
                        setDraft((d) => ({ ...d, blockNonShipHours: Number(e.target.value) || 0 }))
                      }
                      className={`w-28 h-7 rounded-lg border px-2 text-right text-xs font-bold tabular-nums shrink-0 ${inputCls}`}
                    />
                  ) : (
                    <span className="font-black tabular-nums shrink-0">
                      {renderRawNum(calc.blockNonShip)}
                    </span>
                  )}
                </div>

                <div className="px-4 py-2 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="font-bold">{calc.prevMonthNum}월 실투입 (전월 이월)</span>
                    {isAutoCarriedOver && !editing && (
                      <span className="text-[9px] font-black px-1.5 py-0.5 rounded bg-teal-500/15 text-teal-700 dark:text-teal-300">
                        자동이월
                      </span>
                    )}
                    {editing && prevMonthCarryOver > 0 && (
                      <button
                        type="button"
                        onClick={handleApplyCarryOver}
                        className="text-[10px] font-black text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer"
                      >
                        (전월 미검사 {formatHours(prevMonthCarryOver, false)}H 불러오기)
                      </button>
                    )}
                  </div>
                  {editing ? (
                    <input
                      type="number"
                      step="0.5"
                      value={draft.blockPrevMonthHours || ''}
                      placeholder="0"
                      onChange={(e) =>
                        setDraft((d) => ({ ...d, blockPrevMonthHours: Number(e.target.value) || 0 }))
                      }
                      className={`w-28 h-7 rounded-lg border px-2 text-right text-xs font-bold tabular-nums shrink-0 ${inputCls}`}
                    />
                  ) : (
                    <span className="font-black tabular-nums shrink-0">
                      {renderRawNum(calc.blockPrevMonth)}
                    </span>
                  )}
                </div>

                <div className="px-4 py-2 flex items-center justify-between gap-3">
                  <span className="font-bold">
                    {calc.curMonthNum}월 실투입{' '}
                    <span className="text-[10px] font-bold text-emerald-600 dark:text-emerald-400">
                      (자동)
                    </span>
                  </span>
                  <span className="font-black tabular-nums shrink-0">
                    {renderRawNum(calc.blockCurMonth)}
                  </span>
                </div>
              </div>

              <div
                className={`px-4 py-2.5 border-t flex flex-wrap items-center justify-between gap-2 font-black ${sumBg}`}
              >
                <span>
                  블럭 기성 / 투입공수 ({calc.prevMonthNum}월 {calc.curMonthNum}월 실투입)
                </span>
                <div className="flex items-center gap-3 tabular-nums">
                  <span className="text-[11px]">기성 {formatHours(calc.blockGisung, false)}</span>
                  <span className="text-[11px]">투입 {formatHours(calc.blockTotalInput, false)}</span>
                  <span className={`text-sm ${effTextColor(calc.blockEff)}`}>
                    {formatPercent(calc.blockEff)}
                  </span>
                </div>
              </div>
            </div>

            {/* 우측: 기성 대비 실투입 */}
            <div className="flex flex-col">
              <div className={`px-4 py-2 font-black border-b ${subRowCls} ${headerBg}`}>
                기성 대비 실투입
              </div>
              <div className="flex-1 divide-y divide-border/40">
                <div className="px-4 py-2 flex items-center justify-between gap-3">
                  <span className="font-bold">
                    비호선{' '}
                    <span className="text-[11px] font-medium text-muted-foreground">
                      (대표, 실장, 소장, 총무, 경리, 직장, 팀장, 반장, 안전)
                    </span>
                  </span>
                  {editing ? (
                    <input
                      type="number"
                      step="0.5"
                      value={draft.gisungNonShipHours || ''}
                      placeholder="0"
                      onChange={(e) =>
                        setDraft((d) => ({ ...d, gisungNonShipHours: Number(e.target.value) || 0 }))
                      }
                      className={`w-28 h-7 rounded-lg border px-2 text-right text-xs font-bold tabular-nums shrink-0 ${inputCls}`}
                    />
                  ) : (
                    <span className="font-black tabular-nums shrink-0">
                      {renderRawNum(calc.gisungNonShip)}
                    </span>
                  )}
                </div>

                <div className="px-4 py-2 flex items-center justify-between gap-3">
                  <span className="font-bold">
                    {calc.prevMonthNum}월, {calc.curMonthNum}월 실투입{' '}
                    <span className="text-[10px] font-bold text-emerald-600 dark:text-emerald-400">
                      (완료분 자동)
                    </span>
                  </span>
                  <span className="font-black tabular-nums shrink-0">
                    {renderRawNum(calc.gisungMainActual)}
                  </span>
                </div>

                <div className="px-4 py-2 flex items-center justify-between gap-3">
                  <span className="font-bold">
                    {calc.curMonthNum}월 미검사 실투입{' '}
                    <span className="text-[10px] font-bold text-emerald-600 dark:text-emerald-400">
                      (진행중 자동)
                    </span>
                  </span>
                  {editing
                    ? renderOptionalInput(
                        draft.gisungUninspectedOverride,
                        calc.inProgressActual,
                        (v) => setDraft((d) => ({ ...d, gisungUninspectedOverride: v }))
                      )
                    : (
                      <span className="font-black tabular-nums shrink-0">
                        {renderRawNum(calc.gisungUninspected)}
                      </span>
                    )}
                </div>

                <div className="px-4 py-2 flex items-center justify-between gap-3">
                  <span className="font-bold">
                    {calc.curMonthNum}월 직영 사상 지원{' '}
                    <span className="text-[10px] font-bold text-emerald-600 dark:text-emerald-400">
                      (지원작업 자동)
                    </span>
                  </span>
                  {editing
                    ? renderOptionalInput(
                        draft.gisungDirectSasangSupportOverride,
                        result.totalSupportHours,
                        (v) => setDraft((d) => ({ ...d, gisungDirectSasangSupportOverride: v }))
                      )
                    : (
                      <span className="font-black tabular-nums shrink-0">
                        {renderRawNum(calc.gisungDirectSasangSupport)}
                      </span>
                    )}
                </div>

                <div className="px-4 py-2 flex items-center justify-between gap-3">
                  <span className="font-bold">
                    {calc.curMonthNum}월 교육공수 + 기타{' '}
                    <span className="text-[10px] font-bold text-emerald-600 dark:text-emerald-400">
                      (실투제외 자동)
                    </span>
                  </span>
                  {editing
                    ? renderOptionalInput(
                        draft.gisungEducationEtcOverride,
                        result.totalExcludedHours,
                        (v) => setDraft((d) => ({ ...d, gisungEducationEtcOverride: v }))
                      )
                    : (
                      <span className="font-black tabular-nums shrink-0">
                        {renderRawNum(calc.gisungEduEtc)}
                      </span>
                    )}
                </div>

                <div className="px-4 py-2 flex items-center justify-between gap-3">
                  <span className="font-bold">
                    {calc.curMonthNum}월 BLOCK A/S{' '}
                    <span className="text-[10px] font-bold text-emerald-600 dark:text-emerald-400">
                      (A/S 자동)
                    </span>
                  </span>
                  {editing
                    ? renderOptionalInput(
                        draft.gisungBlockAsOverride,
                        result.totalAsHours,
                        (v) => setDraft((d) => ({ ...d, gisungBlockAsOverride: v }))
                      )
                    : (
                      <span className="font-black tabular-nums shrink-0">
                        {renderRawNum(calc.gisungBlockAs)}
                      </span>
                    )}
                </div>

                <div
                  className={`px-4 py-2 flex items-center justify-between gap-3 ${
                    isLight ? 'bg-slate-50' : 'bg-zinc-900/50'
                  }`}
                >
                  <span className="font-black">{calc.curMonthNum}월 실투입공수 합계</span>
                  <span className="font-black tabular-nums text-indigo-600 dark:text-indigo-400 shrink-0">
                    {renderRawNum(calc.gisungTotalInput)}
                  </span>
                </div>
              </div>

              <div
                className={`px-4 py-2.5 border-t flex flex-wrap items-center justify-between gap-2 font-black ${sumBg}`}
              >
                <span>기성대비 / {calc.curMonthNum}월 실투입 공수</span>
                <div className="flex items-center gap-3 tabular-nums">
                  <span className="text-[11px]">
                    기성 {formatHours(calc.gisungBaseForEff, false)}
                  </span>
                  <span className="text-[11px]">
                    실투입 {formatHours(calc.gisungTotalInput, false)}
                  </span>
                  <span className={`text-sm ${effTextColor(calc.gisungEff)}`}>
                    {formatPercent(calc.gisungEff)}
                  </span>
                </div>
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
};
