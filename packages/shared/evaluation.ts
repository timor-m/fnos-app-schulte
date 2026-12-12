export type EvaluationInput = {
  classicCompleted: number;
  classicStars: number;
  customCompleted: number;
  trackingCompleted: number;
};

export type Evaluation = {
  score: number;
  title: string;
  /** 当前称号分数线。 */
  currentMin: number;
  nextTitle: string | null;
  nextScore: number | null;
  /** 当前等级内进度 0-1（顶级为 1）。 */
  ratio: number;
};

export const EVALUATION_LEVELS = [
  { title: "初识", min: 0 },
  { title: "入门", min: 100 },
  { title: "熟练", min: 400 },
  { title: "进阶", min: 1000 },
  { title: "高手", min: 2000 },
  { title: "大师", min: 4000 },
  { title: "传奇", min: 7000 }
] as const;

const LEVELS = EVALUATION_LEVELS;

/** 训练分 = 经典通关×10 + 经典总星×3 + 自定义完成×15 + 追踪完成×12。 */
export function evaluationScore(input: EvaluationInput): number {
  return input.classicCompleted * 10 + input.classicStars * 3 + input.customCompleted * 15 + input.trackingCompleted * 12;
}

export function evaluate(input: EvaluationInput): Evaluation {
  const score = evaluationScore(input);
  let current: typeof LEVELS[number] = LEVELS[0];
  for (const level of LEVELS) {
    if (score >= level.min) current = level;
  }
  const index = LEVELS.indexOf(current);
  const next = LEVELS[index + 1] ?? null;
  const floor = current.min;
  const ceil = next?.min ?? null;
  return {
    score,
    title: current.title,
    currentMin: current.min,
    nextTitle: next?.title ?? null,
    nextScore: ceil,
    ratio: ceil === null ? 1 : Math.min(1, Math.max(0, (score - floor) / (ceil - floor)))
  };
}
