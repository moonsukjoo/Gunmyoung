import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  BlockEfficiencyBudget,
  BlockEfficiencyDailyLog,
  EfficiencyConfig,
} from '../types';
import {
  BlockEfficiencyMonthSummary,
  computeBlockEfficiencyTable,
  fetchEfficiencyBudgetsRange,
  fetchEfficiencyDailyLogsRange,
  fetchMonthlyFooterStats,
  formatHours,
  formatPercent,
  summarizeEfficiencyMonths,
} from '../services/blockEfficiencyService';
import {
  exportBlockEfficiencyExcel,
  exportMultiMonthBlockEfficiencyExcel,
} from '../lib/blockEfficiencyExporter';
import {
  Calendar,
  CheckSquare,
  ChevronLeft,
  ChevronRight,
  Download,
  FileSpreadsheet,
  Loader2,
  Square,
  X,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { toast } from 'sonner';

interface BlockEfficiencyMonthlyExportModalProps {
  open: boolean;
  initialMonth: string;
  config: EfficiencyConfig;
  isLight: boolean;
  onClose: () => void;
}

export const BlockEfficiencyMonthlyExportModal: React.FC<BlockEfficiencyMonthlyExportModalProps> = ({
  open,
  initialMonth,
  config,
  isLight,
  onClose,
}) => {
  const initialYear = Number((initialMonth || '').slice(0, 4)) || new Date().getFullYear();
  const [year, setYear] = useState<number>(initialYear);
  const [loading, setLoading] = useState(false);
  const [yearLogs, setYearLogs] = useState<BlockEfficiencyDailyLog[]>([]);
  const [yearBudgets, setYearBudgets] = useState<BlockEfficiencyBudget[]>([]);
  const [selectedMonths, setSelectedMonths] = useState<Set<string>>(new Set());
  const [downloadingKey, setDownloadingKey] = useState<string | null>(null);

  const loadYear = useCallback(async (targetYear: number) => {
    setLoading(true);
    try {
      const start = `${targetYear}-01`;
      const end = `${targetYear}-12`;
      const [bList, lList] = await Promise.all([
        fetchEfficiencyBudgetsRange(start, end),
        fetchEfficiencyDailyLogsRange(start, end),
      ]);
      setYearBudgets(bList);
      setYearLogs(lList);
    } catch (err) {
      console.error('Load year efficiency failed:', err);
      toast.error(`${targetYear}년 월별 데이터를 불러오지 못했습니다.`);
      setYearBudgets([]);
      setYearLogs([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    setYear(Number((initialMonth || '').slice(0, 4)) || new Date().getFullYear());
  }, [open, initialMonth]);

  useEffect(() => {
    if (!open) return;
    loadYear(year);
  }, [open, year, loadYear]);

  const monthSummaries: BlockEfficiencyMonthSummary[] = useMemo(
    () => summarizeEfficiencyMonths(yearLogs, yearBudgets, config),
    [yearLogs, yearBudgets, config]
  );

  // 데이터가 로드되면 해당 연도의 모든 월을 기본 선택
  useEffect(() => {
    if (!open) return;
    setSelectedMonths(new Set(monthSummaries.map((m) => m.month)));
  }, [open, monthSummaries]);

  if (!open) return null;

  const allSelected =
    monthSummaries.length > 0 && monthSummaries.every((m) => selectedMonths.has(m.month));

  const toggleAll = () => {
    if (allSelected) {
      setSelectedMonths(new Set());
    } else {
      setSelectedMonths(new Set(monthSummaries.map((m) => m.month)));
    }
  };

  const toggleMonth = (m: string) => {
    setSelectedMonths((prev) => {
      const next = new Set(prev);
      if (next.has(m)) next.delete(m);
      else next.add(m);
      return next;
    });
  };

  const getMonthData = (targetMonth: string) => {
    const mLogs = yearLogs.filter((l) => (l.month || l.workDate?.slice(0, 7)) === targetMonth);
    const mBudgets = yearBudgets.filter((b) => b.month === targetMonth);
    const result = computeBlockEfficiencyTable(targetMonth, mLogs, mBudgets, config);
    return { month: targetMonth, result, logs: mLogs };
  };

  const handleDownloadSingleMonth = async (targetMonth: string) => {
    setDownloadingKey(targetMonth);
    try {
      const [{ result, logs }, fStats] = await Promise.all([
        Promise.resolve(getMonthData(targetMonth)),
        fetchMonthlyFooterStats(targetMonth),
      ]);
      await exportBlockEfficiencyExcel(result, logs, config, fStats);
      toast.success(`${targetMonth} 완료 BLOCK 능률 분석표 엑셀을 다운로드했습니다.`);
    } catch (err) {
      console.error('Single month export failed:', err);
      toast.error(`${targetMonth} 엑셀 생성 중 오류가 발생했습니다.`);
    } finally {
      setDownloadingKey(null);
    }
  };

  const handleDownloadMerged = async () => {
    const targets = monthSummaries
      .filter((m) => selectedMonths.has(m.month))
      .map((m) => m.month)
      .sort((a, b) => a.localeCompare(b));

    if (targets.length === 0) {
      toast.error('다운로드할 월을 1개 이상 선택해주세요.');
      return;
    }

    setDownloadingKey('MERGED');
    try {
      if (targets.length === 1) {
        const { result, logs } = getMonthData(targets[0]);
        await exportBlockEfficiencyExcel(result, logs, config);
        toast.success(`${targets[0]} 엑셀 파일이 다운로드되었습니다.`);
      } else {
        const items = targets.map((m) => getMonthData(m));
        await exportMultiMonthBlockEfficiencyExcel(`${year}년`, items, config);
        toast.success(`${year}년 선택 ${targets.length}개월 통합 엑셀 파일이 다운로드되었습니다.`);
      }
    } catch (err) {
      console.error('Merged export failed:', err);
      toast.error('통합 엑셀 생성 중 오류가 발생했습니다.');
    } finally {
      setDownloadingKey(null);
    }
  };

  const cardCls = isLight ? 'bg-white border-slate-200 text-slate-900' : 'bg-zinc-900 border-zinc-700 text-white';
  const subtleCls = isLight ? 'bg-slate-50 border-slate-200' : 'bg-zinc-950/60 border-zinc-800';

  const selectedCount = monthSummaries.filter((m) => selectedMonths.has(m.month)).length;

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className={`w-full max-w-3xl rounded-2xl border shadow-2xl overflow-hidden flex flex-col max-h-[88vh] ${cardCls}`}
      >
        {/* 헤더 */}
        <div className="px-5 py-4 border-b border-border/60 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-emerald-600 text-white flex items-center justify-center shrink-0">
              <FileSpreadsheet className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h3 className="text-base font-black truncate">월별 엑셀 다운로드</h3>
              <p className="text-[11px] font-bold text-muted-foreground truncate">
                월별 개별 5시트 다운 또는 선택 월 통합 엑셀(.xlsx) 1파일로 받기
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-9 h-9 rounded-full hover:bg-muted flex items-center justify-center shrink-0 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* 연도 선택 바 */}
        <div className={`px-5 py-3 border-b border-border/60 flex flex-wrap items-center justify-between gap-3 ${subtleCls}`}>
          <div className="flex items-center gap-2">
            <div className={`inline-flex items-center rounded-xl border h-9 px-1 ${cardCls}`}>
              <button
                type="button"
                onClick={() => setYear((y) => y - 1)}
                className="w-7 h-7 rounded-lg hover:bg-muted flex items-center justify-center cursor-pointer"
                title="이전 연도"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <span className="px-3 text-sm font-black tabular-nums flex items-center gap-1">
                <Calendar className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                {year}년
              </span>
              <button
                type="button"
                onClick={() => setYear((y) => y + 1)}
                className="w-7 h-7 rounded-lg hover:bg-muted flex items-center justify-center cursor-pointer"
                title="다음 연도"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
            <span className="text-[11px] font-bold text-muted-foreground">
              데이터 있는 월 {monthSummaries.length}개월
            </span>
          </div>

          {monthSummaries.length > 0 && (
            <button
              type="button"
              onClick={toggleAll}
              className="inline-flex items-center gap-1.5 text-xs font-black text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer"
            >
              {allSelected ? <CheckSquare className="w-4 h-4" /> : <Square className="w-4 h-4" />}
              {allSelected ? '전체 해제' : '전체 선택'}
            </button>
          )}
        </div>

        {/* 월별 리스트 */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-2.5">
          {loading ? (
            <div className="py-16 text-center">
              <Loader2 className="w-7 h-7 animate-spin text-emerald-600 mx-auto mb-2.5" />
              <p className="text-xs font-bold text-muted-foreground">
                {year}년 월별 집계 데이터를 불러오는 중입니다...
              </p>
            </div>
          ) : monthSummaries.length === 0 ? (
            <div className={`rounded-2xl border p-12 text-center ${subtleCls}`}>
              <FileSpreadsheet className="w-9 h-9 text-muted-foreground/50 mx-auto mb-2.5" />
              <p className="text-sm font-black">{year}년에 저장된 능률/출면부 데이터가 없습니다.</p>
              <p className="text-xs text-muted-foreground mt-1">
                다른 연도를 선택하거나 작업지시서 사진을 먼저 업로드해주세요.
              </p>
            </div>
          ) : (
            monthSummaries.map((item) => {
              const checked = selectedMonths.has(item.month);
              const [yStr, mStr] = item.month.split('-');
              const isRowDownloading = downloadingKey === item.month;
              return (
                <div
                  key={item.month}
                  className={`rounded-xl border p-3 sm:p-3.5 flex flex-wrap items-center justify-between gap-3 transition-colors ${
                    checked
                      ? isLight
                        ? 'bg-emerald-50/60 border-emerald-300'
                        : 'bg-emerald-950/25 border-emerald-700/70'
                      : subtleCls
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => toggleMonth(item.month)}
                    className="flex items-center gap-3 min-w-0 flex-1 text-left cursor-pointer"
                  >
                    {checked ? (
                      <CheckSquare className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                    ) : (
                      <Square className="w-5 h-5 text-muted-foreground shrink-0" />
                    )}
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-black tabular-nums">
                          {yStr}년 {mStr}월
                        </span>
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-indigo-100 text-indigo-800 dark:bg-indigo-950/60 dark:text-indigo-300">
                          블럭 {item.blockCount} (완료 {item.completedBlocks})
                        </span>
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-slate-200 text-slate-700 dark:bg-zinc-800 dark:text-zinc-300">
                          출면부 {item.logCount}장
                        </span>
                      </div>
                      <p className="text-[11px] font-bold text-muted-foreground mt-1 tabular-nums">
                        예산 {formatHours(item.totalBudget, false)}H · 실투입 {formatHours(item.totalActual, false)}H · 능률{' '}
                        <span className="text-emerald-700 dark:text-emerald-400 font-black">
                          {formatPercent(item.overallEfficiency)}
                        </span>
                        {(item.supportHours > 0 || item.asHours > 0) && (
                          <span>
                            {' '}
                            · 지원 {formatHours(item.supportHours, false)}H / A/S {formatHours(item.asHours, false)}H
                          </span>
                        )}
                      </p>
                    </div>
                  </button>

                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={downloadingKey !== null}
                    onClick={() => handleDownloadSingleMonth(item.month)}
                    className="h-9 px-3 rounded-xl font-black text-xs gap-1.5 border-emerald-300 text-emerald-700 hover:bg-emerald-50 dark:border-emerald-700 dark:text-emerald-300 dark:hover:bg-emerald-950/40 shrink-0 cursor-pointer"
                  >
                    {isRowDownloading ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Download className="w-3.5 h-3.5" />
                    )}
                    {mStr}월 개별 다운
                  </Button>
                </div>
              );
            })
          )}
        </div>

        {/* 푸터 */}
        <div className="px-5 py-3.5 border-t border-border/60 flex flex-wrap items-center justify-between gap-3">
          <p className="text-[11px] font-bold text-muted-foreground">
            통합 다운로드는 월별 총괄 요약 + 월별 능률표 시트를 1개 파일로 묶어 모바일 차단 없이 내려받습니다.
          </p>
          <div className="flex items-center gap-2 ml-auto">
            <Button type="button" variant="outline" onClick={onClose} className="cursor-pointer">
              닫기
            </Button>
            <Button
              type="button"
              disabled={selectedCount === 0 || downloadingKey !== null}
              onClick={handleDownloadMerged}
              className="bg-emerald-600 hover:bg-emerald-700 text-white font-black gap-1.5 cursor-pointer"
            >
              {downloadingKey === 'MERGED' ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <FileSpreadsheet className="w-4 h-4" />
              )}
              {selectedCount <= 1
                ? `선택 월 엑셀 다운 (${selectedCount}개월)`
                : `선택 ${selectedCount}개월 통합 엑셀 다운`}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
};
