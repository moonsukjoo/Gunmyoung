import React, { useMemo, useState } from 'react';
import {
  BlockEfficiencyFooterStats,
  BlockEfficiencyTableResult,
  EfficiencyConfig,
} from '../types';
import {
  calcEfficiency,
  computeFooterSummaryNumbers,
  formatHours,
  formatPercent,
} from '../services/blockEfficiencyService';
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  Camera,
  CheckCircle2,
  Clock,
  Layers,
  TrendingUp,
  Users,
} from 'lucide-react';

interface BlockEfficiencyOverviewProps {
  result: BlockEfficiencyTableResult;
  footer: BlockEfficiencyFooterStats;
  config: EfficiencyConfig;
  isLight: boolean;
  onJumpToBlock?: (rowKey: string) => void;
}

const getTrafficStyle = (eff: number | null, isLight: boolean) => {
  if (eff === null || !Number.isFinite(eff) || eff <= 0) {
    return {
      dot: 'bg-slate-400',
      text: isLight ? 'text-slate-500' : 'text-zinc-400',
      pill: isLight
        ? 'bg-slate-100 text-slate-600 border-slate-200'
        : 'bg-zinc-800 text-zinc-400 border-zinc-700',
      label: '미집계',
    };
  }
  if (eff >= 1) {
    return {
      dot: 'bg-emerald-500',
      text: isLight ? 'text-emerald-700' : 'text-emerald-400',
      pill: isLight
        ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
        : 'bg-emerald-950/50 text-emerald-300 border-emerald-800/60',
      label: '양호',
    };
  }
  if (eff >= 0.9) {
    return {
      dot: 'bg-amber-500',
      text: isLight ? 'text-amber-700' : 'text-amber-400',
      pill: isLight
        ? 'bg-amber-50 text-amber-700 border-amber-200'
        : 'bg-amber-950/50 text-amber-300 border-amber-800/60',
      label: '주의',
    };
  }
  return {
    dot: 'bg-rose-500',
    text: isLight ? 'text-rose-700' : 'text-rose-400',
    pill: isLight
      ? 'bg-rose-50 text-rose-700 border-rose-200'
      : 'bg-rose-950/50 text-rose-300 border-rose-800/60',
    label: '초과',
  };
};

const formatDeltaHours = (budget: number, actual: number): { text: string; isPlus: boolean } => {
  const diff = Math.round((budget - actual) * 10) / 10;
  if (diff === 0) return { text: '0H', isPlus: true };
  return {
    text: `${diff > 0 ? '+' : ''}${formatHours(diff, false)}H`,
    isPlus: diff >= 0,
  };
};

interface FlowSegment {
  key: string;
  label: string;
  hours: number;
  barCls: string;
  dotCls: string;
}

export const BlockEfficiencyOverview: React.FC<BlockEfficiencyOverviewProps> = ({
  result,
  footer,
  isLight,
  onJumpToBlock,
}) => {
  const [activeSegKey, setActiveSegKey] = useState<string | null>(null);

  const calc = useMemo(
    () => computeFooterSummaryNumbers(result, footer),
    [result, footer]
  );

  const cardCls = isLight ? 'bg-white border-slate-200' : 'bg-zinc-900/70 border-zinc-800';
  const blockEffStyle = getTrafficStyle(result.subtotal.overallEfficiency, isLight);
  const gisungEffStyle = getTrafficStyle(calc.gisungEff, isLight);

  const blockDelta = formatDeltaHours(result.subtotal.totalBudget, result.subtotal.totalActual);
  const gisungDelta = formatDeltaHours(calc.gisungBaseForEff, calc.gisungTotalInput);

  // 비생산(숨은) 공수 합계 = 비호선(기성기준) + 지원 + A/S + 교육/제외
  const nonShipHours = calc.gisungNonShip;
  const nonProdTotal = Math.round(
    (nonShipHours + calc.gisungDirectSasangSupport + calc.gisungBlockAs + calc.gisungEduEtc) * 10
  ) / 10;
  const nonProdDenom = calc.gisungTotalInput > 0 ? calc.gisungTotalInput : result.subtotal.totalActual + nonProdTotal;
  const nonProdRatio = nonProdDenom > 0 ? nonProdTotal / nonProdDenom : null;

  const nonProdTop2 = useMemo(() => {
    const items = [
      { label: '비호선', h: nonShipHours },
      { label: '지원', h: calc.gisungDirectSasangSupport },
      { label: 'A/S', h: calc.gisungBlockAs },
      { label: '교육/제외', h: calc.gisungEduEtc },
    ]
      .filter((i) => i.h > 0)
      .sort((a, b) => b.h - a.h);
    return items.slice(0, 2);
  }, [nonShipHours, calc.gisungDirectSasangSupport, calc.gisungBlockAs, calc.gisungEduEtc]);

  // 공수 흐름 가로 누적 막대 세그먼트
  const flowSegments = useMemo<FlowSegment[]>(() => {
    const all: FlowSegment[] = [
      {
        key: 'completed',
        label: '완료 블럭',
        hours: calc.completedActual,
        barCls: 'bg-emerald-500',
        dotCls: 'bg-emerald-500',
      },
      {
        key: 'prev',
        label: '전월 이월',
        hours: calc.blockPrevMonth,
        barCls: 'bg-teal-400',
        dotCls: 'bg-teal-400',
      },
      {
        key: 'uninspected',
        label: '진행중(미검사)',
        hours: calc.gisungUninspected,
        barCls: 'bg-amber-400',
        dotCls: 'bg-amber-400',
      },
      {
        key: 'nonship',
        label: '비호선',
        hours: calc.gisungNonShip,
        barCls: 'bg-slate-400',
        dotCls: 'bg-slate-400',
      },
      {
        key: 'support',
        label: '지원',
        hours: calc.gisungDirectSasangSupport,
        barCls: 'bg-sky-500',
        dotCls: 'bg-sky-500',
      },
      {
        key: 'as',
        label: 'A/S',
        hours: calc.gisungBlockAs,
        barCls: 'bg-rose-500',
        dotCls: 'bg-rose-500',
      },
      {
        key: 'edu',
        label: '교육/기타',
        hours: calc.gisungEduEtc,
        barCls: 'bg-violet-500',
        dotCls: 'bg-violet-500',
      },
    ];
    return all.filter((s) => s.hours > 0);
  }, [calc]);

  const flowTotal = useMemo(
    () => flowSegments.reduce((sum, s) => sum + s.hours, 0),
    [flowSegments]
  );

  // 팀 4칸 한 줄 요약 (취부본팀 / 취부물량 / 용접본팀(+사상) / 용접물량)
  const teamCards = useMemo(() => {
    const th = result.subtotal.teamHours;
    const chibuTotal = result.subtotal.tradeActuals.chibu || 0;
    const chibuBudget = result.subtotal.tradeBudgets.chibu || 0;
    const chibuEff = result.subtotal.tradeEfficiency.chibu;

    const yongjeopActual = result.subtotal.tradeActuals.yongjeop || 0;
    const sasangActual = result.subtotal.tradeActuals.sasang || 0;
    const yongjeopSasangActual = yongjeopActual + sasangActual;
    const yongjeopSasangBudget =
      (result.subtotal.tradeBudgets.yongjeop || 0) + (result.subtotal.tradeBudgets.sasang || 0);
    const yongjeopSasangEff = calcEfficiency(yongjeopSasangBudget, yongjeopSasangActual);

    const chibuChoi = th['chibu_choi'] || 0;
    const chibuLeeGi = th['chibu_lee_gi'] || 0;
    const chibuHeating = th['chibu_heating'] || 0;
    const yongjeopLeeJk = th['yongjeop_lee_jk'] || 0;
    const sasangLeeJk = th['sasang_lee_jk'] || 0;
    const yongjeopLeeHr = th['yongjeop_lee_hr'] || 0;

    return [
      {
        key: 'chibu_main',
        title: '취부본팀',
        leader: '최락권 직장',
        hours: chibuChoi,
        subNote: chibuHeating > 0 ? `곡직·히팅 ${formatHours(chibuHeating, false)}H 별도` : '',
        share: chibuTotal > 0 ? chibuChoi / chibuTotal : null,
        tradeEff: chibuEff,
        tradeLabel: '취부 능률',
      },
      {
        key: 'chibu_out',
        title: '취부물량',
        leader: '이광일 팀장',
        hours: chibuLeeGi,
        subNote: '',
        share: chibuTotal > 0 ? chibuLeeGi / chibuTotal : null,
        tradeEff: chibuEff,
        tradeLabel: '취부 능률',
      },
      {
        key: 'weld_main',
        title: '용접본팀(+사상)',
        leader: '이진국 직장',
        hours: yongjeopLeeJk + sasangLeeJk,
        subNote:
          sasangLeeJk > 0
            ? `용접 ${formatHours(yongjeopLeeJk, false)}H · 사상 ${formatHours(sasangLeeJk, false)}H`
            : '',
        share: yongjeopSasangActual > 0 ? (yongjeopLeeJk + sasangLeeJk) / yongjeopSasangActual : null,
        tradeEff: yongjeopSasangEff,
        tradeLabel: '용접·사상 능률',
      },
      {
        key: 'weld_out',
        title: '용접물량',
        leader: '이하림 팀장',
        hours: yongjeopLeeHr,
        subNote: '',
        share: yongjeopActual > 0 ? yongjeopLeeHr / yongjeopActual : null,
        tradeEff: result.subtotal.tradeEfficiency.yongjeop,
        tradeLabel: '용접 능률',
      },
    ];
  }, [result]);

  // 예산 초과 주의 블럭 TOP 3
  const topOverrunBlocks = useMemo(() => {
    return result.rows
      .filter((r) => r.totalBudget > 0 && r.totalActual > r.totalBudget)
      .map((r) => ({
        row: r,
        overHours: Math.round((r.totalActual - r.totalBudget) * 10) / 10,
      }))
      .sort((a, b) => b.overHours - a.overHours)
      .slice(0, 3);
  }, [result.rows]);

  const inProgressCount = result.totalBlocks - result.completedBlocks;
  const effGapPp =
    result.subtotal.overallEfficiency !== null && calc.gisungEff !== null
      ? Math.round((calc.gisungEff - result.subtotal.overallEfficiency) * 1000) / 10
      : null;

  return (
    <div className="space-y-3">
      {/* 1. 핵심 결론 3장 */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        {/* 카드 1: 순수 BLOCK 능률 */}
        <div className={`rounded-2xl border p-4 flex flex-col justify-between gap-2 ${cardCls}`}>
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-black text-muted-foreground flex items-center gap-1.5">
              <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${blockEffStyle.dot}`} />
              순수 BLOCK 능률
            </span>
            <span
              className={`text-[10px] font-black px-2 py-0.5 rounded-full border ${blockEffStyle.pill}`}
            >
              {blockEffStyle.label}
            </span>
          </div>
          <div className="flex items-baseline justify-between gap-2 flex-wrap">
            <p className={`text-3xl font-black tabular-nums tracking-tight ${blockEffStyle.text}`}>
              {formatPercent(result.subtotal.overallEfficiency)}
            </p>
            {result.subtotal.totalBudget > 0 && (
              <span
                className={`inline-flex items-center gap-0.5 text-xs font-black tabular-nums px-2 py-0.5 rounded-lg ${
                  blockDelta.isPlus
                    ? isLight
                      ? 'bg-emerald-50 text-emerald-700'
                      : 'bg-emerald-950/50 text-emerald-300'
                    : isLight
                    ? 'bg-rose-50 text-rose-700'
                    : 'bg-rose-950/50 text-rose-300'
                }`}
              >
                {blockDelta.isPlus ? (
                  <ArrowUpRight className="w-3.5 h-3.5" />
                ) : (
                  <ArrowDownRight className="w-3.5 h-3.5" />
                )}
                {blockDelta.isPlus ? `여유 ${blockDelta.text}` : `초과 ${blockDelta.text}`}
              </span>
            )}
          </div>
          <p className="text-[11px] font-bold text-muted-foreground tabular-nums">
            예산 {formatHours(result.subtotal.totalBudget, false)}H · 실투입{' '}
            {formatHours(result.subtotal.totalActual, false)}H
          </p>
        </div>

        {/* 카드 2: 기성 대비 실제 능률 */}
        <div className={`rounded-2xl border p-4 flex flex-col justify-between gap-2 ${cardCls}`}>
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-black text-muted-foreground flex items-center gap-1.5">
              <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${gisungEffStyle.dot}`} />
              기성 대비 실제 능률
            </span>
            <span
              className={`text-[10px] font-black px-2 py-0.5 rounded-full border ${gisungEffStyle.pill}`}
            >
              {effGapPp !== null ? `BLOCK 대비 ${effGapPp > 0 ? '+' : ''}${effGapPp}%p` : gisungEffStyle.label}
            </span>
          </div>
          <div className="flex items-baseline justify-between gap-2 flex-wrap">
            <p className={`text-3xl font-black tabular-nums tracking-tight ${gisungEffStyle.text}`}>
              {formatPercent(calc.gisungEff)}
            </p>
            {calc.gisungBaseForEff > 0 && calc.gisungTotalInput > 0 && (
              <span
                className={`inline-flex items-center gap-0.5 text-xs font-black tabular-nums px-2 py-0.5 rounded-lg ${
                  gisungDelta.isPlus
                    ? isLight
                      ? 'bg-emerald-50 text-emerald-700'
                      : 'bg-emerald-950/50 text-emerald-300'
                    : isLight
                    ? 'bg-rose-50 text-rose-700'
                    : 'bg-rose-950/50 text-rose-300'
                }`}
              >
                {gisungDelta.isPlus ? (
                  <ArrowUpRight className="w-3.5 h-3.5" />
                ) : (
                  <ArrowDownRight className="w-3.5 h-3.5" />
                )}
                {gisungDelta.text}
              </span>
            )}
          </div>
          <p className="text-[11px] font-bold text-muted-foreground tabular-nums">
            {calc.gisungMH > 0 ? '입력 기성' : '기본 예산'}{' '}
            {formatHours(calc.gisungBaseForEff, false)}H · 전체 실투입{' '}
            {formatHours(calc.gisungTotalInput, false)}H
          </p>
        </div>

        {/* 카드 3: 비생산(숨은) 공수 비중 */}
        <div className={`rounded-2xl border p-4 flex flex-col justify-between gap-2 ${cardCls}`}>
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-black text-muted-foreground flex items-center gap-1.5">
              <TrendingUp className="w-3.5 h-3.5 text-indigo-500" />
              비생산(숨은) 공수 비중
            </span>
            <span
              className={`text-[10px] font-black px-2 py-0.5 rounded-full border ${
                isLight
                  ? 'bg-indigo-50 text-indigo-700 border-indigo-200'
                  : 'bg-indigo-950/50 text-indigo-300 border-indigo-800/60'
              }`}
            >
              {formatHours(nonProdTotal, false)}H
            </span>
          </div>
          <div className="flex items-baseline justify-between gap-2">
            <p className="text-3xl font-black tabular-nums tracking-tight text-indigo-600 dark:text-indigo-400">
              {formatPercent(nonProdRatio)}
            </p>
            <span className="text-[11px] font-bold text-muted-foreground">전체 투입 대비</span>
          </div>
          <p className="text-[11px] font-bold text-muted-foreground truncate">
            {nonProdTop2.length > 0
              ? nonProdTop2.map((i) => `${i.label} ${formatHours(i.h, false)}H`).join(' · ')
              : '비호선 · 지원 · A/S · 제외 없음'}
          </p>
        </div>
      </div>

      {/* 2. 얇은 1줄 운영 요약 바 + 신호등 기준 */}
      <div
        className={`rounded-xl border px-3.5 py-2 flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 text-[11px] font-bold ${
          isLight ? 'bg-slate-50/80 border-slate-200 text-slate-600' : 'bg-zinc-900/50 border-zinc-800 text-zinc-300'
        }`}
      >
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 tabular-nums">
          <span className="inline-flex items-center gap-1">
            <Layers className="w-3.5 h-3.5 text-indigo-500" />
            집계 블럭 <strong className="text-foreground">{result.totalBlocks}</strong>개
          </span>
          <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400">
            <CheckCircle2 className="w-3.5 h-3.5" />
            완료 <strong>{result.completedBlocks}</strong>
          </span>
          <span className="inline-flex items-center gap-1 text-amber-600 dark:text-amber-400">
            <Clock className="w-3.5 h-3.5" />
            진행중 <strong>{Math.max(0, inProgressCount)}</strong>
          </span>
          <span className="inline-flex items-center gap-1">
            <Camera className="w-3.5 h-3.5 text-rose-500" />
            출면부 <strong className="text-foreground">{result.totalLogsCount}</strong>장
          </span>
          <span className="hidden sm:inline text-muted-foreground">
            가중 환산 <strong className="text-foreground">{formatPercent(result.subtotal.weightedEfficiency)}</strong>
          </span>
        </div>

        <div className="flex items-center gap-2.5 text-[10px] font-black">
          <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400">
            <span className="w-2 h-2 rounded-full bg-emerald-500" /> 100%↑
          </span>
          <span className="inline-flex items-center gap-1 text-amber-600 dark:text-amber-400">
            <span className="w-2 h-2 rounded-full bg-amber-500" /> 90~99%
          </span>
          <span className="inline-flex items-center gap-1 text-rose-600 dark:text-rose-400">
            <span className="w-2 h-2 rounded-full bg-rose-500" /> 90%↓
          </span>
        </div>
      </div>

      {/* 3. 공수 흐름 가로 누적 막대 (BLOCK vs 기성 차이 시각화) */}
      {flowTotal > 0 && (
        <div className={`rounded-2xl border p-3.5 space-y-2.5 ${cardCls}`}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-black">
              이번 달 전체 공수 흐름
              <span className="ml-1.5 text-[11px] font-bold text-muted-foreground">
                (합계 {formatHours(flowTotal, false)}H)
              </span>
            </span>
            {activeSegKey ? (
              (() => {
                const seg = flowSegments.find((s) => s.key === activeSegKey);
                if (!seg) return null;
                return (
                  <span className="text-[11px] font-black text-indigo-600 dark:text-indigo-400 tabular-nums">
                    {seg.label}: {formatHours(seg.hours, false)}H ({((seg.hours / flowTotal) * 100).toFixed(1)}%)
                  </span>
                );
              })()
            ) : (
              <span className="text-[10px] font-bold text-muted-foreground">
                항목을 누르면 비중이 강조됩니다
              </span>
            )}
          </div>

          <div className="h-3.5 w-full rounded-full overflow-hidden flex gap-0.5 bg-slate-100 dark:bg-zinc-800">
            {flowSegments.map((seg) => {
              const widthPct = Math.max(1.5, (seg.hours / flowTotal) * 100);
              const dimmed = activeSegKey && activeSegKey !== seg.key;
              return (
                <button
                  key={seg.key}
                  type="button"
                  title={`${seg.label}: ${formatHours(seg.hours, false)}H (${((seg.hours / flowTotal) * 100).toFixed(1)}%)`}
                  onClick={() => setActiveSegKey((prev) => (prev === seg.key ? null : seg.key))}
                  onMouseEnter={() => setActiveSegKey(seg.key)}
                  onMouseLeave={() => setActiveSegKey(null)}
                  className={`h-full transition-all cursor-pointer ${seg.barCls} ${
                    dimmed ? 'opacity-30' : 'opacity-100'
                  }`}
                  style={{ width: `${widthPct}%` }}
                />
              );
            })}
          </div>

          <div className="flex flex-wrap gap-1.5">
            {flowSegments.map((seg) => {
              const active = activeSegKey === seg.key;
              return (
                <button
                  key={seg.key}
                  type="button"
                  onClick={() => setActiveSegKey((prev) => (prev === seg.key ? null : seg.key))}
                  className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-lg border text-[11px] font-bold tabular-nums transition-colors cursor-pointer ${
                    active
                      ? isLight
                        ? 'bg-indigo-50 border-indigo-300 text-indigo-800'
                        : 'bg-indigo-950/60 border-indigo-700 text-indigo-200'
                      : isLight
                      ? 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
                      : 'bg-zinc-900 border-zinc-800 text-zinc-300 hover:bg-zinc-800'
                  }`}
                >
                  <span className={`w-2 h-2 rounded-full shrink-0 ${seg.dotCls}`} />
                  <span>{seg.label}</span>
                  <span className="font-black">{formatHours(seg.hours, false)}H</span>
                  <span className="text-[10px] text-muted-foreground">
                    {((seg.hours / flowTotal) * 100).toFixed(0)}%
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* 4. 팀 4칸 한 줄 요약 + 주의 블럭 TOP 3 */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
        {teamCards.map((tc) => {
          const st = getTrafficStyle(tc.tradeEff, isLight);
          return (
            <div key={tc.key} className={`rounded-2xl border px-3.5 py-3 space-y-1 ${cardCls}`}>
              <div className="flex items-center justify-between gap-1.5">
                <span className="text-xs font-black truncate flex items-center gap-1">
                  <Users className="w-3.5 h-3.5 text-indigo-500 shrink-0" />
                  {tc.title}
                </span>
                <span className={`text-[10px] font-black tabular-nums whitespace-nowrap ${st.text}`}>
                  {tc.tradeEff !== null ? formatPercent(tc.tradeEff) : '-'}
                </span>
              </div>
              <div className="flex items-baseline justify-between gap-1">
                <span className="text-lg font-black tabular-nums">
                  {formatHours(tc.hours, false)}
                  <span className="text-[11px] font-bold text-muted-foreground ml-0.5">H</span>
                </span>
                <span className="text-[10px] font-bold text-muted-foreground tabular-nums whitespace-nowrap">
                  비중 {formatPercent(tc.share, 0)}
                </span>
              </div>
              <div className="flex items-center justify-between gap-1 text-[10px] font-medium text-muted-foreground">
                <span className="truncate">{tc.leader}</span>
                {tc.subNote && <span className="truncate text-right">{tc.subNote}</span>}
              </div>
            </div>
          );
        })}
      </div>

      {topOverrunBlocks.length > 0 && (
        <div
          className={`rounded-2xl border px-3.5 py-2.5 flex flex-wrap items-center gap-2 ${
            isLight
              ? 'bg-rose-50/60 border-rose-200'
              : 'bg-rose-950/20 border-rose-900/50'
          }`}
        >
          <span className="inline-flex items-center gap-1 text-[11px] font-black text-rose-700 dark:text-rose-400 shrink-0">
            <AlertTriangle className="w-3.5 h-3.5" />
            예산 초과 주의 TOP {topOverrunBlocks.length}
          </span>
          <div className="flex flex-wrap items-center gap-1.5">
            {topOverrunBlocks.map(({ row, overHours }) => (
              <button
                key={row.key}
                type="button"
                onClick={() => onJumpToBlock?.(row.key)}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-[11px] font-black tabular-nums transition-all cursor-pointer ${
                  isLight
                    ? 'bg-white border-rose-200 text-rose-800 hover:bg-rose-100'
                    : 'bg-zinc-900 border-rose-800/60 text-rose-300 hover:bg-rose-950/50'
                }`}
              >
                <span>
                  {row.shipNo} {row.blockNo}
                </span>
                <span className="text-rose-600 dark:text-rose-400">
                  {formatPercent(row.overallEfficiency)}
                </span>
                <span className="text-[10px] font-bold opacity-80">
                  (-{formatHours(overHours, false)}H)
                </span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
