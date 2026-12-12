import {
  CURRENT_RULESET,
  MAX_LEVEL,
  customPathClosed,
  legacyGridSizeForLevel,
  levelProfileForLevel,
  shapeName,
  validateCustomConfig,
  type BoardShape,
  type CustomLevelConfig,
  type CustomShapePoint,
  type LevelProfile,
  type Ruleset
} from "../../../shared/levels";

export {
  CURRENT_RULESET,
  MAX_LEVEL,
  TIMED_FROM_LEVEL,
  SEQUENTIAL_FROM_LEVEL,
  LEVEL_BANDS,
  LAYOUT_UNLOCKS,
  isRuleset,
  isValidLevel,
  isValidScoreTime,
  isLevelUnlocked,
  firstPlayableLevel,
  gridSizeForLevel,
  targetCountForLevel,
  distractorCountForLevel,
  cellCountForLevel,
  shapeForLevel,
  shapeName,
  levelProfileForLevel,
  layoutUnlockAt,
  layoutUnlockAfter,
  levelBand,
  timeLimitForLevel,
  dynamicSwapMsForLevel,
  CUSTOM_MIN_TARGETS,
  CUSTOM_MAX_TARGETS,
  CUSTOM_MAX_DISTRACTORS,
  CUSTOM_MIN_TIME_LIMIT_MS,
  CUSTOM_MAX_TIME_LIMIT_MS,
  CUSTOM_PATH_UNIT,
  CUSTOM_PATH_CLOSE_THRESHOLD,
  CUSTOM_MIN_TARGETS_BY_SHAPE,
  CUSTOM_MIN_SWAP_MS,
  CUSTOM_MAX_SWAP_MS,
  customPathLength,
  customMaxTargetsForPath,
  customPathClosed,
  customId,
  validateCustomConfig
} from "../../../shared/levels";
export type {
  BoardShape,
  LevelBand,
  LevelProfile,
  LayoutUnlock,
  Ruleset,
  CustomLevelConfig,
  CustomLevelShape,
  CustomShapePoint
} from "../../../shared/levels";

export type CellSpec = {
  id: string;
  kind: "target" | "distractor";
  label: string;
  sequenceValue: number | null;
  color: string;
  bg: string;
  fontScale: number;
  rotation: number;
  widthPct: number;
  heightPct: number;
  placeH: "start" | "center" | "end";
  placeV: "start" | "center" | "end";
  radius: number;
  x: number;
  y: number;
  visualRadius: number;
  nodeShape: "circle" | "hex" | "triangle" | "diamond" | "capsule" | "petal";
  nodeRotation: number;
};

export type LayoutGuide =
  | { kind: "path"; d: string; dash?: boolean }
  | { kind: "circle"; cx: number; cy: number; radius: number }
  | { kind: "ellipse"; cx: number; cy: number; rx: number; ry: number; rotation: number }
  | { kind: "rect"; x: number; y: number; width: number; height: number; radius: number };

export type LevelSpec = Omit<LevelProfile, "shape"> & {
  shape: BoardShape | "drawn";
  seed: number;
  cells: CellSpec[];
  guides: LayoutGuide[];
};

type Point = { x: number; y: number };
type LayoutPoint = Point & {
  nodeShape?: CellSpec["nodeShape"];
  nodeRotation?: number;
};
export type LayoutGeometry = { points: LayoutPoint[]; guides: LayoutGuide[] };

/** 追踪玩法的初始构型：复用经典布局几何（含边界兜底）。 */
export function boardGeometry(shape: BoardShape, total: number, seed: number): LayoutGeometry {
  return stableGeometry(shape, total, seed);
}
type Random = () => number;

const TEXT_COLORS = ["#226747", "#9b4f28", "#405f82", "#5d6d1f", "#80445a"];
const CELL_BGS = ["#ffffff", "#eaf4ec", "#fdf0e2", "#eef3f9", "#f5f4e1"];
const PLACES = ["start", "center", "end"] as const;
const LETTERS = "ABCDEFGHJKLMNPQRSTUVWXYZ";

function hashString(input: string): number {
  let hash = 2166136261;
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function mulberry32(seed: number): Random {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let value = Math.imul(state ^ (state >>> 15), 1 | state);
    value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffled<T>(items: T[], rand: Random): T[] {
  const copy = [...items];
  for (let index = copy.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(rand() * (index + 1));
    [copy[index], copy[swap]] = [copy[swap], copy[index]];
  }
  return copy;
}

export function canonicalSeed(level: number, ruleset: Ruleset = CURRENT_RULESET): number {
  return hashString(`schulte:${ruleset}:${level}`);
}

export function randomSeed(): number {
  return (Date.now() ^ Math.floor(Math.random() * 0xffffffff)) >>> 0;
}

function gridPoints(total: number): LayoutPoint[] {
  const columns = Math.ceil(Math.sqrt(total));
  const rows = Math.ceil(total / columns);
  const stepX = 820 / columns;
  const stepY = 820 / rows;
  return Array.from({ length: total }, (_, index) => {
    const row = Math.floor(index / columns);
    const countInRow = Math.min(columns, total - row * columns);
    const column = index % columns;
    const rowWidth = countInRow * stepX;
    return { x: 500 - rowWidth / 2 + stepX * (column + 0.5), y: 90 + stepY * (row + 0.5) };
  });
}

function pathThrough(points: Point[], close = false): string {
  if (points.length === 0) return "";
  return `${points.map((point, index) => `${index === 0 ? "M" : "L"} ${point.x.toFixed(2)} ${point.y.toFixed(2)}`).join(" ")}${close ? " Z" : ""}`;
}

function distributeWeighted(total: number, weights: number[], minimum: number): number[] {
  const counts = weights.map(() => minimum);
  let remaining = total - minimum * weights.length;
  while (remaining > 0) {
    let selected = 0;
    let best = Number.NEGATIVE_INFINITY;
    for (let index = 0; index < weights.length; index += 1) {
      const score = weights[index] / (counts[index] + 1);
      if (score > best) {
        best = score;
        selected = index;
      }
    }
    counts[selected] += 1;
    remaining -= 1;
  }
  return counts;
}

function sampleCurve(total: number, createPoint: (ratio: number) => Point): Point[] {
  const samples: Array<Point & { travelled: number }> = [];
  let travelled = 0;
  for (let index = 0; index <= 1600; index += 1) {
    const point = createPoint(index / 1600);
    if (samples.length > 0) {
      const previous = samples[samples.length - 1];
      travelled += Math.hypot(point.x - previous.x, point.y - previous.y);
    }
    samples.push({ ...point, travelled });
  }
  let next = 1;
  return Array.from({ length: total }, (_, index) => {
    const target = travelled * index / Math.max(1, total - 1);
    while (next < samples.length - 1 && samples[next].travelled < target) next += 1;
    const a = samples[next - 1];
    const b = samples[next];
    const ratio = (target - a.travelled) / (b.travelled - a.travelled || 1);
    return { x: a.x + (b.x - a.x) * ratio, y: a.y + (b.y - a.y) * ratio };
  });
}

function hexGeometry(total: number): LayoutGeometry {
  const columns = Math.ceil(Math.sqrt(total));
  const rows = Math.ceil(total / columns);
  const hasOffsetRow = rows > 1;
  const radius = Math.min(
    880 / (Math.sqrt(3) * (columns + (hasOffsetRow ? 0.5 : 0))),
    880 / (1.5 * rows + 0.5)
  );
  const width = Math.sqrt(3) * radius;
  const stepY = radius * 1.5;
  const totalWidth = width * (columns + (hasOffsetRow ? 0.5 : 0));
  const totalHeight = radius * 2 + stepY * (rows - 1);
  const startX = (1000 - totalWidth) / 2 + width / 2;
  const startY = (1000 - totalHeight) / 2 + radius;
  const points = Array.from({ length: total }, (_, index) => {
    const row = Math.floor(index / columns);
    const column = index % columns;
    return {
      x: startX + column * width + (row % 2) * width / 2,
      y: startY + row * stepY,
      nodeShape: "hex" as const
    };
  });
  return { points, guides: [] };
}

function radialGeometry(total: number): LayoutGeometry {
  if (total === 1) return { points: [{ x: 500, y: 500 }], guides: [] };
  const ringCount = total <= 12 ? 2 : total <= 25 ? 3 : 4;
  const radii = Array.from({ length: ringCount }, (_, index) => 100 + 330 * index / (ringCount - 1));
  const counts = distributeWeighted(total - 1, radii, 3);
  const points: LayoutPoint[] = [{ x: 500, y: 500 }];
  radii.forEach((radius, ring) => {
    const count = counts[ring];
    for (let index = 0; index < count; index += 1) {
      const angle = -Math.PI / 2 + (Math.PI * 2 * index) / count + ring * 0.13;
      points.push({ x: 500 + Math.cos(angle) * radius, y: 500 + Math.sin(angle) * radius });
    }
  });
  return {
    points,
    guides: radii.map((radius) => ({ kind: "circle" as const, cx: 500, cy: 500, radius }))
  };
}

function spiralGeometry(total: number, direction: number): LayoutGeometry {
  const createPoint = (ratio: number) => {
    const radius = 42 + ratio * 388;
    const angle = direction * ratio * Math.PI * 6.3 - Math.PI / 2;
    return { x: 500 + Math.cos(angle) * radius, y: 500 + Math.sin(angle) * radius };
  };
  const points = sampleCurve(total, createPoint);
  const guidePoints = Array.from({ length: 180 }, (_, index) => createPoint(index / 179));
  return { points, guides: [{ kind: "path", d: pathThrough(guidePoints) }] };
}

function scatterGeometry(total: number, seed: number): LayoutGeometry {
  const centerSets = {
    3: [[200, 210], [800, 210], [500, 760]],
    4: [[205, 205], [795, 205], [205, 795], [795, 795]],
    5: [[190, 190], [810, 190], [500, 500], [190, 810], [810, 810]]
  } as const;
  const groupCount = total <= 16 ? 3 : total <= 30 ? 4 : 5;
  const centers = centerSets[groupCount];
  const counts = distributeWeighted(total, centers.map(() => 1), 1);
  // 超过 50 个元素时每组最多 13 格，使用五行菱形排布避免循环复用坐标。
  const slots = total > 50 ? [
    [0, -132], [-66, -66], [0, -66], [66, -66],
    [-132, 0], [-66, 0], [0, 0], [66, 0], [132, 0],
    [-66, 66], [0, 66], [66, 66], [0, 132]
  ] : [
    [-84, -84], [0, -84], [84, -84], [-126, 0], [-42, 0],
    [42, 0], [126, 0], [-84, 84], [0, 84], [84, 84]
  ];
  const points: LayoutPoint[] = [];
  centers.forEach(([cx, cy], group) => {
    const offset = (group * 2 + seed) % slots.length;
    for (let index = 0; index < counts[group]; index += 1) {
      const slot = slots[(index + offset) % slots.length];
      points.push({ x: cx + slot[0], y: cy + slot[1] });
    }
  });
  const guides = centers.map(([cx, cy]) => ({
    kind: "path" as const,
    d: pathThrough([
      { x: cx - 126, y: cy }, { x: cx - 84, y: cy - 84 }, { x: cx + 84, y: cy - 84 },
      { x: cx + 126, y: cy }, { x: cx + 84, y: cy + 84 }, { x: cx - 84, y: cy + 84 }
    ], true)
  }));
  return { points, guides };
}

function triangleGeometry(total: number): LayoutGeometry {
  const rows = Math.ceil((Math.sqrt(8 * total + 1) - 1) / 2);
  const points: LayoutPoint[] = [];
  for (let row = 0; row < rows && points.length < total; row += 1) {
    const count = row + 1;
    const step = 860 / rows;
    for (let column = 0; column < count && points.length < total; column += 1) {
      points.push({
        x: 500 + (column - (count - 1) / 2) * step,
        y: 100 + (800 * row) / Math.max(1, rows - 1),
        nodeShape: "triangle"
      });
    }
  }
  return {
    points,
    guides: [{ kind: "path", d: pathThrough([{ x: 500, y: 78 }, { x: 930, y: 922 }, { x: 70, y: 922 }], true) }]
  };
}

function waveGeometry(total: number): LayoutGeometry {
  const rows = total <= 16 ? 3 : total <= 30 ? 4 : 5;
  const counts = distributeWeighted(total, Array.from({ length: rows }, () => 1), 1);
  const points: LayoutPoint[] = [];
  const guides: LayoutGuide[] = [];
  counts.forEach((count, row) => {
    const createPoint = (ratio: number) => {
      const baseY = 135 + (730 * row) / (rows - 1);
      return { x: 85 + ratio * 830, y: baseY + Math.sin(ratio * Math.PI * 2 + row * 0.8) * 46 };
    };
    points.push(...Array.from({ length: count }, (_, index) => ({
      ...createPoint(count === 1 ? 0.5 : index / (count - 1)),
      nodeShape: "capsule" as const
    })));
    guides.push({ kind: "path", d: pathThrough(Array.from({ length: 80 }, (_, index) => createPoint(index / 79))) });
  });
  return { points, guides };
}

function fanGeometry(total: number): LayoutGeometry {
  const rows = total <= 16 ? 4 : total <= 25 ? 5 : total <= 37 ? 6 : 7;
  const radii = Array.from({ length: rows }, (_, index) => 145 + (675 * index) / Math.max(1, rows - 1));
  const counts = distributeWeighted(total, radii, 2);
  const points: LayoutPoint[] = [];
  const guides: LayoutGuide[] = [];
  const halfAngle = 0.57;
  for (let row = 0; row < rows; row += 1) {
    const count = counts[row];
    const radius = radii[row];
    for (let index = 0; index < count; index += 1) {
      const angle = count === 1 ? 0 : halfAngle * (2 * index / (count - 1) - 1);
      points.push({ x: 500 + Math.sin(angle) * radius, y: 925 - Math.cos(angle) * radius });
    }
    const startX = 500 - Math.sin(halfAngle) * radius;
    const startY = 925 - Math.cos(halfAngle) * radius;
    const endX = 500 + Math.sin(halfAngle) * radius;
    guides.push({ kind: "path", d: `M ${startX.toFixed(2)} ${startY.toFixed(2)} A ${radius} ${radius} 0 0 1 ${endX.toFixed(2)} ${startY.toFixed(2)}` });
  }
  guides.push({ kind: "path", d: "M 500 925 L 71 662 M 500 925 L 929 662" });
  return { points, guides };
}

function orbitGeometry(total: number): LayoutGeometry {
  const lanes = total <= 16 ? 2 : total <= 30 ? 3 : 4;
  const rxValues = Array.from({ length: lanes }, (_, index) => 120 + 315 * index / (lanes - 1));
  const ryValues = Array.from({ length: lanes }, (_, index) => 85 + 285 * index / (lanes - 1));
  const counts = distributeWeighted(total, rxValues.map((rx, index) => rx + ryValues[index]), 3);
  const rotation = 12 * Math.PI / 180;
  const points: LayoutPoint[] = [];
  const guides: LayoutGuide[] = [];
  counts.forEach((count, lane) => {
    const cx = 500;
    const cy = 500;
    const rx = rxValues[lane];
    const ry = ryValues[lane];
    for (let index = 0; index < count; index += 1) {
      const angle = (Math.PI * 2 * index) / count + lane * 0.31;
      const ox = Math.cos(angle) * rx;
      const oy = Math.sin(angle) * ry;
      points.push({
        x: cx + ox * Math.cos(rotation) - oy * Math.sin(rotation),
        y: cy + ox * Math.sin(rotation) + oy * Math.cos(rotation)
      });
    }
    guides.push({ kind: "ellipse", cx, cy, rx, ry, rotation: 12 });
  });
  return { points, guides };
}

function diamondGeometry(total: number): LayoutGeometry {
  const candidates: Array<Point & { distance: number }> = [];
  for (let y = -8; y <= 8; y += 1) {
    for (let x = -8; x <= 8; x += 1) {
      candidates.push({ x, y, distance: Math.abs(x) + Math.abs(y) });
    }
  }
  candidates.sort((left, right) => left.distance - right.distance || left.y - right.y || left.x - right.x);
  const selected = candidates.slice(0, total);
  const extent = Math.max(...selected.flatMap((point) => [Math.abs(point.x), Math.abs(point.y)]), 1);
  const step = 430 / extent;
  const points = selected.map((point) => ({
    x: 500 + point.x * step,
    y: 500 + point.y * step,
    nodeShape: "diamond" as const
  }));
  return {
    points,
    guides: [{ kind: "path", d: pathThrough([{ x: 500, y: 70 }, { x: 930, y: 500 }, { x: 500, y: 930 }, { x: 70, y: 500 }], true) }]
  };
}

function petalGeometry(total: number): LayoutGeometry {
  const points: LayoutPoint[] = [{ x: 500, y: 500, nodeShape: "petal" }];
  const counts = distributeWeighted(total - 1, Array.from({ length: 6 }, () => 1), 1);
  const guides: LayoutGuide[] = [];
  counts.forEach((count, petal) => {
    const direction = petal * Math.PI / 3 - Math.PI / 2;
    const rotation = direction * 180 / Math.PI;
    const cx = 500 + Math.cos(direction) * 315;
    const cy = 500 + Math.sin(direction) * 315;
    const rx = 130;
    const ry = 108;
    // 密集关卡在花心与每片花瓣之间放一个点，腾出花瓣轮廓上的点按空间。
    points.push({
      x: 500 + Math.cos(direction) * 100,
      y: 500 + Math.sin(direction) * 100,
      nodeShape: "petal",
      nodeRotation: rotation
    });
    const rimCount = count - 1;
    for (let index = 0; index < rimCount; index += 1) {
      const angle = (Math.PI * 2 * index) / rimCount;
      const along = Math.cos(angle) * rx;
      const across = Math.sin(angle) * ry;
      points.push({
        x: cx + along * Math.cos(direction) - across * Math.sin(direction),
        y: cy + along * Math.sin(direction) + across * Math.cos(direction),
        nodeShape: "petal",
        nodeRotation: rotation
      });
    }
    guides.push({ kind: "ellipse", cx, cy, rx, ry, rotation });
  });
  return { points, guides };
}

function trackGeometry(total: number): LayoutGeometry {
  const lanes = total <= 20 ? 2 : 3;
  const sizes = lanes === 2 ? [[275, 175], [430, 345]] : [[230, 145], [335, 245], [440, 345]];
  const counts = distributeWeighted(total, sizes.map(([rx, ry]) => rx + ry), 4);
  const points: LayoutPoint[] = [];
  const guides: LayoutGuide[] = [];
  sizes.forEach(([rx, ry], lane) => {
    const curve = (ratio: number) => {
      const angle = ratio * Math.PI * 2;
      const cosine = Math.cos(angle);
      const sine = Math.sin(angle);
      return {
        x: 500 + rx * Math.sign(cosine) * Math.abs(cosine) ** 0.32,
        y: 500 + ry * Math.sign(sine) * Math.abs(sine) ** 0.32
      };
    };
    const lanePoints = sampleCurve(counts[lane] + 1, curve).slice(0, -1);
    points.push(...lanePoints.map((point, index) => {
      const next = lanePoints[(index + 1) % lanePoints.length];
      return {
        ...point,
        nodeShape: "capsule" as const,
        nodeRotation: Math.atan2(next.y - point.y, next.x - point.x) * 180 / Math.PI
      };
    }));
    guides.push({ kind: "rect", x: 500 - rx, y: 500 - ry, width: rx * 2, height: ry * 2, radius: Math.min(118, ry) });
  });
  return { points, guides };
}

function snakeGeometry(total: number): LayoutGeometry {
  const rows = total <= 16 ? 3 : total <= 25 ? 4 : total <= 40 ? 5 : 6;
  const counts = distributeWeighted(total, Array.from({ length: rows }, () => 1), 1);
  const points: LayoutPoint[] = [];
  let path = "";
  counts.forEach((count, row) => {
    const y = 100 + (800 * row) / (rows - 1);
    for (let index = 0; index < count; index += 1) {
      const ratio = count === 1 ? 0.5 : index / (count - 1);
      const directed = row % 2 === 0 ? ratio : 1 - ratio;
      points.push({ x: 90 + directed * 820, y, nodeShape: "capsule" });
    }
    if (row === 0) {
      path = `M 90 ${y} L 910 ${y}`;
      return;
    }
    const previousY = 100 + (800 * (row - 1)) / (rows - 1);
    const edge = row % 2 === 1 ? 910 : 90;
    const control = edge + (row % 2 === 1 ? 62 : -62);
    path += ` Q ${control} ${(previousY + y) / 2} ${edge} ${y} L ${row % 2 === 1 ? 90 : 910} ${y}`;
  });
  return { points, guides: [{ kind: "path", d: path }] };
}

function geometryForShape(shape: BoardShape, total: number, seed: number): LayoutGeometry {
  switch (shape) {
    case "grid": return { points: gridPoints(total), guides: [] };
    case "hex": return hexGeometry(total);
    case "radial": return radialGeometry(total);
    case "spiral": return spiralGeometry(total, seed % 2 === 0 ? 1 : -1);
    case "scatter": return scatterGeometry(total, seed);
    case "triangle": return triangleGeometry(total);
    case "wave": return waveGeometry(total);
    case "fan": return fanGeometry(total);
    case "orbit": return orbitGeometry(total);
    case "diamond": return diamondGeometry(total);
    case "petal": return petalGeometry(total);
    case "track": return trackGeometry(total);
    case "snake": return snakeGeometry(total);
  }
}

function stableGeometry(shape: BoardShape, total: number, seed: number): LayoutGeometry {
  const geometry = geometryForShape(shape, total, seed);
  const usable = geometry.points.length === total && geometry.points.every((point) => (
    Number.isFinite(point.x) && Number.isFinite(point.y) && point.x >= 55 && point.x <= 945 && point.y >= 55 && point.y <= 945
  ));
  if (usable && new Set(geometry.points.map(p => `${p.x},${p.y}`)).size === total) return geometry;
  return { points: gridPoints(total), guides: [] };
}

function nearestDistance(points: Point[]): number {
  let nearest = Number.POSITIVE_INFINITY;
  for (let first = 0; first < points.length; first += 1) {
    for (let second = first + 1; second < points.length; second += 1) {
      nearest = Math.min(nearest, Math.hypot(points[first].x - points[second].x, points[first].y - points[second].y));
    }
  }
  return nearest;
}

function defaultNodeShape(shape: BoardShape): CellSpec["nodeShape"] {
  if (shape === "hex") return "hex";
  if (shape === "triangle") return "triangle";
  if (shape === "diamond") return "diamond";
  if (shape === "wave" || shape === "track" || shape === "snake") return "capsule";
  if (shape === "petal") return "petal";
  return "circle";
}

export function vectorFontSize(visualRadius: number, fontScale: number): number {
  // 1000 单位画布缩至 292px 时，最小训练字号（0.76 倍）仍有 12px。
  return Math.max(54.1, visualRadius * 1.02) * fontScale;
}

function textHalfExtents(label: string, fontScale: number, rotation: number, visualRadius: number): Point {
  const fontSize = vectorFontSize(visualRadius, fontScale);
  const width = fontSize * label.length * 0.62;
  const height = fontSize * 1.25;
  const radians = Math.abs(rotation) * Math.PI / 180;
  return {
    x: (Math.cos(radians) * width + Math.sin(radians) * height) / 2,
    y: (Math.sin(radians) * width + Math.cos(radians) * height) / 2
  };
}

function resolveFontScales(
  labels: string[],
  points: Point[],
  rotations: number[],
  desired: number[],
  minimum: number,
  visualRadius: number
): number[] {
  const scales = [...desired];
  for (let pass = 0; pass < 80; pass += 1) {
    let changed = false;
    for (let left = 0; left < points.length; left += 1) {
      const a = textHalfExtents(labels[left], scales[left], rotations[left], visualRadius);
      for (let right = left + 1; right < points.length; right += 1) {
        const b = textHalfExtents(labels[right], scales[right], rotations[right], visualRadius);
        const overlapX = Math.abs(points[left].x - points[right].x) < a.x + b.x + 8;
        const overlapY = Math.abs(points[left].y - points[right].y) < a.y + b.y + 8;
        if (!overlapX || !overlapY) continue;
        const candidate = scales[left] - minimum >= scales[right] - minimum ? left : right;
        const next = Math.max(minimum, scales[candidate] - 0.04);
        if (next < scales[candidate]) {
          scales[candidate] = next;
          changed = true;
        }
      }
    }
    if (!changed) break;
  }
  return scales;
}

function distractorLabels(count: number, rand: Random, level: number): string[] {
  const pool = shuffled([...LETTERS], rand);
  return Array.from({ length: count }, (_, index) => {
    const first = pool[index % pool.length];
    if (level < 301 || index < Math.ceil(count / 2)) return first;
    return `${first}${LETTERS[(index * 7 + Math.floor(rand() * LETTERS.length)) % LETTERS.length]}`;
  });
}

type AssembledProfile = Omit<LevelProfile, "shape"> & { shape: BoardShape | "drawn" };

function assembleLevel(
  profile: AssembledProfile,
  seed: number,
  options: { levelForLetters: number; geometry?: LayoutGeometry }
): LevelSpec {
  const rand = mulberry32(seed);
  const targets = Array.from({ length: profile.targetCount }, (_, index) => ({
    kind: "target" as const,
    label: String(index + 1),
    sequenceValue: index + 1
  }));
  const distractors = distractorLabels(profile.distractorCount, rand, options.levelForLetters).map((label) => ({
    kind: "distractor" as const,
    label,
    sequenceValue: null
  }));
  const content = shuffled([...targets, ...distractors], rand);
  const geometry = options.geometry
    ?? stableGeometry(profile.shape as BoardShape, profile.totalCount, seed);
  const points = geometry.points;
  const columns = Math.ceil(Math.sqrt(profile.totalCount));
  const baseRadius = Math.max(34, Math.min(64, 310 / columns));
  const radiusFactor: Record<CellSpec["nodeShape"], number> = {
    circle: 0.43,
    hex: 1 / Math.sqrt(3),
    triangle: 0.39,
    diamond: 0.39,
    capsule: 0.34,
    petal: 0.39
  };
  const layoutNodeShape = defaultNodeShape(profile.shape as BoardShape);
  const visibleRadius = profile.shape === "hex"
    ? nearestDistance(points) / Math.sqrt(3)
    : Math.min(baseRadius, nearestDistance(points) * radiusFactor[layoutNodeShape]);
  const colorPalette = TEXT_COLORS.slice(0, profile.visual.colorCount);
  const rotations = content.map(() => (rand() * 2 - 1) * profile.visual.maxRotation);
  const scaleRange = profile.visual.fontMax - profile.visual.fontMin;
  const scaleCandidates = content.map((_, index) => (
    profile.visual.fontMin + scaleRange * ((index % 9) / 8)
  ));
  const desiredScales = shuffled(scaleCandidates, rand);
  const fontScales = profile.shape === "grid"
    ? desiredScales
    : resolveFontScales(
      content.map((item) => item.label),
      points,
      rotations,
      desiredScales,
      profile.visual.fontMin,
      visibleRadius
    );

  const cells: CellSpec[] = content.map((item, index) => ({
    id: `${item.kind}:${item.label}:${index}`,
    ...item,
    color: colorPalette[Math.floor(rand() * colorPalette.length)],
    bg: CELL_BGS[Math.floor(rand() * CELL_BGS.length)],
    fontScale: fontScales[index],
    rotation: rotations[index],
    widthPct: profile.ruleset === "v2" ? 64 + rand() * 34 : 78 + rand() * 22,
    heightPct: profile.ruleset === "v2" ? 64 + rand() * 34 : 78 + rand() * 22,
    placeH: PLACES[Math.floor(rand() * PLACES.length)],
    placeV: PLACES[Math.floor(rand() * PLACES.length)],
    radius: 6 + Math.round(rand() * 9),
    x: points[index]?.x ?? 500,
    y: points[index]?.y ?? 500,
    visualRadius: visibleRadius,
    nodeShape: points[index]?.nodeShape ?? defaultNodeShape(profile.shape as BoardShape),
    nodeRotation: points[index]?.nodeRotation ?? 0
  }));

  return { ...profile, seed, cells, guides: geometry.guides };
}

export function buildLevel(
  level: number,
  seed = canonicalSeed(level),
  ruleset: Ruleset = CURRENT_RULESET
): LevelSpec {
  return assembleLevel(levelProfileForLevel(level, ruleset), seed, { levelForLetters: level });
}

const CUSTOM_VISUAL: LevelProfile["visual"] = { colorCount: 5, fontMin: 0.8, fontMax: 1.2, maxRotation: 4 };

function sampledPolyline(total: number, path: CustomShapePoint[], closed: boolean): Point[] {
  const pts = closed ? [...path, path[0]] : path;
  const travelled: number[] = [0];
  for (let index = 1; index < pts.length; index += 1) {
    travelled.push(travelled[index - 1] + Math.hypot(pts[index].x - pts[index - 1].x, pts[index].y - pts[index - 1].y));
  }
  const totalLength = travelled[travelled.length - 1];
  return Array.from({ length: total }, (_, index) => {
    const target = closed || total <= 1 ? (totalLength * index) / total : (totalLength * index) / (total - 1);
    let next = 1;
    while (next < travelled.length - 1 && travelled[next] < target) next += 1;
    const previous = pts[next - 1];
    const upcoming = pts[next];
    const span = travelled[next] - travelled[next - 1] || 1;
    const ratio = (target - travelled[next - 1]) / span;
    return { x: previous.x + (upcoming.x - previous.x) * ratio, y: previous.y + (upcoming.y - previous.y) * ratio };
  });
}

type CubicSegment = { start: Point; c1: Point; c2: Point; end: Point };

function catmullRomSegments(points: Point[], close: boolean): CubicSegment[] {
  if (points.length < 3) return [];
  const pts = close
    ? [points[points.length - 1], ...points, points[0], points[1]]
    : [points[0], ...points, points[points.length - 1]];
  const segments: CubicSegment[] = [];
  for (let index = 1; index < pts.length - 2; index += 1) {
    const p0 = pts[index - 1];
    const p1 = pts[index];
    const p2 = pts[index + 1];
    const p3 = pts[index + 2];
    segments.push({
      start: p1,
      c1: { x: p1.x + (p2.x - p0.x) / 6, y: p1.y + (p2.y - p0.y) / 6 },
      c2: { x: p2.x - (p3.x - p1.x) / 6, y: p2.y - (p3.y - p1.y) / 6 },
      end: p2
    });
  }
  return segments;
}

function cubicPoint(segment: CubicSegment, ratio: number): Point {
  const mt = 1 - ratio;
  const a = mt * mt * mt;
  const b = 3 * mt * mt * ratio;
  const c = 3 * mt * ratio * ratio;
  const d = ratio * ratio * ratio;
  return {
    x: a * segment.start.x + b * segment.c1.x + c * segment.c2.x + d * segment.end.x,
    y: a * segment.start.y + b * segment.c1.y + c * segment.c2.y + d * segment.end.y
  };
}

/** 手绘路径渲染为经过各顶点的平滑曲线（Catmull-Rom 转三次贝塞尔），保留笔触感。 */
function smoothPathThrough(points: Point[], close: boolean): string {
  const segments = catmullRomSegments(points, close);
  if (segments.length === 0) return pathThrough(points, close);
  const round = (value: number) => value.toFixed(1);
  let d = `M ${round(points[0].x)} ${round(points[0].y)}`;
  for (const segment of segments) {
    d += ` C ${round(segment.c1.x)} ${round(segment.c1.y)}, ${round(segment.c2.x)} ${round(segment.c2.y)}, ${round(segment.end.x)} ${round(segment.end.y)}`;
  }
  return close ? `${d} Z` : d;
}

/**
 * 沿渲染用的同一条平滑曲线按弧长等距采样：
 * 数字节点与玩家看到的笔迹严格重合（急弯处也不再偏离）。
 */
export function sampledSmoothPath(total: number, path: CustomShapePoint[], closed: boolean): Point[] {
  const segments = catmullRomSegments(path, closed);
  if (segments.length === 0) return sampledPolyline(total, path, closed);

  const samples: Array<Point & { travelled: number }> = [];
  let travelled = 0;
  const subdivisions = 32;
  for (const segment of segments) {
    for (let step = 0; step <= subdivisions; step += 1) {
      if (samples.length > 0 && step === 0) continue;
      const point = cubicPoint(segment, step / subdivisions);
      if (samples.length > 0) {
        const previous = samples[samples.length - 1];
        travelled += Math.hypot(point.x - previous.x, point.y - previous.y);
      }
      samples.push({ ...point, travelled });
    }
  }

  const totalLength = travelled;
  let next = 1;
  return Array.from({ length: total }, (_, index) => {
    const target = closed || total <= 1 ? (totalLength * index) / total : (totalLength * index) / (total - 1);
    while (next < samples.length - 1 && samples[next].travelled < target) next += 1;
    const previous = samples[next - 1];
    const upcoming = samples[next];
    const span = upcoming.travelled - previous.travelled || 1;
    const ratio = (target - previous.travelled) / span;
    return { x: previous.x + (upcoming.x - previous.x) * ratio, y: previous.y + (upcoming.y - previous.y) * ratio };
  });
}

function drawnGeometry(total: number, path: CustomShapePoint[]): LayoutGeometry {
  const closed = customPathClosed(path);
  const points = sampledSmoothPath(total, path, closed);
  const layoutPoints: LayoutPoint[] = points.map((point) => ({
    ...point,
    nodeShape: "circle" as const
  }));
  return {
    points: layoutPoints,
    guides: [{ kind: "path", d: smoothPathThrough(path, closed), dash: true }]
  };
}

/** 数字始终沿配置重新洗牌放置：手绘路径上按弧长等距取样，方向沿路径切线。 */
export function buildCustomLevel(config: CustomLevelConfig, seed: number): LevelSpec {
  const drawn = config.shape === "drawn";
  const profile: AssembledProfile = {
    ruleset: "v3",
    level: 0,
    shape: config.shape,
    targetCount: config.targetCount,
    distractorCount: config.distractorCount,
    totalCount: config.targetCount + config.distractorCount,
    visual: CUSTOM_VISUAL,
    timeLimitMs: config.timeLimitMs
  };
  return assembleLevel(profile, seed, {
    levelForLetters: 0,
    geometry: drawn ? drawnGeometry(profile.totalCount, config.path ?? []) : undefined
  });
}

/** 列表缩略预览：异常/旧格式配置（含未反序列化的 JSON 字符串）返回 null，绝不让整页渲染崩溃。 */
export function buildCustomPreview(config: unknown): LevelSpec | null {
  try {
    const parsed = (typeof config === "string" ? JSON.parse(config) : config) as CustomLevelConfig;
    if (validateCustomConfig(parsed)) return null;
    return buildCustomLevel(parsed, 42);
  } catch {
    return null;
  }
}

export function buildLegacyLevel(level: number, seed = canonicalSeed(level, "v2")): LevelSpec {
  return buildLevel(level, seed, "v2");
}

export function clampLevel(level: number): number {
  if (Number.isNaN(level)) return 1;
  return Math.min(MAX_LEVEL, Math.max(1, Math.floor(level)));
}

/**
 * 自定义关卡难度：随目标数、干扰数递增；
 * 同配置下限时越短越难，不限时最易。列表按由易到难升序排列。
 */
export function compareCustomDifficulty(a: CustomLevelConfig, b: CustomLevelConfig): number {
  const timeScore = (ms: number | null) => (ms === null ? Number.NEGATIVE_INFINITY : -ms);
  const left = timeScore(a.timeLimitMs);
  const right = timeScore(b.timeLimitMs);
  // 不能用 left - right：两个 -Infinity 相减得 NaN，会破坏排序稳定性。
  return a.targetCount - b.targetCount
    || a.distractorCount - b.distractorCount
    || (left < right ? -1 : left > right ? 1 : 0);
}

export function customShapeLabel(shape: BoardShape | "drawn"): string {
  return shape === "drawn" ? "手绘图形" : shapeName(shape);
}

export function customRuleLabels(config: CustomLevelConfig): string[] {
  const parts: string[] = [];
  if (config.distractorCount) parts.push(`${config.distractorCount} 个干扰项`);
  parts.push(config.timeLimitMs !== null ? `限时 ${Math.round(config.timeLimitMs / 1000)} 秒` : "不限时");
  if (config.dynamicSwapMs) parts.push(`每 ${Math.round(config.dynamicSwapMs / 1000)} 秒重排`);
  return parts;
}

export function describeCustomConfig(config: CustomLevelConfig): string {
  return [`${config.targetCount} 个数字`, ...customRuleLabels(config)].join(" · ");
}

/**
 * 动态玩法：未完成格子（含干扰格）的位置全部重新洗牌，已点过的格子固定不动。
 * 位置槽位由种子与重排序号决定，同 seed 同重排序列，分享挑战可复现。
 * grid 重排数组顺序（槽位即位置），矢量布局重排坐标；cell.id 保持稳定供 FLIP 动画追踪。
 */
export function shuffleUnfinishedCells(
  cells: CellSpec[],
  shape: BoardShape | "drawn",
  targetValue: number,
  seed: number,
  swapIndex: number
): CellSpec[] {
  const movable = cells
    .map((cell, index) => ({ cell, index }))
    .filter(({ cell }) => cell.kind === "distractor" || (cell.sequenceValue ?? 0) >= targetValue);
  if (movable.length < 2) return cells;

  const rand = mulberry32((seed + swapIndex * 7919) >>> 0);
  const next = cells.map((cell) => ({ ...cell }));

  if (shape === "grid") {
    const moving = movable.map(({ index }) => cells[index]);
    const shuffledCells = shuffled(moving, rand);
    movable.forEach(({ index }, order) => {
      next[index] = shuffledCells[order];
    });
    return next;
  }

  const positions = movable.map(({ index }) => ({
    x: cells[index].x,
    y: cells[index].y,
    nodeRotation: cells[index].nodeRotation
  }));
  const shuffledPositions = shuffled(positions, rand);
  movable.forEach(({ index }, order) => {
    next[index].x = shuffledPositions[order].x;
    next[index].y = shuffledPositions[order].y;
    next[index].nodeRotation = shuffledPositions[order].nodeRotation;
  });
  return next;
}

export function parseSeed(raw: string | null): number | null {
  if (!raw) return null;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 0 || value > 0xffffffff) return null;
  return value >>> 0;
}

export function legacySizeForLevel(level: number): number {
  return legacyGridSizeForLevel(level);
}
