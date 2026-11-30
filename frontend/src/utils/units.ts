export const PX_PER_METER = 50;

export function pxToM(px: number): number {
  return Number((px / PX_PER_METER).toFixed(2));
}

export function mToPx(meters: number): number {
  return Math.round(meters * PX_PER_METER);
}

export function formatM(px: number): string {
  return `${(px / PX_PER_METER).toFixed(2)}m`;
}
