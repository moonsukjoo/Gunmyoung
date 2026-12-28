import React from 'react';
import { BlockEfficiencyTableResult, EFFICIENCY_TRADE_META } from '../types';
import { AS_TYPE_LABELS, formatHours } from '../services/blockEfficiencyService';
import { Wrench, AlertCircle, Ban, UserX } from 'lucide-react';

interface BlockEfficiencySpecialPanelProps {
  result: BlockEfficiencyTableResult;
  isLight: boolean;
}

export const BlockEfficiencySpecialPanel: React.FC<BlockEfficiencySpecialPanelProps> = ({
  result,
  isLight,
}) => {
  const cardCls = isLight ? 'bg-white border-slate-200' : 'bg-zinc-900/70 border-zinc-800';
  const thCls = isLight ? 'bg-slate-100 text-slate-700' : 'bg-zinc-800 text-zinc-200';

  return (
    <div className="space-y-4">
      {/* 1. 지원작업 정리 */}
      <div className={`rounded-2xl border overflow-hidden ${cardCls}`}>
        <div className="px-4 py-3 border-b border-border/60 flex flex-wrap items-center justify-between gap-2 bg-sky-500/5">
          <div className="flex items-center gap-2">
            <Wrench className="w-4 h-4 text-sky-600 dark:text-sky-400" />
            <h3 className="text-sm font-black">지원작업 정리 (별도 시트 관리)</h3>
            <span className="text-[11px] font-bold text-muted-foreground">
              직영 지원 · 개정도 · 수중함 · 판계 중조 캐리지 용접
            </span>
          </div>
          <span className="text-xs font-black tabular-nums px-2.5 py-0.5 rounded-full bg-sky-100 text-sky-800 dark:bg-sky-950/60 dark:text-sky-300">
            {result.supportEntries.length}건 · 총 {formatHours(result.totalSupportHours, false)}H
          </span>
        </div>

        {result.supportSummaries.length === 0 ? (
          <p className="p-8 text-center text-xs text-muted-foreground">
            분류된 지원작업이 없습니다.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] text-xs border-collapse">
              <thead>
                <tr className={thCls}>
                  <th className="p-2 text-left font-black">일자</th>
                  <th className="p-2 text-left font-black">문서팀 / 반장</th>
                  <th className="p-2 text-left font-black">호선 / BLK</th>
                  <th className="p-2 text-left font-black">작업내용</th>
                  <th className="p-2 text-center font-black">인원 수</th>
                  <th className="p-2 text-left font-black">투입 작업자</th>
                  <th className="p-2 text-right font-black">시간(H)</th>
                  <th className="p-2 text-left font-black">비고</th>
                </tr>
              </thead>
              <tbody>
                {result.supportSummaries.map((s) => (
                  <tr key={s.key} className="border-t border-border/50">
                    <td className="p-2 tabular-nums whitespace-nowrap">{s.workDate}</td>
                    <td className="p-2 font-bold whitespace-nowrap">{s.teamHeader || s.teamLabel}</td>
                    <td className="p-2 font-bold whitespace-nowrap">
                      {s.shipNo} {s.blockNo}
                    </td>
                    <td className="p-2">{s.taskContent}</td>
                    <td className="p-2 text-center font-black tabular-nums">{s.workerCount}명</td>
                    <td className="p-2 text-muted-foreground">{s.workerNames.join(', ') || '-'}</td>
                    <td className="p-2 text-right font-black tabular-nums text-sky-600 dark:text-sky-400">
                      {formatHours(s.totalHours, false)}
                    </td>
                    <td className="p-2 text-muted-foreground">{s.note || '-'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* 2. A/S 작업 정리 */}
      <div className={`rounded-2xl border overflow-hidden ${cardCls}`}>
        <div className="px-4 py-3 border-b border-border/60 flex flex-wrap items-center justify-between gap-2 bg-rose-500/5">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-rose-600 dark:text-rose-400" />
            <h3 className="text-sm font-black">A/S 작업 정리 (별도 시트 관리)</h3>
            <span className="text-[11px] font-bold text-muted-foreground">
              1. 건명 오작 · 2. 직영 오작 건 건명에 작업 의뢰
            </span>
          </div>
          <span className="text-xs font-black tabular-nums px-2.5 py-0.5 rounded-full bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300">
            {result.asEntries.length}건 · 총 {formatHours(result.totalAsHours, false)}H
          </span>
        </div>

        {result.asEntries.length === 0 ? (
          <p className="p-8 text-center text-xs text-muted-foreground">
            분류된 A/S 작업이 없습니다.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] text-xs border-collapse">
              <thead>
                <tr className={thCls}>
                  <th className="p-2 text-left font-black">일자</th>
                  <th className="p-2 text-left font-black">A/S 구분</th>
                  <th className="p-2 text-left font-black">호선 / BLK</th>
                  <th className="p-2 text-left font-black">파트 / 반장</th>
                  <th className="p-2 text-left font-black">작업자</th>
                  <th className="p-2 text-left font-black">작업내용</th>
                  <th className="p-2 text-center font-black">시간대</th>
                  <th className="p-2 text-right font-black">시간(H)</th>
                  <th className="p-2 text-left font-black">비고</th>
                </tr>
              </thead>
              <tbody>
                {result.asEntries.map((e) => (
                  <tr key={e.id} className="border-t border-border/50">
                    <td className="p-2 tabular-nums whitespace-nowrap">{e.workDate}</td>
                    <td className="p-2 font-bold text-rose-600 dark:text-rose-400 whitespace-nowrap">
                      {e.asType ? AS_TYPE_LABELS[e.asType] : '기타 A/S'}
                    </td>
                    <td className="p-2 font-bold whitespace-nowrap">
                      {e.shipNo} {e.blockNo}
                    </td>
                    <td className="p-2 whitespace-nowrap">
                      {EFFICIENCY_TRADE_META[e.trade]?.label} / {e.teamLabel}
                    </td>
                    <td className="p-2 font-bold">{e.workerName || '-'}</td>
                    <td className="p-2">{e.appliedInstruction || e.changedInstruction || e.originalInstruction || '-'}</td>
                    <td className="p-2 text-center tabular-nums whitespace-nowrap">
                      {e.startTime || '-'}~{e.endTime || '-'}
                    </td>
                    <td className="p-2 text-right font-black tabular-nums">{formatHours(e.hours, false)}</td>
                    <td className="p-2 text-muted-foreground">{e.note || '-'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* 3. 실투 제외 (크레인 / 정도 / 대조4팀 마킹) */}
      <div className={`rounded-2xl border overflow-hidden ${cardCls}`}>
        <div className="px-4 py-3 border-b border-border/60 flex flex-wrap items-center justify-between gap-2 bg-amber-500/5">
          <div className="flex items-center gap-2">
            <Ban className="w-4 h-4 text-amber-600 dark:text-amber-400" />
            <h3 className="text-sm font-black">실투 제외 항목 (지원금 별도 수령)</h3>
            <span className="text-[11px] font-bold text-muted-foreground">
              크레인 · 정도 · 대조4팀 마킹 (능률표 합산 자동 제외)
            </span>
          </div>
          <span className="text-xs font-black tabular-nums px-2.5 py-0.5 rounded-full bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
            {result.excludedEntries.length}건 · {formatHours(result.totalExcludedHours, false)}H
          </span>
        </div>

        {result.excludedEntries.length === 0 ? (
          <p className="p-6 text-center text-xs text-muted-foreground">
            제외 처리된 크레인/정도/마킹 항목이 없습니다.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[680px] text-xs border-collapse">
              <thead>
                <tr className={thCls}>
                  <th className="p-2 text-left font-black">일자</th>
                  <th className="p-2 text-left font-black">작업자</th>
                  <th className="p-2 text-left font-black">원래 지시</th>
                  <th className="p-2 text-left font-black">변경 내용</th>
                  <th className="p-2 text-center font-black">시간대</th>
                  <th className="p-2 text-right font-black">시간(H)</th>
                  <th className="p-2 text-left font-black">사유/비고</th>
                </tr>
              </thead>
              <tbody>
                {result.excludedEntries.map((e) => (
                  <tr key={e.id} className="border-t border-border/50">
                    <td className="p-2 tabular-nums whitespace-nowrap">{e.workDate}</td>
                    <td className="p-2 font-bold">{e.workerName || '-'}</td>
                    <td className="p-2">{e.originalInstruction || '-'}</td>
                    <td className="p-2">{e.changedInstruction || '-'}</td>
                    <td className="p-2 text-center tabular-nums whitespace-nowrap">
                      {e.startTime || '-'}~{e.endTime || '-'}
                    </td>
                    <td className="p-2 text-right tabular-nums">{formatHours(e.hours, false)}</td>
                    <td className="p-2 text-muted-foreground">{e.note || '-'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* 4. 휴무 / 연차 요약 */}
      <div className={`rounded-2xl border p-4 flex flex-wrap items-center justify-between gap-2 ${cardCls}`}>
        <div className="flex items-center gap-2 text-xs font-bold">
          <UserX className="w-4 h-4 text-slate-500" />
          <span>출면부 누적 휴무·연차 감지 기록:</span>
          <span className="font-black text-indigo-600 dark:text-indigo-400">
            총 {result.totalAbsentCount}명(연인원)
          </span>
        </div>
        <span className="text-[11px] text-muted-foreground">
          엑셀 다운로드 시 [일별 작업지시서 출면 원본] 시트에서 날짜·성명별 휴무 내역을 모두 확인할 수 있습니다.
        </span>
      </div>
    </div>
  );
};
