import type { OfficeRoom, OfficeTable } from '../types/officeMap';

/** True for open / invisible named zones (no physical walls). */
export function isInvisibleZone(room: Pick<OfficeRoom, 'wall_style'>): boolean {
  return room.wall_style === 'OPEN';
}

/** Point-in-rect test (inclusive). */
export function pointInRoom(room: Pick<OfficeRoom, 'x' | 'y' | 'width' | 'height'>, x: number, y: number): boolean {
  return x >= room.x && x <= room.x + room.width && y >= room.y && y <= room.y + room.height;
}

/**
 * Smallest room containing a point — prefers tight named zones over a full-floor Open Floor.
 */
export function findContainingRoom(rooms: OfficeRoom[], x: number, y: number): OfficeRoom | null {
  const hits = rooms.filter((r) => r.is_active !== false && pointInRoom(r, x, y));
  if (!hits.length) return null;
  return [...hits].sort((a, b) => a.width * a.height - b.width * b.height)[0];
}

/** Prefer an OPEN zone when one covers the point; otherwise any smallest room. */
export function findZoneOrRoomAt(rooms: OfficeRoom[], x: number, y: number): OfficeRoom | null {
  const zones = rooms.filter((r) => r.is_active !== false && isInvisibleZone(r) && pointInRoom(r, x, y));
  if (zones.length) {
    return [...zones].sort((a, b) => a.width * a.height - b.width * b.height)[0];
  }
  return findContainingRoom(rooms, x, y);
}

/** Display room for a desk: zone covering its center, else its parent room. */
export function resolveDisplayRoom(
  rooms: OfficeRoom[],
  table: Pick<OfficeTable, 'x' | 'y' | 'width' | 'height'>,
  parentRoom: OfficeRoom,
): OfficeRoom {
  const cx = table.x + table.width / 2;
  const cy = table.y + table.height / 2;
  return findZoneOrRoomAt(rooms, cx, cy) ?? parentRoom;
}
