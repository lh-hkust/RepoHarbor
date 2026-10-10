const SAFE_HUE_RANGES: ReadonlyArray<readonly [number, number]> = [
  [15, 75],
  [165, 195],
  [285, 345],
];

const TOTAL_SAFE_RANGE = SAFE_HUE_RANGES.reduce(
  (sum, [start, end]) => sum + (end - start),
  0,
);

function hashName(name: string): number {
  let hash = 0;
  const chars = Array.from(name);
  for (let i = 0; i < chars.length; i++) {
    hash = chars[i].codePointAt(0)! + ((hash << 5) - hash);
  }
  return Math.abs(hash);
}

function mapToSafeHue(index: number): number {
  let remaining = index % TOTAL_SAFE_RANGE;
  for (const [start, end] of SAFE_HUE_RANGES) {
    const rangeSize = end - start;
    if (remaining < rangeSize) {
      return start + remaining;
    }
    remaining -= rangeSize;
  }
  return SAFE_HUE_RANGES[0][0];
}

export function colorHash(name: string): string {
  if (!name) return 'hsl(210, 60%, 50%)';
  const hash = hashName(name);
  const hue = mapToSafeHue(hash);
  return `hsl(${hue}, 65%, 50%)`;
}

export function getDockIconContrastText(bgColor: string): string {
  const match = bgColor.match(/hsl\(\d+,\s*\d+%,\s*(\d+)%\)/);
  if (!match) return '#ffffff';
  const lightness = parseInt(match[1], 10);
  return lightness > 55 ? 'rgba(0, 0, 0, 0.87)' : '#ffffff';
}

export function getDockIconText(name: string, allNames?: string[]): string {
  if (!name) return '?';
  const chars = Array.from(name);
  if (chars.length === 0) return '?';
  if (chars.length <= 2) return chars.join('').toUpperCase();

  const firstTwo = chars.slice(0, 2).join('').toUpperCase();

  if (allNames && allNames.length > 0) {
    const sameFirstTwo = allNames.filter(
      (n) => Array.from(n).slice(0, 2).join('').toUpperCase() === firstTwo,
    );
    if (sameFirstTwo.length > 1) {
      return chars[0].toUpperCase() + chars[chars.length - 1].toUpperCase();
    }
  }

  return firstTwo;
}
