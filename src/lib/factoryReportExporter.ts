import jsPDF from 'jspdf';
import * as XLSX from 'xlsx';
import {
  BlockDelayLog,
  BlockDeploymentStats,
  DELAY_REASON_CATEGORIES,
  FactoryBoundaryCalibration,
  FactoryGpsRecord,
  FactoryJig,
  TRACKING_TIME_SLOTS,
  TrackingSlotTime,
  WorkerDwellSummary
} from '../types';
import {
  FACTORY_FACILITIES,
  computeCalibrationBasis,
  computeZoneDwellHeatmap,
  formatMinutesToKorean,
  getHeatmapColors,
  getLocalDateString,
  getWindowForSlot
} from '../services/factoryTrackingService';
import { downloadFile } from './downloadHelper';

const FONT_STACK =
  "'Pretendard', 'Noto Sans KR', 'Apple SD Gothic Neo', 'Malgun Gothic', 'Inter', system-ui, sans-serif";

function drawRoundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

function fitText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  const safe = text == null ? '' : String(text);
  if (!safe || maxWidth <= 0) return '';
  if (ctx.measureText(safe).width <= maxWidth) return safe;
  let clipped = safe;
  while (clipped.length > 0 && ctx.measureText(`${clipped}…`).width > maxWidth) {
    clipped = clipped.slice(0, -1);
  }
  return `${clipped}…`;
}

export interface ExportA3ReportOptions {
  selectedDate: string;
  selectedSlot: TrackingSlotTime;
  jigs: FactoryJig[];
  records: FactoryGpsRecord[];
  summaries: WorkerDwellSummary[];
  delayLogs: BlockDelayLog[];
  calibration: FactoryBoundaryCalibration | null;
  selectedWorkerUid?: string | null;
}

/**
 * Generates a crisp A3 Landscape (420mm x 297mm) PDF report using pure HTML5 2D Canvas.
 * Completely bypasses html2canvas to eliminate Tailwind v4 oklch()/color-mix() and SVG filter crashes.
 * - Page 1: A3 CAD Blueprint with 2-hour heatmap, E/W/S/N coordinates, jigs, pins & executive KPIs
 * - Page 2: Worker dwell audit table & unresolved critical delay log summary
 */
export async function exportFactoryA3ReportPDF({
  selectedDate,
  selectedSlot,
  jigs,
  records,
  summaries,
  delayLogs,
  calibration,
  selectedWorkerUid
}: ExportA3ReportOptions): Promise<{ fileName: string; pageCount: number }> {
  // Exact A3 landscape ratio: 420 / 297 = 1.41414 -> 2100 x 1485 px
  const W = 2100;
  const H = 1485;

  const pdf = new jsPDF('l', 'mm', 'a3');
  const pdfWidth = 420;
  const pdfHeight = 297;
  const pageImages: string[] = [];

  const safeJigs = Array.isArray(jigs) ? jigs : [];
  const safeRecords = Array.isArray(records) ? records : [];
  const safeSummaries = Array.isArray(summaries) ? summaries : [];
  const safeDelays = Array.isArray(delayLogs) ? delayLogs : [];
  const activeWindow = getWindowForSlot(selectedSlot);
  const heatmap = computeZoneDwellHeatmap(
    safeJigs,
    safeRecords,
    '2H_WINDOW',
    selectedSlot,
    activeWindow.id
  );
  const basis = calibration ? computeCalibrationBasis(calibration) : null;
  const currentSlotRecords = safeRecords.filter(r => r.slot === selectedSlot);

  const workerCountByJig: Record<string, number> = {};
  currentSlotRecords.forEach(r => {
    if (r.jigId) workerCountByJig[r.jigId] = (workerCountByJig[r.jigId] || 0) + 1;
  });

  const delayCountByJig: Record<string, number> = {};
  safeDelays.forEach(d => {
    if (!d.resolved && d.jigId) delayCountByJig[d.jigId] = (delayCountByJig[d.jigId] || 0) + 1;
  });

  const totalWorkers = safeSummaries.length;
  const avgCompliance =
    totalWorkers > 0
      ? Math.round(safeSummaries.reduce((acc, s) => acc + (s.complianceRate || 0), 0) / totalWorkers)
      : 0;
  const alertWorkers = safeSummaries.filter(
    s => s.verdict === 'WARNING' || s.verdict === 'CRITICAL_AWAY'
  ).length;
  const unresolvedDelays = safeDelays.filter(d => !d.resolved);

  // ================= PAGE 1: A3 BLUEPRINT =================
  const canvas1 = document.createElement('canvas');
  canvas1.width = W;
  canvas1.height = H;
  const ctx = canvas1.getContext('2d', { alpha: false });
  if (!ctx) {
    throw new Error('2D Canvas 그래픽 컨텍스트를 초기화할 수 없습니다.');
  }

  // Dark Blueprint Canvas Background
  ctx.fillStyle = '#060a14';
  ctx.fillRect(0, 0, W, H);

  // Top Header Bar
  ctx.fillStyle = '#0d1527';
  ctx.fillRect(0, 0, W, 118);
  ctx.strokeStyle = '#1e3a5f';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(0, 118);
  ctx.lineTo(W, 118);
  ctx.stroke();

  // Brand Tag
  drawRoundRect(ctx, 44, 28, 178, 30, 8);
  ctx.fillStyle = '#1e3a8a';
  ctx.fill();
  ctx.fillStyle = '#7dd3fc';
  ctx.font = `900 15px ${FONT_STACK}`;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'center';
  ctx.fillText('A3 가로 공식 감리 보고서', 133, 43);

  ctx.textAlign = 'left';
  ctx.fillStyle = '#f8fafc';
  ctx.font = `900 34px ${FONT_STACK}`;
  ctx.fillText('건명기업(주) 중형선 7공장 블럭 체류 현황 도면', 44, 86);

  // Header Right Metadata
  ctx.textAlign = 'right';
  ctx.fillStyle = '#94a3b8';
  ctx.font = `700 18px ${FONT_STACK}`;
  ctx.fillText(
    `기준일자: ${selectedDate}  |  타임슬롯: ${selectedSlot} (${activeWindow.label})  |  출력: ${new Date().toLocaleString('ko-KR')}`,
    W - 44,
    46
  );

  // KPI Chips in Header
  const kpiItems = [
    { label: '모니터링 총원', value: `${totalWorkers}명`, color: '#38bdf8' },
    { label: '평균 준수율', value: `${avgCompliance}%`, color: avgCompliance >= 80 ? '#34d399' : '#f59e0b' },
    { label: '주의/이탈자', value: `${alertWorkers}명`, color: alertWorkers > 0 ? '#fb7185' : '#94a3b8' },
    { label: '미조치 지연', value: `${unresolvedDelays.length}건`, color: unresolvedDelays.length > 0 ? '#f87171' : '#34d399' }
  ];
  let kpiRightX = W - 44;
  for (let i = kpiItems.length - 1; i >= 0; i--) {
    const item = kpiItems[i];
    const boxW = 195;
    const boxX = kpiRightX - boxW;
    drawRoundRect(ctx, boxX, 66, boxW, 38, 8);
    ctx.fillStyle = '#111c33';
    ctx.fill();
    ctx.strokeStyle = '#1e293b';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    ctx.textAlign = 'left';
    ctx.fillStyle = '#94a3b8';
    ctx.font = `700 14px ${FONT_STACK}`;
    ctx.fillText(item.label, boxX + 12, 85);

    ctx.textAlign = 'right';
    ctx.fillStyle = item.color;
    ctx.font = `900 18px ${FONT_STACK}`;
    ctx.fillText(item.value, boxX + boxW - 12, 85);

    kpiRightX = boxX - 12;
  }

  // Blueprint Coordinate Space Mapping (1414 x 1000 -> fitted box inside canvas)
  const mapBoxX = 44;
  const mapBoxY = 136;
  const mapBoxW = W - 88;
  const mapBoxH = H - 236;
  const scale = Math.min(mapBoxW / 1414, mapBoxH / 1000);
  const drawW = 1414 * scale;
  const drawH = 1000 * scale;
  const offsetX = mapBoxX + (mapBoxW - drawW) / 2;
  const offsetY = mapBoxY + (mapBoxH - drawH) / 2;

  const tx = (x: number) => offsetX + x * scale;
  const ty = (y: number) => offsetY + y * scale;
  const ts = (v: number) => v * scale;

  // Map container backdrop
  drawRoundRect(ctx, offsetX, offsetY, drawW, drawH, ts(16));
  ctx.fillStyle = '#070c18';
  ctx.fill();
  ctx.strokeStyle = '#1e293b';
  ctx.lineWidth = 3;
  ctx.stroke();

  // Subtle CAD Grid
  ctx.save();
  drawRoundRect(ctx, offsetX, offsetY, drawW, drawH, ts(16));
  ctx.clip();
  ctx.strokeStyle = 'rgba(255,255,255,0.035)';
  ctx.lineWidth = 1;
  for (let gx = 40; gx < 1414; gx += 40) {
    ctx.beginPath();
    ctx.moveTo(tx(gx), ty(0));
    ctx.lineTo(tx(gx), ty(1000));
    ctx.stroke();
  }
  for (let gy = 40; gy < 1000; gy += 40) {
    ctx.beginPath();
    ctx.moveTo(tx(0), ty(gy));
    ctx.lineTo(tx(1414), ty(gy));
    ctx.stroke();
  }

  // Outer perimeter wall
  drawRoundRect(ctx, tx(20), ty(20), ts(1374), ts(960), ts(16));
  ctx.strokeStyle = '#334155';
  ctx.lineWidth = ts(3.5);
  ctx.stroke();

  // Bay labels
  ctx.textAlign = 'left';
  ctx.fillStyle = '#38bdf8';
  ctx.font = `900 ${ts(12.5)}px ${FONT_STACK}`;
  ctx.fillText('[ BAY A - 남측 라인 : 선체 저판 및 외판 대조립 지그 구역 ]', tx(180), ty(140));
  ctx.fillText('[ BAY B - 북측 라인 : 탱크, 선수/선미 특수 조립 및 선행의장 지그 구역 ]', tx(180), ty(595));

  // Facilities
  FACTORY_FACILITIES.forEach(fac => {
    const heat = heatmap.zoneMap[fac.id];
    const hc = heat ? getHeatmapColors(heat.level) : null;
    drawRoundRect(ctx, tx(fac.x), ty(fac.y), ts(fac.width), ts(fac.height), ts(10));
    ctx.fillStyle = heat && heat.totalMinutes > 0 && hc ? hc.tintBg : '#0f172a';
    ctx.fill();
    ctx.strokeStyle = heat && heat.totalMinutes > 0 && hc ? hc.border : fac.color;
    ctx.lineWidth = ts(2);
    ctx.setLineDash([ts(4), ts(3)]);
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.textAlign = 'center';
    ctx.fillStyle = fac.color;
    ctx.font = `900 ${ts(9.5)}px ${FONT_STACK}`;
    ctx.fillText(
      fac.type === 'REST_AREA' ? '휴게구역' : fac.type === 'RESTROOM' ? '관리/화장실' : '자재/검사',
      tx(fac.x + fac.width / 2),
      ty(fac.y + 18)
    );
    ctx.fillStyle = '#f8fafc';
    ctx.font = `800 ${ts(10.5)}px ${FONT_STACK}`;
    ctx.fillText(fac.name.split(' ')[0], tx(fac.x + fac.width / 2), ty(fac.y + fac.height / 2 + 4));
    ctx.fillStyle = heat && heat.totalMinutes > 0 && hc ? hc.hex : '#94a3b8';
    ctx.font = `800 ${ts(8.8)}px ${FONT_STACK}`;
    ctx.fillText(
      heat && heat.totalMinutes > 0
        ? `${formatMinutesToKorean(heat.totalMinutes)} (${heat.workerCount}명)`
        : fac.name.split(' ').slice(1).join(' '),
      tx(fac.x + fac.width / 2),
      ty(fac.y + fac.height / 2 + 20)
    );
  });

  // Cardinal Direction Plaques
  const drawHorizontalPlaque = (
    cx: number,
    cy: number,
    title: string,
    sub: string,
    stroke: string,
    titleColor: string
  ) => {
    drawRoundRect(ctx, tx(cx - 270), ty(cy - 22), ts(540), ts(44), ts(10));
    ctx.fillStyle = '#0b182e';
    ctx.fill();
    ctx.strokeStyle = stroke;
    ctx.lineWidth = ts(2.2);
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.fillStyle = titleColor;
    ctx.font = `900 ${ts(19)}px ${FONT_STACK}`;
    ctx.fillText(`${title}  ·  ${sub}`, tx(cx), ty(cy + 1));
  };

  drawHorizontalPlaque(
    707,
    36,
    '▲ 남 (SOUTH)',
    calibration?.south?.lat
      ? `${calibration.south.lat.toFixed(5)}, ${calibration.south.lng.toFixed(5)}`
      : 'BAY A · 안벽 방면',
    '#38bdf8',
    '#7dd3fc'
  );
  drawHorizontalPlaque(
    707,
    964,
    '▼ 북 (NORTH)',
    calibration?.north?.lat
      ? `${calibration.north.lat.toFixed(5)}, ${calibration.north.lng.toFixed(5)}`
      : 'BAY B · 원자재 반입 방면',
    '#60a5fa',
    '#93c5fd'
  );

  // Left East & Right West Plaques
  const drawSidePlaque = (x: number, y: number, label: string, en: string, sub: string, barColor: string) => {
    drawRoundRect(ctx, tx(x), ty(y), ts(108), ts(116), ts(12));
    ctx.fillStyle = '#0f172a';
    ctx.fill();
    ctx.strokeStyle = '#f59e0b';
    ctx.lineWidth = ts(2.2);
    ctx.stroke();
    ctx.fillStyle = barColor;
    ctx.fillRect(tx(x === 18 ? x : x + 102), ty(y + 18), ts(6), ts(80));
    ctx.textAlign = 'center';
    ctx.fillStyle = '#fbbf24';
    ctx.font = `900 ${ts(24)}px ${FONT_STACK}`;
    ctx.fillText(label, tx(x + 54), ty(y + 38));
    ctx.fillStyle = '#fde68a';
    ctx.font = `900 ${ts(12.5)}px ${FONT_STACK}`;
    ctx.fillText(en, tx(x + 54), ty(y + 66));
    ctx.fillStyle = '#cbd5e1';
    ctx.font = `800 ${ts(10.5)}px ${FONT_STACK}`;
    ctx.fillText(sub, tx(x + 54), ty(y + 96));
  };
  drawSidePlaque(
    18,
    442,
    '◀ 동',
    'EAST',
    calibration?.east?.lat ? calibration.east.lat.toFixed(4) : '반입문 (E)',
    '#f59e0b'
  );
  drawSidePlaque(
    1288,
    442,
    '서 ▶',
    'WEST',
    calibration?.west?.lat ? calibration.west.lat.toFixed(4) : '반출문 (W)',
    '#10b981'
  );

  // JIGs & Blocks
  safeJigs.forEach(jig => {
    const heat = heatmap.zoneMap[jig.id];
    const hc = heat ? getHeatmapColors(heat.level) : null;
    const hasHeat = Boolean(heat && heat.totalMinutes > 0 && hc);
    const delayCount = delayCountByJig[jig.id] || jig.delayLogCount || 0;
    const workerCount = workerCountByJig[jig.id] || 0;
    const progress = Math.max(0, Math.min(100, jig.currentProgress ?? jig.progressPercent ?? 0));

    // Base plate
    drawRoundRect(ctx, tx(jig.x), ty(jig.y), ts(jig.width), ts(jig.height), ts(12));
    ctx.fillStyle = hasHeat && hc ? hc.tintBg : delayCount > 0 ? '#180d16' : '#0c1322';
    ctx.fill();
    ctx.strokeStyle = hasHeat && hc ? hc.border : delayCount > 0 ? '#f43f5e' : '#1e3a5f';
    ctx.lineWidth = ts(2);
    ctx.stroke();

    // Inner silhouette
    drawRoundRect(
      ctx,
      tx(jig.x + 14),
      ty(jig.y + 42),
      ts(Math.max(20, jig.width - 28)),
      ts(Math.max(30, jig.height - 76)),
      ts(6)
    );
    ctx.fillStyle = hasHeat && hc ? hc.tintBg : '#172554';
    ctx.fill();
    ctx.strokeStyle = hasHeat && hc ? hc.border : '#2563eb';
    ctx.lineWidth = ts(1.3);
    ctx.setLineDash([ts(4), ts(3)]);
    ctx.stroke();
    ctx.setLineDash([]);

    // Header badge
    drawRoundRect(ctx, tx(jig.x + 10), ty(jig.y + 10), ts(Math.max(20, jig.width - 20)), ts(26), ts(6));
    ctx.fillStyle = delayCount > 0 ? '#881337' : '#1e293b';
    ctx.fill();

    ctx.textAlign = 'left';
    ctx.fillStyle = '#ffffff';
    ctx.font = `900 ${ts(10.5)}px ${FONT_STACK}`;
    ctx.fillText(
      `${jig.jigName || 'JIG'}${delayCount > 0 ? ` · 지연${delayCount}` : ''}`,
      tx(jig.x + 16),
      ty(jig.y + 23)
    );

    ctx.textAlign = 'right';
    ctx.fillStyle = hasHeat ? '#ffffff' : workerCount > 0 ? '#4ade80' : '#94a3b8';
    ctx.font = `900 ${ts(9.5)}px ${FONT_STACK}`;
    ctx.fillText(
      hasHeat && heat
        ? `${formatMinutesToKorean(heat.totalMinutes)} (${heat.workerCount}명)`
        : workerCount > 0
        ? `● ${workerCount}명 작업`
        : '○ 미작업',
      tx(jig.x + jig.width - 16),
      ty(jig.y + 23)
    );

    // Block Code Pill
    const pillW = Math.min(144, Math.max(88, jig.width - 24));
    const midX = jig.x + jig.width / 2;
    const midY = jig.y + jig.height / 2 - (jig.height < 165 ? 0 : 8);
    drawRoundRect(ctx, tx(midX - pillW / 2), ty(midY - 19), ts(pillW), ts(38), ts(8));
    ctx.fillStyle = '#0f172a';
    ctx.fill();
    ctx.strokeStyle = hasHeat && hc ? hc.border : '#38bdf8';
    ctx.lineWidth = ts(2);
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.fillStyle = '#38bdf8';
    ctx.font = `900 ${ts((jig.blockName || '').length > 9 ? 12 : 14.5)}px ${FONT_STACK}`;
    ctx.fillText(fitText(ctx, jig.blockName || '-', ts(pillW - 12)), tx(midX), ty(midY));

    if (jig.height >= 165) {
      ctx.fillStyle = hasHeat && hc ? hc.border : '#cbd5e1';
      ctx.font = `800 ${ts(9.2)}px ${FONT_STACK}`;
      ctx.fillText(
        hasHeat && heat ? `${heat.levelLabel} · 점유 ${heat.sharePercent}%` : fitText(ctx, jig.blockType || '', ts(jig.width - 24)),
        tx(midX),
        ty(midY + 30)
      );
      ctx.fillStyle = '#fbbf24';
      ctx.font = `900 ${ts(8.6)}px ${FONT_STACK}`;
      const sd = jig.startDate ? jig.startDate.slice(5) : '-';
      const ed = jig.endDate ? jig.endDate.slice(5) : '-';
      ctx.fillText(`${sd}~${ed} (${jig.targetDays || 10}일)`, tx(midX), ty(midY + 45));
    }

    // Team & Progress
    ctx.textAlign = 'left';
    ctx.fillStyle = '#94a3b8';
    ctx.font = `700 ${ts(8.8)}px ${FONT_STACK}`;
    ctx.fillText(fitText(ctx, jig.assignedTeam || '', ts(jig.width - 68)), tx(jig.x + 16), ty(jig.y + jig.height - 25));

    ctx.textAlign = 'right';
    ctx.fillStyle = delayCount > 0 ? '#fb7185' : '#38bdf8';
    ctx.font = `900 ${ts(8.8)}px ${FONT_STACK}`;
    ctx.fillText(`${progress}%`, tx(jig.x + jig.width - 16), ty(jig.y + jig.height - 25));

    const barW = Math.max(20, jig.width - 32);
    drawRoundRect(ctx, tx(jig.x + 16), ty(jig.y + jig.height - 16), ts(barW), ts(7), ts(3.5));
    ctx.fillStyle = '#1e293b';
    ctx.fill();
    if (progress > 0) {
      drawRoundRect(ctx, tx(jig.x + 16), ty(jig.y + jig.height - 16), ts((barW * progress) / 100), ts(7), ts(3.5));
      ctx.fillStyle = delayCount > 0 ? '#f43f5e' : '#38bdf8';
      ctx.fill();
    }
  });

  // Heatmap radial glow blobs
  heatmap.zones
    .filter(z => z.totalMinutes > 0 && z.zoneType !== 'AISLE')
    .forEach(z => {
      const cx = tx(z.x + z.width / 2);
      const cy = ty(z.y + z.height / 2);
      const rad = ts(Math.max(z.width, z.height) * (0.48 + z.intensity * 0.25));
      const grad = ctx.createRadialGradient(cx, cy, rad * 0.08, cx, cy, rad);
      if (z.level === 'PEAK') {
        grad.addColorStop(0, 'rgba(239,68,68,0.42)');
        grad.addColorStop(0.55, 'rgba(249,115,22,0.18)');
        grad.addColorStop(1, 'rgba(245,158,11,0)');
      } else if (z.level === 'HIGH') {
        grad.addColorStop(0, 'rgba(249,115,22,0.34)');
        grad.addColorStop(1, 'rgba(245,158,11,0)');
      } else if (z.level === 'MEDIUM') {
        grad.addColorStop(0, 'rgba(245,158,11,0.28)');
        grad.addColorStop(1, 'rgba(6,182,212,0)');
      } else {
        grad.addColorStop(0, 'rgba(6,182,212,0.24)');
        grad.addColorStop(1, 'rgba(14,165,233,0)');
      }
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(cx, cy, rad, 0, Math.PI * 2);
      ctx.fill();
    });

  // Selected Worker Path Trail
  if (selectedWorkerUid) {
    const trail = safeRecords
      .filter(r => r.workerUid === selectedWorkerUid && Number.isFinite(r.mapX) && Number.isFinite(r.mapY))
      .sort((a, b) => a.slotIndex - b.slotIndex);
    if (trail.length > 1) {
      ctx.strokeStyle = '#f43f5e';
      ctx.lineWidth = ts(3.5);
      ctx.setLineDash([ts(6), ts(4)]);
      ctx.beginPath();
      trail.forEach((p, idx) => {
        if (idx === 0) ctx.moveTo(tx(p.mapX), ty(p.mapY));
        else ctx.lineTo(tx(p.mapX), ty(p.mapY));
      });
      ctx.stroke();
      ctx.setLineDash([]);
    }
  }

  // Worker Pins for selected slot
  currentSlotRecords.forEach(w => {
    if (!Number.isFinite(w.mapX) || !Number.isFinite(w.mapY)) return;
    const isSel = selectedWorkerUid === w.workerUid;
    const pinColor = w.status === 'NORMAL' ? '#22c55e' : w.status === 'RESTING' ? '#eab308' : '#ef4444';
    const px = tx(w.mapX);
    const py = ty(w.mapY);

    ctx.beginPath();
    ctx.arc(px, py, ts(isSel ? 15 : 12), 0, Math.PI * 2);
    ctx.fillStyle = pinColor;
    ctx.fill();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = ts(isSel ? 3 : 2);
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.fillStyle = '#ffffff';
    ctx.font = `900 ${ts(8.8)}px ${FONT_STACK}`;
    ctx.fillText((w.workerName || '?').slice(0, 1), px, py + ts(0.5));

    // Name pill
    drawRoundRect(ctx, px - ts(30), py - ts(28), ts(60), ts(15), ts(4));
    ctx.fillStyle = isSel ? '#0284c7' : '#0f172a';
    ctx.fill();
    ctx.strokeStyle = pinColor;
    ctx.lineWidth = ts(1.3);
    ctx.stroke();
    ctx.fillStyle = '#f8fafc';
    ctx.font = `800 ${ts(8)}px ${FONT_STACK}`;
    ctx.fillText(fitText(ctx, w.workerName || '', ts(54)), px, py - ts(20.5));
  });

  ctx.restore();

  // Footer Legend & Calibration Info
  ctx.fillStyle = '#0d1527';
  ctx.fillRect(0, H - 84, W, 84);
  ctx.strokeStyle = '#1e3a5f';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(0, H - 84);
  ctx.lineTo(W, H - 84);
  ctx.stroke();

  const legendItems = [
    { color: '#22c55e', text: `정상 블럭 체류 (${currentSlotRecords.filter(r => r.status === 'NORMAL').length}명)` },
    { color: '#eab308', text: `휴게실/화장실 (${currentSlotRecords.filter(r => r.status === 'RESTING').length}명)` },
    { color: '#ef4444', text: `지정 블럭 이탈/미체류 (${currentSlotRecords.filter(r => r.status === 'AWAY').length}명)` }
  ];
  let lx = 44;
  ctx.textAlign = 'left';
  legendItems.forEach(item => {
    ctx.beginPath();
    ctx.arc(lx + 9, H - 42, 9, 0, Math.PI * 2);
    ctx.fillStyle = item.color;
    ctx.fill();
    ctx.fillStyle = '#e2e8f0';
    ctx.font = `800 18px ${FONT_STACK}`;
    ctx.fillText(item.text, lx + 26, H - 42);
    lx += ctx.measureText(item.text).width + 62;
  });

  ctx.textAlign = 'right';
  ctx.fillStyle = '#94a3b8';
  ctx.font = `700 16px ${FONT_STACK}`;
  const calNote = basis
    ? `GPS 실측 보정: 동서 ${basis.eastWestLengthMeters}m × 남북 ${basis.northSouthLengthMeters}m (방위각 ${basis.rotationDeg}°)`
    : 'GPS 4방위 기준점 미등록 (표준 도면 좌표 사용)';
  ctx.fillText(`${calNote}   |   건명기업 대표이사 전용 비공개 감리 문서 (1 / 2)`, W - 44, H - 42);

  const img1 = canvas1.toDataURL('image/jpeg', 0.94);
  pageImages.push(img1);
  pdf.addImage(img1, 'JPEG', 0, 0, pdfWidth, pdfHeight);

  // ================= PAGE 2: DWELL AUDIT TABLE & DELAY LOGS =================
  const canvas2 = document.createElement('canvas');
  canvas2.width = W;
  canvas2.height = H;
  const ctx2 = canvas2.getContext('2d', { alpha: false });
  if (ctx2) {
    ctx2.fillStyle = '#ffffff';
    ctx2.fillRect(0, 0, W, H);

    // Header
    ctx2.fillStyle = '#0f172a';
    ctx2.fillRect(0, 0, W, 110);
    ctx2.textAlign = 'left';
    ctx2.textBaseline = 'middle';
    ctx2.fillStyle = '#38bdf8';
    ctx2.font = `900 16px ${FONT_STACK}`;
    ctx2.fillText('FACTORY 7 · DWELL AUDIT & DELAY LOG SUMMARY', 56, 36);
    ctx2.fillStyle = '#ffffff';
    ctx2.font = `900 32px ${FONT_STACK}`;
    ctx2.fillText(`중형선 7공장 체류시간 감리 집계표 및 공정 지연 기록 (${selectedDate})`, 56, 74);
    ctx2.textAlign = 'right';
    ctx2.fillStyle = '#cbd5e1';
    ctx2.font = `700 17px ${FONT_STACK}`;
    ctx2.fillText(`총 ${safeSummaries.length}명 집계 · 미조치 지연 ${unresolvedDelays.length}건 (2 / 2)`, W - 56, 74);

    // Dwell Table
    const tableX = 56;
    let curY = 140;
    const tableW = W - 112;

    ctx2.textAlign = 'left';
    ctx2.fillStyle = '#0f172a';
    ctx2.font = `900 22px ${FONT_STACK}`;
    ctx2.fillText('1. 작업자별 블럭 체류시간 감리 집계표', tableX, curY);
    curY += 28;

    const cols = [
      { label: '성명 / 사번', w: 230 },
      { label: '소속팀 / 직종', w: 300 },
      { label: '배정 블럭', w: 170 },
      { label: '배정 블럭 체류', w: 190 },
      { label: '휴게/화장실', w: 150 },
      { label: '타구역/이탈', w: 160 },
      { label: '준수율', w: 110 },
      { label: '판정', w: 120 },
      { label: '8회 타임슬롯 현황 (08:20 ~ 17:45)', w: tableW - 1430 }
    ];

    const rowH = 42;
    // Header row
    ctx2.fillStyle = '#f1f5f9';
    ctx2.fillRect(tableX, curY, tableW, 44);
    ctx2.strokeStyle = '#cbd5e1';
    ctx2.lineWidth = 1.5;
    ctx2.strokeRect(tableX, curY, tableW, 44);

    let cx = tableX;
    ctx2.fillStyle = '#334155';
    ctx2.font = `900 15px ${FONT_STACK}`;
    cols.forEach(c => {
      ctx2.fillText(c.label, cx + 10, curY + 22);
      cx += c.w;
    });
    curY += 44;

    const maxSummaryRows = Math.min(18, safeSummaries.length);
    if (maxSummaryRows === 0) {
      ctx2.strokeStyle = '#e2e8f0';
      ctx2.strokeRect(tableX, curY, tableW, 64);
      ctx2.textAlign = 'center';
      ctx2.fillStyle = '#64748b';
      ctx2.font = `700 17px ${FONT_STACK}`;
      ctx2.fillText('해당 일자의 체류시간 집계 데이터가 없습니다.', tableX + tableW / 2, curY + 32);
      ctx2.textAlign = 'left';
      curY += 64;
    } else {
      for (let i = 0; i < maxSummaryRows; i++) {
        const s = safeSummaries[i];
        if (i % 2 === 1) {
          ctx2.fillStyle = '#f8fafc';
          ctx2.fillRect(tableX, curY, tableW, rowH);
        }
        ctx2.strokeStyle = '#e2e8f0';
        ctx2.lineWidth = 1;
        ctx2.strokeRect(tableX, curY, tableW, rowH);

        const verdictText =
          s.verdict === 'EXCELLENT'
            ? '최우수'
            : s.verdict === 'NORMAL'
            ? '양호'
            : s.verdict === 'WARNING'
            ? '주의'
            : '이탈';
        const verdictColor =
          s.verdict === 'EXCELLENT'
            ? '#059669'
            : s.verdict === 'NORMAL'
            ? '#2563eb'
            : s.verdict === 'WARNING'
            ? '#d97706'
            : '#e11d48';

        cx = tableX;
        ctx2.font = `800 14.5px ${FONT_STACK}`;
        ctx2.fillStyle = '#0f172a';
        ctx2.fillText(
          fitText(ctx2, `${s.workerName || '-'} (${s.employeeId || '-'})`, cols[0].w - 16),
          cx + 10,
          curY + rowH / 2
        );
        cx += cols[0].w;

        ctx2.font = `700 13.5px ${FONT_STACK}`;
        ctx2.fillStyle = '#475569';
        ctx2.fillText(
          fitText(ctx2, `${s.teamName || '-'} / ${s.jobRole || '-'}`, cols[1].w - 16),
          cx + 10,
          curY + rowH / 2
        );
        cx += cols[1].w;

        ctx2.font = `900 14px ${FONT_STACK}`;
        ctx2.fillStyle = '#1d4ed8';
        ctx2.fillText(fitText(ctx2, s.assignedBlockName || '-', cols[2].w - 16), cx + 10, curY + rowH / 2);
        cx += cols[2].w;

        ctx2.fillStyle = '#059669';
        ctx2.fillText(formatMinutesToKorean(s.workBlockDwellMinutes || 0), cx + 10, curY + rowH / 2);
        cx += cols[3].w;

        ctx2.fillStyle = '#d97706';
        ctx2.fillText(formatMinutesToKorean(s.restAreaMinutes || 0), cx + 10, curY + rowH / 2);
        cx += cols[4].w;

        ctx2.fillStyle = (s.awayMinutes || 0) > 0 ? '#e11d48' : '#64748b';
        ctx2.fillText(formatMinutesToKorean(s.awayMinutes || 0), cx + 10, curY + rowH / 2);
        cx += cols[5].w;

        ctx2.fillStyle = verdictColor;
        ctx2.fillText(`${s.complianceRate || 0}%`, cx + 10, curY + rowH / 2);
        cx += cols[6].w;

        ctx2.fillText(verdictText, cx + 10, curY + rowH / 2);
        cx += cols[7].w;

        // 8-slot summary badges
        const slotList = Array.isArray(s.slotRecords) ? s.slotRecords : [];
        let bx = cx + 10;
        TRACKING_TIME_SLOTS.forEach((slotTime, sIdx) => {
          const sr = slotList.find(item => item.slot === slotTime);
          drawRoundRect(ctx2, bx, curY + 9, 58, 24, 5);
          ctx2.fillStyle = !sr
            ? '#e2e8f0'
            : sr.status === 'NORMAL'
            ? '#dcfce7'
            : sr.status === 'RESTING'
            ? '#fef3c7'
            : '#ffe4e6';
          ctx2.fill();
          ctx2.fillStyle = !sr
            ? '#64748b'
            : sr.status === 'NORMAL'
            ? '#166534'
            : sr.status === 'RESTING'
            ? '#92400e'
            : '#9f1239';
          ctx2.textAlign = 'center';
          ctx2.font = `900 11.5px ${FONT_STACK}`;
          ctx2.fillText(
            !sr ? `${sIdx + 1}:-` : sr.status === 'NORMAL' ? `${sIdx + 1}:정상` : sr.status === 'RESTING' ? `${sIdx + 1}:휴게` : `${sIdx + 1}:이탈`,
            bx + 29,
            curY + 21
          );
          ctx2.textAlign = 'left';
          bx += 64;
        });

        curY += rowH;
      }
      if (safeSummaries.length > maxSummaryRows) {
        ctx2.fillStyle = '#64748b';
        ctx2.font = `700 14px ${FONT_STACK}`;
        ctx2.fillText(
          `※ 외 ${safeSummaries.length - maxSummaryRows}명의 전체 기록은 엑셀(XLSX) 내보내기를 이용해 확인하세요.`,
          tableX,
          curY + 20
        );
        curY += 32;
      }
    }

    // Section 2: Critical Delay Logs
    curY = Math.max(curY + 34, 1015);
    ctx2.fillStyle = '#9f1239';
    ctx2.font = `900 22px ${FONT_STACK}`;
    ctx2.fillText('2. 공정 지연 크리티컬 사유 누적 기록 (최근 항목)', tableX, curY);
    curY += 28;

    const recentDelays = safeDelays.slice(0, 7);
    if (recentDelays.length === 0) {
      ctx2.strokeStyle = '#e2e8f0';
      ctx2.strokeRect(tableX, curY, tableW, 56);
      ctx2.fillStyle = '#64748b';
      ctx2.font = `700 16px ${FONT_STACK}`;
      ctx2.fillText('기록된 공정 지연 사유가 없습니다.', tableX + 16, curY + 28);
    } else {
      recentDelays.forEach(log => {
        if (curY > H - 100) return;
        drawRoundRect(ctx2, tableX, curY, tableW, 48, 8);
        ctx2.fillStyle = log.resolved ? '#f8fafc' : '#fff1f2';
        ctx2.fill();
        ctx2.strokeStyle = log.resolved ? '#e2e8f0' : '#fecdd3';
        ctx2.lineWidth = 1.2;
        ctx2.stroke();

        ctx2.fillStyle = log.resolved ? '#059669' : '#e11d48';
        ctx2.font = `900 13.5px ${FONT_STACK}`;
        ctx2.fillText(
          `[${log.resolved ? '조치완료' : '미조치'}] ${log.jigName || ''} · ${log.blockName || ''} (${DELAY_REASON_CATEGORIES[log.category] || log.category})`,
          tableX + 14,
          curY + 24
        );

        ctx2.fillStyle = '#0f172a';
        ctx2.font = `700 14px ${FONT_STACK}`;
        const detailText = log.actionPlan ? `${log.reason}  /  대책: ${log.actionPlan}` : log.reason || '';
        ctx2.fillText(fitText(ctx2, detailText, tableW - 600), tableX + 410, curY + 24);

        ctx2.textAlign = 'right';
        ctx2.fillStyle = '#64748b';
        ctx2.font = `700 13px ${FONT_STACK}`;
        ctx2.fillText(
          `${(log.recordedAt || '').slice(0, 16).replace('T', ' ')} · ${log.recordedByName || ''}`,
          tableX + tableW - 14,
          curY + 24
        );
        ctx2.textAlign = 'left';
        curY += 54;
      });
    }

    // Footer Signature Strip
    ctx2.fillStyle = '#64748b';
    ctx2.font = `700 14px ${FONT_STACK}`;
    ctx2.fillText(
      '※ 본 문서는 대표이사 전용 중형선 7공장 체류 감리 공식 보고서입니다.',
      tableX,
      H - 36
    );
    ctx2.textAlign = 'right';
    ctx2.fillText('결재 :   담당 (          )     /     대표이사 (          )', W - 56, H - 36);

    const img2 = canvas2.toDataURL('image/jpeg', 0.94);
    pageImages.push(img2);
    pdf.addPage('a3', 'landscape');
    pdf.addImage(img2, 'JPEG', 0, 0, pdfWidth, pdfHeight);
  }

  const pdfBlob = pdf.output('blob');
  const fileName = `중형선7공장_블럭체류감리보고서_${selectedDate}.pdf`;
  await downloadFile(pdfBlob, fileName, pageImages);
  return { fileName, pageCount: pageImages.length };
}

/**
 * Exports the Dwell Audit Table ("체류시간 감리 집계표") to a formatted Excel (.xlsx) file.
 */
export async function exportDwellSummariesExcel(
  selectedDate: string,
  summaries: WorkerDwellSummary[],
  records: FactoryGpsRecord[]
): Promise<void> {
  const recMap = new Map<string, FactoryGpsRecord[]>();
  (records || []).forEach(r => {
    if (!recMap.has(r.workerUid)) recMap.set(r.workerUid, []);
    recMap.get(r.workerUid)!.push(r);
  });

  const rows = summaries.map(s => {
    const wRecs = recMap.get(s.workerUid) || [];
    const slotCols: Record<string, string> = {};
    TRACKING_TIME_SLOTS.forEach((slot, idx) => {
      const r = wRecs.find(x => x.slot === slot) || (s.slotRecords || []).find(x => x.slot === slot);
      slotCols[`${idx + 1}차(${slot})`] = r ? r.locationLabel || '-' : '미수신';
    });

    const verdictLabel =
      s.verdict === 'EXCELLENT'
        ? '최우수'
        : s.verdict === 'NORMAL'
        ? '양호'
        : s.verdict === 'WARNING'
        ? '주의 요망'
        : '공정 이탈';

    return {
      기준일자: s.date || selectedDate,
      성명: s.workerName || '',
      사번: s.employeeId || '',
      소속팀: s.teamName || '',
      직종: s.jobRole || '',
      배정블럭: s.assignedBlockName || '',
      '총 관제시간(분)': s.totalShiftMinutes || 0,
      '배정블럭 체류': formatMinutesToKorean(s.workBlockDwellMinutes || 0),
      '배정블럭 체류(분)': s.workBlockDwellMinutes || 0,
      '휴게/화장실': formatMinutesToKorean(s.restAreaMinutes || 0),
      '자리비움/이탈': formatMinutesToKorean(s.awayMinutes || 0),
      '체류 준수율(%)': s.complianceRate || 0,
      성실도판정: verdictLabel,
      ...slotCols
    };
  });

  const ws = XLSX.utils.json_to_sheet(rows.length > 0 ? rows : [{ 안내: `${selectedDate} 집계 데이터가 없습니다.` }]);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, '체류시간 감리집계');

  const buf = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
  const blob = new Blob([buf], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  });
  await downloadFile(blob, `7공장_체류시간감리집계_${selectedDate}.xlsx`);
}

/**
 * Exports an individual worker's daily slots and multi-day history to Excel (.xlsx).
 */
export async function exportIndividualWorkerExcel(params: {
  workerName: string;
  employeeId: string;
  teamName: string;
  jobRole: string;
  assignedBlockName?: string;
  selectedDate: string;
  todayRecords: FactoryGpsRecord[];
  recentDailyRows: Array<{
    date: string;
    blockName: string;
    workMinutes: number;
    restMinutes: number;
    awayMinutes: number;
    complianceRate: number;
    recordCount: number;
  }>;
}): Promise<void> {
  const slotRows = TRACKING_TIME_SLOTS.map((slot, idx) => {
    const rec = (params.todayRecords || []).find(r => r.slot === slot);
    return {
      기준일자: params.selectedDate,
      회차: `${idx + 1}차`,
      시각: slot,
      성명: params.workerName,
      사번: params.employeeId,
      소속팀: params.teamName,
      직종: params.jobRole,
      배정블럭: params.assignedBlockName || '미배정',
      감지위치: rec ? rec.locationLabel || '-' : '신호 미수신',
      판정: !rec
        ? '미기록'
        : rec.status === 'NORMAL'
        ? '배정 일치'
        : rec.status === 'RESTING'
        ? '휴게'
        : rec.blockName
        ? '타블럭 위치'
        : '구역 이탈',
      '체류 인정(분)': rec ? rec.stayMinutesInSlot || 0 : 0,
      위도: rec?.latitude ?? '',
      경도: rec?.longitude ?? ''
    };
  });

  const histRows = params.recentDailyRows.map(r => ({
    일자: r.date,
    배정및주체류블럭: r.blockName,
    블럭실체류: formatMinutesToKorean(r.workMinutes),
    휴게: formatMinutesToKorean(r.restMinutes),
    타구역이탈: formatMinutesToKorean(r.awayMinutes),
    '준수율(%)': r.complianceRate,
    감지횟수: r.recordCount
  }));

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(slotRows), '당일 시간대별 동선');
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(histRows.length > 0 ? histRows : [{ 안내: '누적 이력이 없습니다.' }]),
    '최근 이력'
  );

  const buf = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
  const blob = new Blob([buf], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  });
  const safeName = (params.workerName || '작업자').replace(/[\\/:*?"<>|]/g, '_');
  await downloadFile(blob, `7공장_개인기록_${safeName}_${params.selectedDate}.xlsx`);
}

/**
 * Exports Block Schedule & Manpower Statistics to Excel (.xlsx).
 */
export async function exportBlockScheduleExcel(
  selectedDate: string,
  stats: BlockDeploymentStats[],
  assignedCountByJig: Record<string, number>
): Promise<void> {
  const rows = stats.map(s => ({
    지그: s.jigName,
    블럭명: s.blockName,
    공정유형: s.blockType,
    담당팀: s.assignedTeam,
    시작일: s.startDate,
    마감일: s.endDate,
    '목표 소요일수': s.targetDays,
    '잔여일(D-Day)': s.remainingDays,
    '체크리스트 배정인원': assignedCountByJig[s.jigId] || 0,
    '선택일 GPS 감지인원': s.totalWorkersDeployed,
    '일평균 투입(명/일)': s.avgDailyWorkers,
    '누적 공수(시간)': s.totalManHours,
    '진척률(%)': s.currentProgress,
    공정상태:
      s.statusVerdict === 'COMPLETED'
        ? '완료'
        : s.statusVerdict === 'CRITICAL_DELAY'
        ? '지연 경고'
        : s.statusVerdict === 'BEHIND_SCHEDULE'
        ? '주의'
        : '정상 진행'
  }));

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows), '계획기간 및 공수');
  const buf = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
  const blob = new Blob([buf], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  });
  await downloadFile(blob, `7공장_블럭계획_공수통계_${selectedDate}.xlsx`);
}

/**
 * Exports Critical Delay Logs to Excel (.xlsx).
 */
export async function exportDelayLogsExcel(delayLogs: BlockDelayLog[]): Promise<void> {
  const rows = delayLogs.map(l => ({
    기록일시: (l.recordedAt || '').slice(0, 16).replace('T', ' '),
    지그: l.jigName || '',
    블럭명: l.blockName || '',
    유형: DELAY_REASON_CATEGORIES[l.category] || l.category,
    심각도: l.severity === 'CRITICAL' ? '크리티컬 지연' : l.severity === 'WARNING' ? '공정 주의' : '특이 메모',
    지연사유: l.reason || '',
    만회대책: l.actionPlan || '',
    '당시 진척률(%)': l.progressAtTime ?? 0,
    '지연일수': l.delayDays ?? 0,
    기록자: l.recordedByName || '',
    조치상태: l.resolved ? '조치 완료' : '미조치',
    조치메모: l.resolvedNote || ''
  }));

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(rows.length > 0 ? rows : [{ 안내: '기록된 지연 사유가 없습니다.' }]),
    '공정지연 기록지'
  );
  const buf = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
  const blob = new Blob([buf], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  });
  const todayStr = getLocalDateString();
  await downloadFile(blob, `7공장_공정지연기록지_${todayStr}.xlsx`);
}
