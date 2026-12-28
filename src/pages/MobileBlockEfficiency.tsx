import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../components/AuthProvider';
import {
  BlockEfficiencyBudget,
  BlockEfficiencyDailyLog,
  BlockEfficiencyFooterStats,
  ComputedBlockEfficiencyRow,
  EfficiencyConfig,
} from '../types';
import {
  DEFAULT_EFFICIENCY_CONFIG,
  computeBlockEfficiencyTable,
  fetchEfficiencyConfig,
  fetchMonthlyBudgets,
  fetchMonthlyDailyLogs,
  fetchMonthlyFooterStats,
  getLocalMonthStr,
  makeDefaultFooterStats,
} from '../services/blockEfficiencyService';
import { exportBlockEfficiencyExcel } from '../lib/blockEfficiencyExporter';
import { syncDailyLogsToAttendance } from '../services/workInstructionAttendanceSync';
import { BlockEfficiencyPhotoUpload } from '../components/BlockEfficiencyPhotoUpload';
import { BlockEfficiencyOverview } from '../components/BlockEfficiencyOverview';
import { BlockEfficiencyTable } from '../components/BlockEfficiencyTable';
import { BlockEfficiencyFooterPanel } from '../components/BlockEfficiencyFooterPanel';
import { BlockEfficiencyLogsPanel } from '../components/BlockEfficiencyLogsPanel';
import { BlockEfficiencyMonthlyExportModal } from '../components/BlockEfficiencyMonthlyExportModal';
import {
  ArrowLeft,
  BarChart3,
  CalendarRange,
  Camera,
  ChevronLeft,
  ChevronRight,
  FileSpreadsheet,
  History,
  Loader2,
  RefreshCw,
  ShieldCheck,
  UserCheck,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { toast } from 'sonner';

type MobileTab = 'UPLOAD' | 'OVERVIEW' | 'LOGS';

const shiftMonth = (month: string, delta: number): string => {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(y, (m || 1) - 1 + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
};

const MobileBlockEfficiency: React.FC = () => {
  const navigate = useNavigate();
  const { user, profile } = useAuth();
  const [activeTab, setActiveTab] = useState<MobileTab>('UPLOAD');
  const [month, setMonth] = useState<string>(getLocalMonthStr());
  const [config, setConfig] = useState<EfficiencyConfig>(DEFAULT_EFFICIENCY_CONFIG);
  const [budgets, setBudgets] = useState<BlockEfficiencyBudget[]>([]);
  const [logs, setLogs] = useState<BlockEfficiencyDailyLog[]>([]);
  const [footerStats, setFooterStats] = useState<BlockEfficiencyFooterStats>(
    makeDefaultFooterStats(getLocalMonthStr())
  );
  const [prevMonthCarryOver, setPrevMonthCarryOver] = useState<number>(0);
  const [highlightedRowKey, setHighlightedRowKey] = useState<string | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [exporting, setExporting] = useState<boolean>(false);
  const [syncingAttendance, setSyncingAttendance] = useState<boolean>(false);
  const [monthlyExportOpen, setMonthlyExportOpen] = useState<boolean>(false);

  const isLight = profile?.lightTheme !== false && !profile?.highContrast;
  const currentUser = useMemo(
    () => ({
      uid: user?.uid || profile?.uid || 'admin',
      name: profile?.displayName || user?.displayName || user?.email || '관리자',
    }),
    [user?.uid, user?.displayName, user?.email, profile?.uid, profile?.displayName]
  );

  const loadData = useCallback(async (targetMonth: string) => {
    setLoading(true);
    try {
      const prevMonth = shiftMonth(targetMonth, -1);
      const [cfg, bList, lList, fStats, prevBList, prevLList] = await Promise.all([
        fetchEfficiencyConfig(),
        fetchMonthlyBudgets(targetMonth),
        fetchMonthlyDailyLogs(targetMonth),
        fetchMonthlyFooterStats(targetMonth),
        fetchMonthlyBudgets(prevMonth).catch(() => []),
        fetchMonthlyDailyLogs(prevMonth).catch(() => []),
      ]);
      setConfig(cfg);
      setBudgets(bList);
      setLogs(lList);
      setFooterStats(fStats);

      const prevRes = computeBlockEfficiencyTable(prevMonth, prevLList, prevBList, cfg);
      const prevInProgress =
        Math.round(
          prevRes.rows
            .filter((r) => r.status !== 'COMPLETED')
            .reduce((s, r) => s + r.totalActual, 0) * 10
        ) / 10;
      setPrevMonthCarryOver(prevInProgress);
    } catch (err) {
      console.error('Mobile block efficiency load failed:', err);
      toast.error('능률 데이터를 불러오는 중 오류가 발생했습니다.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData(month);
  }, [month, loadData]);

  const result = useMemo(
    () => computeBlockEfficiencyTable(month, logs, budgets, config),
    [month, logs, budgets, config]
  );

  const isAutoCarriedOver =
    !footerStats.updatedAt &&
    (footerStats.blockPrevMonthHours || 0) === 0 &&
    prevMonthCarryOver > 0;

  const effectiveFooter = useMemo<BlockEfficiencyFooterStats>(
    () =>
      isAutoCarriedOver
        ? { ...footerStats, blockPrevMonthHours: prevMonthCarryOver }
        : footerStats,
    [footerStats, isAutoCarriedOver, prevMonthCarryOver]
  );

  const handleExportExcel = async () => {
    if (result.rows.length === 0 && logs.length === 0) {
      toast.error('내보낼 데이터가 없습니다. 먼저 작업지시서 사진을 업로드해주세요.');
      return;
    }
    setExporting(true);
    try {
      await exportBlockEfficiencyExcel(result, logs, config, effectiveFooter);
      toast.success(`${month} 능률 분석표 엑셀 파일 다운로드 완료!`);
    } catch (err) {
      console.error('Mobile Excel export failed:', err);
      toast.error('엑셀 파일 생성 중 오류가 발생했습니다.');
    } finally {
      setExporting(false);
    }
  };

  const handleJumpToBlock = useCallback((rowKey: string) => {
    setActiveTab('OVERVIEW');
    setHighlightedRowKey(rowKey);
    window.setTimeout(() => {
      document.getElementById(`eff-row-${rowKey}`)?.scrollIntoView({
        behavior: 'smooth',
        block: 'center',
      });
    }, 80);
    window.setTimeout(() => {
      setHighlightedRowKey((curr) => (curr === rowKey ? null : curr));
    }, 2800);
  }, []);

  const handleEditRowFromMobile = (_row: ComputedBlockEfficiencyRow) => {
    toast.info('세부 블럭 예산·반장 수정은 PC 관제 화면에서 할 수 있습니다.');
  };

  const cardCls = isLight ? 'bg-white border-slate-200' : 'bg-zinc-900/70 border-zinc-800';

  return (
    <div className="w-full pb-28 bg-background text-foreground space-y-3">
      {/* 모바일 상단 헤더 */}
      <div className="px-4 pt-3 flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => navigate('/admin')}
          className={`h-9 px-3 rounded-xl border text-xs font-black inline-flex items-center gap-1.5 cursor-pointer ${cardCls}`}
        >
          <ArrowLeft className="w-4 h-4" />
          관리자
        </button>

        <h1 className="text-sm font-black truncate">능률 사진 업로드 · 엑셀</h1>

        <Button
          type="button"
          variant="outline"
          size="icon"
          onClick={() => loadData(month)}
          aria-label="새로고침"
          className="h-9 w-9 rounded-xl shrink-0"
        >
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
        </Button>
      </div>

      {/* 월 선택 + 엑셀 다운로드 버튼 바 */}
      <div className="px-4 space-y-2.5">
        <div className={`rounded-2xl border p-3 flex flex-wrap items-center justify-between gap-2 ${cardCls}`}>
          <div className="inline-flex items-center gap-1 rounded-xl border border-border px-1 h-9">
            <button
              type="button"
              onClick={() => setMonth((m) => shiftMonth(m, -1))}
              className="w-7 h-7 rounded-lg hover:bg-muted flex items-center justify-center cursor-pointer"
              aria-label="이전 달"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <span className="px-2 text-xs font-black tabular-nums whitespace-nowrap">
              {month.replace('-', '년 ')}월
            </span>
            <button
              type="button"
              onClick={() => setMonth((m) => shiftMonth(m, 1))}
              className="w-7 h-7 rounded-lg hover:bg-muted flex items-center justify-center cursor-pointer"
              aria-label="다음 달"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>

          <div className="flex items-center gap-1.5">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setMonthlyExportOpen(true)}
              className="h-9 px-3 rounded-xl text-xs font-black gap-1 border-emerald-300 text-emerald-700 dark:border-emerald-700 dark:text-emerald-300"
            >
              <CalendarRange className="w-3.5 h-3.5" />
              월별
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={exporting}
              onClick={handleExportExcel}
              className="h-9 px-3.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black gap-1.5"
            >
              {exporting ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <FileSpreadsheet className="w-3.5 h-3.5" />
              )}
              {month.slice(5)}월 엑셀 다운
            </Button>
          </div>
        </div>

        {/* DB 이미지 0KB 안내 한 줄 */}
        <div
          className={`rounded-xl border px-3 py-2 flex items-center gap-2 text-[11px] font-bold ${
            isLight
              ? 'bg-emerald-50/70 border-emerald-200 text-emerald-800'
              : 'bg-emerald-950/30 border-emerald-800/60 text-emerald-300'
          }`}
        >
          <ShieldCheck className="w-4 h-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
          <span>
            작업지시서 사진은 저장 즉시 자동 삭제되고 <strong>데이터만 서버에 남습니다 (이미지 용량 0KB)</strong>.
          </span>
        </div>

        {/* 3탭 스위처 */}
        <div className={`grid grid-cols-3 gap-1 p-1 rounded-2xl border ${cardCls}`}>
          {(
            [
              { id: 'UPLOAD', label: '사진 업로드', icon: Camera },
              { id: 'OVERVIEW', label: '요약 · 능률표', icon: BarChart3 },
              { id: 'LOGS', label: `출면부 (${result.totalLogsCount})`, icon: History },
            ] as const
          ).map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`h-10 rounded-xl text-xs font-black inline-flex items-center justify-center gap-1 transition-all cursor-pointer whitespace-nowrap ${
                  active
                    ? 'bg-indigo-600 text-white shadow-sm'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" />
                {tab.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* 본문 */}
      <div className="px-4">
        {loading ? (
          <div className={`rounded-2xl border p-12 text-center ${cardCls}`}>
            <Loader2 className="w-7 h-7 animate-spin text-indigo-500 mx-auto mb-2" />
            <p className="text-xs font-bold text-muted-foreground">
              {month} 능률 데이터를 불러오는 중입니다...
            </p>
          </div>
        ) : activeTab === 'UPLOAD' ? (
          <BlockEfficiencyPhotoUpload
            config={config}
            defaultMonth={month}
            isLight={isLight}
            currentUser={currentUser}
            onSaved={async (savedMonth) => {
              if (savedMonth !== month) {
                setMonth(savedMonth);
              } else {
                await loadData(savedMonth);
              }
              setActiveTab('OVERVIEW');
            }}
          />
        ) : activeTab === 'OVERVIEW' ? (
          <div className="space-y-4">
            <BlockEfficiencyOverview
              result={result}
              footer={effectiveFooter}
              config={config}
              isLight={isLight}
              onJumpToBlock={handleJumpToBlock}
            />
            <BlockEfficiencyTable
              result={result}
              config={config}
              isLight={isLight}
              highlightedRowKey={highlightedRowKey}
              onEditRow={handleEditRowFromMobile}
            />
            <BlockEfficiencyFooterPanel
              result={result}
              footer={effectiveFooter}
              prevMonthCarryOver={prevMonthCarryOver}
              isAutoCarriedOver={isAutoCarriedOver}
              isLight={isLight}
              currentUser={currentUser}
              onSaved={(nextFooter) => setFooterStats(nextFooter)}
            />
          </div>
        ) : (
          <div className="space-y-3">
            <div className={`rounded-2xl border p-3.5 flex flex-col gap-2.5 ${cardCls}`}>
              <div className="space-y-0.5">
                <p className="text-xs font-black flex items-center gap-1.5">
                  <UserCheck className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                  개인근태 일괄 반영
                </p>
                <p className="text-[11px] font-medium text-muted-foreground">
                  평일 8H · 잔업 ×1.5 · 주말/공휴일 08:00~17:00 = 12H로 이름별 자동 매칭합니다.
                </p>
              </div>
              <Button
                size="sm"
                disabled={syncingAttendance || logs.length === 0}
                onClick={async () => {
                  setSyncingAttendance(true);
                  try {
                    const res = await syncDailyLogsToAttendance(logs);
                    const parts = [`개인근태 ${res.matchedCount}건 반영 완료`];
                    if (res.skippedNoEndTime.length > 0) {
                      parts.push(`퇴근미기재 보류 ${res.skippedNoEndTime.length}명`);
                    }
                    if (res.unmatchedNames.length > 0) {
                      const preview = res.unmatchedNames.slice(0, 4).join(', ');
                      const extra =
                        res.unmatchedNames.length > 4
                          ? ` 외 ${res.unmatchedNames.length - 4}명`
                          : '';
                      parts.push(`미매칭(${preview}${extra})`);
                    }
                    if (res.failedNames.length > 0) {
                      toast.warning(`${parts.join(' · ')} · 실패 ${res.failedNames.length}건`, {
                        duration: 8000,
                      });
                    } else if (res.unmatchedNames.length > 0 || res.skippedNoEndTime.length > 0) {
                      toast.info(parts.join(' · '), { duration: 8000 });
                    } else {
                      toast.success(parts.join(' · '), { duration: 5000 });
                    }
                  } catch (err: any) {
                    console.error('Mobile attendance sync failed:', err);
                    toast.error(`개인근태 일괄 반영 실패: ${err?.message || '권한을 확인해주세요.'}`);
                  } finally {
                    setSyncingAttendance(false);
                  }
                }}
                className="w-full h-10 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-black text-xs gap-1.5"
              >
                {syncingAttendance ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <UserCheck className="w-3.5 h-3.5" />
                )}
                {`${month} 출면부 → 개인근태 일괄 반영`}
              </Button>
            </div>

            <BlockEfficiencyLogsPanel
              logs={logs}
              isLight={isLight}
              onRefresh={() => loadData(month)}
            />
          </div>
        )}
      </div>

      <BlockEfficiencyMonthlyExportModal
        open={monthlyExportOpen}
        onClose={() => setMonthlyExportOpen(false)}
        initialMonth={month}
        config={config}
        isLight={isLight}
      />
    </div>
  );
};

export default MobileBlockEfficiency;
