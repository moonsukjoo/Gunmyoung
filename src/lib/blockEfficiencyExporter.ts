import * as XLSX from 'xlsx';
import {
  BlockEfficiencyDailyLog,
  BlockEfficiencyEntry,
  BlockEfficiencyFooterStats,
  BlockEfficiencySupportSummaryItem,
  BlockEfficiencyTableResult,
  EFFICIENCY_TRADE_META,
  EFFICIENCY_TRADE_ORDER,
  EfficiencyConfig,
} from '../types';
import {
  AS_TYPE_LABELS,
  RECORD_CATEGORY_LABELS,
  computeFooterSummaryNumbers,
  getTradeTeams,
} from '../services/blockEfficiencyService';
import { downloadFile } from './downloadHelper';

const colLetter = (colIdx: number): string => {
  let n = colIdx;
  let result = '';
  while (n >= 0) {
    result = String.fromCharCode((n % 26) + 65) + result;
    n = Math.floor(n / 26) - 1;
  }
  return result;
};

const safeDivFormula = (numRef: string, denRef: string): string =>
  `IF(${denRef}>0,${numRef}/${denRef},0)`;

const buildSafeSheetName = (name: string, usedNames: Set<string>): string => {
  const cleaned = name.replace(/[\\/?*[\]:]/g, ' ').trim().slice(0, 31) || 'Sheet';
  if (!usedNames.has(cleaned)) {
    usedNames.add(cleaned);
    return cleaned;
  }
  let idx = 2;
  while (usedNames.has(`${cleaned.slice(0, 28)}_${idx}`)) {
    idx += 1;
  }
  const unique = `${cleaned.slice(0, 28)}_${idx}`;
  usedNames.add(unique);
  return unique;
};

/**
 * 시트1 빌더: 완료 BLOCK 능률 분석표 (이미지1·2 서식 동일, 실시간 SUM/IF/비율% 수식)
 */
const buildMainEfficiencySheet = (
  result: BlockEfficiencyTableResult,
  config: EfficiencyConfig,
  footer?: BlockEfficiencyFooterStats | null
): XLSX.WorkSheet => {
  const [yearStr, monthStr] = result.month.split('-');
  const titleText = `${yearStr}년 ${monthStr}월 완료 BLOCK 능률 분석표`;

  interface TradeSpan {
    trade: (typeof EFFICIENCY_TRADE_ORDER)[number];
    startCol: number;
    endCol: number;
    budgetCol: number;
    teamCols: { teamId: string; label: string; col: number }[];
    actualCol: number;
    effCol: number;
  }

  interface ConversionSpan {
    trade: (typeof EFFICIENCY_TRADE_ORDER)[number];
    startCol: number;
    budgetCol: number;
    actualCol: number;
    effCol: number;
  }

  let cursor = 7; // 0:순, 1:호선, 2:BLK No., 3:취부장, 4:용접장, 5:전체능률, 6:총예산
  const tradeSpans: TradeSpan[] = [];

  for (const trade of EFFICIENCY_TRADE_ORDER) {
    const teams = getTradeTeams(config, trade);
    const startCol = cursor;
    const budgetCol = cursor++;
    const teamCols = teams.map((t) => ({ teamId: t.id, label: t.label, col: cursor++ }));
    const actualCol = cursor++;
    const effCol = cursor++;
    tradeSpans.push({ trade, startCol, endCol: effCol, budgetCol, teamCols, actualCol, effCol });
  }

  const totalStartCol = cursor;
  const totalBudgetSumCol = cursor++;
  const totalActualSumCol = cursor++;
  const totalEffSumCol = cursor++;
  const totalEndCol = totalEffSumCol;

  const conversionSpans: ConversionSpan[] = [];
  for (const trade of EFFICIENCY_TRADE_ORDER) {
    const startCol = cursor;
    const budgetCol = cursor++;
    const actualCol = cursor++;
    const effCol = cursor++;
    conversionSpans.push({ trade, startCol, budgetCol, actualCol, effCol });
  }

  const statusCol = cursor++;
  const noteCol = cursor++;
  const totalCols = cursor;

  const sheetRows: (string | number | null)[][] = [];
  const merges: XLSX.Range[] = [];

  // Row 0: 타이틀
  const titleRow = new Array<string | number | null>(totalCols).fill('');
  titleRow[0] = titleText;
  sheetRows.push(titleRow);
  merges.push({ s: { r: 0, c: 0 }, e: { r: 0, c: totalCols - 1 } });

  // Row 1: 메타 안내
  const metaRow = new Array<string | number | null>(totalCols).fill('');
  metaRow[0] = `기준월: ${result.month}  |  당월 완료 ${result.completedBlocks} / 전체 ${result.totalBlocks}블럭  |  업로드 작업지시서 ${result.totalLogsCount}장  |  지원작업 ${result.totalSupportHours}H(별도시트)  |  A/S ${result.totalAsHours}H(별도시트)  |  실투제외(크레인/정도/마킹) ${result.totalExcludedHours}H  |  휴무 ${result.totalAbsentCount}명`;
  sheetRows.push(metaRow);
  merges.push({ s: { r: 1, c: 0 }, e: { r: 1, c: Math.min(totalCols - 1, 20) } });

  // Row 2 & 3: 다단 헤더
  const h1 = new Array<string | number | null>(totalCols).fill('');
  const h2 = new Array<string | number | null>(totalCols).fill('');

  ['순', '호선', 'BLK No.', '취부장', '용접장', '전체\n능률', '총\n예산'].forEach((lbl, c) => {
    h1[c] = lbl;
    merges.push({ s: { r: 2, c }, e: { r: 3, c } });
  });

  tradeSpans.forEach((span) => {
    const meta = EFFICIENCY_TRADE_META[span.trade];
    h1[span.startCol] = meta.label;
    merges.push({ s: { r: 2, c: span.startCol }, e: { r: 2, c: span.endCol } });
    h2[span.budgetCol] = '예산';
    span.teamCols.forEach((tc) => {
      h2[tc.col] = tc.label;
    });
    h2[span.actualCol] = meta.actualLabel;
    h2[span.effCol] = '능률';
  });

  h1[totalStartCol] = '합계';
  merges.push({ s: { r: 2, c: totalStartCol }, e: { r: 2, c: totalEndCol } });
  h2[totalBudgetSumCol] = '예산';
  h2[totalActualSumCol] = '실투입';
  h2[totalEffSumCol] = '능률';

  conversionSpans.forEach((cs) => {
    const meta = EFFICIENCY_TRADE_META[cs.trade];
    const w = Number(config.conversionWeights[cs.trade] || 0);
    h1[cs.startCol] = `환산능률(${meta.label}-${w}%)`;
    merges.push({ s: { r: 2, c: cs.startCol }, e: { r: 2, c: cs.effCol } });
    h2[cs.budgetCol] = '예산';
    h2[cs.actualCol] = '실투입';
    h2[cs.effCol] = '능률';
  });

  h1[statusCol] = '구분';
  merges.push({ s: { r: 2, c: statusCol }, e: { r: 3, c: statusCol } });
  h1[noteCol] = '비고';
  merges.push({ s: { r: 2, c: noteCol }, e: { r: 3, c: noteCol } });

  sheetRows.push(h1, h2);

  // 데이터 행
  const dataStartIdx = 4;
  result.rows.forEach((row) => {
    const r = new Array<string | number | null>(totalCols).fill('');
    r[0] = row.index;
    r[1] = row.shipNo;
    r[2] = row.blockNo;
    r[3] = row.chibuLeader;
    r[4] = row.yongjeopLeader;
    r[5] = row.overallEfficiency ?? 0;
    r[6] = row.totalBudget;

    tradeSpans.forEach((span) => {
      r[span.budgetCol] = row.tradeBudgets[span.trade] || 0;
      span.teamCols.forEach((tc) => {
        r[tc.col] = row.teamHours[tc.teamId] || 0;
      });
      r[span.actualCol] = row.tradeActuals[span.trade] || 0;
      r[span.effCol] = row.tradeEfficiency[span.trade] ?? 0;
    });

    r[totalBudgetSumCol] = row.totalBudget;
    r[totalActualSumCol] = row.totalActual;
    r[totalEffSumCol] = row.overallEfficiency ?? 0;

    conversionSpans.forEach((cs) => {
      r[cs.budgetCol] = row.tradeBudgets[cs.trade] || 0;
      r[cs.actualCol] = row.tradeActuals[cs.trade] || 0;
      r[cs.effCol] = row.tradeEfficiency[cs.trade] ?? 0;
    });

    r[statusCol] = row.status === 'COMPLETED' ? '완료 BLOCK' : '진행중 BLOCK';
    r[noteCol] = row.notes || '';
    sheetRows.push(r);
  });

  const dataEndIdx = dataStartIdx + result.rows.length - 1;
  const subtotalIdx = sheetRows.length;
  const subRow = new Array<string | number | null>(totalCols).fill('');
  subRow[0] = '소계';
  merges.push({ s: { r: subtotalIdx, c: 0 }, e: { r: subtotalIdx, c: 4 } });
  sheetRows.push(subRow);

  const ratioIdx = sheetRows.length;
  const ratioRow = new Array<string | number | null>(totalCols).fill('');
  ratioRow[0] = '전체 실투입 대비 각 파트별 비율표';
  merges.push({ s: { r: ratioIdx, c: 0 }, e: { r: ratioIdx, c: 6 } });
  sheetRows.push(ratioRow);

  // ---------- 하단 통계치 (이미지4·5 서식 1:1 반영: BLOCK 대비 / 기성 대비 실투입 / M/H 참조표) ----------
  const fCalc = computeFooterSummaryNumbers(result, footer);
  const fBase = sheetRows.length; // 8행(fBase + 0 .. fBase + 7)
  for (let i = 0; i < 8; i++) {
    sheetRows.push(new Array<string | number | null>(totalCols).fill(''));
  }

  // 좌측 블록: BLOCK 대비 (합계 컬럼에 직결 정렬)
  const leftStart = Math.max(0, totalBudgetSumCol - 9);
  const leftDescEnd = Math.max(leftStart + 1, totalBudgetSumCol - 1);
  sheetRows[fBase][leftStart] = 'BLOCK\n대비';
  merges.push({ s: { r: fBase, c: leftStart }, e: { r: fBase + 7, c: leftStart } });

  const leftLabels = [
    '비호선 (대표, 실장, 소장, 총무, 경리, 직장, 팀장, 반장, 안전)',
    `${fCalc.prevMonthNum}월 실투입`,
    `${fCalc.curMonthNum}월 실투입`,
    '',
    '',
    '',
    '',
  ];
  leftLabels.forEach((lbl, idx) => {
    sheetRows[fBase + idx][leftStart + 1] = lbl;
    merges.push({ s: { r: fBase + idx, c: leftStart + 1 }, e: { r: fBase + idx, c: leftDescEnd } });
  });
  sheetRows[fBase + 7][leftStart + 1] = `블럭 기성 / 투입공수 (${fCalc.prevMonthNum}월 ${fCalc.curMonthNum}월 실투입)`;
  merges.push({ s: { r: fBase + 7, c: leftStart + 1 }, e: { r: fBase + 7, c: leftDescEnd } });

  // 우측 블록: 기성 대비 실투입
  const rStart = totalEffSumCol + 1;
  const rDescEnd = rStart + 8;
  const rBudgetCol = rStart + 9;
  const rValCol = rStart + 10;
  const rEffCol = rStart + 11;
  sheetRows[fBase][rStart] = '기성\n대비\n실투입';
  merges.push({ s: { r: fBase, c: rStart }, e: { r: fBase + 7, c: rStart } });

  const rightLabels = [
    '비호선 (대표, 실장, 소장, 총무, 경리, 직장, 팀장, 반장, 안전)',
    `${fCalc.prevMonthNum}월, ${fCalc.curMonthNum}월 실투입`,
    `${fCalc.curMonthNum}월 미검사 실투입`,
    `${fCalc.curMonthNum}월 직영 사상 지원`,
    `${fCalc.curMonthNum}월 교육공수 + 기타`,
    `${fCalc.curMonthNum}월 BLOCK A/S`,
    `${fCalc.curMonthNum}월 실투입공수 합계`,
    `기성대비 / ${fCalc.curMonthNum}월 실투입 공수`,
  ];
  rightLabels.forEach((lbl, idx) => {
    sheetRows[fBase + idx][rStart + 1] = lbl;
    merges.push({ s: { r: fBase + idx, c: rStart + 1 }, e: { r: fBase + idx, c: rDescEnd } });
  });

  // 우측 끝 참조 박스 (기성M/H, 직영사상M/H, 안전+외국인 교육)
  const refLabelStart = rEffCol + 1;
  const refLabelEnd = refLabelStart + 1;
  const refValCol = refLabelEnd + 1;
  const refRows: [string, number][] = [
    ['기성M/H', fCalc.gisungMH],
    ['직영사상M/H', fCalc.directSasangMH],
    ['안전+외국인 교육', fCalc.safetyForeignEduMH],
  ];
  refRows.forEach(([lbl, val], idx) => {
    sheetRows[fBase + idx][refLabelStart] = lbl;
    merges.push({ s: { r: fBase + idx, c: refLabelStart }, e: { r: fBase + idx, c: refLabelEnd } });
    sheetRows[fBase + idx][refValCol] = val;
  });

  // 최하단 합계 행 (이미지5 하단 테두리 행)
  const grandTotalIdx = sheetRows.length;
  const grandRow = new Array<string | number | null>(totalCols).fill('');
  grandRow[0] = '합계';
  merges.push({ s: { r: grandTotalIdx, c: 0 }, e: { r: grandTotalIdx, c: 4 } });
  sheetRows.push(grandRow);

  const ws1 = XLSX.utils.aoa_to_sheet(sheetRows);
  ws1['!merges'] = merges;

  // 라이브 수식 주입 (데이터 행)
  result.rows.forEach((row, i) => {
    const xlRow = dataStartIdx + i + 1;
    const budgetRefs: string[] = [];
    const actualRefs: string[] = [];

    tradeSpans.forEach((span) => {
      const bAddr = `${colLetter(span.budgetCol)}${xlRow}`;
      const aAddr = `${colLetter(span.actualCol)}${xlRow}`;
      const eAddr = `${colLetter(span.effCol)}${xlRow}`;
      budgetRefs.push(bAddr);
      actualRefs.push(aAddr);
      if (ws1[bAddr]) ws1[bAddr].z = '#,##0';

      if (span.teamCols.length > 0) {
        const firstT = colLetter(span.teamCols[0].col);
        const lastT = colLetter(span.teamCols[span.teamCols.length - 1].col);
        span.teamCols.forEach((tc) => {
          const tAddr = `${colLetter(tc.col)}${xlRow}`;
          if (ws1[tAddr]) ws1[tAddr].z = '#,##0.#';
        });
        ws1[aAddr] = {
          t: 'n',
          v: row.tradeActuals[span.trade] || 0,
          f: `SUM(${firstT}${xlRow}:${lastT}${xlRow})`,
          z: '#,##0.#',
        };
      } else if (ws1[aAddr]) {
        ws1[aAddr].z = '#,##0.#';
      }

      ws1[eAddr] = {
        t: 'n',
        v: row.tradeEfficiency[span.trade] ?? 0,
        f: safeDivFormula(bAddr, aAddr),
        z: '0.0%',
      };
    });

    ws1[`${colLetter(6)}${xlRow}`] = {
      t: 'n',
      v: row.totalBudget,
      f: budgetRefs.join('+'),
      z: '#,##0',
    };

    const tbAddr = `${colLetter(totalBudgetSumCol)}${xlRow}`;
    const taAddr = `${colLetter(totalActualSumCol)}${xlRow}`;
    const teAddr = `${colLetter(totalEffSumCol)}${xlRow}`;
    ws1[tbAddr] = { t: 'n', v: row.totalBudget, f: budgetRefs.join('+'), z: '#,##0' };
    ws1[taAddr] = { t: 'n', v: row.totalActual, f: actualRefs.join('+'), z: '#,##0.#' };
    ws1[teAddr] = { t: 'n', v: row.overallEfficiency ?? 0, f: safeDivFormula(tbAddr, taAddr), z: '0.0%' };
    ws1[`${colLetter(5)}${xlRow}`] = { t: 'n', v: row.overallEfficiency ?? 0, f: safeDivFormula(tbAddr, taAddr), z: '0.0%' };

    conversionSpans.forEach((cs) => {
      const src = tradeSpans.find((s) => s.trade === cs.trade)!;
      const srcB = `${colLetter(src.budgetCol)}${xlRow}`;
      const srcA = `${colLetter(src.actualCol)}${xlRow}`;
      const dstB = `${colLetter(cs.budgetCol)}${xlRow}`;
      const dstA = `${colLetter(cs.actualCol)}${xlRow}`;
      const dstE = `${colLetter(cs.effCol)}${xlRow}`;
      ws1[dstB] = { t: 'n', v: row.tradeBudgets[cs.trade] || 0, f: srcB, z: '#,##0' };
      ws1[dstA] = { t: 'n', v: row.tradeActuals[cs.trade] || 0, f: srcA, z: '#,##0.#' };
      ws1[dstE] = { t: 'n', v: row.tradeEfficiency[cs.trade] ?? 0, f: safeDivFormula(dstB, dstA), z: '0.0%' };
    });
  });

  // 소계 및 비율표 수식
  const xlSub = subtotalIdx + 1;
  const xlFirst = dataStartIdx + 1;
  const xlLast = Math.max(xlFirst, dataEndIdx + 1);
  const hasRows = result.rows.length > 0;

  const setSumOrZero = (c: number, fallbackVal: number, numFmt = '#,##0.#') => {
    const col = colLetter(c);
    ws1[`${col}${xlSub}`] = {
      t: 'n',
      v: fallbackVal,
      f: hasRows ? `SUM(${col}${xlFirst}:${col}${xlLast})` : '0',
      z: numFmt,
    };
  };

  setSumOrZero(6, result.subtotal.totalBudget, '#,##0');

  tradeSpans.forEach((span) => {
    setSumOrZero(span.budgetCol, result.subtotal.tradeBudgets[span.trade] || 0, '#,##0');
    span.teamCols.forEach((tc) => {
      setSumOrZero(tc.col, result.subtotal.teamHours[tc.teamId] || 0, '#,##0.#');
    });
    setSumOrZero(span.actualCol, result.subtotal.tradeActuals[span.trade] || 0, '#,##0.#');
    const bAddr = `${colLetter(span.budgetCol)}${xlSub}`;
    const aAddr = `${colLetter(span.actualCol)}${xlSub}`;
    ws1[`${colLetter(span.effCol)}${xlSub}`] = {
      t: 'n',
      v: result.subtotal.tradeEfficiency[span.trade] ?? 0,
      f: safeDivFormula(bAddr, aAddr),
      z: '0.0%',
    };

    const xlRatio = ratioIdx + 1;
    span.teamCols.forEach((tc) => {
      ws1[`${colLetter(tc.col)}${xlRatio}`] = {
        t: 'n',
        v: result.partRatios[tc.teamId] ?? 0,
        f: safeDivFormula(`${colLetter(tc.col)}${xlSub}`, aAddr),
        z: '0.0%',
      };
    });
  });

  setSumOrZero(totalBudgetSumCol, result.subtotal.totalBudget, '#,##0');
  setSumOrZero(totalActualSumCol, result.subtotal.totalActual, '#,##0.#');
  ws1[`${colLetter(totalEffSumCol)}${xlSub}`] = {
    t: 'n',
    v: result.subtotal.overallEfficiency ?? 0,
    f: safeDivFormula(`${colLetter(totalBudgetSumCol)}${xlSub}`, `${colLetter(totalActualSumCol)}${xlSub}`),
    z: '0.0%',
  };
  ws1[`${colLetter(5)}${xlSub}`] = {
    t: 'n',
    v: result.subtotal.overallEfficiency ?? 0,
    f: safeDivFormula(`${colLetter(totalBudgetSumCol)}${xlSub}`, `${colLetter(totalActualSumCol)}${xlSub}`),
    z: '0.0%',
  };

  conversionSpans.forEach((cs) => {
    setSumOrZero(cs.budgetCol, result.subtotal.tradeBudgets[cs.trade] || 0, '#,##0');
    setSumOrZero(cs.actualCol, result.subtotal.tradeActuals[cs.trade] || 0, '#,##0.#');
    ws1[`${colLetter(cs.effCol)}${xlSub}`] = {
      t: 'n',
      v: result.subtotal.tradeEfficiency[cs.trade] ?? 0,
      f: safeDivFormula(`${colLetter(cs.budgetCol)}${xlSub}`, `${colLetter(cs.actualCol)}${xlSub}`),
      z: '0.0%',
    };
  });

  // ---------- 하단 통계치 라이브 수식 주입 ----------
  const xlF = fBase + 1; // 1-indexed first footer row
  const bSumCol = colLetter(totalBudgetSumCol);
  const aSumCol = colLetter(totalActualSumCol);
  const eSumCol = colLetter(totalEffSumCol);
  const rbCol = colLetter(rBudgetCol);
  const rvCol = colLetter(rValCol);
  const reCol = colLetter(rEffCol);
  const refVCol = colLetter(refValCol);

  // 좌측: BLOCK 대비 값·수식
  ws1[`${aSumCol}${xlF}`] = { t: 'n', v: fCalc.blockNonShip, z: '#,##0.#' };
  ws1[`${aSumCol}${xlF + 1}`] = { t: 'n', v: fCalc.blockPrevMonth, z: '#,##0.#' };
  ws1[`${aSumCol}${xlF + 2}`] = {
    t: 'n',
    v: fCalc.blockCurMonth,
    f: `${aSumCol}${xlSub}`,
    z: '#,##0.#',
  };
  ws1[`${bSumCol}${xlF + 7}`] = {
    t: 'n',
    v: fCalc.blockGisung,
    f: `IF(${refVCol}${xlF}>0,${refVCol}${xlF},${bSumCol}${xlSub})`,
    z: '#,##0',
  };
  ws1[`${aSumCol}${xlF + 7}`] = {
    t: 'n',
    v: fCalc.blockTotalInput,
    f: `SUM(${aSumCol}${xlF}:${aSumCol}${xlF + 6})`,
    z: '#,##0.#',
  };
  ws1[`${eSumCol}${xlF + 7}`] = {
    t: 'n',
    v: fCalc.blockEff ?? 0,
    f: safeDivFormula(`${bSumCol}${xlF + 7}`, `${aSumCol}${xlF + 7}`),
    z: '0.0%',
  };

  // 우측: 기성 대비 실투입 값·수식
  ws1[`${rvCol}${xlF}`] = { t: 'n', v: fCalc.gisungNonShip, z: '#,##0.#' };
  ws1[`${rvCol}${xlF + 1}`] = { t: 'n', v: fCalc.gisungMainActual, z: '#,##0.#' };
  ws1[`${rvCol}${xlF + 2}`] = { t: 'n', v: fCalc.gisungUninspected, z: '#,##0.#' };
  ws1[`${rvCol}${xlF + 3}`] = { t: 'n', v: fCalc.gisungDirectSasangSupport, z: '#,##0.#' };
  ws1[`${rvCol}${xlF + 4}`] = { t: 'n', v: fCalc.gisungEduEtc, z: '#,##0.#' };
  ws1[`${rvCol}${xlF + 5}`] = { t: 'n', v: fCalc.gisungBlockAs, z: '#,##0.#' };
  ws1[`${rvCol}${xlF + 6}`] = {
    t: 'n',
    v: fCalc.gisungTotalInput,
    f: `SUM(${rvCol}${xlF}:${rvCol}${xlF + 5})`,
    z: '#,##0.#',
  };
  ws1[`${rbCol}${xlF + 7}`] = {
    t: 'n',
    v: fCalc.gisungBaseForEff,
    f: `IF(${refVCol}${xlF}>0,${refVCol}${xlF},${bSumCol}${xlSub})`,
    z: '#,##0',
  };
  ws1[`${rvCol}${xlF + 7}`] = {
    t: 'n',
    v: fCalc.gisungTotalInput,
    f: `${rvCol}${xlF + 6}`,
    z: '#,##0.#',
  };
  ws1[`${reCol}${xlF + 7}`] = {
    t: 'n',
    v: fCalc.gisungEff ?? 0,
    f: safeDivFormula(`${rbCol}${xlF + 7}`, `${rvCol}${xlF + 7}`),
    z: '0.0%',
  };

  // 참조 박스 서식
  ws1[`${refVCol}${xlF}`] = { t: 'n', v: fCalc.gisungMH, z: '#,##0' };
  ws1[`${refVCol}${xlF + 1}`] = { t: 'n', v: fCalc.directSasangMH, z: '#,##0.#' };
  ws1[`${refVCol}${xlF + 2}`] = { t: 'n', v: fCalc.safetyForeignEduMH, z: '#,##0.#' };

  // 최하단 합계 행 수식
  const xlGrand = grandTotalIdx + 1;
  ws1[`${bSumCol}${xlGrand}`] = {
    t: 'n',
    v: result.subtotal.totalBudget,
    f: `${bSumCol}${xlSub}`,
    z: '#,##0',
  };
  ws1[`${aSumCol}${xlGrand}`] = {
    t: 'n',
    v: result.subtotal.totalActual,
    f: `${aSumCol}${xlSub}`,
    z: '#,##0.#',
  };
  ws1[`${eSumCol}${xlGrand}`] = {
    t: 'n',
    v: result.subtotal.overallEfficiency ?? 0,
    f: safeDivFormula(`${bSumCol}${xlGrand}`, `${aSumCol}${xlGrand}`),
    z: '0.0%',
  };

  const colsWidth: XLSX.ColInfo[] = [];
  for (let c = 0; c < totalCols; c++) {
    if (c === 0) colsWidth.push({ wch: 6 });
    else if (c === 1) colsWidth.push({ wch: 9 });
    else if (c === 2) colsWidth.push({ wch: 11 });
    else if (c === 3 || c === 4) colsWidth.push({ wch: 10 });
    else if (c === statusCol) colsWidth.push({ wch: 13 });
    else if (c === noteCol) colsWidth.push({ wch: 22 });
    else colsWidth.push({ wch: 11 });
  }
  ws1['!cols'] = colsWidth;
  ws1['!rows'] = [{ hpt: 28 }, { hpt: 20 }, { hpt: 24 }, { hpt: 26 }];
  return ws1;
};

/** 시트2 빌더: 일별 작업지시서 출면 원본 */
const buildRawLogsSheet = (title: string, logs: BlockEfficiencyDailyLog[]): XLSX.WorkSheet => {
  const rawRows: (string | number)[][] = [
    [title],
    [
      '작업일',
      '문서팀명',
      '관리감독자',
      '성명',
      '구분',
      '본공/물량',
      '원래 작업지시내용',
      '변경작업내용',
      '적용 호선',
      '적용 BLK No.',
      '파트',
      '팀/반장',
      '시작시간',
      '종료시간',
      '투입시수(H)',
      '잔업',
      '건강',
      '비고',
    ],
  ];

  const sortedLogs = [...logs].sort((a, b) => (a.workDate || '').localeCompare(b.workDate || ''));
  sortedLogs.forEach((log) => {
    (log.entries || []).forEach((e) => {
      const cat = e.recordCategory || 'NORMAL';
      rawRows.push([
        e.workDate || log.workDate,
        e.teamHeader || log.teamHeader || '',
        log.supervisorName || '',
        e.workerName || '',
        RECORD_CATEGORY_LABELS[cat],
        e.workerType === 'DIRECT' ? '본공' : e.workerType === 'OUTSOURCE' ? '물량' : '',
        e.originalInstruction || '',
        e.changedInstruction || '',
        e.shipNo || '',
        e.blockNo || '',
        cat === 'ABSENT' ? '' : (EFFICIENCY_TRADE_META[e.trade]?.label || e.trade),
        cat === 'ABSENT' ? '' : (e.teamLabel || ''),
        e.startTime || '',
        e.endTime || '',
        Number(e.hours || 0),
        e.overtimeRequested ? 'O' : '',
        e.healthStatus || '',
        e.note || '',
      ]);
    });
  });

  const ws = XLSX.utils.aoa_to_sheet(rawRows);
  ws['!merges'] = [{ s: { r: 0, c: 0 }, e: { r: 0, c: 17 } }];
  ws['!cols'] = [
    { wch: 12 }, { wch: 16 }, { wch: 12 }, { wch: 10 }, { wch: 17 },
    { wch: 9 }, { wch: 24 }, { wch: 24 }, { wch: 10 }, { wch: 11 },
    { wch: 9 }, { wch: 13 }, { wch: 9 }, { wch: 9 }, { wch: 11 },
    { wch: 6 }, { wch: 7 }, { wch: 26 },
  ];
  return ws;
};

/** 시트3 빌더: 지원작업 정리 */
const buildSupportSheet = (
  title: string,
  supportSummaries: BlockEfficiencySupportSummaryItem[],
  totalSupportHours: number
): XLSX.WorkSheet => {
  const supportRows: (string | number)[][] = [
    [title],
    ['일자', '문서팀명', '팀/반장', '파트', '호선', 'BLK No.', '작업내용', '인원 수(명)', '투입 작업자 명단', '합계 시간(H)', '비고'],
  ];

  supportSummaries.forEach((s) => {
    supportRows.push([
      s.workDate,
      s.teamHeader,
      s.teamLabel,
      EFFICIENCY_TRADE_META[s.trade]?.label || s.trade,
      s.shipNo,
      s.blockNo,
      s.taskContent,
      s.workerCount,
      s.workerNames.join(', '),
      Math.round(s.totalHours * 100) / 100,
      s.note,
    ]);
  });

  const supLastRow = supportRows.length;
  supportRows.push(['합계', '', '', '', '', '', '', 0, '', 0, '']);
  const ws = XLSX.utils.aoa_to_sheet(supportRows);
  ws['!merges'] = [
    { s: { r: 0, c: 0 }, e: { r: 0, c: 10 } },
    { s: { r: supLastRow, c: 0 }, e: { r: supLastRow, c: 6 } },
  ];
  ws[`H${supLastRow + 1}`] = {
    t: 'n',
    v: supportSummaries.reduce((a, b) => a + b.workerCount, 0),
    f: supportSummaries.length > 0 ? `SUM(H3:H${supLastRow})` : '0',
    z: '#,##0',
  };
  ws[`J${supLastRow + 1}`] = {
    t: 'n',
    v: totalSupportHours,
    f: supportSummaries.length > 0 ? `SUM(J3:J${supLastRow})` : '0',
    z: '#,##0.#',
  };
  ws['!cols'] = [
    { wch: 12 }, { wch: 16 }, { wch: 13 }, { wch: 9 }, { wch: 10 },
    { wch: 11 }, { wch: 28 }, { wch: 12 }, { wch: 28 }, { wch: 12 }, { wch: 24 },
  ];
  return ws;
};

/** 시트4 빌더: A/S 작업 정리 */
const buildAsSheet = (
  title: string,
  asEntries: BlockEfficiencyEntry[],
  totalAsHours: number
): XLSX.WorkSheet => {
  const asRows: (string | number)[][] = [
    [title],
    ['일자', '문서팀명', 'A/S 구분', '호선', 'BLK No.', '파트', '팀/반장', '작업자', '작업내용', '시작', '종료', '시간(H)', '비고'],
  ];

  asEntries.forEach((e) => {
    asRows.push([
      e.workDate,
      e.teamHeader || '',
      e.asType ? AS_TYPE_LABELS[e.asType] : '기타 A/S',
      e.shipNo,
      e.blockNo,
      EFFICIENCY_TRADE_META[e.trade]?.label || e.trade,
      e.teamLabel,
      e.workerName || '',
      e.appliedInstruction || e.changedInstruction || e.originalInstruction || '',
      e.startTime || '',
      e.endTime || '',
      Number(e.hours || 0),
      e.note || '',
    ]);
  });

  const asLastRow = asRows.length;
  asRows.push(['합계', '', '', '', '', '', '', '', '', '', '', 0, '']);
  const ws = XLSX.utils.aoa_to_sheet(asRows);
  ws['!merges'] = [
    { s: { r: 0, c: 0 }, e: { r: 0, c: 12 } },
    { s: { r: asLastRow, c: 0 }, e: { r: asLastRow, c: 10 } },
  ];
  ws[`L${asLastRow + 1}`] = {
    t: 'n',
    v: totalAsHours,
    f: asEntries.length > 0 ? `SUM(L3:L${asLastRow})` : '0',
    z: '#,##0.#',
  };
  ws['!cols'] = [
    { wch: 12 }, { wch: 16 }, { wch: 15 }, { wch: 10 }, { wch: 11 },
    { wch: 9 }, { wch: 13 }, { wch: 10 }, { wch: 28 }, { wch: 9 },
    { wch: 9 }, { wch: 11 }, { wch: 24 },
  ];
  return ws;
};

/** 시트5 빌더: 파트별·팀별·호선별 요약 */
const buildSummarySheet = (
  yearStr: string,
  monthStr: string,
  result: BlockEfficiencyTableResult
): XLSX.WorkSheet => {
  const summaryRows: (string | number)[][] = [
    [`${yearStr}년 ${monthStr}월 파트별 · 팀별 · 호선별 통계 요약`],
    [],
    ['[1. 파트별 · 팀별 실투입 및 비율]'],
    ['파트', '환산가중치(%)', '세부팀/반장', '예산시수', '실투입시수', '파트 내 비율', '전체 대비 비율', '능률'],
  ];

  result.tradeSummary.forEach((ts) => {
    if (ts.teams.length === 0) {
      summaryRows.push([
        ts.label, ts.weight, '단일 실투입', ts.totalBudget, ts.totalActual,
        ts.totalActual > 0 ? 1 : 0, ts.shareOfTotalActual ?? 0, ts.efficiency ?? 0,
      ]);
    } else {
      ts.teams.forEach((tm, idx) => {
        summaryRows.push([
          idx === 0 ? ts.label : '', idx === 0 ? ts.weight : '', tm.label,
          idx === 0 ? ts.totalBudget : '', tm.totalHours,
          tm.ratioInTrade ?? 0, tm.ratioInAll ?? 0, idx === 0 ? (ts.efficiency ?? 0) : '',
        ]);
      });
      summaryRows.push([
        `${ts.label} 소계`, ts.weight, '', ts.totalBudget, ts.totalActual,
        1, ts.shareOfTotalActual ?? 0, ts.efficiency ?? 0,
      ]);
    }
  });

  summaryRows.push([]);
  summaryRows.push(['[2. 호선별 요약]']);
  summaryRows.push(['호선', '블럭 수', '총 예산시수', '총 실투입시수', '전체 능률']);
  result.shipSummary.forEach((ss) => {
    summaryRows.push([ss.shipNo, ss.blockCount, ss.totalBudget, ss.totalActual, ss.efficiency ?? 0]);
  });

  summaryRows.push([]);
  summaryRows.push(['[3. 능률표 외 별도 관리 현황]']);
  summaryRows.push(['구분', '건수(명/행)', '합계 시간(H)', '비고']);
  summaryRows.push(['지원작업 (별도시트)', result.supportEntries.length, result.totalSupportHours, '직영지원/개정도/수중함/중조캐리']);
  summaryRows.push(['A/S 작업 (별도시트)', result.asEntries.length, result.totalAsHours, '건명 오작/직영 오작 의뢰']);
  summaryRows.push(['실투 제외 (지원금 별도)', result.excludedEntries.length, result.totalExcludedHours, '크레인/정도/대조4팀 마킹']);
  summaryRows.push(['휴무 / 연차', result.totalAbsentCount, 0, '출면부 기록 보관용']);

  const ws5 = XLSX.utils.aoa_to_sheet(summaryRows);
  ws5['!merges'] = [{ s: { r: 0, c: 0 }, e: { r: 0, c: 7 } }];
  ws5['!cols'] = [
    { wch: 22 }, { wch: 14 }, { wch: 16 }, { wch: 14 },
    { wch: 13 }, { wch: 14 }, { wch: 14 }, { wch: 12 },
  ];

  for (let r = 4; r < summaryRows.length; r++) {
    const rowData = summaryRows[r];
    if (!rowData) continue;
    const xlR = r + 1;
    if (rowData.length === 8 && typeof rowData[4] === 'number') {
      if (ws5[`D${xlR}`] && typeof ws5[`D${xlR}`].v === 'number') ws5[`D${xlR}`].z = '#,##0';
      if (ws5[`E${xlR}`]) ws5[`E${xlR}`].z = '#,##0.#';
      if (ws5[`F${xlR}`] && typeof ws5[`F${xlR}`].v === 'number') ws5[`F${xlR}`].z = '0.0%';
      if (ws5[`G${xlR}`] && typeof ws5[`G${xlR}`].v === 'number') ws5[`G${xlR}`].z = '0.0%';
      if (ws5[`H${xlR}`] && typeof ws5[`H${xlR}`].v === 'number') ws5[`H${xlR}`].z = '0.0%';
    } else if (rowData.length === 5 && typeof rowData[2] === 'number') {
      if (ws5[`C${xlR}`]) ws5[`C${xlR}`].z = '#,##0';
      if (ws5[`D${xlR}`]) ws5[`D${xlR}`].z = '#,##0.#';
      if (ws5[`E${xlR}`]) ws5[`E${xlR}`].z = '0.0%';
    }
  }
  return ws5;
};

/**
 * 단일 월 완료 BLOCK 능률 분석표 5개 시트 수식 포함 엑셀(.xlsx) 내보내기
 */
export const exportBlockEfficiencyExcel = async (
  result: BlockEfficiencyTableResult,
  logs: BlockEfficiencyDailyLog[],
  config: EfficiencyConfig,
  footer?: BlockEfficiencyFooterStats | null
): Promise<boolean> => {
  const [yearStr, monthStr] = result.month.split('-');
  const wb = XLSX.utils.book_new();
  const usedNames = new Set<string>();

  const ws1 = buildMainEfficiencySheet(result, config, footer);
  const ws2 = buildRawLogsSheet(
    `${yearStr}년 ${monthStr}월 일별 작업지시서 출면 원본기록 (퇴근시간 · 변경내용 · 휴무 · 제외 포함)`,
    logs
  );
  const ws3 = buildSupportSheet(
    `${yearStr}년 ${monthStr}월 지원작업 정리 (직영 지원 · 개정도 · 수중함 · 판계 중조 캐리)`,
    result.supportSummaries,
    result.totalSupportHours
  );
  const ws4 = buildAsSheet(
    `${yearStr}년 ${monthStr}월 A/S 작업 정리 (건명 오작 · 직영 오작 의뢰)`,
    result.asEntries,
    result.totalAsHours
  );
  const ws5 = buildSummarySheet(yearStr, monthStr, result);

  XLSX.utils.book_append_sheet(wb, ws1, buildSafeSheetName(`${yearStr}년${monthStr}월 능률분석표`, usedNames));
  XLSX.utils.book_append_sheet(wb, ws2, buildSafeSheetName('일별 작업지시서 출면 원본', usedNames));
  XLSX.utils.book_append_sheet(wb, ws3, buildSafeSheetName('지원작업 정리', usedNames));
  XLSX.utils.book_append_sheet(wb, ws4, buildSafeSheetName('AS 작업 정리', usedNames));
  XLSX.utils.book_append_sheet(wb, ws5, buildSafeSheetName('파트별·호선별 요약', usedNames));

  const wbout = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
  const blob = new Blob([wbout], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const fileName = `${yearStr}년_${monthStr}월_완료BLOCK_능률분석표.xlsx`;
  return downloadFile(blob, fileName);
};

export interface MultiMonthExportItem {
  month: string;
  result: BlockEfficiencyTableResult;
  logs: BlockEfficiencyDailyLog[];
}

/**
 * 선택된 여러 월을 1개의 통합 엑셀(.xlsx)로 내보내기 (모바일 브라우저 다중 다운로드 차단 방지)
 * - 시트1: 월별 총괄 요약 (월별 비교 + SUM/IF 합계 수식)
 * - 시트2..N: YYYY-MM 능률표 (각 월별 분석표 동일한 수식 포함)
 * - 마지막 3시트: 전체 출면 원본 / 전체 지원작업 정리 / 전체 AS 작업 정리
 */
export const exportMultiMonthBlockEfficiencyExcel = async (
  periodLabel: string,
  items: MultiMonthExportItem[],
  config: EfficiencyConfig
): Promise<boolean> => {
  const sortedItems = [...items].sort((a, b) => a.month.localeCompare(b.month));
  const wb = XLSX.utils.book_new();
  const usedNames = new Set<string>();

  // 시트1: 월별 총괄 요약
  const overviewRows: (string | number)[][] = [
    [`${periodLabel} 월별 완료 BLOCK 능률 총괄 요약 (${sortedItems.length}개월 통합)`],
    [
      '기준월',
      '전체 블럭 수',
      '완료 블럭 수',
      '출면부 장수',
      '총 예산시수(H)',
      '총 실투입시수(H)',
      '전체 능률',
      '지원작업(H)',
      'A/S 작업(H)',
      '실투 제외(H)',
      '휴무(명)',
    ],
  ];

  sortedItems.forEach(({ month, result }) => {
    const [y, m] = month.split('-');
    overviewRows.push([
      `${y}년 ${m}월`,
      result.totalBlocks,
      result.completedBlocks,
      result.totalLogsCount,
      result.subtotal.totalBudget,
      result.subtotal.totalActual,
      result.subtotal.overallEfficiency ?? 0,
      result.totalSupportHours,
      result.totalAsHours,
      result.totalExcludedHours,
      result.totalAbsentCount,
    ]);
  });

  const lastDataRow = overviewRows.length;
  const totalBudgetSum = sortedItems.reduce((s, it) => s + it.result.subtotal.totalBudget, 0);
  const totalActualSum = sortedItems.reduce((s, it) => s + it.result.subtotal.totalActual, 0);
  const totalEff = totalActualSum > 0 ? totalBudgetSum / totalActualSum : 0;

  overviewRows.push(['합계', 0, 0, 0, totalBudgetSum, totalActualSum, totalEff, 0, 0, 0, 0]);
  const wsOverview = XLSX.utils.aoa_to_sheet(overviewRows);
  wsOverview['!merges'] = [{ s: { r: 0, c: 0 }, e: { r: 0, c: 10 } }];

  const hasData = sortedItems.length > 0;
  for (let i = 0; i < sortedItems.length; i++) {
    const xlR = i + 3;
    if (wsOverview[`B${xlR}`]) wsOverview[`B${xlR}`].z = '#,##0';
    if (wsOverview[`C${xlR}`]) wsOverview[`C${xlR}`].z = '#,##0';
    if (wsOverview[`D${xlR}`]) wsOverview[`D${xlR}`].z = '#,##0';
    if (wsOverview[`E${xlR}`]) wsOverview[`E${xlR}`].z = '#,##0';
    if (wsOverview[`F${xlR}`]) wsOverview[`F${xlR}`].z = '#,##0.#';
    wsOverview[`G${xlR}`] = {
      t: 'n',
      v: sortedItems[i].result.subtotal.overallEfficiency ?? 0,
      f: safeDivFormula(`E${xlR}`, `F${xlR}`),
      z: '0.0%',
    };
    if (wsOverview[`H${xlR}`]) wsOverview[`H${xlR}`].z = '#,##0.#';
    if (wsOverview[`I${xlR}`]) wsOverview[`I${xlR}`].z = '#,##0.#';
    if (wsOverview[`J${xlR}`]) wsOverview[`J${xlR}`].z = '#,##0.#';
    if (wsOverview[`K${xlR}`]) wsOverview[`K${xlR}`].z = '#,##0';
  }

  const xlTot = lastDataRow + 1;
  const sumCol = (col: string, fallback: number, fmt: string) => {
    wsOverview[`${col}${xlTot}`] = {
      t: 'n',
      v: fallback,
      f: hasData ? `SUM(${col}3:${col}${lastDataRow})` : '0',
      z: fmt,
    };
  };
  sumCol('B', sortedItems.reduce((s, it) => s + it.result.totalBlocks, 0), '#,##0');
  sumCol('C', sortedItems.reduce((s, it) => s + it.result.completedBlocks, 0), '#,##0');
  sumCol('D', sortedItems.reduce((s, it) => s + it.result.totalLogsCount, 0), '#,##0');
  sumCol('E', totalBudgetSum, '#,##0');
  sumCol('F', totalActualSum, '#,##0.#');
  wsOverview[`G${xlTot}`] = {
    t: 'n',
    v: totalEff,
    f: safeDivFormula(`E${xlTot}`, `F${xlTot}`),
    z: '0.0%',
  };
  sumCol('H', sortedItems.reduce((s, it) => s + it.result.totalSupportHours, 0), '#,##0.#');
  sumCol('I', sortedItems.reduce((s, it) => s + it.result.totalAsHours, 0), '#,##0.#');
  sumCol('J', sortedItems.reduce((s, it) => s + it.result.totalExcludedHours, 0), '#,##0.#');
  sumCol('K', sortedItems.reduce((s, it) => s + it.result.totalAbsentCount, 0), '#,##0');

  wsOverview['!cols'] = [
    { wch: 13 }, { wch: 12 }, { wch: 12 }, { wch: 12 }, { wch: 14 },
    { wch: 15 }, { wch: 11 }, { wch: 12 }, { wch: 12 }, { wch: 12 }, { wch: 10 },
  ];
  wsOverview['!rows'] = [{ hpt: 28 }, { hpt: 24 }];
  XLSX.utils.book_append_sheet(wb, wsOverview, buildSafeSheetName('월별 총괄 요약', usedNames));

  // 각 월별 능률표 시트
  const allLogs: BlockEfficiencyDailyLog[] = [];
  const allSupport: BlockEfficiencySupportSummaryItem[] = [];
  const allAs: BlockEfficiencyEntry[] = [];
  let sumSupport = 0;
  let sumAs = 0;

  sortedItems.forEach(({ month, result, logs }) => {
    const wsMonth = buildMainEfficiencySheet(result, config);
    XLSX.utils.book_append_sheet(wb, wsMonth, buildSafeSheetName(`${month} 능률표`, usedNames));
    allLogs.push(...logs);
    allSupport.push(...result.supportSummaries);
    allAs.push(...result.asEntries);
    sumSupport += result.totalSupportHours;
    sumAs += result.totalAsHours;
  });

  allSupport.sort((a, b) => a.workDate.localeCompare(b.workDate));
  allAs.sort((a, b) => a.workDate.localeCompare(b.workDate));

  XLSX.utils.book_append_sheet(
    wb,
    buildRawLogsSheet(`${periodLabel} 전체 출면 원본기록 (${sortedItems.length}개월 통합)`, allLogs),
    buildSafeSheetName('전체 출면 원본', usedNames)
  );
  XLSX.utils.book_append_sheet(
    wb,
    buildSupportSheet(`${periodLabel} 전체 지원작업 정리`, allSupport, Math.round(sumSupport * 100) / 100),
    buildSafeSheetName('전체 지원작업 정리', usedNames)
  );
  XLSX.utils.book_append_sheet(
    wb,
    buildAsSheet(`${periodLabel} 전체 A/S 작업 정리`, allAs, Math.round(sumAs * 100) / 100),
    buildSafeSheetName('전체 AS 작업 정리', usedNames)
  );

  const wbout = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
  const blob = new Blob([wbout], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const fileName = `${periodLabel}_월별_완료BLOCK_능률분석표_통합_${sortedItems.length}개월.xlsx`;
  return downloadFile(blob, fileName);
};
