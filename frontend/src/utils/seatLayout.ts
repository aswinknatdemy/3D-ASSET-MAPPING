import type { OfficeSeat, OfficeTable } from '../types/officeMap';
import { PX_PER_METER } from './units';

const EDGE_OFFSET = 11;
const MIN_GAP_PX = Math.round(0.35 * PX_PER_METER); // ~0.35m
const DEFAULT_GAP_PX = Math.round(0.9 * PX_PER_METER); // ~0.90m

type SeatSide = 'TOP' | 'BOTTOM' | 'LEFT' | 'RIGHT' | 'CUSTOM';

function sideSpan(table: OfficeTable, side: SeatSide): number {
  return side === 'LEFT' || side === 'RIGHT' ? table.height : table.width;
}

/** Max center-to-center gap so the chair group still fits on the table edge. */
export function maxSeatGapPx(table: OfficeTable, count: number, side: SeatSide): number {
  if (count < 2) return sideSpan(table, side);
  const pad = 16;
  return Math.max(MIN_GAP_PX, (sideSpan(table, side) - pad * 2) / (count - 1));
}

export function minSeatGapPx(): number {
  return MIN_GAP_PX;
}

/** Measure average gap from the side that has the most chairs (2+). */
export function measureSeatGapPx(table: OfficeTable): number {
  const sides: SeatSide[] = ['TOP', 'BOTTOM', 'LEFT', 'RIGHT'];
  let best: number | null = null;
  let bestCount = 0;

  for (const side of sides) {
    const seats = table.seats
      .filter((s) => s.side === side)
      .slice()
      .sort((a, b) =>
        side === 'LEFT' || side === 'RIGHT' ? a.rel_y - b.rel_y : a.rel_x - b.rel_x,
      );
    if (seats.length < 2 || seats.length < bestCount) continue;
    const first = seats[0];
    const last = seats[seats.length - 1];
    const span =
      side === 'LEFT' || side === 'RIGHT'
        ? last.rel_y - first.rel_y
        : last.rel_x - first.rel_x;
    const gap = span / (seats.length - 1);
    if (Number.isFinite(gap) && gap > 0) {
      best = gap;
      bestCount = seats.length;
    }
  }

  return best ?? DEFAULT_GAP_PX;
}

function positionsForSide(
  table: OfficeTable,
  side: SeatSide,
  count: number,
  gapPx: number,
): Array<{ rel_x: number; rel_y: number; rotation: number }> {
  if (count <= 0) return [];

  if (side === 'TOP' || side === 'BOTTOM') {
    const ry = side === 'TOP' ? -EDGE_OFFSET : table.height + EDGE_OFFSET;
    const rot = side === 'TOP' ? 0 : 180;
    if (count === 1) {
      return [{ rel_x: table.width / 2, rel_y: ry, rotation: rot }];
    }
    const gap = Math.min(gapPx, maxSeatGapPx(table, count, side));
    const total = gap * (count - 1);
    const start = (table.width - total) / 2;
    return Array.from({ length: count }, (_, i) => ({
      rel_x: Math.round((start + i * gap) * 10) / 10,
      rel_y: ry,
      rotation: rot,
    }));
  }

  if (side === 'LEFT' || side === 'RIGHT') {
    const rx = side === 'LEFT' ? -EDGE_OFFSET : table.width + EDGE_OFFSET;
    const rot = side === 'LEFT' ? 270 : 90;
    if (count === 1) {
      return [{ rel_x: rx, rel_y: table.height / 2, rotation: rot }];
    }
    const gap = Math.min(gapPx, maxSeatGapPx(table, count, side));
    const total = gap * (count - 1);
    const start = (table.height - total) / 2;
    return Array.from({ length: count }, (_, i) => ({
      rel_x: rx,
      rel_y: Math.round((start + i * gap) * 10) / 10,
      rotation: rot,
    }));
  }

  return [];
}

/** Reposition every chair on each side using a shared center-to-center gap. */
export function applySeatGap(
  table: OfficeTable,
  gapPx: number,
): Array<{ id: number; rel_x: number; rel_y: number; rotation: number }> {
  const sides: SeatSide[] = ['TOP', 'BOTTOM', 'LEFT', 'RIGHT'];
  const updates: Array<{ id: number; rel_x: number; rel_y: number; rotation: number }> = [];
  const clampedGap = Math.max(MIN_GAP_PX, gapPx);

  for (const side of sides) {
    const seats = table.seats
      .filter((s) => s.side === side)
      .slice()
      .sort((a, b) =>
        side === 'LEFT' || side === 'RIGHT' ? a.rel_y - b.rel_y : a.rel_x - b.rel_x,
      );
    if (!seats.length) continue;
    const positions = positionsForSide(table, side, seats.length, clampedGap);
    seats.forEach((seat, i) => {
      const pos = positions[i];
      if (!pos) return;
      updates.push({ id: seat.id, ...pos });
    });
  }

  return updates;
}

export function seatsNeedGapControl(table: OfficeTable): boolean {
  const bySide = new Map<string, number>();
  for (const s of table.seats) {
    bySide.set(s.side, (bySide.get(s.side) ?? 0) + 1);
  }
  return [...bySide.values()].some((n) => n >= 2);
}
