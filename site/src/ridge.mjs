/** Громкость песни, сглаженная до холмов: куплеты и припевы видны, отдельные слоги нет. На этом рельефе стоят и сайт, и заставки видео. */
export function hills(peaks, count) {
  const wide = peaks.length / count;
  const soft = Array.from({ length: count }, (_, i) => {
    let [sum, weight] = [0, 0];
    peaks.forEach((p, k) => {
      const g = Math.exp(-(((k / wide - i) / 2.2) ** 2));
      sum += p * g;
      weight += g;
    });
    return sum / weight;
  });
  const [low, high] = [Math.min(...soft), Math.max(...soft)];
  return soft.map((s, i) => 0.12 + 0.76 * ((s - low) / (high - low)) + 0.12 * peaks[Math.round(i * wide)]);
}
