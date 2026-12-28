import React from 'react';
import {
  BlockEfficiencyTableResult,
  ComputedBlockEfficiencyRow,
  EFFICIENCY_TRADE_META,
  EFFICIENCY_TRADE_ORDER,
  EfficiencyConfig,
  EfficiencyTradeKey,
} from '../types';
import {
  formatHours,
  formatPercent,
  getTradeTeams,
} from '../services/blockEfficiencyService';
import { Edit3, CheckCircle2, Clock } from 'lucide-react';

interface BlockEfficiencyTableProps {
  result: BlockEfficiencyTableResult;
  config: EfficiencyConfig;
  isLight: boolean;
  highlightedRowKey?: string | null;
  onEditRow: (row: ComputedBlockEfficiencyRow) => void;
}

const TRADE_HEADER_STYLES: Record<
  EfficiencyTradeKey,
  { light: string; dark: string; subLight: string; subDark: string }
> = {
  pange: {
    light: 'bg-sky-100 text-sky-900 border-sky-300',
    dark: 'bg-sky-950/70 text-sky-200 border-sky-800/70',
    subLight: 'bg-sky-50 text-sky-800',
    subDark: 'bg-sky-950/40 text-sky-300',
  },
  chibu: {
    light: 'bg-indigo-100 text-indigo-900 border-indigo-300',
    dark: 'bg-indigo-950/70 text-indigo-200 border-indigo-800/70',
    subLight: 'bg-indigo-50 text-indigo-800',
    subDark: 'bg-indigo-950/40 text-indigo-300',
  },
  yongjeop: {
    light: 'bg-amber-100 text-amber-900 border-amber-300',
    dark: 'bg-amber-950/60 text-amber-200 border-amber-800/70',
    subLight: 'bg-amber-50 text-amber-800',
    subDark: 'bg-amber-950/40 text-amber-300',
  },
  sasang: {
    light: 'bg-emerald-100 text-emerald-900 border-emerald-300',
    dark: 'bg-emerald-950/60 text-emerald-200 border-emerald-800/70',
    subLight: 'bg-emerald-50 text-emerald-800',
    subDark: 'bg-emerald-950/40 text-emerald-300',
  },
  uijang: {
    light: 'bg-violet-100 text-violet-900 border-violet-300',
    dark: 'bg-violet-950/60 text-violet-200 border-violet-800/70',
    subLight: 'bg-violet-50 text-violet-800',
    subDark: 'bg-violet-950/40 text-violet-300',
  },
};

export const BlockEfficiencyTable: React.FC<BlockEfficiencyTableProps> = ({
  result,
  config,
  isLight,
  highlightedRowKey,
  onEditRow,
}) => {
  const [yearStr, monthStr] = result.month.split('-');
  const borderCol = isLight ? 'border-slate-300' : 'border-zinc-700/80';
  const stickyBg = isLight ? 'bg-white' : 'bg-zinc-950';
  const stickyHeaderBg = isLight ? 'bg-slate-200 text-slate-900' : 'bg-zinc-800 text-zinc-100';

  const getEffBadgeClass = (eff: number | null) => {
    if (eff === null) return isLight ? 'text-slate-400' : 'text-zinc-500';
    if (eff >= 1) return isLight ? 'text-emerald-700 font-black' : 'text-emerald-400 font-black';
    if (eff >= 0.9) return isLight ? 'text-amber-700 font-bold' : 'text-amber-400 font-bold';
    if (eff > 0) return isLight ? 'text-rose-600 font-bold' : 'text-rose-400 font-bold';
    return isLight ? 'text-slate-400' : 'text-zinc-500';
  };

  if (result.rows.length === 0) {
    return (
      <div
        className={`rounded-2xl border p-12 text-center ${
          isLight ? 'bg-white border-slate-200' : 'bg-zinc-900/60 border-zinc-800'
        }`}
      >
        <p className={`text-base font-black mb-1 ${isLight ? 'text-slate-800' : 'text-zinc-100'}`}>
          {yearStr}년 {monthStr}월 등록된 블럭 공수 기록이 없습니다.
        </p>
        <p className={`text-xs font-medium ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
          [출면부 사진 업로드 (AI)] 탭에서 작업지시서·출면부 사진을 올리거나 상단 [예산 블럭 추가] 버튼을 눌러 시작하세요.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div
        className={`rounded-2xl border overflow-hidden shadow-sm ${
          isLight ? 'bg-white border-slate-300' : 'bg-zinc-950 border-zinc-800'
        }`}
      >
        <div className="px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 border-b bg-gradient-to-r from-indigo-600/10 via-sky-600/5 to-transparent border-border/50">
          <div className="flex items-center gap-2">
            <h3 className={`text-sm font-black ${isLight ? 'text-slate-900' : 'text-white'}`}>
              {yearStr}년 {monthStr}월 완료 BLOCK 능률 분석표
            </h3>
            <span
              className={`text-[11px] font-bold px-2 py-0.5 rounded-full ${
                isLight ? 'bg-indigo-100 text-indigo-700' : 'bg-indigo-500/20 text-indigo-300'
              }`}
            >
              총 {result.totalBlocks}블럭 · 완료 {result.completedBlocks}건
            </span>
            <span className="inline-flex items-center gap-1 text-[10px] font-black px-2 py-0.5 rounded bg-amber-300/80 text-amber-950">
              완료 BLOCK
            </span>
            <span className="inline-flex items-center gap-1 text-[10px] font-black px-2 py-0.5 rounded bg-lime-200 text-lime-950">
              진행중 BLOCK
            </span>
          </div>
          <p className={`text-[11px] font-medium ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
            행 클릭 시 취부장·용접장·파트별 예산 수정 가능 · 가로 스크롤로 환산능률 확인
          </p>
        </div>

        <div className="overflow-x-auto">
          <table className="w-max min-w-full border-collapse text-[11px] tabular-nums">
            <thead>
              {/* 1단 헤더 */}
              <tr>
                <th
                  rowSpan={2}
                  className={`sticky left-0 z-20 w-[40px] min-w-[40px] border-r border-b px-1.5 py-2 text-center font-black ${borderCol} ${stickyHeaderBg}`}
                >
                  순
                </th>
                <th
                  rowSpan={2}
                  className={`sticky left-[40px] z-20 w-[68px] min-w-[68px] border-r border-b px-2 py-2 text-center font-black ${borderCol} ${stickyHeaderBg}`}
                >
                  호선
                </th>
                <th
                  rowSpan={2}
                  className={`sticky left-[108px] z-20 w-[78px] min-w-[78px] border-r border-b px-2 py-2 text-center font-black ${borderCol} ${stickyHeaderBg}`}
                >
                  BLK No.
                </th>
                <th
                  rowSpan={2}
                  className={`border-r border-b px-2 py-2 text-center font-black whitespace-nowrap min-w-[68px] ${borderCol} ${stickyHeaderBg}`}
                >
                  취부장
                </th>
                <th
                  rowSpan={2}
                  className={`border-r border-b px-2 py-2 text-center font-black whitespace-nowrap min-w-[68px] ${borderCol} ${stickyHeaderBg}`}
                >
                  용접장
                </th>
                <th
                  rowSpan={2}
                  className={`border-r border-b px-2 py-2 text-center font-black leading-tight min-w-[62px] ${borderCol} ${
                    isLight ? 'bg-rose-100 text-rose-900' : 'bg-rose-950/70 text-rose-200'
                  }`}
                >
                  전체
                  <br />
                  능률
                </th>
                <th
                  rowSpan={2}
                  className={`border-r border-b px-2 py-2 text-center font-black leading-tight min-w-[66px] ${borderCol} ${
                    isLight ? 'bg-slate-200 text-slate-900' : 'bg-zinc-800 text-zinc-100'
                  }`}
                >
                  총
                  <br />
                  예산
                </th>

                {EFFICIENCY_TRADE_ORDER.map((trade) => {
                  const teams = getTradeTeams(config, trade);
                  const colSpan = 1 + teams.length + 1 + 1; // 예산 + 세부팀 + 실투입/합계 + 능률
                  const st = TRADE_HEADER_STYLES[trade];
                  return (
                    <th
                      key={trade}
                      colSpan={colSpan}
                      className={`border-r border-b px-2 py-1.5 text-center font-black whitespace-nowrap ${borderCol} ${
                        isLight ? st.light : st.dark
                      }`}
                    >
                      {EFFICIENCY_TRADE_META[trade].label}
                    </th>
                  );
                })}

                <th
                  colSpan={3}
                  className={`border-r border-b px-2 py-1.5 text-center font-black whitespace-nowrap ${borderCol} ${
                    isLight ? 'bg-slate-800 text-white' : 'bg-zinc-700 text-white'
                  }`}
                >
                  합계
                </th>

                {EFFICIENCY_TRADE_ORDER.map((trade) => {
                  const w = Number(config.conversionWeights[trade] || 0);
                  return (
                    <th
                      key={`conv_${trade}`}
                      colSpan={3}
                      className={`border-r border-b px-2 py-1.5 text-center font-black whitespace-nowrap ${borderCol} ${
                        isLight ? 'bg-teal-100 text-teal-900' : 'bg-teal-950/70 text-teal-200'
                      }`}
                    >
                      환산능률({EFFICIENCY_TRADE_META[trade].label}-{w}%)
                    </th>
                  );
                })}
              </tr>

              {/* 2단 헤더 */}
              <tr>
                {EFFICIENCY_TRADE_ORDER.map((trade) => {
                  const teams = getTradeTeams(config, trade);
                  const st = TRADE_HEADER_STYLES[trade];
                  const subCls = isLight ? st.subLight : st.subDark;
                  return (
                    <React.Fragment key={`sub_${trade}`}>
                      <th
                        className={`border-r border-b px-2 py-1.5 text-center font-bold whitespace-nowrap min-w-[56px] ${borderCol} ${subCls}`}
                      >
                        예산
                      </th>
                      {teams.map((t) => (
                        <th
                          key={t.id}
                          className={`border-r border-b px-2 py-1.5 text-center font-bold whitespace-nowrap min-w-[74px] ${borderCol} ${subCls}`}
                        >
                          {t.label}
                        </th>
                      ))}
                      <th
                        className={`border-r border-b px-2 py-1.5 text-center font-black whitespace-nowrap min-w-[58px] ${borderCol} ${subCls}`}
                      >
                        {EFFICIENCY_TRADE_META[trade].actualLabel}
                      </th>
                      <th
                        className={`border-r border-b px-2 py-1.5 text-center font-black whitespace-nowrap min-w-[56px] ${borderCol} ${subCls}`}
                      >
                        능률
                      </th>
                    </React.Fragment>
                  );
                })}

                <th
                  className={`border-r border-b px-2 py-1.5 text-center font-bold whitespace-nowrap min-w-[60px] ${borderCol} ${
                    isLight ? 'bg-slate-100 text-slate-800' : 'bg-zinc-800/80 text-zinc-200'
                  }`}
                >
                  예산
                </th>
                <th
                  className={`border-r border-b px-2 py-1.5 text-center font-black whitespace-nowrap min-w-[64px] ${borderCol} ${
                    isLight ? 'bg-slate-100 text-slate-900' : 'bg-zinc-800/80 text-white'
                  }`}
                >
                  실투입
                </th>
                <th
                  className={`border-r border-b px-2 py-1.5 text-center font-black whitespace-nowrap min-w-[58px] ${borderCol} ${
                    isLight ? 'bg-slate-100 text-slate-900' : 'bg-zinc-800/80 text-white'
                  }`}
                >
                  능률
                </th>

                {EFFICIENCY_TRADE_ORDER.map((trade) => (
                  <React.Fragment key={`convsub_${trade}`}>
                    <th
                      className={`border-r border-b px-2 py-1.5 text-center font-bold whitespace-nowrap min-w-[54px] ${borderCol} ${
                        isLight ? 'bg-teal-50 text-teal-900' : 'bg-teal-950/40 text-teal-300'
                      }`}
                    >
                      예산
                    </th>
                    <th
                      className={`border-r border-b px-2 py-1.5 text-center font-bold whitespace-nowrap min-w-[58px] ${borderCol} ${
                        isLight ? 'bg-teal-50 text-teal-900' : 'bg-teal-950/40 text-teal-300'
                      }`}
                    >
                      실투입
                    </th>
                    <th
                      className={`border-r border-b px-2 py-1.5 text-center font-black whitespace-nowrap min-w-[56px] ${borderCol} ${
                        isLight ? 'bg-teal-50 text-teal-900' : 'bg-teal-950/40 text-teal-300'
                      }`}
                    >
                      능률
                    </th>
                  </React.Fragment>
                ))}
              </tr>
            </thead>

            <tbody>
              {result.rows.map((row) => {
                const isHighlighted = highlightedRowKey === row.key;
                return (
                <tr
                  key={row.key}
                  id={`eff-row-${row.key}`}
                  onClick={() => onEditRow(row)}
                  title="클릭하여 예산/반장 수정"
                  className={`cursor-pointer transition-colors group ${
                    isHighlighted
                      ? isLight
                        ? 'bg-rose-100/80 ring-2 ring-inset ring-rose-500'
                        : 'bg-rose-950/50 ring-2 ring-inset ring-rose-400'
                      : isLight
                      ? 'hover:bg-indigo-50/70'
                      : 'hover:bg-indigo-950/30'
                  }`}
                >
                  <td
                    className={`sticky left-0 z-10 border-r border-b px-1.5 py-2 text-center font-bold ${borderCol} ${stickyBg} ${
                      isLight ? 'group-hover:bg-indigo-50' : 'group-hover:bg-zinc-900'
                    }`}
                  >
                    {row.index}
                  </td>
                  <td
                    className={`sticky left-[40px] z-10 border-r border-b px-2 py-2 text-center font-black whitespace-nowrap ${borderCol} ${
                      row.status === 'COMPLETED'
                        ? isLight
                          ? 'bg-amber-200/80 text-amber-950'
                          : 'bg-amber-900/50 text-amber-200'
                        : isLight
                        ? 'bg-lime-200/80 text-lime-950'
                        : 'bg-lime-900/40 text-lime-200'
                    }`}
                  >
                    {row.shipNo}
                  </td>
                  <td
                    className={`sticky left-[108px] z-10 border-r border-b px-2 py-2 text-center font-black whitespace-nowrap ${borderCol} ${stickyBg} ${
                      isLight ? 'text-indigo-700 group-hover:bg-indigo-50' : 'text-indigo-300 group-hover:bg-zinc-900'
                    }`}
                  >
                    <span className="inline-flex items-center gap-1">
                      {row.status === 'COMPLETED' ? (
                        <CheckCircle2 className="w-3 h-3 text-emerald-500 shrink-0" />
                      ) : (
                        <Clock className="w-3 h-3 text-amber-500 shrink-0" />
                      )}
                      {row.blockNo}
                      <Edit3 className="w-2.5 h-2.5 opacity-0 group-hover:opacity-60 transition-opacity" />
                    </span>
                  </td>
                  <td className={`border-r border-b px-2 py-2 text-center whitespace-nowrap ${borderCol}`}>
                    {row.chibuLeader || '-'}
                  </td>
                  <td className={`border-r border-b px-2 py-2 text-center whitespace-nowrap ${borderCol}`}>
                    {row.yongjeopLeader || '-'}
                  </td>
                  <td
                    className={`border-r border-b px-2 py-2 text-right whitespace-nowrap ${borderCol} ${getEffBadgeClass(
                      row.overallEfficiency
                    )}`}
                  >
                    {formatPercent(row.overallEfficiency)}
                  </td>
                  <td className={`border-r border-b px-2 py-2 text-right font-bold whitespace-nowrap ${borderCol}`}>
                    {formatHours(row.totalBudget)}
                  </td>

                  {EFFICIENCY_TRADE_ORDER.map((trade) => {
                    const teams = getTradeTeams(config, trade);
                    return (
                      <React.Fragment key={`r_${row.key}_${trade}`}>
                        <td
                          className={`border-r border-b px-2 py-2 text-right whitespace-nowrap ${borderCol} ${
                            isLight ? 'text-slate-600' : 'text-zinc-400'
                          }`}
                        >
                          {formatHours(row.tradeBudgets[trade])}
                        </td>
                        {teams.map((t) => (
                          <td
                            key={t.id}
                            className={`border-r border-b px-2 py-2 text-right whitespace-nowrap ${borderCol}`}
                          >
                            {formatHours(row.teamHours[t.id] || 0)}
                          </td>
                        ))}
                        <td
                          className={`border-r border-b px-2 py-2 text-right font-black whitespace-nowrap ${borderCol} ${
                            isLight ? 'bg-slate-50/70' : 'bg-zinc-900/50'
                          }`}
                        >
                          {formatHours(row.tradeActuals[trade])}
                        </td>
                        <td
                          className={`border-r border-b px-2 py-2 text-right whitespace-nowrap ${borderCol} ${getEffBadgeClass(
                            row.tradeEfficiency[trade]
                          )}`}
                        >
                          {formatPercent(row.tradeEfficiency[trade])}
                        </td>
                      </React.Fragment>
                    );
                  })}

                  <td
                    className={`border-r border-b px-2 py-2 text-right font-bold whitespace-nowrap ${borderCol} ${
                      isLight ? 'bg-slate-50' : 'bg-zinc-900/60'
                    }`}
                  >
                    {formatHours(row.totalBudget)}
                  </td>
                  <td
                    className={`border-r border-b px-2 py-2 text-right font-black whitespace-nowrap ${borderCol} ${
                      isLight ? 'bg-slate-100/80 text-slate-900' : 'bg-zinc-900 text-white'
                    }`}
                  >
                    {formatHours(row.totalActual)}
                  </td>
                  <td
                    className={`border-r border-b px-2 py-2 text-right whitespace-nowrap ${borderCol} ${getEffBadgeClass(
                      row.overallEfficiency
                    )}`}
                  >
                    {formatPercent(row.overallEfficiency)}
                  </td>

                  {EFFICIENCY_TRADE_ORDER.map((trade) => (
                    <React.Fragment key={`rc_${row.key}_${trade}`}>
                      <td className={`border-r border-b px-2 py-2 text-right whitespace-nowrap ${borderCol}`}>
                        {formatHours(row.tradeBudgets[trade])}
                      </td>
                      <td className={`border-r border-b px-2 py-2 text-right font-bold whitespace-nowrap ${borderCol}`}>
                        {formatHours(row.tradeActuals[trade])}
                      </td>
                      <td
                        className={`border-r border-b px-2 py-2 text-right whitespace-nowrap ${borderCol} ${getEffBadgeClass(
                          row.tradeEfficiency[trade]
                        )}`}
                      >
                        {formatPercent(row.tradeEfficiency[trade])}
                      </td>
                    </React.Fragment>
                  ))}
                </tr>
                );
              })}

              {/* 소계행 */}
              <tr
                className={`font-black ${
                  isLight ? 'bg-amber-50 text-slate-900' : 'bg-amber-950/30 text-amber-100'
                }`}
              >
                <td
                  colSpan={5}
                  className={`sticky left-0 z-10 border-r border-b px-3 py-2.5 text-center font-black ${borderCol} ${
                    isLight ? 'bg-amber-100 text-amber-950' : 'bg-amber-950/80 text-amber-200'
                  }`}
                >
                  소계
                </td>
                <td
                  className={`border-r border-b px-2 py-2.5 text-right whitespace-nowrap ${borderCol} ${getEffBadgeClass(
                    result.subtotal.overallEfficiency
                  )}`}
                >
                  {formatPercent(result.subtotal.overallEfficiency)}
                </td>
                <td className={`border-r border-b px-2 py-2.5 text-right whitespace-nowrap ${borderCol}`}>
                  {formatHours(result.subtotal.totalBudget)}
                </td>

                {EFFICIENCY_TRADE_ORDER.map((trade) => {
                  const teams = getTradeTeams(config, trade);
                  return (
                    <React.Fragment key={`subrow_${trade}`}>
                      <td className={`border-r border-b px-2 py-2.5 text-right whitespace-nowrap ${borderCol}`}>
                        {formatHours(result.subtotal.tradeBudgets[trade])}
                      </td>
                      {teams.map((t) => (
                        <td
                          key={t.id}
                          className={`border-r border-b px-2 py-2.5 text-right whitespace-nowrap ${borderCol}`}
                        >
                          {formatHours(result.subtotal.teamHours[t.id] || 0)}
                        </td>
                      ))}
                      <td className={`border-r border-b px-2 py-2.5 text-right whitespace-nowrap ${borderCol}`}>
                        {formatHours(result.subtotal.tradeActuals[trade])}
                      </td>
                      <td
                        className={`border-r border-b px-2 py-2.5 text-right whitespace-nowrap ${borderCol} ${getEffBadgeClass(
                          result.subtotal.tradeEfficiency[trade]
                        )}`}
                      >
                        {formatPercent(result.subtotal.tradeEfficiency[trade])}
                      </td>
                    </React.Fragment>
                  );
                })}

                <td className={`border-r border-b px-2 py-2.5 text-right whitespace-nowrap ${borderCol}`}>
                  {formatHours(result.subtotal.totalBudget)}
                </td>
                <td className={`border-r border-b px-2 py-2.5 text-right whitespace-nowrap ${borderCol}`}>
                  {formatHours(result.subtotal.totalActual)}
                </td>
                <td
                  className={`border-r border-b px-2 py-2.5 text-right whitespace-nowrap ${borderCol} ${getEffBadgeClass(
                    result.subtotal.overallEfficiency
                  )}`}
                >
                  {formatPercent(result.subtotal.overallEfficiency)}
                </td>

                {EFFICIENCY_TRADE_ORDER.map((trade) => (
                  <React.Fragment key={`subconv_${trade}`}>
                    <td className={`border-r border-b px-2 py-2.5 text-right whitespace-nowrap ${borderCol}`}>
                      {formatHours(result.subtotal.tradeBudgets[trade])}
                    </td>
                    <td className={`border-r border-b px-2 py-2.5 text-right whitespace-nowrap ${borderCol}`}>
                      {formatHours(result.subtotal.tradeActuals[trade])}
                    </td>
                    <td
                      className={`border-r border-b px-2 py-2.5 text-right whitespace-nowrap ${borderCol} ${getEffBadgeClass(
                        result.subtotal.tradeEfficiency[trade]
                      )}`}
                    >
                      {formatPercent(result.subtotal.tradeEfficiency[trade])}
                    </td>
                  </React.Fragment>
                ))}
              </tr>

              {/* 전체 실투입 대비 각 파트별 비율표 */}
              <tr
                className={`font-black ${
                  isLight ? 'bg-indigo-50 text-indigo-900' : 'bg-indigo-950/40 text-indigo-200'
                }`}
              >
                <td
                  colSpan={7}
                  className={`sticky left-0 z-10 border-r px-3 py-2.5 text-center whitespace-nowrap ${borderCol} ${
                    isLight ? 'bg-indigo-100 text-indigo-950' : 'bg-indigo-950/80 text-indigo-200'
                  }`}
                >
                  전체 실투입 대비 각 파트별 비율표
                </td>

                {EFFICIENCY_TRADE_ORDER.map((trade) => {
                  const teams = getTradeTeams(config, trade);
                  return (
                    <React.Fragment key={`ratio_${trade}`}>
                      <td className={`border-r px-2 py-2.5 text-center ${borderCol}`}></td>
                      {teams.map((t) => (
                        <td
                          key={t.id}
                          className={`border-r px-2 py-2.5 text-right whitespace-nowrap ${borderCol}`}
                        >
                          {formatPercent(result.partRatios[t.id])}
                        </td>
                      ))}
                      <td className={`border-r px-2 py-2.5 text-center ${borderCol}`}></td>
                      <td className={`border-r px-2 py-2.5 text-center ${borderCol}`}></td>
                    </React.Fragment>
                  );
                })}

                <td colSpan={3} className={`border-r px-2 py-2.5 text-center ${borderCol}`}></td>
                {EFFICIENCY_TRADE_ORDER.map((trade) => (
                  <td
                    key={`ratio_conv_${trade}`}
                    colSpan={3}
                    className={`border-r px-2 py-2.5 text-center ${borderCol}`}
                  ></td>
                ))}
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      {/* 파트별 비중 시각 요약 카드 */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
        {result.tradeSummary
          .filter((ts) => ts.totalActual > 0)
          .map((ts) => (
            <div
              key={ts.trade}
              className={`rounded-2xl border p-4 ${
                isLight ? 'bg-white border-slate-200' : 'bg-zinc-900/60 border-zinc-800'
              }`}
            >
              <div className="flex items-center justify-between mb-2">
                <div className="flex items-center gap-2">
                  <span className={`text-sm font-black ${isLight ? 'text-slate-900' : 'text-white'}`}>
                    {ts.label}
                  </span>
                  <span
                    className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                      isLight ? 'bg-slate-100 text-slate-600' : 'bg-zinc-800 text-zinc-300'
                    }`}
                  >
                    가중치 {ts.weight}%
                  </span>
                </div>
                <span className={`text-xs font-black tabular-nums ${isLight ? 'text-indigo-700' : 'text-indigo-300'}`}>
                  {formatHours(ts.totalActual)}H ({formatPercent(ts.shareOfTotalActual)})
                </span>
              </div>

              {ts.teams.length > 0 ? (
                <div className="space-y-1.5">
                  {ts.teams.map((tm) => {
                    const pct = tm.ratioInTrade ? Math.max(0, Math.min(100, tm.ratioInTrade * 100)) : 0;
                    return (
                      <div key={tm.teamId} className="space-y-0.5">
                        <div className="flex items-center justify-between text-[11px]">
                          <span className={`font-bold ${isLight ? 'text-slate-700' : 'text-zinc-300'}`}>
                            {tm.label}
                          </span>
                          <span className="tabular-nums font-bold">
                            {formatHours(tm.totalHours)}H · {formatPercent(tm.ratioInTrade)}
                          </span>
                        </div>
                        <div className={`h-1.5 rounded-full overflow-hidden ${isLight ? 'bg-slate-100' : 'bg-zinc-800'}`}>
                          <div
                            className="h-full rounded-full bg-indigo-500 transition-all"
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <p className={`text-xs ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                  예산 {formatHours(ts.totalBudget)}H · 능률 {formatPercent(ts.efficiency)}
                </p>
              )}
            </div>
          ))}
      </div>
    </div>
  );
};
