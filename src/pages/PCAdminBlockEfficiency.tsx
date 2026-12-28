import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import PCAdminLayout from '../components/PCAdminLayout';
import { useAuth } from '../components/AuthProvider';
import {
  BlockEfficiencyBudget,
  BlockEfficiencyDailyLog,
  BlockEfficiencyFooterStats,
  ComputedBlockEfficiencyRow,
  EFFICIENCY_TRADE_META,
  EFFICIENCY_TRADE_ORDER,
  EfficiencyConfig,
  EfficiencyTradeKey,
} from '../types';
import {
  DEFAULT_EFFICIENCY_CONFIG,
  computeBlockEfficiencyTable,
  deleteBlockBudget,
  fetchEfficiencyConfig,
  fetchMonthlyBudgets,
  fetchMonthlyDailyLogs,
  fetchMonthlyFooterStats,
  formatHours,
  formatPercent,
  getLocalMonthStr,
  makeDefaultFooterStats,
  seedSampleBlockEfficiencyMonth,
  upsertBlockBudget,
} from '../services/blockEfficiencyService';
import { exportBlockEfficiencyExcel } from '../lib/blockEfficiencyExporter';
import { syncDailyLogsToAttendance } from '../services/workInstructionAttendanceSync';
import { BlockEfficiencyTable } from '../components/BlockEfficiencyTable';
import { BlockEfficiencyOverview } from '../components/BlockEfficiencyOverview';
import { BlockEfficiencyPhotoUpload } from '../components/BlockEfficiencyPhotoUpload';
import { BlockEfficiencyLogsPanel } from '../components/BlockEfficiencyLogsPanel';
import { BlockEfficiencySettingsPanel } from '../components/BlockEfficiencySettingsPanel';
import { BlockEfficiencySpecialPanel } from '../components/BlockEfficiencySpecialPanel';
import { BlockEfficiencyMonthlyExportModal } from '../components/BlockEfficiencyMonthlyExportModal';
import { BlockEfficiencyFooterPanel } from '../components/BlockEfficiencyFooterPanel';
import {
  BarChart3,
  Camera,
  FileSpreadsheet,
  History,
  Settings,
  Plus,
  RefreshCw,
  Loader2,
  X,
  Save,
  Trash2,
  Sparkles,
  ChevronLeft,
  ChevronRight,
  Wrench,
  CalendarRange,
  UserCheck,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { toast } from 'sonner';

type TabKey = 'TABLE' | 'UPLOAD' | 'SPECIAL' | 'LOGS' | 'SETTINGS';

interface BudgetDraft {
  id?: string;
  shipNo: string;
  blockNo: string;
  chibuLeader: string;
  yongjeopLeader: string;
  status: 'IN_PROGRESS' | 'COMPLETED';
  completedDate: string;
  notes: string;
  budgets: Record<EfficiencyTradeKey, number>;
}

const emptyBudgetDraft = (): BudgetDraft => ({
  shipNo: '',
  blockNo: '',
  chibuLeader: '',
  yongjeopLeader: '',
  status: 'COMPLETED',
  completedDate: '',
  notes: '',
  budgets: { pange: 0, chibu: 0, yongjeop: 0, sasang: 0, uijang: 0 },
});

const shiftMonth = (month: string, delta: number): string => {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(y, (m || 1) - 1 + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
};

const PCAdminBlockEfficiency: React.FC = () => {
  const { user, profile } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const initialTab = (searchParams.get('tab')?.toUpperCase() as TabKey) || 'TABLE';
  const [activeTab, setActiveTab] = useState<TabKey>(
    ['TABLE', 'UPLOAD', 'SPECIAL', 'LOGS', 'SETTINGS'].includes(initialTab) ? initialTab : 'TABLE'
  );

  const [month, setMonth] = useState<string>(getLocalMonthStr());
  const [config, setConfig] = useState<EfficiencyConfig>(DEFAULT_EFFICIENCY_CONFIG);
  const [budgets, setBudgets] = useState<BlockEfficiencyBudget[]>([]);
  const [logs, setLogs] = useState<BlockEfficiencyDailyLog[]>([]);
  const [footerStats, setFooterStats] = useState<BlockEfficiencyFooterStats>(
    makeDefaultFooterStats(getLocalMonthStr())
  );
  const [loading, setLoading] = useState<boolean>(true);
  const [exporting, setExporting] = useState<boolean>(false);
  const [seeding, setSeeding] = useState<boolean>(false);

  // 예산·반장 편집 모달 상태
  const [budgetModalOpen, setBudgetModalOpen] = useState(false);
  const [budgetDraft, setBudgetDraft] = useState<BudgetDraft>(emptyBudgetDraft());
  const [savingBudget, setSavingBudget] = useState(false);
  const [monthlyExportOpen, setMonthlyExportOpen] = useState(false);
  const [syncingAttendance, setSyncingAttendance] = useState(false);
  const [prevMonthCarryOver, setPrevMonthCarryOver] = useState<number>(0);
  const [highlightedRowKey, setHighlightedRowKey] = useState<string | null>(null);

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

      // 전월 진행중(미검사) 실투입 자동 계산 -> 당월 전월 이월 기본값/제안용
      const prevRes = computeBlockEfficiencyTable(prevMonth, prevLList, prevBList, cfg);
      const prevInProgress = Math.round(
        prevRes.rows
          .filter((r) => r.status !== 'COMPLETED')
          .reduce((s, r) => s + r.totalActual, 0) * 10
      ) / 10;
      setPrevMonthCarryOver(prevInProgress);
    } catch (err) {
      console.error('Block efficiency load failed:', err);
      toast.error('능률 분석 데이터를 불러오는 중 오류가 발생했습니다.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData(month);
  }, [month, loadData]);

  const handleTabChange = (tab: TabKey) => {
    setActiveTab(tab);
    setSearchParams(tab === 'TABLE' ? {} : { tab });
  };

  const result = useMemo(
    () => computeBlockEfficiencyTable(month, logs, budgets, config),
    [month, logs, budgets, config]
  );

  // 이번 달 마감값을 아직 직접 저장하지 않았고 전월 미검사 실투입이 있으면 자동 이월 표시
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

  const handleJumpToBlock = useCallback((rowKey: string) => {
    if (activeTab !== 'TABLE') {
      setActiveTab('TABLE');
      setSearchParams({});
    }
    setHighlightedRowKey(rowKey);
    window.setTimeout(() => {
      const el = document.getElementById(`eff-row-${rowKey}`);
      el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 60);
    window.setTimeout(() => {
      setHighlightedRowKey((curr) => (curr === rowKey ? null : curr));
    }, 2800);
  }, [activeTab, setSearchParams]);

  const handleExportExcel = async () => {
    if (result.rows.length === 0 && logs.length === 0) {
      toast.error('내보낼 데이터가 없습니다. 먼저 출면부 기록이나 블럭을 등록해주세요.');
      return;
    }
    setExporting(true);
    try {
      await exportBlockEfficiencyExcel(result, logs, config, effectiveFooter);
      toast.success(`${month} 완료 BLOCK 능률 분석표 엑셀 파일이 생성되었습니다.`);
    } catch (err) {
      console.error('Excel export failed:', err);
      toast.error('엑셀 파일 생성 중 오류가 발생했습니다.');
    } finally {
      setExporting(false);
    }
  };

  const handleSeedSample = async () => {
    if (!window.confirm(`${month}에 예시 블럭(P179 E12A 포함, 소계 17,975H 검증용) 데이터를 추가하시겠습니까? 언제든 삭제할 수 있습니다.`)) {
      return;
    }
    setSeeding(true);
    try {
      await seedSampleBlockEfficiencyMonth(month, config, currentUser);
      toast.success(`${month} 예시 데이터가 저장되었습니다.`);
      await loadData(month);
    } catch (err) {
      console.error(err);
      toast.error('예시 데이터 생성 중 오류가 발생했습니다.');
    } finally {
      setSeeding(false);
    }
  };

  const openNewBudgetModal = () => {
    setBudgetDraft(emptyBudgetDraft());
    setBudgetModalOpen(true);
  };

  const openEditBudgetModal = (row: ComputedBlockEfficiencyRow) => {
    setBudgetDraft({
      id: row.budgetDocId,
      shipNo: row.shipNo,
      blockNo: row.blockNo,
      chibuLeader: row.chibuLeader,
      yongjeopLeader: row.yongjeopLeader,
      status: row.status,
      completedDate: row.completedDate || '',
      notes: row.notes || '',
      budgets: { ...row.tradeBudgets },
    });
    setBudgetModalOpen(true);
  };

  const handleSaveBudget = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!budgetDraft.shipNo.trim() || !budgetDraft.blockNo.trim()) {
      toast.error('호선과 BLK No.를 입력해주세요.');
      return;
    }
    setSavingBudget(true);
    try {
      await upsertBlockBudget(
        {
          month,
          shipNo: budgetDraft.shipNo,
          blockNo: budgetDraft.blockNo,
          chibuLeader: budgetDraft.chibuLeader,
          yongjeopLeader: budgetDraft.yongjeopLeader,
          status: budgetDraft.status,
          completedDate: budgetDraft.completedDate || undefined,
          notes: budgetDraft.notes,
          budgets: budgetDraft.budgets,
        },
        currentUser
      );
      toast.success(`${budgetDraft.shipNo} ${budgetDraft.blockNo} 예산·반장 정보가 저장되었습니다.`);
      setBudgetModalOpen(false);
      await loadData(month);
    } catch (err) {
      console.error(err);
      toast.error('저장 중 오류가 발생했습니다.');
    } finally {
      setSavingBudget(false);
    }
  };

  const handleDeleteBudget = async () => {
    if (!budgetDraft.id) return;
    if (!window.confirm(`${budgetDraft.shipNo} ${budgetDraft.blockNo} 예산 메타 정보를 삭제하시겠습니까? (일별 출면부 원본 시수는 유지됩니다)`)) {
      return;
    }
    try {
      await deleteBlockBudget(budgetDraft.id);
      toast.success('예산 정보가 삭제되었습니다.');
      setBudgetModalOpen(false);
      await loadData(month);
    } catch (err) {
      console.error(err);
      toast.error('삭제 중 오류가 발생했습니다.');
    }
  };

  const cardCls = isLight ? 'bg-white border-slate-200' : 'bg-zinc-900/70 border-zinc-800';
  const inputCls = isLight
    ? 'bg-white border-slate-300 text-slate-900'
    : 'bg-zinc-950 border-zinc-700 text-white';

  const heroSection = (
    <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
      <div>
        <div className="flex items-center gap-2 mb-1">
          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-black bg-indigo-600 text-white">
            <Sparkles className="w-3 h-3" />
            AI 출면부 자동집계
          </span>
          <span className="text-xs font-bold text-muted-foreground">
            사진 업로드 누적 저장 · 수식 포함 엑셀 자동계산
          </span>
        </div>
        <h2 className="text-xl sm:text-2xl font-black tracking-tight">
          완료 BLOCK 능률 분석표
        </h2>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {/* 기준월 선택기 */}
        <div className={`inline-flex items-center rounded-xl border h-10 px-1 ${cardCls}`}>
          <button
            type="button"
            onClick={() => setMonth((m) => shiftMonth(m, -1))}
            className="w-8 h-8 rounded-lg flex items-center justify-center hover:bg-muted cursor-pointer"
            title="이전 월"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
          <input
            type="month"
            value={month}
            onChange={(e) => e.target.value && setMonth(e.target.value)}
            className="bg-transparent text-sm font-black px-2 focus:outline-none tabular-nums"
          />
          <button
            type="button"
            onClick={() => setMonth((m) => shiftMonth(m, 1))}
            className="w-8 h-8 rounded-lg flex items-center justify-center hover:bg-muted cursor-pointer"
            title="다음 월"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>

        <Button
          type="button"
          variant="outline"
          onClick={() => loadData(month)}
          className="h-10 px-3 rounded-xl font-bold gap-1.5 cursor-pointer"
        >
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          새로고침
        </Button>

        <Button
          type="button"
          variant="outline"
          onClick={openNewBudgetModal}
          className="h-10 px-3 rounded-xl font-bold gap-1.5 cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          블럭 예산 추가
        </Button>

        <Button
          type="button"
          variant="outline"
          onClick={() => setMonthlyExportOpen(true)}
          className="h-10 px-3.5 rounded-xl font-black gap-1.5 border-emerald-300 text-emerald-700 hover:bg-emerald-50 dark:border-emerald-700 dark:text-emerald-300 dark:hover:bg-emerald-950/40 cursor-pointer"
        >
          <CalendarRange className="w-4 h-4" />
          월별 엑셀 다운로드
        </Button>

        <Button
          type="button"
          disabled={exporting}
          onClick={handleExportExcel}
          className="h-10 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-black gap-1.5 shadow-sm cursor-pointer"
        >
          {exporting ? <Loader2 className="w-4 h-4 animate-spin" /> : <FileSpreadsheet className="w-4 h-4" />}
          {month.slice(5)}월 엑셀 다운
        </Button>
      </div>
    </div>
  );

  return (
    <PCAdminLayout title="완료 BLOCK 능률 분석표" heroSection={heroSection}>
      <div className="space-y-5">
        {/* 상단 핵심 요약: 결론 3장 + 1줄 운영 요약 + 공수 흐름 막대 + 팀 4칸 + 초과 블럭 TOP 3 */}
        <BlockEfficiencyOverview
          result={result}
          footer={effectiveFooter}
          config={config}
          isLight={isLight}
          onJumpToBlock={handleJumpToBlock}
        />

        {/* 탭 바 */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className={`inline-flex flex-wrap gap-1 p-1 rounded-2xl border ${cardCls}`}>
            {(
              [
                { key: 'TABLE', label: '능률 분석표', icon: BarChart3 },
                { key: 'UPLOAD', label: '작업지시서 사진 업로드 (AI)', icon: Camera },
                {
                  key: 'SPECIAL',
                  label: `지원 · A/S · 제외 (${result.supportEntries.length + result.asEntries.length + result.excludedEntries.length})`,
                  icon: Wrench,
                },
                { key: 'LOGS', label: `일별 출면부 (${result.totalLogsCount})`, icon: History },
                { key: 'SETTINGS', label: '팀 · 환산능률 설정', icon: Settings },
              ] as const
            ).map((t) => {
              const Icon = t.icon;
              const active = activeTab === t.key;
              return (
                <button
                  key={t.key}
                  type="button"
                  onClick={() => handleTabChange(t.key)}
                  className={`h-9 px-3.5 rounded-xl text-xs font-black inline-flex items-center gap-1.5 transition-all cursor-pointer ${
                    active
                      ? 'bg-indigo-600 text-white shadow-sm'
                      : isLight
                      ? 'text-slate-600 hover:bg-slate-100'
                      : 'text-zinc-300 hover:bg-zinc-800'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  {t.label}
                </button>
              );
            })}
          </div>

          {activeTab === 'TABLE' && result.rows.length === 0 && !loading && (
            <Button
              type="button"
              variant="outline"
              disabled={seeding}
              onClick={handleSeedSample}
              className="h-9 px-3 rounded-xl text-xs font-bold gap-1.5 border-indigo-300 text-indigo-600 dark:text-indigo-300 cursor-pointer"
            >
              {seeding ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
              예시 데이터로 미리보기 (P179 등)
            </Button>
          )}
        </div>

        {/* 탭 콘텐츠 */}
        {loading ? (
          <div className={`rounded-2xl border p-16 text-center ${cardCls}`}>
            <Loader2 className="w-8 h-8 animate-spin text-indigo-500 mx-auto mb-3" />
            <p className="text-sm font-bold text-muted-foreground">
              {month} 완료 BLOCK 능률 데이터를 불러오는 중입니다...
            </p>
          </div>
        ) : (
          <>
            {activeTab === 'TABLE' && (
              <div className="space-y-4">
                <BlockEfficiencyTable
                  result={result}
                  config={config}
                  isLight={isLight}
                  highlightedRowKey={highlightedRowKey}
                  onEditRow={openEditBudgetModal}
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
            )}

            {activeTab === 'UPLOAD' && (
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
                  handleTabChange('TABLE');
                }}
              />
            )}

            {activeTab === 'SPECIAL' && (
              <BlockEfficiencySpecialPanel result={result} isLight={isLight} />
            )}

            {activeTab === 'LOGS' && (
              <div className="space-y-3">
                <div className={`rounded-2xl border p-4 flex flex-wrap items-center justify-between gap-3 ${cardCls}`}>
                  <div className="space-y-0.5 min-w-0">
                    <div className="flex items-center gap-2 text-xs font-black">
                      <UserCheck className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" />
                      <span>작업지시서 → 개인근태 일괄 반영</span>
                    </div>
                    <p className="text-[11px] font-medium text-muted-foreground">
                      평일 08:00~17:00 = 8H · 잔업 ×1.5(0.5배 가산) · 토·일·공휴일 08:00~17:00 = 12H로 이름별 자동 매칭합니다.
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
                          const preview = res.unmatchedNames.slice(0, 5).join(', ');
                          const extra = res.unmatchedNames.length > 5 ? ` 외 ${res.unmatchedNames.length - 5}명` : '';
                          parts.push(`미매칭(${preview}${extra})`);
                        }
                        if (res.failedNames.length > 0) {
                          toast.warning(`${parts.join(' · ')} · 실패 ${res.failedNames.length}건`, { duration: 8000 });
                        } else if (res.unmatchedNames.length > 0 || res.skippedNoEndTime.length > 0) {
                          toast.info(parts.join(' · '), { duration: 8000 });
                        } else {
                          toast.success(parts.join(' · '), { duration: 5000 });
                        }
                      } catch (err: any) {
                        console.error('Retroactive attendance sync failed:', err);
                        toast.error(`개인근태 일괄 반영 실패: ${err?.message || '권한을 확인해주세요.'}`);
                      } finally {
                        setSyncingAttendance(false);
                      }
                    }}
                    className="h-9 px-4 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-black text-xs gap-1.5 shrink-0"
                  >
                    {syncingAttendance ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <UserCheck className="w-3.5 h-3.5" />
                    )}
                    <span>{`이 달(${month}) 출면부 → 개인근태 일괄 반영`}</span>
                  </Button>
                </div>

                <BlockEfficiencyLogsPanel
                  logs={logs}
                  isLight={isLight}
                  onRefresh={() => loadData(month)}
                />
              </div>
            )}

            {activeTab === 'SETTINGS' && (
              <BlockEfficiencySettingsPanel
                config={config}
                isLight={isLight}
                currentUser={currentUser}
                onSaved={(nextCfg) => setConfig(nextCfg)}
              />
            )}
          </>
        )}
      </div>

      {/* 블럭 예산 / 반장 수정 모달 */}
      {budgetModalOpen && (
        <div
          onClick={() => setBudgetModalOpen(false)}
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <form
            onSubmit={handleSaveBudget}
            onClick={(e) => e.stopPropagation()}
            className={`w-full max-w-lg rounded-2xl border shadow-2xl overflow-hidden ${cardCls}`}
          >
            <div className="px-5 py-4 border-b border-border/60 flex items-center justify-between">
              <h3 className="text-base font-black">
                {budgetDraft.id ? '블럭 예산 · 담당자 수정' : '블럭 예산 · 담당자 등록'}
              </h3>
              <button
                type="button"
                onClick={() => setBudgetModalOpen(false)}
                className="w-8 h-8 rounded-full hover:bg-muted flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 max-h-[75vh] overflow-y-auto">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-black block mb-1">호선 *</label>
                  <input
                    required
                    type="text"
                    value={budgetDraft.shipNo}
                    placeholder="P179"
                    onChange={(e) => setBudgetDraft((d) => ({ ...d, shipNo: e.target.value.toUpperCase() }))}
                    className={`w-full h-10 rounded-xl border px-3 text-sm font-bold ${inputCls}`}
                  />
                </div>
                <div>
                  <label className="text-xs font-black block mb-1">BLK No. *</label>
                  <input
                    required
                    type="text"
                    value={budgetDraft.blockNo}
                    placeholder="E12A"
                    onChange={(e) => setBudgetDraft((d) => ({ ...d, blockNo: e.target.value.toUpperCase() }))}
                    className={`w-full h-10 rounded-xl border px-3 text-sm font-bold ${inputCls}`}
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-black block mb-1">취부장</label>
                  <input
                    type="text"
                    value={budgetDraft.chibuLeader}
                    placeholder="예: 최락권"
                    onChange={(e) => setBudgetDraft((d) => ({ ...d, chibuLeader: e.target.value }))}
                    className={`w-full h-10 rounded-xl border px-3 text-sm ${inputCls}`}
                  />
                </div>
                <div>
                  <label className="text-xs font-black block mb-1">용접장</label>
                  <input
                    type="text"
                    value={budgetDraft.yongjeopLeader}
                    placeholder="예: 이진국"
                    onChange={(e) => setBudgetDraft((d) => ({ ...d, yongjeopLeader: e.target.value }))}
                    className={`w-full h-10 rounded-xl border px-3 text-sm ${inputCls}`}
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-black block mb-1">진행 상태</label>
                  <select
                    value={budgetDraft.status}
                    onChange={(e) =>
                      setBudgetDraft((d) => ({ ...d, status: e.target.value as 'IN_PROGRESS' | 'COMPLETED' }))
                    }
                    className={`w-full h-10 rounded-xl border px-3 text-sm font-bold ${inputCls}`}
                  >
                    <option value="COMPLETED">완료 BLOCK</option>
                    <option value="IN_PROGRESS">진행중</option>
                  </select>
                </div>
                <div>
                  <label className="text-xs font-black block mb-1">완료일 (선택)</label>
                  <input
                    type="date"
                    value={budgetDraft.completedDate}
                    onChange={(e) => setBudgetDraft((d) => ({ ...d, completedDate: e.target.value }))}
                    className={`w-full h-10 rounded-xl border px-3 text-sm ${inputCls}`}
                  />
                </div>
              </div>

              <div>
                <label className="text-xs font-black block mb-2">파트별 예산 시수 (H)</label>
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                  {EFFICIENCY_TRADE_ORDER.map((trade) => (
                    <div key={trade}>
                      <span className="text-[11px] font-bold text-muted-foreground block mb-1">
                        {EFFICIENCY_TRADE_META[trade].label}
                      </span>
                      <input
                        type="number"
                        min={0}
                        step="0.5"
                        value={budgetDraft.budgets[trade] || 0}
                        onChange={(e) =>
                          setBudgetDraft((d) => ({
                            ...d,
                            budgets: { ...d.budgets, [trade]: Number(e.target.value) || 0 },
                          }))
                        }
                        className={`w-full h-9 rounded-lg border px-2 text-right font-black tabular-nums text-xs ${inputCls}`}
                      />
                    </div>
                  ))}
                </div>
              </div>

              <div>
                <label className="text-xs font-black block mb-1">비고</label>
                <input
                  type="text"
                  value={budgetDraft.notes}
                  onChange={(e) => setBudgetDraft((d) => ({ ...d, notes: e.target.value }))}
                  placeholder="메모 입력"
                  className={`w-full h-10 rounded-xl border px-3 text-sm ${inputCls}`}
                />
              </div>
            </div>

            <div className="px-5 py-3.5 border-t border-border/60 flex items-center justify-between gap-2">
              {budgetDraft.id ? (
                <Button
                  type="button"
                  variant="outline"
                  onClick={handleDeleteBudget}
                  className="text-rose-500 border-rose-500/30 hover:bg-rose-500/10 gap-1.5 font-bold cursor-pointer"
                >
                  <Trash2 className="w-4 h-4" /> 예산 삭제
                </Button>
              ) : (
                <div />
              )}
              <div className="flex items-center gap-2">
                <Button type="button" variant="outline" onClick={() => setBudgetModalOpen(false)}>
                  취소
                </Button>
                <Button
                  type="submit"
                  disabled={savingBudget}
                  className="bg-indigo-600 hover:bg-indigo-700 text-white font-black gap-1.5 cursor-pointer"
                >
                  {savingBudget ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
                  저장
                </Button>
              </div>
            </div>
          </form>
        </div>
      )}

      {/* 월별 엑셀 다운로드 모달 */}
      <BlockEfficiencyMonthlyExportModal
        open={monthlyExportOpen}
        initialMonth={month}
        config={config}
        isLight={isLight}
        onClose={() => setMonthlyExportOpen(false)}
      />
    </PCAdminLayout>
  );
};

export default PCAdminBlockEfficiency;
