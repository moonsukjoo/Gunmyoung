import React, { useMemo, useState } from 'react';
import {
  BlockEfficiencyDailyLog,
  EFFICIENCY_TRADE_META,
  EfficiencyTradeKey,
} from '../types';
import { deleteDailyLog, formatHours } from '../services/blockEfficiencyService';
import {
  Trash2,
  Search,
  Camera,
  ClipboardPaste,
  Edit3,
  ChevronDown,
  ChevronUp,
  X,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { toast } from 'sonner';

interface BlockEfficiencyLogsPanelProps {
  logs: BlockEfficiencyDailyLog[];
  isLight: boolean;
  onRefresh: () => void;
}

export const BlockEfficiencyLogsPanel: React.FC<BlockEfficiencyLogsPanelProps> = ({
  logs,
  isLight,
  onRefresh,
}) => {
  const [search, setSearch] = useState('');
  const [expandedId, setExpandedId] = useState<string | null>(logs[0]?.id || null);
  const [previewImg, setPreviewImg] = useState<{ src: string; title: string } | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const filteredLogs = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return logs;
    return logs.filter(
      (log) =>
        (log.title || '').toLowerCase().includes(q) ||
        (log.workDate || '').includes(q) ||
        (log.photoFileName || '').toLowerCase().includes(q) ||
        (log.entries || []).some(
          (e) =>
            (e.shipNo || '').toLowerCase().includes(q) ||
            (e.blockNo || '').toLowerCase().includes(q) ||
            (e.teamLabel || '').toLowerCase().includes(q) ||
            (e.workerName || '').toLowerCase().includes(q)
        )
    );
  }, [logs, search]);

  const handleDeleteLog = async (log: BlockEfficiencyDailyLog) => {
    if (!window.confirm(`"${log.title || log.workDate}" 기록(${log.entryCount}건, ${log.totalHours}H)을 삭제하시겠습니까?`)) {
      return;
    }
    setDeletingId(log.id);
    try {
      await deleteDailyLog(log.id);
      toast.success('기록이 삭제되었습니다.');
      onRefresh();
    } catch (err) {
      console.error(err);
      toast.error('삭제 중 오류가 발생했습니다.');
    } finally {
      setDeletingId(null);
    }
  };

  const cardCls = isLight ? 'bg-white border-slate-200' : 'bg-zinc-900/70 border-zinc-800';

  return (
    <div className="space-y-3">
      <div className={`rounded-2xl border p-3.5 flex flex-wrap items-center justify-between gap-2 ${cardCls}`}>
        <div className="relative flex-1 min-w-[220px] max-w-md">
          <Search className="w-4 h-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="일자, 호선, BLK No., 반장명, 작업자 검색..."
            className={`w-full h-9 rounded-xl border pl-9 pr-3 text-xs font-medium ${
              isLight ? 'bg-slate-50 border-slate-300 text-slate-900' : 'bg-zinc-950 border-zinc-700 text-white'
            }`}
          />
        </div>
        <span className="text-xs font-bold text-muted-foreground">
          총 {filteredLogs.length}건 문서 누적 저장됨
        </span>
      </div>

      {filteredLogs.length === 0 ? (
        <div className={`rounded-2xl border p-12 text-center ${cardCls}`}>
          <p className="text-sm font-black">저장된 일별 출면부 기록이 없습니다.</p>
          <p className="text-xs text-muted-foreground mt-1">
            [출면부 사진 업로드 (AI)] 탭에서 매일 기록을 저장하면 이곳에 날짜별로 쌓입니다.
          </p>
        </div>
      ) : (
        filteredLogs.map((log) => {
          const isExpanded = expandedId === log.id;
          const badgeIcon =
            log.sourceType === 'PHOTO_AI' ? (
              <Camera className="w-3.5 h-3.5" />
            ) : log.sourceType === 'PASTE' ? (
              <ClipboardPaste className="w-3.5 h-3.5" />
            ) : (
              <Edit3 className="w-3.5 h-3.5" />
            );
          const badgeLabel =
            log.sourceType === 'PHOTO_AI'
              ? '사진 AI'
              : log.sourceType === 'PASTE'
              ? '붙여넣기'
              : '수기';

          return (
            <div key={log.id} className={`rounded-2xl border overflow-hidden ${cardCls}`}>
              <div
                onClick={() => setExpandedId(isExpanded ? null : log.id)}
                className="p-4 flex flex-wrap items-center justify-between gap-3 cursor-pointer hover:bg-muted/30 transition-colors"
              >
                <div className="flex items-center gap-3 min-w-0">
                  {log.photoThumbnailUrl ? (
                    <img
                      src={log.photoThumbnailUrl}
                      alt={log.title || log.workDate}
                      onClick={(e) => {
                        e.stopPropagation();
                        setPreviewImg({
                          src: log.photoThumbnailUrl!,
                          title: log.title || log.workDate,
                        });
                      }}
                      className="w-12 h-12 rounded-xl object-cover border border-border shrink-0 cursor-zoom-in"
                    />
                  ) : (
                    <div
                      className={`w-12 h-12 rounded-xl flex items-center justify-center shrink-0 ${
                        isLight ? 'bg-indigo-100 text-indigo-700' : 'bg-indigo-950/60 text-indigo-300'
                      }`}
                    >
                      {badgeIcon}
                    </div>
                  )}
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-sm font-black truncate">{log.title || `${log.workDate} 기록`}</span>
                      <span
                        className={`inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full ${
                          log.sourceType === 'PHOTO_AI'
                            ? 'bg-indigo-100 text-indigo-700 dark:bg-indigo-500/20 dark:text-indigo-300'
                            : 'bg-slate-100 text-slate-700 dark:bg-zinc-800 dark:text-zinc-300'
                        }`}
                      >
                        {badgeIcon}
                        {badgeLabel}
                      </span>
                    </div>
                    <p className="text-[11px] text-muted-foreground font-medium mt-0.5">
                      기준일: {log.workDate}
                      {log.teamHeader ? ` · ${log.teamHeader}` : ''}
                      {log.supervisorName ? ` · 감독: ${log.supervisorName}` : ''}
                      {` · ${log.entryCount}행`}
                      {log.absentCount ? ` (휴무 ${log.absentCount}명)` : ''}
                      {log.excludedHours ? ` · 제외 ${formatHours(log.excludedHours, false)}H` : ''}
                      {` · 등록: ${log.uploadedByName}`}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-3">
                  <span className="text-sm font-black tabular-nums text-indigo-600 dark:text-indigo-400">
                    {formatHours(log.totalHours, false)}H
                  </span>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={deletingId === log.id}
                    onClick={(e) => {
                      e.stopPropagation();
                      handleDeleteLog(log);
                    }}
                    className="h-8 px-2.5 text-rose-500 hover:bg-rose-500/10 border-rose-500/20 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </Button>
                  {isExpanded ? (
                    <ChevronUp className="w-4 h-4 text-muted-foreground" />
                  ) : (
                    <ChevronDown className="w-4 h-4 text-muted-foreground" />
                  )}
                </div>
              </div>

              {isExpanded && (
                <div className="border-t border-border/60 overflow-x-auto">
                  <table className="w-full min-w-[780px] text-xs border-collapse">
                    <thead>
                      <tr className={isLight ? 'bg-slate-50 text-slate-600' : 'bg-zinc-950 text-zinc-400'}>
                        <th className="p-2 text-left font-bold">성명</th>
                        <th className="p-2 text-left font-bold">구분</th>
                        <th className="p-2 text-left font-bold">호선 / BLK</th>
                        <th className="p-2 text-left font-bold">파트 / 팀</th>
                        <th className="p-2 text-center font-bold">시간대</th>
                        <th className="p-2 text-right font-bold">시수(H)</th>
                        <th className="p-2 text-left font-bold">지시 / 변경내용</th>
                        <th className="p-2 text-left font-bold">비고</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(log.entries || []).map((e) => {
                        const cat = e.recordCategory || 'NORMAL';
                        const catLabel =
                          cat === 'NORMAL'
                            ? '정상'
                            : cat === 'SUPPORT'
                            ? '지원'
                            : cat === 'AS'
                            ? 'A/S'
                            : cat === 'EXCLUDED'
                            ? '제외'
                            : '휴무';
                        return (
                          <tr key={e.id} className={`border-t border-border/40 ${cat === 'ABSENT' ? 'opacity-60' : ''}`}>
                            <td className="p-2 font-bold whitespace-nowrap">{e.workerName || '-'}</td>
                            <td className="p-2 whitespace-nowrap font-bold">{catLabel}</td>
                            <td className="p-2 font-bold text-indigo-600 dark:text-indigo-400 whitespace-nowrap">
                              {e.shipNo || e.blockNo ? `${e.shipNo} ${e.blockNo}` : '-'}
                            </td>
                            <td className="p-2 whitespace-nowrap">
                              {cat === 'ABSENT'
                                ? '-'
                                : `${EFFICIENCY_TRADE_META[e.trade as EfficiencyTradeKey]?.label || e.trade} / ${e.teamLabel}`}
                            </td>
                            <td className="p-2 text-center tabular-nums whitespace-nowrap">
                              {e.startTime || e.endTime ? `${e.startTime || ''}~${e.endTime || ''}` : '-'}
                            </td>
                            <td className="p-2 text-right font-black tabular-nums">{formatHours(e.hours, false)}</td>
                            <td className="p-2 text-[11px]">
                              {e.originalInstruction || ''}
                              {e.changedInstruction ? ` → ${e.changedInstruction}` : ''}
                            </td>
                            <td className="p-2 text-muted-foreground">{e.note || '-'}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          );
        })
      )}

      {/* 썸네일 확대 모달 */}
      {previewImg && (
        <div
          onClick={() => setPreviewImg(null)}
          className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-zinc-950 border border-zinc-700 rounded-2xl p-4 max-w-2xl w-full space-y-3"
          >
            <div className="flex items-center justify-between text-white">
              <span className="text-sm font-black truncate">{previewImg.title}</span>
              <button
                onClick={() => setPreviewImg(null)}
                className="w-8 h-8 rounded-full bg-zinc-800 flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <img src={previewImg.src} alt={previewImg.title} className="w-full max-h-[75vh] object-contain rounded-xl bg-white" />
          </div>
        </div>
      )}
    </div>
  );
};
