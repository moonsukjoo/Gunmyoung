import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  query,
  setDoc,
  where,
} from 'firebase/firestore';
import { db } from '../firebase';
import {
  BlockEfficiencyBudget,
  BlockEfficiencyDailyLog,
  BlockEfficiencyEntry,
  BlockEfficiencyFooterStats,
  BlockEfficiencyShipSummaryItem,
  BlockEfficiencySupportSummaryItem,
  BlockEfficiencyTableResult,
  BlockEfficiencyTradeSummaryItem,
  ComputedBlockEfficiencyRow,
  EFFICIENCY_TRADE_META,
  EFFICIENCY_TRADE_ORDER,
  EfficiencyAsType,
  EfficiencyConfig,
  EfficiencyRecordCategory,
  EfficiencyTeamColumn,
  EfficiencyTradeKey,
  EfficiencyWorkerType,
} from '../types';

const CONFIG_COLLECTION = 'blockEfficiencyConfigs';
const BUDGET_COLLECTION = 'blockEfficiencyBudgets';
const DAILY_LOG_COLLECTION = 'blockEfficiencyDailyLogs';

/** KST 로컬 날짜 (YYYY-MM-DD) - UTC 어긋남 방지 */
export const getLocalDateStr = (date: Date = new Date()): string => {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
};

/** KST 로컬 월 (YYYY-MM) */
export const getLocalMonthStr = (date: Date = new Date()): string => {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
};

export const RECORD_CATEGORY_LABELS: Record<EfficiencyRecordCategory, string> = {
  NORMAL: '정상 실투입',
  SUPPORT: '지원작업',
  AS: 'A/S 작업',
  EXCLUDED: '실투 제외(크레인/정도)',
  ABSENT: '휴무/연차',
};

export const AS_TYPE_LABELS: Record<EfficiencyAsType, string> = {
  GEONMYEONG_ERROR: '건명 오작',
  DIRECT_REQUEST: '직영 오작 의뢰',
  OTHER: '기타 A/S',
};

/** Firestore setDoc은 undefined 필드를 허용하지 않으므로 재귀적으로 제거 */
const stripUndefined = <T,>(value: T): T => {
  if (Array.isArray(value)) {
    return value.map((item) => stripUndefined(item)) as unknown as T;
  }
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v === undefined) continue;
      out[k] = stripUndefined(v);
    }
    return out as T;
  }
  return value;
};

/** 문서 ID에 사용할 안전한 키 정규화 */
export const sanitizeKey = (val: string): string =>
  String(val || '')
    .trim()
    .toUpperCase()
    .replace(/[\\/#?[\]\s]+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '') || 'UNKNOWN';

export const normalizeShipNo = (val: string): string =>
  String(val || '').trim().toUpperCase().replace(/\s+/g, '');

export const normalizeBlockNo = (val: string): string =>
  String(val || '').trim().toUpperCase().replace(/\s+/g, '');

export const makeBudgetDocId = (month: string, shipNo: string, blockNo: string): string =>
  `${month}__${sanitizeKey(shipNo)}__${sanitizeKey(blockNo)}`;

export const makeRowKey = (shipNo: string, blockNo: string): string =>
  `${normalizeShipNo(shipNo)}__${normalizeBlockNo(blockNo)}`;

export const getDirectTeamId = (trade: EfficiencyTradeKey): string => `${trade}_direct`;

/** 시간 문자열 정규화 ("8" -> "08:00", "17.5" -> "17:30", "17:00" -> "17:00") */
export const normalizeClockTime = (raw?: string | number | null): string => {
  if (raw === null || raw === undefined) return '';
  const s = String(raw).trim();
  if (!s) return '';
  const hhmm = s.match(/^(\d{1,2})\s*[:시]\s*(\d{1,2})?/);
  if (hhmm) {
    const h = Math.min(24, Math.max(0, Number(hhmm[1])));
    const m = Math.min(59, Math.max(0, Number(hhmm[2] || 0)));
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
  }
  const num = Number(s.replace(/[^0-9.]/g, ''));
  if (Number.isFinite(num) && num >= 0 && num <= 24) {
    const h = Math.floor(num);
    const m = Math.round((num - h) * 60);
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
  }
  return s;
};

/**
 * 조선소 표준 시작~종료 시간 -> 투입 시수(H) 자동 계산
 * - 점심시간(12:00~13:00) 자동 차감: 08:00~17:00 = 8H, 08:00~18:00 = 9H, 08:00~19:00 = 10H
 * - 오전 반차(08:00~12:00) = 4H, 오후 출근(13:00~17:00) = 4H
 */
export const calcShipyardWorkHours = (
  startRaw?: string,
  endRaw?: string,
  deductLunch = true
): number => {
  const s = normalizeClockTime(startRaw);
  const e = normalizeClockTime(endRaw);
  if (!s || !e) return 0;

  const toMin = (t: string): number | null => {
    const m = t.match(/^(\d{2}):(\d{2})$/);
    if (!m) return null;
    return Number(m[1]) * 60 + Number(m[2]);
  };

  const sMin = toMin(s);
  const eMin = toMin(e);
  if (sMin === null || eMin === null || eMin <= sMin) return 0;

  let totalMin = eMin - sMin;
  if (deductLunch) {
    // 12:00(720) ~ 13:00(780) 겹치는 구간 자동 차감
    const overlap = Math.max(0, Math.min(eMin, 780) - Math.max(sMin, 720));
    totalMin -= overlap;
  }

  return Math.max(0, Math.round((totalMin / 60) * 100) / 100);
};

/** 외국인 성명 간이 판별 (베트남·중앙아시아 성명 패턴 포함) */
export const detectForeignWorker = (name?: string): boolean => {
  const n = String(name || '').trim().replace(/\s+/g, '');
  if (!n) return false;
  if (/[a-zA-Z]/.test(n)) return true;
  // 실제 출면부에서 확인된 베트남/우즈벡/중앙아시아 성명 및 대표 패턴
  if (
    /^(라지즈|오이벡|알리셰르|바흐리딘|에르킨존|샤흐조드|아지즈|울루그벡|파르호드|티무르|벡조드|딜쇼드|자혼기르|루스탐|사르도르|자파르|일홈|산자르|노디르)/.test(
      n
    )
  ) {
    return true;
  }
  return /^(웬|응우옌|마이|부이|팜|판반|쩐|레반|레안|레득|도안|응오|투안|디엡)/.test(n);
};

/** 동표(", 〃, '') 단독 표기 여부 판별 */
export const isDittoMark = (raw?: string): boolean => {
  const s = String(raw || '').trim();
  if (!s) return false;
  return /^["'”〃″`＇]+$/.test(s);
};

/** 칸 내부 화살표(→) 변경 지시 분리 (예: "8422 \" → N22(P) Item") */
export const splitInlineArrow = (
  originalInstruction: string,
  changedInstruction: string
): { orig: string; chg: string } => {
  const orig = String(originalInstruction || '').trim();
  const chg = String(changedInstruction || '').trim();
  if (chg || !orig.includes('→') && !orig.includes('->')) {
    return { orig, chg };
  }
  const parts = orig.split(/→|->/).map((p) => p.trim()).filter(Boolean);
  if (parts.length < 2) return { orig, chg };
  const left = parts[0];
  let right = parts.slice(1).join(' → ').trim();
  const leftShip = left.match(/\b([A-Z]\d{2,4}|\d{4})\b/i)?.[1]?.toUpperCase();
  const rightHasShip = /\b([A-Z]\d{2,4}|\d{4})\b/i.test(right);
  if (leftShip && !rightHasShip) {
    right = `${leftShip} ${right}`.trim();
  }
  return { orig: left, chg: right };
};

/** 작업지시내용/변경작업내용 텍스트에서 호선 + BLK No. 파싱 (예: "8422 S73P 취부", "4297 N22(P) Item") */
export const parseShipAndBlockFromText = (text?: string): { shipNo: string; blockNo: string } => {
  const raw = String(text || '').trim().toUpperCase();
  if (!raw) return { shipNo: '', blockNo: '' };
  // 괄호(N22(P) -> N22P) 및 따옴표(E11'C -> E11C) 제거
  const cleaned = raw
    .replace(/['"`]/g, '')
    .replace(/\(([A-Z])\)/g, '$1')
    .replace(/\s+/g, ' ');
  const m = cleaned.match(/([A-Z]\d{2,4}|\d{4})\s*[-_]?\s*([A-Z]\d{1,3}[A-Z]{0,2}(?:\/[A-Z])?)/);
  if (m) {
    return { shipNo: m[1], blockNo: m[2] };
  }
  return { shipNo: '', blockNo: '' };
};

/** 텍스트에서 블럭번호만 단독 추출 (예: "N22(P) Item" -> "N22P") */
export const parseBlockOnlyFromText = (text?: string): string => {
  const raw = String(text || '').trim().toUpperCase();
  if (!raw) return '';
  const cleaned = raw.replace(/['"`]/g, '').replace(/\(([A-Z])\)/g, '$1');
  const m = cleaned.match(/\b([A-Z]\d{1,3}[A-Z]{1,2}(?:\/[A-Z])?)\b/);
  return m ? m[1] : '';
};

/**
 * 엑셀 메모의 모든 현장 규칙을 자동 적용해 작업구분(NORMAL/SUPPORT/AS/EXCLUDED/ABSENT)을 분류한다.
 */
export const classifyWorkInstructionRule = (params: {
  originalInstruction?: string;
  changedInstruction?: string;
  teamHeader?: string;
  workerName?: string;
  startTime?: string;
  endTime?: string;
}): {
  recordCategory: EfficiencyRecordCategory;
  asType?: EfficiencyAsType;
  workerType?: EfficiencyWorkerType;
  isForeignWorker: boolean;
  appliedInstruction: string;
  autoNote: string;
  suggestedTrade?: EfficiencyTradeKey;
} => {
  const orig = String(params.originalInstruction || '').trim();
  const chg = String(params.changedInstruction || '').trim();
  const teamHdr = String(params.teamHeader || '').trim();
  const applied = chg || orig;
  const combined = `${chg} ${orig}`.replace(/\s+/g, '');
  const appliedNoSpace = applied.replace(/\s+/g, '');
  const isForeignWorker = detectForeignWorker(params.workerName);

  // 1. 휴무 / 연차 / 결근
  if (/^(휴무|연차|결근|병가|월차|휴가|공휴|미출근|조퇴휴무)/.test(appliedNoSpace) || (orig.replace(/\s+/g, '') === '휴무' && !chg)) {
    return {
      recordCategory: 'ABSENT',
      isForeignWorker,
      appliedInstruction: applied || '휴무',
      autoNote: '휴무/연차 자동분류',
    };
  }

  // 종료시간도 없고 작업내용도 없는 감독자 행
  if (!applied && !normalizeClockTime(params.endTime)) {
    return {
      recordCategory: 'ABSENT',
      isForeignWorker,
      appliedInstruction: '',
      autoNote: '미기재/관리감독자',
    };
  }

  // 2. A/S 작업 (별도 시트 관리: 건명 오작 / 직영 오작 의뢰)
  if (/(a\/s|에이에스|오작|하자보수)/i.test(combined)) {
    const asType: EfficiencyAsType = combined.includes('직영')
      ? 'DIRECT_REQUEST'
      : combined.includes('건명')
      ? 'GEONMYEONG_ERROR'
      : 'OTHER';
    return {
      recordCategory: 'AS',
      asType,
      isForeignWorker,
      appliedInstruction: applied,
      autoNote: `${AS_TYPE_LABELS[asType]} (별도 시트)`,
    };
  }

  // 3. 크레인, 정도, 대조4팀 마킹 -> 지원금 별도 수령으로 실투 제외!
  //    단, 변경작업내용이 명시적으로 의장탑재/취부/용접/탑재 등 본작업이면 원래 지시가 크레인/신호여도 안내 노트 부착
  const origIsCraneOrJungdo = /(크레인|c\/r|정도|신호)/i.test(orig.replace(/\s+/g, ''));
  const chgIsRealBlockWork = /(취부|용접|사상|의장|판계|히팅|곡직|탑재)/.test(chg.replace(/\s+/g, ''));
  const isDaejo4 = /대조\s*4/.test(`${teamHdr} ${applied}`);

  if (/(크레인|c\/r운전|정도작업|정도측정|정도확인|정도수정)/i.test(appliedNoSpace)) {
    return {
      recordCategory: 'EXCLUDED',
      isForeignWorker,
      appliedInstruction: applied,
      autoNote: /정도수정/.test(appliedNoSpace)
        ? '정도수정 (지원금 별도 - 실투 제외, 확인 필요)'
        : '크레인/정도 (지원금 별도 - 실투 제외)',
    };
  }
  if (origIsCraneOrJungdo && /크레인|정도/.test(orig)) {
    return {
      recordCategory: 'EXCLUDED',
      isForeignWorker,
      appliedInstruction: applied,
      autoNote: chgIsRealBlockWork
        ? '지시: 크레인/정도 → 변경작업 확인 필요 (지원금 별도 여부 점검)'
        : '크레인/정도 (지원금 별도 - 실투 제외)',
      suggestedTrade: chg.includes('의장') ? 'uijang' : chg.includes('탑재') ? 'chibu' : undefined,
    };
  }
  if (isDaejo4 && /마킹/.test(appliedNoSpace)) {
    return {
      recordCategory: 'EXCLUDED',
      isForeignWorker,
      appliedInstruction: applied,
      autoNote: '대조4팀 마킹 (지원금 별도 - 실투 제외)',
    };
  }

  // 4. 지원작업 (직영 지원, 개정도, 수중함, 판계 중조 ~~ 캐리)
  if (/수중함/.test(combined)) {
    return {
      recordCategory: 'SUPPORT',
      isForeignWorker,
      appliedInstruction: applied,
      autoNote: '수중함 (직영 지원 별도 정리)',
    };
  }
  if (/개정도/.test(combined) || /직영지원/.test(combined) || /지원작업/.test(combined)) {
    return {
      recordCategory: 'SUPPORT',
      isForeignWorker,
      appliedInstruction: applied,
      autoNote: '직영/개정도 지원작업 (별도 정리)',
    };
  }
  if (/판계/.test(appliedNoSpace) && (/중조/.test(appliedNoSpace) || /캐리/.test(appliedNoSpace))) {
    return {
      recordCategory: 'SUPPORT',
      isForeignWorker,
      appliedInstruction: applied,
      autoNote: '직영 중조 판계 캐리지 용접 (지원 별도 정리)',
      suggestedTrade: 'yongjeop',
    };
  }

  // 5. 일반 실투입 (혼합 시트 행별 직종 분리 포함: 용접1 내 곡직·사상·청소, 취부1 내 의장·러그·피스 등)
  let suggestedTrade: EfficiencyTradeKey | undefined;
  let autoNote = '';
  let workerType: EfficiencyWorkerType | undefined;

  if (chg && orig && chg !== orig) {
    autoNote = /신호/.test(orig)
      ? `지시: ${orig} → 변경적용 확인 필요`
      : `변경적용(원래: ${orig})`;
  }
  if (isDaejo4 && /의장/.test(appliedNoSpace)) {
    suggestedTrade = 'uijang';
    autoNote = [autoNote, '대조4팀 의장 분리'].filter(Boolean).join(' · ');
  } else if (isDaejo4 && /취부/.test(appliedNoSpace)) {
    suggestedTrade = 'chibu';
    workerType = 'DIRECT';
    autoNote = [autoNote, '대조4팀 취부 본공 포함'].filter(Boolean).join(' · ');
  } else if (/의장/.test(appliedNoSpace)) {
    suggestedTrade = 'uijang';
    autoNote = [autoNote, '의장 작업 분리'].filter(Boolean).join(' · ');
  } else if (/사상|그라인|청소/.test(appliedNoSpace)) {
    suggestedTrade = 'sasang';
    workerType = 'DIRECT';
    autoNote = [
      autoNote,
      /청소/.test(appliedNoSpace) && !/사상/.test(appliedNoSpace)
        ? '청소/사상 (용접본팀 이진국 소속)'
        : '사상팀 (용접본팀 이진국 소속)',
    ]
      .filter(Boolean)
      .join(' · ');
  } else if (/곡직|히팅|교정|정흥식/.test(appliedNoSpace)) {
    suggestedTrade = 'chibu';
    autoNote = [autoNote, '곡직,히팅 분리'].filter(Boolean).join(' · ');
  } else if (/용접|캐리|w\/d|아이템|item|검사준비|a\/t/i.test(appliedNoSpace)) {
    suggestedTrade = 'yongjeop';
  } else if (/판계/.test(appliedNoSpace)) {
    suggestedTrade = 'pange';
    autoNote = [autoNote, '판계 단독(건명 작업)'].filter(Boolean).join(' · ');
  } else if (/취부|러그|피스|지그|마킹|탑재/.test(appliedNoSpace)) {
    suggestedTrade = 'chibu';
  }

  if (isForeignWorker && !workerType) {
    autoNote = [autoNote, '외국인'].filter(Boolean).join(' · ');
  }

  return {
    recordCategory: 'NORMAL',
    workerType,
    isForeignWorker,
    appliedInstruction: applied,
    autoNote,
    suggestedTrade,
  };
};

/** 실제 현장 조직 구조에 맞춘 기본 팀·직장·팀장 컬럼 */
export const DEFAULT_EFFICIENCY_TEAMS: EfficiencyTeamColumn[] = [
  // 판계 (기본 단일 실투입)
  // 취부: 취부본팀 직장 최락권 / 취부물량팀장 이광일 / 곡직,히팅(정흥식)
  {
    id: 'chibu_choi',
    trade: 'chibu',
    label: '본) 최락권',
    groupType: 'DIRECT',
    keywords: ['최락권', '취부본팀', '본)최락권', '본사최락권', '직장최락권', '취부1'],
  },
  {
    id: 'chibu_lee_gi',
    trade: 'chibu',
    label: '물) 이광일',
    groupType: 'OUTSOURCE',
    keywords: ['이광일', '취부물량', '물)이광일', '물량이광일', '팀장이광일', '취부2', '취부3'],
  },
  {
    id: 'chibu_heating',
    trade: 'chibu',
    label: '곡직,히팅',
    groupType: 'SUB_PROCESS',
    keywords: ['곡직', '히팅', '곡직,히팅', '가열', '교정', '정흥식'],
  },
  // 용접: 용접본팀 직장 이진국 / 용접물량팀장 이하림
  {
    id: 'yongjeop_lee_jk',
    trade: 'yongjeop',
    label: '본) 이진국',
    groupType: 'DIRECT',
    keywords: ['이진국', '용접본팀', '본)이진국', '본사이진국', '직장이진국', '용접1'],
  },
  {
    id: 'yongjeop_lee_hr',
    trade: 'yongjeop',
    label: '물) 이하림',
    groupType: 'OUTSOURCE',
    keywords: ['이하림', '용접물량', '물)이하림', '물량이하림', '팀장이하림', '용접3', '용접2'],
  },
  // 사상: 용접본팀 소속 (이진국 직장 소속)
  {
    id: 'sasang_lee_jk',
    trade: 'sasang',
    label: '본) 이진국(사상)',
    groupType: 'DIRECT',
    keywords: ['사상', '사상팀', '청소', '이진국', '용접본팀', '그라인'],
  },
  // 의장 (기본 단일 실투입)
];

export const DEFAULT_EFFICIENCY_CONFIG: EfficiencyConfig = {
  id: 'default',
  teams: DEFAULT_EFFICIENCY_TEAMS,
  conversionWeights: {
    pange: 0,
    chibu: 30,
    yongjeop: 50,
    sasang: 15,
    uijang: 0,
  },
  conversionMode: 'TRADE_ACTUAL',
  updatedAt: new Date(0).toISOString(),
};

/** 특정 파트에 표시할 세부 컬럼 목록 반환 (없으면 빈 배열 -> 단일 실투입) */
export const getTradeTeams = (
  config: EfficiencyConfig,
  trade: EfficiencyTradeKey
): EfficiencyTeamColumn[] => config.teams.filter((t) => t.trade === trade);

/** 안전한 능률 계산: 예산 / 실투입 (실투입 0이면 null 반환해 #DIV/0! 방지) */
export const calcEfficiency = (budget: number, actual: number): number | null => {
  if (!Number.isFinite(actual) || actual <= 0) return null;
  if (!Number.isFinite(budget)) return null;
  return budget / actual;
};

export const formatPercent = (ratio: number | null | undefined, digits = 1): string => {
  if (ratio === null || ratio === undefined || !Number.isFinite(ratio)) return '-';
  return `${(ratio * 100).toFixed(digits)}%`;
};

export const formatHours = (val: number | null | undefined, showDashOnZero = true): string => {
  if (val === null || val === undefined || !Number.isFinite(val)) return showDashOnZero ? '-' : '0';
  if (val === 0 && showDashOnZero) return '-';
  const rounded = Math.round(val * 10) / 10;
  return rounded.toLocaleString('ko-KR', {
    maximumFractionDigits: rounded % 1 === 0 ? 0 : 1,
  });
};

/** 라벨·이름·작업내용으로 가장 적합한 팀 컬럼 찾기 */
export const resolveTeamColumn = (
  config: EfficiencyConfig,
  trade: EfficiencyTradeKey,
  rawTeamLabel?: string,
  rawWorkerName?: string,
  rawInstruction?: string
): { teamId: string; teamLabel: string } => {
  const tradeTeams = getTradeTeams(config, trade);
  if (tradeTeams.length === 0) {
    return {
      teamId: getDirectTeamId(trade),
      teamLabel: EFFICIENCY_TRADE_META[trade].label,
    };
  }

  const normalize = (s?: string) =>
    String(s || '')
      .toLowerCase()
      .replace(/[\s().,\-_]/g, '');

  const candidates = [
    normalize(rawTeamLabel),
    normalize(rawWorkerName),
    normalize(rawInstruction),
  ].filter(Boolean);

  for (const cand of candidates) {
    const exact = tradeTeams.find((t) => normalize(t.label) === cand);
    if (exact) return { teamId: exact.id, teamLabel: exact.label };

    const matched = tradeTeams.find((t) => {
      const lbl = normalize(t.label).replace(/^(본|물|외|직)/, '');
      if (lbl && lbl.length >= 2 && (cand.includes(lbl) || lbl.includes(cand))) return true;
      return (t.keywords || []).some((kw) => {
        const nkw = normalize(kw);
        return nkw && nkw.length >= 2 && (cand.includes(nkw) || nkw.includes(cand));
      });
    });
    if (matched) return { teamId: matched.id, teamLabel: matched.label };
  }

  // 기존 물량/본공 표기가 명시된 경우 같은 groupType으로 안전 매핑
  const rawHint = `${rawTeamLabel || ''} ${rawInstruction || ''}`;
  if (/물\)|물량/.test(rawHint)) {
    const outTeam = tradeTeams.find((t) => t.groupType === 'OUTSOURCE');
    if (outTeam) return { teamId: outTeam.id, teamLabel: outTeam.label };
  }
  if (/본\)|본팀|본공|본사/.test(rawHint)) {
    const directTeam = tradeTeams.find((t) => t.groupType === 'DIRECT');
    if (directTeam) return { teamId: directTeam.id, teamLabel: directTeam.label };
  }

  // 외국인 작업자 -> 본팀 직장 기본 배정 (취부: 본) 최락권, 용접: 본) 이진국, 사상: 본) 이진국(사상))
  if (detectForeignWorker(rawWorkerName)) {
    const directTeam = tradeTeams.find((t) => t.groupType === 'DIRECT') || tradeTeams[0];
    return { teamId: directTeam.id, teamLabel: directTeam.label };
  }

  return {
    teamId: tradeTeams[0].id,
    teamLabel: tradeTeams[0].label,
  };
};

export const parseTradeKey = (raw?: string): EfficiencyTradeKey => {
  const s = String(raw || '').trim().toLowerCase();
  if (s.includes('판계') || s.includes('pange') || s.includes('절단') || s.includes('소조')) return 'pange';
  // 사상팀은 용접본팀(이진국) 소속이므로 '이진국'보다 먼저 체크
  if (s.includes('사상') || s.includes('sasang') || s.includes('grind') || s.includes('그라인')) return 'sasang';
  if (s.includes('용접') || s.includes('yong') || s.includes('weld') || s.includes('이진국') || s.includes('이하림')) return 'yongjeop';
  if (s.includes('의장') || s.includes('uijang') || s.includes('outfit')) return 'uijang';
  return 'chibu';
};

const calcWeightedEfficiency = (
  tradeEfficiency: Record<EfficiencyTradeKey, number | null>,
  weights: Record<EfficiencyTradeKey, number>
): number | null => {
  let weightedSum = 0;
  let activeWeight = 0;
  for (const trade of EFFICIENCY_TRADE_ORDER) {
    const w = Number(weights[trade] || 0);
    const eff = tradeEfficiency[trade];
    if (w > 0 && eff !== null && Number.isFinite(eff)) {
      weightedSum += eff * w;
      activeWeight += w;
    }
  }
  if (activeWeight <= 0) return null;
  return weightedSum / activeWeight;
};

/**
 * 핵심 순수 계산 엔진:
 * - 정상 실투입(`NORMAL` 또는 미지정 레거시 행)만 완료 BLOCK 능률 분석표에 합산
 * - 지원작업(`SUPPORT`), A/S(`AS`), 실투 제외(`EXCLUDED`: 크레인/정도/대조4팀 마킹), 휴무(`ABSENT`) 자동 분리 집계
 * - 정렬 규칙: 당월 완료 BLOCK 우선 → 진행중/차월 첫 주 → 블럭 최초 작업 순서대로 정렬
 */
export const computeBlockEfficiencyTable = (
  month: string,
  logs: BlockEfficiencyDailyLog[],
  budgets: BlockEfficiencyBudget[],
  config: EfficiencyConfig
): BlockEfficiencyTableResult => {
  const effectiveConfig = config || DEFAULT_EFFICIENCY_CONFIG;
  const weights = effectiveConfig.conversionWeights;

  const budgetMap = new Map<string, BlockEfficiencyBudget>();
  for (const b of budgets) {
    budgetMap.set(makeRowKey(b.shipNo, b.blockNo), b);
  }

  interface AggBucket {
    shipNo: string;
    blockNo: string;
    teamHours: Record<string, number>;
    tradeActuals: Record<EfficiencyTradeKey, number>;
    logIds: Set<string>;
    firstWorkDate: string;
  }

  const aggMap = new Map<string, AggBucket>();
  const ensureBucket = (shipRaw: string, blockRaw: string, dateHint?: string): AggBucket => {
    const shipNo = normalizeShipNo(shipRaw) || '미지정';
    const blockNo = normalizeBlockNo(blockRaw) || '미지정';
    const key = makeRowKey(shipNo, blockNo);
    let bucket = aggMap.get(key);
    if (!bucket) {
      bucket = {
        shipNo,
        blockNo,
        teamHours: {},
        tradeActuals: { pange: 0, chibu: 0, yongjeop: 0, sasang: 0, uijang: 0 },
        logIds: new Set<string>(),
        firstWorkDate: dateHint || '9999-12-31',
      };
      aggMap.set(key, bucket);
    } else if (dateHint && dateHint < bucket.firstWorkDate) {
      bucket.firstWorkDate = dateHint;
    }
    return bucket;
  };

  for (const b of budgets) {
    ensureBucket(b.shipNo, b.blockNo);
  }

  const supportEntries: BlockEfficiencyEntry[] = [];
  const asEntries: BlockEfficiencyEntry[] = [];
  const excludedEntries: BlockEfficiencyEntry[] = [];
  const absentEntries: BlockEfficiencyEntry[] = [];

  let totalEntriesCount = 0;
  let totalSupportHours = 0;
  let totalAsHours = 0;
  let totalExcludedHours = 0;

  for (const log of logs) {
    for (const entry of log.entries || []) {
      totalEntriesCount += 1;
      const category: EfficiencyRecordCategory = entry.recordCategory || 'NORMAL';
      const enriched: BlockEfficiencyEntry = {
        ...entry,
        workDate: entry.workDate || log.workDate,
        teamHeader: entry.teamHeader || log.teamHeader || '',
      };

      if (category === 'ABSENT') {
        absentEntries.push(enriched);
        continue;
      }
      if (category === 'EXCLUDED') {
        excludedEntries.push(enriched);
        totalExcludedHours += Number(entry.hours || 0);
        continue;
      }
      if (category === 'SUPPORT') {
        supportEntries.push(enriched);
        totalSupportHours += Number(entry.hours || 0);
        continue;
      }
      if (category === 'AS') {
        asEntries.push(enriched);
        totalAsHours += Number(entry.hours || 0);
        continue;
      }

      // NORMAL 실투입
      const hours = Number(entry.hours || 0);
      if (!Number.isFinite(hours) || hours === 0) continue;

      const bucket = ensureBucket(entry.shipNo, entry.blockNo, enriched.workDate);
      bucket.logIds.add(log.id);

      const trade: EfficiencyTradeKey = EFFICIENCY_TRADE_ORDER.includes(entry.trade)
        ? entry.trade
        : parseTradeKey(entry.trade);

      const tradeTeams = getTradeTeams(effectiveConfig, trade);
      let targetTeamId = entry.teamId;

      if (tradeTeams.length === 0) {
        targetTeamId = getDirectTeamId(trade);
      } else if (!tradeTeams.some((t) => t.id === targetTeamId)) {
        targetTeamId = resolveTeamColumn(
          effectiveConfig,
          trade,
          entry.teamLabel,
          entry.workerName,
          entry.appliedInstruction || entry.changedInstruction || entry.originalInstruction
        ).teamId;
      }

      bucket.teamHours[targetTeamId] = (bucket.teamHours[targetTeamId] || 0) + hours;
      bucket.tradeActuals[trade] = (bucket.tradeActuals[trade] || 0) + hours;
    }
  }

  // 정렬 규칙 (이미지 1 메모):
  // 1) 당월 완료 BLOCK > 차월 첫 주 / 진행중 BLOCK
  // 2) 블럭 작업 순서대로 정렬 (최초 작업일 → 호선 → BLK No.)
  const sortedKeys = Array.from(aggMap.keys()).sort((a, b) => {
    const metaA = budgetMap.get(a);
    const metaB = budgetMap.get(b);
    const doneA = metaA?.status === 'COMPLETED' ? 0 : 1;
    const doneB = metaB?.status === 'COMPLETED' ? 0 : 1;
    if (doneA !== doneB) return doneA - doneB;

    const ba = aggMap.get(a)!;
    const bb = aggMap.get(b)!;
    if (ba.firstWorkDate !== bb.firstWorkDate) {
      return ba.firstWorkDate.localeCompare(bb.firstWorkDate);
    }
    const shipCmp = ba.shipNo.localeCompare(bb.shipNo, 'ko', { numeric: true });
    if (shipCmp !== 0) return shipCmp;
    return ba.blockNo.localeCompare(bb.blockNo, 'ko', { numeric: true });
  });

  const subtotalTeamHours: Record<string, number> = {};
  const subtotalTradeBudgets: Record<EfficiencyTradeKey, number> = {
    pange: 0,
    chibu: 0,
    yongjeop: 0,
    sasang: 0,
    uijang: 0,
  };
  const subtotalTradeActuals: Record<EfficiencyTradeKey, number> = {
    pange: 0,
    chibu: 0,
    yongjeop: 0,
    sasang: 0,
    uijang: 0,
  };

  let completedBlocks = 0;
  const rows: ComputedBlockEfficiencyRow[] = sortedKeys.map((key, idx) => {
    const bucket = aggMap.get(key)!;
    const meta = budgetMap.get(key);
    const tradeBudgets: Record<EfficiencyTradeKey, number> = {
      pange: Number(meta?.budgets?.pange || 0),
      chibu: Number(meta?.budgets?.chibu || 0),
      yongjeop: Number(meta?.budgets?.yongjeop || 0),
      sasang: Number(meta?.budgets?.sasang || 0),
      uijang: Number(meta?.budgets?.uijang || 0),
    };

    const tradeActuals: Record<EfficiencyTradeKey, number> = { ...bucket.tradeActuals };
    const tradeEfficiency: Record<EfficiencyTradeKey, number | null> = {
      pange: calcEfficiency(tradeBudgets.pange, tradeActuals.pange),
      chibu: calcEfficiency(tradeBudgets.chibu, tradeActuals.chibu),
      yongjeop: calcEfficiency(tradeBudgets.yongjeop, tradeActuals.yongjeop),
      sasang: calcEfficiency(tradeBudgets.sasang, tradeActuals.sasang),
      uijang: calcEfficiency(tradeBudgets.uijang, tradeActuals.uijang),
    };

    const totalBudget = EFFICIENCY_TRADE_ORDER.reduce((s, t) => s + tradeBudgets[t], 0);
    const totalActual = EFFICIENCY_TRADE_ORDER.reduce((s, t) => s + tradeActuals[t], 0);

    for (const t of EFFICIENCY_TRADE_ORDER) {
      subtotalTradeBudgets[t] += tradeBudgets[t];
      subtotalTradeActuals[t] += tradeActuals[t];
    }
    for (const [tid, hrs] of Object.entries(bucket.teamHours)) {
      subtotalTeamHours[tid] = (subtotalTeamHours[tid] || 0) + hrs;
    }

    const status = meta?.status || 'IN_PROGRESS';
    if (status === 'COMPLETED') completedBlocks += 1;

    return {
      index: idx + 1,
      key,
      shipNo: bucket.shipNo,
      blockNo: bucket.blockNo,
      chibuLeader: meta?.chibuLeader || '',
      yongjeopLeader: meta?.yongjeopLeader || '',
      status,
      completedDate: meta?.completedDate,
      firstWorkDate: bucket.firstWorkDate === '9999-12-31' ? undefined : bucket.firstWorkDate,
      notes: meta?.notes,
      totalBudget,
      totalActual,
      overallEfficiency: calcEfficiency(totalBudget, totalActual),
      weightedEfficiency: calcWeightedEfficiency(tradeEfficiency, weights),
      teamHours: bucket.teamHours,
      tradeBudgets,
      tradeActuals,
      tradeEfficiency,
      budgetDocId: meta?.id,
      logCount: bucket.logIds.size,
    };
  });

  const subtotalTotalBudget = EFFICIENCY_TRADE_ORDER.reduce((s, t) => s + subtotalTradeBudgets[t], 0);
  const subtotalTotalActual = EFFICIENCY_TRADE_ORDER.reduce((s, t) => s + subtotalTradeActuals[t], 0);
  const subtotalTradeEfficiency: Record<EfficiencyTradeKey, number | null> = {
    pange: calcEfficiency(subtotalTradeBudgets.pange, subtotalTradeActuals.pange),
    chibu: calcEfficiency(subtotalTradeBudgets.chibu, subtotalTradeActuals.chibu),
    yongjeop: calcEfficiency(subtotalTradeBudgets.yongjeop, subtotalTradeActuals.yongjeop),
    sasang: calcEfficiency(subtotalTradeBudgets.sasang, subtotalTradeActuals.sasang),
    uijang: calcEfficiency(subtotalTradeBudgets.uijang, subtotalTradeActuals.uijang),
  };

  // 전체 실투입 대비 각 파트별 비율표
  const partRatios: Record<string, number | null> = {};
  const tradeSummary: BlockEfficiencyTradeSummaryItem[] = EFFICIENCY_TRADE_ORDER.map((trade) => {
    const tradeTotalActual = subtotalTradeActuals[trade];
    const tradeTeams = getTradeTeams(effectiveConfig, trade);

    const teamsSummary = tradeTeams.map((team) => {
      const th = subtotalTeamHours[team.id] || 0;
      const ratioInTrade = tradeTotalActual > 0 ? th / tradeTotalActual : null;
      partRatios[team.id] = ratioInTrade;
      return {
        teamId: team.id,
        label: team.label,
        totalHours: th,
        ratioInTrade,
        ratioInAll: subtotalTotalActual > 0 ? th / subtotalTotalActual : null,
      };
    });

    if (tradeTeams.length === 0) {
      partRatios[getDirectTeamId(trade)] = tradeTotalActual > 0 ? 1 : null;
    }

    return {
      trade,
      label: EFFICIENCY_TRADE_META[trade].label,
      weight: Number(weights[trade] || 0),
      totalBudget: subtotalTradeBudgets[trade],
      totalActual: tradeTotalActual,
      efficiency: subtotalTradeEfficiency[trade],
      shareOfTotalActual: subtotalTotalActual > 0 ? tradeTotalActual / subtotalTotalActual : null,
      teams: teamsSummary,
    };
  });

  // 지원작업 일자/팀/내용별 요약 (메모: 팀, 작업내용, 인원 수, 시간)
  const supportMap = new Map<string, BlockEfficiencySupportSummaryItem>();
  for (const se of supportEntries) {
    const taskContent = se.appliedInstruction || se.changedInstruction || se.originalInstruction || `${se.shipNo} ${se.blockNo}`;
    const sk = `${se.workDate}__${se.teamHeader || se.teamLabel}__${taskContent}`;
    let grp = supportMap.get(sk);
    if (!grp) {
      grp = {
        key: sk,
        workDate: se.workDate,
        teamHeader: se.teamHeader || '',
        teamLabel: se.teamLabel,
        trade: se.trade,
        shipNo: se.shipNo,
        blockNo: se.blockNo,
        taskContent,
        workerCount: 0,
        workerNames: [],
        totalHours: 0,
        note: se.note || '',
      };
      supportMap.set(sk, grp);
    }
    const wName = (se.workerName || '').trim();
    if (wName && !grp.workerNames.includes(wName)) {
      grp.workerNames.push(wName);
    }
    grp.workerCount = Math.max(grp.workerCount + 1, grp.workerNames.length);
    grp.totalHours += Number(se.hours || 0);
  }
  const supportSummaries = Array.from(supportMap.values()).sort((a, b) =>
    a.workDate.localeCompare(b.workDate)
  );

  // 호선별 요약
  const shipMap = new Map<string, BlockEfficiencyShipSummaryItem>();
  for (const row of rows) {
    let s = shipMap.get(row.shipNo);
    if (!s) {
      s = { shipNo: row.shipNo, blockCount: 0, totalBudget: 0, totalActual: 0, efficiency: null };
      shipMap.set(row.shipNo, s);
    }
    s.blockCount += 1;
    s.totalBudget += row.totalBudget;
    s.totalActual += row.totalActual;
  }
  const shipSummary = Array.from(shipMap.values())
    .map((s) => ({ ...s, efficiency: calcEfficiency(s.totalBudget, s.totalActual) }))
    .sort((a, b) => a.shipNo.localeCompare(b.shipNo, 'ko', { numeric: true }));

  return {
    month,
    rows,
    subtotal: {
      totalBudget: subtotalTotalBudget,
      totalActual: subtotalTotalActual,
      overallEfficiency: calcEfficiency(subtotalTotalBudget, subtotalTotalActual),
      weightedEfficiency: calcWeightedEfficiency(subtotalTradeEfficiency, weights),
      teamHours: subtotalTeamHours,
      tradeBudgets: subtotalTradeBudgets,
      tradeActuals: subtotalTradeActuals,
      tradeEfficiency: subtotalTradeEfficiency,
    },
    partRatios,
    tradeSummary,
    shipSummary,
    supportEntries: supportEntries.sort((a, b) => a.workDate.localeCompare(b.workDate)),
    supportSummaries,
    asEntries: asEntries.sort((a, b) => a.workDate.localeCompare(b.workDate)),
    excludedEntries: excludedEntries.sort((a, b) => a.workDate.localeCompare(b.workDate)),
    absentEntries: absentEntries.sort((a, b) => a.workDate.localeCompare(b.workDate)),
    totalSupportHours: Math.round(totalSupportHours * 100) / 100,
    totalAsHours: Math.round(totalAsHours * 100) / 100,
    totalExcludedHours: Math.round(totalExcludedHours * 100) / 100,
    totalAbsentCount: absentEntries.length,
    totalBlocks: rows.length,
    completedBlocks,
    totalLogsCount: logs.length,
    totalEntriesCount,
  };
};

// ==========================================
// Firestore CRUD (월 단위 쿼리로 읽기 비용 최소화)
// ==========================================

export const fetchEfficiencyConfig = async (): Promise<EfficiencyConfig> => {
  try {
    const snap = await getDoc(doc(db, CONFIG_COLLECTION, 'default'));
    if (snap.exists()) {
      const data = snap.data() as Partial<EfficiencyConfig>;
      const loadedTeams = Array.isArray(data.teams) ? data.teams : DEFAULT_EFFICIENCY_TEAMS;
      // 기존 임시(2025-06 예시 엑셀) 팀 컬럼이 저장돼 있는 경우 실제 현장 조직으로 자동 전환
      const LEGACY_TEAM_IDS = new Set([
        'chibu_oh',
        'chibu_lee_yh',
        'chibu_lee_ss',
        'yongjeop_jung',
        'yongjeop_lee_cm',
        'sasang_heo',
        'sasang_cha',
      ]);
      const hasLegacyTeams = loadedTeams.some((t) => LEGACY_TEAM_IDS.has(t.id));
      let baseTeams: EfficiencyTeamColumn[];
      if (hasLegacyTeams) {
        const customTeams = loadedTeams.filter(
          (t) =>
            !LEGACY_TEAM_IDS.has(t.id) &&
            t.id !== 'chibu_heating' &&
            t.id !== 'yongjeop_lee_jk' &&
            t.id !== 'chibu_choi' &&
            t.id !== 'chibu_lee_gi' &&
            t.id !== 'yongjeop_lee_hr' &&
            t.id !== 'sasang_lee_jk'
        );
        baseTeams = [...DEFAULT_EFFICIENCY_TEAMS, ...customTeams];
      } else {
        baseTeams = loadedTeams;
      }

      // 실제 3장 출면부 시트 키워드 자동 보완 (취부1, 취부2/3, 용접1, 용접3, 정흥식/곡직/히팅, 사상/청소)
      const patchedTeams = baseTeams.map((t) => {
        if (t.id === 'chibu_heating' || (t.trade === 'chibu' && t.label.includes('히팅'))) {
          const kw = new Set([...(t.keywords || []), '정흥식', '곡직', '히팅']);
          return { ...t, keywords: Array.from(kw) };
        }
        if (t.id === 'chibu_choi' || (t.trade === 'chibu' && t.label.includes('최락권'))) {
          const kw = new Set([...(t.keywords || []), '취부1', '최락권']);
          return { ...t, keywords: Array.from(kw) };
        }
        if (t.id === 'chibu_lee_gi' || (t.trade === 'chibu' && t.label.includes('이광일'))) {
          const kw = new Set([...(t.keywords || []), '취부2', '취부3', '이광일']);
          return { ...t, keywords: Array.from(kw) };
        }
        if (t.id === 'yongjeop_lee_jk' || (t.trade === 'yongjeop' && t.label.includes('이진국'))) {
          const kw = new Set([...(t.keywords || []), '용접1', '이진국']);
          return { ...t, keywords: Array.from(kw) };
        }
        if (t.id === 'yongjeop_lee_hr' || (t.trade === 'yongjeop' && t.label.includes('이하림'))) {
          const kw = new Set([...(t.keywords || []), '용접3', '용접2', '이하림']);
          return { ...t, keywords: Array.from(kw) };
        }
        if (t.id === 'sasang_lee_jk' || (t.trade === 'sasang' && t.label.includes('사상'))) {
          const kw = new Set([...(t.keywords || []), '사상', '청소', '이진국']);
          return { ...t, keywords: Array.from(kw) };
        }
        return t;
      });
      return {
        id: 'default',
        teams: patchedTeams,
        conversionWeights: {
          ...DEFAULT_EFFICIENCY_CONFIG.conversionWeights,
          ...(data.conversionWeights || {}),
        },
        conversionMode: data.conversionMode || 'TRADE_ACTUAL',
        updatedAt: data.updatedAt || new Date().toISOString(),
        updatedByUid: data.updatedByUid,
        updatedByName: data.updatedByName,
      };
    }
    return DEFAULT_EFFICIENCY_CONFIG;
  } catch (err) {
    console.warn('fetchEfficiencyConfig fallback to default:', err);
    return DEFAULT_EFFICIENCY_CONFIG;
  }
};

export const saveEfficiencyConfig = async (
  config: EfficiencyConfig,
  user: { uid: string; name?: string }
): Promise<EfficiencyConfig> => {
  const payload: EfficiencyConfig = {
    ...config,
    id: 'default',
    updatedAt: new Date().toISOString(),
    updatedByUid: user.uid,
    updatedByName: user.name || '',
  };
  await setDoc(doc(db, CONFIG_COLLECTION, 'default'), stripUndefined(payload));
  return payload;
};

export const makeDefaultFooterStats = (month: string): BlockEfficiencyFooterStats => ({
  month,
  blockNonShipHours: 0,
  blockPrevMonthHours: 0,
  gisungNonShipHours: 0,
  gisungMH: 0,
  directSasangMH: 0,
  safetyForeignEduMH: 0,
});

/**
 * 엑셀 하단 통계치(BLOCK 대비 / 기성 대비 실투입) 자동 계산 헬퍼
 * - 수동 입력값(비호선, 전월실투입, 기성M/H 등)과 출면부 자동 집계(완료/미검사/지원/제외/A/S)를 결합
 */
export const computeFooterSummaryNumbers = (
  result: BlockEfficiencyTableResult,
  footer?: BlockEfficiencyFooterStats | null
) => {
  const f = footer || makeDefaultFooterStats(result.month);
  const completedActual = Math.round(
    result.rows.filter((r) => r.status === 'COMPLETED').reduce((s, r) => s + r.totalActual, 0) * 100
  ) / 100;
  const inProgressActual = Math.round(
    result.rows.filter((r) => r.status !== 'COMPLETED').reduce((s, r) => s + r.totalActual, 0) * 100
  ) / 100;

  const blockNonShip = Number(f.blockNonShipHours || 0);
  const blockPrevMonth = Number(f.blockPrevMonthHours || 0);
  const blockCurMonth = Math.round(result.subtotal.totalActual * 100) / 100;
  const blockTotalInput = Math.round((blockNonShip + blockPrevMonth + blockCurMonth) * 100) / 100;
  const blockGisung = Number(f.gisungMH > 0 ? f.gisungMH : result.subtotal.totalBudget);
  const blockEff = calcEfficiency(blockGisung, blockTotalInput);

  const gisungNonShip = Number(f.gisungNonShipHours || 0);
  const gisungMainActual = Math.round((blockPrevMonth + completedActual) * 100) / 100;
  const gisungUninspected =
    f.gisungUninspectedOverride !== undefined ? Number(f.gisungUninspectedOverride) : inProgressActual;
  const gisungDirectSasangSupport =
    f.gisungDirectSasangSupportOverride !== undefined
      ? Number(f.gisungDirectSasangSupportOverride)
      : result.totalSupportHours;
  const gisungEduEtc =
    f.gisungEducationEtcOverride !== undefined
      ? Number(f.gisungEducationEtcOverride)
      : result.totalExcludedHours;
  const gisungBlockAs =
    f.gisungBlockAsOverride !== undefined ? Number(f.gisungBlockAsOverride) : result.totalAsHours;
  const gisungTotalInput =
    Math.round(
      (gisungNonShip +
        gisungMainActual +
        gisungUninspected +
        gisungDirectSasangSupport +
        gisungEduEtc +
        gisungBlockAs) *
        100
    ) / 100;
  const gisungMHVal = Number(f.gisungMH || 0);
  const gisungBaseForEff = gisungMHVal > 0 ? gisungMHVal : result.subtotal.totalBudget;
  const gisungEff = calcEfficiency(gisungBaseForEff, gisungTotalInput);

  const monthParts = result.month.split('-');
  const curMonthNum = Number(monthParts[1] || 1);
  const prevMonthNum = curMonthNum === 1 ? 12 : curMonthNum - 1;

  return {
    curMonthNum,
    prevMonthNum,
    completedActual,
    inProgressActual,
    blockNonShip,
    blockPrevMonth,
    blockCurMonth,
    blockTotalInput,
    blockGisung,
    blockEff,
    gisungNonShip,
    gisungMainActual,
    gisungUninspected,
    gisungDirectSasangSupport,
    gisungEduEtc,
    gisungBlockAs,
    gisungTotalInput,
    gisungMH: gisungMHVal,
    gisungBaseForEff,
    gisungEff,
    directSasangMH: Number(f.directSasangMH || 0),
    safetyForeignEduMH: Number(f.safetyForeignEduMH || 0),
  };
};

export const fetchMonthlyFooterStats = async (
  month: string
): Promise<BlockEfficiencyFooterStats> => {
  try {
    const snap = await getDoc(doc(db, CONFIG_COLLECTION, `footer_${month}`));
    if (snap.exists()) {
      const data = snap.data() as Partial<BlockEfficiencyFooterStats>;
      return {
        ...makeDefaultFooterStats(month),
        ...data,
        month,
      };
    }
    return makeDefaultFooterStats(month);
  } catch (err) {
    console.warn('fetchMonthlyFooterStats fallback:', err);
    return makeDefaultFooterStats(month);
  }
};

export const saveMonthlyFooterStats = async (
  footer: BlockEfficiencyFooterStats,
  user: { uid: string; name?: string }
): Promise<BlockEfficiencyFooterStats> => {
  const payload: BlockEfficiencyFooterStats = {
    ...footer,
    updatedAt: new Date().toISOString(),
    updatedByUid: user.uid,
    updatedByName: user.name || '',
  };
  const cleanPayload = stripUndefined(payload);
  await setDoc(doc(db, CONFIG_COLLECTION, `footer_${footer.month}`), cleanPayload);
  return cleanPayload;
};

export const fetchMonthlyBudgets = async (month: string): Promise<BlockEfficiencyBudget[]> => {
  const q = query(collection(db, BUDGET_COLLECTION), where('month', '==', month));
  const snap = await getDocs(q);
  return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<BlockEfficiencyBudget, 'id'>) }));
};

export const upsertBlockBudget = async (
  input: Omit<BlockEfficiencyBudget, 'id' | 'updatedAt'>,
  user: { uid: string; name?: string }
): Promise<BlockEfficiencyBudget> => {
  const shipNo = normalizeShipNo(input.shipNo);
  const blockNo = normalizeBlockNo(input.blockNo);
  const id = makeBudgetDocId(input.month, shipNo, blockNo);
  const payload: BlockEfficiencyBudget = {
    ...input,
    id,
    shipNo,
    blockNo,
    chibuLeader: (input.chibuLeader || '').trim(),
    yongjeopLeader: (input.yongjeopLeader || '').trim(),
    notes: (input.notes || '').trim(),
    budgets: {
      pange: Number(input.budgets.pange || 0),
      chibu: Number(input.budgets.chibu || 0),
      yongjeop: Number(input.budgets.yongjeop || 0),
      sasang: Number(input.budgets.sasang || 0),
      uijang: Number(input.budgets.uijang || 0),
    },
    updatedAt: new Date().toISOString(),
    updatedByUid: user.uid,
    updatedByName: user.name || '',
  };
  const cleanPayload = stripUndefined(payload);
  await setDoc(doc(db, BUDGET_COLLECTION, id), cleanPayload);
  return cleanPayload;
};

export const deleteBlockBudget = async (id: string): Promise<void> => {
  await deleteDoc(doc(db, BUDGET_COLLECTION, id));
};

export const fetchMonthlyDailyLogs = async (month: string): Promise<BlockEfficiencyDailyLog[]> => {
  const q = query(collection(db, DAILY_LOG_COLLECTION), where('month', '==', month));
  const snap = await getDocs(q);
  const items = snap.docs.map((d) => ({
    id: d.id,
    ...(d.data() as Omit<BlockEfficiencyDailyLog, 'id'>),
  }));
  return items.sort((a, b) => {
    const dCmp = (b.workDate || '').localeCompare(a.workDate || '');
    if (dCmp !== 0) return dCmp;
    return (b.createdAt || '').localeCompare(a.createdAt || '');
  });
};

export const saveDailyLog = async (
  input: Omit<BlockEfficiencyDailyLog, 'id' | 'month' | 'totalHours' | 'entryCount' | 'createdAt' | 'updatedAt'> & {
    id?: string;
    createdAt?: string;
  },
  user: { uid: string; name?: string }
): Promise<BlockEfficiencyDailyLog> => {
  const workDate = /^\d{4}-\d{2}-\d{2}$/.test(input.workDate) ? input.workDate : getLocalDateStr();
  const month = workDate.slice(0, 7);
  const nowIso = new Date().toISOString();
  const id = input.id || `log_${workDate}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;

  const cleanEntries: BlockEfficiencyEntry[] = (input.entries || []).map((e, i) => {
    const cat: EfficiencyRecordCategory = e.recordCategory || 'NORMAL';
    const isAbsent = cat === 'ABSENT';
    const startT = normalizeClockTime(e.startTime);
    const endT = normalizeClockTime(e.endTime);
    const rawHours = Number(e.hours || 0);
    const hours = isAbsent ? 0 : Math.round(rawHours * 100) / 100;

    return {
      id: e.id || `e_${Date.now()}_${i}`,
      workDate: /^\d{4}-\d{2}-\d{2}$/.test(e.workDate || '') ? e.workDate : workDate,
      shipNo: isAbsent ? '' : normalizeShipNo(e.shipNo) || '미지정',
      blockNo: isAbsent ? '' : normalizeBlockNo(e.blockNo) || '미지정',
      trade: e.trade || 'chibu',
      teamId: e.teamId || getDirectTeamId(e.trade || 'chibu'),
      teamLabel: e.teamLabel || '',
      workerName: (e.workerName || '').trim(),
      ...(e.workerType ? { workerType: e.workerType } : {}),
      isForeignWorker: Boolean(e.isForeignWorker),
      recordCategory: cat,
      ...(e.asType ? { asType: e.asType } : {}),
      originalInstruction: (e.originalInstruction || '').trim(),
      changedInstruction: (e.changedInstruction || '').trim(),
      appliedInstruction: (e.appliedInstruction || e.changedInstruction || e.originalInstruction || '').trim(),
      startTime: startT,
      endTime: endT,
      hours: Number.isFinite(hours) ? hours : 0,
      overtimeRequested: Boolean(e.overtimeRequested),
      healthStatus: (e.healthStatus || '').trim(),
      signedBefore: Boolean(e.signedBefore),
      signedAfter: Boolean(e.signedAfter),
      teamHeader: (e.teamHeader || input.teamHeader || '').trim(),
      note: (e.note || '').trim(),
      confidence: e.confidence || 'MEDIUM',
    };
  });

  const round2 = (n: number) => Math.round(n * 100) / 100;
  const totalHours = round2(
    cleanEntries.filter((e) => (e.recordCategory || 'NORMAL') === 'NORMAL').reduce((s, e) => s + e.hours, 0)
  );
  const supportHours = round2(
    cleanEntries.filter((e) => e.recordCategory === 'SUPPORT').reduce((s, e) => s + e.hours, 0)
  );
  const asHours = round2(
    cleanEntries.filter((e) => e.recordCategory === 'AS').reduce((s, e) => s + e.hours, 0)
  );
  const excludedHours = round2(
    cleanEntries.filter((e) => e.recordCategory === 'EXCLUDED').reduce((s, e) => s + e.hours, 0)
  );
  const absentCount = cleanEntries.filter((e) => e.recordCategory === 'ABSENT').length;

  // Firestore 1MB 문서 한도 및 다중 업로드 용량 보호: 초경량 썸네일만 저장 (~50KB 이하)
  const safeThumb =
    input.photoThumbnailUrl && input.photoThumbnailUrl.length <= 70000
      ? input.photoThumbnailUrl
      : undefined;

  const payload: BlockEfficiencyDailyLog = {
    id,
    month,
    workDate,
    title: (input.title || `${workDate} ${input.teamHeader || '작업지시서'}`).trim(),
    sourceType: input.sourceType,
    teamHeader: (input.teamHeader || '').trim(),
    supervisorName: (input.supervisorName || '').trim(),
    safetyManagerName: (input.safetyManagerName || '').trim(),
    tbmContent: (input.tbmContent || '').trim(),
    photoFileName: input.photoFileName || '',
    ...(safeThumb ? { photoThumbnailUrl: safeThumb } : {}),
    entries: cleanEntries,
    totalHours,
    supportHours,
    asHours,
    excludedHours,
    absentCount,
    entryCount: cleanEntries.length,
    rawOcrSummary: input.rawOcrSummary || '',
    uploadedByUid: user.uid,
    uploadedByName: user.name || '관리자',
    createdAt: input.createdAt || nowIso,
    updatedAt: nowIso,
  };

  const cleanPayload = stripUndefined(payload);
  await setDoc(doc(db, DAILY_LOG_COLLECTION, id), cleanPayload);
  return cleanPayload;
};

export const deleteDailyLog = async (id: string): Promise<void> => {
  await deleteDoc(doc(db, DAILY_LOG_COLLECTION, id));
};

// ==========================================
// 기간(연도) 범위 조회 & 월별 요약 (월별 엑셀 다운로드용)
// ==========================================

export interface BlockEfficiencyMonthSummary {
  month: string;
  blockCount: number;
  completedBlocks: number;
  logCount: number;
  totalBudget: number;
  totalActual: number;
  overallEfficiency: number | null;
  supportHours: number;
  asHours: number;
  excludedHours: number;
  absentCount: number;
}

export const fetchEfficiencyBudgetsRange = async (
  startMonth: string,
  endMonth: string
): Promise<BlockEfficiencyBudget[]> => {
  const q = query(
    collection(db, BUDGET_COLLECTION),
    where('month', '>=', startMonth),
    where('month', '<=', endMonth)
  );
  const snap = await getDocs(q);
  return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<BlockEfficiencyBudget, 'id'>) }));
};

export const fetchEfficiencyDailyLogsRange = async (
  startMonth: string,
  endMonth: string
): Promise<BlockEfficiencyDailyLog[]> => {
  const q = query(
    collection(db, DAILY_LOG_COLLECTION),
    where('month', '>=', startMonth),
    where('month', '<=', endMonth)
  );
  const snap = await getDocs(q);
  return snap.docs
    .map((d) => ({ id: d.id, ...(d.data() as Omit<BlockEfficiencyDailyLog, 'id'>) }))
    .sort((a, b) => {
      const dCmp = (a.workDate || '').localeCompare(b.workDate || '');
      if (dCmp !== 0) return dCmp;
      return (a.createdAt || '').localeCompare(b.createdAt || '');
    });
};

export const summarizeEfficiencyMonths = (
  logs: BlockEfficiencyDailyLog[],
  budgets: BlockEfficiencyBudget[],
  config: EfficiencyConfig
): BlockEfficiencyMonthSummary[] => {
  const monthSet = new Set<string>();
  const logsByMonth = new Map<string, BlockEfficiencyDailyLog[]>();
  const budgetsByMonth = new Map<string, BlockEfficiencyBudget[]>();

  for (const l of logs) {
    const m = l.month || (l.workDate ? l.workDate.slice(0, 7) : '');
    if (!m) continue;
    monthSet.add(m);
    const list = logsByMonth.get(m) || [];
    list.push(l);
    logsByMonth.set(m, list);
  }
  for (const b of budgets) {
    const m = b.month || '';
    if (!m) continue;
    monthSet.add(m);
    const list = budgetsByMonth.get(m) || [];
    list.push(b);
    budgetsByMonth.set(m, list);
  }

  return Array.from(monthSet)
    .sort((a, b) => b.localeCompare(a))
    .map((m) => {
      const res = computeBlockEfficiencyTable(
        m,
        logsByMonth.get(m) || [],
        budgetsByMonth.get(m) || [],
        config
      );
      return {
        month: m,
        blockCount: res.totalBlocks,
        completedBlocks: res.completedBlocks,
        logCount: res.totalLogsCount,
        totalBudget: res.subtotal.totalBudget,
        totalActual: res.subtotal.totalActual,
        overallEfficiency: res.subtotal.overallEfficiency,
        supportHours: res.totalSupportHours,
        asHours: res.totalAsHours,
        excludedHours: res.totalExcludedHours,
        absentCount: res.totalAbsentCount,
      };
    });
};

// ==========================================
// 적응형 이미지 용량 최적화 & Gemini Vision AI 작업지시서 정밀 OCR
// ==========================================

export interface ImageCompressionStats {
  originalBytes: number;
  ocrBytes: number;
  previewBytes: number;
  thumbBytes: number;
  savedPercent: number;
}

export const estimateDataUrlBytes = (dataUrl: string): number => {
  if (!dataUrl) return 0;
  const idx = dataUrl.indexOf(',');
  const b64 = idx >= 0 ? dataUrl.slice(idx + 1) : dataUrl;
  const padding = b64.endsWith('==') ? 2 : b64.endsWith('=') ? 1 : 0;
  return Math.max(0, Math.floor((b64.length * 3) / 4) - padding);
};

export const formatFileSize = (bytes: number): string => {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0KB';
  if (bytes < 1024 * 1024) {
    return `${Math.max(1, Math.round(bytes / 1024))}KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)}MB`;
};

const loadFileAsImageOptimized = async (
  file: File
): Promise<{ img: HTMLImageElement; cleanup: () => void }> => {
  const withImgTimeout = (promise: Promise<HTMLImageElement>) =>
    new Promise<HTMLImageElement>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('이미지 불러오기 시간 초과 (10초)')), 10000);
      promise
        .then((img) => {
          clearTimeout(timer);
          resolve(img);
        })
        .catch((err) => {
          clearTimeout(timer);
          reject(err);
        });
    });

  if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
    const objUrl = URL.createObjectURL(file);
    try {
      const img = await withImgTimeout(
        new Promise<HTMLImageElement>((resolve, reject) => {
          const el = new Image();
          el.onload = () => resolve(el);
          el.onerror = () => reject(new Error('이미지를 불러올 수 없습니다.'));
          el.src = objUrl;
        })
      );
      return { img, cleanup: () => URL.revokeObjectURL(objUrl) };
    } catch {
      URL.revokeObjectURL(objUrl);
    }
  }
  const img = await withImgTimeout(
    new Promise<HTMLImageElement>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('이미지를 불러올 수 없습니다.'));
        el.src = String(reader.result || '');
      };
      reader.onerror = () => reject(new Error('파일을 읽을 수 없습니다.'));
      reader.readAsDataURL(file);
    })
  );
  return { img, cleanup: () => {} };
};

const resizeImageToJpeg = (img: HTMLImageElement, maxEdge: number, quality: number): string => {
  const w = img.naturalWidth || img.width;
  const h = img.naturalHeight || img.height;
  const scale = Math.min(1, maxEdge / Math.max(w, h, 1));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(w * scale));
  canvas.height = Math.max(1, Math.round(h * scale));
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  const out = canvas.toDataURL('image/jpeg', quality);
  canvas.width = 0;
  canvas.height = 0;
  return out;
};

const encodeAdaptiveJpeg = (
  img: HTMLImageElement,
  steps: { maxEdge: number; quality: number }[],
  maxBytes: number
): { dataUrl: string; bytes: number } => {
  let bestUrl = '';
  let bestBytes = 0;
  for (const step of steps) {
    const url = resizeImageToJpeg(img, step.maxEdge, step.quality);
    const bytes = estimateDataUrlBytes(url);
    bestUrl = url;
    bestBytes = bytes;
    if (bytes > 0 && bytes <= maxBytes) break;
  }
  return { dataUrl: bestUrl, bytes: bestBytes };
};

export const compressImageForOcr = async (
  file: File
): Promise<{
  ocrBase64: string;
  ocrMimeType: string;
  thumbnailDataUrl: string;
  previewDataUrl: string;
  compressionStats: ImageCompressionStats;
}> => {
  const { img, cleanup } = await loadFileAsImageOptimized(file);
  try {
    // OCR 전송용: 모바일 LTE에서도 빠르게 전송되도록 한글 손글씨 가독성을 유지하며 320KB 이하로 압축
    const ocr = encodeAdaptiveJpeg(
      img,
      [
        { maxEdge: 1450, quality: 0.72 },
        { maxEdge: 1350, quality: 0.64 },
        { maxEdge: 1240, quality: 0.56 },
        { maxEdge: 1120, quality: 0.48 },
      ],
      320 * 1024
    );
    // 화면 검토용 미리보기: 메모리 절약을 위해 160KB 이하
    const preview = encodeAdaptiveJpeg(
      img,
      [
        { maxEdge: 960, quality: 0.62 },
        { maxEdge: 840, quality: 0.52 },
      ],
      160 * 1024
    );
    // Firestore 저장용 썸네일: 다중 업로드 시에도 부담 없도록 45KB 이하 초경량
    const thumb = encodeAdaptiveJpeg(
      img,
      [
        { maxEdge: 380, quality: 0.48 },
        { maxEdge: 340, quality: 0.4 },
        { maxEdge: 300, quality: 0.34 },
      ],
      45 * 1024
    );

    const originalBytes = file.size || ocr.bytes;
    const savedPercent =
      originalBytes > 0
        ? Math.max(0, Math.min(99, Math.round((1 - ocr.bytes / originalBytes) * 100)))
        : 0;

    return {
      ocrBase64: ocr.dataUrl.split(',')[1] || '',
      ocrMimeType: 'image/jpeg',
      thumbnailDataUrl: thumb.dataUrl,
      previewDataUrl: preview.dataUrl,
      compressionStats: {
        originalBytes,
        ocrBytes: ocr.bytes,
        previewBytes: preview.bytes,
        thumbBytes: thumb.bytes,
        savedPercent,
      },
    };
  } finally {
    cleanup();
  }
};

export type SheetRoleKey =
  | 'CHIBU_MAIN'
  | 'CHIBU_OUTSOURCE'
  | 'WELD_MAIN_MIXED'
  | 'WELD_OUTSOURCE'
  | 'OTHER';

export interface SheetRoleInfo {
  role: SheetRoleKey;
  badgeLabel: string;
  defaultTrade?: EfficiencyTradeKey;
  defaultTeamLabel: string;
  defaultWorkerType?: EfficiencyWorkerType;
}

/**
 * 일일 3장 세트(취부1 / 용접1[본팀+곡직+사상] / 용접3[물량팀 이하림]) 자동 판별
 * 핵심: 용접3 우상단에 "직장 이진국"이 인쇄되어 있어도 NO.1 성명이 이하림이거나
 *       문서팀명이 용접3이면 반드시 물량팀(이하림)으로 판별!
 */
export const detectSheetRole = (params: {
  teamHeader?: string;
  supervisorName?: string;
  workerNames?: string[];
  aiSheetRole?: string;
}): SheetRoleInfo => {
  const hdr = String(params.teamHeader || '').replace(/\s+/g, '');
  const sup = String(params.supervisorName || '').replace(/\s+/g, '');
  const names = (params.workerNames || []).map((n) => String(n || '').replace(/\s+/g, ''));
  const aiRole = String(params.aiSheetRole || '').trim().toUpperCase();

  const hasLeeHaRim = names.slice(0, 3).some((n) => n.includes('이하림')) || names.includes('이하림');
  const hasLeeGwangIl = names.slice(0, 3).some((n) => n.includes('이광일')) || names.includes('이광일');

  // 1) 용접물량팀(이하림) 최우선 — 관리감독자 칸의 "직장 이진국"보다 우선 적용!
  if (/용접3|용접물량/.test(hdr) || hasLeeHaRim || aiRole === 'WELD_OUTSOURCE') {
    return {
      role: 'WELD_OUTSOURCE',
      badgeLabel: '용접물량팀 (이하림)',
      defaultTrade: 'yongjeop',
      defaultTeamLabel: '물) 이하림',
      defaultWorkerType: 'OUTSOURCE',
    };
  }

  // 2) 취부물량팀(이광일) 우선 — 관리감독자 칸의 "직장 최락권"보다 우선 적용!
  if (/취부2|취부3|취부물량/.test(hdr) || hasLeeGwangIl || aiRole === 'CHIBU_OUTSOURCE') {
    return {
      role: 'CHIBU_OUTSOURCE',
      badgeLabel: '취부물량팀 (이광일)',
      defaultTrade: 'chibu',
      defaultTeamLabel: '물) 이광일',
      defaultWorkerType: 'OUTSOURCE',
    };
  }

  // 3) 용접본팀 + 곡직 + 사상 혼합 시트 (용접1)
  if (/용접1|용접본|용접/.test(hdr) || sup.includes('이진국') || aiRole === 'WELD_MAIN_MIXED') {
    return {
      role: 'WELD_MAIN_MIXED',
      badgeLabel: '용접본팀+곡직+사상 (이진국)',
      defaultTrade: 'yongjeop',
      defaultTeamLabel: '본) 이진국',
      defaultWorkerType: 'DIRECT',
    };
  }

  // 4) 취부본팀 시트 (취부1)
  if (/취부1|취부본|취부/.test(hdr) || sup.includes('최락권') || aiRole === 'CHIBU_MAIN') {
    return {
      role: 'CHIBU_MAIN',
      badgeLabel: '취부본팀 (최락권)',
      defaultTrade: 'chibu',
      defaultTeamLabel: '본) 최락권',
      defaultWorkerType: 'DIRECT',
    };
  }

  return {
    role: 'OTHER',
    badgeLabel: hdr || '작업지시서',
    defaultTeamLabel: '',
  };
};

export interface PhotoOcrResult {
  detectedDate: string;
  teamHeader: string;
  sheetRole: SheetRoleKey;
  sheetRoleLabel: string;
  supervisorName: string;
  safetyManagerName: string;
  tbmContent: string;
  summary: string;
  entries: BlockEfficiencyEntry[];
  thumbnailDataUrl: string;
  previewDataUrl: string;
  compressionStats?: ImageCompressionStats;
}

const CLOUD_BACKEND_URL = 'https://ais-pre-dt46w2jtf2jgylnqy6fvua-201930950703.asia-east1.run.app';

const getBackendBaseUrl = (): string => {
  if (typeof window === 'undefined') return CLOUD_BACKEND_URL;
  const origin = window.location.origin;
  if (!origin || origin.includes('localhost') || origin.includes('capacitor://') || origin.includes('ionic://')) {
    return CLOUD_BACKEND_URL;
  }
  return origin;
};

/**
 * AI OCR JSON 응답을 실제 3장 세트 규칙·동표 상속·인라인 화살표·혼합 직종 행별 분리로 정규화
 * (단위 테스트에서도 직접 호출 가능)
 */
export const processOcrPayloadToEntries = (
  parsed: any,
  config: EfficiencyConfig,
  defaultDate: string
): Omit<PhotoOcrResult, 'thumbnailDataUrl' | 'previewDataUrl' | 'compressionStats'> => {
  const detectedDate =
    typeof parsed?.detectedDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(parsed.detectedDate)
      ? parsed.detectedDate
      : defaultDate;
  const teamHeader = String(parsed?.teamHeader || '').trim();
  const supervisorName = String(parsed?.supervisorName || '').trim();
  const safetyManagerName = String(parsed?.safetyManagerName || '').trim();
  const tbmContent = String(parsed?.tbmContent || '').trim();

  const rawEntries: any[] = Array.isArray(parsed?.entries) ? parsed.entries : [];
  const filteredRows = rawEntries.filter(
    (r) =>
      r &&
      (String(r.workerName || '').trim() ||
        String(r.originalInstruction || '').trim() ||
        String(r.changedInstruction || '').trim())
  );

  // 시트 전체 역할 선(先) 판별 (용접3 이하림 오분류 원천 차단!)
  const sheetRoleInfo = detectSheetRole({
    teamHeader,
    supervisorName,
    workerNames: filteredRows.map((r) => String(r.workerName || '')),
    aiSheetRole: parsed?.sheetRole,
  });

  // 바로 위 행 동표(" / 〃) 상속용 버퍼
  let prevOrig = '';
  let prevChg = '';
  let prevShip = '';
  let prevBlock = '';

  const entries: BlockEfficiencyEntry[] = filteredRows.map((r, idx) => {
    let rawOrig = String(r.originalInstruction || '').trim();
    let rawChg = String(r.changedInstruction || '').trim();

    // 동표(") 안전망: AI가 문자 그대로 남겼으면 위 행 값 상속
    if (isDittoMark(rawOrig) && prevOrig) rawOrig = prevOrig;
    if (isDittoMark(rawChg) && prevChg) rawChg = prevChg;

    // 칸 내부 화살표(→) 분리 (예: `8422 " → N22(P) Item`)
    const arrowSplit = splitInlineArrow(rawOrig, rawChg);
    let orig = arrowSplit.orig;
    let chg = arrowSplit.chg;
    if (orig.includes('"') && prevShip && /^\d{4}\s*"$/.test(orig)) {
      orig = `${prevShip} ${prevBlock}`.trim();
    }

    const startTime = normalizeClockTime(r.startTime);
    const endTime = normalizeClockTime(r.endTime);

    const rule = classifyWorkInstructionRule({
      originalInstruction: orig,
      changedInstruction: chg,
      teamHeader,
      workerName: r.workerName,
      startTime,
      endTime,
    });

    // AI가 명시적으로 준 분류와 규칙 기반 분류 결합 (휴무/크레인/정도/지원/AS 우선)
    const aiCat = String(r.recordCategory || '').toUpperCase();
    let recordCategory: EfficiencyRecordCategory = rule.recordCategory;
    if (
      recordCategory === 'NORMAL' &&
      (aiCat === 'SUPPORT' || aiCat === 'AS' || aiCat === 'EXCLUDED' || aiCat === 'ABSENT')
    ) {
      recordCategory = aiCat as EfficiencyRecordCategory;
    }

    // 호선·블럭 추출: 변경작업내용 우선 -> AI 값 -> 원래지시 -> (이전 행 동표 상속)
    const parsedFromChanged = parseShipAndBlockFromText(chg);
    const parsedFromOrig = parseShipAndBlockFromText(orig);
    const blockOnlyChanged = !parsedFromChanged.blockNo ? parseBlockOnlyFromText(chg) : '';
    const blockOnlyOrig = !parsedFromOrig.blockNo ? parseBlockOnlyFromText(orig) : '';

    const shipNo =
      recordCategory === 'ABSENT'
        ? ''
        : normalizeShipNo(
            parsedFromChanged.shipNo ||
              r.shipNo ||
              parsedFromOrig.shipNo ||
              ((blockOnlyChanged || blockOnlyOrig) && prevShip ? prevShip : '')
          );
    const blockNo =
      recordCategory === 'ABSENT'
        ? ''
        : normalizeBlockNo(
            parsedFromChanged.blockNo ||
              blockOnlyChanged ||
              r.blockNo ||
              parsedFromOrig.blockNo ||
              blockOnlyOrig
          );

    if (recordCategory !== 'ABSENT') {
      if (orig) prevOrig = orig;
      if (chg) prevChg = chg;
      if (shipNo) prevShip = shipNo;
      if (blockNo) prevBlock = blockNo;
    }

    const appliedNoSpace = `${chg} ${orig}`.replace(/\s+/g, '');
    const isHeatingRow = /곡직|히팅|교정|정흥식/.test(appliedNoSpace);
    const isSasangRow = /사상|그라인|청소/.test(appliedNoSpace);
    const isUijangRow = /의장/.test(appliedNoSpace);

    // 직종 결정: 행별 특수 키워드(곡직/사상/청소/의장) 최우선 -> 규칙 제안 -> 시트 기본 직종 -> AI
    let trade: EfficiencyTradeKey;
    if (isHeatingRow) {
      trade = 'chibu';
    } else if (isSasangRow) {
      trade = 'sasang';
    } else if (isUijangRow) {
      trade = 'uijang';
    } else if (recordCategory === 'AS' && sheetRoleInfo.defaultTrade) {
      trade = sheetRoleInfo.defaultTrade;
    } else if (rule.suggestedTrade) {
      trade = rule.suggestedTrade;
    } else if (sheetRoleInfo.defaultTrade) {
      trade = sheetRoleInfo.defaultTrade;
    } else {
      trade = parseTradeKey([r.trade, chg, orig, r.teamLabel, teamHeader].filter(Boolean).join(' '));
    }

    // 팀 컬럼 결정: 용접3(이하림) / 취부2·3(이광일) 시트에서는 관리감독자(이진국/최락권)로 절대 덮어쓰지 않음!
    let teamHint = '';
    if (isHeatingRow) {
      teamHint = '곡직,히팅';
    } else if (isSasangRow) {
      teamHint = '본) 이진국(사상)';
    } else if (
      sheetRoleInfo.role === 'WELD_OUTSOURCE' &&
      (trade === 'yongjeop' || recordCategory === 'AS')
    ) {
      teamHint = sheetRoleInfo.defaultTeamLabel;
    } else if (
      sheetRoleInfo.role === 'CHIBU_OUTSOURCE' &&
      (trade === 'chibu' || recordCategory === 'AS')
    ) {
      teamHint = sheetRoleInfo.defaultTeamLabel;
    } else if (sheetRoleInfo.defaultTeamLabel && trade === sheetRoleInfo.defaultTrade) {
      teamHint = sheetRoleInfo.defaultTeamLabel;
    } else {
      teamHint = r.teamLabel || sheetRoleInfo.defaultTeamLabel || supervisorName || teamHeader;
    }

    const resolved = resolveTeamColumn(
      config,
      trade,
      teamHint,
      // 용접3 등 물량 시트일 때 외국인 기본값이 본팀으로 튀는 것을 방지
      sheetRoleInfo.role === 'WELD_OUTSOURCE' || sheetRoleInfo.role === 'CHIBU_OUTSOURCE'
        ? ''
        : r.workerName,
      isHeatingRow ? '곡직,히팅' : isSasangRow ? '사상' : `${chg} ${orig}`
    );

    // 본공/물량 구분
    let workerType: EfficiencyWorkerType | undefined = rule.workerType;
    if (!workerType && recordCategory !== 'ABSENT' && !isHeatingRow) {
      if (trade === 'sasang') {
        workerType = 'DIRECT';
      } else if (sheetRoleInfo.defaultWorkerType && trade === sheetRoleInfo.defaultTrade) {
        workerType = sheetRoleInfo.defaultWorkerType;
      } else if (rule.isForeignWorker) {
        workerType = 'DIRECT';
      }
    }

    // 휴무가 아니고 종료시간이 있으면 조선소 점심 차감 기준 자동 시간 계산
    const computedHours =
      recordCategory === 'ABSENT' ? 0 : calcShipyardWorkHours(startTime, endTime, true);

    const confRaw = String(r.confidence || 'MEDIUM').toUpperCase();
    let confidence: 'HIGH' | 'MEDIUM' | 'LOW' =
      confRaw === 'HIGH' ? 'HIGH' : confRaw === 'LOW' ? 'LOW' : 'MEDIUM';
    if (recordCategory === 'NORMAL' && (!shipNo || !blockNo || computedHours <= 0)) {
      confidence = 'LOW';
    }

    const mergedNote = [r.note, rule.autoNote]
      .filter(Boolean)
      .filter((v, i, a) => a.indexOf(v) === i)
      .join(' · ');

    return {
      id: `ocr_${Date.now()}_${idx}`,
      workDate: detectedDate,
      shipNo,
      blockNo,
      trade,
      teamId: resolved.teamId,
      teamLabel: resolved.teamLabel,
      workerName: String(r.workerName || '').trim(),
      ...(workerType ? { workerType } : {}),
      isForeignWorker: rule.isForeignWorker,
      recordCategory,
      ...(rule.asType ? { asType: rule.asType } : {}),
      originalInstruction: orig,
      changedInstruction: chg,
      appliedInstruction: rule.appliedInstruction,
      startTime,
      endTime,
      hours: computedHours,
      overtimeRequested: Boolean(r.overtimeRequested),
      healthStatus: String(r.healthStatus || '').trim(),
      signedBefore: Boolean(r.signedBefore),
      signedAfter: Boolean(r.signedAfter),
      teamHeader,
      note: mergedNote,
      confidence,
    };
  });

  return {
    detectedDate,
    teamHeader,
    sheetRole: sheetRoleInfo.role,
    sheetRoleLabel: sheetRoleInfo.badgeLabel,
    supervisorName,
    safetyManagerName,
    tbmContent,
    summary: String(parsed?.summary || `${sheetRoleInfo.badgeLabel} · ${entries.length}행 판독 완료`),
    entries,
  };
};

export const analyzeAttendanceSheetPhoto = async (
  file: File,
  config: EfficiencyConfig,
  defaultDate: string
): Promise<PhotoOcrResult> => {
  const { ocrBase64, ocrMimeType, thumbnailDataUrl, previewDataUrl, compressionStats } =
    await compressImageForOcr(file);
  if (!ocrBase64) {
    throw new Error('사진 데이터를 변환하는 데 실패했습니다.');
  }

  const teamGuide = EFFICIENCY_TRADE_ORDER.map((trade) => {
    const label = EFFICIENCY_TRADE_META[trade].label;
    const teams = getTradeTeams(config, trade);
    if (teams.length === 0) return `- ${label} (${trade}): 단일 실투입`;
    return `- ${label} (${trade}): ${teams.map((t) => `"${t.label}" (키워드: ${(t.keywords || []).join('/')})`).join(', ')}`;
  }).join('\n');

  const endpoint = `${getBackendBaseUrl()}/api/block-efficiency/ocr`;
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 75000);
  let resp: Response;
  try {
    resp = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({
        imageBase64: ocrBase64,
        mimeType: ocrMimeType,
        teamGuide,
        defaultDate,
      }),
    });
  } catch (netErr: any) {
    if (netErr?.name === 'AbortError') {
      throw new Error('AI 판독 응답 시간(75초)을 초과했습니다. 네트워크 상태를 확인하고 다시 시도해주세요.');
    }
    throw new Error(`서버 연결에 실패했습니다. 네트워크 상태를 확인해주세요. (${netErr?.message || ''})`);
  } finally {
    clearTimeout(timeoutId);
  }

  let payload: any;
  try {
    payload = await resp.json();
  } catch {
    throw new Error(`서버 응답을 해석할 수 없습니다 (HTTP ${resp.status}).`);
  }

  if (!resp.ok || !payload?.success || !payload?.data) {
    throw new Error(payload?.error || `AI 사진 분석 실패 (HTTP ${resp.status})`);
  }

  const processed = processOcrPayloadToEntries(payload.data, config, defaultDate);
  return {
    ...processed,
    thumbnailDataUrl,
    previewDataUrl,
    compressionStats,
  };
};

/**
 * 엑셀/카톡/메모장에서 복사한 TSV/CSV 텍스트를 일괄 파싱
 */
export const parseEfficiencyTsvPaste = (
  text: string,
  config: EfficiencyConfig,
  defaultDate: string
): BlockEfficiencyEntry[] => {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const entries: BlockEfficiencyEntry[] = [];
  lines.forEach((line, idx) => {
    const cols = line.includes('\t')
      ? line.split('\t').map((c) => c.trim())
      : line.split(/[,/]/).map((c) => c.trim());

    if (cols.length < 4) return;
    if (/호선|blk|블럭|시수|시간/i.test(cols[0]) || /호선|blk|블럭/i.test(cols[1])) return;

    let workDate = defaultDate;
    let cursor = 0;
    if (/^\d{4}[-.]\d{2}[-.]\d{2}$/.test(cols[0])) {
      workDate = cols[0].replace(/\./g, '-');
      cursor = 1;
    }

    const shipNo = normalizeShipNo(cols[cursor] || '');
    const blockNo = normalizeBlockNo(cols[cursor + 1] || '');
    if (!shipNo || !blockNo) return;

    const tradeRaw = cols[cursor + 2] || '';
    const maybeTeam = cols[cursor + 3] || '';
    const maybeHours = cols[cursor + 4];
    let hours = 0;
    let teamLabel = '';
    let workerName = '';
    let note = '';

    if (maybeHours !== undefined && !Number.isNaN(Number(maybeHours.replace(/[^0-9.]/g, '')))) {
      teamLabel = maybeTeam;
      hours = Number(maybeHours.replace(/[^0-9.]/g, ''));
      workerName = cols[cursor + 5] || '';
      note = cols[cursor + 6] || '';
    } else if (!Number.isNaN(Number(maybeTeam.replace(/[^0-9.]/g, '')))) {
      hours = Number(maybeTeam.replace(/[^0-9.]/g, ''));
      workerName = cols[cursor + 4] || '';
      note = cols[cursor + 5] || '';
    }

    if (!hours || hours <= 0) return;

    const trade = parseTradeKey(tradeRaw || teamLabel);
    const resolved = resolveTeamColumn(config, trade, teamLabel, workerName);
    const rule = classifyWorkInstructionRule({
      originalInstruction: `${shipNo} ${blockNo} ${tradeRaw} ${note}`,
      workerName,
    });

    entries.push({
      id: `paste_${Date.now()}_${idx}`,
      workDate,
      shipNo,
      blockNo,
      trade,
      teamId: resolved.teamId,
      teamLabel: resolved.teamLabel,
      workerName,
      isForeignWorker: rule.isForeignWorker,
      recordCategory: rule.recordCategory === 'ABSENT' ? 'NORMAL' : rule.recordCategory,
      hours: Math.round(hours * 100) / 100,
      note: [note, rule.autoNote].filter(Boolean).join(' · '),
      confidence: 'HIGH',
    });
  });

  return entries;
};

/**
 * 사용자가 제공한 샘플 수치(P179 E12A 및 소계 17,975H) 검증용 예시 데이터
 */
export const seedSampleBlockEfficiencyMonth = async (
  month: string,
  config: EfficiencyConfig,
  user: { uid: string; name?: string }
): Promise<void> => {
  const sampleBlocks = [
    {
      shipNo: 'P179',
      blockNo: 'E12A',
      chibuLeader: '최락권',
      yongjeopLeader: '이진국',
      budgets: { pange: 0, chibu: 0, yongjeop: 0, sasang: 0, uijang: 0 },
      hours: { chibu_choi: 36, chibu_heating: 53, yongjeop_lee_jk: 227, yongjeop_lee_hr: 54, sasang_lee_jk: 109 },
    },
    {
      shipNo: 'P179',
      blockNo: 'B211',
      chibuLeader: '최락권',
      yongjeopLeader: '이진국',
      budgets: { pange: 180, chibu: 1450, yongjeop: 1900, sasang: 350, uijang: 160 },
      hours: {
        pange_direct: 165,
        chibu_choi: 1020,
        chibu_lee_gi: 420,
        chibu_heating: 290,
        yongjeop_lee_jk: 1210,
        yongjeop_lee_hr: 720,
        sasang_lee_jk: 375,
        uijang_direct: 144,
      },
    },
    {
      shipNo: 'P180',
      blockNo: 'S104',
      chibuLeader: '이광일',
      yongjeopLeader: '이하림',
      budgets: { pange: 220, chibu: 1800, yongjeop: 2100, sasang: 420, uijang: 200 },
      hours: {
        pange_direct: 210,
        chibu_choi: 1270,
        chibu_lee_gi: 510,
        chibu_heating: 490,
        yongjeop_lee_jk: 1480,
        yongjeop_lee_hr: 780,
        sasang_lee_jk: 472,
        uijang_direct: 190,
      },
    },
    {
      shipNo: 'P180',
      blockNo: 'E33B',
      chibuLeader: '최락권',
      yongjeopLeader: '이진국',
      budgets: { pange: 210, chibu: 1950, yongjeop: 2400, sasang: 440, uijang: 190 },
      hours: {
        pange_direct: 210,
        chibu_choi: 1747,
        chibu_lee_gi: 674,
        chibu_heating: 736,
        yongjeop_lee_jk: 2498,
        yongjeop_lee_hr: 1185,
        sasang_lee_jk: 510,
        uijang_direct: 190,
      },
    },
  ];

  for (const blk of sampleBlocks) {
    await upsertBlockBudget(
      {
        month,
        shipNo: blk.shipNo,
        blockNo: blk.blockNo,
        chibuLeader: blk.chibuLeader,
        yongjeopLeader: blk.yongjeopLeader,
        budgets: blk.budgets,
        status: 'COMPLETED',
        completedDate: `${month}-28`,
        notes: '예시 데이터',
      },
      user
    );
  }

  const sampleDate = `${month}-15`;
  const entries: BlockEfficiencyEntry[] = [];
  sampleBlocks.forEach((blk, bIdx) => {
    Object.entries(blk.hours).forEach(([teamId, hrs]) => {
      if (!hrs || hrs <= 0) return;
      const team = config.teams.find((t) => t.id === teamId);
      const trade: EfficiencyTradeKey = team
        ? team.trade
        : teamId.startsWith('pange')
        ? 'pange'
        : teamId.startsWith('uijang')
        ? 'uijang'
        : teamId.startsWith('yongjeop')
        ? 'yongjeop'
        : teamId.startsWith('sasang')
        ? 'sasang'
        : 'chibu';
      const label = team ? team.label : EFFICIENCY_TRADE_META[trade].label;
      entries.push({
        id: `sample_${bIdx}_${teamId}`,
        workDate: sampleDate,
        shipNo: blk.shipNo,
        blockNo: blk.blockNo,
        trade,
        teamId: team ? team.id : getDirectTeamId(trade),
        teamLabel: label,
        recordCategory: 'NORMAL',
        hours: hrs,
        note: '예시 데이터',
        confidence: 'HIGH',
      });
    });
  });

  await saveDailyLog(
    {
      id: `sample_log_${month}`,
      workDate: sampleDate,
      title: `[예시] ${month} 완료 BLOCK 집계 샘플`,
      sourceType: 'MANUAL',
      teamHeader: '㈜건명기업 예시집계',
      entries,
      rawOcrSummary: '예시 데이터(삭제 가능) — 사용자 표 소계 17,975 시수 검증용',
      uploadedByUid: user.uid,
      uploadedByName: user.name || '관리자',
    },
    user
  );
};
