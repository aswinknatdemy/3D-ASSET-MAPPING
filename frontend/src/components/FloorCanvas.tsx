import React, { useEffect, useRef, useState } from 'react';
import { ZoomIn, ZoomOut, Maximize2, Grid3X3, Group, Ungroup, Link2, Unlink, Copy, ClipboardPaste } from 'lucide-react';
import { formatM, PX_PER_METER } from '../utils/units';
import { getWallSegments, isWallProp } from '../utils/wallCutouts';
import type {
  AssetDirectoryItem,
  OfficeFloorLayout,
  OfficeRoom,
  OfficeTable,
  OfficeSeat,
  OfficeProp,
  SelectedEntity,
} from '../types/officeMap';
import type { PaletteDragItem } from './DirectorySidebar';
import { isInvisibleZone, resolveDisplayRoom } from '../utils/roomZones';

export type MultiSelectItem = { kind: 'room' | 'table' | 'prop'; id: number };

interface FloorCanvasProps {
  layout: OfficeFloorLayout;
  assets?: AssetDirectoryItem[];
  editMode: boolean;
  showGrid: boolean;
  showScale?: boolean;
  snapToGrid: boolean;
  alignGuides?: boolean;
  layers: {
    rooms: boolean;
    tables: boolean;
    seats: boolean;
    employees: boolean;
    assets: boolean;
  };
  selected: SelectedEntity;
  multiSelected?: MultiSelectItem[];
  linkedMap?: Record<string, string>;
  lockedKeys?: Record<string, boolean>;
  highlightTarget: { roomId?: number | null; tableId?: number | null; seatId?: number | null } | null;
  /** Bumped when search/directory/mapping asks the 2D view to zoom + blink a seat. */
  focusNonce?: number;
  onSelect: (entity: SelectedEntity) => void;
  onMultiSelectChange?: (items: MultiSelectItem[]) => void;
  onGroupSelected?: () => void;
  onUngroupSelected?: () => void;
  onLinkItems?: (primary: MultiSelectItem, neighbors: MultiSelectItem[]) => void;
  onUnlinkSelected?: () => void;
  hasClipboard?: boolean;
  onCopySelected?: () => void;
  onPasteCopied?: () => void;
  onMoveMany?: (updates: Array<{ kind: 'room' | 'table' | 'prop'; id: number; x: number; y: number }>) => void;
  onUpdateFloor: (patch: Partial<OfficeFloorLayout>) => void;
  onUpdateRoom: (roomId: number, patch: Partial<OfficeRoom>) => void;
  onUpdateTable: (tableId: number, patch: Partial<OfficeTable>) => void;
  onUpdateProp: (propId: number, patch: Partial<OfficeProp>) => void;
  onDropPaletteItem: (item: PaletteDragItem, x: number, y: number) => void;
  onDropEmployeeToSeat?: (employeeId: number, seatId: number) => void;
  onViewportCenterChange?: (center: { x: number; y: number }) => void;
  onToggleGrid: () => void;
}

const GRID_SIZE = 25;
const snap = (val: number, enabled: boolean) => (enabled ? Math.round(val / GRID_SIZE) * GRID_SIZE : Math.round(val));

function getInitials(name: string): string {
  return name
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0].toUpperCase())
    .join('');
}

function wrapNameLines(fullName: string, maxChars = 12): string[] {
  const words = fullName.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    if (word.length > maxChars) {
      if (current) {
        lines.push(current);
        current = '';
      }
      for (let i = 0; i < word.length; i += maxChars) {
        lines.push(word.slice(i, i + maxChars));
      }
    } else if (!current) {
      current = word;
    } else if (current.length + 1 + word.length <= maxChars) {
      current = `${current} ${word}`;
    } else {
      lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);
  return lines.slice(0, 3);
}

function getRoomFill(roomType: OfficeRoom['room_type']): string {
  switch (roomType) {
    case 'MEETING':
      return '#eff6ff';
    case 'CABIN':
      return '#fefce8';
    case 'SERVER':
      return '#f1f5f9';
    case 'LOUNGE':
      return '#f0fdf4';
    default:
      return '#ffffff';
  }
}

function getAssetShortTag(segmentIcon: string): string {
  switch (segmentIcon) {
    case 'monitor':
      return 'MON';
    case 'laptop':
      return 'LTP';
    case 'cpu':
      return 'CPU';
    case 'keyboard':
      return 'KBD';
    default:
      return 'AST';
  }
}

export const FloorCanvas: React.FC<FloorCanvasProps> = ({
  layout,
  assets = [],
  editMode,
  showGrid,
  showScale = true,
  snapToGrid,
  alignGuides = true,
  layers,
  selected,
  multiSelected = [],
  linkedMap = {},
  lockedKeys = {},
  highlightTarget,
  focusNonce = 0,
  onSelect,
  onMultiSelectChange,
  onGroupSelected,
  onUngroupSelected,
  onLinkItems,
  onUnlinkSelected,
  hasClipboard = false,
  onCopySelected,
  onPasteCopied,
  onMoveMany,
  onUpdateFloor,
  onUpdateRoom,
  onUpdateTable,
  onUpdateProp,
  onDropPaletteItem,
  onDropEmployeeToSeat,
  onViewportCenterChange,
  onToggleGrid,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const camKey = `office_mapper_2d_cam_${layout.id}`;
  const [zoom, setZoom] = useState(() => {
    try {
      const raw = localStorage.getItem(camKey);
      return raw ? Number(JSON.parse(raw).zoom ?? 0.85) : 0.85;
    } catch {
      return 0.85;
    }
  });
  const [pan, setPan] = useState<{ x: number; y: number }>(() => {
    try {
      const raw = localStorage.getItem(camKey);
      return raw && JSON.parse(raw).pan ? JSON.parse(raw).pan : { x: 24, y: 24 };
    } catch {
      return { x: 24, y: 24 };
    }
  });

  const [seatDrag, setSeatDrag] = useState<{
    employeeId: number;
    employeeName: string;
    fromSeatId: number;
    startX: number;
    startY: number;
    curX: number;
    curY: number;
    active: boolean;
  } | null>(null);

  /** 0..1 pulse for focused/selected chair blink in 2D */
  const [seatBlink, setSeatBlink] = useState(0);

  const findClosestSeat = (fx: number, fy: number, maxDist = 42) => {
    let bestId: number | null = null;
    let bestD = maxDist;
    for (const room of layout.rooms) {
      for (const table of room.tables) {
        const cx = table.width / 2;
        const cy = table.height / 2;
        const rad = (table.rotation * Math.PI) / 180;
        const cosR = Math.cos(rad);
        const sinR = Math.sin(rad);
        for (const seat of table.seats) {
          const dx = seat.rel_x - cx;
          const dy = seat.rel_y - cy;
          const wx = table.x + cx + dx * cosR - dy * sinR;
          const wy = table.y + cy + dx * sinR + dy * cosR;
          const d = Math.hypot(fx - wx, fy - wy);
          if (d < bestD) {
            bestD = d;
            bestId = seat.id;
          }
        }
      }
    }
    return bestId;
  };

  useEffect(() => {
    try {
      const raw = localStorage.getItem(camKey);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (typeof parsed.zoom === 'number') setZoom(parsed.zoom);
        if (parsed.pan) setPan(parsed.pan);
      } else {
        setZoom(0.85);
        setPan({ x: 24, y: 24 });
      }
    } catch {
      // ignore
    }
  }, [camKey]);

  useEffect(() => {
    localStorage.setItem(camKey, JSON.stringify({ zoom, pan }));
    const el = containerRef.current;
    if (el && onViewportCenterChange) {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        onViewportCenterChange({
          x: Math.round((rect.width / 2 - pan.x) / zoom),
          y: Math.round((rect.height / 2 - pan.y) / zoom),
        });
      }
    }
  }, [camKey, zoom, pan, onViewportCenterChange]);

  // Blink focused / selected seats (and asset-mapped chairs)
  useEffect(() => {
    const focusSeatId =
      highlightTarget?.seatId ?? (selected?.kind === 'seat' ? selected.id : null);
    let focusAssetSeat: number | null = null;
    if (selected?.kind === 'asset') {
      outer: for (const room of layout.rooms) {
        for (const table of room.tables) {
          for (const seat of table.seats) {
            if (seat.assets.some((a) => a.asset === selected.id)) {
              focusAssetSeat = seat.id;
              break outer;
            }
            if (
              seat.current_assignment &&
              assets.some(
                (a) => a.id === selected.id && a.assigned_to === seat.current_assignment!.employee,
              )
            ) {
              focusAssetSeat = seat.id;
              break outer;
            }
          }
        }
      }
    }
    const activeId = focusSeatId ?? focusAssetSeat;
    if (!activeId) {
      setSeatBlink(0);
      return;
    }
    let raf = 0;
    const tick = (now: number) => {
      setSeatBlink((Math.sin(now * 0.009) + 1) / 2);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [highlightTarget?.seatId, selected, layout.rooms, assets]);

  // Zoom + pan 2D map to the focused seat / table / room
  useEffect(() => {
    if (!focusNonce || !containerRef.current) return;
    const seatId =
      highlightTarget?.seatId ?? (selected?.kind === 'seat' ? selected.id : null);
    const tableId =
      highlightTarget?.tableId ?? (selected?.kind === 'table' ? selected.id : null);
    const roomId =
      highlightTarget?.roomId ?? (selected?.kind === 'room' ? selected.id : null);

    let worldX: number | null = null;
    let worldY: number | null = null;

    if (seatId) {
      outer: for (const room of layout.rooms) {
        for (const table of room.tables) {
          const seat = table.seats.find((s) => s.id === seatId);
          if (!seat) continue;
          const cx = table.width / 2;
          const cy = table.height / 2;
          const rad = (table.rotation * Math.PI) / 180;
          const cosR = Math.cos(rad);
          const sinR = Math.sin(rad);
          const dx = seat.rel_x - cx;
          const dy = seat.rel_y - cy;
          worldX = table.x + cx + dx * cosR - dy * sinR;
          worldY = table.y + cy + dx * sinR + dy * cosR;
          break outer;
        }
      }
    } else if (tableId) {
      for (const room of layout.rooms) {
        const table = room.tables.find((t) => t.id === tableId);
        if (table) {
          worldX = table.x + table.width / 2;
          worldY = table.y + table.height / 2;
          break;
        }
      }
    } else if (roomId) {
      const room = layout.rooms.find((r) => r.id === roomId);
      if (room) {
        worldX = room.x + room.width / 2;
        worldY = room.y + room.height / 2;
      }
    }

    if (worldX == null || worldY == null) return;
    const rect = containerRef.current.getBoundingClientRect();
    const nextZoom = Math.min(1.75, Math.max(zoom, 1.2));
    setZoom(nextZoom);
    setPan({
      x: rect.width / 2 - worldX * nextZoom,
      y: rect.height / 2 - worldY * nextZoom,
    });
  }, [focusNonce, layout.id]); // eslint-disable-line react-hooks/exhaustive-deps

  type DragState =
    | { kind: 'pan'; startX: number; startY: number; origPanX: number; origPanY: number }
    | { kind: 'floor-resize'; startX: number; startY: number; origW: number; origH: number }
    | { kind: 'room-move'; id: number; startX: number; startY: number; origX: number; origY: number }
    | {
        kind: 'room-resize';
        id: number;
        startX: number;
        startY: number;
        origX: number;
        origY: number;
        origW: number;
        origH: number;
        edge: 'right' | 'left' | 'bottom' | 'top' | 'corner';
      }
    | { kind: 'table-move'; id: number; startX: number; startY: number; origX: number; origY: number }
    | { kind: 'table-resize'; id: number; startX: number; startY: number; origX: number; origY: number; origW: number; origH: number; rot: number; edge: 'right' | 'left' | 'bottom' | 'top' | 'corner' }
    | { kind: 'table-rotate'; id: number; cx: number; cy: number }
    | { kind: 'prop-move'; id: number; startX: number; startY: number; origX: number; origY: number }
    | { kind: 'group-move'; startX: number; startY: number; items: Array<{ kind: 'room' | 'table' | 'prop'; id: number; origX: number; origY: number }> }
    | { kind: 'prop-resize'; id: number; startX: number; startY: number; origX: number; origY: number; origW: number; origH: number; rot: number; edge: 'right' | 'left' | 'bottom' | 'top' | 'corner' }
    | { kind: 'prop-rotate'; id: number; cx: number; cy: number }
    | null;

  type AlignmentGuide = {
    coord: number;
    spanMin: number;
    spanMax: number;
    kind: 'edge' | 'center';
  };

  const [drag, setDrag] = useState<DragState>(null);
  const [magnetGuides, setMagnetGuides] = useState<{ x: AlignmentGuide | null; y: AlignmentGuide | null }>({ x: null, y: null });
  const panRef = useRef(pan);
  panRef.current = pan;
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;
  const dragStartPanRef = useRef<{ x: number; y: number }>({ x: 24, y: 24 });
  const pointerRef = useRef<{ x: number; y: number; shiftKey: boolean } | null>(null);
  const applyDragAtRef = useRef<(clientX: number, clientY: number, shiftKey: boolean, activePan: { x: number; y: number }) => void>(() => { });

  const getVisualBounds = (x: number, y: number, w: number, h: number, rotDeg = 0) => {
    const cx = x + w / 2;
    const cy = y + h / 2;
    const rad = (rotDeg * Math.PI) / 180;
    const rotW = Math.abs(w * Math.cos(rad)) + Math.abs(h * Math.sin(rad));
    const rotH = Math.abs(w * Math.sin(rad)) + Math.abs(h * Math.cos(rad));
    return {
      left: cx - rotW / 2,
      cx,
      right: cx + rotW / 2,
      top: cy - rotH / 2,
      cy,
      bottom: cy + rotH / 2,
      rotW,
      rotH,
    };
  };

  const clampToFloor = (x: number, y: number, w: number, h: number, rotDeg = 0) => {
    const rad = (rotDeg * Math.PI) / 180;
    const rotW = Math.abs(w * Math.cos(rad)) + Math.abs(h * Math.sin(rad));
    const rotH = Math.abs(w * Math.sin(rad)) + Math.abs(h * Math.cos(rad));
    const minX = (rotW - w) / 2;
    const maxX = Math.max(minX, layout.width - (w + rotW) / 2);
    const minY = (rotH - h) / 2;
    const maxY = Math.max(minY, layout.height - (h + rotH) / 2);
    return {
      x: Math.round(Math.min(maxX, Math.max(minX, x))),
      y: Math.round(Math.min(maxY, Math.max(minY, y))),
    };
  };

  const snapVisualAxisToGrid = (rawCoord: number, size: number, rotSize: number, magnetThreshold = 9) => {
    const offset = (size - rotSize) / 2;
    const visualEdge = rawCoord + offset;
    const nearestGrid = Math.round(visualEdge / GRID_SIZE) * GRID_SIZE;
    if (Math.abs(visualEdge - nearestGrid) <= magnetThreshold) {
      return Math.round(nearestGrid - offset);
    }
    return Math.round(rawCoord);
  };

  type TargetLine = { coord: number; minSpan: number; maxSpan: number; kind: 'edge' | 'center' };

  const getTargetLines = (excludeKeys: Set<string>) => {
    const xTargets: TargetLine[] = [];
    const yTargets: TargetLine[] = [];
    const pushBounds = (b: ReturnType<typeof getVisualBounds>) => {
      xTargets.push(
        { coord: b.left, minSpan: b.top, maxSpan: b.bottom, kind: 'edge' },
        { coord: b.cx, minSpan: b.top, maxSpan: b.bottom, kind: 'center' },
        { coord: b.right, minSpan: b.top, maxSpan: b.bottom, kind: 'edge' },
      );
      yTargets.push(
        { coord: b.top, minSpan: b.left, maxSpan: b.right, kind: 'edge' },
        { coord: b.cy, minSpan: b.left, maxSpan: b.right, kind: 'center' },
        { coord: b.bottom, minSpan: b.left, maxSpan: b.right, kind: 'edge' },
      );
    };

    layout.rooms.forEach((r) => {
      if (!excludeKeys.has(`room:${r.id}`)) {
        pushBounds(getVisualBounds(r.x, r.y, r.width, r.height, 0));
      }
      r.tables.forEach((t) => {
        if (!excludeKeys.has(`table:${t.id}`)) {
          pushBounds(getVisualBounds(t.x, t.y, t.width, t.height, t.rotation ?? 0));
        }
      });
    });
    (layout.props ?? []).forEach((p) => {
      if (!excludeKeys.has(`prop:${p.id}`)) {
        pushBounds(getVisualBounds(p.x, p.y, p.width, p.height, p.rotation ?? 0));
      }
    });
    return { xTargets, yTargets };
  };

  const applyMagneticSnap = (
    rawX: number,
    rawY: number,
    w: number,
    h: number,
    rotDeg: number,
    excludeKind: 'room' | 'table' | 'prop' | Set<string>,
    excludeId: number,
    threshold = 9,
    snapGridIfUnmatched = false,
  ) => {
    const excludeKeys = excludeKind instanceof Set ? excludeKind : new Set([`${excludeKind}:${excludeId}`]);
    const { xTargets, yTargets } = getTargetLines(excludeKeys);

    const dragB = getVisualBounds(rawX, rawY, w, h, rotDeg);
    const dragXCoords = [dragB.left, dragB.cx, dragB.right];
    const dragYCoords = [dragB.top, dragB.cy, dragB.bottom];

    let snappedX = rawX;
    let snappedY = rawY;
    let guideX: AlignmentGuide | null = null;
    let guideY: AlignmentGuide | null = null;

    let bestDx = threshold;
    for (const tx of xTargets) {
      for (const dc of dragXCoords) {
        const diff = Math.abs(dc - tx.coord);
        if (diff < bestDx) {
          bestDx = diff;
          snappedX = Math.round(rawX + (tx.coord - dc));
          guideX = {
            coord: tx.coord,
            spanMin: Math.min(dragB.top, tx.minSpan),
            spanMax: Math.max(dragB.bottom, tx.maxSpan),
            kind: tx.kind,
          };
        }
      }
    }

    if (!guideX && snapGridIfUnmatched) {
      snappedX = snapVisualAxisToGrid(rawX, w, dragB.rotW);
    } else if (guideX) {
      for (const tx of xTargets) {
        if (Math.abs(tx.coord - guideX.coord) < 0.5) {
          guideX.spanMin = Math.min(guideX.spanMin, tx.minSpan);
          guideX.spanMax = Math.max(guideX.spanMax, tx.maxSpan);
        }
      }
    }

    let bestDy = threshold;
    for (const ty of yTargets) {
      for (const dc of dragYCoords) {
        const diff = Math.abs(dc - ty.coord);
        if (diff < bestDy) {
          bestDy = diff;
          snappedY = Math.round(rawY + (ty.coord - dc));
          guideY = {
            coord: ty.coord,
            spanMin: Math.min(dragB.left, ty.minSpan),
            spanMax: Math.max(dragB.right, ty.maxSpan),
            kind: ty.kind,
          };
        }
      }
    }

    if (!guideY && snapGridIfUnmatched) {
      snappedY = snapVisualAxisToGrid(rawY, h, dragB.rotH);
    } else if (guideY) {
      for (const ty of yTargets) {
        if (Math.abs(ty.coord - guideY.coord) < 0.5) {
          guideY.spanMin = Math.min(guideY.spanMin, ty.minSpan);
          guideY.spanMax = Math.max(guideY.spanMax, ty.maxSpan);
        }
      }
    }

    setMagnetGuides({ x: guideX, y: guideY });
    return { x: snappedX, y: snappedY };
  };

  const getGroupItemsFor = (kind: 'room' | 'table' | 'prop', id: number): MultiSelectItem[] => {
    let gKey = '';
    if (kind === 'room') gKey = layout.rooms.find((r) => r.id === id)?.group_key || '';
    else if (kind === 'table') gKey = layout.rooms.flatMap((r) => r.tables).find((t) => t.id === id)?.group_key || '';
    else gKey = (layout.props ?? []).find((p) => p.id === id)?.group_key || '';
    const lKey = linkedMap[`${kind}:${id}`] || '';

    if (!gKey && !lKey) return [];
    const seen = new Set<string>();
    const members: MultiSelectItem[] = [];
    const addMember = (mKind: 'room' | 'table' | 'prop', mId: number) => {
      const k = `${mKind}:${mId}`;
      if (!seen.has(k)) {
        seen.add(k);
        members.push({ kind: mKind, id: mId });
      }
    };
    layout.rooms.forEach((r) => {
      if ((gKey && r.group_key === gKey) || (lKey && linkedMap[`room:${r.id}`] === lKey)) {
        addMember('room', r.id);
      }
      r.tables.forEach((t) => {
        if ((gKey && t.group_key === gKey) || (lKey && linkedMap[`table:${t.id}`] === lKey)) {
          addMember('table', t.id);
        }
      });
    });
    (layout.props ?? []).forEach((p) => {
      if ((gKey && p.group_key === gKey) || (lKey && linkedMap[`prop:${p.id}`] === lKey)) {
        addMember('prop', p.id);
      }
    });
    return members;
  };

  const getItemPos = (kind: 'room' | 'table' | 'prop', id: number) => {
    if (kind === 'room') {
      const r = layout.rooms.find((x) => x.id === id);
      return r ? { x: r.x, y: r.y } : { x: 0, y: 0 };
    }
    if (kind === 'table') {
      const t = layout.rooms.flatMap((r) => r.tables).find((x) => x.id === id);
      return t ? { x: t.x, y: t.y } : { x: 0, y: 0 };
    }
    const p = (layout.props ?? []).find((x) => x.id === id);
    return p ? { x: p.x, y: p.y } : { x: 0, y: 0 };
  };

  const handleSelectablePointerDown = (
    e: React.PointerEvent,
    kind: 'room' | 'table' | 'prop',
    id: number,
    origX: number,
    origY: number,
  ) => {
    e.stopPropagation();
    if (editMode && e.shiftKey && onMultiSelectChange) {
      const base =
        multiSelected.length > 0
          ? multiSelected
          : selected && (selected.kind === 'room' || selected.kind === 'table' || selected.kind === 'prop')
            ? [{ kind: selected.kind, id: selected.id }]
            : [];
      const exists = base.some((m) => m.kind === kind && m.id === id);
      const next = exists ? base.filter((m) => !(m.kind === kind && m.id === id)) : [...base, { kind, id }];
      onMultiSelectChange(next);
      onSelect({ kind, id });
      return;
    }

    const groupMembers = getGroupItemsFor(kind, id);
    const activeSelection =
      multiSelected.some((m) => m.kind === kind && m.id === id) && multiSelected.length >= 2
        ? multiSelected
        : groupMembers.length >= 2
          ? groupMembers
          : [];

    if (onMultiSelectChange) {
      onMultiSelectChange(activeSelection);
    }
    onSelect({ kind, id });

    if (editMode && !lockedKeys[`${kind}:${id}`]) {
      const unlockedSelection = activeSelection.filter((m) => !lockedKeys[`${m.kind}:${m.id}`]);
      if (unlockedSelection.length >= 2 && onMoveMany) {
        setDrag({
          kind: 'group-move',
          startX: e.clientX,
          startY: e.clientY,
          items: unlockedSelection.map((m) => {
            const pos = getItemPos(m.kind, m.id);
            return { kind: m.kind, id: m.id, origX: pos.x, origY: pos.y };
          }),
        });
      } else {
        setDrag({
          kind: kind === 'room' ? 'room-move' : kind === 'table' ? 'table-move' : 'prop-move',
          id,
          startX: e.clientX,
          startY: e.clientY,
          origX,
          origY,
        });
      }
    }
  };

  const selectedHasGroup = (() => {
    const check = (k: 'room' | 'table' | 'prop', id: number) => {
      if (k === 'room') return Boolean(layout.rooms.find((r) => r.id === id)?.group_key);
      if (k === 'table') return Boolean(layout.rooms.flatMap((r) => r.tables).find((t) => t.id === id)?.group_key);
      return Boolean((layout.props ?? []).find((p) => p.id === id)?.group_key);
    };
    if (multiSelected.some((m) => check(m.kind, m.id))) return true;
    if (selected && (selected.kind === 'room' || selected.kind === 'table' || selected.kind === 'prop')) {
      return check(selected.kind, selected.id);
    }
    return false;
  })();

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    el.style.touchAction = 'none';
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      e.stopPropagation();

      let dx = e.deltaX;
      let dy = e.deltaY;
      if (e.deltaMode === 1) {
        dx *= 16;
        dy *= 16;
      } else if (e.deltaMode === 2) {
        dx *= el.clientHeight;
        dy *= el.clientHeight;
      }

      const isPinch = e.ctrlKey || e.metaKey;
      // Mouse wheel notches → zoom; trackpad 2-finger scroll → pan; pinch → zoom
      const isMouseWheelZoom =
        !isPinch &&
        Math.abs(dx) < 1 &&
        e.deltaMode === 0 &&
        Math.abs(dy) >= 40 &&
        Math.abs(dy) % 10 === 0;

      if (isPinch || isMouseWheelZoom) {
        const rect = el.getBoundingClientRect();
        const curZoom = zoomRef.current;
        const curPan = panRef.current;
        // Trackpad pinch deltas are small; higher gain keeps 2-finger zoom responsive.
        const factor = isPinch
          ? Math.exp(-dy * 0.055)
          : dy < 0
            ? 1.1
            : 1 / 1.1;
        const nextZoom = Math.min(3.0, Math.max(0.1, Number((curZoom * factor).toFixed(3))));
        if (nextZoom === curZoom) return;
        const mx = e.clientX - rect.left;
        const my = e.clientY - rect.top;
        const worldX = (mx - curPan.x) / curZoom;
        const worldY = (my - curPan.y) / curZoom;
        const nextPan = {
          x: mx - worldX * nextZoom,
          y: my - worldY * nextZoom,
        };
        zoomRef.current = nextZoom;
        panRef.current = nextPan;
        setZoom(nextZoom);
        setPan(nextPan);
      } else {
        // Two-finger trackpad drag pans the floor plan
        const curPan = panRef.current;
        const nextPan = {
          x: curPan.x - dx,
          y: curPan.y - dy,
        };
        panRef.current = nextPan;
        setPan(nextPan);
      }
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  const applyDragAt = (clientX: number, clientY: number, shiftKey: boolean, activePan: { x: number; y: number }) => {
    if (!drag) return;
    if (drag.kind === 'pan') {
      const nextPan = {
        x: drag.origPanX + (clientX - drag.startX),
        y: drag.origPanY + (clientY - drag.startY),
      };
      panRef.current = nextPan;
      setPan(nextPan);
      return;
    }

    if (drag.kind === 'table-rotate' || drag.kind === 'prop-rotate') {
      if (!containerRef.current) return;
      const rect = containerRef.current.getBoundingClientRect();
      const mx = (clientX - rect.left - activePan.x) / zoom;
      const my = (clientY - rect.top - activePan.y) / zoom;
      let deg = (Math.atan2(my - drag.cy, mx - drag.cx) * 180) / Math.PI + 90;
      if (deg < 0) deg += 360;
      if (shiftKey) deg = Math.round(deg / 15) * 15;
      if (drag.kind === 'table-rotate') {
        onUpdateTable(drag.id, { rotation: Math.round(deg) % 360 });
      } else {
        onUpdateProp(drag.id, { rotation: Math.round(deg) % 360 });
      }
      return;
    }

    const dx = (clientX - drag.startX - (activePan.x - dragStartPanRef.current.x)) / zoom;
    const dy = (clientY - drag.startY - (activePan.y - dragStartPanRef.current.y)) / zoom;

    if (drag.kind === 'group-move' && onMoveMany) {
      let sDx = snap(dx, snapToGrid || shiftKey);
      let sDy = snap(dy, snapToGrid || shiftKey);
      let gMinX = Infinity;
      let gMaxX = -Infinity;
      let gMinY = Infinity;
      let gMaxY = -Infinity;
      drag.items.forEach((it) => {
        let w = 0;
        let h = 0;
        let rot = 0;
        if (it.kind === 'room') {
          const rm = layout.rooms.find((r) => r.id === it.id);
          if (rm) { w = rm.width; h = rm.height; }
        } else if (it.kind === 'table') {
          const tb = layout.rooms.flatMap((r) => r.tables).find((t) => t.id === it.id);
          if (tb) { w = tb.width; h = tb.height; rot = tb.rotation ?? 0; }
        } else {
          const pr = (layout.props ?? []).find((p) => p.id === it.id);
          if (pr) { w = pr.width; h = pr.height; rot = pr.rotation ?? 0; }
        }
        const b = getVisualBounds(it.origX, it.origY, w, h, rot);
        gMinX = Math.min(gMinX, b.left);
        gMaxX = Math.max(gMaxX, b.right);
        gMinY = Math.min(gMinY, b.top);
        gMaxY = Math.max(gMaxY, b.bottom);
      });
      if (Number.isFinite(gMinX)) {
        if (alignGuides || shiftKey) {
          const excludeSet = new Set(drag.items.map((it) => `${it.kind}:${it.id}`));
          const mag = applyMagneticSnap(
            gMinX + dx,
            gMinY + dy,
            gMaxX - gMinX,
            gMaxY - gMinY,
            0,
            excludeSet,
            -1,
            shiftKey ? 14 : 9,
            snapToGrid || shiftKey,
          );
          sDx = mag.x - gMinX;
          sDy = mag.y - gMinY;
        } else {
          setMagnetGuides({ x: null, y: null });
        }
        sDx = Math.min(layout.width - gMaxX, Math.max(-gMinX, sDx));
        sDy = Math.min(layout.height - gMaxY, Math.max(-gMinY, sDy));
      } else {
        setMagnetGuides({ x: null, y: null });
      }
      onMoveMany(
        drag.items.map((it) => ({
          kind: it.kind,
          id: it.id,
          x: Math.round(it.origX + sDx),
          y: Math.round(it.origY + sDy),
        })),
      );
      return;
    }

    if (drag.kind === 'floor-resize') {
      onUpdateFloor({
        width: Math.max(400, snap(drag.origW + dx, snapToGrid)),
        height: Math.max(300, snap(drag.origH + dy, snapToGrid)),
      });
    } else if (drag.kind === 'room-move') {
      const rm = layout.rooms.find((r) => r.id === drag.id);
      const clampedRaw = rm ? clampToFloor(drag.origX + dx, drag.origY + dy, rm.width, rm.height, 0) : { x: Math.max(0, Math.round(drag.origX + dx)), y: Math.max(0, Math.round(drag.origY + dy)) };
      if ((alignGuides || shiftKey) && rm) {
        const mag = applyMagneticSnap(
          clampedRaw.x,
          clampedRaw.y,
          rm.width,
          rm.height,
          0,
          'room',
          drag.id,
          shiftKey ? 14 : 9,
          snapToGrid || shiftKey,
        );
        onUpdateRoom(drag.id, clampToFloor(mag.x, mag.y, rm.width, rm.height, 0));
      } else {
        setMagnetGuides({ x: null, y: null });
        const sx = snapToGrid || shiftKey ? snapVisualAxisToGrid(drag.origX + dx, rm ? rm.width : 0, rm ? rm.width : 0) : Math.round(drag.origX + dx);
        const sy = snapToGrid || shiftKey ? snapVisualAxisToGrid(drag.origY + dy, rm ? rm.height : 0, rm ? rm.height : 0) : Math.round(drag.origY + dy);
        onUpdateRoom(drag.id, rm ? clampToFloor(sx, sy, rm.width, rm.height, 0) : { x: Math.max(0, sx), y: Math.max(0, sy) });
      }
    } else if (drag.kind === 'room-resize') {
      const minW = 120;
      const minH = 100;
      let nextX = drag.origX;
      let nextY = drag.origY;
      let nextW = drag.origW;
      let nextH = drag.origH;
      if (drag.edge === 'right' || drag.edge === 'corner') {
        nextW = Math.max(minW, snap(drag.origW + dx, shiftKey));
      }
      if (drag.edge === 'bottom' || drag.edge === 'corner') {
        nextH = Math.max(minH, snap(drag.origH + dy, shiftKey));
      }
      if (drag.edge === 'left') {
        const w = Math.max(minW, snap(drag.origW - dx, shiftKey));
        nextX = drag.origX + (drag.origW - w);
        nextW = w;
      }
      if (drag.edge === 'top') {
        const h = Math.max(minH, snap(drag.origH - dy, shiftKey));
        nextY = drag.origY + (drag.origH - h);
        nextH = h;
      }
      nextX = Math.max(0, Math.min(nextX, layout.width - minW));
      nextY = Math.max(0, Math.min(nextY, layout.height - minH));
      nextW = Math.min(nextW, layout.width - nextX);
      nextH = Math.min(nextH, layout.height - nextY);
      onUpdateRoom(drag.id, { x: nextX, y: nextY, width: nextW, height: nextH });
    } else if (drag.kind === 'table-move') {
      const tb = layout.rooms.flatMap((r) => r.tables).find((t) => t.id === drag.id);
      const clampedRaw = tb ? clampToFloor(drag.origX + dx, drag.origY + dy, tb.width, tb.height, tb.rotation ?? 0) : { x: Math.max(0, Math.round(drag.origX + dx)), y: Math.max(0, Math.round(drag.origY + dy)) };
      if ((alignGuides || shiftKey) && tb) {
        const mag = applyMagneticSnap(
          clampedRaw.x,
          clampedRaw.y,
          tb.width,
          tb.height,
          tb.rotation ?? 0,
          'table',
          drag.id,
          shiftKey ? 14 : 9,
          snapToGrid || shiftKey,
        );
        onUpdateTable(drag.id, clampToFloor(mag.x, mag.y, tb.width, tb.height, tb.rotation ?? 0));
      } else {
        setMagnetGuides({ x: null, y: null });
        const vb = tb ? getVisualBounds(drag.origX + dx, drag.origY + dy, tb.width, tb.height, tb.rotation ?? 0) : null;
        const sx = (snapToGrid || shiftKey) && tb && vb ? snapVisualAxisToGrid(drag.origX + dx, tb.width, vb.rotW) : Math.round(drag.origX + dx);
        const sy = (snapToGrid || shiftKey) && tb && vb ? snapVisualAxisToGrid(drag.origY + dy, tb.height, vb.rotH) : Math.round(drag.origY + dy);
        onUpdateTable(drag.id, tb ? clampToFloor(sx, sy, tb.width, tb.height, tb.rotation ?? 0) : { x: Math.max(0, sx), y: Math.max(0, sy) });
      }
    } else if (drag.kind === 'table-resize' || drag.kind === 'prop-resize') {
      const minW = drag.kind === 'table-resize' ? 40 : 16;
      const minH = drag.kind === 'table-resize' ? 25 : 8;
      const rad = (drag.rot * Math.PI) / 180;
      const cos = Math.cos(rad);
      const sin = Math.sin(rad);
      // Project screen delta onto object's local X (length) and local Y (depth) axes
      const localDx = dx * cos + dy * sin;
      const localDy = -dx * sin + dy * cos;

      let nextW = drag.origW;
      let nextH = drag.origH;
      let shiftLocalX = 0;
      let shiftLocalY = 0;

      if (drag.edge === 'right' || drag.edge === 'corner') {
        nextW = Math.max(minW, snap(drag.origW + localDx, snapToGrid));
        shiftLocalX = (nextW - drag.origW) / 2;
      } else if (drag.edge === 'left') {
        nextW = Math.max(minW, snap(drag.origW - localDx, snapToGrid));
        shiftLocalX = -(nextW - drag.origW) / 2;
      }

      if (drag.edge === 'bottom' || drag.edge === 'corner') {
        nextH = Math.max(minH, snap(drag.origH + localDy, snapToGrid));
        shiftLocalY = (nextH - drag.origH) / 2;
      } else if (drag.edge === 'top') {
        nextH = Math.max(minH, snap(drag.origH - localDy, snapToGrid));
        shiftLocalY = -(nextH - drag.origH) / 2;
      }

      // Keep opposite edge anchored in world space and clamp inside floor
      let worldShiftX = shiftLocalX * cos - shiftLocalY * sin - (nextW - drag.origW) / 2;
      let worldShiftY = shiftLocalX * sin + shiftLocalY * cos - (nextH - drag.origH) / 2;
      let clampedPos = clampToFloor(drag.origX + worldShiftX, drag.origY + worldShiftY, nextW, nextH, drag.rot);

      // Snap the moving end/edge to any other object's edge when Align guides (or Shift) is active
      if (alignGuides || shiftKey) {
        const snapThresh = shiftKey ? 14 : 9;
        const { xTargets, yTargets } = getTargetLines(
          new Set([`${drag.kind === 'table-resize' ? 'table' : 'prop'}:${drag.id}`]),
        );
        const curB = getVisualBounds(clampedPos.x, clampedPos.y, nextW, nextH, drag.rot);
        let gX: AlignmentGuide | null = null;
        let gY: AlignmentGuide | null = null;

        const isLengthEdge = drag.edge === 'left' || drag.edge === 'right';
        const isDepthEdge = drag.edge === 'top' || drag.edge === 'bottom';
        const sign = drag.edge === 'left' || drag.edge === 'top' ? -1 : 1;

        if (isLengthEdge) {
          const dirX = sign * cos;
          const dirY = sign * sin;
          if (Math.abs(dirX) > 0.85) {
            const edgeCoord = dirX > 0 ? curB.right : curB.left;
            let best = snapThresh;
            let delta = 0;
            for (const tx of xTargets) {
              const diff = tx.coord - edgeCoord;
              if (Math.abs(diff) < best) {
                best = Math.abs(diff);
                delta = diff * Math.sign(dirX);
                gX = { coord: tx.coord, spanMin: Math.min(curB.top, tx.minSpan), spanMax: Math.max(curB.bottom, tx.maxSpan), kind: tx.kind };
              }
            }
            if (gX && nextW + delta >= minW) {
              nextW = Math.round(nextW + delta);
              shiftLocalX += (sign * delta) / 2;
            }
          } else if (Math.abs(dirY) > 0.85) {
            const edgeCoord = dirY > 0 ? curB.bottom : curB.top;
            let best = snapThresh;
            let delta = 0;
            for (const ty of yTargets) {
              const diff = ty.coord - edgeCoord;
              if (Math.abs(diff) < best) {
                best = Math.abs(diff);
                delta = diff * Math.sign(dirY);
                gY = { coord: ty.coord, spanMin: Math.min(curB.left, ty.minSpan), spanMax: Math.max(curB.right, ty.maxSpan), kind: ty.kind };
              }
            }
            if (gY && nextW + delta >= minW) {
              nextW = Math.round(nextW + delta);
              shiftLocalX += (sign * delta) / 2;
            }
          }
        } else if (isDepthEdge) {
          const dirX = sign * -sin;
          const dirY = sign * cos;
          if (Math.abs(dirY) > 0.85) {
            const edgeCoord = dirY > 0 ? curB.bottom : curB.top;
            let best = snapThresh;
            let delta = 0;
            for (const ty of yTargets) {
              const diff = ty.coord - edgeCoord;
              if (Math.abs(diff) < best) {
                best = Math.abs(diff);
                delta = diff * Math.sign(dirY);
                gY = { coord: ty.coord, spanMin: Math.min(curB.left, ty.minSpan), spanMax: Math.max(curB.right, ty.maxSpan), kind: ty.kind };
              }
            }
            if (gY && nextH + delta >= minH) {
              nextH = Math.round(nextH + delta);
              shiftLocalY += (sign * delta) / 2;
            }
          } else if (Math.abs(dirX) > 0.85) {
            const edgeCoord = dirX > 0 ? curB.right : curB.left;
            let best = snapThresh;
            let delta = 0;
            for (const tx of xTargets) {
              const diff = tx.coord - edgeCoord;
              if (Math.abs(diff) < best) {
                best = Math.abs(diff);
                delta = diff * Math.sign(dirX);
                gX = { coord: tx.coord, spanMin: Math.min(curB.top, tx.minSpan), spanMax: Math.max(curB.bottom, tx.maxSpan), kind: tx.kind };
              }
            }
            if (gX && nextH + delta >= minH) {
              nextH = Math.round(nextH + delta);
              shiftLocalY += (sign * delta) / 2;
            }
          }
        }

        if (gX || gY) {
          worldShiftX = shiftLocalX * cos - shiftLocalY * sin - (nextW - drag.origW) / 2;
          worldShiftY = shiftLocalX * sin + shiftLocalY * cos - (nextH - drag.origH) / 2;
          clampedPos = clampToFloor(drag.origX + worldShiftX, drag.origY + worldShiftY, nextW, nextH, drag.rot);
        }
        setMagnetGuides({ x: gX, y: gY });
      } else {
        setMagnetGuides({ x: null, y: null });
      }

      const patch = {
        width: nextW,
        height: nextH,
        x: clampedPos.x,
        y: clampedPos.y,
      };
      if (drag.kind === 'table-resize') {
        onUpdateTable(drag.id, patch);
      } else {
        onUpdateProp(drag.id, patch);
      }
    } else if (drag.kind === 'prop-move') {
      const pr = (layout.props ?? []).find((p) => p.id === drag.id);
      const clampedRaw = pr ? clampToFloor(drag.origX + dx, drag.origY + dy, pr.width, pr.height, pr.rotation ?? 0) : { x: Math.max(0, Math.round(drag.origX + dx)), y: Math.max(0, Math.round(drag.origY + dy)) };
      if ((alignGuides || shiftKey) && pr) {
        const mag = applyMagneticSnap(
          clampedRaw.x,
          clampedRaw.y,
          pr.width,
          pr.height,
          pr.rotation ?? 0,
          'prop',
          drag.id,
          shiftKey ? 14 : 9,
          snapToGrid || shiftKey,
        );
        onUpdateProp(drag.id, clampToFloor(mag.x, mag.y, pr.width, pr.height, pr.rotation ?? 0));
      } else {
        setMagnetGuides({ x: null, y: null });
        const vb = pr ? getVisualBounds(drag.origX + dx, drag.origY + dy, pr.width, pr.height, pr.rotation ?? 0) : null;
        const sx = (snapToGrid || shiftKey) && pr && vb ? snapVisualAxisToGrid(drag.origX + dx, pr.width, vb.rotW) : Math.round(drag.origX + dx);
        const sy = (snapToGrid || shiftKey) && pr && vb ? snapVisualAxisToGrid(drag.origY + dy, pr.height, vb.rotH) : Math.round(drag.origY + dy);
        onUpdateProp(drag.id, pr ? clampToFloor(sx, sy, pr.width, pr.height, pr.rotation ?? 0) : { x: Math.max(0, sx), y: Math.max(0, sy) });
      }
    }
  };

  applyDragAtRef.current = applyDragAt;

  const isDragActive = drag !== null;
  const dragKind = drag?.kind ?? null;

  useEffect(() => {
    if (!isDragActive) return;
    dragStartPanRef.current = panRef.current;

    const onWinMove = (ev: PointerEvent) => {
      pointerRef.current = { x: ev.clientX, y: ev.clientY, shiftKey: ev.shiftKey };
      applyDragAtRef.current(ev.clientX, ev.clientY, ev.shiftKey, panRef.current);
    };
    const onWinUp = () => {
      pointerRef.current = null;
      setDrag(null);
      setMagnetGuides({ x: null, y: null });
    };

    window.addEventListener('pointermove', onWinMove);
    window.addEventListener('pointerup', onWinUp);

    let rafId = 0;
    const canAutoPan = dragKind !== 'pan' && dragKind !== 'table-rotate' && dragKind !== 'prop-rotate';
    if (canAutoPan) {
      const EDGE = 44;
      const tick = () => {
        const el = containerRef.current;
        const pt = pointerRef.current;
        if (el && pt) {
          const rect = el.getBoundingClientRect();
          let vx = 0;
          let vy = 0;
          if (pt.x < rect.left + EDGE) {
            vx = Math.min(16, ((rect.left + EDGE - pt.x) / EDGE) * 14 + 2);
          } else if (pt.x > rect.right - EDGE) {
            vx = -Math.min(16, ((pt.x - (rect.right - EDGE)) / EDGE) * 14 + 2);
          }
          if (pt.y < rect.top + EDGE) {
            vy = Math.min(16, ((rect.top + EDGE - pt.y) / EDGE) * 14 + 2);
          } else if (pt.y > rect.bottom - EDGE) {
            vy = -Math.min(16, ((pt.y - (rect.bottom - EDGE)) / EDGE) * 14 + 2);
          }
          if (vx !== 0 || vy !== 0) {
            const cur = panRef.current;
            const minPanX = Math.min(24, rect.width - layout.width * zoom - 40);
            const maxPanX = Math.max(24, rect.width * 0.25);
            const minPanY = Math.min(24, rect.height - layout.height * zoom - 40);
            const maxPanY = Math.max(24, rect.height * 0.25);
            const nextPan = {
              x: Math.round(Math.min(maxPanX, Math.max(minPanX, cur.x + vx))),
              y: Math.round(Math.min(maxPanY, Math.max(minPanY, cur.y + vy))),
            };
            if (nextPan.x !== cur.x || nextPan.y !== cur.y) {
              panRef.current = nextPan;
              setPan(nextPan);
              applyDragAtRef.current(pt.x, pt.y, pt.shiftKey, nextPan);
            }
          }
        }
        rafId = window.requestAnimationFrame(tick);
      };
      rafId = window.requestAnimationFrame(tick);
    }

    return () => {
      window.removeEventListener('pointermove', onWinMove);
      window.removeEventListener('pointerup', onWinUp);
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [isDragActive, dragKind, layout.width, layout.height, zoom]);

  const handlePointerMove = (e: React.PointerEvent) => {
    if (!drag) return;
    pointerRef.current = { x: e.clientX, y: e.clientY, shiftKey: e.shiftKey };
    applyDragAt(e.clientX, e.clientY, e.shiftKey, panRef.current);
  };

  const handlePointerUp = () => {
    pointerRef.current = null;
    setDrag(null);
    setMagnetGuides({ x: null, y: null });
  };

  const fitToScreen = () => {
    const el = containerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const scaleX = (rect.width - 48) / layout.width;
    const scaleY = (rect.height - 48) / layout.height;
    const nextZoom = Math.min(1.4, Math.max(0.1, Number(Math.min(scaleX, scaleY).toFixed(2))));
    setZoom(nextZoom);
    setPan({ x: 24, y: 24 });
  };

  const allTables: OfficeTable[] = [];
  const parentRoomByTableId = new Map<number, OfficeRoom>();
  layout.rooms.forEach((room) => {
    room.tables.forEach((t) => {
      allTables.push(t);
      parentRoomByTableId.set(t.id, room);
    });
  });

  // Detect nearby unlinked objects (within 18px / 0.36m) for quick zero-gap linking
  const nearbyUnlinked: MultiSelectItem[] = [];
  const selectedLinkKey =
    selected && (selected.kind === 'room' || selected.kind === 'table' || selected.kind === 'prop')
      ? linkedMap[`${selected.kind}:${selected.id}`] || ''
      : '';
  const selectedIsLinked = !!selectedLinkKey;

  if (editMode && selected && (selected.kind === 'room' || selected.kind === 'table' || selected.kind === 'prop')) {
    let selB: ReturnType<typeof getVisualBounds> | null = null;
    if (selected.kind === 'room') {
      const rm = layout.rooms.find((r) => r.id === selected.id);
      if (rm) selB = getVisualBounds(rm.x, rm.y, rm.width, rm.height, 0);
    } else if (selected.kind === 'table') {
      const tb = allTables.find((t) => t.id === selected.id);
      if (tb) selB = getVisualBounds(tb.x, tb.y, tb.width, tb.height, tb.rotation ?? 0);
    } else {
      const pr = (layout.props ?? []).find((p) => p.id === selected.id);
      if (pr) selB = getVisualBounds(pr.x, pr.y, pr.width, pr.height, pr.rotation ?? 0);
    }

    if (selB) {
      const LINK_PROXIMITY = 18;
      const checkNearby = (kind: 'room' | 'table' | 'prop', id: number, b: ReturnType<typeof getVisualBounds>) => {
        if (kind === selected.kind && id === selected.id) return;
        const lKey = linkedMap[`${kind}:${id}`] || '';
        if (selectedLinkKey && lKey === selectedLinkKey) return;
        const gapX = Math.max(0, Math.max(selB!.left - b.right, b.left - selB!.right));
        const gapY = Math.max(0, Math.max(selB!.top - b.bottom, b.top - selB!.bottom));
        if (gapX <= LINK_PROXIMITY && gapY <= LINK_PROXIMITY) {
          nearbyUnlinked.push({ kind, id });
        }
      };

      layout.rooms.forEach((r) => {
        if (selected.kind === 'room') {
          checkNearby('room', r.id, getVisualBounds(r.x, r.y, r.width, r.height, 0));
        }
        r.tables.forEach((t) => {
          checkNearby('table', t.id, getVisualBounds(t.x, t.y, t.width, t.height, t.rotation ?? 0));
        });
      });
      (layout.props ?? []).forEach((p) => {
        checkNearby('prop', p.id, getVisualBounds(p.x, p.y, p.width, p.height, p.rotation ?? 0));
      });
    }
  }

  return (
    <div
      ref={containerRef}
      data-testid="floor-canvas-viewport"
      className={`relative flex-1 min-w-0 min-h-0 overflow-hidden select-none touch-none bg-slate-100 ${editMode ? 'ring-2 ring-inset ring-indigo-500/50' : ''
        }`}
      onPointerMove={(e) => {
        if (seatDrag && containerRef.current) {
          const rect = containerRef.current.getBoundingClientRect();
          const curX = e.clientX - rect.left;
          const curY = e.clientY - rect.top;
          const moved = Math.hypot(curX - seatDrag.startX, curY - seatDrag.startY) > 6;
          setSeatDrag((prev) => (prev ? { ...prev, curX, curY, active: prev.active || moved } : null));
          return;
        }
        handlePointerMove(e);
      }}
      onPointerUp={(e) => {
        if (seatDrag) {
          if (seatDrag.active && containerRef.current && onDropEmployeeToSeat) {
            const rect = containerRef.current.getBoundingClientRect();
            const fx = (e.clientX - rect.left - pan.x) / zoom;
            const fy = (e.clientY - rect.top - pan.y) / zoom;
            const targetSeatId = findClosestSeat(fx, fy, 42);
            if (targetSeatId && targetSeatId !== seatDrag.fromSeatId) {
              onDropEmployeeToSeat(seatDrag.employeeId, targetSeatId);
            }
          }
          setSeatDrag(null);
          return;
        }
        handlePointerUp();
      }}
      onDragOver={(e) => {
        if (onDropEmployeeToSeat && e.dataTransfer.types.includes('application/office-person')) {
          e.preventDefault();
          e.dataTransfer.dropEffect = 'copy';
          return;
        }
        if (e.dataTransfer.types.includes('application/office-palette')) {
          e.preventDefault();
          e.dataTransfer.dropEffect = 'copy';
        }
      }}
      onDrop={(e) => {
        if (!containerRef.current) return;
        const rect = containerRef.current.getBoundingClientRect();
        const personRaw = e.dataTransfer.getData('application/office-person');
        if (personRaw && onDropEmployeeToSeat) {
          e.preventDefault();
          try {
            const person = JSON.parse(personRaw) as { id: number; full_name: string };
            const fx = (e.clientX - rect.left - pan.x) / zoom;
            const fy = (e.clientY - rect.top - pan.y) / zoom;
            const targetSeatId = findClosestSeat(fx, fy, 42);
            if (targetSeatId) {
              onDropEmployeeToSeat(person.id, targetSeatId);
            }
          } catch {
            // ignore
          }
          return;
        }
        const raw = e.dataTransfer.getData('application/office-palette');
        if (!raw) return;
        e.preventDefault();
        try {
          const item = JSON.parse(raw) as PaletteDragItem;
          const dropX = Math.max(0, snap((e.clientX - rect.left - pan.x) / zoom, snapToGrid));
          const dropY = Math.max(0, snap((e.clientY - rect.top - pan.y) / zoom, snapToGrid));
          onDropPaletteItem(item, dropX, dropY);
        } catch {
          // ignore malformed drag payload
        }
      }}
    >
      {/* Mode Banner + Group / Ungroup Floating Bar */}
      {seatDrag?.active && (
        <div
          className="fixed z-50 pointer-events-none px-2.5 py-1 rounded-full bg-indigo-600 text-white text-[11px] font-semibold shadow-lg -translate-x-1/2 -translate-y-8"
          style={{
            left: (containerRef.current?.getBoundingClientRect().left ?? 0) + seatDrag.curX,
            top: (containerRef.current?.getBoundingClientRect().top ?? 0) + seatDrag.curY,
          }}
        >
          Move / Swap: {seatDrag.employeeName}
        </div>
      )}
      <div className="absolute top-3 left-3 right-3 z-20 flex flex-wrap items-center justify-between gap-2 pointer-events-none">
        <span
          className={`px-3 py-1 rounded-full text-[11px] font-semibold border shadow-sm backdrop-blur-md ${editMode
            ? 'bg-indigo-600 text-white border-indigo-700'
            : 'bg-white/95 text-slate-700 border-slate-200'
            }`}
        >
          {editMode
            ? 'EDIT MODE · Shift+Click to multi-select, drag handles to resize/rotate'
            : 'VIEW MODE · Click any room, desk, chair, or asset'}
        </span>

        {editMode && (multiSelected.length >= 2 || selectedHasGroup || selectedIsLinked || nearbyUnlinked.length > 0 || (selected && (selected.kind === 'room' || selected.kind === 'table' || selected.kind === 'prop')) || hasClipboard) && (
          <div className="pointer-events-auto flex items-center gap-1.5 bg-white/95 border border-slate-200 rounded-xl px-2.5 py-1 shadow-lg">
            {onCopySelected && (multiSelected.length > 0 || (selected && (selected.kind === 'room' || selected.kind === 'table' || selected.kind === 'prop'))) && (
              <button
                type="button"
                onClick={onCopySelected}
                title="Copy selected object (Ctrl+C)"
                className="flex items-center gap-1 px-2 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 text-[11px] font-medium cursor-pointer"
              >
                <Copy className="w-3.5 h-3.5" /> Copy
              </button>
            )}
            {hasClipboard && onPasteCopied && (
              <button
                type="button"
                onClick={onPasteCopied}
                title="Paste copied object (Ctrl+V)"
                className="flex items-center gap-1 px-2 py-1 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-[11px] font-medium cursor-pointer"
              >
                <ClipboardPaste className="w-3.5 h-3.5" /> Paste
              </button>
            )}
            {nearbyUnlinked.length > 0 && onLinkItems && selected && (selected.kind === 'room' || selected.kind === 'table' || selected.kind === 'prop') && (
              <button
                type="button"
                onClick={() => onLinkItems({ kind: selected.kind as 'room' | 'table' | 'prop', id: selected.id }, nearbyUnlinked)}
                title="Snap flush (0px gap) and link with nearby objects"
                className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-medium cursor-pointer"
              >
                <Link2 className="w-3.5 h-3.5" /> Link ({nearbyUnlinked.length})
              </button>
            )}
            {selectedIsLinked && onUnlinkSelected && (
              <button
                type="button"
                onClick={onUnlinkSelected}
                className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-emerald-800 text-[11px] font-medium cursor-pointer"
              >
                <Unlink className="w-3.5 h-3.5" /> Unlink
              </button>
            )}
            {selectedHasGroup && onUngroupSelected ? (
              <button
                type="button"
                onClick={onUngroupSelected}
                className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 text-[11px] font-medium cursor-pointer"
              >
                <Ungroup className="w-3.5 h-3.5" /> Ungroup
              </button>
            ) : (
              multiSelected.length >= 2 &&
              onGroupSelected && (
                <button
                  type="button"
                  onClick={onGroupSelected}
                  className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-[11px] font-medium cursor-pointer"
                >
                  <Group className="w-3.5 h-3.5" /> Group ({multiSelected.length})
                </button>
              )
            )}
          </div>
        )}
      </div>

      {/* Zoom / Grid Controls */}
      <div className="absolute bottom-4 right-4 z-20 flex items-center gap-1.5 bg-white/95 border border-slate-200 rounded-xl p-1.5 shadow-lg">
        <button
          type="button"
          onClick={() => setZoom((z) => Math.max(0.1, Number((z - 0.1).toFixed(2))))}
          aria-label="Zoom out"
          className="p-1.5 rounded-lg text-slate-600 hover:bg-slate-100 cursor-pointer"
        >
          <ZoomOut className="w-4 h-4" />
        </button>
        <span className="text-xs font-mono text-slate-700 w-12 text-center font-medium">{Math.round(zoom * 100)}%</span>
        <button
          type="button"
          onClick={() => setZoom((z) => Math.min(2.4, Number((z + 0.1).toFixed(2))))}
          aria-label="Zoom in"
          className="p-1.5 rounded-lg text-slate-600 hover:bg-slate-100 cursor-pointer"
        >
          <ZoomIn className="w-4 h-4" />
        </button>
        <div className="w-px h-4 bg-slate-200 mx-0.5" />
        <button
          type="button"
          onClick={fitToScreen}
          aria-label="Fit to screen"
          className="p-1.5 rounded-lg text-slate-600 hover:bg-slate-100 cursor-pointer"
        >
          <Maximize2 className="w-4 h-4" />
        </button>
        <button
          type="button"
          onClick={onToggleGrid}
          aria-label="Toggle grid"
          className={`p-1.5 rounded-lg cursor-pointer ${showGrid ? 'bg-indigo-50 text-indigo-600' : 'text-slate-500 hover:bg-slate-100'}`}
        >
          <Grid3X3 className="w-4 h-4" />
        </button>
      </div>

      {/* Interactive SVG Architectural Floor Plan */}
      <svg
        className="w-full h-full cursor-grab active:cursor-grabbing"
        onPointerDown={(e) => {
          if (e.target === e.currentTarget) {
            onSelect({ kind: 'floor', id: layout.id });
            setDrag({ kind: 'pan', startX: e.clientX, startY: e.clientY, origPanX: pan.x, origPanY: pan.y });
          } else if ((e.target as SVGElement).dataset.bg === 'true') {
            onSelect({ kind: 'floor', id: layout.id });
            setDrag({ kind: 'pan', startX: e.clientX, startY: e.clientY, origPanX: pan.x, origPanY: pan.y });
          }
        }}
      >
        <defs>
          <pattern id="office-grid-light" width={GRID_SIZE} height={GRID_SIZE} patternUnits="userSpaceOnUse">
            <path d={`M ${GRID_SIZE} 0 L 0 0 0 ${GRID_SIZE}`} fill="none" stroke="#e2e8f0" strokeWidth="0.7" />
          </pattern>
          <pattern id="office-grid-major" width={PX_PER_METER} height={PX_PER_METER} patternUnits="userSpaceOnUse">
            <rect width={PX_PER_METER} height={PX_PER_METER} fill="url(#office-grid-light)" />
            <path d={`M ${PX_PER_METER} 0 L 0 0 0 ${PX_PER_METER}`} fill="none" stroke="#cbd5e1" strokeWidth="1.05" />
          </pattern>
          <filter id="furniture-shadow" x="-10%" y="-10%" width="125%" height="130%">
            <feDropShadow dx="0" dy="2" stdDeviation="2.5" floodColor="#0f172a" floodOpacity="0.12" />
          </filter>
          <filter id="room-shadow" x="-5%" y="-5%" width="112%" height="112%">
            <feDropShadow dx="0" dy="3" stdDeviation="4" floodColor="#0f172a" floodOpacity="0.06" />
          </filter>
        </defs>

        <g transform={`translate(${pan.x}, ${pan.y}) scale(${zoom})`}>
          {/* Architectural Floor Slab */}
          <rect
            data-bg="true"
            x={0}
            y={0}
            width={layout.width}
            height={layout.height}
            rx={0}
            fill={layout.floor_color || '#f8fafc'}
            stroke={selected?.kind === 'floor' ? '#2563eb' : '#cbd5e1'}
            strokeWidth={selected?.kind === 'floor' ? 3.5 : 2.5}
          />
          {showGrid && (
            <rect
              data-bg="true"
              x={0}
              y={0}
              width={layout.width}
              height={layout.height}
              rx={0}
              fill="url(#office-grid-major)"
              pointerEvents="none"
            />
          )}

          {/* Uniform 0.5m Architectural Rulers (Top & Left) */}
          {showScale && (
            <g pointerEvents="none">
              {/* Top Ruler */}
              <rect x={0} y={-22} width={layout.width} height={20} fill="#ffffff" fillOpacity={0.92} stroke="#cbd5e1" strokeWidth={1} />
              {Array.from({ length: Math.floor(layout.width / GRID_SIZE) + 1 }).map((_, idx) => {
                const xPos = idx * GRID_SIZE;
                const meters = idx * 0.5;
                const isMajor = idx % 2 === 0;
                return (
                  <g key={`rx-${idx}`}>
                    <line
                      x1={xPos}
                      y1={isMajor ? -22 : -12}
                      x2={xPos}
                      y2={-2}
                      stroke={isMajor ? '#475569' : '#94a3b8'}
                      strokeWidth={isMajor ? 1.2 : 0.8}
                    />
                    {isMajor && meters % 1 === 0 && (idx % 4 === 0 || layout.width <= 1600) && (
                      <text x={xPos + 3} y={-11} fill="#334155" fontSize={8.5} fontWeight={600}>
                        {meters}m
                      </text>
                    )}
                  </g>
                );
              })}

              {/* Left Ruler */}
              <rect x={-30} y={0} width={28} height={layout.height} fill="#ffffff" fillOpacity={0.92} stroke="#cbd5e1" strokeWidth={1} />
              {Array.from({ length: Math.floor(layout.height / GRID_SIZE) + 1 }).map((_, idx) => {
                const yPos = idx * GRID_SIZE;
                const meters = idx * 0.5;
                const isMajor = idx % 2 === 0;
                return (
                  <g key={`ry-${idx}`}>
                    <line
                      x1={isMajor ? -30 : -14}
                      y1={yPos}
                      x2={-2}
                      y2={yPos}
                      stroke={isMajor ? '#475569' : '#94a3b8'}
                      strokeWidth={isMajor ? 1.2 : 0.8}
                    />
                    {isMajor && meters % 1 === 0 && (idx % 4 === 0 || layout.height <= 1100) && (
                      <text x={-27} y={yPos + 10} fill="#334155" fontSize={8.5} fontWeight={600}>
                        {meters}m
                      </text>
                    )}
                  </g>
                );
              })}
            </g>
          )}
          {editMode && (
            <>
              <text x={14} y={24} fill="#64748b" fontSize={12} fontWeight={600} pointerEvents="none">
                {layout.name} · {formatM(layout.width)} × {formatM(layout.height)}
              </text>
              <rect
                x={layout.width - 22}
                y={layout.height - 22}
                width={22}
                height={22}
                rx={4}
                fill="#2563eb"
                stroke="#ffffff"
                strokeWidth={2}
                className="cursor-nwse-resize"
                onPointerDown={(e) => {
                  e.stopPropagation();
                  onSelect({ kind: 'floor', id: layout.id });
                  setDrag({
                    kind: 'floor-resize',
                    startX: e.clientX,
                    startY: e.clientY,
                    origW: layout.width,
                    origH: layout.height,
                  });
                }}
              />
            </>
          )}

          {/* Rooms with Architectural Walls & Door Swings (solid rooms first; zones painted after so empty floor stays hittable) */}
          {layers.rooms &&
            [...layout.rooms]
              .sort((a, b) => Number(isInvisibleZone(a)) - Number(isInvisibleZone(b)))
              .map((room) => {
              const isSelected =
                (selected?.kind === 'room' && selected.id === room.id) ||
                multiSelected.some((m) => m.kind === 'room' && m.id === room.id);
              const isHighlighted = highlightTarget?.roomId === room.id;
              const doorX = room.x + 28;
              const doorY = room.y + room.height;

              const zone = isInvisibleZone(room);
              const startRoomResize = (
                e: React.PointerEvent,
                edge: 'right' | 'left' | 'bottom' | 'top' | 'corner',
              ) => {
                e.stopPropagation();
                setDrag({
                  kind: 'room-resize',
                  id: room.id,
                  startX: e.clientX,
                  startY: e.clientY,
                  origX: room.x,
                  origY: room.y,
                  origW: room.width,
                  origH: room.height,
                  edge,
                });
              };

              return (
                <g
                  key={room.id}
                  data-testid={`room-${room.id}`}
                  onPointerDown={zone ? undefined : (e) => handleSelectablePointerDown(e, 'room', room.id, room.x, room.y)}
                  pointerEvents={zone ? 'none' : undefined}
                  className={zone ? undefined : editMode ? 'cursor-move' : 'cursor-pointer'}
                >
                  {/* Room Floor Slab — invisible zones stay transparent (interaction is on the overlay layer) */}
                  <rect
                    x={room.x}
                    y={room.y}
                    width={room.width}
                    height={room.height}
                    rx={zone ? 4 : 0}
                    fill={
                      zone
                        ? isSelected || isHighlighted
                          ? 'rgba(139, 92, 246, 0.06)'
                          : editMode
                            ? 'rgba(148, 163, 184, 0.03)'
                            : 'rgba(0,0,0,0.001)'
                        : room.color && !['#1e293b', '#0f172a', '#1e1b4b', '#172554'].includes(room.color.toLowerCase())
                          ? room.color
                          : getRoomFill(room.room_type)
                    }
                    filter={zone ? undefined : 'url(#room-shadow)'}
                    stroke={
                      zone
                        ? 'none'
                        : isSelected
                          ? '#2563eb'
                          : isHighlighted
                            ? '#d97706'
                            : room.wall_style === 'GLASS'
                              ? '#0284c7'
                              : '#334155'
                    }
                    strokeWidth={zone ? 0 : isSelected || isHighlighted ? 2.5 : 3}
                  />

                  {!zone && (
                    <>
                      {/* Subtle Inner Wall Trim */}
                      <rect
                        x={room.x + 4}
                        y={room.y + 4}
                        width={Math.max(0, room.width - 8)}
                        height={Math.max(0, room.height - 8)}
                        rx={4}
                        fill="none"
                        stroke="#e2e8f0"
                        strokeWidth={1}
                      />

                      {/* Architectural Door Swing */}
                      <g pointerEvents="none">
                        <line x1={doorX} y1={doorY} x2={doorX + 34} y2={doorY} stroke={getRoomFill(room.room_type)} strokeWidth={5} />
                        <line x1={doorX} y1={doorY} x2={doorX} y2={doorY - 32} stroke="#475569" strokeWidth={2} />
                        <path
                          d={`M ${doorX} ${doorY - 32} A 32 32 0 0 1 ${doorX + 32} ${doorY}`}
                          fill="none"
                          stroke="#94a3b8"
                          strokeWidth={1}
                          strokeDasharray="3 2"
                        />
                      </g>

                      {/* Decorative Corner Office Plant */}
                      <g transform={`translate(${room.x + room.width - 22}, ${room.y + room.height - 22})`} pointerEvents="none">
                        <circle cx={0} cy={0} r={9} fill="#bbf7d0" stroke="#16a34a" strokeWidth={1.2} />
                        <circle cx={-3} cy={-2} r={4} fill="#4ade80" />
                        <circle cx={3} cy={2} r={3.5} fill="#22c55e" />
                        <circle cx={0} cy={0} r={2} fill="#15803d" />
                      </g>
                    </>
                  )}

                  {/* Room label (zones use the top overlay label so it stays grabbable) */}
                  {!zone && (
                    <g transform={`translate(${room.x + 12}, ${room.y + 12})`} pointerEvents="none">
                      <rect
                        width={Math.min(room.width - 24, 210)}
                        height={34}
                        rx={6}
                        fill="#f1f5f9"
                        stroke="#e2e8f0"
                        strokeWidth={1}
                      />
                      <text x={10} y={15} fill="#0f172a" fontSize={12} fontWeight={700}>
                        {room.name}
                      </text>
                      <text x={10} y={28} fill="#64748b" fontSize={9.5} fontWeight={500}>
                        {room.room_type.replace('_', ' ')} · {room.tables.length} desks
                      </text>
                    </g>
                  )}

                  {/* Room-level Assets */}
                  {layers.assets && room.assets.length > 0 && (
                    <g transform={`translate(${room.x + room.width - 130}, ${room.y + 14})`}>
                      {room.assets.slice(0, 3).map((loc, idx) => (
                        <g
                          key={loc.id}
                          transform={`translate(${idx * 38}, 0)`}
                          onClick={(e) => {
                            e.stopPropagation();
                            onSelect({ kind: 'asset', id: loc.asset });
                          }}
                          className="cursor-pointer"
                        >
                          <rect
                            width={34}
                            height={22}
                            rx={5}
                            fill={loc.asset_detail.status === 'MAINTENANCE' ? '#fef2f2' : '#eff6ff'}
                            stroke={loc.asset_detail.status === 'MAINTENANCE' ? '#ef4444' : '#3b82f6'}
                            strokeWidth={1.2}
                          />
                          <text
                            x={17}
                            y={14}
                            textAnchor="middle"
                            fill={loc.asset_detail.status === 'MAINTENANCE' ? '#b91c1c' : '#1d4ed8'}
                            fontSize={8.5}
                            fontWeight={700}
                          >
                            {getAssetShortTag(loc.asset_detail.segment_icon)}
                          </text>
                        </g>
                      ))}
                    </g>
                  )}

                  {/* Free-form resize handles (zones use the top overlay so handles stay above furniture) */}
                  {editMode && !zone && !lockedKeys[`room:${room.id}`] && (
                    <g>
                      <rect
                        x={room.x + room.width - 8}
                        y={room.y + 10}
                        width={8}
                        height={Math.max(20, room.height - 20)}
                        fill="rgba(0,0,0,0.01)"
                        className="cursor-ew-resize"
                        onPointerDown={(e) => startRoomResize(e, 'right')}
                      />
                      <rect
                        x={room.x}
                        y={room.y + 10}
                        width={8}
                        height={Math.max(20, room.height - 20)}
                        fill="rgba(0,0,0,0.01)"
                        className="cursor-ew-resize"
                        onPointerDown={(e) => startRoomResize(e, 'left')}
                      />
                      <rect
                        x={room.x + 10}
                        y={room.y + room.height - 8}
                        width={Math.max(20, room.width - 20)}
                        height={8}
                        fill="rgba(0,0,0,0.01)"
                        className="cursor-ns-resize"
                        onPointerDown={(e) => startRoomResize(e, 'bottom')}
                      />
                      <rect
                        x={room.x + 10}
                        y={room.y}
                        width={Math.max(20, room.width - 20)}
                        height={8}
                        fill="rgba(0,0,0,0.01)"
                        className="cursor-ns-resize"
                        onPointerDown={(e) => startRoomResize(e, 'top')}
                      />
                      <rect
                        x={room.x + room.width - 12}
                        y={room.y + room.height - 12}
                        width={12}
                        height={12}
                        rx={2}
                        fill="#2563eb"
                        className="cursor-nwse-resize"
                        onPointerDown={(e) => startRoomResize(e, 'corner')}
                      />
                    </g>
                  )}
                </g>
              );
            })}

          {/* Zone body hit targets — above solid rooms, under desks/walls so empty floor stays selectable */}
          {layers.rooms &&
            layout.rooms.filter(isInvisibleZone).map((room) => (
              <rect
                key={`zone-body-${room.id}`}
                x={room.x}
                y={room.y}
                width={room.width}
                height={room.height}
                rx={4}
                fill="rgba(124,58,237,0.01)"
                stroke="none"
                className={editMode ? 'cursor-move' : 'cursor-pointer'}
                onPointerDown={(e) => handleSelectablePointerDown(e, 'room', room.id, room.x, room.y)}
              />
            ))}

          {/* Realistic Desks, Monitors/Laptops & Ergonomic Chairs */}
          {layers.tables &&
            allTables
              .slice()
              .sort((a, b) => a.z_index - b.z_index)
              .map((table) => {
                const isTableSelected =
                  (selected?.kind === 'table' && selected.id === table.id) ||
                  multiSelected.some((m) => m.kind === 'table' && m.id === table.id);
                const isTableHighlighted = highlightTarget?.tableId === table.id;
                const isRound = table.table_type === 'ROUND';
                const isSeatOnly = table.table_type === 'SEAT_ONLY';
                const parentRoom = parentRoomByTableId.get(table.id);
                const displayRoom = parentRoom
                  ? resolveDisplayRoom(layout.rooms, table, parentRoom)
                  : null;

                return (
                  <g
                    key={table.id}
                    transform={`translate(${table.x}, ${table.y}) rotate(${table.rotation}, ${table.width / 2}, ${table.height / 2})`}
                  >
                    {/* Group highlight halo */}
                    {table.group && !isSeatOnly && (
                      <rect
                        x={-8}
                        y={-8}
                        width={table.width + 16}
                        height={table.height + 16}
                        rx={12}
                        fill="none"
                        stroke={table.group_color || '#4f46e5'}
                        strokeDasharray="5 3"
                        strokeWidth={1.75}
                      />
                    )}

                    {/* Invisible hit target for standalone seats (no desk surface) */}
                    {isSeatOnly && (
                      <rect
                        data-testid={`table-${table.id}`}
                        x={0}
                        y={0}
                        width={table.width}
                        height={table.height}
                        fill="rgba(0,0,0,0.01)"
                        stroke={isTableSelected ? '#7c3aed' : isTableHighlighted ? '#d97706' : 'none'}
                        strokeWidth={isTableSelected || isTableHighlighted ? 1.5 : 0}
                        strokeDasharray={isTableSelected || isTableHighlighted ? '4 3' : undefined}
                        rx={8}
                        onPointerDown={(e) => handleSelectablePointerDown(e, 'table', table.id, table.x, table.y)}
                        className={editMode ? 'cursor-move' : 'cursor-pointer'}
                      />
                    )}

                    {/* Desk Surface */}
                    {!isSeatOnly && (
                    <g
                      data-testid={`table-${table.id}`}
                      filter="url(#furniture-shadow)"
                      onPointerDown={(e) => handleSelectablePointerDown(e, 'table', table.id, table.x, table.y)}
                      className={editMode ? 'cursor-move' : 'cursor-pointer'}
                    >
                      {isRound ? (
                        <>
                          <ellipse
                            cx={table.width / 2}
                            cy={table.height / 2}
                            rx={table.width / 2}
                            ry={table.height / 2}
                            fill={table.color && table.color.toLowerCase() !== '#fcfcfd' ? table.color : '#f1ebe1'}
                            stroke={isTableSelected ? '#2563eb' : isTableHighlighted ? '#d97706' : '#a89278'}
                            strokeWidth={isTableSelected || isTableHighlighted ? 2.5 : 1.75}
                          />
                          <ellipse
                            cx={table.width / 2}
                            cy={table.height / 2}
                            rx={Math.max(10, table.width / 2 - 12)}
                            ry={Math.max(8, table.height / 2 - 12)}
                            fill="none"
                            stroke="#dfd3c3"
                            strokeWidth={1}
                          />
                        </>
                      ) : (
                        (() => {
                          const cx = table.x + table.width / 2;
                          const cy = table.y + table.height / 2;
                          const rad = ((table.rotation || 0) * Math.PI) / 180;
                          const cos = Math.cos(rad);
                          const sin = Math.sin(rad);
                          const allTables = layout.rooms.flatMap((r) => r.tables);
                          const isTouchingAt = (lx: number, ly: number, nx: number, ny: number) => {
                            const wx = cx + (lx * cos - ly * sin) + (nx * cos - ny * sin) * 3;
                            const wy = cy + (lx * sin + ly * cos) + (nx * sin + ny * cos) * 3;
                            return allTables.some((other) => {
                              if (other.id === table.id) return false;
                              const ob = getVisualBounds(other.x, other.y, other.width, other.height, other.rotation ?? 0);
                              return wx >= ob.left - 2 && wx <= ob.right + 2 && wy >= ob.top - 2 && wy <= ob.bottom + 2;
                            });
                          };
                          const touchTop = isTouchingAt(0, -table.height / 2, 0, -1);
                          const touchRight = isTouchingAt(table.width / 2, 0, 1, 0);
                          const touchBottom = isTouchingAt(0, table.height / 2, 0, 1);
                          const touchLeft = isTouchingAt(-table.width / 2, 0, -1, 0);
                          const rBase = 6;
                          const tl = touchTop || touchLeft ? 0 : rBase;
                          const tr = touchTop || touchRight ? 0 : rBase;
                          const br = touchBottom || touchRight ? 0 : rBase;
                          const bl = touchBottom || touchLeft ? 0 : rBase;
                          const w = table.width;
                          const h = table.height;
                          const pathD = `M ${tl} 0 H ${w - tr} ${tr ? `A ${tr} ${tr} 0 0 1 ${w} ${tr}` : `L ${w} 0`} V ${h - br} ${br ? `A ${br} ${br} 0 0 1 ${w - br} ${h}` : `L ${w} ${h}`} H ${bl} ${bl ? `A ${bl} ${bl} 0 0 1 0 ${h - bl}` : `L 0 ${h}`} V ${tl} ${tl ? `A ${tl} ${tl} 0 0 1 ${tl} 0` : 'L 0 0'} Z`;
                          return (
                            <>
                              <path
                                d={pathD}
                                fill={table.color && table.color.toLowerCase() !== '#fcfcfd' ? table.color : '#f5ede2'}
                                stroke={isTableSelected ? '#2563eb' : isTableHighlighted ? '#d97706' : '#b89f82'}
                                strokeWidth={isTableSelected || isTableHighlighted ? 2.5 : 1.75}
                              />
                              {/* Privacy partition / cable tray on DOUBLE desks */}
                              {table.table_type === 'DOUBLE' && (
                                <line
                                  x1={8}
                                  y1={table.height / 2}
                                  x2={table.width - 8}
                                  y2={table.height / 2}
                                  stroke="#94a3b8"
                                  strokeWidth={2.5}
                                  strokeLinecap="round"
                                />
                              )}
                            </>
                          );
                        })()
                      )}

                      {/* Desk Code Label */}
                      <g transform={`rotate(${-table.rotation}, ${table.width / 2}, ${table.height / 2})`}>
                        <rect
                          x={table.width / 2 - 44}
                          y={table.height / 2 - 9}
                          width={88}
                          height={18}
                          rx={4}
                          fill="#ffffff"
                          fillOpacity={0.92}
                          stroke="#e2e8f0"
                          strokeWidth={0.8}
                        />
                        <text
                          x={table.width / 2}
                          y={table.height / 2 + 3.5}
                          textAnchor="middle"
                          fill="#1e293b"
                          fontSize={9.5}
                          fontWeight={700}
                        >
                          {table.label}
                        </text>
                      </g>

                      {/* Table-level Asset Badges */}
                      {layers.assets &&
                        table.assets.slice(0, 3).map((loc, idx) => (
                          <g
                            key={loc.id}
                            transform={`translate(${8 + idx * 34}, 6)`}
                            onClick={(e) => {
                              e.stopPropagation();
                              onSelect({ kind: 'asset', id: loc.asset });
                            }}
                            className="cursor-pointer"
                          >
                            <rect width={30} height={16} rx={4} fill="#ecfdf5" stroke="#10b981" strokeWidth={1} />
                            <text x={15} y={11} textAnchor="middle" fill="#047857" fontSize={8} fontWeight={700}>
                              {getAssetShortTag(loc.asset_detail.segment_icon)}
                            </text>
                          </g>
                        ))}
                    </g>
                    )}

                    {/* Canva-style Table Resize & Rotation Handles */}
                    {editMode && isTableSelected && !lockedKeys[`table:${table.id}`] && (
                      <g>
                        {/* Selection Frame */}
                        <rect
                          x={-2}
                          y={-2}
                          width={table.width + 4}
                          height={table.height + 4}
                          fill="none"
                          stroke="#2563eb"
                          strokeWidth={1.5}
                          pointerEvents="none"
                        />
                        {/* Rotation stem always points screen-up (not sideways when rotated) */}
                        {(() => {
                          const rad = ((table.rotation || 0) * Math.PI) / 180;
                          const aabbHalfH =
                            (Math.abs(table.width * Math.sin(rad)) + Math.abs(table.height * Math.cos(rad))) / 2;
                          const tip = -aabbHalfH - 3;
                          return (
                            <g transform={`translate(${table.width / 2}, ${table.height / 2}) rotate(${-(table.rotation || 0)})`}>
                              <line x1={0} y1={tip} x2={0} y2={tip - 22} stroke="#2563eb" strokeWidth={1.5} />
                              {/* Arrow head pointing up */}
                              <polygon
                                points={`0,${tip - 28} -5,${tip - 20} 5,${tip - 20}`}
                                fill="#2563eb"
                              />
                              <g transform={`translate(0, ${tip - 46})`} pointerEvents="none">
                                <rect x={-18} y={-8} width={36} height={16} rx={4} fill="#1e293b" />
                                <text x={0} y={3} textAnchor="middle" fill="#ffffff" fontSize={9} fontWeight={700}>
                                  {Math.round(table.rotation)}°
                                </text>
                              </g>
                              <circle
                                cx={0}
                                cy={tip - 26}
                                r={7}
                                fill="#ffffff"
                                stroke="#2563eb"
                                strokeWidth={2}
                                className="cursor-grab active:cursor-grabbing"
                                onPointerDown={(e) => {
                                  e.stopPropagation();
                                  setDrag({
                                    kind: 'table-rotate',
                                    id: table.id,
                                    cx: table.x + table.width / 2,
                                    cy: table.y + table.height / 2,
                                  });
                                }}
                              />
                            </g>
                          );
                        })()}
                        {/* Left-edge Length Handle */}
                        <rect
                          x={-4}
                          y={table.height / 2 - 10}
                          width={7}
                          height={20}
                          rx={3}
                          fill="#ffffff"
                          stroke="#2563eb"
                          strokeWidth={1.8}
                          className="cursor-ew-resize"
                          onPointerDown={(e) => {
                            e.stopPropagation();
                            setDrag({
                              kind: 'table-resize',
                              id: table.id,
                              startX: e.clientX,
                              startY: e.clientY,
                              origX: table.x,
                              origY: table.y,
                              origW: table.width,
                              origH: table.height,
                              rot: table.rotation,
                              edge: 'left',
                            });
                          }}
                        />
                        {/* Right-edge Length Handle */}
                        <rect
                          x={table.width - 3}
                          y={table.height / 2 - 10}
                          width={7}
                          height={20}
                          rx={3}
                          fill="#ffffff"
                          stroke="#2563eb"
                          strokeWidth={1.8}
                          className="cursor-ew-resize"
                          onPointerDown={(e) => {
                            e.stopPropagation();
                            setDrag({
                              kind: 'table-resize',
                              id: table.id,
                              startX: e.clientX,
                              startY: e.clientY,
                              origX: table.x,
                              origY: table.y,
                              origW: table.width,
                              origH: table.height,
                              rot: table.rotation,
                              edge: 'right',
                            });
                          }}
                        />
                        {/* Corner Resize Handle */}
                        <circle
                          cx={table.width}
                          cy={table.height}
                          r={6}
                          fill="#2563eb"
                          stroke="#ffffff"
                          strokeWidth={1.5}
                          className="cursor-nwse-resize"
                          onPointerDown={(e) => {
                            e.stopPropagation();
                            setDrag({
                              kind: 'table-resize',
                              id: table.id,
                              startX: e.clientX,
                              startY: e.clientY,
                              origX: table.x,
                              origY: table.y,
                              origW: table.width,
                              origH: table.height,
                              rot: table.rotation,
                              edge: 'corner',
                            });
                          }}
                        />
                      </g>
                    )}

                    {/* Realistic Top-Down Ergonomic Chairs & Desk Equipment */}
                    {layers.seats &&
                      table.seats.map((seat: OfficeSeat) => {
                        const occupied = Boolean(seat.current_assignment);
                        const hasIssue = seat.assets.some((a) => a.asset_detail.status === 'MAINTENANCE');
                        const isSeatSelected = selected?.kind === 'seat' && selected.id === seat.id;
                        const isSeatHighlighted = highlightTarget?.seatId === seat.id;
                        const isAssetOnSeat =
                          selected?.kind === 'asset' &&
                          (seat.assets.some((a) => a.asset === selected.id) ||
                            (seat.current_assignment != null &&
                              assets.some(
                                (a) =>
                                  a.id === selected.id &&
                                  a.assigned_to === seat.current_assignment!.employee,
                              )));
                        const isFocusChair = isSeatSelected || isSeatHighlighted || isAssetOnSeat;

                        const baseCushion =
                          seat.color && seat.color.toLowerCase() !== '#1e293b'
                            ? seat.color
                            : occupied
                              ? '#4f46e5'
                              : '#e2e8f0';
                        // Blink between indigo and amber when focused/mapped
                        const cushionFill = isFocusChair
                          ? seatBlink > 0.5
                            ? '#f59e0b'
                            : '#4f46e5'
                          : baseCushion;
                        const backrestFill = isFocusChair
                          ? seatBlink > 0.5
                            ? '#b45309'
                            : '#312e81'
                          : occupied
                            ? '#312e81'
                            : '#94a3b8';
                        const strokeColor = isFocusChair
                          ? seatBlink > 0.5
                            ? '#d97706'
                            : '#2563eb'
                          : hasIssue
                            ? '#ef4444'
                            : occupied
                              ? '#3730a3'
                              : '#64748b';

                        // Position desk equipment (Monitor / Laptop) on the desk edge in front of the chair
                        const equipY =
                          seat.side === 'TOP'
                            ? 14
                            : seat.side === 'BOTTOM'
                              ? table.height - 14
                              : seat.rel_y;
                        const equipX =
                          seat.side === 'LEFT'
                            ? 14
                            : seat.side === 'RIGHT'
                              ? table.width - 14
                              : seat.rel_x;

                        const seatMappedAssets = seat.assets.map((loc) => ({
                          id: loc.asset,
                          name: loc.asset_detail.name,
                          asset_id: loc.asset_detail.asset_id,
                          segment_name: loc.asset_detail.segment_name || 'Asset',
                          status: loc.asset_detail.status,
                        }));
                        const empId = seat.current_assignment?.employee;
                        const empAssignedAssets = empId
                          ? assets
                            .filter((a) => a.assigned_to === empId && !seatMappedAssets.some((m) => m.id === a.id))
                            .map((a) => ({
                              id: a.id,
                              name: a.name,
                              asset_id: a.asset_id,
                              segment_name: a.segment_name || 'Asset',
                              status: a.status,
                            }))
                          : [];
                        const combinedAssets = [...seatMappedAssets, ...empAssignedAssets];

                        return (
                          <React.Fragment key={seat.id}>
                            {/* Top-down Workstation Equipment on Desk (by exact asset category) — skip for standalone seats */}
                            {!isSeatOnly && layers.assets && combinedAssets.length > 0 && (
                              <g transform={`translate(${equipX}, ${equipY}) rotate(${seat.rotation})`}>
                                {combinedAssets.slice(0, 6).map((assetItem, aIdx) => {
                                  const cat = (assetItem.segment_name || '').toUpperCase();
                                  const isMaint = assetItem.status === 'MAINTENANCE';
                                  const strokeCol = isMaint ? '#dc2626' : '#334155';

                                  let ox = 0;
                                  let oy = 0;
                                  let extraRot = 0;
                                  if (cat.includes('KEYBOARD')) {
                                    ox = 0;
                                    oy = -5;
                                  } else if (cat.includes('MOUSE')) {
                                    ox = -11;
                                    oy = -5;
                                  } else if (cat.includes('MOBILE')) {
                                    ox = 11;
                                    oy = -5;
                                  } else if (cat.includes('CAMERA')) {
                                    ox = 12;
                                    oy = 3;
                                  } else if (cat === 'PC') {
                                    ox = -13;
                                    oy = 4;
                                  } else if (cat.includes('MONITOR')) {
                                    ox = 0;
                                    oy = 4;
                                  } else {
                                    const hasMon = combinedAssets.some((x) =>
                                      (x.segment_name || '').toUpperCase().includes('MONITOR'),
                                    );
                                    if (hasMon) {
                                      ox = 15;
                                      oy = 2;
                                      extraRot = 24;
                                    }
                                  }

                                  return (
                                    <g
                                      key={`seat-asset-${assetItem.id}`}
                                      transform={`translate(${ox}, ${oy}) rotate(${extraRot})`}
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        onSelect({ kind: 'asset', id: assetItem.id });
                                      }}
                                      className="cursor-pointer"
                                    >
                                      <title>{`${assetItem.segment_name}: ${assetItem.name} (${assetItem.asset_id})`}</title>
                                      {cat.includes('KEYBOARD') ? (
                                        <g>
                                          <rect x={-7} y={-2} width={14} height={4.5} rx={1} fill="#334155" stroke="#0f172a" strokeWidth={0.6} />
                                          <line x1={-5} y1={0.2} x2={5} y2={0.2} stroke="#94a3b8" strokeWidth={0.8} strokeDasharray="1.5 1" />
                                        </g>
                                      ) : cat.includes('MOUSE') ? (
                                        <g>
                                          <rect x={-2.2} y={-3} width={4.4} height={6} rx={2.2} fill="#1e293b" stroke="#64748b" strokeWidth={0.6} />
                                          <line x1={0} y1={-2.5} x2={0} y2={-0.8} stroke="#94a3b8" strokeWidth={0.7} />
                                        </g>
                                      ) : cat.includes('MOBILE') ? (
                                        <g>
                                          <rect x={-2.4} y={-4} width={4.8} height={8} rx={1} fill="#0f172a" stroke="#38bdf8" strokeWidth={0.6} />
                                          <rect x={-1.7} y={-3.1} width={3.4} height={6} rx={0.5} fill="#1e293b" />
                                        </g>
                                      ) : cat.includes('CAMERA') ? (
                                        <g>
                                          <rect x={-4.5} y={-3} width={9} height={5.5} rx={1} fill="#1e293b" stroke={strokeCol} strokeWidth={0.7} />
                                          <circle cx={0} cy={3.5} r={2} fill="#0f172a" stroke="#94a3b8" strokeWidth={0.7} />
                                        </g>
                                      ) : cat === 'PC' ? (
                                        <g>
                                          <rect x={-3.5} y={-5} width={7} height={10} rx={1} fill="#1e293b" stroke={strokeCol} strokeWidth={0.7} />
                                          <circle cx={0} cy={-2.5} r={0.9} fill="#22c55e" />
                                        </g>
                                      ) : cat.includes('MONITOR') ? (
                                        <g>
                                          <rect x={-8} y={-2} width={16} height={3.8} rx={1} fill={isMaint ? '#dc2626' : '#0f172a'} stroke={strokeCol} strokeWidth={0.7} />
                                          <rect x={-2.5} y={1.8} width={5} height={1.8} fill="#64748b" />
                                        </g>
                                      ) : (
                                        /* Laptop / Default: keyboard toward chair (-Y), screen lid away (+Y) */
                                        <g>
                                          <rect x={-6} y={-4} width={12} height={8} rx={1.2} fill="#94a3b8" stroke={strokeCol} strokeWidth={0.6} />
                                          <rect x={-5} y={-0.5} width={10} height={3.8} rx={0.6} fill={isMaint ? '#dc2626' : '#0f172a'} />
                                        </g>
                                      )}
                                    </g>
                                  );
                                })}
                              </g>
                            )}

                            {/* Top-down Ergonomic Office Chair */}
                            <g
                              data-testid={`seat-${seat.id}`}
                              transform={`translate(${seat.rel_x}, ${seat.rel_y})`}
                              onPointerDown={(e) => {
                                e.stopPropagation();
                                // Standalone seats: drag moves the seat marker; click still selects the seat
                                if (isSeatOnly && editMode) {
                                  handleSelectablePointerDown(e, 'table', table.id, table.x, table.y);
                                  onSelect({ kind: 'seat', id: seat.id });
                                  return;
                                }
                                onSelect({ kind: 'seat', id: seat.id });
                                if (!editMode && onDropEmployeeToSeat && seat.current_assignment && containerRef.current) {
                                  const rect = containerRef.current.getBoundingClientRect();
                                  setSeatDrag({
                                    employeeId: seat.current_assignment.employee,
                                    employeeName: seat.current_assignment.employee_detail.full_name,
                                    fromSeatId: seat.id,
                                    startX: e.clientX - rect.left,
                                    startY: e.clientY - rect.top,
                                    curX: e.clientX - rect.left,
                                    curY: e.clientY - rect.top,
                                    active: false,
                                  });
                                }
                              }}
                              className={
                                isSeatOnly && editMode
                                  ? 'cursor-move'
                                  : !editMode && onDropEmployeeToSeat && seat.current_assignment
                                    ? 'cursor-grab active:cursor-grabbing'
                                    : 'cursor-pointer'
                              }
                            >
                              <g transform={`rotate(${seat.rotation})`} filter="url(#furniture-shadow)">
                                {/* Armrests */}
                                <rect x={-17} y={-8} width={4} height={16} rx={2} fill={backrestFill} />
                                <rect x={13} y={-8} width={4} height={16} rx={2} fill={backrestFill} />
                                {/* Seat Cushion */}
                                <rect
                                  x={-13}
                                  y={-11}
                                  width={26}
                                  height={22}
                                  rx={7}
                                  fill={cushionFill}
                                  stroke={strokeColor}
                                  strokeWidth={isFocusChair ? 2.8 : 1.5}
                                />
                                {/* Curved Backrest */}
                                <rect
                                  x={-14}
                                  y={-16}
                                  width={28}
                                  height={7}
                                  rx={3.5}
                                  fill={backrestFill}
                                  stroke={strokeColor}
                                  strokeWidth={1}
                                />
                              </g>

                              {/* Initials or Seat Code */}
                              <text
                                x={0}
                                y={3.5}
                                textAnchor="middle"
                                fill={occupied ? '#ffffff' : '#334155'}
                                fontSize={9}
                                fontWeight={700}
                                transform={`rotate(${-table.rotation}, 0, 0)`}
                              >
                                {layers.employees && seat.current_assignment
                                  ? getInitials(seat.current_assignment.employee_detail.full_name)
                                  : seat.seat_label}
                              </text>

                              {/* Asset Count Badge */}
                              {layers.assets && seat.assets.length > 0 && (
                                <g
                                  transform={`translate(11, -17)`}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    onSelect({ kind: 'asset', id: seat.assets[0].asset });
                                  }}
                                >
                                  <circle
                                    cx={6}
                                    cy={6}
                                    r={6.5}
                                    fill={hasIssue ? '#dc2626' : '#059669'}
                                    stroke="#ffffff"
                                    strokeWidth={1.2}
                                  />
                                  <text x={6} y={9} textAnchor="middle" fill="#ffffff" fontSize={7.5} fontWeight={700}>
                                    {seat.assets.length}
                                  </text>
                                </g>
                              )}

                              <title>
                                {displayRoom ? `${displayRoom.name} · ` : ''}
                                {seat.seat_label}
                                {seat.current_assignment ? ` — ${seat.current_assignment.employee_detail.full_name}` : ' (Vacant)'}
                                {seat.assets.length ? ` · ${seat.assets.length} asset(s)` : ''}
                              </title>
                            </g>
                          </React.Fragment>
                        );
                      })}
                  </g>
                );
              })}

          {/* Office Props (AC, Waste Basket, Flower Vase, Glass/Solid Walls, Plants) */}
          {(layout.props ?? []).map((prop) => {
            const isPropSel =
              (selected?.kind === 'prop' && selected.id === prop.id) ||
              multiSelected.some((m) => m.kind === 'prop' && m.id === prop.id);
            return (
              <g
                key={`prop-${prop.id}`}
                transform={`translate(${prop.x}, ${prop.y}) rotate(${prop.rotation}, ${prop.width / 2}, ${prop.height / 2})`}
                onPointerDown={(e) => handleSelectablePointerDown(e, 'prop', prop.id, prop.x, prop.y)}
                className={editMode ? 'cursor-move' : 'cursor-pointer'}
              >
                {isWallProp(prop.prop_type) ? (
                  <g>
                    {getWallSegments(prop, layout.props ?? []).map((seg, sIdx) => (
                      <g key={sIdx}>
                        <rect
                          x={seg.start}
                          y={0}
                          width={seg.length}
                          height={prop.height}
                          rx={0}
                          fill={prop.prop_type === 'GLASS_WALL' ? '#bae6fd' : prop.color && prop.color !== '#ffffff' ? prop.color : '#334155'}
                          fillOpacity={prop.prop_type === 'GLASS_WALL' ? 0.65 : 1}
                          stroke={isPropSel ? '#2563eb' : '#0f172a'}
                          strokeWidth={isPropSel ? 2.5 : 1.2}
                        />
                        {prop.prop_type === 'WALL_3_4_GLASS' && (
                          <line
                            x1={seg.start}
                            y1={prop.height / 2}
                            x2={seg.start + seg.length}
                            y2={prop.height / 2}
                            stroke="#38bdf8"
                            strokeWidth={2}
                          />
                        )}
                      </g>
                    ))}
                  </g>
                ) : prop.prop_type === 'FLOWER_VASE' ? (
                  <g transform={`translate(${prop.width / 2}, ${prop.height / 2})`}>
                    <circle r={11} fill="#fef2f2" stroke={isPropSel ? '#2563eb' : '#f43f5e'} strokeWidth={1.5} />
                    <circle cx={-3} cy={-2} r={3.5} fill="#fb7185" />
                    <circle cx={3} cy={-2} r={3.5} fill="#f472b6" />
                    <circle cx={0} cy={3} r={3.5} fill="#fbbf24" />
                    <circle cx={0} cy={0} r={2} fill="#16a34a" />
                  </g>
                ) : prop.prop_type === 'WASTE_BASKET' ? (
                  <g transform={`translate(${prop.width / 2}, ${prop.height / 2})`}>
                    <circle r={11} fill="#e2e8f0" stroke={isPropSel ? '#2563eb' : '#475569'} strokeWidth={1.5} />
                    <circle r={6} fill="#94a3b8" />
                  </g>
                ) : prop.prop_type === 'FLOOR_PLANT' ? (
                  <g transform={`translate(${prop.width / 2}, ${prop.height / 2})`}>
                    <circle r={14} fill="#bbf7d0" stroke={isPropSel ? '#2563eb' : '#16a34a'} strokeWidth={1.5} />
                    <circle cx={-4} cy={-3} r={5} fill="#4ade80" />
                    <circle cx={4} cy={3} r={5} fill="#22c55e" />
                  </g>
                ) : prop.prop_type === 'STAIR' || prop.prop_type === 'STAIR_DOWN' ? (
                  <g>
                    <rect
                      width={prop.width}
                      height={prop.height}
                      rx={0}
                      fill={prop.prop_type === 'STAIR_DOWN' ? '#e0f2fe' : '#f1f5f9'}
                      stroke={isPropSel ? '#2563eb' : prop.prop_type === 'STAIR_DOWN' ? '#0369a1' : '#475569'}
                      strokeWidth={isPropSel ? 2.5 : 1.5}
                    />
                    {[0.15, 0.3, 0.45, 0.6, 0.75, 0.9].map((ratio, idx) => (
                      <line
                        key={idx}
                        x1={prop.width * ratio}
                        y1={2}
                        x2={prop.width * ratio}
                        y2={prop.height - 2}
                        stroke={prop.prop_type === 'STAIR_DOWN' ? '#7dd3fc' : '#94a3b8'}
                        strokeWidth={1.2}
                      />
                    ))}
                    <line
                      x1={prop.prop_type === 'STAIR_DOWN' ? prop.width - 10 : 10}
                      y1={prop.height / 2}
                      x2={prop.prop_type === 'STAIR_DOWN' ? 10 : prop.width - 10}
                      y2={prop.height / 2}
                      stroke={prop.prop_type === 'STAIR_DOWN' ? '#0369a1' : '#334155'}
                      strokeWidth={1.5}
                      markerEnd="url(#stair-arrow)"
                    />
                    {prop.prop_type === 'STAIR_DOWN' && (
                      <text
                        x={prop.width - 8}
                        y={12}
                        textAnchor="end"
                        fill="#0369a1"
                        fontSize={8}
                        fontWeight={700}
                      >
                        DN
                      </text>
                    )}
                  </g>
                ) : prop.prop_type === 'VENDING_MACHINE' ? (
                  <g>
                    <rect
                      width={prop.width}
                      height={prop.height}
                      rx={3}
                      fill="#1e293b"
                      stroke={isPropSel ? '#2563eb' : '#0f172a'}
                      strokeWidth={isPropSel ? 2.5 : 1.5}
                    />
                    {/* Glass face strip along the +local Y edge (front) */}
                    <rect
                      x={3}
                      y={2}
                      width={prop.width - 6}
                      height={Math.max(6, prop.height * 0.28)}
                      rx={2}
                      fill="#93c5fd"
                      opacity={0.85}
                    />
                    <rect
                      x={prop.width - 10}
                      y={prop.height * 0.35}
                      width={6}
                      height={prop.height * 0.4}
                      rx={1}
                      fill="#38bdf8"
                    />
                    <text x={prop.width / 2} y={prop.height - 5} textAnchor="middle" fill="#e2e8f0" fontSize={7} fontWeight={700}>
                      VEND
                    </text>
                  </g>
                ) : prop.prop_type === 'COFFEE_MACHINE' ? (
                  <g>
                    <rect
                      width={prop.width}
                      height={prop.height}
                      rx={4}
                      fill="#fef3c7"
                      stroke={isPropSel ? '#2563eb' : '#92400e'}
                      strokeWidth={isPropSel ? 2.5 : 1.5}
                    />
                    <circle cx={prop.width / 2} cy={prop.height / 2} r={5} fill="#78350f" />
                  </g>
                ) : prop.prop_type === 'REFRIGERATOR' ? (
                  <g>
                    <rect
                      width={prop.width}
                      height={prop.height}
                      rx={3}
                      fill="#e2e8f0"
                      stroke={isPropSel ? '#2563eb' : '#64748b'}
                      strokeWidth={isPropSel ? 2.5 : 1.5}
                    />
                    <rect
                      x={3}
                      y={3}
                      width={prop.width - 6}
                      height={prop.height * 0.55}
                      rx={2}
                      fill="#f8fafc"
                      stroke="#94a3b8"
                      strokeWidth={0.8}
                    />
                    <rect
                      x={3}
                      y={prop.height * 0.55 + 5}
                      width={prop.width - 6}
                      height={Math.max(8, prop.height * 0.32)}
                      rx={2}
                      fill="#cbd5e1"
                      stroke="#64748b"
                      strokeWidth={0.8}
                    />
                    <rect
                      x={prop.width - 9}
                      y={prop.height * 0.22}
                      width={4}
                      height={10}
                      rx={1}
                      fill="#334155"
                    />
                    <text x={prop.width / 2} y={prop.height - 4} textAnchor="middle" fill="#334155" fontSize={6.5} fontWeight={700}>
                      FRIDGE
                    </text>
                  </g>
                ) : prop.prop_type === 'WATER_FILTER' ? (
                  <g>
                    <rect
                      width={prop.width}
                      height={prop.height}
                      rx={4}
                      fill="#ecfeff"
                      stroke={isPropSel ? '#2563eb' : '#0891b2'}
                      strokeWidth={isPropSel ? 2.5 : 1.5}
                    />
                    <ellipse
                      cx={prop.width / 2}
                      cy={prop.height * 0.38}
                      rx={Math.max(5, prop.width * 0.28)}
                      ry={Math.max(4, prop.height * 0.22)}
                      fill="#67e8f9"
                      stroke="#0e7490"
                      strokeWidth={1}
                    />
                    <rect
                      x={prop.width / 2 - 3}
                      y={prop.height * 0.55}
                      width={6}
                      height={Math.max(6, prop.height * 0.28)}
                      rx={1.5}
                      fill="#164e63"
                    />
                    <circle cx={prop.width / 2} cy={prop.height * 0.38} r={2.2} fill="#ffffff" opacity={0.7} />
                    <text x={prop.width / 2} y={prop.height - 3} textAnchor="middle" fill="#0e7490" fontSize={6} fontWeight={700}>
                      H2O
                    </text>
                  </g>
                ) : prop.prop_type === 'WALL_TEXT' ? (
                  <g>
                    <rect
                      width={prop.width}
                      height={prop.height}
                      rx={0}
                      fill="#f8fafc"
                      stroke={isPropSel ? '#2563eb' : '#475569'}
                      strokeWidth={isPropSel ? 2.5 : 1.2}
                    />
                    <line
                      x1={4}
                      y1={prop.height - 2}
                      x2={prop.width - 4}
                      y2={prop.height - 2}
                      stroke={prop.color || '#0f172a'}
                      strokeWidth={2}
                    />
                    <text
                      x={prop.width / 2}
                      y={prop.height / 2 + 3}
                      textAnchor="middle"
                      fill={prop.color && prop.color !== '#ffffff' ? prop.color : '#0f172a'}
                      fontSize={9}
                      fontWeight={700}
                    >
                      {(prop.metadata?.text || prop.label || 'TEXT').slice(0, 18)}
                    </text>
                  </g>
                ) : prop.prop_type === 'WALL_LOGO' ? (
                  <g>
                    <rect
                      width={prop.width}
                      height={prop.height}
                      rx={0}
                      fill="#eff6ff"
                      stroke={isPropSel ? '#2563eb' : '#1d4ed8'}
                      strokeWidth={isPropSel ? 2.5 : 1.2}
                    />
                    <line
                      x1={4}
                      y1={prop.height - 2}
                      x2={prop.width - 4}
                      y2={prop.height - 2}
                      stroke={prop.color || '#2563eb'}
                      strokeWidth={2}
                    />
                    {prop.metadata?.logo_data ? (
                      <image
                        href={prop.metadata.logo_data}
                        x={prop.width / 2 - 10}
                        y={1}
                        width={20}
                        height={Math.max(10, prop.height - 4)}
                        preserveAspectRatio="xMidYMid meet"
                      />
                    ) : (
                      <text x={prop.width / 2} y={prop.height / 2 + 3} textAnchor="middle" fill="#1e40af" fontSize={8} fontWeight={700}>
                        LOGO
                      </text>
                    )}
                  </g>
                ) : prop.prop_type === 'WINDOW_SINGLE' || prop.prop_type === 'WINDOW_DOUBLE' ? (
                  <g>
                    {(() => {
                      const isDouble = prop.prop_type === 'WINDOW_DOUBLE';
                      const stroke = isPropSel ? '#2563eb' : '#0284c7';
                      const half = prop.width / 2;
                      return (
                        <>
                          <rect
                            width={prop.width}
                            height={prop.height}
                            rx={1}
                            fill="#e0f2fe"
                            stroke={stroke}
                            strokeWidth={isPropSel ? 2.2 : 1.4}
                          />
                          {/* Outer frame */}
                          <rect
                            x={2}
                            y={1.5}
                            width={prop.width - 4}
                            height={prop.height - 3}
                            fill="#bae6fd"
                            stroke="#0369a1"
                            strokeWidth={1}
                          />
                          {isDouble ? (
                            <>
                              <line x1={half} y1={1.5} x2={half} y2={prop.height - 1.5} stroke="#0369a1" strokeWidth={1.5} />
                              <rect x={4} y={3} width={half - 6} height={prop.height - 6} fill="#7dd3fc" opacity={0.85} />
                              <rect x={half + 2} y={3} width={half - 6} height={prop.height - 6} fill="#7dd3fc" opacity={0.85} />
                            </>
                          ) : (
                            <rect x={4} y={3} width={prop.width - 8} height={prop.height - 6} fill="#7dd3fc" opacity={0.9} />
                          )}
                          <text
                            x={prop.width / 2}
                            y={prop.height / 2 + 2.5}
                            textAnchor="middle"
                            fill="#0c4a6e"
                            fontSize={7}
                            fontWeight={700}
                          >
                            {isDouble ? 'WIN×2' : 'WIN'}
                          </text>
                        </>
                      );
                    })()}
                  </g>
                ) : prop.prop_type === 'DOOR_SINGLE_GLASS' ||
                  prop.prop_type === 'DOOR_DOUBLE_GLASS' ||
                  prop.prop_type === 'DOOR_SINGLE_WOOD' ||
                  prop.prop_type === 'DOOR_DOUBLE_WOOD' ? (
                  <g>
                    {(() => {
                      const isDouble = prop.prop_type.includes('DOUBLE');
                      const isGlass = prop.prop_type.includes('GLASS');
                      const leafColor = isGlass ? '#0284c7' : '#92400e';
                      const arcColor = isGlass ? '#38bdf8' : '#d97706';
                      const half = prop.width / 2;
                      const hingeRight = prop.metadata?.door_hinge === 'RIGHT';
                      const swingOut = prop.metadata?.door_swing === 'OUT';
                      const hx = hingeRight ? prop.width : 0;
                      const tx = hingeRight ? 0 : prop.width;
                      const oySingle = prop.height / 2 + (swingOut ? prop.width : -prop.width);
                      const sweepSingle = hingeRight !== swingOut ? 0 : 1;
                      const oyDouble = prop.height / 2 + (swingOut ? half : -half);
                      return (
                        <>
                          <rect
                            width={prop.width}
                            height={prop.height}
                            fill="#ffffff"
                            stroke={isPropSel ? '#2563eb' : leafColor}
                            strokeWidth={1.2}
                          />
                          {!isDouble ? (
                            <>
                              <line x1={hx} y1={prop.height / 2} x2={hx} y2={oySingle} stroke={leafColor} strokeWidth={2.5} />
                              <path
                                d={`M ${hx} ${oySingle} A ${prop.width} ${prop.width} 0 0 ${sweepSingle} ${tx} ${prop.height / 2}`}
                                fill="none"
                                stroke={arcColor}
                                strokeWidth={1.2}
                                strokeDasharray="3 2"
                              />
                            </>
                          ) : (
                            <>
                              <line x1={0} y1={prop.height / 2} x2={0} y2={oyDouble} stroke={leafColor} strokeWidth={2.5} />
                              <path
                                d={`M 0 ${oyDouble} A ${half} ${half} 0 0 ${swingOut ? 0 : 1} ${half} ${prop.height / 2}`}
                                fill="none"
                                stroke={arcColor}
                                strokeWidth={1.2}
                                strokeDasharray="3 2"
                              />
                              <line x1={prop.width} y1={prop.height / 2} x2={prop.width} y2={oyDouble} stroke={leafColor} strokeWidth={2.5} />
                              <path
                                d={`M ${prop.width} ${oyDouble} A ${half} ${half} 0 0 ${swingOut ? 1 : 0} ${half} ${prop.height / 2}`}
                                fill="none"
                                stroke={arcColor}
                                strokeWidth={1.2}
                                strokeDasharray="3 2"
                              />
                            </>
                          )}
                        </>
                      );
                    })()}
                  </g>
                ) : prop.prop_type === 'AC_UNIT' ? (
                  <g>
                    <rect
                      width={prop.width}
                      height={prop.height}
                      rx={3}
                      fill="#ffffff"
                      stroke={isPropSel ? '#2563eb' : '#64748b'}
                      strokeWidth={isPropSel ? 2.5 : 1.5}
                    />
                    <line
                      x1={5}
                      y1={prop.height * 0.68}
                      x2={prop.width - 5}
                      y2={prop.height * 0.68}
                      stroke="#94a3b8"
                      strokeWidth={1.2}
                    />
                    <text
                      x={prop.width / 2}
                      y={prop.height * 0.48}
                      textAnchor="middle"
                      fill="#334155"
                      fontSize={7.5}
                      fontWeight={700}
                      pointerEvents="none"
                    >
                      AC
                    </text>
                  </g>
                ) : prop.prop_type === 'CEILING_LIGHT' ? (
                  (() => {
                    const isWarm = prop.metadata?.light_tone === 'warm';
                    return (
                      <g>
                        <rect
                          width={prop.width}
                          height={prop.height}
                          rx={3}
                          fill={isWarm ? 'rgba(254, 243, 199, 0.55)' : 'rgba(241, 245, 249, 0.6)'}
                          stroke={isPropSel ? '#2563eb' : isWarm ? '#d97706' : '#0284c7'}
                          strokeWidth={isPropSel ? 2.5 : 1.4}
                          strokeDasharray="4 2"
                        />
                        <rect
                          x={3}
                          y={3}
                          width={Math.max(4, prop.width - 6)}
                          height={Math.max(4, prop.height - 6)}
                          rx={2}
                          fill={isWarm ? 'rgba(253, 230, 138, 0.5)' : 'rgba(255, 255, 255, 0.7)'}
                          stroke={isWarm ? '#f59e0b' : '#38bdf8'}
                          strokeWidth={0.8}
                        />
                        <text
                          x={prop.width / 2}
                          y={prop.height / 2 + 3}
                          textAnchor="middle"
                          fill={isWarm ? '#92400e' : '#0369a1'}
                          fontSize={8}
                          fontWeight={700}
                          pointerEvents="none"
                        >
                          {isWarm ? 'WARM LED' : 'WHITE LED'}
                        </text>
                      </g>
                    );
                  })()
                ) : (
                  <rect
                    width={prop.width}
                    height={prop.height}
                    rx={4}
                    fill="#ffffff"
                    stroke={isPropSel ? '#2563eb' : '#0284c7'}
                    strokeWidth={isPropSel ? 2.5 : 1.5}
                  />
                )}
                <title>{prop.label || prop.prop_type}</title>

                {/* Canva-style Prop Resize & Rotation Handles */}
                {editMode && isPropSel && !lockedKeys[`prop:${prop.id}`] && (
                  <g>
                    <rect
                      x={-3}
                      y={-3}
                      width={prop.width + 6}
                      height={prop.height + 6}
                      fill="none"
                      stroke="#2563eb"
                      strokeWidth={1.5}
                      pointerEvents="none"
                    />
                    {/* Rotation stem always points screen-up (not sideways when wall is 90°) */}
                    {(() => {
                      const rad = ((prop.rotation || 0) * Math.PI) / 180;
                      const aabbHalfH =
                        (Math.abs(prop.width * Math.sin(rad)) + Math.abs(prop.height * Math.cos(rad))) / 2;
                      const tip = -aabbHalfH - 3;
                      return (
                        <g transform={`translate(${prop.width / 2}, ${prop.height / 2}) rotate(${-(prop.rotation || 0)})`}>
                          <line x1={0} y1={tip} x2={0} y2={tip - 20} stroke="#2563eb" strokeWidth={1.5} />
                          <polygon
                            points={`0,${tip - 26} -5,${tip - 18} 5,${tip - 18}`}
                            fill="#2563eb"
                          />
                          <g transform={`translate(0, ${tip - 44})`} pointerEvents="none">
                            <rect x={-18} y={-8} width={36} height={16} rx={4} fill="#1e293b" />
                            <text x={0} y={3} textAnchor="middle" fill="#ffffff" fontSize={9} fontWeight={700}>
                              {Math.round(prop.rotation)}°
                            </text>
                          </g>
                          <circle
                            cx={0}
                            cy={tip - 24}
                            r={7}
                            fill="#ffffff"
                            stroke="#2563eb"
                            strokeWidth={2}
                            className="cursor-grab active:cursor-grabbing"
                            onPointerDown={(e) => {
                              e.stopPropagation();
                              setDrag({
                                kind: 'prop-rotate',
                                id: prop.id,
                                cx: prop.x + prop.width / 2,
                                cy: prop.y + prop.height / 2,
                              });
                            }}
                          />
                        </g>
                      );
                    })()}
                    {/* Left-Edge Length Pill */}
                    <rect
                      x={-5}
                      y={prop.height / 2 - 8}
                      width={7}
                      height={16}
                      rx={3}
                      fill="#ffffff"
                      stroke="#2563eb"
                      strokeWidth={1.8}
                      className="cursor-ew-resize"
                      onPointerDown={(e) => {
                        e.stopPropagation();
                        setDrag({
                          kind: 'prop-resize',
                          id: prop.id,
                          startX: e.clientX,
                          startY: e.clientY,
                          origX: prop.x,
                          origY: prop.y,
                          origW: prop.width,
                          origH: prop.height,
                          rot: prop.rotation,
                          edge: 'left',
                        });
                      }}
                    />
                    {/* Right-Edge Length Pill */}
                    <rect
                      x={prop.width - 2}
                      y={prop.height / 2 - 8}
                      width={7}
                      height={16}
                      rx={3}
                      fill="#ffffff"
                      stroke="#2563eb"
                      strokeWidth={1.8}
                      className="cursor-ew-resize"
                      onPointerDown={(e) => {
                        e.stopPropagation();
                        setDrag({
                          kind: 'prop-resize',
                          id: prop.id,
                          startX: e.clientX,
                          startY: e.clientY,
                          origX: prop.x,
                          origY: prop.y,
                          origW: prop.width,
                          origH: prop.height,
                          rot: prop.rotation,
                          edge: 'right',
                        });
                      }}
                    />
                    {/* Bottom-Edge Depth Pill & Corner Handle (hidden for walls so wall thickness stays fixed) */}
                    {!isWallProp(prop.prop_type) && (
                      <>
                        <rect
                          x={prop.width / 2 - 8}
                          y={prop.height - 2}
                          width={16}
                          height={7}
                          rx={3}
                          fill="#ffffff"
                          stroke="#2563eb"
                          strokeWidth={1.8}
                          className="cursor-ns-resize"
                          onPointerDown={(e) => {
                            e.stopPropagation();
                            setDrag({
                              kind: 'prop-resize',
                              id: prop.id,
                              startX: e.clientX,
                              startY: e.clientY,
                              origX: prop.x,
                              origY: prop.y,
                              origW: prop.width,
                              origH: prop.height,
                              rot: prop.rotation,
                              edge: 'bottom',
                            });
                          }}
                        />
                        <circle
                          cx={prop.width + 2}
                          cy={prop.height + 2}
                          r={5.5}
                          fill="#2563eb"
                          stroke="#ffffff"
                          strokeWidth={1.5}
                          className="cursor-nwse-resize"
                          onPointerDown={(e) => {
                            e.stopPropagation();
                            setDrag({
                              kind: 'prop-resize',
                              id: prop.id,
                              startX: e.clientX,
                              startY: e.clientY,
                              origX: prop.x,
                              origY: prop.y,
                              origW: prop.width,
                              origH: prop.height,
                              rot: prop.rotation,
                              edge: 'corner',
                            });
                          }}
                        />
                      </>
                    )}
                  </g>
                )}
              </g>
            );
          })}

          {/* Invisible zones sit above furniture so border/label/handles stay clickable & movable */}
          {layers.rooms &&
            layout.rooms.filter(isInvisibleZone).map((room) => {
              const isSelected =
                (selected?.kind === 'room' && selected.id === room.id) ||
                multiSelected.some((m) => m.kind === 'room' && m.id === room.id);
              const isHighlighted = highlightTarget?.roomId === room.id;
              const labelW = Math.min(room.width - 24, 180);
              const startRoomResize = (
                e: React.PointerEvent,
                edge: 'right' | 'left' | 'bottom' | 'top' | 'corner',
              ) => {
                e.stopPropagation();
                setDrag({
                  kind: 'room-resize',
                  id: room.id,
                  startX: e.clientX,
                  startY: e.clientY,
                  origX: room.x,
                  origY: room.y,
                  origW: room.width,
                  origH: room.height,
                  edge,
                });
              };
              return (
                <g key={`zone-hit-${room.id}`} data-testid={`zone-hit-${room.id}`}>
                  {/* Wide border hit — selects/moves zone without blocking desks inside */}
                  <rect
                    x={room.x}
                    y={room.y}
                    width={room.width}
                    height={room.height}
                    rx={4}
                    fill="none"
                    stroke={isSelected ? '#7c3aed' : isHighlighted ? '#d97706' : editMode ? '#a78bfa' : '#cbd5e1'}
                    strokeDasharray="8 5"
                    strokeWidth={isSelected || isHighlighted ? 2.5 : editMode ? 1.5 : 1}
                    pointerEvents="stroke"
                    className={editMode ? 'cursor-move' : 'cursor-pointer'}
                    onPointerDown={(e) => handleSelectablePointerDown(e, 'room', room.id, room.x, room.y)}
                  />
                  {/* Extra invisible stroke for easier grabbing */}
                  <rect
                    x={room.x}
                    y={room.y}
                    width={room.width}
                    height={room.height}
                    rx={4}
                    fill="none"
                    stroke="rgba(0,0,0,0.01)"
                    strokeWidth={14}
                    pointerEvents="stroke"
                    className={editMode ? 'cursor-move' : 'cursor-pointer'}
                    onPointerDown={(e) => handleSelectablePointerDown(e, 'room', room.id, room.x, room.y)}
                  />
                  {/* Name badge = primary drag handle */}
                  <g
                    transform={`translate(${room.x + 12}, ${room.y + 12})`}
                    className={editMode ? 'cursor-move' : 'cursor-pointer'}
                    onPointerDown={(e) => handleSelectablePointerDown(e, 'room', room.id, room.x, room.y)}
                  >
                    <rect
                      width={Math.max(40, labelW)}
                      height={26}
                      rx={6}
                      fill="rgba(255,255,255,0.96)"
                      stroke={isSelected ? '#7c3aed' : '#ddd6fe'}
                      strokeWidth={isSelected ? 1.5 : 1}
                    />
                    <text x={10} y={17} fill="#5b21b6" fontSize={12} fontWeight={700}>
                      {room.name}
                    </text>
                  </g>
                  {editMode && !lockedKeys[`room:${room.id}`] && (
                    <g>
                      <rect
                        x={room.x + room.width - 10}
                        y={room.y + 10}
                        width={10}
                        height={Math.max(20, room.height - 20)}
                        fill="rgba(124,58,237,0.01)"
                        className="cursor-ew-resize"
                        onPointerDown={(e) => startRoomResize(e, 'right')}
                      />
                      <rect
                        x={room.x}
                        y={room.y + 10}
                        width={10}
                        height={Math.max(20, room.height - 20)}
                        fill="rgba(124,58,237,0.01)"
                        className="cursor-ew-resize"
                        onPointerDown={(e) => startRoomResize(e, 'left')}
                      />
                      <rect
                        x={room.x + 10}
                        y={room.y + room.height - 10}
                        width={Math.max(20, room.width - 20)}
                        height={10}
                        fill="rgba(124,58,237,0.01)"
                        className="cursor-ns-resize"
                        onPointerDown={(e) => startRoomResize(e, 'bottom')}
                      />
                      <rect
                        x={room.x + 10}
                        y={room.y}
                        width={Math.max(20, room.width - 20)}
                        height={10}
                        fill="rgba(124,58,237,0.01)"
                        className="cursor-ns-resize"
                        onPointerDown={(e) => startRoomResize(e, 'top')}
                      />
                      <rect
                        x={room.x + room.width - 12}
                        y={room.y + room.height - 12}
                        width={12}
                        height={12}
                        rx={2}
                        fill="#7c3aed"
                        className="cursor-nwse-resize"
                        onPointerDown={(e) => startRoomResize(e, 'corner')}
                      />
                    </g>
                  )}
                </g>
              );
            })}

          {/* Top-Most Employee Name Labels Layer (always above tables, chairs, and props) */}
          {layers.tables && layers.seats && layers.employees && (
            <g pointerEvents="none">
              {allTables.map((table) =>
                table.seats.map((seat) => {
                  if (!seat.current_assignment) return null;
                  const totalAngle = (((table.rotation + seat.rotation) % 360) + 360) % 360;
                  const flipText = totalAngle >= 45 && totalAngle < 315;
                  const lines = wrapNameLines(seat.current_assignment.employee_detail.full_name, 12);
                  const lineHeight = 6.5;
                  const padY = 2.5;
                  const pillH = lines.length * lineHeight + padY * 2;
                  const pillY = -18 - pillH;
                  const cy = pillY + pillH / 2;
                  return (
                    <g
                      key={`name-pill-${seat.id}`}
                      transform={`translate(${table.x}, ${table.y}) rotate(${table.rotation}, ${table.width / 2}, ${table.height / 2}) translate(${seat.rel_x}, ${seat.rel_y}) rotate(${seat.rotation})`}
                    >
                      <g transform={flipText ? `rotate(180, 0, ${cy})` : undefined}>
                        <rect x={-22} y={pillY} width={44} height={pillH} rx={3} fill="#ffffff" stroke="#cbd5e1" strokeWidth={0.7} />
                        <text x={0} textAnchor="middle" fill="#1e293b" fontSize={5.5} fontWeight={600}>
                          {lines.map((line, idx) => (
                            <tspan key={idx} x={0} y={pillY + padY + lineHeight * (idx + 0.78)}>
                              {line}
                            </tspan>
                          ))}
                        </text>
                      </g>
                    </g>
                  );
                }),
              )}
            </g>
          )}

          {/* Canva-style Smart Alignment Guide Lines */}
          {magnetGuides.x !== null && (
            <g pointerEvents="none">
              <line
                x1={magnetGuides.x.coord}
                y1={0}
                x2={magnetGuides.x.coord}
                y2={layout.height}
                stroke="#ec4899"
                strokeOpacity={0.28}
                strokeWidth={1 / zoom}
                strokeDasharray="4 4"
              />
              <line
                x1={magnetGuides.x.coord}
                y1={Math.max(0, magnetGuides.x.spanMin - 10)}
                x2={magnetGuides.x.coord}
                y2={Math.min(layout.height, magnetGuides.x.spanMax + 10)}
                stroke="#ec4899"
                strokeWidth={1.75 / zoom}
                strokeDasharray={magnetGuides.x.kind === 'center' ? '6 3' : undefined}
              />
              <circle cx={magnetGuides.x.coord} cy={magnetGuides.x.spanMin} r={3 / zoom} fill="#ec4899" />
              <circle cx={magnetGuides.x.coord} cy={magnetGuides.x.spanMax} r={3 / zoom} fill="#ec4899" />
            </g>
          )}
          {magnetGuides.y !== null && (
            <g pointerEvents="none">
              <line
                x1={0}
                y1={magnetGuides.y.coord}
                x2={layout.width}
                y2={magnetGuides.y.coord}
                stroke="#ec4899"
                strokeOpacity={0.28}
                strokeWidth={1 / zoom}
                strokeDasharray="4 4"
              />
              <line
                x1={Math.max(0, magnetGuides.y.spanMin - 10)}
                y1={magnetGuides.y.coord}
                x2={Math.min(layout.width, magnetGuides.y.spanMax + 10)}
                y2={magnetGuides.y.coord}
                stroke="#ec4899"
                strokeWidth={1.75 / zoom}
                strokeDasharray={magnetGuides.y.kind === 'center' ? '6 3' : undefined}
              />
              <circle cx={magnetGuides.y.spanMin} cy={magnetGuides.y.coord} r={3 / zoom} fill="#ec4899" />
              <circle cx={magnetGuides.y.spanMax} cy={magnetGuides.y.coord} r={3 / zoom} fill="#ec4899" />
            </g>
          )}
        </g>
      </svg>

      {/* Legend + Uniform 0.5m Scale Bar */}
      <div className="absolute bottom-4 left-4 z-20 hidden sm:flex items-center gap-3.5 bg-white/95 border border-slate-200 rounded-xl px-3.5 py-1.5 text-[11px] text-slate-700 shadow-sm">
        {showScale && (
          <span className="flex items-center gap-1.5 pr-2 border-r border-slate-200 font-medium text-slate-800">
            <span className="inline-flex items-center">
              <span className="w-4 h-2 bg-slate-800 inline-block" />
              <span className="w-4 h-2 bg-slate-200 border border-slate-500 inline-block" />
            </span>
            Grid: 0.5m / 1m
          </span>
        )}
        <span className="flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-sm bg-slate-200 border border-slate-500" /> Vacant Chair
        </span>
        <span className="flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-sm bg-indigo-600 border border-indigo-900" /> Occupied
        </span>
        <span className="flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-full bg-emerald-600 border border-white shadow-xs" /> Asset Mapped
        </span>
        <span className="flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-full bg-rose-600 border border-white shadow-xs" /> Maintenance
        </span>
      </div>
    </div>
  );
};
