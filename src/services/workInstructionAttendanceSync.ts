import { collection, doc, getDocs, setDoc } from 'firebase/firestore';
import { parseISO } from 'date-fns';
import { db } from '@/firebase';
import { checkIsSpecialDay } from '@/lib/holidays';
import {
  BlockEfficiencyDailyLog,
  BlockEfficiencyEntry,
  UserProfile,
} from '@/types';
import { normalizeClockTime } from './blockEfficiencyService';

export interface WorkInstructionAttendanceCalc {
  shouldSync: boolean;
  status: 'PRESENT' | 'ABSENT';
  clockInIso: string;
  clockOutIso?: string;
  startTime: string;
  endTime: string;
  rawRegularHours: number;
  rawOvertimeHours: number;
  workHours: number;
  overtimeHours: number;
  totalRecognizedHours: number;
  overtimeMultiplier: number;
  isSpecialDay: boolean;
  specialDayLabel?: string;
  memoSummary: string;
}

export interface SyncAttendanceResult {
  totalWorkersProcessed: number;
  matchedCount: number;
  syncedNames: string[];
  skippedNoEndTime: string[];
  unmatchedNames: string[];
  failedNames: { name: string; error: string }[];
}

const round1 = (n: number): number => Math.round(n * 10) / 10;

const parseTimeToMinutes = (raw?: string): number | null => {
  const norm = normalizeClockTime(raw);
  const m = norm.match(/^(\d{2}):(\d{2})$/);
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2]);
};

const makeLocalIsoOnDate = (dateStr: string, minutesFromMidnight: number): string => {
  const [y, m, d] = dateStr.split('-').map(Number);
  const hh = Math.floor(minutesFromMidnight / 60);
  const mm = minutesFromMidnight % 60;
  const dt = new Date(y, (m || 1) - 1, d || 1, hh, mm, 0, 0);
  return dt.toISOString();
};

/**
 * 작업지시서 개인 근태시간 계산 규칙:
 * - 평일 기본(08:00~17:00, 점심 12:00~13:00 제외): 최대 8.0H
 * - 토요일 / 일요일 / 공휴일(대체공휴일·수동 지정 특별근무일 포함):
 *   기본근무 1.5배 -> 08:00~17:00 = 12.0H!
 * - 잔업(17:00 이후 근무시간): 0.5배 가산(총 1.5배 인정)
 *   예) 18:00 퇴근 -> 실제잔업 1.0H × 1.5 = 1.5H
 *   예) 19:00 퇴근 -> 실제잔업 2.0H × 1.5 = 3.0H
 *   예) 20:00 퇴근 -> 실제잔업 3.0H × 1.5 = 4.5H
 */
export const calculateWorkInstructionAttendance = (params: {
  workDate: string;
  startTime?: string;
  endTime?: string;
  isAbsent?: boolean;
  specialDates?: Record<string, any>;
}): WorkInstructionAttendanceCalc => {
  const { workDate, isAbsent, specialDates = {} } = params;
  const dateObj = parseISO(workDate);
  const specialInfo = isNaN(dateObj.getTime())
    ? { isSpecial: false as boolean, label: undefined }
    : checkIsSpecialDay(dateObj, specialDates);
  const isSpecialDay = specialInfo.isSpecial;
  const specialDayLabel = specialInfo.label;

  const startStr = normalizeClockTime(params.startTime) || '08:00';
  const endStr = normalizeClockTime(params.endTime);

  if (isAbsent) {
    return {
      shouldSync: true,
      status: 'ABSENT',
      clockInIso: '',
      startTime: '',
      endTime: '',
      rawRegularHours: 0,
      rawOvertimeHours: 0,
      workHours: 0,
      overtimeHours: 0,
      totalRecognizedHours: 0,
      overtimeMultiplier: 1.5,
      isSpecialDay,
      specialDayLabel,
      memoSummary: '작업지시서 자동반영 (휴무/연차)',
    };
  }

  const startMin = parseTimeToMinutes(startStr);
  const endMin = parseTimeToMinutes(endStr);
  if (startMin === null || endMin === null || endMin <= startMin) {
    return {
      shouldSync: false,
      status: 'PRESENT',
      clockInIso: '',
      startTime: startStr,
      endTime: endStr,
      rawRegularHours: 0,
      rawOvertimeHours: 0,
      workHours: 0,
      overtimeHours: 0,
      totalRecognizedHours: 0,
      overtimeMultiplier: 1.5,
      isSpecialDay,
      specialDayLabel,
      memoSummary: '종료시간 미기재 (반영 보류)',
    };
  }

  // 기본근무 구간: 08:00(480) ~ 17:00(1020), 점심 12:00(720) ~ 13:00(780) 제외
  const coreStart = 8 * 60;
  const coreEnd = 17 * 60;
  const lunchStart = 12 * 60;
  const lunchEnd = 13 * 60;

  const regStart = Math.max(startMin, coreStart);
  const regEnd = Math.min(endMin, coreEnd);
  let regMinutes = 0;
  if (regEnd > regStart) {
    regMinutes = regEnd - regStart;
    const lStart = Math.max(regStart, lunchStart);
    const lEnd = Math.min(regEnd, lunchEnd);
    if (lEnd > lStart) {
      regMinutes -= lEnd - lStart;
    }
  }
  const rawRegularHours = round1(Math.max(0, regMinutes / 60));

  // 잔업 구간: 17:00(1020) 이후 실제 근무시간 (예: 18:00 -> 1.0H, 19:00 -> 2.0H)
  const rawOtMinutes = endMin > coreEnd ? endMin - Math.max(startMin, coreEnd) : 0;
  const rawOvertimeHours = round1(Math.max(0, rawOtMinutes / 60));

  // 토·일·공휴일: 기본근무 × 1.5 (08:00~17:00 = 12.0H!)
  const regMultiplier = isSpecialDay ? 1.5 : 1.0;
  // 잔업: +0.5배 가산 = × 1.5 인정!
  const overtimeMultiplier = 1.5;

  const workHours = round1(rawRegularHours * regMultiplier);
  const overtimeHours = round1(rawOvertimeHours * overtimeMultiplier);
  const totalRecognizedHours = round1(workHours + overtimeHours);

  const dayTag = isSpecialDay ? `${specialDayLabel || '주말/공휴일'} 1.5배` : '평일';
  const otTag =
    rawOvertimeHours > 0
      ? `잔업 ${rawOvertimeHours}h(×1.5=${overtimeHours}h)`
      : '잔업 없음';

  return {
    shouldSync: true,
    status: 'PRESENT',
    clockInIso: makeLocalIsoOnDate(workDate, startMin),
    clockOutIso: makeLocalIsoOnDate(workDate, endMin),
    startTime: startStr,
    endTime: endStr,
    rawRegularHours,
    rawOvertimeHours,
    workHours,
    overtimeHours,
    totalRecognizedHours,
    overtimeMultiplier,
    isSpecialDay,
    specialDayLabel,
    memoSummary: `작업지시서(${dayTag}) ${startStr}~${endStr} · 기본 ${workHours}h · ${otTag}`,
  };
};

/** 사람 이름 정규화 (접두어 본)/물), 공백, (인) 제거) */
export const normalizePersonName = (raw?: string): string =>
  String(raw || '')
    .replace(/^(본|물|외|직)\s*\)\s*/g, '')
    .replace(/\(인\)/g, '')
    .replace(/\([^)]*\)/g, '')
    .replace(/\s+/g, '')
    .trim()
    .toLowerCase();

/** 작업지시서 성명을 users 컬렉션 직원 계정과 매칭 */
export const matchWorkerToUser = (
  workerName: string,
  users: UserProfile[]
): UserProfile | null => {
  const target = normalizePersonName(workerName);
  if (!target || target === '(비어있음)' || target === '비어있음') return null;

  const exactMatches = users.filter((u) => normalizePersonName(u.displayName) === target);
  if (exactMatches.length === 1) return exactMatches[0];
  if (exactMatches.length > 1) {
    const active = exactMatches.find((u) => u.status === 'ACTIVE' || !u.status);
    return active || exactMatches[0];
  }
  return null;
};

const fetchUsersAndSpecialDates = async (): Promise<{
  users: UserProfile[];
  specialDates: Record<string, any>;
}> => {
  const [usersSnap, specialSnap] = await Promise.all([
    getDocs(collection(db, 'users')),
    getDocs(collection(db, 'specialDates')),
  ]);
  const users = usersSnap.docs.map((d) => ({ uid: d.id, ...(d.data() as Omit<UserProfile, 'uid'>) }));
  const specialDates: Record<string, any> = {};
  specialSnap.docs.forEach((d) => {
    const data = d.data();
    if (data?.date) specialDates[data.date] = data;
  });
  return { users, specialDates };
};

interface AggregatedWorkerDay {
  workDate: string;
  workerName: string;
  earliestStart: string;
  latestEnd: string;
  isExplicitAbsent: boolean;
  hasActiveWork: boolean;
  ships: Set<string>;
  blocks: Set<string>;
  sourceLogId?: string;
}

const isExplicitAbsentText = (e: BlockEfficiencyEntry): boolean => {
  const txt = `${e.appliedInstruction || ''} ${e.originalInstruction || ''} ${e.changedInstruction || ''}`
    .replace(/\s+/g, '');
  return /^(휴무|연차|결근|병가|월차|휴가|공휴)/.test(txt);
};

const stripUndefinedShallow = (obj: Record<string, any>): Record<string, any> => {
  const out: Record<string, any> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) out[k] = v;
  }
  return out;
};

const syncAggregatedList = async (
  aggregated: AggregatedWorkerDay[],
  users: UserProfile[],
  specialDates: Record<string, any>
): Promise<SyncAttendanceResult> => {
  const result: SyncAttendanceResult = {
    totalWorkersProcessed: aggregated.length,
    matchedCount: 0,
    syncedNames: [],
    skippedNoEndTime: [],
    unmatchedNames: [],
    failedNames: [],
  };

  const nowIso = new Date().toISOString();

  for (const item of aggregated) {
    const label = `${item.workerName}`;
    // 휴무 문구 없이 빈 행(관리감독자 등)이면 기존 GPS/수기 근태를 덮어쓰지 않고 스킵
    if (!item.hasActiveWork && !item.isExplicitAbsent) continue;

    const matchedUser = matchWorkerToUser(item.workerName, users);
    if (!matchedUser) {
      if (!result.unmatchedNames.includes(label)) result.unmatchedNames.push(label);
      continue;
    }

    const calc = calculateWorkInstructionAttendance({
      workDate: item.workDate,
      startTime: item.earliestStart || '08:00',
      endTime: item.latestEnd,
      isAbsent: !item.hasActiveWork && item.isExplicitAbsent,
      specialDates,
    });

    if (!calc.shouldSync) {
      if (!result.skippedNoEndTime.includes(label)) result.skippedNoEndTime.push(label);
      continue;
    }

    const docId = `${matchedUser.uid}_${item.workDate}`;
    const shipList = Array.from(item.ships).filter(Boolean).join(', ');
    const blockList = Array.from(item.blocks).filter(Boolean).join(', ');
    const siteTag = [shipList, blockList].filter(Boolean).join(' ');
    const memo = siteTag ? `${calc.memoSummary} · ${siteTag}` : calc.memoSummary;

    const payload = stripUndefinedShallow({
      uid: matchedUser.uid,
      userName: matchedUser.displayName || item.workerName,
      departmentId: matchedUser.departmentId || '',
      departmentName: matchedUser.departmentName || '',
      date: item.workDate,
      clockIn: calc.clockInIso,
      clockOut: calc.clockOutIso ?? null,
      status: calc.status,
      workHours: calc.workHours,
      overtimeHours: calc.overtimeHours,
      rawRegularHours: calc.rawRegularHours,
      rawOvertimeHours: calc.rawOvertimeHours,
      overtimeMultiplier: calc.overtimeMultiplier,
      isSpecialDay: calc.isSpecialDay,
      specialDayLabel: calc.specialDayLabel || '',
      shipNo: shipList,
      blockNo: blockList,
      memo,
      source: 'WORK_INSTRUCTION',
      workInstructionLogId: item.sourceLogId || '',
      syncedAt: nowIso,
    });

    try {
      await setDoc(doc(db, 'attendance', docId), payload, { merge: true });
      result.matchedCount += 1;
      if (!result.syncedNames.includes(label)) result.syncedNames.push(label);
    } catch (err: any) {
      console.error(`Attendance sync failed for ${label} (${docId}):`, err);
      result.failedNames.push({ name: label, error: err?.message || '저장 실패' });
    }
  }

  return result;
};

const aggregateFromLogs = (
  logs: { workDate: string; entries: BlockEfficiencyEntry[]; id?: string }[]
): AggregatedWorkerDay[] => {
  const map = new Map<string, AggregatedWorkerDay>();

  for (const log of logs) {
    const fallbackDate = log.workDate;
    for (const e of log.entries || []) {
      const name = String(e.workerName || '').trim();
      const normName = normalizePersonName(name);
      if (!normName || normName === '비어있음') continue;

      const workDate = /^\d{4}-\d{2}-\d{2}$/.test(e.workDate || '') ? e.workDate : fallbackDate;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(workDate)) continue;

      const key = `${workDate}__${normName}`;
      const existing = map.get(key) || {
        workDate,
        workerName: name,
        earliestStart: '',
        latestEnd: '',
        isExplicitAbsent: false,
        hasActiveWork: false,
        ships: new Set<string>(),
        blocks: new Set<string>(),
        sourceLogId: log.id,
      };

      const isAbsentRow = e.recordCategory === 'ABSENT';
      if (isAbsentRow) {
        if (isExplicitAbsentText(e)) existing.isExplicitAbsent = true;
      } else {
        existing.hasActiveWork = true;
        const st = normalizeClockTime(e.startTime) || '08:00';
        const et = normalizeClockTime(e.endTime);
        if (!existing.earliestStart || (parseTimeToMinutes(st) ?? 9999) < (parseTimeToMinutes(existing.earliestStart) ?? 9999)) {
          existing.earliestStart = st;
        }
        if (et && (!existing.latestEnd || (parseTimeToMinutes(et) ?? -1) > (parseTimeToMinutes(existing.latestEnd) ?? -1))) {
          existing.latestEnd = et;
        }
        if (e.shipNo && e.shipNo !== '미지정') existing.ships.add(e.shipNo);
        if (e.blockNo && e.blockNo !== '미지정') existing.blocks.add(e.blockNo);
      }
      if (log.id) existing.sourceLogId = log.id;
      map.set(key, existing);
    }
  }

  return Array.from(map.values());
};

/** 단일 작업지시서 저장 직후 개인근태(`attendance`) 자동 매칭·반영 */
export const syncWorkInstructionToAttendance = async (params: {
  workDate: string;
  entries: BlockEfficiencyEntry[];
  sourceLogId?: string;
}): Promise<SyncAttendanceResult> => {
  const { users, specialDates } = await fetchUsersAndSpecialDates();
  const aggregated = aggregateFromLogs([
    { workDate: params.workDate, entries: params.entries, id: params.sourceLogId },
  ]);
  return syncAggregatedList(aggregated, users, specialDates);
};

/** 여러 작업지시서(일괄 저장 또는 월 전체 기존 출면부)를 개인근태(`attendance`)에 일괄 반영 */
export const syncDailyLogsToAttendance = async (
  logs: Pick<BlockEfficiencyDailyLog, 'id' | 'workDate' | 'entries'>[]
): Promise<SyncAttendanceResult> => {
  const { users, specialDates } = await fetchUsersAndSpecialDates();
  const aggregated = aggregateFromLogs(logs);
  return syncAggregatedList(aggregated, users, specialDates);
};
