// A4 portrait at 150 DPI
export const A4_WIDTH_PX = 1240;
export const A4_HEIGHT_PX = 1754;

const PAGE_MARGIN = 60;
const INK_LUMINANCE_THRESHOLD = 160;

type Measure = { start: number; end: number };

type StaffSystem = {
  bandTop: number;
  bandBottom: number;
  lineSpacing: number;
  measures: Measure[];
};

export async function renderImageToA4Canvas(file: File): Promise<HTMLCanvasElement> {
  const img = await loadImage(file);
  const source = drawToCanvas(img);

  try {
    const systems = analyzeScoreLayout(source);
    if (systems && systems.length > 0) {
      const reflowed = renderReflowedScore(source, systems);
      if (reflowed) return reflowed;
    }
  } catch (err) {
    console.warn("score layout analysis failed, falling back to simple fit", err);
  }

  return renderSimpleFit(source);
}

function drawToCanvas(img: HTMLImageElement): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = img.width;
  canvas.height = img.height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("canvas context not available");
  ctx.drawImage(img, 0, 0);
  return canvas;
}

function renderSimpleFit(source: HTMLCanvasElement): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = A4_WIDTH_PX;
  canvas.height = A4_HEIGHT_PX;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("canvas context not available");

  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  const scale = Math.min(canvas.width / source.width, canvas.height / source.height);
  const drawWidth = source.width * scale;
  const drawHeight = source.height * scale;
  const offsetX = (canvas.width - drawWidth) / 2;
  const offsetY = (canvas.height - drawHeight) / 2;

  ctx.drawImage(source, offsetX, offsetY, drawWidth, drawHeight);
  return canvas;
}

/**
 * Detects staff systems (groups of 5 staff lines) and the barlines within
 * each system, returning crop bands and measure x-ranges in source-image
 * pixel coordinates. Returns null if the image doesn't look like sheet music.
 */
function analyzeScoreLayout(source: HTMLCanvasElement): StaffSystem[] | null {
  const { width, height } = source;
  const ctx = source.getContext("2d");
  if (!ctx) return null;
  const { data } = ctx.getImageData(0, 0, width, height);

  // 1) binary ink map (1 = ink, 0 = background)
  const ink = new Uint8Array(width * height);
  for (let i = 0; i < width * height; i++) {
    const r = data[i * 4];
    const g = data[i * 4 + 1];
    const b = data[i * 4 + 2];
    const luminance = (r * 299 + g * 587 + b * 114) / 1000;
    ink[i] = luminance < INK_LUMINANCE_THRESHOLD ? 1 : 0;
  }

  // 2) row-wise ink projection to find staff-line candidate rows
  const rowInk = new Float64Array(height);
  let maxRowInk = 0;
  for (let y = 0; y < height; y++) {
    let sum = 0;
    const base = y * width;
    for (let x = 0; x < width; x++) sum += ink[base + x];
    rowInk[y] = sum;
    if (sum > maxRowInk) maxRowInk = sum;
  }
  if (maxRowInk < width * 0.2) return null; // doesn't look like sheet music

  const lineThreshold = maxRowInk * 0.6;
  const lineRows: number[] = [];
  for (let y = 0; y < height; y++) {
    if (rowInk[y] >= lineThreshold) lineRows.push(y);
  }
  if (lineRows.length < 5) return null;

  // merge consecutive candidate rows into single line centers
  const lineCenters: number[] = [];
  let bandStart = lineRows[0];
  let prev = lineRows[0];
  for (let i = 1; i <= lineRows.length; i++) {
    const y = lineRows[i];
    if (y === undefined || y !== prev + 1) {
      lineCenters.push((bandStart + prev) / 2);
      if (y !== undefined) bandStart = y;
    }
    if (y !== undefined) prev = y;
  }
  if (lineCenters.length < 5) return null;

  // 3) group line centers into staff systems (clusters of ~5 evenly spaced lines)
  const gaps: number[] = [];
  for (let i = 1; i < lineCenters.length; i++) gaps.push(lineCenters[i] - lineCenters[i - 1]);
  const gapMedian = median(gaps) || 1;
  const systemBreakThreshold = gapMedian * 1.8;

  const groups: number[][] = [];
  let current: number[] = [lineCenters[0]];
  for (let i = 1; i < lineCenters.length; i++) {
    if (lineCenters[i] - lineCenters[i - 1] > systemBreakThreshold) {
      groups.push(current);
      current = [];
    }
    current.push(lineCenters[i]);
  }
  groups.push(current);

  const staves = groups
    .filter((g) => g.length >= 4)
    .map((g) => ({
      staffTop: g[0],
      staffBottom: g[g.length - 1],
      lineSpacing: (g[g.length - 1] - g[0]) / (g.length - 1),
    }));

  if (staves.length === 0) return null;

  // 4) crop bands: split the page between consecutive staves at their midpoint
  const systems: StaffSystem[] = staves.map((staff, i) => {
    const margin = staff.lineSpacing * 4;
    const prevStaff = staves[i - 1];
    const nextStaff = staves[i + 1];
    const bandTop = prevStaff
      ? Math.round((prevStaff.staffBottom + staff.staffTop) / 2)
      : Math.max(0, Math.round(staff.staffTop - margin));
    const bandBottom = nextStaff
      ? Math.round((staff.staffBottom + nextStaff.staffTop) / 2)
      : Math.min(height, Math.round(staff.staffBottom + margin));

    return {
      bandTop,
      bandBottom,
      lineSpacing: staff.lineSpacing,
      measures: detectMeasures(ink, width, staff.staffTop, staff.staffBottom, staff.lineSpacing),
    };
  });

  return systems;
}

/** Detects barline x-positions within a staff's height range and returns measure x-ranges. */
function detectMeasures(
  ink: Uint8Array,
  width: number,
  staffTop: number,
  staffBottom: number,
  lineSpacing: number
): Measure[] {
  const top = Math.round(staffTop);
  const bottom = Math.round(staffBottom);
  const staffHeight = bottom - top + 1;
  if (staffHeight <= 0) return [{ start: 0, end: width }];

  // column-wise ink projection across the staff height (barlines span it fully)
  const colInk = new Float64Array(width);
  for (let x = 0; x < width; x++) {
    let sum = 0;
    for (let y = top; y <= bottom; y++) sum += ink[y * width + x];
    colInk[x] = sum;
  }

  const threshold = staffHeight * 0.8;
  const candidates: number[] = [];
  for (let x = 0; x < width; x++) {
    if (colInk[x] >= threshold) candidates.push(x);
  }
  if (candidates.length === 0) return [{ start: 0, end: width }];

  // cluster adjacent candidate columns into single barline positions
  const clusterGap = Math.max(2, lineSpacing * 0.6);
  const barlines: number[] = [];
  let clusterStart = candidates[0];
  let clusterPrev = candidates[0];
  for (let i = 1; i <= candidates.length; i++) {
    const x = candidates[i];
    if (x === undefined || x - clusterPrev > clusterGap) {
      barlines.push((clusterStart + clusterPrev) / 2);
      if (x !== undefined) clusterStart = x;
    }
    if (x !== undefined) clusterPrev = x;
  }

  // drop barlines too close to the page edges or to each other
  const minGap = lineSpacing * 2;
  const filtered: number[] = [];
  for (const x of barlines) {
    if (x < lineSpacing * 1.5 || x > width - lineSpacing * 1.5) continue;
    if (filtered.length > 0 && x - filtered[filtered.length - 1] < minGap) continue;
    filtered.push(x);
  }
  if (filtered.length === 0) return [{ start: 0, end: width }];

  const bounds = [0, ...filtered, width];
  const measures: Measure[] = [];
  for (let i = 0; i < bounds.length - 1; i++) {
    const start = bounds[i];
    const end = bounds[i + 1];
    if (end - start < lineSpacing) continue; // discard slivers
    measures.push({ start, end });
  }
  return measures.length > 0 ? measures : [{ start: 0, end: width }];
}

/**
 * Re-flows detected measures into rows that fit the A4 width, choosing a
 * scale as close to 1 (original size) as possible while still fitting the
 * total height on one page, then renders them stacked onto an A4 canvas.
 */
function renderReflowedScore(source: HTMLCanvasElement, systems: StaffSystem[]): HTMLCanvasElement | null {
  const usableWidth = A4_WIDTH_PX - PAGE_MARGIN * 2;
  const usableHeight = A4_HEIGHT_PX - PAGE_MARGIN * 2;

  // typical measure width, ignoring "whole row" fallback measures (no barlines found)
  const measureWidths = systems
    .flatMap((s) => s.measures)
    .map((m) => m.end - m.start)
    .filter((w) => w < source.width * 0.9);
  if (measureWidths.length === 0) return null;

  const typicalMeasureWidth = median(measureWidths);
  if (typicalMeasureWidth <= 0) return null;

  const lineSpacings = systems.map((s) => s.lineSpacing);
  const baseLineSpacing = median(lineSpacings) || 1;

  type Row = { system: StaffSystem; measures: Measure[] };

  let scale = 1;
  let rows: Row[] = [];

  for (let iteration = 0; iteration < 6; iteration++) {
    const measuresPerRow = Math.max(1, Math.floor(usableWidth / (typicalMeasureWidth * scale)));
    rows = [];
    for (const system of systems) {
      for (let i = 0; i < system.measures.length; i += measuresPerRow) {
        rows.push({ system, measures: system.measures.slice(i, i + measuresPerRow) });
      }
    }

    const rowGap = baseLineSpacing * scale * 1.5;
    let totalHeight = rows.length > 0 ? -rowGap : 0;
    for (const row of rows) {
      totalHeight += (row.system.bandBottom - row.system.bandTop) * scale + rowGap;
    }

    if (totalHeight <= usableHeight || scale < 0.05) break;
    scale *= usableHeight / totalHeight;
  }

  if (rows.length === 0) return null;

  const canvas = document.createElement("canvas");
  canvas.width = A4_WIDTH_PX;
  canvas.height = A4_HEIGHT_PX;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("canvas context not available");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  const rowGapPx = baseLineSpacing * scale * 1.5;
  let y = PAGE_MARGIN;
  for (const row of rows) {
    const srcX = row.measures[0].start;
    const srcEndX = row.measures[row.measures.length - 1].end;
    const srcW = srcEndX - srcX;
    const srcY = row.system.bandTop;
    const srcH = row.system.bandBottom - row.system.bandTop;
    if (srcW <= 0 || srcH <= 0) continue;

    const destW = srcW * scale;
    const destH = srcH * scale;
    const destX = (A4_WIDTH_PX - destW) / 2;

    ctx.drawImage(source, srcX, srcY, srcW, srcH, destX, y, destW, destH);
    y += destH + rowGapPx;
  }

  return canvas;
}

function median(nums: number[]): number {
  if (nums.length === 0) return 0;
  const sorted = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function loadImage(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("画像の読み込みに失敗しました"));
    };
    img.src = url;
  });
}
