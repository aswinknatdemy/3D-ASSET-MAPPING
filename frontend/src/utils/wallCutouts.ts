import type { OfficeProp, PropType } from '../types/officeMap';

export function isDoorProp(t: PropType): boolean {
  return (
    t === 'DOOR_SINGLE_GLASS' ||
    t === 'DOOR_DOUBLE_GLASS' ||
    t === 'DOOR_SINGLE_WOOD' ||
    t === 'DOOR_DOUBLE_WOOD'
  );
}

export function isWindowProp(t: PropType): boolean {
  return t === 'WINDOW_SINGLE' || t === 'WINDOW_DOUBLE';
}

/** Doors and windows both punch openings into host walls */
export function isWallOpeningProp(t: PropType): boolean {
  return isDoorProp(t) || isWindowProp(t);
}

export function isWallProp(t: PropType): boolean {
  return (
    t === 'SOLID_WALL' ||
    t === 'GLASS_WALL' ||
    t === 'WALL_HALF' ||
    t === 'WALL_QUARTER' ||
    t === 'WALL_3_4' ||
    t === 'WALL_3_4_GLASS'
  );
}

/**
 * Finds the host wall (SOLID_WALL or GLASS_WALL) adjacent to or overlapping a door,
 * used in 3D view to fill the transom above the door with the matching wall/glass material.
 */
export function findHostWallForDoor(door: OfficeProp, allProps: OfficeProp[]): OfficeProp | null {
  const dRad = (door.rotation * Math.PI) / 180;
  const dux = Math.cos(dRad);
  const duy = Math.sin(dRad);
  const dcx = door.x + door.width / 2;
  const dcy = door.y + door.height / 2;

  let best: OfficeProp | null = null;
  let bestDist = Infinity;

  for (const wall of allProps) {
    if (!wall.is_active || !isWallProp(wall.prop_type)) continue;
    const rad = (wall.rotation * Math.PI) / 180;
    const ux = Math.cos(rad);
    const uy = Math.sin(rad);
    const alignment = Math.abs(ux * dux + uy * duy);
    if (alignment < 0.75) continue;

    const wcx = wall.x + wall.width / 2;
    const wcy = wall.y + wall.height / 2;
    const vx = dcx - wcx;
    const vy = dcy - wcy;
    const perpDist = Math.abs(-uy * vx + ux * vy);
    // Allow doors that sit slightly off the wall centerline (common in edited layouts)
    const maxPerp = Math.max(wall.height, door.height) * 2 + 48;
    if (perpDist > maxPerp) continue;

    const along = Math.abs(vx * ux + vy * uy);
    if (along <= wall.width / 2 + door.width / 2 + 24 && perpDist < bestDist) {
      bestDist = perpDist;
      best = wall;
    }
  }
  return best;
}

export interface WallSegment {
  /** Local X start relative to wall's unrotated left edge (0 .. wall.width) */
  start: number;
  /** Length of this unbroken segment in px */
  length: number;
}

/** Merged opening spans along a wall (local 0 .. wall.width). */
export function getWallOpeningCuts(
  wall: OfficeProp,
  allProps: OfficeProp[],
  kind: 'door' | 'window' | 'any' = 'any',
): WallSegment[] {
  const openings = allProps.filter((p) => {
    if (!p.is_active) return false;
    if (kind === 'door') return isDoorProp(p.prop_type);
    if (kind === 'window') return isWindowProp(p.prop_type);
    return isWallOpeningProp(p.prop_type);
  });
  if (openings.length === 0) return [];

  const rad = (wall.rotation * Math.PI) / 180;
  const ux = Math.cos(rad);
  const uy = Math.sin(rad);
  const wcx = wall.x + wall.width / 2;
  const wcy = wall.y + wall.height / 2;
  const halfL = wall.width / 2;

  const cuts: Array<[number, number]> = [];

  for (const opening of openings) {
    const dcx = opening.x + opening.width / 2;
    const dcy = opening.y + opening.height / 2;
    const vx = dcx - wcx;
    const vy = dcy - wcy;

    const perpDist = Math.abs(-uy * vx + ux * vy);
    const maxPerp = Math.max(wall.height, opening.height) * 2 + 48;
    if (perpDist > maxPerp) continue;

    const dRad = (opening.rotation * Math.PI) / 180;
    const alignment = Math.abs(ux * Math.cos(dRad) + uy * Math.sin(dRad));
    if (alignment < 0.75) continue;

    const along = vx * ux + vy * uy;
    const dHalf = opening.width / 2;
    // Slightly widen cut so door frame seats cleanly, then header spans the same.
    const pad = 1;
    const cStart = Math.max(0, along - dHalf + halfL - pad);
    const cEnd = Math.min(wall.width, along + dHalf + halfL + pad);
    if (cEnd > cStart + 2) {
      cuts.push([cStart, cEnd]);
    }
  }

  if (cuts.length === 0) return [];

  cuts.sort((a, b) => a[0] - b[0]);
  const merged: Array<[number, number]> = [cuts[0]];
  for (let i = 1; i < cuts.length; i++) {
    const prev = merged[merged.length - 1];
    if (cuts[i][0] <= prev[1] + 2) {
      prev[1] = Math.max(prev[1], cuts[i][1]);
    } else {
      merged.push(cuts[i]);
    }
  }

  return merged.map(([start, end]) => ({ start, length: end - start }));
}

/**
 * Dynamically breaks a wall where any Door/Window overlaps it, and automatically
 * patches/closes old breaks when openings move away or are deleted.
 */
export function getWallSegments(wall: OfficeProp, allProps: OfficeProp[]): WallSegment[] {
  const merged = getWallOpeningCuts(wall, allProps, 'any');
  if (merged.length === 0) {
    return [{ start: 0, length: wall.width }];
  }

  const segments: WallSegment[] = [];
  let cursor = 0;
  for (const cut of merged) {
    const cStart = cut.start;
    const cEnd = cut.start + cut.length;
    if (cStart - cursor > 2) {
      segments.push({ start: cursor, length: cStart - cursor });
    }
    cursor = Math.max(cursor, cEnd);
  }
  if (wall.width - cursor > 2) {
    segments.push({ start: cursor, length: wall.width - cursor });
  }

  return segments;
}

/**
 * Door cut spans that still need a solid/glass header above the door leaf.
 * (Windows already fill sill + header via buildWindow.)
 */
export function getWallDoorHeaderSpans(wall: OfficeProp, allProps: OfficeProp[]): WallSegment[] {
  return getWallOpeningCuts(wall, allProps, 'door');
}

/**
 * Slightly overlap wall ends at perpendicular junctions so corners seal
 * instead of leaving light-leak gaps from over-trimming.
 */
export function getWallSegmentsTrimmed(wall: OfficeProp, allProps: OfficeProp[]): WallSegment[] {
  // Keep full door/window cutouts, but do not shrink ends at corners —
  // overlapping boxes at L/T junctions look continuous; trimming caused gaps.
  return getWallSegments(wall, allProps);
}
