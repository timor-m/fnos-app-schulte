export function formatElapsed(ms: number): string {
  const safeMs = Math.max(0, ms);
  const totalTenths = Math.floor(safeMs / 100);
  return `${(totalTenths / 10).toFixed(1)}s`;
}

/** 倒计时专用：固定使用 mm:ss，剩余 0.x 秒仍显示 00:01。 */
export function formatCountdown(ms: number): string {
  const totalSeconds = Math.ceil(Math.max(0, ms) / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

export function formatPace(ms: number, count: number): string {
  if (count <= 0) return "-";
  return `${(ms / count / 1000).toFixed(2)}s/格`;
}

export function rateTime(timeMs: number, targetCount: number, timeLimitMs: number | null) {
  if (targetCount <= 0) return { stars: 1, secondsToNextStar: null };
  const threeStarsMs = timeLimitMs === null ? targetCount * 1000 : Math.floor(timeLimitMs * 60 / 100);
  const twoStarsMs = timeLimitMs === null ? targetCount * 1800 : Math.floor(timeLimitMs * 85 / 100);
  if (timeMs <= threeStarsMs) return { stars: 3, secondsToNextStar: null };
  const stars = timeMs <= twoStarsMs ? 2 : 1;
  const nextStarMs = stars === 2 ? threeStarsMs : twoStarsMs;
  return { stars, secondsToNextStar: Math.ceil((timeMs - nextStarMs) / 100) / 10 };
}
