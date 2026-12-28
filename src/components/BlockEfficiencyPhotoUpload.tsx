import React, { useRef, useState } from 'react';
import {
  BlockEfficiencyDailyLog,
  BlockEfficiencyEntry,
  EFFICIENCY_TRADE_META,
  EFFICIENCY_TRADE_ORDER,
  EfficiencyConfig,
  EfficiencyRecordCategory,
  EfficiencyTradeKey,
  EfficiencyWorkerType,
} from '../types';
import {
  ImageCompressionStats,
  RECORD_CATEGORY_LABELS,
  SheetRoleKey,
  analyzeAttendanceSheetPhoto,
  calcShipyardWorkHours,
  detectSheetRole,
  formatFileSize,
  getDirectTeamId,
  getLocalDateStr,
  getTradeTeams,
  parseEfficiencyTsvPaste,
  saveDailyLog,
} from '../services/blockEfficiencyService';
import {
  SyncAttendanceResult,
  syncDailyLogsToAttendance,
} from '../services/workInstructionAttendanceSync';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ClipboardPaste,
  Clock,
  Eye,
  EyeOff,
  Image as ImageIcon,
  Loader2,
  Plus,
  Save,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
  UserCheck,
  X,
  ZoomIn,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { toast } from 'sonner';

interface SheetDraft {
  draftId: string;
  workDate: string;
  title: string;
  sourceType: 'PHOTO_AI' | 'MANUAL' | 'PASTE';
  teamHeader: string;
  sheetRole?: SheetRoleKey;
  sheetRoleLabel?: string;
  supervisorName: string;
  safetyManagerName: string;
  tbmContent: string;
  photoFileName: string;
  thumbnailUrl: string;
  previewUrl: string;
  rawOcrSummary: string;
  entries: BlockEfficiencyEntry[];
  compressionStats?: ImageCompressionStats;
  showAbsent: boolean;
  expanded: boolean;
  saving?: boolean;
}

const SHEET_ROLE_BADGE: Record<SheetRoleKey, string> = {
  CHIBU_MAIN: 'bg-blue-100 text-blue-800 border-blue-200 dark:bg-blue-950/60 dark:text-blue-300 dark:border-blue-800/60',
  CHIBU_OUTSOURCE: 'bg-cyan-100 text-cyan-800 border-cyan-200 dark:bg-cyan-950/60 dark:text-cyan-300 dark:border-cyan-800/60',
  WELD_MAIN_MIXED: 'bg-violet-100 text-violet-800 border-violet-200 dark:bg-violet-950/60 dark:text-violet-300 dark:border-violet-800/60',
  WELD_OUTSOURCE: 'bg-fuchsia-100 text-fuchsia-800 border-fuchsia-200 dark:bg-fuchsia-950/60 dark:text-fuchsia-300 dark:border-fuchsia-800/60',
  OTHER: 'bg-slate-100 text-slate-700 border-slate-200 dark:bg-zinc-800 dark:text-zinc-300 dark:border-zinc-700',
};

interface BlockEfficiencyPhotoUploadProps {
  config: EfficiencyConfig;
  defaultMonth: string;
  isLight: boolean;
  currentUser: { uid: string; name?: string };
  onSaved: (savedMonth: string) => void;
}

const CAT_BADGE: Record<EfficiencyRecordCategory, string> = {
  NORMAL: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300',
  SUPPORT: 'bg-sky-100 text-sky-800 dark:bg-sky-950/60 dark:text-sky-300',
  AS: 'bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300',
  EXCLUDED: 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300',
  ABSENT: 'bg-slate-200 text-slate-600 dark:bg-zinc-800 dark:text-zinc-400',
};

export const BlockEfficiencyPhotoUpload: React.FC<BlockEfficiencyPhotoUploadProps> = ({
  config,
  defaultMonth,
  isLight,
  currentUser,
  onSaved,
}) => {
  const defaultDate =
    defaultMonth === getLocalDateStr().slice(0, 7) ? getLocalDateStr() : `${defaultMonth}-01`;

  const [fallbackDate, setFallbackDate] = useState(defaultDate);
  const [sheets, setSheets] = useState<SheetDraft[]>([]);
  const [analyzing, setAnalyzing] = useState(false);
  const [progressText, setProgressText] = useState('');
  const [progressDone, setProgressDone] = useState(0);
  const [progressTotal, setProgressTotal] = useState(0);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [savingAll, setSavingAll] = useState(false);
  const [showPasteBox, setShowPasteBox] = useState(false);
  const [pasteText, setPasteText] = useState('');
  const [syncToAttendance, setSyncToAttendance] = useState(true);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [zoomPhoto, setZoomPhoto] = useState<{ src: string; title: string } | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleFilesSelected = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const imageFiles = Array.from(files).filter((f) => f.type.startsWith('image/'));
    if (imageFiles.length === 0) {
      toast.error('이미지 파일(JPG, PNG, HEIC 등)만 업로드할 수 있습니다.');
      return;
    }

    setAnalyzing(true);
    setProgressDone(0);
    setProgressTotal(imageFiles.length);
    setElapsedSec(0);
    setSaveError(null);
    const startedAt = Date.now();
    const timer = window.setInterval(() => {
      setElapsedSec(Math.floor((Date.now() - startedAt) / 1000));
    }, 500);

    const created: SheetDraft[] = [];
    const errors: string[] = [];
    const activeNames = new Set<string>();
    let doneCount = 0;

    const refreshProgress = () => {
      setProgressDone(doneCount);
      const running = Array.from(activeNames).slice(0, 2).join(', ');
      setProgressText(
        running
          ? `(${doneCount} / ${imageFiles.length} 완료) "${running}" 고속 AI 판독 중...`
          : `(${doneCount} / ${imageFiles.length} 완료) 마무리 중...`
      );
    };

    try {
      // 동시 2장 병렬 처리: LTE/API 한도를 지키면서 4장 속도를 약 2배 단축하고 완료 즉시 카드 표시!
      const CONCURRENCY = Math.min(2, imageFiles.length);
      let cursor = 0;

      const worker = async () => {
        while (cursor < imageFiles.length) {
          const i = cursor++;
          const file = imageFiles[i];
          activeNames.add(file.name);
          refreshProgress();
          try {
            const res = await analyzeAttendanceSheetPhoto(file, config, fallbackDate);
            const draft: SheetDraft = {
              draftId: `sheet_${Date.now()}_${i}_${Math.random().toString(36).slice(2, 5)}`,
              workDate: res.detectedDate,
              title: `${res.detectedDate} ${res.teamHeader || file.name.replace(/\.[^/.]+$/, '')}`,
              sourceType: 'PHOTO_AI',
              teamHeader: res.teamHeader,
              sheetRole: res.sheetRole,
              sheetRoleLabel: res.sheetRoleLabel,
              supervisorName: res.supervisorName,
              safetyManagerName: res.safetyManagerName,
              tbmContent: res.tbmContent,
              photoFileName: file.name,
              thumbnailUrl: res.thumbnailDataUrl,
              previewUrl: res.previewDataUrl,
              rawOcrSummary: res.summary,
              entries: res.entries,
              compressionStats: res.compressionStats,
              showAbsent: false,
              expanded: i < 4,
            };
            created.push(draft);
            // 끝난 사진부터 즉시 화면에 표시해서 기다리는 동안 멈춘 것처럼 보이지 않게 함
            setSheets((prev) => [draft, ...prev]);
          } catch (err: any) {
            console.error(`OCR failed for ${file.name}:`, err);
            errors.push(`${file.name}: ${err?.message || '인식 실패'}`);
          } finally {
            activeNames.delete(file.name);
            doneCount += 1;
            refreshProgress();
          }
        }
      };

      await Promise.all(Array.from({ length: CONCURRENCY }, () => worker()));

      if (created.length > 0) {
        const totalRows = created.reduce((s, sh) => s + sh.entries.length, 0);
        const origSum = created.reduce((s, sh) => s + (sh.compressionStats?.originalBytes || 0), 0);
        const ocrSum = created.reduce((s, sh) => s + (sh.compressionStats?.ocrBytes || 0), 0);
        const savedPct = origSum > 0 ? Math.max(0, Math.round((1 - ocrSum / origSum) * 100)) : 0;
        const sizeNote = origSum > 0 ? ` (${formatFileSize(origSum)} → ${formatFileSize(ocrSum)}, ${savedPct}% 최적화)` : '';
        const sec = Math.max(1, Math.round((Date.now() - startedAt) / 1000));
        toast.success(`작업지시서 ${created.length}장 (총 ${totalRows}행) 판독 완료! · ${sec}초${sizeNote}`);
      }
      if (errors.length > 0) {
        const errSummary = `일부 사진 판독 실패 (${errors.length}장): ${errors[0]}`;
        setSaveError(errSummary);
        toast.error(errSummary, { duration: 8000 });
      }
    } finally {
      window.clearInterval(timer);
      setAnalyzing(false);
      setProgressText('');
      setProgressDone(0);
      setProgressTotal(0);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleParsePaste = () => {
    if (!pasteText.trim()) {
      toast.error('붙여넣을 텍스트를 입력해주세요.');
      return;
    }
    const parsed = parseEfficiencyTsvPaste(pasteText, config, fallbackDate);
    if (parsed.length === 0) {
      toast.error('인식된 행이 없습니다. "호선  BLKNo.  파트  팀/반장  시수" 형식을 확인해주세요.');
      return;
    }
    const newSheet: SheetDraft = {
      draftId: `paste_${Date.now()}`,
      workDate: parsed[0]?.workDate || fallbackDate,
      title: `${fallbackDate} 엑셀/카톡 붙여넣기`,
      sourceType: 'PASTE',
      teamHeader: '',
      supervisorName: '',
      safetyManagerName: '',
      tbmContent: '',
      photoFileName: '',
      thumbnailUrl: '',
      previewUrl: '',
      rawOcrSummary: `붙여넣기 ${parsed.length}건`,
      entries: parsed,
      showAbsent: false,
      expanded: true,
    };
    setSheets((prev) => [newSheet, ...prev]);
    setPasteText('');
    setShowPasteBox(false);
    toast.success(`${parsed.length}건의 행을 불러왔습니다.`);
  };

  const handleAddManualSheet = () => {
    const chibuTeams = getTradeTeams(config, 'chibu');
    const firstTeam = chibuTeams[0];
    const newSheet: SheetDraft = {
      draftId: `manual_${Date.now()}`,
      workDate: fallbackDate,
      title: `${fallbackDate} 수기 작업지시서`,
      sourceType: 'MANUAL',
      teamHeader: '㈜건명기업',
      supervisorName: '',
      safetyManagerName: '',
      tbmContent: '',
      photoFileName: '',
      thumbnailUrl: '',
      previewUrl: '',
      rawOcrSummary: '수기 입력',
      entries: [
        {
          id: `m_${Date.now()}`,
          workDate: fallbackDate,
          shipNo: '',
          blockNo: '',
          trade: 'chibu',
          teamId: firstTeam ? firstTeam.id : getDirectTeamId('chibu'),
          teamLabel: firstTeam ? firstTeam.label : '취부',
          workerName: '',
          recordCategory: 'NORMAL',
          startTime: '08:00',
          endTime: '17:00',
          hours: 8,
          note: '',
          confidence: 'HIGH',
        },
      ],
      showAbsent: false,
      expanded: true,
    };
    setSheets((prev) => [newSheet, ...prev]);
  };

  const updateSheet = (draftId: string, patch: Partial<SheetDraft>) => {
    setSheets((prev) => prev.map((s) => (s.draftId === draftId ? { ...s, ...patch } : s)));
  };

  const removeSheet = (draftId: string) => {
    setSheets((prev) => {
      const target = prev.find((s) => s.draftId === draftId);
      if (target) {
        if (target.previewUrl && target.previewUrl.startsWith('blob:')) {
          URL.revokeObjectURL(target.previewUrl);
        }
        if (zoomPhoto && zoomPhoto.src === target.previewUrl) {
          setZoomPhoto(null);
        }
        // 메모리에서 이미지 문자열 참조 즉시 해제
        target.previewUrl = '';
        target.thumbnailUrl = '';
      }
      return prev.filter((s) => s.draftId !== draftId);
    });
  };

  const addEntryToSheet = (draftId: string) => {
    const sheet = sheets.find((s) => s.draftId === draftId);
    if (!sheet) return;
    const chibuTeams = getTradeTeams(config, 'chibu');
    const firstTeam = chibuTeams[0];
    updateSheet(draftId, {
      entries: [
        ...sheet.entries,
        {
          id: `add_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
          workDate: sheet.workDate,
          shipNo: '',
          blockNo: '',
          trade: 'chibu',
          teamId: firstTeam ? firstTeam.id : getDirectTeamId('chibu'),
          teamLabel: firstTeam ? firstTeam.label : '취부',
          workerName: '',
          recordCategory: 'NORMAL',
          startTime: '08:00',
          endTime: '17:00',
          hours: 8,
          note: '',
          confidence: 'HIGH',
        },
      ],
    });
  };

  const updateEntry = (draftId: string, entryId: string, patch: Partial<BlockEfficiencyEntry>) => {
    setSheets((prev) =>
      prev.map((sheet) => {
        if (sheet.draftId !== draftId) return sheet;
        return {
          ...sheet,
          entries: sheet.entries.map((item) => {
            if (item.id !== entryId) return item;
            const next = { ...item, ...patch };
            if (patch.trade) {
              const tList = getTradeTeams(config, patch.trade);
              if (tList.length > 0) {
                next.teamId = tList[0].id;
                next.teamLabel = tList[0].label;
              } else {
                next.teamId = getDirectTeamId(patch.trade);
                next.teamLabel = EFFICIENCY_TRADE_META[patch.trade].label;
              }
            }
            if (patch.teamId) {
              const found = config.teams.find((t) => t.id === patch.teamId);
              if (found) next.teamLabel = found.label;
            }
            if (patch.startTime !== undefined || patch.endTime !== undefined) {
              const autoH = calcShipyardWorkHours(next.startTime, next.endTime, true);
              if (autoH > 0) next.hours = autoH;
            }
            if (patch.recordCategory === 'ABSENT') {
              next.hours = 0;
            }
            return next;
          }),
        };
      })
    );
  };

  const removeEntry = (draftId: string, entryId: string) => {
    setSheets((prev) =>
      prev.map((s) =>
        s.draftId === draftId ? { ...s, entries: s.entries.filter((e) => e.id !== entryId) } : s
      )
    );
  };

  /** 퇴근시간(종료시간) 미기재 행만 1클릭으로 일괄 채우기 */
  const fillMissingEndTime = (draftId: string, targetEndTime: string) => {
    let updatedCount = 0;
    setSheets((prev) =>
      prev.map((sheet) => {
        if (sheet.draftId !== draftId) return sheet;
        const nextEntries = sheet.entries.map((entry) => {
          const cat = entry.recordCategory || 'NORMAL';
          if (cat === 'ABSENT' || (entry.endTime && entry.endTime.trim())) return entry;
          const start = entry.startTime && entry.startTime.trim() ? entry.startTime : '08:00';
          const hours = calcShipyardWorkHours(start, targetEndTime, true);
          updatedCount += 1;
          const stillNeedsCheck = cat === 'NORMAL' && (!entry.shipNo || !entry.blockNo);
          return {
            ...entry,
            startTime: start,
            endTime: targetEndTime,
            hours,
            confidence: stillNeedsCheck ? ('LOW' as const) : ('MEDIUM' as const),
          };
        });
        return { ...sheet, entries: nextEntries };
      })
    );
    if (updatedCount > 0) {
      toast.success(`종료미기재 ${updatedCount}명에 퇴근 ${targetEndTime} 자동 반영되었습니다.`);
    }
  };

  const notifyAttendanceSyncResult = (syncRes: SyncAttendanceResult) => {
    const parts: string[] = [`개인근태 ${syncRes.matchedCount}건 자동 반영`];
    if (syncRes.skippedNoEndTime.length > 0) {
      parts.push(`퇴근미기재 보류 ${syncRes.skippedNoEndTime.length}명`);
    }
    if (syncRes.unmatchedNames.length > 0) {
      const preview = syncRes.unmatchedNames.slice(0, 4).join(', ');
      const extra = syncRes.unmatchedNames.length > 4 ? ` 외 ${syncRes.unmatchedNames.length - 4}명` : '';
      parts.push(`미매칭(${preview}${extra})`);
    }
    if (syncRes.failedNames.length > 0) {
      toast.warning(`${parts.join(' · ')} · 실패 ${syncRes.failedNames.length}건`, { duration: 8000 });
    } else if (syncRes.unmatchedNames.length > 0 || syncRes.skippedNoEndTime.length > 0) {
      toast.info(parts.join(' · '), { duration: 7000 });
    } else if (syncRes.matchedCount > 0) {
      toast.success(parts.join(' · '), { duration: 5000 });
    }
  };

  const saveSingleSheet = async (
    sheet: SheetDraft
  ): Promise<{ month: string | null; savedLog?: BlockEfficiencyDailyLog; error?: string }> => {
    updateSheet(sheet.draftId, { saving: true });
    try {
      const saved = await saveDailyLog(
        {
          workDate: sheet.workDate,
          title: sheet.title || `${sheet.workDate} ${sheet.teamHeader || '작업지시서'}`,
          sourceType: sheet.sourceType,
          teamHeader: sheet.teamHeader,
          supervisorName: sheet.supervisorName,
          safetyManagerName: sheet.safetyManagerName,
          tbmContent: sheet.tbmContent,
          photoFileName: sheet.photoFileName,
          // 서버·DB 용량 보호: 저장 시 이미지는 절대 저장하지 않고 데이터만 보관
          photoThumbnailUrl: undefined,
          entries: sheet.entries.map((e) => ({ ...e, workDate: sheet.workDate })),
          rawOcrSummary: sheet.rawOcrSummary,
          uploadedByUid: currentUser.uid,
          uploadedByName: currentUser.name || '관리자',
        },
        currentUser
      );
      removeSheet(sheet.draftId);
      return { month: saved.month, savedLog: saved };
    } catch (err: any) {
      console.error('Save sheet failed:', err);
      const code = err?.code ? `[${err.code}] ` : '';
      const msg = `${code}${err?.message || '알 수 없는 오류'}`;
      updateSheet(sheet.draftId, { saving: false });
      return { month: null, error: msg };
    }
  };

  const handleSaveOne = async (sheet: SheetDraft) => {
    setSaveError(null);
    const res = await saveSingleSheet(sheet);
    if (res.month) {
      toast.success(`${sheet.workDate} "${sheet.teamHeader || sheet.title}" 저장 완료!`);
      if (syncToAttendance && res.savedLog) {
        try {
          const syncRes = await syncDailyLogsToAttendance([res.savedLog]);
          notifyAttendanceSyncResult(syncRes);
        } catch (err: any) {
          console.error('Attendance sync failed:', err);
          toast.warning(`개인근태 자동 반영 중 오류: ${err?.message || '권한을 확인해주세요.'}`);
        }
      }
      onSaved(res.month);
    } else {
      const detail = res.error || '권한 또는 네트워크를 확인해주세요.';
      setSaveError(`저장 실패 (${sheet.photoFileName || sheet.title}): ${detail}`);
      toast.error(`저장 실패: ${detail}`, { duration: 8000 });
    }
  };

  const handleSaveAll = async () => {
    if (sheets.length === 0) return;
    setSaveError(null);
    setSavingAll(true);
    let okCount = 0;
    let lastMonth = defaultMonth;
    let firstError = '';
    const savedLogs: BlockEfficiencyDailyLog[] = [];
    const snapshot = [...sheets];
    try {
      for (const sh of snapshot) {
        const res = await saveSingleSheet(sh);
        if (res.month) {
          okCount += 1;
          lastMonth = res.month;
          if (res.savedLog) savedLogs.push(res.savedLog);
        } else if (!firstError) {
          firstError = res.error || '저장 실패';
        }
      }
      if (syncToAttendance && savedLogs.length > 0) {
        try {
          const syncRes = await syncDailyLogsToAttendance(savedLogs);
          notifyAttendanceSyncResult(syncRes);
        } catch (err: any) {
          console.error('Bulk attendance sync failed:', err);
          toast.warning(`개인근태 자동 반영 중 오류: ${err?.message || '권한을 확인해주세요.'}`);
        }
      }
      if (okCount > 0 && !firstError) {
        toast.success(`작업지시서 ${okCount}장이 날짜별·월별로 일괄 저장되었습니다!`);
        onSaved(lastMonth);
      } else if (okCount > 0 && firstError) {
        setSaveError(`${okCount}장 저장 완료, 일부 실패: ${firstError}`);
        toast.warning(`${okCount}장 저장 완료 (일부 실패: ${firstError})`, { duration: 8000 });
        onSaved(lastMonth);
      } else {
        setSaveError(`일괄 저장 실패: ${firstError || '권한 또는 네트워크를 확인해주세요.'}`);
        toast.error(`일괄 저장 실패: ${firstError}`, { duration: 8000 });
      }
    } finally {
      setSavingAll(false);
    }
  };

  const cardCls = isLight ? 'bg-white border-slate-200' : 'bg-zinc-900/70 border-zinc-800';
  const inputCls = isLight
    ? 'bg-white border-slate-300 text-slate-900 focus:border-indigo-500'
    : 'bg-zinc-950 border-zinc-700 text-white focus:border-indigo-400';

  return (
    <div className="space-y-4">
      {/* 업로드 존 */}
      <div className={`rounded-2xl border p-5 space-y-4 ${cardCls}`}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-2">
              <label className="text-xs font-black text-muted-foreground whitespace-nowrap">
                날짜 미인식 시 기본일자:
              </label>
              <input
                type="date"
                value={fallbackDate}
                onChange={(e) => setFallbackDate(e.target.value)}
                className={`h-9 rounded-xl border px-3 text-xs font-bold ${inputCls}`}
              />
            </div>

            <div
              className={`inline-flex items-center gap-1.5 h-9 px-3 rounded-xl border text-xs font-black select-none ${
                isLight
                  ? 'bg-emerald-50 border-emerald-300 text-emerald-800'
                  : 'bg-emerald-950/40 border-emerald-700/70 text-emerald-300'
              }`}
              title="검토 중에는 기기 화면에만 임시로 보이며, 저장 완료 즉시 이미지가 자동 삭제되고 데이터만 서버에 남습니다."
            >
              <ShieldCheck className="w-4 h-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
              <span>저장 시 이미지 자동 삭제 · 데이터만 저장 (0KB)</span>
            </div>

            <label
              className={`inline-flex items-center gap-2 h-9 px-3 rounded-xl border text-xs font-bold cursor-pointer select-none transition-colors ${
                syncToAttendance
                  ? isLight
                    ? 'bg-indigo-50 border-indigo-300 text-indigo-800'
                    : 'bg-indigo-950/40 border-indigo-700/70 text-indigo-300'
                  : isLight
                  ? 'bg-slate-50 border-slate-300 text-slate-600'
                  : 'bg-zinc-950 border-zinc-700 text-zinc-400'
              }`}
              title="저장 시 직원 이름으로 매칭하여 개인근태에 자동 반영합니다. 평일 08:00~17:00=8H, 잔업×1.5, 토·일·공휴일 08:00~17:00=12H"
            >
              <input
                type="checkbox"
                checked={syncToAttendance}
                onChange={(e) => setSyncToAttendance(e.target.checked)}
                className="rounded accent-indigo-600"
              />
              <UserCheck className="w-3.5 h-3.5 shrink-0" />
              <span>개인근태 자동 반영 (평일 8H+잔업×1.5 · 주말/공휴일 12H)</span>
            </label>
          </div>
          <div className="text-[11px] font-bold text-indigo-600 dark:text-indigo-400">
            전송용 압축(≤320KB) · 저장 완료 시 원본/미리보기 이미지 즉시 삭제(DB 0KB) · 변경작업내용 우선 · 점심 1시간 차감
          </div>
        </div>

        <div
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            handleFilesSelected(e.dataTransfer.files);
          }}
          className={`rounded-2xl border-2 border-dashed p-7 text-center transition-colors ${
            isLight
              ? 'border-indigo-300 bg-indigo-50/40 hover:bg-indigo-50/80'
              : 'border-indigo-500/40 bg-indigo-950/20 hover:bg-indigo-950/35'
          }`}
        >
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            multiple
            onChange={(e) => handleFilesSelected(e.target.files)}
            className="hidden"
          />

          <div className="flex flex-col items-center gap-3">
            <div className="w-14 h-14 rounded-2xl bg-indigo-600 text-white flex items-center justify-center shadow-lg shadow-indigo-600/25">
              {analyzing ? <Loader2 className="w-7 h-7 animate-spin" /> : <Camera className="w-7 h-7" />}
            </div>
            <div className="w-full max-w-2xl px-2 space-y-2">
              <p className={`text-sm sm:text-base font-black break-words ${isLight ? 'text-slate-900' : 'text-white'}`}>
                {analyzing
                  ? progressText || 'AI가 작업지시서 사진을 고속 판독 중입니다...'
                  : '「작업지시 및 일일안전 점검일지」 일일 4장 세트 또는 다중 일괄 업로드'}
              </p>
              {analyzing && progressTotal > 0 && (
                <div className="space-y-1.5 max-w-md mx-auto">
                  <div className={`w-full h-2 rounded-full overflow-hidden ${isLight ? 'bg-indigo-100' : 'bg-zinc-800'}`}>
                    <div
                      className="h-full bg-indigo-600 transition-all duration-300"
                      style={{ width: `${Math.max(8, Math.round((progressDone / progressTotal) * 100))}%` }}
                    />
                  </div>
                  <p className={`text-[11px] font-bold tabular-nums ${isLight ? 'text-indigo-700' : 'text-indigo-300'}`}>
                    완료 {progressDone}/{progressTotal}장 · 경과 {elapsedSec}초 (2장씩 동시 판독 중 · 완료 즉시 아래 표시)
                  </p>
                </div>
              )}
              <p className={`text-xs leading-relaxed break-words ${isLight ? 'text-slate-600' : 'text-zinc-400'}`}>
                하루 기준 <strong className="text-indigo-700 dark:text-indigo-300">취부팀 2장(취부1·취부3) + 용접·물량·사상팀 2장(용접1·용접3)</strong>을 한 번에 올리세요.
                한 장에 용접·곡직·사상·의장이 섞여 있어도 행별로 자동 분리되며, 취부3(이광일)·용접3(이하림)은 관리감독자 칸과 무관하게 각 물량팀으로 정확히 분류합니다.
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2">
              <Button
                type="button"
                disabled={analyzing}
                onClick={() => fileInputRef.current?.click()}
                className="bg-indigo-600 hover:bg-indigo-700 text-white font-black rounded-xl h-10 px-5 gap-2 cursor-pointer"
              >
                {analyzing ? <Loader2 className="w-4 h-4 animate-spin" /> : <Upload className="w-4 h-4" />}
                작업지시서 사진 선택 (다중 가능)
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={() => setShowPasteBox((v) => !v)}
                className="font-bold rounded-xl h-10 px-4 gap-2 cursor-pointer"
              >
                <ClipboardPaste className="w-4 h-4" />
                엑셀/카톡 붙여넣기
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={handleAddManualSheet}
                className="font-bold rounded-xl h-10 px-4 gap-2 cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                수기 시트 추가
              </Button>
            </div>
          </div>
        </div>

        {showPasteBox && (
          <div className={`rounded-xl border p-4 space-y-2.5 ${isLight ? 'bg-slate-50 border-slate-200' : 'bg-zinc-950 border-zinc-800'}`}>
            <p className="text-xs font-bold text-muted-foreground">
              탭/쉼표 구분: <span className="text-indigo-600 dark:text-indigo-400">[일자(선택)]  호선  BLK No.  파트  팀/반장  시수  [작업자]  [비고]</span>
            </p>
            <textarea
              rows={5}
              value={pasteText}
              onChange={(e) => setPasteText(e.target.value)}
              placeholder={`P179\tE12A\t취부\t본) 최락권\t8\t정대윤\n8422\tS73P\t용접\t본) 이진국\t8\t정연준`}
              className={`w-full rounded-xl border p-3 text-xs font-mono ${inputCls}`}
            />
            <div className="flex justify-end gap-2">
              <Button variant="outline" size="sm" onClick={() => setShowPasteBox(false)}>취소</Button>
              <Button size="sm" onClick={handleParsePaste} className="bg-indigo-600 hover:bg-indigo-700 text-white font-bold">
                변환해서 추가
              </Button>
            </div>
          </div>
        )}
      </div>

      {/* 저장 오류 인라인 배너 */}
      {saveError && (
        <div className={`rounded-2xl border px-4 py-3 flex items-start justify-between gap-3 ${isLight ? 'bg-rose-50 border-rose-300 text-rose-800' : 'bg-rose-950/40 border-rose-800 text-rose-200'}`}>
          <div className="flex items-start gap-2 min-w-0">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <p className="text-xs font-bold break-all">{saveError}</p>
          </div>
          <button
            type="button"
            onClick={() => setSaveError(null)}
            className="w-6 h-6 rounded-full hover:bg-rose-500/15 flex items-center justify-center shrink-0 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* 일괄 저장 바 */}
      {sheets.length > 0 && (() => {
        const totalOrig = sheets.reduce((s, sh) => s + (sh.compressionStats?.originalBytes || 0), 0);
        const totalOcr = sheets.reduce((s, sh) => s + (sh.compressionStats?.ocrBytes || 0), 0);
        const pct = totalOrig > 0 ? Math.max(0, Math.round((1 - totalOcr / totalOrig) * 100)) : 0;
        return (
          <div className={`rounded-2xl border px-4 py-3 flex flex-wrap items-center justify-between gap-3 ${isLight ? 'bg-emerald-50 border-emerald-200' : 'bg-emerald-950/30 border-emerald-800/60'}`}>
            <div className="flex flex-wrap items-center gap-2">
              <Sparkles className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
              <span className="text-sm font-black">
                검토 대기 중인 작업지시서 <span className="text-emerald-700 dark:text-emerald-300">{sheets.length}장</span>
              </span>
              {totalOrig > 0 && (
                <span className={`text-[11px] font-bold px-2.5 py-0.5 rounded-full ${isLight ? 'bg-white text-emerald-800 border border-emerald-200' : 'bg-zinc-900 text-emerald-300 border border-emerald-800/60'}`}>
                  원본 {formatFileSize(totalOrig)} → 전송 {formatFileSize(totalOcr)} ({pct}% 절감) · 저장 시 이미지 삭제(0KB)
                </span>
              )}
            </div>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  sheets.forEach((sh) => {
                    if (sh.previewUrl && sh.previewUrl.startsWith('blob:')) {
                      URL.revokeObjectURL(sh.previewUrl);
                    }
                    sh.previewUrl = '';
                    sh.thumbnailUrl = '';
                  });
                  setZoomPhoto(null);
                  setSheets([]);
                }}
                className="font-bold cursor-pointer"
              >
                전체 비우기
              </Button>
              <Button
                type="button"
                disabled={savingAll}
                onClick={handleSaveAll}
                className="bg-emerald-600 hover:bg-emerald-700 text-white font-black gap-1.5 cursor-pointer"
              >
                {savingAll ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
                전체 {sheets.length}장 날짜별 일괄 저장
              </Button>
            </div>
          </div>
        );
      })()}

      {/* 각 사진별(날짜별) 검토 카드 */}
      {sheets.map((sheet) => {
        const normalRows = sheet.entries.filter((e) => (e.recordCategory || 'NORMAL') === 'NORMAL');
        const supportRows = sheet.entries.filter((e) => e.recordCategory === 'SUPPORT');
        const asRows = sheet.entries.filter((e) => e.recordCategory === 'AS');
        const excludedRows = sheet.entries.filter((e) => e.recordCategory === 'EXCLUDED');
        const absentRows = sheet.entries.filter((e) => e.recordCategory === 'ABSENT');
        const normalHours = normalRows.reduce((s, e) => s + (Number(e.hours) || 0), 0);
        const lowCount = sheet.entries.filter((e) => e.confidence === 'LOW' && e.recordCategory !== 'ABSENT').length;
        const missingEndCount = sheet.entries.filter(
          (e) => (e.recordCategory || 'NORMAL') !== 'ABSENT' && (!e.endTime || !e.endTime.trim())
        ).length;

        // 시트 역할 배지 (수기/붙여넣기 및 헤더 수정에도 즉시 반영)
        const roleInfo = detectSheetRole({
          teamHeader: sheet.teamHeader,
          supervisorName: sheet.supervisorName,
          workerNames: sheet.entries.map((e) => e.workerName || ''),
          aiSheetRole: sheet.sheetRole,
        });

        // 혼합 시트 직종별 인원 미니 집계
        const tradeCounts = EFFICIENCY_TRADE_ORDER.map((t) => ({
          trade: t,
          label: EFFICIENCY_TRADE_META[t].label,
          count: normalRows.filter((e) => e.trade === t).length,
        })).filter((x) => x.count > 0);

        const visibleEntries = sheet.showAbsent
          ? sheet.entries
          : sheet.entries.filter((e) => e.recordCategory !== 'ABSENT');

        return (
          <div key={sheet.draftId} className={`rounded-2xl border overflow-hidden ${cardCls}`}>
            {/* 카드 헤더 */}
            <div className="px-4 py-3 border-b border-border/60 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0 flex-1">
                {sheet.previewUrl ? (
                  <button
                    type="button"
                    onClick={() => setZoomPhoto({ src: sheet.previewUrl, title: sheet.title })}
                    className="relative w-14 h-14 rounded-xl overflow-hidden border border-border shrink-0 group cursor-zoom-in"
                    title="사진 원본 확대 보기"
                  >
                    <img src={sheet.previewUrl} alt={sheet.title} className="w-full h-full object-cover" />
                    <span className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 flex items-center justify-center text-white transition-opacity">
                      <ZoomIn className="w-4 h-4" />
                    </span>
                  </button>
                ) : (
                  <div className="w-12 h-12 rounded-xl bg-indigo-100 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300 flex items-center justify-center shrink-0">
                    <ImageIcon className="w-5 h-5" />
                  </div>
                )}

                <div className="min-w-0 flex-1 space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`inline-flex items-center text-[10px] font-black px-2 py-0.5 rounded-full border ${SHEET_ROLE_BADGE[roleInfo.role]}`}
                    >
                      {roleInfo.badgeLabel}
                    </span>
                    <input
                      type="date"
                      value={sheet.workDate}
                      onChange={(e) => updateSheet(sheet.draftId, { workDate: e.target.value })}
                      className={`h-7 rounded-lg border px-2 text-xs font-black tabular-nums ${inputCls}`}
                    />
                    <input
                      type="text"
                      value={sheet.teamHeader}
                      placeholder="문서팀명 (예: 용접1)"
                      onChange={(e) => updateSheet(sheet.draftId, { teamHeader: e.target.value })}
                      className={`h-7 w-36 rounded-lg border px-2 text-xs font-bold ${inputCls}`}
                    />
                    <input
                      type="text"
                      value={sheet.supervisorName}
                      placeholder="관리감독자"
                      onChange={(e) => updateSheet(sheet.draftId, { supervisorName: e.target.value })}
                      className={`h-7 w-24 rounded-lg border px-2 text-xs ${inputCls}`}
                    />
                    {lowCount > 0 && (
                      <span className="inline-flex items-center gap-1 text-[10px] font-black px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
                        <AlertTriangle className="w-3 h-3" /> 확인필요 {lowCount}건
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-bold">
                    <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300">
                      정상 {normalRows.length}명 ({normalHours}H)
                    </span>
                    {tradeCounts.length > 0 && (
                      <span className={`px-2 py-0.5 rounded-full border ${isLight ? 'bg-slate-50 text-slate-700 border-slate-200' : 'bg-zinc-900 text-zinc-300 border-zinc-700'}`}>
                        {tradeCounts.map((tc) => `${tc.label} ${tc.count}`).join(' · ')}
                      </span>
                    )}
                    {supportRows.length > 0 && (
                      <span className="px-2 py-0.5 rounded-full bg-sky-100 text-sky-800 dark:bg-sky-950/60 dark:text-sky-300">
                        지원 {supportRows.length}명
                      </span>
                    )}
                    {asRows.length > 0 && (
                      <span className="px-2 py-0.5 rounded-full bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300">
                        A/S {asRows.length}명
                      </span>
                    )}
                    {excludedRows.length > 0 && (
                      <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
                        제외(크레인/정도/마킹) {excludedRows.length}명
                      </span>
                    )}
                    {absentRows.length > 0 && (
                      <span className="px-2 py-0.5 rounded-full bg-slate-200 text-slate-600 dark:bg-zinc-800 dark:text-zinc-400">
                        휴무 {absentRows.length}명
                      </span>
                    )}
                    {sheet.compressionStats && (
                      <span className="px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-200 dark:bg-indigo-950/50 dark:text-indigo-300 dark:border-indigo-800/60 tabular-nums">
                        {formatFileSize(sheet.compressionStats.originalBytes)} → 전송 {formatFileSize(sheet.compressionStats.ocrBytes)} ({sheet.compressionStats.savedPercent}%↓) · DB 이미지 0KB
                      </span>
                    )}
                  </div>
                  {missingEndCount > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                      <span className="inline-flex items-center gap-1 text-[10px] font-black px-2 py-0.5 rounded-full bg-orange-100 text-orange-800 dark:bg-orange-950/60 dark:text-orange-300">
                        <Clock className="w-3 h-3" /> 종료미기재 {missingEndCount}명 · 일괄 퇴근:
                      </span>
                      {['17:00', '18:00', '19:00'].map((t) => (
                        <button
                          key={t}
                          type="button"
                          onClick={() => fillMissingEndTime(sheet.draftId, t)}
                          className={`text-[10px] font-black px-2 py-0.5 rounded-md border transition-colors cursor-pointer ${
                            isLight
                              ? 'bg-white border-orange-300 text-orange-800 hover:bg-orange-100'
                              : 'bg-zinc-900 border-orange-700/70 text-orange-300 hover:bg-orange-950/60'
                          }`}
                        >
                          {t}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                {absentRows.length > 0 && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => updateSheet(sheet.draftId, { showAbsent: !sheet.showAbsent })}
                    className="h-8 px-2.5 text-[11px] font-bold gap-1 cursor-pointer"
                  >
                    {sheet.showAbsent ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                    휴무 {sheet.showAbsent ? '숨김' : '보기'}
                  </Button>
                )}
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => addEntryToSheet(sheet.draftId)}
                  className="h-8 px-2.5 text-[11px] font-bold gap-1 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" /> 행
                </Button>
                <Button
                  type="button"
                  size="sm"
                  disabled={sheet.saving}
                  onClick={() => handleSaveOne(sheet)}
                  className="h-8 px-3 bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-black gap-1 cursor-pointer"
                >
                  {sheet.saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                  저장
                </Button>
                <button
                  type="button"
                  onClick={() => removeSheet(sheet.draftId)}
                  className="w-8 h-8 rounded-lg text-rose-500 hover:bg-rose-500/10 flex items-center justify-center cursor-pointer"
                  title="이 장 제거"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => updateSheet(sheet.draftId, { expanded: !sheet.expanded })}
                  className="w-8 h-8 rounded-lg hover:bg-muted flex items-center justify-center cursor-pointer"
                >
                  {sheet.expanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                </button>
              </div>
            </div>

            {sheet.expanded && (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[1060px] text-[11px] border-collapse">
                  <thead>
                    <tr className={isLight ? 'bg-slate-100 text-slate-700' : 'bg-zinc-800 text-zinc-200'}>
                      <th className="p-2 text-left font-black w-[78px]">성명</th>
                      <th className="p-2 text-left font-black w-[138px]">분류(규칙자동)</th>
                      <th className="p-2 text-left font-black w-[74px]">호선</th>
                      <th className="p-2 text-left font-black w-[78px]">BLK No.</th>
                      <th className="p-2 text-left font-black w-[72px]">파트</th>
                      <th className="p-2 text-left font-black w-[112px]">팀 / 반장</th>
                      <th className="p-2 text-left font-black w-[64px]">구분</th>
                      <th className="p-2 text-left font-black w-[72px]">시작</th>
                      <th className="p-2 text-left font-black w-[72px]">종료</th>
                      <th className="p-2 text-right font-black w-[58px]">시수</th>
                      <th className="p-2 text-left font-black">원래지시 / 변경내용 / 비고</th>
                      <th className="p-2 text-center font-black w-[36px]">상태</th>
                      <th className="p-2 text-center font-black w-[36px]">삭제</th>
                    </tr>
                  </thead>
                  <tbody>
                    {visibleEntries.map((entry) => {
                      const tradeTeams = getTradeTeams(config, entry.trade);
                      const cat = entry.recordCategory || 'NORMAL';
                      const isLow = entry.confidence === 'LOW' && cat !== 'ABSENT';
                      const isAbsent = cat === 'ABSENT';
                      return (
                        <tr
                          key={entry.id}
                          className={`border-t border-border/50 ${
                            isLow
                              ? isLight
                                ? 'bg-amber-50/70'
                                : 'bg-amber-950/20'
                              : isAbsent
                              ? isLight
                                ? 'bg-slate-50/80 opacity-70'
                                : 'bg-zinc-900/40 opacity-70'
                              : ''
                          }`}
                        >
                          <td className="p-1">
                            <input
                              type="text"
                              value={entry.workerName || ''}
                              onChange={(e) => updateEntry(sheet.draftId, entry.id, { workerName: e.target.value })}
                              className={`w-full h-7 rounded-lg border px-1.5 font-bold ${inputCls}`}
                            />
                          </td>
                          <td className="p-1">
                            <select
                              value={cat}
                              onChange={(e) =>
                                updateEntry(sheet.draftId, entry.id, {
                                  recordCategory: e.target.value as EfficiencyRecordCategory,
                                })
                              }
                              className={`w-full h-7 rounded-lg border px-1 font-bold text-[10px] ${CAT_BADGE[cat]}`}
                            >
                              {(Object.keys(RECORD_CATEGORY_LABELS) as EfficiencyRecordCategory[]).map((k) => (
                                <option key={k} value={k}>
                                  {RECORD_CATEGORY_LABELS[k]}
                                </option>
                              ))}
                            </select>
                          </td>
                          <td className="p-1">
                            <input
                              type="text"
                              disabled={isAbsent}
                              value={entry.shipNo}
                              placeholder="8422"
                              onChange={(e) =>
                                updateEntry(sheet.draftId, entry.id, { shipNo: e.target.value.toUpperCase() })
                              }
                              className={`w-full h-7 rounded-lg border px-1.5 font-bold ${inputCls}`}
                            />
                          </td>
                          <td className="p-1">
                            <input
                              type="text"
                              disabled={isAbsent}
                              value={entry.blockNo}
                              placeholder="S73P"
                              onChange={(e) =>
                                updateEntry(sheet.draftId, entry.id, { blockNo: e.target.value.toUpperCase() })
                              }
                              className={`w-full h-7 rounded-lg border px-1.5 font-bold ${inputCls}`}
                            />
                          </td>
                          <td className="p-1">
                            <select
                              disabled={isAbsent}
                              value={entry.trade}
                              onChange={(e) =>
                                updateEntry(sheet.draftId, entry.id, { trade: e.target.value as EfficiencyTradeKey })
                              }
                              className={`w-full h-7 rounded-lg border px-1 font-bold ${inputCls}`}
                            >
                              {EFFICIENCY_TRADE_ORDER.map((t) => (
                                <option key={t} value={t}>
                                  {EFFICIENCY_TRADE_META[t].label}
                                </option>
                              ))}
                            </select>
                          </td>
                          <td className="p-1">
                            {tradeTeams.length > 0 ? (
                              <select
                                disabled={isAbsent}
                                value={entry.teamId}
                                onChange={(e) => updateEntry(sheet.draftId, entry.id, { teamId: e.target.value })}
                                className={`w-full h-7 rounded-lg border px-1 font-bold ${inputCls}`}
                              >
                                {tradeTeams.map((t) => (
                                  <option key={t.id} value={t.id}>
                                    {t.label}
                                  </option>
                                ))}
                              </select>
                            ) : (
                              <span className="px-1.5 text-[10px] text-muted-foreground font-bold">단일</span>
                            )}
                          </td>
                          <td className="p-1">
                            <select
                              disabled={isAbsent}
                              value={entry.workerType || ''}
                              onChange={(e) =>
                                updateEntry(sheet.draftId, entry.id, {
                                  workerType: (e.target.value || undefined) as EfficiencyWorkerType | undefined,
                                })
                              }
                              className={`w-full h-7 rounded-lg border px-1 text-[10px] ${inputCls}`}
                            >
                              <option value="">-</option>
                              <option value="DIRECT">본공</option>
                              <option value="OUTSOURCE">물량</option>
                            </select>
                          </td>
                          <td className="p-1">
                            <input
                              type="text"
                              disabled={isAbsent}
                              value={entry.startTime || ''}
                              placeholder="08:00"
                              onChange={(e) => updateEntry(sheet.draftId, entry.id, { startTime: e.target.value })}
                              className={`w-full h-7 rounded-lg border px-1.5 text-center tabular-nums ${inputCls}`}
                            />
                          </td>
                          <td className="p-1">
                            <input
                              type="text"
                              disabled={isAbsent}
                              value={entry.endTime || ''}
                              placeholder="17:00"
                              onChange={(e) => updateEntry(sheet.draftId, entry.id, { endTime: e.target.value })}
                              className={`w-full h-7 rounded-lg border px-1.5 text-center tabular-nums ${inputCls}`}
                            />
                          </td>
                          <td className="p-1">
                            <input
                              type="number"
                              disabled={isAbsent}
                              step="0.5"
                              min="0"
                              value={entry.hours}
                              onChange={(e) =>
                                updateEntry(sheet.draftId, entry.id, { hours: Number(e.target.value) })
                              }
                              className={`w-full h-7 rounded-lg border px-1.5 text-right font-black tabular-nums ${inputCls}`}
                            />
                          </td>
                          <td className="p-1">
                            <div className="space-y-0.5">
                              {(entry.originalInstruction || entry.changedInstruction) && (
                                <p className="text-[10px] text-muted-foreground truncate max-w-[260px]">
                                  {entry.originalInstruction && `지시: ${entry.originalInstruction}`}
                                  {entry.changedInstruction && (
                                    <span className="text-indigo-600 dark:text-indigo-400 font-bold">
                                      {' '}
                                      → 변경: {entry.changedInstruction}
                                    </span>
                                  )}
                                </p>
                              )}
                              <input
                                type="text"
                                value={entry.note || ''}
                                placeholder="비고"
                                onChange={(e) => updateEntry(sheet.draftId, entry.id, { note: e.target.value })}
                                className={`w-full h-6 rounded border px-1.5 text-[10px] ${inputCls}`}
                              />
                            </div>
                          </td>
                          <td className="p-1 text-center">
                            {isLow ? (
                              <span title="원본 사진과 대조 확인 필요">
                                <AlertTriangle className="w-3.5 h-3.5 text-amber-500 mx-auto" />
                              </span>
                            ) : (
                              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 mx-auto" />
                            )}
                          </td>
                          <td className="p-1 text-center">
                            <button
                              type="button"
                              onClick={() => removeEntry(sheet.draftId, entry.id)}
                              className="w-7 h-7 rounded-lg inline-flex items-center justify-center text-rose-500 hover:bg-rose-500/10 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        );
      })}

      {/* 원본 사진 확대 모달 */}
      {zoomPhoto && (
        <div
          onClick={() => setZoomPhoto(null)}
          className="fixed inset-0 z-50 bg-black/85 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-zinc-950 border border-zinc-700 rounded-2xl p-4 max-w-4xl w-full space-y-3"
          >
            <div className="flex items-center justify-between text-white">
              <span className="text-sm font-black truncate">{zoomPhoto.title}</span>
              <button
                onClick={() => setZoomPhoto(null)}
                className="w-8 h-8 rounded-full bg-zinc-800 flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="max-h-[80vh] overflow-auto rounded-xl bg-white">
              <img src={zoomPhoto.src} alt={zoomPhoto.title} className="w-full h-auto block" />
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
