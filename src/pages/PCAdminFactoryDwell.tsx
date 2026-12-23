import React, { useState, useEffect, useMemo, useRef } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '../components/AuthProvider';
import { 
  FactoryJig, 
  FactoryGpsRecord, 
  WorkerDwellSummary, 
  TRACKING_TIME_SLOTS, 
  TrackingSlotTime,
  BlockDelayLog,
  DelayReasonCategory,
  DELAY_REASON_CATEGORIES,
  FactoryBoundaryCalibration,
  BlockAssignedWorker,
  FactoryBlockAssignment
} from '../types';
import { 
  fetchFactoryJigs, 
  updateFactoryJig, 
  fetchGpsRecordsByDate, 
  fetchDwellSummariesByDate, 
  seedRealisticTrackingData, 
  formatMinutesToKorean,
  DEFAULT_FACTORY_JIGS,
  identifyLocationFromCoords,
  computeAllBlockStats,
  fetchDelayLogs,
  addDelayLog,
  resolveDelayLog,
  reopenDelayLog,
  deleteDelayLog,
  computeZoneDwellHeatmap,
  TWO_HOUR_WINDOWS,
  getWindowForSlot,
  getHeatmapColors,
  getLocalDateString,
  fetchFactoryCalibration,
  reconcileJigsWithCalibration,
  fetchActiveWorkersRoster,
  fetchBlockAssignmentsByDate,
  saveBlockAssignment,
  syncWorkerAssignedJigIfToday,
  copyPreviousBlockAssignments,
  reconcileRecordsWithAssignedJig,
  computeWorkerDwellSummary,
  saveFactoryJigsLayout
} from '../services/factoryTrackingService';
import PCAdminLayout from '../components/PCAdminLayout';
import { FactoryBlueprintMap } from '../components/FactoryBlueprintMap';
import { FactoryGpsCalibrationPanel } from '../components/FactoryGpsCalibrationPanel';
import { FactoryBlockAssignmentPanel } from '../components/FactoryBlockAssignmentPanel';
import { FactoryWorkerDetailPanel, InspectableWorkerRow } from '../components/FactoryWorkerDetailPanel';
import { 
  Layers, 
  Calendar as CalendarIcon, 
  Clock, 
  Users, 
  ShieldAlert, 
  CheckCircle2, 
  AlertTriangle, 
  Printer, 
  Sparkles,
  Smartphone, 
  Search, 
  Filter, 
  Settings, 
  Edit3, 
  X, 
  Download, 
  MapPin, 
  Compass, 
  RefreshCw,
  HardHat,
  ArrowRight,
  TrendingDown,
  Building,
  CalendarDays,
  BarChart3,
  Lock,
  Plus,
  History,
  CheckSquare,
  UserCheck,
  Eye,
  Move,
  FileSpreadsheet,
  Trash2,
  RotateCcw
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { toast } from 'sonner';
import {
  exportFactoryA3ReportPDF,
  exportDwellSummariesExcel,
  exportBlockScheduleExcel,
  exportDelayLogsExcel
} from '@/lib/factoryReportExporter';

class FactorySectionErrorBoundary extends React.Component<
  { sectionKey: string; children: React.ReactNode },
  { hasError: boolean; message: string }
> {
  constructor(props: { sectionKey: string; children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error) {
    return { hasError: true, message: error?.message || '알 수 없는 화면 오류' };
  }

  componentDidUpdate(prevProps: { sectionKey: string }) {
    if (prevProps.sectionKey !== this.props.sectionKey && this.state.hasError) {
      this.setState({ hasError: false, message: '' });
    }
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="bg-card border border-rose-500/40 rounded-3xl p-8 text-center space-y-3">
          <AlertTriangle className="w-8 h-8 text-rose-500 mx-auto" />
          <h3 className="text-base font-black text-foreground">이 하위 화면을 표시하는 중 오류가 발생했습니다</h3>
          <p className="text-xs text-muted-foreground font-bold">{this.state.message}</p>
          <Button
            type="button"
            variant="outline"
            onClick={() => this.setState({ hasError: false, message: '' })}
            className="rounded-xl text-xs font-black gap-1.5 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>화면 다시 불러오기</span>
          </Button>
        </div>
      );
    }
    return this.props.children;
  }
}

export type FactoryDwellTab =
  | 'BLUEPRINT'
  | 'CHECKLIST'
  | 'DWELL_LOG'
  | 'INDIVIDUAL'
  | 'SCHEDULE'
  | 'DELAY'
  | 'GPS_SETUP';

const resolveFactoryDwellTab = (raw: string | null): FactoryDwellTab => {
  switch (raw) {
    case 'CHECKLIST':
    case 'DWELL_LOG':
    case 'INDIVIDUAL':
    case 'SCHEDULE':
    case 'DELAY':
    case 'GPS_SETUP':
    case 'BLUEPRINT':
      return raw;
    default:
      return 'BLUEPRINT';
  }
};

export const PCAdminFactoryDwell: React.FC = () => {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { profile } = useAuth();
  const isLight = profile?.lightTheme !== false && !profile?.highContrast;
  const isCEO = profile?.role === 'CEO' || profile?.email?.toLowerCase() === 'tjrwnfjqm1@gmail.com';

  const workspaceTab = resolveFactoryDwellTab(searchParams.get('tab'));
  const [selectedDate, setSelectedDate] = useState<string>(getLocalDateString());
  const [selectedSlot, setSelectedSlot] = useState<TrackingSlotTime>('08:20');
  const [jigs, setJigs] = useState<FactoryJig[]>(DEFAULT_FACTORY_JIGS);
  const [records, setRecords] = useState<FactoryGpsRecord[]>([]);
  const [dwellSummaries, setDwellSummaries] = useState<WorkerDwellSummary[]>([]);
  const [delayLogs, setDelayLogs] = useState<BlockDelayLog[]>([]);
  const [calibration, setCalibration] = useState<FactoryBoundaryCalibration | null>(null);
  const [assignments, setAssignments] = useState<FactoryBlockAssignment[]>([]);
  const [activeRoster, setActiveRoster] = useState<BlockAssignedWorker[]>([]);
  const [checklistJigId, setChecklistJigId] = useState<string>('jig-01');
  const [isSavingAssignment, setIsSavingAssignment] = useState(false);
  const [isCopyingPrevious, setIsCopyingPrevious] = useState(false);
  const [isExportingPdf, setIsExportingPdf] = useState(false);
  const [loading, setLoading] = useState(true);
  const [isSeeding, setIsSeeding] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedTeamFilter, setSelectedTeamFilter] = useState<string>('ALL');
  const [dwellVerdictFilter, setDwellVerdictFilter] = useState<'ALL' | 'EXCELLENT' | 'NORMAL' | 'WARNING' | 'CRITICAL_AWAY'>('ALL');
  const [dwellSortBy, setDwellSortBy] = useState<'COMPLIANCE_ASC' | 'COMPLIANCE_DESC' | 'DWELL_DESC' | 'AWAY_DESC' | 'NAME_ASC'>('COMPLIANCE_ASC');
  const [includeAssignedWithoutGps, setIncludeAssignedWithoutGps] = useState(true);
  const [delayFilterJigId, setDelayFilterJigId] = useState<string>('ALL');
  const [isEditingLayout, setIsEditingLayout] = useState(false);
  
  // Selection states
  const [selectedWorkerUid, setSelectedWorkerUid] = useState<string | null>(null);
  const [selectedJig, setSelectedJig] = useState<FactoryJig | null>(null);
  
  // Edit Jig modal
  const [editingJig, setEditingJig] = useState<FactoryJig | null>(null);
  const [editBlockName, setEditBlockName] = useState('');
  const [editBlockType, setEditBlockType] = useState('');
  const [editAssignedTeam, setEditAssignedTeam] = useState('');
  const [editStartDate, setEditStartDate] = useState('');
  const [editEndDate, setEditEndDate] = useState('');
  const [editProgress, setEditProgress] = useState(0);

  // Critical Delay Reason logging state
  const [delayTargetJigId, setDelayTargetJigId] = useState<string>('jig-01');
  const [delayCategory, setDelayCategory] = useState<DelayReasonCategory>('SUBCONTRACTOR_DELAY');
  const [delaySeverity, setDelaySeverity] = useState<'CRITICAL' | 'WARNING' | 'INFO'>('CRITICAL');
  const [delayReasonInput, setDelayReasonInput] = useState('');
  const [delayActionInput, setDelayActionInput] = useState('');
  const [isSavingDelay, setIsSavingDelay] = useState(false);

  const calculatedTargetDays = useMemo(() => {
    if (!editStartDate || !editEndDate) return 10;
    const start = new Date(editStartDate);
    const end = new Date(editEndDate);
    const diff = Math.max(0, Math.abs(end.getTime() - start.getTime()));
    return Math.ceil(diff / (1000 * 60 * 60 * 24)) + 1;
  }, [editStartDate, editEndDate]);

  // Worker UID -> daily block assignment lookup for selectedDate
  const assignedJigByWorkerUid = useMemo(() => {
    const map = new Map<string, { jigId: string; jigName: string; blockName: string }>();
    (assignments || []).forEach(a => {
      const info = { jigId: a.jigId, jigName: a.jigName || '', blockName: a.blockName || '' };
      (a.workers || []).forEach(w => {
        if (w?.uid) map.set(w.uid, info);
      });
      (a.workerUids || []).forEach(uid => {
        if (uid && !map.has(uid)) map.set(uid, info);
      });
    });
    return map;
  }, [assignments]);

  // Assigned headcount per JIG from daily checklist
  const assignedCountByJig = useMemo(() => {
    const map: Record<string, number> = {};
    (assignments || []).forEach(a => {
      const uidSet = new Set<string>();
      (a.workers || []).forEach(w => { if (w?.uid) uidSet.add(w.uid); });
      (a.workerUids || []).forEach(uid => { if (uid) uidSet.add(uid); });
      map[a.jigId] = uidSet.size;
    });
    return map;
  }, [assignments]);

  // Unified roster combining real registered workers + any detected/assigned/simulated workers
  const mergedRosterWorkers = useMemo(() => {
    const map = new Map<string, BlockAssignedWorker>();
    const put = (w: Partial<BlockAssignedWorker> & { uid?: string }) => {
      if (!w?.uid) return;
      if (!map.has(w.uid)) {
        map.set(w.uid, {
          uid: String(w.uid),
          displayName: String(w.displayName || '이름없음'),
          employeeId: String(w.employeeId || ''),
          teamName: String(w.teamName || '미지정팀'),
          jobRole: String(w.jobRole || '작업자')
        });
      }
    };
    (activeRoster || []).forEach(w => put(w));
    (assignments || []).forEach(a => (a.workers || []).forEach(w => put(w)));
    (dwellSummaries || []).forEach(s => {
      if (s?.workerUid) {
        put({
          uid: s.workerUid,
          displayName: s.workerName,
          employeeId: s.employeeId,
          teamName: s.teamName,
          jobRole: s.jobRole
        });
      }
    });
    (records || []).forEach(r => {
      if (r?.workerUid) {
        put({
          uid: r.workerUid,
          displayName: r.workerName,
          employeeId: r.employeeId,
          teamName: r.teamName,
          jobRole: r.jobRole
        });
      }
    });
    return Array.from(map.values()).sort((a, b) => {
      const tCmp = (a.teamName || '').localeCompare(b.teamName || '', 'ko');
      if (tCmp !== 0) return tCmp;
      return (a.displayName || '').localeCompare(b.displayName || '', 'ko');
    });
  }, [activeRoster, assignments, dwellSummaries, records]);

  // Apply daily checklist block assignments onto live GPS records & summaries
  const effectiveRecords = useMemo(() => {
    if (assignedJigByWorkerUid.size === 0) return records;
    const byWorker = new Map<string, FactoryGpsRecord[]>();
    records.forEach(r => {
      if (!byWorker.has(r.workerUid)) byWorker.set(r.workerUid, []);
      byWorker.get(r.workerUid)!.push(r);
    });
    const out: FactoryGpsRecord[] = [];
    byWorker.forEach((wRecs, uid) => {
      const assigned = assignedJigByWorkerUid.get(uid);
      if (assigned) {
        out.push(...reconcileRecordsWithAssignedJig(wRecs, assigned.jigId));
      } else {
        out.push(...wRecs);
      }
    });
    return out;
  }, [records, assignedJigByWorkerUid]);

  const effectiveDwellSummaries = useMemo(() => {
    const recordsByWorker = new Map<string, FactoryGpsRecord[]>();
    effectiveRecords.forEach(r => {
      if (!recordsByWorker.has(r.workerUid)) recordsByWorker.set(r.workerUid, []);
      recordsByWorker.get(r.workerUid)!.push(r);
    });

    const summaryByUid = new Map<string, WorkerDwellSummary>();
    dwellSummaries.forEach(s => {
      const assigned = assignedJigByWorkerUid.get(s.workerUid);
      const wRecs = recordsByWorker.get(s.workerUid);
      if (assigned && wRecs && wRecs.length > 0) {
        summaryByUid.set(
          s.workerUid,
          computeWorkerDwellSummary(
            s.workerUid,
            s.workerName,
            s.employeeId,
            s.teamName,
            s.jobRole,
            assigned.jigId,
            selectedDate,
            wRecs,
            jigs
          )
        );
      } else if (assigned) {
        summaryByUid.set(s.workerUid, {
          ...s,
          assignedJigId: assigned.jigId,
          assignedBlockName: assigned.blockName
        });
      } else {
        summaryByUid.set(s.workerUid, s);
      }
    });

    // If records exist for a worker without a stored summary doc yet, compute on the fly
    recordsByWorker.forEach((wRecs, uid) => {
      if (!summaryByUid.has(uid) && wRecs.length > 0) {
        const sample = wRecs[0];
        const assigned = assignedJigByWorkerUid.get(uid);
        summaryByUid.set(
          uid,
          computeWorkerDwellSummary(
            uid,
            sample.workerName,
            sample.employeeId,
            sample.teamName,
            sample.jobRole,
            assigned?.jigId || wRecs.find(r => r.jigId)?.jigId || jigs[0]?.id || 'jig-01',
            selectedDate,
            wRecs,
            jigs
          )
        );
      }
    });

    return Array.from(summaryByUid.values());
  }, [dwellSummaries, effectiveRecords, assignedJigByWorkerUid, selectedDate, jigs]);

  const inspectableWorkers: InspectableWorkerRow[] = useMemo(() => {
    const summaryMap = new Map<string, WorkerDwellSummary>();
    effectiveDwellSummaries.forEach(s => summaryMap.set(s.workerUid, s));
    const gpsUidSet = new Set(effectiveRecords.map(r => r.workerUid));

    const list: InspectableWorkerRow[] = mergedRosterWorkers.map(w => {
      const summary = summaryMap.get(w.uid);
      const assigned = assignedJigByWorkerUid.get(w.uid);
      return {
        uid: w.uid,
        workerName: w.displayName,
        employeeId: w.employeeId,
        teamName: w.teamName,
        jobRole: w.jobRole,
        assignedJigId: assigned?.jigId || summary?.assignedJigId,
        assignedBlockName: assigned?.blockName || summary?.assignedBlockName,
        summary,
        hasGpsRecords: gpsUidSet.has(w.uid) || Boolean(summary)
      };
    });

    return list.sort((a, b) => {
      // Show GPS-recorded workers & checklist-assigned workers first
      const scoreA = (a.hasGpsRecords ? 2 : 0) + (a.assignedJigId ? 1 : 0);
      const scoreB = (b.hasGpsRecords ? 2 : 0) + (b.assignedJigId ? 1 : 0);
      if (scoreA !== scoreB) return scoreB - scoreA;
      return a.workerName.localeCompare(b.workerName, 'ko');
    });
  }, [mergedRosterWorkers, effectiveDwellSummaries, effectiveRecords, assignedJigByWorkerUid]);

  const blockStatsList = useMemo(() => {
    return computeAllBlockStats(jigs, effectiveRecords);
  }, [jigs, effectiveRecords]);

  // 2-hour interval concentration summaries across all 4 windows
  const activeTwoHourWindow = useMemo(() => getWindowForSlot(selectedSlot), [selectedSlot]);

  const twoHourWindowMetrics = useMemo(() => {
    return TWO_HOUR_WINDOWS.map(w => ({
      window: w,
      heatmap: computeZoneDwellHeatmap(jigs, effectiveRecords, '2H_WINDOW', w.slots[0], w.id)
    }));
  }, [jigs, effectiveRecords]);

  const activeWindowHeatmap = useMemo(() => {
    return computeZoneDwellHeatmap(jigs, effectiveRecords, '2H_WINDOW', selectedSlot, activeTwoHourWindow.id);
  }, [jigs, effectiveRecords, selectedSlot, activeTwoHourWindow.id]);

  const printRef = useRef<HTMLDivElement>(null);
  const blueprintSectionRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (isCEO) {
      loadData();
    } else {
      setLoading(false);
    }
  }, [selectedDate, isCEO]);

  const loadData = async () => {
    if (!isCEO) return;
    setLoading(true);
    try {
      const [
        fetchedJigs,
        fetchedRecords,
        fetchedSummaries,
        fetchedDelayLogs,
        fetchedCalibration,
        fetchedAssignments,
        fetchedRoster
      ] = await Promise.all([
        fetchFactoryJigs(),
        fetchGpsRecordsByDate(selectedDate),
        fetchDwellSummariesByDate(selectedDate),
        fetchDelayLogs(),
        fetchFactoryCalibration(),
        fetchBlockAssignmentsByDate(selectedDate),
        fetchActiveWorkersRoster()
      ]);

      const baseJigs = fetchedJigs.length > 0 ? fetchedJigs : DEFAULT_FACTORY_JIGS;
      setJigs(reconcileJigsWithCalibration(baseJigs, fetchedCalibration));
      setRecords(fetchedRecords);
      setDwellSummaries(fetchedSummaries);
      setDelayLogs(fetchedDelayLogs);
      setCalibration(fetchedCalibration);
      setAssignments(fetchedAssignments);
      setActiveRoster(fetchedRoster);
    } catch (error) {
      console.error('Error loading factory tracking data:', error);
      toast.error('공장 관제 데이터를 불러오지 못했습니다.');
    } finally {
      setLoading(false);
    }
  };

  // Toggle check-in / check-out of a worker on a JIG checklist for selectedDate
  const handleToggleBlockWorker = async (
    targetJig: FactoryJig,
    worker: BlockAssignedWorker,
    assign: boolean
  ) => {
    if (!profile) return;
    setIsSavingAssignment(true);
    try {
      const editorUid = profile.uid;
      const editorName = profile.displayName || '대표이사';
      const updatedMap = new Map<string, FactoryBlockAssignment>();
      assignments.forEach(a => updatedMap.set(a.jigId, a));

      if (assign) {
        // Remove from any previous block on selectedDate first so assignment is unambiguous
        for (const existing of assignments) {
          const isInExisting =
            existing.workerUids?.includes(worker.uid) ||
            (existing.workers || []).some(w => w?.uid === worker.uid);
          if (existing.jigId !== targetJig.id && isInExisting) {
            const nextWorkers = (existing.workers || []).filter(w => w?.uid && w.uid !== worker.uid);
            const savedOld = await saveBlockAssignment({
              date: selectedDate,
              jigId: existing.jigId,
              jigName: existing.jigName,
              blockName: existing.blockName,
              workers: nextWorkers,
              workerUids: nextWorkers.map(w => w.uid),
              updatedByUid: editorUid,
              updatedByName: editorName
            });
            updatedMap.set(existing.jigId, savedOld);
          }
        }

        const currentTarget = updatedMap.get(targetJig.id);
        const currentWorkers = (currentTarget?.workers || []).filter(w => Boolean(w?.uid));
        const nextWorkers = currentWorkers.some(w => w.uid === worker.uid)
          ? currentWorkers
          : [...currentWorkers, worker];

        const savedTarget = await saveBlockAssignment({
          date: selectedDate,
          jigId: targetJig.id,
          jigName: targetJig.jigName,
          blockName: targetJig.blockName,
          workers: nextWorkers,
          workerUids: nextWorkers.map(w => w.uid),
          updatedByUid: editorUid,
          updatedByName: editorName
        });
        updatedMap.set(targetJig.id, savedTarget);
        await syncWorkerAssignedJigIfToday(worker.uid, targetJig.id, selectedDate);
        toast.success(`${worker.displayName || '작업자'} → [${targetJig.blockName}] 투입 체크 완료`);
      } else {
        const currentTarget = updatedMap.get(targetJig.id);
        const nextWorkers = (currentTarget?.workers || []).filter(w => w?.uid && w.uid !== worker.uid);
        const savedTarget = await saveBlockAssignment({
          date: selectedDate,
          jigId: targetJig.id,
          jigName: targetJig.jigName,
          blockName: targetJig.blockName,
          workers: nextWorkers,
          workerUids: nextWorkers.map(w => w.uid),
          updatedByUid: editorUid,
          updatedByName: editorName
        });
        updatedMap.set(targetJig.id, savedTarget);
        await syncWorkerAssignedJigIfToday(worker.uid, '', selectedDate);
        toast.info(`${worker.displayName || '작업자'} → [${targetJig.blockName}] 투입 명단에서 제외됨`);
      }

      setAssignments(Array.from(updatedMap.values()));
    } catch (err) {
      console.error('Block assignment toggle error:', err);
      toast.error(
        `블럭 투입 명단 저장 중 오류가 발생했습니다.${err instanceof Error && err.message ? ` (${err.message})` : ''}`
      );
      await loadData();
    } finally {
      setIsSavingAssignment(false);
    }
  };

  const handleRemoveWorkerFromAssignment = async (workerUid: string) => {
    const existing = assignments.find(
      a => a.workerUids?.includes(workerUid) || (a.workers || []).some(w => w?.uid === workerUid)
    );
    if (!existing) return;
    const jig = jigs.find(j => j.id === existing.jigId);
    const worker = (existing.workers || []).find(w => w?.uid === workerUid) || {
      uid: workerUid,
      displayName: '작업자',
      employeeId: '',
      teamName: '미지정팀',
      jobRole: '작업자'
    };
    if (jig) {
      await handleToggleBlockWorker(jig, worker, false);
    }
  };

  const handleClearBlockAssignment = async (targetJig: FactoryJig) => {
    if (!profile) return;
    setIsSavingAssignment(true);
    try {
      const existing = assignments.find(a => a.jigId === targetJig.id);
      const saved = await saveBlockAssignment({
        date: selectedDate,
        jigId: targetJig.id,
        jigName: targetJig.jigName,
        blockName: targetJig.blockName,
        workers: [],
        workerUids: [],
        updatedByUid: profile.uid,
        updatedByName: profile.displayName || '대표이사'
      });

      if (existing) {
        for (const w of existing.workers || []) {
          await syncWorkerAssignedJigIfToday(w.uid, '', selectedDate);
        }
      }

      setAssignments(prev => {
        const others = prev.filter(a => a.jigId !== targetJig.id);
        return [...others, saved];
      });
      toast.info(`[${targetJig.blockName}] ${selectedDate} 투입 명단이 초기화되었습니다.`);
    } catch {
      toast.error('블럭 명단 초기화에 실패했습니다.');
    } finally {
      setIsSavingAssignment(false);
    }
  };

  const handleCopyPreviousAssignments = async () => {
    if (!profile) return;
    setIsCopyingPrevious(true);
    try {
      const res = await copyPreviousBlockAssignments(selectedDate, jigs, {
        uid: profile.uid,
        name: profile.displayName || '대표이사'
      });
      if (!res.sourceDate || res.assignments.length === 0) {
        toast.info(`${selectedDate} 이전에 저장된 블럭 투입 명단이 없습니다.`);
        return;
      }
      setAssignments(res.assignments);
      const totalCount = res.assignments.reduce((acc, a) => acc + (a.workers?.length || 0), 0);
      toast.success(`${res.sourceDate}일자 투입 명단(${totalCount}명)을 불러왔습니다.`);
    } catch {
      toast.error('전일 투입 명단을 불러오지 못했습니다.');
    } finally {
      setIsCopyingPrevious(false);
    }
  };

  const setWorkspaceTab = (tab: FactoryDwellTab) => {
    if (tab === 'INDIVIDUAL' && !selectedWorkerUid && inspectableWorkers.length > 0) {
      setSelectedWorkerUid(inspectableWorkers[0].uid);
    }
    if (tab === 'BLUEPRINT') {
      setSearchParams({});
    } else {
      setSearchParams({ tab });
    }
  };

  const handleInspectWorker = (uid: string) => {
    setSelectedWorkerUid(uid);
    setSearchParams({ tab: 'INDIVIDUAL' });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  // Seed sample data for testing
  const handleSeedData = async () => {
    setIsSeeding(true);
    try {
      toast.loading('물량팀 12명에 대한 8개 타임슬롯 GPS 체류 기록을 생성 중...', { id: 'seed-task' });
      const res = await seedRealisticTrackingData(selectedDate);
      toast.dismiss('seed-task');
      toast.success(`총 ${res.workersCount}명의 작업자, ${res.recordsCount}건의 시간대별 위치 및 블럭 체류 기록이 생성되었습니다!`);
      await loadData();
    } catch (err) {
      console.error(err);
      toast.dismiss('seed-task');
      toast.error('데이터 생성에 실패했습니다.');
    } finally {
      setIsSeeding(false);
    }
  };

  const handleSaveBlueprintLayout = async (updatedJigs: FactoryJig[], deletedIds: string[]) => {
    const savedJigs = await saveFactoryJigsLayout(updatedJigs, deletedIds, calibration);
    setJigs(savedJigs);
    await loadData();
  };

  const handleEnterBlueprintDragMode = () => {
    const nextEditing = workspaceTab !== 'BLUEPRINT' ? true : !isEditingLayout;
    if (workspaceTab !== 'BLUEPRINT') {
      setWorkspaceTab('BLUEPRINT');
    }
    setIsEditingLayout(nextEditing);
    if (nextEditing) {
      setTimeout(() => {
        blueprintSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, 100);
    }
  };

  // Open edit modal for a JIG
  const handleOpenEditJig = (jig: FactoryJig) => {
    setEditingJig(jig);
    setEditBlockName(jig.blockName || '');
    setEditBlockType(jig.blockType || '');
    setEditAssignedTeam(jig.assignedTeam || '');
    setEditStartDate(jig.startDate || '2026-11-03');
    setEditEndDate(jig.endDate || '2026-11-12');
    setEditProgress(jig.currentProgress ?? jig.progressPercent ?? 0);
    setDelayTargetJigId(jig.id);
    setDelayReasonInput('');
    setDelayActionInput('');
  };

  const handleSaveJig = async () => {
    if (!editingJig) return;
    if (editStartDate && editEndDate && editEndDate < editStartDate) {
      toast.error('공정 마감일은 시작일보다 빠를 수 없습니다.');
      return;
    }
    try {
      await updateFactoryJig(editingJig.id, {
        blockName: editBlockName.trim(),
        blockType: editBlockType.trim(),
        assignedTeam: editAssignedTeam.trim(),
        startDate: editStartDate,
        endDate: editEndDate,
        targetDays: calculatedTargetDays,
        currentProgress: Number(editProgress) || 0,
        progressPercent: Number(editProgress) || 0
      });
      toast.success(`${editingJig.jigName}의 블럭 정보 및 시작~완료 캘린더 일정이 갱신되었습니다.`);
      setEditingJig(null);
      await loadData();
    } catch (err) {
      toast.error('지그 정보 수정 중 오류가 발생했습니다.');
    }
  };

  const handleAppendDelayLog = async (targetJig?: FactoryJig) => {
    if (!profile) return;
    const jig = targetJig || jigs.find(j => j.id === delayTargetJigId) || jigs[0];
    if (!jig) return;
    if (!delayReasonInput.trim()) {
      toast.error('공정 지연의 크리티컬 사유를 입력해주세요.');
      return;
    }

    const stat = blockStatsList.find(s => s.jigId === jig.id);
    const delayDays = stat && stat.remainingDays < 0 ? Math.abs(stat.remainingDays) : 0;
    const existingCount = delayLogs.filter(l => l.jigId === jig.id).length;

    setIsSavingDelay(true);
    try {
      await addDelayLog(
        {
          jigId: jig.id,
          jigName: jig.jigName,
          blockName: jig.blockName,
          category: delayCategory,
          severity: delaySeverity,
          reason: delayReasonInput.trim(),
          actionPlan: delayActionInput.trim() || undefined,
          delayDays,
          progressAtTime: jig.currentProgress ?? jig.progressPercent ?? 0,
          recordedByUid: profile.uid,
          recordedByName: profile.displayName || '대표이사'
        },
        existingCount
      );
      toast.success(`[${jig.blockName}] 크리티컬 지연 사유가 누적 이력에 추가 기록되었습니다.`);
      setDelayReasonInput('');
      setDelayActionInput('');
      await loadData();
    } catch (err) {
      toast.error('지연 사유 기록 저장 중 오류가 발생했습니다.');
    } finally {
      setIsSavingDelay(false);
    }
  };

  const handleResolveDelay = async (logId: string) => {
    try {
      await resolveDelayLog(logId, `${profile?.displayName || '대표이사'} 조치 확인`);
      toast.success('조치 완료로 표시되었습니다. (누적 이력은 계속 보존됩니다)');
      await loadData();
    } catch (err) {
      toast.error('상태 업데이트 실패');
    }
  };

  const handleReopenDelay = async (logId: string) => {
    try {
      await reopenDelayLog(logId);
      toast.info('미조치 상태로 되돌렸습니다.');
      await loadData();
    } catch (err) {
      toast.error('상태 변경 실패');
    }
  };

  const handleDeleteDelay = async (log: BlockDelayLog) => {
    if (!window.confirm(`[${log.blockName}] 지연 기록을 정말 삭제하시겠습니까?`)) return;
    try {
      const remainingForJig = delayLogs.filter(l => l.jigId === log.jigId && l.id !== log.id);
      await deleteDelayLog(log.id, log.jigId, remainingForJig);
      toast.success('지연 기록이 삭제되었습니다.');
      await loadData();
    } catch (err) {
      toast.error('지연 기록 삭제 실패');
    }
  };

  // Pure HTML5 2D Canvas A3 Landscape PDF Export (works from ANY tab, zero html2canvas / oklch errors)
  const handleExportA3PDF = async () => {
    if (isExportingPdf) return;
    setIsExportingPdf(true);
    try {
      toast.loading('A3 가로 규격 공식 감리 보고서 PDF(2페이지)를 생성 중입니다...', { id: 'export-a3' });
      const res = await exportFactoryA3ReportPDF({
        selectedDate,
        selectedSlot,
        jigs,
        records: effectiveRecords,
        summaries: effectiveDwellSummaries,
        delayLogs,
        calibration,
        selectedWorkerUid
      });
      toast.dismiss('export-a3');
      toast.success(`A3 가로 보고서(${res.pageCount}페이지)가 생성되었습니다.`);
    } catch (err) {
      console.error('A3 PDF export failed:', err);
      toast.dismiss('export-a3');
      toast.error(
        `A3 보고서 PDF 생성에 실패했습니다.${err instanceof Error && err.message ? ` (${err.message})` : ''}`
      );
    } finally {
      setIsExportingPdf(false);
    }
  };

  // Combine dwell summaries with optional checklist-assigned workers lacking GPS records yet
  const dwellTableBaseList = useMemo(() => {
    const base: WorkerDwellSummary[] = [...effectiveDwellSummaries];
    if (includeAssignedWithoutGps) {
      const existingUids = new Set(base.map(s => s.workerUid));
      assignedJigByWorkerUid.forEach((assigned, uid) => {
        if (existingUids.has(uid)) return;
        const w = mergedRosterWorkers.find(m => m.uid === uid);
        base.push({
          id: `${uid}_${selectedDate}_pending`,
          date: selectedDate,
          workerUid: uid,
          workerName: w?.displayName || '이름없음',
          employeeId: w?.employeeId || '',
          teamName: w?.teamName || '미지정팀',
          jobRole: w?.jobRole || '작업자',
          assignedJigId: assigned.jigId,
          assignedBlockName: assigned.blockName,
          totalShiftMinutes: 0,
          workBlockDwellMinutes: 0,
          restAreaMinutes: 0,
          awayMinutes: 0,
          complianceRate: 0,
          dwellDetails: [],
          slotRecords: [],
          verdict: 'CRITICAL_AWAY',
          updatedAt: ''
        });
      });
    }
    return base;
  }, [effectiveDwellSummaries, includeAssignedWithoutGps, assignedJigByWorkerUid, mergedRosterWorkers, selectedDate]);

  // Filtered & sorted workers list
  const filteredSummaries = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = dwellTableBaseList.filter(s => {
      const matchSearch =
        !q ||
        String(s.workerName || '').toLowerCase().includes(q) ||
        String(s.employeeId || '').toLowerCase().includes(q) ||
        String(s.assignedBlockName || '').toLowerCase().includes(q) ||
        String(s.teamName || '').toLowerCase().includes(q);

      const matchTeam =
        selectedTeamFilter === 'ALL' ||
        String(s.teamName || '').includes(selectedTeamFilter);

      const matchVerdict =
        dwellVerdictFilter === 'ALL' ||
        s.verdict === dwellVerdictFilter;

      return matchSearch && matchTeam && matchVerdict;
    });

    return list.sort((a, b) => {
      switch (dwellSortBy) {
        case 'COMPLIANCE_DESC':
          return (b.complianceRate || 0) - (a.complianceRate || 0);
        case 'DWELL_DESC':
          return (b.workBlockDwellMinutes || 0) - (a.workBlockDwellMinutes || 0);
        case 'AWAY_DESC':
          return (b.awayMinutes || 0) - (a.awayMinutes || 0);
        case 'NAME_ASC':
          return String(a.workerName || '').localeCompare(String(b.workerName || ''), 'ko');
        case 'COMPLIANCE_ASC':
        default:
          return (a.complianceRate || 0) - (b.complianceRate || 0);
      }
    });
  }, [dwellTableBaseList, searchQuery, selectedTeamFilter, dwellVerdictFilter, dwellSortBy]);

  // Overall KPI statistics
  const kpis = useMemo(() => {
    const totalWorkers = effectiveDwellSummaries.length;
    if (totalWorkers === 0) {
      return { totalWorkers: 0, avgCompliance: 0, awayCount: 0, activeBlocks: 0 };
    }

    const avgCompliance = Math.round(
      effectiveDwellSummaries.reduce((acc, cur) => acc + cur.complianceRate, 0) / totalWorkers
    );
    const awayCount = effectiveDwellSummaries.filter(s => s.verdict === 'WARNING' || s.verdict === 'CRITICAL_AWAY').length;
    const activeBlocks = new Set(effectiveDwellSummaries.map(s => s.assignedBlockName)).size;

    return { totalWorkers, avgCompliance, awayCount, activeBlocks };
  }, [effectiveDwellSummaries]);

  // Unique teams list
  const uniqueTeams = useMemo(() => {
    const set = new Set<string>();
    effectiveDwellSummaries.forEach(s => {
      if (s.teamName) set.add(s.teamName);
    });
    return Array.from(set);
  }, [effectiveDwellSummaries]);

  const filteredDelayLogs = useMemo(() => {
    return delayLogs.filter(l => delayFilterJigId === 'ALL' || l.jigId === delayFilterJigId);
  }, [delayLogs, delayFilterJigId]);

  const activeTabMeta = useMemo(() => {
    switch (workspaceTab) {
      case 'CHECKLIST':
        return {
          breadcrumb: '블럭별 투입 체크리스트',
          badge: '투입 인원 관리',
          title: '블럭별 투입 인원 넣기 / 빼기 체크리스트',
          description: '선택한 날짜 기준으로 각 정반·블럭에 투입되는 작업자를 체크박스 형태로 빠르게 추가·제외합니다.'
        };
      case 'DWELL_LOG':
        return {
          breadcrumb: '체류시간 감리 집계',
          badge: '공정 감리 집계',
          title: '누가 어디 블록에 몇 시간 몇 분 동안 체류했는가',
          description: '작업자별 배정 블럭 체류 시간, 휴게실 체류, 자리비움 시간 및 8개 슬롯 이동 이력을 일괄 정산합니다.'
        };
      case 'INDIVIDUAL':
        return {
          breadcrumb: '작업자 개인별 상세 기록',
          badge: '개인별 기록 조회',
          title: '작업자 1인 집중 체류 · 이동 경로 상세 기록',
          description: '개별 작업자의 일일 8타임슬롯 체류 내역과 최근 이력을 확인하고 배정 블럭을 즉시 조정합니다.'
        };
      case 'SCHEDULE':
        return {
          breadcrumb: '블럭별 계획기간 · 공수 통계',
          badge: '공정 일정 · 공수 통계',
          title: '블럭별 계획기간(시작~마감일) 및 투입 인원·공수 통계',
          description: '블럭별 공정 시작~마감일, 목표 소요일수, 누적 투입 인원, 일평균 투입 및 총 공수를 관리합니다.'
        };
      case 'DELAY':
        return {
          breadcrumb: '공정 지연 크리티컬 기록지',
          badge: '대표이사 전용 비공개',
          title: '공정 지연 크리티컬 사유 연속 누적 기록지',
          description: '블럭 공정 지연의 핵심 원인과 후속 만회 대책을 시계열 누적 이력으로 기록·추적합니다.'
        };
      case 'GPS_SETUP':
        return {
          breadcrumb: '동서남북 GPS 기준 · 좌표 산출',
          badge: 'GPS 좌표 캘리브레이션',
          title: '7공장 동·서·남·북 GPS 기준점 등록 및 정반 블럭 좌표 자동 산출',
          description: '공장 외곽 동서남북 GPS 기준점과 실측 규격을 등록해 정반 위 블럭 GPS 중심 좌표를 자동 산출합니다.'
        };
      case 'BLUEPRINT':
      default:
        return {
          breadcrumb: '블럭체류현황 · A3 도면',
          badge: 'A3 가로 규격 관제망',
          title: '중형선 7공장 블럭별 작업자 체류 및 공정 감리 (블럭체류현황)',
          description: '2시간 주기(8개 체크포인트) 체류 집중도, A3 공장 도면 위 실시간 인원 분포 및 마우스 드래그 블럭 배치를 관제합니다.'
        };
    }
  }, [workspaceTab]);

  const gpsCornerCount = useMemo(() => {
    if (!calibration) return 0;
    return (['east', 'west', 'south', 'north'] as const).filter(dir => Boolean(calibration[dir])).length;
  }, [calibration]);

  const unresolvedDelayCount = useMemo(() => {
    return delayLogs.filter(l => !l.resolved).length;
  }, [delayLogs]);

  if (!isCEO) {
    return (
      <PCAdminLayout title="접근 권한 제한">
        <div className="max-w-md mx-auto mt-20 bg-card border border-border rounded-[2rem] p-10 text-center space-y-4 shadow-xl">
          <Lock className="w-12 h-12 text-rose-500 mx-auto" />
          <h2 className="text-xl font-black">대표이사 전용 비공개 관제</h2>
          <p className="text-xs text-muted-foreground font-bold leading-relaxed">
            중형선 7공장 공장내부도 체류 관제 및 공정 지연 크리티컬 사유 기록은 대표이사만 열람·관리할 수 있습니다.
          </p>
          <Button onClick={() => navigate('/admin/pc-dashboard')} className="w-full rounded-xl font-black">
            대시보드로 돌아가기
          </Button>
        </div>
      </PCAdminLayout>
    );
  }

  return (
    <PCAdminLayout title={`7공장 관제 · ${activeTabMeta.breadcrumb}`}>
      <div className="max-w-[1700px] mx-auto space-y-6 text-foreground pb-20">
        
        {/* Top Header Banner */}
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-6 bg-card border border-border p-6 sm:p-7 rounded-[2rem] shadow-sm">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="px-3 py-1 rounded-full text-xs font-black uppercase tracking-wider bg-blue-500/10 text-blue-500 border border-blue-500/20">
                {activeTabMeta.badge}
              </span>
              <span className="text-xs font-bold text-muted-foreground flex items-center gap-1.5">
                <Clock className="w-3.5 h-3.5 text-blue-400" />
                2시간 주기 8슬롯 감리
              </span>
            </div>
            <h1 className="text-xl sm:text-2xl font-black tracking-tight text-foreground">
              {activeTabMeta.title}
            </h1>
            <p className="text-xs sm:text-sm text-muted-foreground font-medium">
              {activeTabMeta.description}
            </p>
          </div>

          {/* Action Toolbar */}
          <div className="flex flex-wrap items-center gap-3 shrink-0">
            {/* Date Selector */}
            <div className="flex items-center gap-2 bg-muted/60 p-2 px-3 rounded-2xl border border-border">
              <CalendarIcon className="w-4 h-4 text-muted-foreground" />
              <input
                type="date"
                value={selectedDate}
                onChange={(e) => setSelectedDate(e.target.value)}
                className="bg-transparent text-sm font-black text-foreground outline-none cursor-pointer"
              />
            </div>

            {/* Mobile View Switcher */}
            <Button
              variant="outline"
              onClick={() => navigate('/factory-dwell')}
              className="font-black text-xs h-11 px-4 rounded-2xl gap-2 border-border hover:bg-muted cursor-pointer whitespace-nowrap shrink-0"
            >
              <Smartphone className="w-4 h-4 text-cyan-400" />
              모바일 현장 관제
            </Button>

            {/* Test Simulation Seed Button */}
            <Button
              onClick={handleSeedData}
              disabled={isSeeding}
              className="bg-indigo-600 hover:bg-indigo-700 text-white font-black text-xs h-11 px-4 rounded-2xl gap-2 shadow-lg shadow-indigo-600/20 cursor-pointer whitespace-nowrap shrink-0"
            >
              <Sparkles className="w-4 h-4" />
              모의 데이터 생성 (12명 8회)
            </Button>

            {/* A3 Landscape PDF Export */}
            <Button
              variant="outline"
              disabled={isExportingPdf}
              onClick={handleExportA3PDF}
              className="font-black text-xs h-11 px-4 rounded-2xl gap-2 border-border hover:bg-muted cursor-pointer whitespace-nowrap shrink-0"
            >
              <Download className="w-4 h-4 text-emerald-500" />
              {isExportingPdf ? 'A3 보고서 생성 중...' : 'A3 가로 보고서 PDF'}
            </Button>

            {/* Print Directly */}
            <Button
              variant="outline"
              onClick={() => window.print()}
              className="font-black text-xs h-11 px-4 rounded-2xl gap-2 border-border hover:bg-muted cursor-pointer whitespace-nowrap shrink-0"
            >
              <Printer className="w-4 h-4" />
              인쇄
            </Button>

            {/* Visual Drag-and-Drop Block Creator & Layout Mode Button */}
            <Button
              variant={isEditingLayout ? 'default' : 'outline'}
              onClick={handleEnterBlueprintDragMode}
              className={`font-black text-xs h-11 px-4 rounded-2xl gap-2 cursor-pointer whitespace-nowrap shrink-0 ${
                isEditingLayout
                  ? 'bg-amber-400 hover:bg-amber-500 text-slate-950 border-amber-300 shadow-lg shadow-amber-500/20'
                  : 'border-border hover:bg-muted'
              }`}
            >
              <Move className={`w-4 h-4 ${isEditingLayout ? 'text-slate-950' : 'text-amber-400'}`} />
              <span>{isEditingLayout ? '마우스 위치 편집 중' : '블럭 생성 · 마우스 배치'}</span>
            </Button>
          </div>
        </div>

        {/* KPI Summary Cards */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 sm:gap-6">
          <div className="bg-card border border-border p-5 sm:p-6 rounded-2xl flex items-center gap-4">
            <div className="w-12 h-12 rounded-xl bg-blue-500/10 text-blue-500 flex items-center justify-center shrink-0">
              <Users className="w-6 h-6" />
            </div>
            <div className="min-w-0">
              <p className="text-[11px] font-bold text-muted-foreground uppercase tracking-wider">모니터링 총원</p>
              <p className="text-2xl sm:text-3xl font-black font-mono tabular-nums text-foreground mt-0.5">{kpis.totalWorkers}<span className="text-sm font-bold text-muted-foreground ml-1">명</span></p>
            </div>
          </div>

          <div className="bg-card border border-border p-5 sm:p-6 rounded-2xl flex items-center gap-4">
            <div className="w-12 h-12 rounded-xl bg-emerald-500/10 text-emerald-500 flex items-center justify-center shrink-0">
              <CheckCircle2 className="w-6 h-6" />
            </div>
            <div className="min-w-0">
              <p className="text-[11px] font-bold text-muted-foreground uppercase tracking-wider">블럭 체류 준수율</p>
              <p className="text-2xl sm:text-3xl font-black font-mono tabular-nums text-emerald-400 mt-0.5">{kpis.avgCompliance}%</p>
            </div>
          </div>

          <div className="bg-card border border-border p-5 sm:p-6 rounded-2xl flex items-center gap-4">
            <div className="w-12 h-12 rounded-xl bg-rose-500/10 text-rose-500 flex items-center justify-center shrink-0">
              <ShieldAlert className="w-6 h-6" />
            </div>
            <div className="min-w-0">
              <p className="text-[11px] font-bold text-muted-foreground uppercase tracking-wider">자리비움 / 주의자</p>
              <p className="text-2xl sm:text-3xl font-black font-mono tabular-nums text-rose-500 mt-0.5">{kpis.awayCount}<span className="text-sm font-bold text-muted-foreground ml-1">명</span></p>
            </div>
          </div>

          <div className="bg-card border border-border p-5 sm:p-6 rounded-2xl flex items-center gap-4">
            <div className="w-12 h-12 rounded-xl bg-orange-500/10 text-orange-400 flex items-center justify-center shrink-0">
              <Layers className="w-6 h-6" />
            </div>
            <div className="min-w-0">
              <p className="text-[11px] font-bold text-muted-foreground uppercase tracking-wider truncate">
                {activeTwoHourWindow.shortLabel} 최다 집중 구역
              </p>
              {activeWindowHeatmap.topZone ? (
                <p className="text-base sm:text-lg font-black text-foreground mt-0.5 truncate">
                  {activeWindowHeatmap.topZone.zoneName} · {activeWindowHeatmap.topZone.subLabel}
                  <span className="block text-xs font-mono tabular-nums text-orange-400">
                    {formatMinutesToKorean(activeWindowHeatmap.topZone.totalMinutes)} ({activeWindowHeatmap.topZone.workerCount}명)
                  </span>
                </p>
              ) : (
                <p className="text-2xl sm:text-3xl font-black font-mono tabular-nums text-foreground mt-0.5">
                  {kpis.activeBlocks}<span className="text-sm font-bold text-muted-foreground ml-1">개 가동</span>
                </p>
              )}
            </div>
          </div>
        </div>

        {/* 7공장 기능별 소메뉴 내비게이션 (역할별 분리) */}
        <div className="bg-card border border-border p-3 sm:p-4 rounded-2xl space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-2 border-b border-border/60">
            <div className="flex items-center gap-2 text-xs font-black text-foreground">
              <Layers className="w-4 h-4 text-blue-500" />
              <span>7공장 세부 관제 소메뉴</span>
              <span className="text-[11px] font-bold text-muted-foreground">
                · 메뉴를 선택하면 해당 업무 화면만 깔끔하게 표시됩니다.
              </span>
            </div>
            <span className="text-xs font-bold text-muted-foreground shrink-0">
              기준일자 <strong className="font-mono tabular-nums text-foreground">{selectedDate}</strong>
            </span>
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-12 gap-3">
            {/* Group 1: 현장 체류 · 인원 관제 */}
            <div className="xl:col-span-7 bg-muted/30 border border-border/70 rounded-xl p-2 space-y-1.5">
              <p className="text-[10px] font-black uppercase tracking-wider text-muted-foreground px-1.5">
                현장 체류 · 투입 인원 관제
              </p>
              <div className="flex flex-wrap gap-1.5">
                {([
                  { id: 'BLUEPRINT', label: '블럭체류현황 · A3 도면', icon: Layers },
                  { id: 'CHECKLIST', label: `투입 체크리스트 (${assignedJigByWorkerUid.size}명)`, icon: CheckSquare },
                  { id: 'DWELL_LOG', label: `체류시간 감리 집계 (${filteredSummaries.length}명)`, icon: FileSpreadsheet },
                  { id: 'INDIVIDUAL', label: `개인별 상세 기록 (${inspectableWorkers.length}명)`, icon: UserCheck },
                ] as const).map(item => {
                  const Icon = item.icon;
                  const active = workspaceTab === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setWorkspaceTab(item.id)}
                      className={`px-3 py-2 rounded-lg text-xs font-black flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                        active
                          ? isLight
                            ? 'bg-blue-600 text-white shadow-sm'
                            : 'bg-blue-500 text-slate-950 shadow-sm'
                          : 'bg-card/80 text-muted-foreground hover:text-foreground hover:bg-muted border border-border/60'
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5 shrink-0" />
                      <span>{item.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Group 2: 공정 · 지연 · GPS 설정 */}
            <div className="xl:col-span-5 bg-muted/30 border border-border/70 rounded-xl p-2 space-y-1.5">
              <p className="text-[10px] font-black uppercase tracking-wider text-muted-foreground px-1.5">
                공정 계획 · 지연 · GPS 설정
              </p>
              <div className="flex flex-wrap gap-1.5">
                {([
                  { id: 'SCHEDULE', label: `계획기간 · 공수 (${jigs.length}개)`, icon: CalendarDays },
                  {
                    id: 'DELAY',
                    label: unresolvedDelayCount > 0 ? `공정 지연 기록지 (${unresolvedDelayCount}건 미조치)` : `공정 지연 기록지 (${delayLogs.length}건)`,
                    icon: ShieldAlert
                  },
                  { id: 'GPS_SETUP', label: `동서남북 GPS 기준 (${gpsCornerCount}/4)`, icon: Compass },
                ] as const).map(item => {
                  const Icon = item.icon;
                  const active = workspaceTab === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setWorkspaceTab(item.id)}
                      className={`px-3 py-2 rounded-lg text-xs font-black flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                        active
                          ? isLight
                            ? 'bg-blue-600 text-white shadow-sm'
                            : 'bg-blue-500 text-slate-950 shadow-sm'
                          : 'bg-card/80 text-muted-foreground hover:text-foreground hover:bg-muted border border-border/60'
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5 shrink-0" />
                      <span>{item.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </div>

        {/* Sub-Menu 2: Block-by-Block Daily Checklist */}
        {workspaceTab === 'CHECKLIST' && (
          <FactorySectionErrorBoundary sectionKey={`CHECKLIST_${selectedDate}`}>
            <FactoryBlockAssignmentPanel
              selectedDate={selectedDate}
              jigs={jigs}
              assignments={assignments}
              rosterWorkers={mergedRosterWorkers}
              records={effectiveRecords}
              selectedJigId={checklistJigId}
              onSelectJigId={setChecklistJigId}
              onToggleWorker={handleToggleBlockWorker}
              onClearBlock={handleClearBlockAssignment}
              onCopyPreviousDay={handleCopyPreviousAssignments}
              onInspectWorker={handleInspectWorker}
              isSaving={isSavingAssignment}
              isCopying={isCopyingPrevious}
              isLight={isLight}
            />
          </FactorySectionErrorBoundary>
        )}

        {/* Sub-Menu 4: Individual Worker Dossier */}
        {workspaceTab === 'INDIVIDUAL' && (
          <FactorySectionErrorBoundary sectionKey={`INDIVIDUAL_${selectedDate}_${selectedWorkerUid || 'none'}`}>
            <FactoryWorkerDetailPanel
              selectedDate={selectedDate}
              onChangeDate={setSelectedDate}
              selectedWorkerUid={selectedWorkerUid}
              onSelectWorker={setSelectedWorkerUid}
              workers={inspectableWorkers}
              jigs={jigs}
              records={effectiveRecords}
              onAssignWorkerToJig={(jig, w) => handleToggleBlockWorker(jig, w, true)}
              onRemoveWorkerFromAssignment={handleRemoveWorkerFromAssignment}
              onViewOnBlueprint={(uid) => {
                setSelectedWorkerUid(uid);
                setWorkspaceTab('BLUEPRINT');
                setTimeout(() => {
                  blueprintSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                }, 120);
              }}
              onClose={() => setWorkspaceTab('BLUEPRINT')}
              isLight={isLight}
            />
          </FactorySectionErrorBoundary>
        )}

        {/* Sub-Menu 1: Blueprint & 2-Hour Heatmap */}
        {workspaceTab === 'BLUEPRINT' && (
          <>
        {/* 2-Hour Interval Workforce Concentration Matrix */}
        <div className="bg-card border border-border p-4 sm:p-5 rounded-2xl space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-border/60 pb-3">
            <div className="flex items-center gap-2">
              <Clock className="w-4 h-4 text-orange-400" />
              <span className="text-xs font-black tracking-wider text-foreground">
                2시간 단위 시간대별 인력 집중도 &amp; 히트맵 연동
              </span>
            </div>
            <span className="text-[11px] font-bold text-muted-foreground">
              시간대 블록 또는 세부 체크포인트를 선택하면 하단 A3 공장도면 히트맵이 즉시 전환됩니다.
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {twoHourWindowMetrics.map(({ window: w, heatmap: wh }) => {
              const isWindowActive = activeTwoHourWindow.id === w.id;
              const topColors = wh.topZone ? getHeatmapColors(wh.topZone.level) : null;
              return (
                <button
                  key={w.id}
                  type="button"
                  onClick={() => setSelectedSlot(w.slots[0])}
                  className={`text-left p-3.5 rounded-xl border transition-all cursor-pointer space-y-2 ${
                    isWindowActive
                      ? 'bg-orange-500/10 border-orange-500/60 ring-1 ring-orange-500/30'
                      : 'bg-muted/30 border-border hover:bg-muted/60'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className={`text-xs font-black font-mono tabular-nums ${isWindowActive ? 'text-orange-400' : 'text-foreground'}`}>
                      {w.label}
                    </span>
                    <span className="text-[11px] font-mono tabular-nums font-bold text-muted-foreground">
                      {wh.totalUniqueWorkers}명 · {formatMinutesToKorean(wh.totalDwellMinutes)}
                    </span>
                  </div>
                  {wh.topZone ? (
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-bold text-muted-foreground truncate">
                        최다: <strong className="text-foreground">{wh.topZone.zoneName} ({wh.topZone.subLabel})</strong>
                      </span>
                      <span className={`font-mono tabular-nums font-black shrink-0 ${topColors?.textClass || 'text-orange-400'}`}>
                        {wh.topZone.sharePercent}%
                      </span>
                    </div>
                  ) : (
                    <p className="text-[11px] text-muted-foreground">기록 대기 중</p>
                  )}
                  <div className="flex items-center justify-between text-[10px] font-mono tabular-nums text-muted-foreground pt-1 border-t border-border/50">
                    <span>체크포인트: {w.slots.join(' / ')}</span>
                    {wh.nonWorkDwellMinutes > 0 && (
                      <span className="text-amber-400 font-bold">비작업 {formatMinutesToKorean(wh.nonWorkDwellMinutes)}</span>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* 2-Hour Time Slot Navigation Pills */}
        <div className="bg-card border border-border p-4 sm:p-5 rounded-[2rem] shadow-sm space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-border/60 pb-3">
            <div className="flex items-center gap-2">
              <Clock className="w-4 h-4 text-blue-500" />
              <span className="text-xs font-black uppercase tracking-wider text-foreground">
                2시간 주기 타임슬롯 선택 (현장 작업 및 휴게 체크포인트)
              </span>
            </div>
            <span className="text-[11px] font-bold text-muted-foreground">
              선택한 시간대의 공장 내 작업자 위치가 A3 도면상에 즉시 표시됩니다.
            </span>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2.5">
            {TRACKING_TIME_SLOTS.map((slot, idx) => {
              const isSelected = selectedSlot === slot;
              const slotWorkers = effectiveRecords.filter(r => r.slot === slot);
              const awayCount = slotWorkers.filter(r => r.status === 'AWAY').length;

              const slotDescriptions: Record<string, string> = {
                '08:20': '1차: 작업 개시 안착',
                '09:45': '2차: 오전 휴게 직전',
                '10:15': '3차: 오전 휴게 후 재착수',
                '11:45': '4차: 점심시간 직전',
                '13:10': '5차: 오후 조업 안착',
                '14:45': '6차: 오후 휴게 직전',
                '15:15': '7차: 오후 휴게 후 재착수',
                '17:45': '8차: 정규 종료 및 잔업'
              };

              return (
                <button
                  key={slot}
                  onClick={() => setSelectedSlot(slot)}
                  className={`p-3 rounded-2xl flex flex-col items-center justify-center transition-all cursor-pointer border ${
                    isSelected
                      ? 'bg-blue-600 text-white border-blue-500 shadow-lg shadow-blue-600/30 ring-2 ring-blue-500/30'
                      : 'bg-muted/40 hover:bg-muted text-foreground border-border hover:border-border/80'
                  }`}
                >
                  <span className="text-base font-black font-mono tracking-tight">{slot}</span>
                  <span className={`text-[10px] font-extrabold mt-0.5 ${isSelected ? 'text-blue-100' : 'text-muted-foreground'}`}>
                    {slotDescriptions[slot].split(':')[1]}
                  </span>
                  <div className="mt-1 flex items-center gap-1">
                    <span className={`text-[9px] font-bold px-1.5 py-0.2 rounded-full ${isSelected ? 'bg-white/20 text-white' : 'bg-card text-muted-foreground'}`}>
                      {slotWorkers.length}명 감지
                    </span>
                      {awayCount > 0 && (
                        <span className="text-[9px] font-black px-1 py-0.2 rounded bg-rose-500 text-white">
                          {awayCount}탈
                        </span>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Printable / Viewable A3 Factory Blueprint Map Area */}
          <div ref={blueprintSectionRef} className="scroll-mt-6">
            <div ref={printRef} className="space-y-4 factory-print-surface">
              <FactoryBlueprintMap
                jigs={jigs}
                records={effectiveRecords}
                delayLogs={delayLogs}
                calibration={calibration}
                selectedSlot={selectedSlot}
                onSelectSlot={setSelectedSlot}
                selectedWorkerUid={selectedWorkerUid}
                onSelectWorker={setSelectedWorkerUid}
                onSelectJig={(jig) => {
                  setSelectedJig(jig);
                  handleOpenEditJig(jig);
                }}
                selectedJigId={selectedJig?.id}
                allowLayoutEdit={true}
                isLayoutEditMode={isEditingLayout}
                onToggleLayoutEditMode={setIsEditingLayout}
                onSaveLayout={handleSaveBlueprintLayout}
              />
            </div>
          </div>

        {/* Selected Worker History Ribbon (if worker is clicked) */}
        {selectedWorkerUid && (
          <div className="bg-card border border-blue-500/40 p-6 rounded-[2rem] shadow-lg space-y-4 animate-in fade-in duration-200">
            {(() => {
              const summary = effectiveDwellSummaries.find(s => s.workerUid === selectedWorkerUid);
              const workerRecords = effectiveRecords.filter(r => r.workerUid === selectedWorkerUid).sort((a,b) => a.slotIndex - b.slotIndex);
              if (!summary) return null;

              return (
                <div className="space-y-4">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-border pb-4">
                    <div className="flex items-center gap-4">
                      <div className="w-12 h-12 rounded-2xl bg-blue-600 text-white flex items-center justify-center font-black text-xl">
                        {String(summary.workerName || '?').slice(0, 1)}
                      </div>
                      <div>
                        <div className="flex items-center gap-2">
                          <h3 className="text-lg font-black text-foreground">{summary.workerName} ({summary.employeeId})</h3>
                          <span className="text-xs px-2.5 py-0.5 rounded-full font-bold bg-muted text-muted-foreground">
                            {summary.teamName} • {summary.jobRole}
                          </span>
                        </div>
                        <p className="text-xs text-muted-foreground mt-0.5">
                          배정 블럭: <strong className="text-blue-500">{summary.assignedBlockName}</strong> | 공정 체류 준수율: <strong className={summary.complianceRate >= 80 ? 'text-emerald-500' : 'text-rose-500'}>{summary.complianceRate}%</strong>
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 self-start sm:self-center">
                      <Button
                        type="button"
                        onClick={() => handleInspectWorker(summary.workerUid)}
                        className="rounded-xl text-xs font-black gap-1.5 cursor-pointer"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        <span>개인별 전체 기록 / 7일 이력 보기</span>
                      </Button>
                      <Button
                        variant="outline"
                        onClick={() => setSelectedWorkerUid(null)}
                        className="rounded-xl text-xs font-bold cursor-pointer"
                      >
                        전체 작업자 보기로 복귀
                      </Button>
                    </div>
                  </div>

                  {/* 8-Slot Timeline History */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-3">
                    {TRACKING_TIME_SLOTS.map((slot, idx) => {
                      const rec = workerRecords.find(r => r.slot === slot);
                      const isNormal = rec?.status === 'NORMAL';
                      const isResting = rec?.status === 'RESTING';

                      return (
                        <div
                          key={slot}
                          className={`p-3 rounded-2xl border flex flex-col justify-between ${
                            !rec 
                              ? 'bg-muted/20 border-border opacity-50' 
                              : isNormal
                              ? 'bg-emerald-500/10 border-emerald-500/30'
                              : isResting
                              ? 'bg-amber-500/10 border-amber-500/30'
                              : 'bg-rose-500/10 border-rose-500/30'
                          }`}
                        >
                          <div>
                            <span className="text-[10px] font-black text-muted-foreground block font-mono">{idx + 1}차 • {slot}</span>
                            <p className="text-xs font-black text-foreground mt-1 break-keep">
                              {rec ? rec.locationLabel : '신호 미수신'}
                            </p>
                          </div>
                          <div className="mt-2 pt-2 border-t border-border/40 flex items-center justify-between text-[10px] font-bold">
                            <span className={!rec ? 'text-muted-foreground' : isNormal ? 'text-emerald-400' : isResting ? 'text-amber-400' : 'text-rose-400'}>
                              {!rec ? '미수신' : isNormal ? '정상 체류' : isResting ? '휴게' : '자리비움'}
                            </span>
                            <span className="text-muted-foreground font-mono">
                              {rec ? `${rec.stayMinutesInSlot}분` : '-'}
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })()}
          </div>
        )}

          </>
        )}

        {/* Sub-Menu 5: Block Schedule & Manpower Stats */}
        {workspaceTab === 'SCHEDULE' && (
          <div className="bg-card border border-border rounded-[2.5rem] shadow-sm p-6 sm:p-8 space-y-6">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-border pb-4">
            <div>
              <div className="flex items-center gap-2 mb-1">
                <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider bg-amber-500/10 text-amber-500 border border-amber-500/20">
                  공정 일정 캘린더 & 투입 인원 집계
                </span>
                <span className="text-xs font-bold text-muted-foreground">
                  총 {jigs.length}개 지그/블럭 공정 현황
                </span>
              </div>
              <h3 className="text-xl font-black text-foreground flex items-center gap-2">
                <CalendarDays className="w-5 h-5 text-amber-500" />
                블럭별 계획기간(시작~마감일) 및 투입 인원·공수 통계
              </h3>
              <p className="text-xs text-muted-foreground mt-0.5 font-medium">
                블럭 설정에서 캘린더 시작일과 종료일을 지정하면 <strong>소요 기간(예: 10일)</strong>, 체크리스트 배정인원, 선택일 기준 GPS 감지 인원과 공수가 자동 산출됩니다.
              </p>
            </div>
            <Button
              type="button"
              variant="outline"
              onClick={async () => {
                try {
                  await exportBlockScheduleExcel(selectedDate, blockStatsList, assignedCountByJig);
                  toast.success('블럭 계획기간 및 공수 통계 엑셀이 생성되었습니다.');
                } catch {
                  toast.error('엑셀 내보내기에 실패했습니다.');
                }
              }}
              className="rounded-xl text-xs font-black gap-1.5 border-border cursor-pointer whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5 text-emerald-500" />
              <span>엑셀 내보내기</span>
            </Button>
          </div>

          {/* Block Stats Cards Grid */}
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-5 gap-4">
            {blockStatsList.map(stat => {
              const jigDelays = delayLogs.filter(l => l.jigId === stat.jigId);
              const latestReason = jigDelays[0]?.reason || jigs.find(j => j.id === stat.jigId)?.latestDelayReason;

              return (
              <div
                key={stat.jigId}
                onClick={() => {
                  const jig = jigs.find(j => j.id === stat.jigId);
                  if (jig) handleOpenEditJig(jig);
                }}
                className="bg-muted/30 border border-border p-5 rounded-3xl space-y-3 hover:border-amber-500/50 hover:bg-card transition-all cursor-pointer group"
              >
                <div className="flex items-center justify-between border-b border-border/60 pb-2.5">
                  <div>
                    <span className="text-[10px] font-black text-amber-500 block uppercase">{stat.jigName}</span>
                    <h4 className="text-base font-black text-foreground group-hover:text-amber-500 transition-colors">{stat.blockName}</h4>
                  </div>
                  <span className={`text-[10px] font-black px-2 py-0.5 rounded-full ${
                    stat.statusVerdict === 'COMPLETED'
                      ? 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/20'
                      : stat.statusVerdict === 'CRITICAL_DELAY'
                      ? 'bg-rose-500/10 text-rose-500 border border-rose-500/30'
                      : stat.statusVerdict === 'BEHIND_SCHEDULE'
                      ? 'bg-amber-500/10 text-amber-400 border border-amber-500/20'
                      : 'bg-blue-500/10 text-blue-400 border border-blue-500/20'
                  }`}>
                    {stat.statusVerdict === 'COMPLETED' ? '완료' : stat.statusVerdict === 'CRITICAL_DELAY' ? '지연 경고' : stat.statusVerdict === 'BEHIND_SCHEDULE' ? '주의' : '정상 진행'}
                  </span>
                </div>

                {/* Latest Critical Delay Badge */}
                {(jigDelays.length > 0 || latestReason) && (
                  <div className="bg-rose-500/10 border border-rose-500/30 rounded-xl px-2.5 py-1.5 text-[11px] flex items-center gap-1.5 text-rose-400 font-bold">
                    <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">{latestReason || `지연 기록 ${jigDelays.length}건`}</span>
                  </div>
                )}

                {/* Schedule & Duration */}
                <div className="text-xs space-y-1">
                  <div className="flex items-center justify-between text-muted-foreground">
                    <span>공정 시작~마감:</span>
                    <strong className="text-foreground font-mono">{(stat.startDate || '').slice(5)} ~ {(stat.endDate || '').slice(5)}</strong>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-muted-foreground">목표 소요일수:</span>
                    <span className="font-black text-amber-400 font-mono">{stat.targetDays}일 소요 공정</span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-muted-foreground">D-Day 잔여:</span>
                    <span className={`font-mono font-bold ${stat.remainingDays < 0 ? 'text-rose-500' : 'text-emerald-400'}`}>
                      {stat.remainingDays < 0 ? `${Math.abs(stat.remainingDays)}일 지연` : stat.remainingDays === 0 ? 'D-Day 오늘마감' : `D-${stat.remainingDays}일 남음`}
                    </span>
                  </div>
                </div>

                {/* Deployed Workers Statistics */}
                <div className="pt-2 border-t border-border/40 grid grid-cols-3 gap-1.5 text-center text-xs">
                  <div className="bg-card p-2 rounded-xl border border-border">
                    <span className="text-[9.5px] text-muted-foreground block font-bold">체크 배정</span>
                    <strong className="text-cyan-400 text-xs font-black">{assignedCountByJig[stat.jigId] || 0}명</strong>
                  </div>
                  <div className="bg-card p-2 rounded-xl border border-border">
                    <span className="text-[9.5px] text-muted-foreground block font-bold">GPS 감지</span>
                    <strong className="text-blue-400 text-xs font-black">{stat.totalWorkersDeployed}명</strong>
                  </div>
                  <div className="bg-card p-2 rounded-xl border border-border">
                    <span className="text-[9.5px] text-muted-foreground block font-bold">일평균</span>
                    <strong className="text-emerald-400 text-xs font-black">{stat.avgDailyWorkers}명</strong>
                  </div>
                </div>

                {/* Total Man Hours */}
                <div className="flex items-center justify-between text-[11px] bg-card/60 px-3 py-2 rounded-xl border border-border">
                  <span className="text-muted-foreground font-bold">체류 공수 (선택일 기준):</span>
                  <span className="font-mono font-black text-foreground">{stat.totalManHours} 시간</span>
                </div>

                {/* Progress Bar */}
                <div className="space-y-1">
                  <div className="flex justify-between text-[10px] font-bold text-muted-foreground">
                    <span>공정 진행률</span>
                    <span>{stat.currentProgress}%</span>
                  </div>
                  <div className="w-full h-1.5 bg-muted rounded-full overflow-hidden">
                    <div
                      className={`h-full ${stat.currentProgress >= 100 ? 'bg-emerald-500' : stat.remainingDays < 0 ? 'bg-rose-500' : 'bg-amber-500'}`}
                      style={{ width: `${stat.currentProgress}%` }}
                    />
                  </div>
                </div>
              </div>
              );
            })}
          </div>
        </div>
        )}

        {/* Sub-Menu 7: 7공장 동·서·남·북 GPS 기준점 등록 및 정반 블럭 좌표 자동 산출 */}
        {workspaceTab === 'GPS_SETUP' && (
          <FactoryGpsCalibrationPanel
            jigs={jigs}
            calibration={calibration}
            userUid={profile?.uid}
            userName={profile?.displayName}
            onCalibrationSaved={(savedCal, updatedJigs) => {
              setCalibration(savedCal);
              setJigs(updatedJigs);
            }}
            onSelectJig={(jig) => handleOpenEditJig(jig)}
          />
        )}

        {/* Sub-Menu 6: 공정 지연 크리티컬 사유 연속 누적 기록지 (대표이사 전용 비공개) */}
        {workspaceTab === 'DELAY' && (
          <div className="bg-card border border-rose-500/30 rounded-[2.5rem] shadow-sm p-6 sm:p-8 space-y-6">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-border pb-4">
            <div>
              <div className="flex items-center gap-2 mb-1">
                <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider bg-rose-500/15 text-rose-400 border border-rose-500/30 flex items-center gap-1">
                  <Lock className="w-3 h-3" /> 대표이사 전용 비공개 (작업자 열람 차단)
                </span>
                <span className="text-xs font-bold text-muted-foreground">
                  누적 {delayLogs.length}건 기록됨
                </span>
              </div>
              <h3 className="text-xl font-black text-foreground flex items-center gap-2">
                <History className="w-5 h-5 text-rose-500" />
                공정 지연 크리티컬 사유 연속 누적 기록지
              </h3>
              <p className="text-xs text-muted-foreground mt-0.5 font-medium">
                공정이 지연될 때마다 크리티컬 원인과 만회 대책을 추가하면 기존 기록 위에 계속 이어져 누적 보존됩니다.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <select
                value={delayFilterJigId}
                onChange={(e) => setDelayFilterJigId(e.target.value)}
                className="px-3.5 py-2 bg-muted border border-border rounded-xl text-xs font-black text-foreground outline-none cursor-pointer"
              >
                <option value="ALL">전체 지그/블럭 ({delayLogs.length}건)</option>
                {jigs.map(j => (
                  <option key={j.id} value={j.id}>
                    {j.jigName} · {j.blockName} ({delayLogs.filter(l => l.jigId === j.id).length}건)
                  </option>
                ))}
              </select>
              <Button
                type="button"
                variant="outline"
                onClick={async () => {
                  try {
                    await exportDelayLogsExcel(filteredDelayLogs);
                    toast.success('공정 지연 기록지 엑셀이 생성되었습니다.');
                  } catch {
                    toast.error('엑셀 내보내기에 실패했습니다.');
                  }
                }}
                className="rounded-xl text-xs font-black gap-1.5 border-border cursor-pointer whitespace-nowrap shrink-0"
              >
                <Download className="w-3.5 h-3.5 text-emerald-500" />
                <span>엑셀</span>
              </Button>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            {/* Left: Append Form */}
            <div className="lg:col-span-5 bg-muted/30 border border-border rounded-3xl p-5 space-y-3.5">
              <h4 className="text-sm font-black text-foreground flex items-center gap-1.5">
                <Plus className="w-4 h-4 text-rose-500" />
                새 크리티컬 지연 사유 추가 기록
              </h4>

              <div className="grid grid-cols-2 gap-2.5 text-xs">
                <select
                  value={delayTargetJigId}
                  onChange={(e) => setDelayTargetJigId(e.target.value)}
                  className="px-3 py-2.5 bg-card border border-border rounded-xl font-black text-foreground outline-none"
                >
                  {jigs.map(j => (
                    <option key={j.id} value={j.id}>{j.jigName} · {j.blockName}</option>
                  ))}
                </select>

                <select
                  value={delayCategory}
                  onChange={(e) => setDelayCategory(e.target.value as DelayReasonCategory)}
                  className="px-3 py-2.5 bg-card border border-border rounded-xl font-bold text-foreground outline-none"
                >
                  {(Object.entries(DELAY_REASON_CATEGORIES) as [DelayReasonCategory, string][]).map(([k, label]) => (
                    <option key={k} value={k}>{label}</option>
                  ))}
                </select>
              </div>

              <div className="flex gap-2 text-xs">
                {(['CRITICAL', 'WARNING', 'INFO'] as const).map(sev => (
                  <button
                    key={sev}
                    type="button"
                    onClick={() => setDelaySeverity(sev)}
                    className={`flex-1 py-2 rounded-xl font-black border transition-all cursor-pointer ${
                      delaySeverity === sev
                        ? sev === 'CRITICAL'
                          ? 'bg-rose-600 text-white border-rose-500'
                          : sev === 'WARNING'
                          ? 'bg-amber-500 text-slate-950 border-amber-400'
                          : 'bg-blue-600 text-white border-blue-500'
                        : 'bg-card text-muted-foreground border-border'
                    }`}
                  >
                    {sev === 'CRITICAL' ? '🚨 크리티컬 지연' : sev === 'WARNING' ? '⚠️ 공정 주의' : '📝 특이 메모'}
                  </button>
                ))}
              </div>

              <textarea
                value={delayReasonInput}
                onChange={(e) => setDelayReasonInput(e.target.value)}
                rows={3}
                placeholder="왜 공정이 늦어지고 있는지 핵심 크리티컬 사유를 상세히 기록하세요..."
                className="w-full px-3.5 py-2.5 bg-card border border-border rounded-xl text-xs font-bold text-foreground outline-none focus:border-rose-500 resize-none"
              />

              <input
                type="text"
                value={delayActionInput}
                onChange={(e) => setDelayActionInput(e.target.value)}
                placeholder="만회 대책 / 후속 지시사항 (선택 입력)"
                className="w-full px-3.5 py-2.5 bg-card border border-border rounded-xl text-xs font-bold text-foreground outline-none focus:border-blue-500"
              />

              <Button
                onClick={() => handleAppendDelayLog()}
                disabled={isSavingDelay || !delayReasonInput.trim()}
                className="w-full bg-rose-600 hover:bg-rose-700 text-white font-black text-xs rounded-xl h-11 shadow-lg shadow-rose-600/20"
              >
                {isSavingDelay ? '누적 저장 중...' : '🚨 크리티컬 지연 사유 누적 저장'}
              </Button>
            </div>

            {/* Right: Cumulative Timeline */}
            <div className="lg:col-span-7 space-y-3 max-h-[420px] overflow-y-auto pr-1">
              {filteredDelayLogs.length === 0 ? (
                <div className="p-12 text-center text-muted-foreground font-bold bg-muted/20 border border-dashed border-border rounded-3xl text-xs">
                  기록된 공정 지연 크리티컬 사유가 아직 없습니다. 좌측 입력란에서 새 사유를 추가해보세요.
                </div>
              ) : (
                filteredDelayLogs.map(log => (
                  <div
                    key={log.id}
                    className={`p-4 rounded-2xl border space-y-2 transition-all ${
                      log.resolved
                        ? 'bg-muted/20 border-border opacity-75'
                        : log.severity === 'CRITICAL'
                        ? 'bg-rose-500/10 border-rose-500/40'
                        : log.severity === 'WARNING'
                        ? 'bg-amber-500/10 border-amber-500/30'
                        : 'bg-muted/30 border-border'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="text-[11px] font-black px-2.5 py-0.5 rounded-lg bg-slate-900 text-cyan-300 border border-slate-700">
                          {log.jigName} · {log.blockName}
                        </span>
                        <span className={`text-[10px] font-black px-2 py-0.5 rounded-full ${
                          log.severity === 'CRITICAL' ? 'bg-rose-500 text-white' : log.severity === 'WARNING' ? 'bg-amber-500 text-slate-950' : 'bg-blue-500 text-white'
                        }`}>
                          {DELAY_REASON_CATEGORIES[log.category] || log.category}
                        </span>
                      </div>
                      <span className="text-[11px] font-mono font-bold text-muted-foreground">
                        {(log.recordedAt || '').slice(0, 16).replace('T', ' ')}
                      </span>
                    </div>

                    <p className="text-sm font-black text-foreground leading-relaxed">{log.reason}</p>
                    {log.actionPlan && (
                      <p className="text-xs font-bold text-cyan-400 bg-cyan-500/10 px-3 py-1.5 rounded-xl border border-cyan-500/20">
                        📌 만회 대책: {log.actionPlan}
                      </p>
                    )}

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-border/50 text-[11px] text-muted-foreground">
                      <span>당시 진척률 {log.progressAtTime ?? 0}% {(log.delayDays || 0) > 0 ? `• +${log.delayDays}일 지연` : ''} • 기록자: {log.recordedByName || '-'}</span>
                      <div className="flex items-center gap-3">
                        {log.resolved ? (
                          <>
                            <span className="text-emerald-400 font-black">✅ {log.resolvedNote || '조치 완료'}</span>
                            <button
                              type="button"
                              onClick={() => handleReopenDelay(log.id)}
                              className="inline-flex items-center gap-1 text-amber-400 hover:underline font-bold cursor-pointer"
                            >
                              <RotateCcw className="w-3 h-3" />
                              다시 열기
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            onClick={() => handleResolveDelay(log.id)}
                            className="text-emerald-400 hover:underline font-black cursor-pointer"
                          >
                            조치 완료 처리 →
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => handleDeleteDelay(log)}
                          className="inline-flex items-center gap-1 text-rose-400 hover:underline font-bold cursor-pointer"
                          title="기록 삭제"
                        >
                          <Trash2 className="w-3 h-3" />
                          삭제
                        </button>
                      </div>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
        )}

        {/* Sub-Menu 3: Detailed Dwell Analysis Table ("누가 어디블록에 몇시 몇분동안 체류 했다") */}
        {workspaceTab === 'DWELL_LOG' && (
          <div className="space-y-6">
        <div className="bg-card border border-border rounded-[2.5rem] shadow-sm overflow-hidden">
          <div className="p-6 sm:p-8 border-b border-border bg-muted/20 flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div>
              <div className="flex items-center gap-2 mb-1">
                <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider bg-cyan-500/10 text-cyan-400 border border-cyan-500/20">
                  작업자별 체류 시간 상세 분석
                </span>
                <span className="text-xs font-bold text-muted-foreground">
                  총 {filteredSummaries.length}명 정산
                </span>
              </div>
              <h3 className="text-xl font-black text-foreground">
                누가 어디 블록에 몇 시간 몇 분 동안 체류했는가 (공정 감리 집계)
              </h3>
              <p className="text-xs text-muted-foreground mt-0.5 font-medium">
                작업자 행을 클릭하면 하단 <strong>8개 타임슬롯 체류 타임라인</strong>이 펼쳐지며, <strong>[상세]</strong> 버튼으로 개인별 전체 기록을 열람할 수 있습니다.
              </p>
            </div>

            {/* Filters, Sort & Excel Export */}
            <div className="flex flex-wrap items-center gap-2.5">
              {/* Team Selector */}
              <select
                value={selectedTeamFilter}
                onChange={(e) => setSelectedTeamFilter(e.target.value)}
                className="px-3 py-2 bg-muted border border-border rounded-xl text-xs font-bold text-foreground outline-none cursor-pointer"
              >
                <option value="ALL">전체 소속팀</option>
                {uniqueTeams.map(t => (
                  <option key={t} value={t}>{t}</option>
                ))}
              </select>

              {/* Verdict Filter */}
              <select
                value={dwellVerdictFilter}
                onChange={(e) => setDwellVerdictFilter(e.target.value as typeof dwellVerdictFilter)}
                className="px-3 py-2 bg-muted border border-border rounded-xl text-xs font-bold text-foreground outline-none cursor-pointer"
              >
                <option value="ALL">전체 판정</option>
                <option value="EXCELLENT">최우수 (85%+)</option>
                <option value="NORMAL">양호 (65%+)</option>
                <option value="WARNING">주의 요망 (45%+)</option>
                <option value="CRITICAL_AWAY">공정 이탈 (&lt;45%)</option>
              </select>

              {/* Sort Selector */}
              <select
                value={dwellSortBy}
                onChange={(e) => setDwellSortBy(e.target.value as typeof dwellSortBy)}
                className="px-3 py-2 bg-muted border border-border rounded-xl text-xs font-bold text-foreground outline-none cursor-pointer"
              >
                <option value="COMPLIANCE_ASC">준수율 낮은순</option>
                <option value="COMPLIANCE_DESC">준수율 높은순</option>
                <option value="DWELL_DESC">블럭 체류 긴순</option>
                <option value="AWAY_DESC">자리비움 긴순</option>
                <option value="NAME_ASC">이름순</option>
              </select>

              {/* Toggle checklist-assigned workers without GPS */}
              <label className="inline-flex items-center gap-1.5 px-3 py-2 bg-muted/60 border border-border rounded-xl text-[11px] font-bold text-foreground cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={includeAssignedWithoutGps}
                  onChange={(e) => setIncludeAssignedWithoutGps(e.target.checked)}
                  className="accent-blue-500"
                />
                <span>배정·미감지 포함</span>
              </label>

              {/* Search */}
              <div className="relative">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
                <input
                  type="text"
                  placeholder="작업자명 / 사번 / 블럭 검색..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="pl-9 pr-4 py-2 bg-muted border border-border rounded-xl text-xs font-bold text-foreground outline-none w-48 focus:ring-2 focus:ring-blue-500/20"
                />
              </div>

              {/* Excel Export */}
              <Button
                type="button"
                variant="outline"
                onClick={async () => {
                  try {
                    await exportDwellSummariesExcel(selectedDate, filteredSummaries, effectiveRecords);
                    toast.success('체류시간 감리 집계표 엑셀이 생성되었습니다.');
                  } catch {
                    toast.error('엑셀 내보내기에 실패했습니다.');
                  }
                }}
                className="rounded-xl text-xs font-black gap-1.5 border-border cursor-pointer whitespace-nowrap shrink-0"
              >
                <Download className="w-3.5 h-3.5 text-emerald-500" />
                <span>엑셀</span>
              </Button>
            </div>
          </div>

          {/* Table */}
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-muted/40 border-b border-border text-[11px] font-black text-muted-foreground uppercase tracking-wider">
                  <th className="py-4 px-6">작업자 (사번)</th>
                  <th className="py-4 px-4">소속팀 / 직종</th>
                  <th className="py-4 px-4">배정 블럭명</th>
                  <th className="py-4 px-5 text-emerald-500 font-extrabold">배정 블럭 체류 시간</th>
                  <th className="py-4 px-4 text-amber-500 font-extrabold">휴게실 체류</th>
                  <th className="py-4 px-4 text-rose-500 font-extrabold">자리비움 / 이탈</th>
                  <th className="py-4 px-4">체류 준수율</th>
                  <th className="py-4 px-6 text-center">8개 슬롯 위치 전개</th>
                  <th className="py-4 px-4 text-center">성실도 판정</th>
                  <th className="py-4 px-4 text-center">개인 기록</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {filteredSummaries.length === 0 ? (
                  <tr>
                    <td colSpan={10} className="py-16 text-center text-muted-foreground font-bold">
                      {loading ? '체류 기록을 불러오는 중입니다...' : '해당 일자의 체류 기록이 없습니다. 상단 [모의 데이터 생성]을 눌러보세요.'}
                    </td>
                  </tr>
                ) : (
                  filteredSummaries.map(s => {
                    const isSelected = selectedWorkerUid === s.workerUid;

                    return (
                      <tr
                        key={s.id}
                        onClick={() => setSelectedWorkerUid(isSelected ? null : s.workerUid)}
                        className={`hover:bg-muted/30 transition-colors cursor-pointer ${
                          isSelected ? 'bg-blue-500/10' : ''
                        }`}
                      >
                        {/* Worker Name & ID */}
                        <td className="py-4 px-6">
                          <div className="flex items-center gap-3">
                            <div className="w-8 h-8 rounded-xl bg-blue-500/10 text-blue-500 flex items-center justify-center font-black">
                              {String(s.workerName || '?').slice(0, 1)}
                            </div>
                            <div>
                              <p className="font-black text-foreground">{s.workerName || '이름없음'}</p>
                              <p className="text-[10px] text-muted-foreground font-mono">{s.employeeId || '-'}</p>
                            </div>
                          </div>
                        </td>

                        {/* Team & Role */}
                        <td className="py-4 px-4">
                          <p className="font-bold text-foreground">{s.teamName || '미지정팀'}</p>
                          <p className="text-[10px] text-muted-foreground font-semibold">{s.jobRole || '작업자'}</p>
                        </td>

                        {/* Assigned Block */}
                        <td className="py-4 px-4">
                          <span className="px-2.5 py-1 rounded-lg text-xs font-black bg-blue-500/10 text-blue-400 border border-blue-500/20">
                            {s.assignedBlockName || '미배정'}
                          </span>
                        </td>

                        {/* Assigned Block Dwell */}
                        <td className="py-4 px-5">
                          <div className="font-black text-emerald-400 text-sm font-mono">
                            {formatMinutesToKorean(s.workBlockDwellMinutes || 0)} 체류
                          </div>
                          <span className="text-[10px] text-muted-foreground font-semibold">
                            {(s.totalShiftMinutes || 0) > 0 ? '공정 실작업 투입 인정' : 'GPS 신호 대기'}
                          </span>
                        </td>

                        {/* Rest Area Dwell */}
                        <td className="py-4 px-4 font-mono font-bold text-amber-400">
                          {formatMinutesToKorean(s.restAreaMinutes || 0)}
                        </td>

                        {/* Away Dwell */}
                        <td className="py-4 px-4 font-mono font-black text-rose-400">
                          {(s.awayMinutes || 0) > 0 ? (
                            <span className="flex items-center gap-1">
                              <AlertTriangle className="w-3.5 h-3.5 text-rose-500" />
                              {formatMinutesToKorean(s.awayMinutes)}
                            </span>
                          ) : (
                            <span className="text-muted-foreground/60">0분 (없음)</span>
                          )}
                        </td>

                        {/* Compliance Rate */}
                        <td className="py-4 px-4">
                          <div className="flex items-center gap-2">
                            <div className="w-16 bg-muted rounded-full h-2 overflow-hidden">
                              <div
                                className={`h-full ${
                                  (s.complianceRate || 0) >= 80 ? 'bg-emerald-500' : (s.complianceRate || 0) >= 60 ? 'bg-amber-500' : 'bg-rose-500'
                                }`}
                                style={{ width: `${s.complianceRate || 0}%` }}
                              />
                            </div>
                            <span className="font-mono font-black text-xs">{s.complianceRate || 0}%</span>
                          </div>
                        </td>

                        {/* 8-Slot Timeline Pills */}
                        <td className="py-4 px-6 text-center">
                          <div className="flex items-center justify-center gap-1">
                            {(Array.isArray(s.slotRecords) ? s.slotRecords : []).length === 0 ? (
                              <span className="text-[10px] font-bold text-muted-foreground">미수신</span>
                            ) : (
                              (s.slotRecords || []).map((r, i) => (
                                <span
                                  key={`${r.slot}_${i}`}
                                  title={`${r.slot}: ${r.locationLabel || '-'}`}
                                  className={`w-5 h-5 rounded-md flex items-center justify-center text-[9px] font-black ${
                                    r.status === 'NORMAL'
                                      ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/30'
                                      : r.status === 'RESTING'
                                      ? 'bg-amber-500/20 text-amber-400 border border-amber-500/30'
                                      : 'bg-rose-500/20 text-rose-400 border border-rose-500/30'
                                  }`}
                                >
                                  {i + 1}
                                </span>
                              ))
                            )}
                          </div>
                        </td>

                      {/* Verdict */}
                      <td className="py-4 px-4 text-center">
                        {s.verdict === 'EXCELLENT' ? (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
                            최우수
                          </span>
                        ) : s.verdict === 'NORMAL' ? (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-blue-500/10 text-blue-400 border border-blue-500/20">
                            양호
                          </span>
                        ) : s.verdict === 'WARNING' ? (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-amber-500/10 text-amber-400 border border-amber-500/20">
                            주의 요망
                          </span>
                        ) : (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-rose-500/15 text-rose-500 border border-rose-500/30 font-extrabold">
                            공정 이탈
                          </span>
                        )}
                      </td>

                      {/* Individual Record Action */}
                      <td className="py-4 px-4 text-center">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleInspectWorker(s.workerUid);
                          }}
                          className={`px-3 py-1.5 rounded-lg text-[11px] font-bold border border-border inline-flex items-center gap-1 cursor-pointer whitespace-nowrap ${
                            isLight ? 'bg-white text-blue-600 hover:bg-blue-50' : 'bg-muted/60 text-blue-400 hover:bg-blue-500/15'
                          }`}
                        >
                          <Eye className="w-3.5 h-3.5" />
                          <span>상세</span>
                        </button>
                      </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>

        {selectedWorkerUid && (
          <div className="bg-card border border-blue-500/40 p-6 rounded-[2rem] shadow-lg space-y-4 animate-in fade-in duration-200">
            {(() => {
              const summary = effectiveDwellSummaries.find(s => s.workerUid === selectedWorkerUid);
              const workerRecords = effectiveRecords.filter(r => r.workerUid === selectedWorkerUid).sort((a,b) => a.slotIndex - b.slotIndex);
              if (!summary) return null;

              return (
                <div className="space-y-4">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-border pb-4">
                    <div className="flex items-center gap-4">
                      <div className="w-12 h-12 rounded-2xl bg-blue-600 text-white flex items-center justify-center font-black text-xl">
                        {String(summary.workerName || '?').slice(0, 1)}
                      </div>
                      <div>
                        <div className="flex items-center gap-2">
                          <h3 className="text-lg font-black text-foreground">{summary.workerName} ({summary.employeeId})</h3>
                          <span className="text-xs px-2.5 py-0.5 rounded-full font-bold bg-muted text-muted-foreground">
                            {summary.teamName} • {summary.jobRole}
                          </span>
                        </div>
                        <p className="text-xs text-muted-foreground mt-0.5">
                          배정 블럭: <strong className="text-blue-500">{summary.assignedBlockName}</strong> | 공정 체류 준수율: <strong className={summary.complianceRate >= 80 ? 'text-emerald-500' : 'text-rose-500'}>{summary.complianceRate}%</strong>
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 self-start sm:self-center">
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() => setWorkspaceTab('BLUEPRINT')}
                        className="rounded-xl text-xs font-black gap-1.5 cursor-pointer"
                      >
                        <Layers className="w-3.5 h-3.5 text-blue-400" />
                        <span>A3 도면에서 경로 보기</span>
                      </Button>
                      <Button
                        type="button"
                        onClick={() => handleInspectWorker(summary.workerUid)}
                        className="rounded-xl text-xs font-black gap-1.5 cursor-pointer"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        <span>개인별 전체 기록 / 7일 이력 보기</span>
                      </Button>
                      <Button
                        variant="outline"
                        onClick={() => setSelectedWorkerUid(null)}
                        className="rounded-xl text-xs font-bold cursor-pointer"
                      >
                        선택 해제
                      </Button>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-3">
                    {TRACKING_TIME_SLOTS.map((slot, idx) => {
                      const rec = workerRecords.find(r => r.slot === slot);
                      const isNormal = rec?.status === 'NORMAL';
                      const isResting = rec?.status === 'RESTING';

                      return (
                        <div
                          key={slot}
                          className={`p-3 rounded-2xl border flex flex-col justify-between ${
                            !rec 
                              ? 'bg-muted/20 border-border opacity-50' 
                              : isNormal
                              ? 'bg-emerald-500/10 border-emerald-500/30'
                              : isResting
                              ? 'bg-amber-500/10 border-amber-500/30'
                              : 'bg-rose-500/10 border-rose-500/30'
                          }`}
                        >
                          <div>
                            <span className="text-[10px] font-black text-muted-foreground block font-mono">{idx + 1}차 • {slot}</span>
                            <p className="text-xs font-black text-foreground mt-1 break-keep">
                              {rec ? rec.locationLabel : '신호 미수신'}
                            </p>
                          </div>
                          <div className="mt-2 pt-2 border-t border-border/40 flex items-center justify-between text-[10px] font-bold">
                            <span className={!rec ? 'text-muted-foreground' : isNormal ? 'text-emerald-400' : isResting ? 'text-amber-400' : 'text-rose-400'}>
                              {!rec ? '미수신' : isNormal ? '정상 체류' : isResting ? '휴게' : '자리비움'}
                            </span>
                            <span className="text-muted-foreground font-mono">
                              {rec ? `${rec.stayMinutesInSlot}분` : '-'}
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })()}
          </div>
        )}
          </div>
        )}

        {/* Edit Jig Modal with Calendar Pickers & Cumulative Critical Delay Log */}
        {editingJig && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm animate-in fade-in duration-200">
            <div className="bg-card border border-border rounded-[2.5rem] w-full max-w-lg max-h-[92vh] overflow-y-auto shadow-2xl p-6 sm:p-8 space-y-5">
              <div className="flex items-center justify-between border-b border-border pb-4">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-xl bg-blue-500/10 text-blue-500 flex items-center justify-center">
                    <Edit3 className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 className="text-base font-black text-foreground">{editingJig.jigName} 블럭 정보 · 캘린더 · 지연 사유</h3>
                    <p className="text-xs text-muted-foreground mt-0.5">시작/종료일 및 공정 지연 크리티컬 사유를 관리합니다.</p>
                  </div>
                </div>
                <button
                  onClick={() => setEditingJig(null)}
                  className="w-8 h-8 rounded-full hover:bg-muted flex items-center justify-center text-muted-foreground"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="space-y-4 text-xs">
                <div className="space-y-1.5">
                  <label className="text-[10px] uppercase font-black text-muted-foreground">블럭 코드 (도면에 크게 표시)</label>
                  <input
                    type="text"
                    value={editBlockName}
                    onChange={(e) => setEditBlockName(e.target.value)}
                    placeholder="예: 2111 블럭"
                    className="w-full px-4 py-3 bg-muted border border-border rounded-xl text-sm font-black text-foreground outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="text-[10px] uppercase font-black text-muted-foreground">블럭 명칭 및 공정 유형</label>
                  <input
                    type="text"
                    value={editBlockType}
                    onChange={(e) => setEditBlockType(e.target.value)}
                    placeholder="예: 선체 저판 이중저 대조립 블럭"
                    className="w-full px-4 py-3 bg-muted border border-border rounded-xl text-sm font-bold text-foreground outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="text-[10px] uppercase font-black text-muted-foreground">담당 물량팀 / 배정팀</label>
                  <input
                    type="text"
                    value={editAssignedTeam}
                    onChange={(e) => setEditAssignedTeam(e.target.value)}
                    placeholder="예: 외주물량1팀 (선체취부)"
                    className="w-full px-4 py-3 bg-muted border border-border rounded-xl text-sm font-bold text-foreground outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>

                {/* Calendar Start Date & End Date Pickers */}
                <div className="grid grid-cols-2 gap-3 pt-2 border-t border-border/60">
                  <div className="space-y-1.5">
                    <label className="text-[10px] uppercase font-black text-amber-500 flex items-center gap-1">
                      <CalendarDays className="w-3.5 h-3.5" /> 캘린더 공정 시작일
                    </label>
                    <input
                      type="date"
                      value={editStartDate}
                      onChange={(e) => setEditStartDate(e.target.value)}
                      className="w-full px-3 py-2.5 bg-muted border border-border rounded-xl text-xs font-black text-foreground outline-none focus:ring-2 focus:ring-amber-500 cursor-pointer"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <label className="text-[10px] uppercase font-black text-amber-500 flex items-center gap-1">
                      <CalendarDays className="w-3.5 h-3.5" /> 캘린더 공정 마감일
                    </label>
                    <input
                      type="date"
                      value={editEndDate}
                      onChange={(e) => setEditEndDate(e.target.value)}
                      className="w-full px-3 py-2.5 bg-muted border border-border rounded-xl text-xs font-black text-foreground outline-none focus:ring-2 focus:ring-amber-500 cursor-pointer"
                    />
                  </div>
                </div>

                {/* Duration & Progress Display */}
                <div className="bg-amber-500/10 border border-amber-500/20 p-3 rounded-2xl flex items-center justify-between">
                  <span className="text-amber-400 font-extrabold text-xs">
                    📅 계산된 총 공정 소요일수:
                  </span>
                  <strong className="text-amber-400 font-mono font-black text-sm">
                    {calculatedTargetDays}일 소요
                  </strong>
                </div>

                <div className="space-y-1.5">
                  <div className="flex justify-between items-center text-[10px] font-black text-muted-foreground">
                    <span>현재 공정 진행률 (%)</span>
                    <span className="text-blue-400 font-mono font-bold text-xs">{editProgress}%</span>
                  </div>
                  <input
                    type="range"
                    min="0"
                    max="100"
                    value={editProgress}
                    onChange={(e) => setEditProgress(Number(e.target.value))}
                    className="w-full h-2 bg-muted rounded-lg appearance-none cursor-pointer accent-blue-500"
                  />
                </div>
              </div>

              <div className="flex gap-3 pt-1">
                <Button
                  variant="outline"
                  onClick={() => setEditingJig(null)}
                  className="flex-1 rounded-xl font-black text-xs"
                >
                  닫기
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    const targetId = editingJig.id;
                    setEditingJig(null);
                    setChecklistJigId(targetId);
                    setWorkspaceTab('CHECKLIST');
                    window.scrollTo({ top: 0, behavior: 'smooth' });
                  }}
                  className="rounded-xl font-black text-xs gap-1.5 whitespace-nowrap cursor-pointer"
                >
                  <CheckSquare className="w-3.5 h-3.5" />
                  <span>투입 명단 체크</span>
                </Button>
                <Button
                  onClick={handleSaveJig}
                  className="flex-1 bg-amber-500 hover:bg-amber-600 text-slate-950 font-black text-xs shadow-lg shadow-amber-500/20"
                >
                  캘린더 일정 및 블럭 저장
                </Button>
              </div>

              {/* Inline Critical Delay Logger inside JIG modal */}
              <div className="pt-4 border-t border-border space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-black text-rose-400">
                    🚨 크리티컬 공정 지연 사유 추가 (연속 누적)
                  </span>
                  <span className="text-[10px] font-bold text-muted-foreground">대표이사 전용</span>
                </div>

                <select
                  value={delayCategory}
                  onChange={(e) => setDelayCategory(e.target.value as DelayReasonCategory)}
                  className="w-full px-3 py-2 bg-muted border border-border rounded-xl text-xs font-bold text-foreground outline-none"
                >
                  {(Object.entries(DELAY_REASON_CATEGORIES) as [DelayReasonCategory, string][]).map(([k, label]) => (
                    <option key={k} value={k}>{label}</option>
                  ))}
                </select>

                <textarea
                  value={delayReasonInput}
                  onChange={(e) => setDelayReasonInput(e.target.value)}
                  rows={2}
                  placeholder="지연 사유 입력 (예: 용접 인원 이탈, 도면 수정 대기 등)"
                  className="w-full px-3 py-2 bg-muted border border-border rounded-xl text-xs font-bold text-foreground outline-none focus:border-rose-500 resize-none"
                />

                <input
                  type="text"
                  value={delayActionInput}
                  onChange={(e) => setDelayActionInput(e.target.value)}
                  placeholder="후속 만회 조치사항 (선택)"
                  className="w-full px-3 py-2 bg-muted border border-border rounded-xl text-xs font-bold text-foreground outline-none"
                />

                <Button
                  onClick={() => handleAppendDelayLog(editingJig)}
                  disabled={isSavingDelay || !delayReasonInput.trim()}
                  className="w-full bg-rose-600 hover:bg-rose-700 text-white rounded-xl text-xs font-black h-9"
                >
                  {isSavingDelay ? '기록 저장 중...' : '+ 이 블럭에 크리티컬 지연 사유 추가'}
                </Button>

                {delayLogs.filter(l => l.jigId === editingJig.id).length > 0 && (
                  <div className="space-y-1.5 max-h-40 overflow-y-auto pt-1">
                    <p className="text-[10px] font-black text-muted-foreground">이 블럭의 이전 누적 사유:</p>
                    {delayLogs.filter(l => l.jigId === editingJig.id).map(log => (
                      <div key={log.id} className="p-2.5 rounded-xl bg-rose-500/10 border border-rose-500/20 text-[11px] space-y-0.5">
                        <div className="flex items-center justify-between text-[9.5px] text-rose-300 font-bold">
                          <span>{DELAY_REASON_CATEGORIES[log.category]}</span>
                          <span className="font-mono">{(log.recordedAt || '').slice(0, 16).replace('T', ' ')}</span>
                        </div>
                        <p className="font-bold text-foreground">{log.reason}</p>
                        {log.actionPlan && <p className="text-[10px] text-cyan-400">대책: {log.actionPlan}</p>}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

      </div>
    </PCAdminLayout>
  );
};

export default PCAdminFactoryDwell;
