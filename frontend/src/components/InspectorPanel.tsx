import React, { useEffect, useRef, useState } from 'react';
import {
  RotateCw,
  Copy,
  Trash2,
  UserPlus,
  UserMinus,
  ArrowRightLeft,
  Laptop,
  Plus,
  History,
  X,
  AlertCircle,
  Scissors,
  Lock,
  Unlock,
} from 'lucide-react';
import { isWallProp } from '../utils/wallCutouts';
import {
  DEFAULT_GLASS_STYLE,
  GLASS_TEXTURE_OPTIONS,
  GLASS_TINT_PRESETS,
  isGlassProp,
  isGlassRoom,
  resolveGlassStyle,
  type GlassStyleConfig,
  type GlassTextureType,
} from '../utils/glassStyle';
import type {
  AuthUser,
  OfficeFloorLayout,
  OfficeRoom,
  OfficeTable,
  OfficeSeat,
  OfficeProp,
  SelectedEntity,
  EmployeeBrief,
  AssetDirectoryItem,
  EmployeeSeatAssignment,
} from '../types/officeMap';
import { officeMapService } from '../services/officeMap.service';
import { pxToM, mToPx, formatM } from '../utils/units';
import { FLOOR_LEVEL_OPTIONS } from '../utils/floorLevels';
import {
  applySeatGap,
  measureSeatGapPx,
  maxSeatGapPx,
  minSeatGapPx,
  seatsNeedGapControl,
} from '../utils/seatLayout';

interface InspectorPanelProps {
  user: AuthUser;
  layout: OfficeFloorLayout;
  selected: SelectedEntity;
  employees: EmployeeBrief[];
  assets: AssetDirectoryItem[];
  editMode: boolean;
  onClose: () => void;
  onSelect: (entity: SelectedEntity) => void;
  onRefresh: () => Promise<void>;
  onUpdateFloorLocal: (patch: Partial<OfficeFloorLayout>) => void;
  onUpdateRoomLocal: (roomId: number, patch: Partial<OfficeRoom>) => void;
  onUpdateTableLocal: (tableId: number, patch: Partial<OfficeTable>) => void;
  onUpdateSeatLocal: (seatId: number, patch: Partial<OfficeSeat>) => void;
  onUpdateSeatsLocal?: (
    updates: Array<{ id: number; rel_x: number; rel_y: number; rotation?: number }>,
  ) => void;
  onUpdatePropLocal: (propId: number, patch: Partial<OfficeProp>) => void;
  onOpenAddTableModal: (roomId: number) => void;
  glassStyles?: Record<string, GlassStyleConfig>;
  globalGlassStyle?: GlassStyleConfig;
  onUpdateGlassStyle?: (key: string, patch: Partial<GlassStyleConfig>) => void;
  onApplyGlobalGlassStyle?: (cfg: GlassStyleConfig) => void;
  lockedKeys?: Record<string, boolean>;
  onToggleLock?: (key: string) => void;
}

const COLOR_SWATCHES = ['#ffffff', '#f4f6f9', '#f5ede2', '#eff6ff', '#f0fdf4', '#fef2f2', '#334155', '#1e293b', '#4f46e5', '#059669'];

const ColorPickerRow: React.FC<{
  label: string;
  value: string;
  onChange: (color: string) => void;
}> = ({ label, value, onChange }) => (
  <div>
    <label className="block text-[11px] font-medium text-slate-600 mb-1">{label}</label>
    <div className="flex items-center gap-1.5 flex-wrap">
      <input
        type="color"
        value={value || '#ffffff'}
        onChange={(e) => onChange(e.target.value)}
        className="w-7 h-7 rounded border border-slate-300 cursor-pointer p-0 bg-white"
      />
      {COLOR_SWATCHES.map((c) => (
        <button
          key={c}
          type="button"
          onClick={() => onChange(c)}
          title={c}
          className={`w-5 h-5 rounded-full border cursor-pointer ${value?.toLowerCase() === c ? 'ring-2 ring-indigo-500 border-white' : 'border-slate-300'
            }`}
          style={{ backgroundColor: c }}
        />
      ))}
    </div>
  </div>
);

const GlassStyleCard: React.FC<{
  title: string;
  value: GlassStyleConfig;
  onChange: (patch: Partial<GlassStyleConfig>) => void;
  onApplyAll?: (cfg: GlassStyleConfig) => void;
}> = ({ title, value, onChange, onApplyAll }) => (
  <div className="rounded-xl border border-sky-200 bg-sky-50/50 p-3 space-y-2.5">
    <div className="flex items-center justify-between">
      <span className="text-[11px] font-semibold uppercase tracking-wide text-sky-800">{title}</span>
      <span className="text-[11px] font-medium text-sky-700 tabular-nums">{Math.round(value.opacity * 100)}% opacity</span>
    </div>
    <div>
      <label className="block text-[11px] font-medium text-slate-600 mb-1">Transparency / Opacity</label>
      <input
        type="range"
        min={10}
        max={95}
        step={5}
        value={Math.round(value.opacity * 100)}
        onChange={(e) => onChange({ opacity: Number(e.target.value) / 100 })}
        className="w-full accent-sky-600 cursor-pointer"
      />
    </div>
    <div>
      <label className="block text-[11px] font-medium text-slate-600 mb-1.5">Cooling & Tint Color</label>
      <div className="flex flex-wrap items-center gap-1.5">
        {GLASS_TINT_PRESETS.map((preset) => {
          const active = value.tint.toLowerCase() === preset.color.toLowerCase();
          return (
            <button
              key={preset.color}
              type="button"
              title={preset.label}
              onClick={() => onChange({ tint: preset.color })}
              className={`w-5 h-5 rounded-full border cursor-pointer transition ${active ? 'ring-2 ring-sky-600 ring-offset-1 border-sky-700 scale-110' : 'border-slate-300'}`}
              style={{ backgroundColor: preset.color }}
            />
          );
        })}
        <input
          type="color"
          value={value.tint}
          onChange={(e) => onChange({ tint: e.target.value })}
          title="Custom glass tint color"
          className="w-6 h-5 p-0 border border-slate-300 rounded cursor-pointer bg-white"
        />
      </div>
    </div>
    <div>
      <label className="block text-[11px] font-medium text-slate-600 mb-1">Texture Design</label>
      <select
        value={value.texture}
        onChange={(e) => onChange({ texture: e.target.value as GlassTextureType })}
        className="w-full bg-white border border-slate-200 rounded-lg px-2 py-1.5 text-xs text-slate-900"
      >
        {GLASS_TEXTURE_OPTIONS.map((opt) => (
          <option key={opt.value} value={opt.value}>
            {opt.label}
          </option>
        ))}
      </select>
    </div>
    {onApplyAll && (
      <button
        type="button"
        onClick={() => onApplyAll(value)}
        className="w-full py-1.5 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-[11px] font-medium cursor-pointer transition"
      >
        Apply to All Glass
      </button>
    )}
  </div>
);

export const InspectorPanel: React.FC<InspectorPanelProps> = ({
  user,
  layout,
  selected,
  employees,
  assets,
  editMode,
  onClose,
  onSelect,
  onRefresh,
  onUpdateFloorLocal,
  onUpdateRoomLocal,
  onUpdateTableLocal,
  onUpdateSeatLocal,
  onUpdateSeatsLocal,
  onUpdatePropLocal,
  onOpenAddTableModal,
  glassStyles,
  globalGlassStyle = DEFAULT_GLASS_STYLE,
  onUpdateGlassStyle,
  onApplyGlobalGlassStyle,
  lockedKeys = {},
  onToggleLock,
}) => {
  const [selectedEmployeeId, setSelectedEmployeeId] = useState<string>('');
  const [selectedAssetId, setSelectedAssetId] = useState<string>('');
  const [groupName, setGroupName] = useState('');
  const [seatHistory, setSeatHistory] = useState<EmployeeSeatAssignment[]>([]);
  const [actionError, setActionError] = useState('');
  const [busy, setBusy] = useState(false);
  const [chairGapPx, setChairGapPx] = useState<number | null>(null);
  const chairGapRef = useRef<number | null>(null);
  const prevSeatCountRef = useRef(0);
  const gapTableIdRef = useRef<number | null>(null);

  const perms = user.permissions;
  const canEdit = perms.can_edit_layout && editMode;

  useEffect(() => {
    setActionError('');
    setSelectedEmployeeId('');
    setSelectedAssetId('');
    if (selected?.kind === 'seat') {
      officeMapService
        .getAssignmentHistory({ seat_id: selected.id })
        .then(setSeatHistory)
        .catch(() => setSeatHistory([]));
    } else {
      setSeatHistory([]);
    }
  }, [selected]);

  // Resolve selected table early so hooks stay unconditional.
  let hookTable: OfficeTable | undefined;
  if (selected?.kind === 'table') {
    for (const r of layout.rooms) {
      const found = r.tables.find((t) => t.id === selected.id);
      if (found) {
        hookTable = found;
        break;
      }
    }
  } else if (selected?.kind === 'seat') {
    for (const r of layout.rooms) {
      for (const t of r.tables) {
        if (t.seats.some((s) => s.id === selected.id)) {
          hookTable = t;
          break;
        }
      }
      if (hookTable) break;
    }
  }

  // Sync chair-gap slider when switching tables; re-apply preferred gap after chairs are added.
  useEffect(() => {
    if (!hookTable) {
      gapTableIdRef.current = null;
      chairGapRef.current = null;
      setChairGapPx(null);
      prevSeatCountRef.current = 0;
      return;
    }

    const switched = gapTableIdRef.current !== hookTable.id;
    if (switched) {
      gapTableIdRef.current = hookTable.id;
      prevSeatCountRef.current = hookTable.seats.length;
      if (seatsNeedGapControl(hookTable)) {
        const measured = measureSeatGapPx(hookTable);
        chairGapRef.current = measured;
        setChairGapPx(measured);
      } else {
        chairGapRef.current = null;
        setChairGapPx(null);
      }
      return;
    }

    const count = hookTable.seats.length;
    if (
      count > prevSeatCountRef.current &&
      chairGapRef.current != null &&
      onUpdateSeatsLocal &&
      seatsNeedGapControl(hookTable)
    ) {
      onUpdateSeatsLocal(applySeatGap(hookTable, chairGapRef.current));
      setChairGapPx(chairGapRef.current);
    } else if (seatsNeedGapControl(hookTable) && chairGapRef.current == null) {
      const measured = measureSeatGapPx(hookTable);
      chairGapRef.current = measured;
      setChairGapPx(measured);
    } else if (!seatsNeedGapControl(hookTable)) {
      chairGapRef.current = null;
      setChairGapPx(null);
    }
    prevSeatCountRef.current = count;
  }, [hookTable, onUpdateSeatsLocal]);

  if (!selected) {
    return (
      <aside className="w-72 xl:w-80 shrink-0 bg-white border-l border-slate-200 p-5 flex flex-col justify-center items-center text-center gap-3 h-full overflow-y-auto">
        <div>
          <p className="text-sm font-medium text-slate-800">Nothing Selected</p>
          <p className="text-xs text-slate-500 mt-1">
            Click any room, table, chair, asset, or object to edit its size, color, wall style, or assignments.
          </p>
        </div>
        {canEdit && (
          <button
            type="button"
            onClick={() => onSelect({ kind: 'floor', id: layout.id })}
            className="px-3.5 py-2 rounded-lg bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 text-xs font-medium text-indigo-700 cursor-pointer"
          >
            Edit Full Floor Area &amp; Color
          </button>
        )}
      </aside>
    );
  }

  let roomObj: OfficeRoom | undefined;
  let tableObj: OfficeTable | undefined;
  let seatObj: OfficeSeat | undefined;
  let assetObj: AssetDirectoryItem | undefined;
  let propObj: OfficeProp | undefined;

  if (selected.kind === 'room') {
    roomObj = layout.rooms.find((r) => r.id === selected.id);
  } else if (selected.kind === 'table') {
    for (const r of layout.rooms) {
      const found = r.tables.find((t) => t.id === selected.id);
      if (found) {
        roomObj = r;
        tableObj = found;
        break;
      }
    }
  } else if (selected.kind === 'seat') {
    for (const r of layout.rooms) {
      for (const t of r.tables) {
        const found = t.seats.find((s) => s.id === selected.id);
        if (found) {
          roomObj = r;
          tableObj = t;
          seatObj = found;
          break;
        }
      }
    }
  } else if (selected.kind === 'asset') {
    assetObj = assets.find((a) => a.id === selected.id);
  } else if (selected.kind === 'prop') {
    propObj = layout.props?.find((p) => p.id === selected.id);
  }

  const applyChairGap = (nextGapPx: number) => {
    if (!tableObj || !onUpdateSeatsLocal) return;
    const sides = ['TOP', 'BOTTOM', 'LEFT', 'RIGHT'] as const;
    let maxAllowed = nextGapPx;
    for (const side of sides) {
      const n = tableObj.seats.filter((s) => s.side === side).length;
      if (n >= 2) maxAllowed = Math.min(maxAllowed, maxSeatGapPx(tableObj, n, side));
    }
    const clamped = Math.max(minSeatGapPx(), Math.min(nextGapPx, maxAllowed));
    chairGapRef.current = clamped;
    setChairGapPx(clamped);
    onUpdateSeatsLocal(applySeatGap(tableObj, clamped));
  };

  const runAction = async (fn: () => Promise<void>) => {
    setActionError('');
    setBusy(true);
    try {
      await fn();
      await onRefresh();
    } catch (err: unknown) {
      const msg =
        (err as { response?: { data?: { detail?: string; employee_id?: string; seat_id?: string } } })?.response?.data?.detail ||
        (err as { response?: { data?: { employee_id?: string } } })?.response?.data?.employee_id ||
        (err as { response?: { data?: { seat_id?: string } } })?.response?.data?.seat_id ||
        'Operation failed.';
      setActionError(String(msg));
    } finally {
      setBusy(false);
    }
  };

  return (
    <aside data-testid="inspector-panel" className="w-72 xl:w-80 shrink-0 bg-white border-l border-slate-200 flex flex-col h-full overflow-hidden">
      <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
        <span className="text-xs font-semibold uppercase tracking-wider text-indigo-600">
          {selected.kind} Inspector
        </span>
        <button type="button" onClick={onClose} aria-label="Close inspector" className="text-slate-400 hover:text-slate-700 cursor-pointer">
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-4">
        {actionError && (
          <div className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 p-2.5 text-xs text-rose-700">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{actionError}</span>
          </div>
        )}

        {/* FLOOR INSPECTOR */}
        {selected.kind === 'floor' && (
          <div className="space-y-4">
            <div>
              <h3 className="text-base font-semibold text-slate-900">{layout.name}</h3>
              <p className="text-xs text-slate-500">
                Full Floor Area · {formatM(layout.width)} × {formatM(layout.height)}
              </p>
            </div>
            {canEdit && (
              <div className="space-y-3 pt-2 border-t border-slate-200">
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">Floor Name</label>
                  <input
                    value={layout.name}
                    onChange={(e) => onUpdateFloorLocal({ name: e.target.value })}
                    className="w-full bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">Building stack position</label>
                  <select
                    value={layout.level_number ?? 1}
                    onChange={(e) => {
                      const level = Number(e.target.value);
                      onUpdateFloorLocal({ level_number: level, sort_order: level + 100 });
                    }}
                    className="w-full bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs text-slate-900"
                  >
                    {!FLOOR_LEVEL_OPTIONS.some((o) => o.value === (layout.level_number ?? 1)) && (
                      <option value={layout.level_number}>Level {layout.level_number}</option>
                    )}
                    {FLOOR_LEVEL_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                  <p className="text-[10px] text-slate-400 mt-1">
                    Stacks floors into a building in 3D (Ground under 1st, 1st under 2nd, …).
                  </p>
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">Width (m)</label>
                    <input
                      type="number"
                      min={2}
                      step={0.5}
                      value={pxToM(layout.width)}
                      onChange={(e) => onUpdateFloorLocal({ width: Math.max(100, mToPx(Number(e.target.value))) })}
                      className="w-full bg-slate-50 border border-slate-200 rounded-lg px-2 py-1.5 text-xs text-slate-900"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">Length (m)</label>
                    <input
                      type="number"
                      min={2}
                      step={0.5}
                      value={pxToM(layout.height)}
                      onChange={(e) => onUpdateFloorLocal({ height: Math.max(100, mToPx(Number(e.target.value))) })}
                      className="w-full bg-slate-50 border border-slate-200 rounded-lg px-2 py-1.5 text-xs text-slate-900"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">Height (m)</label>
                    <input
                      type="number"
                      min={2}
                      step={0.1}
                      value={layout.ceiling_height ?? 3.2}
                      onChange={(e) => onUpdateFloorLocal({ ceiling_height: Math.max(2.0, Number(e.target.value)) })}
                      className="w-full bg-slate-50 border border-slate-200 rounded-lg px-2 py-1.5 text-xs text-slate-900"
                    />
                  </div>
                </div>
                <ColorPickerRow
                  label="Floor Surface Color"
                  value={layout.floor_color || '#f4f6f9'}
                  onChange={(c) => onUpdateFloorLocal({ floor_color: c })}
                />
                {onApplyGlobalGlassStyle && (
                  <GlassStyleCard
                    title="Global Glass Style"
                    value={globalGlassStyle}
                    onChange={(patch) => onApplyGlobalGlassStyle({ ...globalGlassStyle, ...patch })}
                    onApplyAll={onApplyGlobalGlassStyle}
                  />
                )}
              </div>
            )}
          </div>
        )}

        {/* ROOM INSPECTOR */}
        {selected.kind === 'room' && roomObj && (
          <div className="space-y-4">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <h3 className="text-base font-semibold text-slate-900 truncate">{roomObj.name}</h3>
                <p className="text-xs text-slate-500">
                  {roomObj.wall_style === 'OPEN'
                    ? `Invisible Zone · ${formatM(roomObj.width)} × ${formatM(roomObj.height)}`
                    : `${roomObj.room_type} · ${roomObj.wall_style || 'GLASS'} Wall · ${formatM(roomObj.width)} × ${formatM(roomObj.height)}`}
                </p>
              </div>
              {onToggleLock && (
                <button
                  type="button"
                  onClick={() => onToggleLock(`room:${roomObj.id}`)}
                  title={lockedKeys[`room:${roomObj.id}`] ? 'Unlock position' : 'Lock position'}
                  className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-semibold border cursor-pointer shrink-0 transition ${lockedKeys[`room:${roomObj.id}`]
                    ? 'bg-amber-50 border-amber-300 text-amber-700 hover:bg-amber-100'
                    : 'bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100'
                    }`}
                >
                  {lockedKeys[`room:${roomObj.id}`] ? <Lock className="w-3 h-3" /> : <Unlock className="w-3 h-3" />}
                  {lockedKeys[`room:${roomObj.id}`] ? 'Locked' : 'Lock'}
                </button>
              )}
            </div>

            {canEdit && (
              <div className="space-y-3 pt-2 border-t border-slate-200">
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">Room Name</label>
                  <input
                    value={roomObj.name}
                    onChange={(e) => onUpdateRoomLocal(roomObj!.id, { name: e.target.value })}
                    className="w-full bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs text-slate-900"
                  />
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">Wall / Separation</label>
                    <select
                      value={roomObj.wall_style || 'GLASS'}
                      onChange={(e) =>
                        onUpdateRoomLocal(roomObj!.id, {
                          wall_style: e.target.value as OfficeRoom['wall_style'],
                        })
                      }
                      className="w-full bg-slate-50 border border-slate-200 rounded-lg px-2 py-1.5 text-xs text-slate-900"
                    >
                      <option value="GLASS">Glass Partition</option>
                      <option value="SOLID">Solid Wall</option>
                      <option value="OPEN">Invisible Zone (no walls)</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">Room Type</label>
                    <select
                      value={roomObj.room_type}
                      onChange={(e) =>
                        onUpdateRoomLocal(roomObj!.id, {
                          room_type: e.target.value as OfficeRoom['room_type'],
                        })
                      }
                      className="w-full bg-slate-50 border border-slate-200 rounded-lg px-2 py-1.5 text-xs text-slate-900"
                    >
                      <option value="WORK_AREA">Work Area</option>
                      <option value="MEETING">Meeting Room</option>
                      <option value="CABIN">Cabin</option>
                      <option value="SERVER">Server Room</option>
                      <option value="LOUNGE">Lounge</option>
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-2">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">Width (m)</label>
                    <input
                      type="number"
                      min={1}
                      step={0.5}
                      value={pxToM(roomObj.width)}
                      onChange={(e) => onUpdateRoomLocal(roomObj!.id, { width: Math.max(50, mToPx(Number(e.target.value))) })}
                      className="w-full bg-slate-50 border border-slate-200 rounded-lg px-2 py-1.5 text-xs text-slate-900"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">Length (m)</label>
                    <input
                      type="number"
                      min={1}
                      step={0.5}
                      value={pxToM(roomObj.height)}
                      onChange={(e) => onUpdateRoomLocal(roomObj!.id, { height: Math.max(50, mToPx(Number(e.target.value))) })}
                      className="w-full bg-slate-50 border border-slate-200 rounded-lg px-2 py-1.5 text-xs text-slate-900"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">Height (m)</label>
                    <input
                      type="number"
                      min={1}
                      step={0.1}
                      value={roomObj.wall_height ?? 2.65}
                      onChange={(e) => onUpdateRoomLocal(roomObj!.id, { wall_height: Math.max(1.0, Number(e.target.value)) })}
                      className="w-full bg-slate-50 border border-slate-200 rounded-lg px-2 py-1.5 text-xs text-slate-900"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">Pos X (m)</label>
                    <input
                      type="number"
                      min={0}
                      step={0.5}
                      value={pxToM(roomObj.x)}
                      onChange={(e) => onUpdateRoomLocal(roomObj!.id, { x: Math.max(0, mToPx(Number(e.target.value))) })}
                      className="w-full bg-slate-50 border border-slate-200 rounded-lg px-2 py-1.5 text-xs text-slate-900"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">Pos Y (m)</label>
                    <input
                      type="number"
                      min={0}
                      step={0.5}
                      value={pxToM(roomObj.y)}
                      onChange={(e) => onUpdateRoomLocal(roomObj!.id, { y: Math.max(0, mToPx(Number(e.target.value))) })}
                      className="w-full bg-slate-50 border border-slate-200 rounded-lg px-2 py-1.5 text-xs text-slate-900"
                    />
                  </div>
                </div>

                <ColorPickerRow
                  label="Room Floor Color"
                  value={roomObj.color || '#ffffff'}
                  onChange={(c) => onUpdateRoomLocal(roomObj!.id, { color: c })}
                />

                {isGlassRoom(roomObj) && onUpdateGlassStyle && (
                  <GlassStyleCard
                    title="Room Glass Style"
                    value={resolveGlassStyle(`room:${roomObj.id}`, glassStyles, globalGlassStyle)}
                    onChange={(patch) => onUpdateGlassStyle(`room:${roomObj!.id}`, patch)}
                    onApplyAll={onApplyGlobalGlassStyle}
                  />
                )}

                <button
                  type="button"
                  onClick={() => onOpenAddTableModal(roomObj!.id)}
                  className="w-full flex items-center justify-center gap-1.5 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-xs font-medium text-white cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" /> Add Desk / Table
                </button>

                <div className="flex gap-1.5">
                  <input
                    value={groupName}
                    onChange={(e) => setGroupName(e.target.value)}
                    placeholder="New table group..."
                    className="flex-1 min-w-0 bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs text-slate-900"
                  />
                  <button
                    type="button"
                    disabled={!groupName.trim() || busy}
                    onClick={() =>
                      runAction(async () => {
                        await officeMapService.createTableGroup({ room: roomObj!.id, name: groupName.trim() });
                        setGroupName('');
                      })
                    }
                    className="px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-xs text-slate-800 cursor-pointer shrink-0"
                  >
                    Group
                  </button>
                </div>

                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    runAction(async () => {
                      await officeMapService.deleteRoom(roomObj!.id);
                      onClose();
                    })
                  }
                  className="w-full flex items-center justify-center gap-1.5 py-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 border border-rose-200 text-xs text-rose-700 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" /> Delete Empty Room
                </button>
              </div>
            )}

            {perms.can_manage_assets && (
              <div className="space-y-2 pt-3 border-t border-slate-200">
                <label className="block text-xs font-medium text-slate-700">Place Asset in Room</label>
                <div className="flex gap-1.5">
                  <select
                    value={selectedAssetId}
                    onChange={(e) => setSelectedAssetId(e.target.value)}
                    className="flex-1 min-w-0 bg-slate-50 border border-slate-200 rounded-lg px-2 py-1.5 text-xs text-slate-900"
                  >
                    <option value="">Select asset...</option>
                    {assets.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.asset_id} — {a.name}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    disabled={!selectedAssetId || busy}
                    onClick={() =>
                      runAction(async () => {
                        await officeMapService.placeAsset(Number(selectedAssetId), 'ROOM', roomObj!.id);
                      })
                    }
                    className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-xs text-white cursor-pointer shrink-0"
                  >
                    Place
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* TABLE INSPECTOR */}
        {selected.kind === 'table' && tableObj && roomObj && (
          <div className="space-y-4">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <h3 className="text-base font-semibold text-slate-900 truncate">{tableObj.label}</h3>
                <p className="text-xs text-slate-500">
                  {roomObj.name} ·{' '}
                  {tableObj.table_type === 'SEAT_ONLY'
                    ? 'Standalone Seat (no desk)'
                    : tableObj.table_type}{' '}
                  · {tableObj.seats.length} seats · {tableObj.rotation}°
                </p>
              </div>
              {onToggleLock && (
                <button
                  type="button"
                  onClick={() => onToggleLock(`table:${tableObj.id}`)}
                  title={lockedKeys[`table:${tableObj.id}`] ? 'Unlock position' : 'Lock position'}
                  className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-semibold border cursor-pointer shrink-0 transition ${lockedKeys[`table:${tableObj.id}`]
                    ? 'bg-amber-50 border-amber-300 text-amber-700 hover:bg-amber-100'
                    : 'bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100'
                    }`}
                >
                  {lockedKeys[`table:${tableObj.id}`] ? <Lock className="w-3 h-3" /> : <Unlock className="w-3 h-3" />}
                  {lockedKeys[`table:${tableObj.id}`] ? 'Locked' : 'Lock'}
                </button>
              )}
            </div>

            {canEdit && (
              <div className="space-y-3 pt-2 border-t border-slate-200">
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">Table Label</label>
                  <input
                    value={tableObj.label}
                    onChange={(e) => onUpdateTableLocal(tableObj!.id, { label: e.target.value })}
                    className="w-full bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs text-slate-900"
                  />
                </div>

                {/* Adjustable Table Size (in meters) */}
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">
                      Width ({formatM(tableObj.width)})
                    </label>
                    <input
                      type="number"
                      min={0.5}
                      max={12}
                      step={0.05}
                      value={pxToM(tableObj.width)}
                      onChange={(e) => onUpdateTableLocal(tableObj!.id, { width: Math.max(25, mToPx(Number(e.target.value))) })}
                      className="w-full bg-slate-50 border border-slate-200 rounded-lg px-2 py-1 text-xs text-slate-900 mb-1"
                    />
                    <input
                      type="range"
                      min={0.5}
                      max={9.6}
                      step={0.05}
                      value={pxToM(tableObj.width)}
                      onChange={(e) => onUpdateTableLocal(tableObj!.id, { width: mToPx(Number(e.target.value)) })}
                      className="w-full accent-indigo-600"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">
                      Length ({formatM(tableObj.height)})
                    </label>
                    <input
                      type="number"
                      min={0.5}
                      max={8}
                      step={0.05}
                      value={pxToM(tableObj.height)}
                      onChange={(e) => onUpdateTableLocal(tableObj!.id, { height: Math.max(25, mToPx(Number(e.target.value))) })}
                      className="w-full bg-slate-50 border border-slate-200 rounded-lg px-2 py-1 text-xs text-slate-900 mb-1"
                    />
                    <input
                      type="range"
                      min={0.5}
                      max={5.2}
                      step={0.05}
                      value={pxToM(tableObj.height)}
                      onChange={(e) => onUpdateTableLocal(tableObj!.id, { height: mToPx(Number(e.target.value)) })}
                      className="w-full accent-indigo-600"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">Pos X (m)</label>
                    <input
                      type="number"
                      step={0.2}
                      value={pxToM(tableObj.x)}
                      onChange={(e) => onUpdateTableLocal(tableObj!.id, { x: mToPx(Number(e.target.value)) })}
                      className="w-full bg-slate-50 border border-slate-200 rounded-lg px-2 py-1.5 text-xs text-slate-900"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">Pos Y (m)</label>
                    <input
                      type="number"
                      step={0.2}
                      value={pxToM(tableObj.y)}
                      onChange={(e) => onUpdateTableLocal(tableObj!.id, { y: mToPx(Number(e.target.value)) })}
                      className="w-full bg-slate-50 border border-slate-200 rounded-lg px-2 py-1.5 text-xs text-slate-900"
                    />
                  </div>
                </div>

                <ColorPickerRow
                  label="Table Color"
                  value={tableObj.color || '#fcfcfd'}
                  onChange={(c) => onUpdateTableLocal(tableObj!.id, { color: c })}
                />

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">Angle (°)</label>
                    <input
                      type="number"
                      min={0}
                      max={359}
                      step={1}
                      value={Math.round(tableObj.rotation)}
                      onChange={(e) => onUpdateTableLocal(tableObj!.id, { rotation: ((Number(e.target.value) % 360) + 360) % 360 })}
                      className="w-full bg-slate-50 border border-slate-200 rounded-lg px-2 py-1.5 text-xs text-slate-900"
                    />
                  </div>
                  <div className="flex items-end">
                    <button
                      type="button"
                      onClick={() => {
                        const nextRot = (tableObj!.rotation + 90) % 360;
                        onUpdateTableLocal(tableObj!.id, { rotation: nextRot });
                      }}
                      className="w-full flex items-center justify-center gap-1.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-xs text-slate-800 cursor-pointer"
                    >
                      <RotateCw className="w-3.5 h-3.5" /> +90°
                    </button>
                  </div>
                </div>

                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    runAction(async () => {
                      await officeMapService.duplicateTable(tableObj!.id);
                    })
                  }
                  className="w-full flex items-center justify-center gap-1.5 py-2 rounded-lg bg-slate-100 hover:bg-slate-200 text-xs text-slate-800 cursor-pointer"
                >
                  <Copy className="w-3.5 h-3.5" /> Duplicate Table
                </button>

                {roomObj.table_groups.length > 0 && (
                  <div>
                    <label className="block text-[11px] text-slate-500 mb-1">Table Group</label>
                    <select
                      value={tableObj.group ?? ''}
                      onChange={(e) =>
                        runAction(async () => {
                          await officeMapService.updateTable(tableObj!.id, {
                            group: e.target.value ? Number(e.target.value) : null,
                          });
                        })
                      }
                      className="w-full bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs text-slate-900"
                    >
                      <option value="">No group (standalone)</option>
                      {roomObj.table_groups.map((g) => (
                        <option key={g.id} value={g.id}>
                          {g.name}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {tableObj.table_type === 'SEAT_ONLY' ? (
                  <div className="rounded-lg border border-violet-200 bg-violet-50 px-2.5 py-2 text-[11px] text-violet-800">
                    Standalone seat for non-asset employees — no desk surface. Assign staff from the seat inspector.
                  </div>
                ) : (
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      runAction(async () => {
                        await officeMapService.generateSeats(tableObj!.id, {
                          top_seats: 1,
                          ...(chairGapRef.current != null ? { gap: chairGapRef.current } : {}),
                        });
                      })
                    }
                    className="flex items-center justify-center gap-1 py-1.5 rounded-lg bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 text-[11px] text-indigo-700 cursor-pointer"
                  >
                    <Plus className="w-3 h-3" /> Chair Top
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      runAction(async () => {
                        await officeMapService.generateSeats(tableObj!.id, {
                          bottom_seats: 1,
                          ...(chairGapRef.current != null ? { gap: chairGapRef.current } : {}),
                        });
                      })
                    }
                    className="flex items-center justify-center gap-1 py-1.5 rounded-lg bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 text-[11px] text-indigo-700 cursor-pointer"
                  >
                    <Plus className="w-3 h-3" /> Chair Bottom
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      runAction(async () => {
                        await officeMapService.generateSeats(tableObj!.id, {
                          left_seats: 1,
                          ...(chairGapRef.current != null ? { gap: chairGapRef.current } : {}),
                        });
                      })
                    }
                    className="flex items-center justify-center gap-1 py-1.5 rounded-lg bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 text-[11px] text-indigo-700 cursor-pointer"
                  >
                    <Plus className="w-3 h-3" /> Chair Left
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      runAction(async () => {
                        await officeMapService.generateSeats(tableObj!.id, {
                          right_seats: 1,
                          ...(chairGapRef.current != null ? { gap: chairGapRef.current } : {}),
                        });
                      })
                    }
                    className="flex items-center justify-center gap-1 py-1.5 rounded-lg bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 text-[11px] text-indigo-700 cursor-pointer"
                  >
                    <Plus className="w-3 h-3" /> Chair Right
                  </button>
                </div>
                )}

                {canEdit && seatsNeedGapControl(tableObj) && chairGapPx != null && (
                  <div className="space-y-1.5 pt-1">
                    <label className="block text-[11px] font-medium text-slate-600">
                      Chair Gap ({pxToM(chairGapPx).toFixed(2)}m)
                    </label>
                    <div className="flex items-center gap-2">
                      <input
                        type="range"
                        min={pxToM(minSeatGapPx())}
                        max={(() => {
                          const sides = ['TOP', 'BOTTOM', 'LEFT', 'RIGHT'] as const;
                          let maxG = Number.POSITIVE_INFINITY;
                          for (const side of sides) {
                            const n = tableObj.seats.filter((s) => s.side === side).length;
                            if (n >= 2) maxG = Math.min(maxG, maxSeatGapPx(tableObj, n, side));
                          }
                          return pxToM(Number.isFinite(maxG) ? maxG : chairGapPx);
                        })()}
                        step={0.05}
                        value={pxToM(chairGapPx)}
                        onChange={(e) => applyChairGap(mToPx(Number(e.target.value)))}
                        className="flex-1 accent-indigo-600"
                      />
                      <input
                        type="number"
                        min={pxToM(minSeatGapPx())}
                        step={0.05}
                        value={pxToM(chairGapPx)}
                        onChange={(e) => applyChairGap(mToPx(Number(e.target.value)))}
                        className="w-16 bg-slate-50 border border-slate-200 rounded-lg px-1.5 py-1 text-xs text-slate-900"
                      />
                    </div>
                    <p className="text-[10px] text-slate-400">Center-to-center spacing along each side</p>
                  </div>
                )}

                {tableObj.seats.length > 0 && (
                  <div className="space-y-1.5 pt-1">
                    <div className="text-[11px] font-medium text-slate-600">
                      Chairs on Table ({tableObj.seats.length})
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {tableObj.seats.map((s) => (
                        <div
                          key={s.id}
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] border ${s.current_assignment
                            ? 'bg-indigo-50 border-indigo-200 text-indigo-700'
                            : 'bg-slate-50 border-slate-200 text-slate-700'
                            }`}
                        >
                          <span>{s.seat_label}</span>
                          {!s.current_assignment && (
                            <button
                              type="button"
                              disabled={busy}
                              title={`Remove / Turn off ${s.seat_label}`}
                              onClick={() =>
                                runAction(async () => {
                                  await officeMapService.deleteSeat(s.id);
                                })
                              }
                              className="text-rose-500 hover:text-rose-700 font-bold leading-none cursor-pointer ml-0.5"
                            >
                              ×
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    runAction(async () => {
                      await officeMapService.deleteTable(tableObj!.id);
                      onClose();
                    })
                  }
                  className="w-full flex items-center justify-center gap-1.5 py-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 border border-rose-200 text-xs text-rose-700 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" /> Delete Table
                </button>
              </div>
            )}

            {perms.can_manage_assets && (
              <div className="space-y-2 pt-3 border-t border-slate-200">
                <label className="block text-xs font-medium text-slate-700">Place Asset on Table</label>
                <div className="flex gap-1.5">
                  <select
                    value={selectedAssetId}
                    onChange={(e) => setSelectedAssetId(e.target.value)}
                    className="flex-1 min-w-0 bg-slate-50 border border-slate-200 rounded-lg px-2 py-1.5 text-xs text-slate-900"
                  >
                    <option value="">Select asset...</option>
                    {assets.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.asset_id} — {a.name}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    disabled={!selectedAssetId || busy}
                    onClick={() =>
                      runAction(async () => {
                        await officeMapService.placeAsset(Number(selectedAssetId), 'TABLE', tableObj!.id);
                      })
                    }
                    className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-xs text-white cursor-pointer shrink-0"
                  >
                    Place
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* PROP INSPECTOR (AC, Waste Basket, Flower Vase, Walls, etc.) */}
        {selected.kind === 'prop' && propObj && (
          <div className="space-y-4">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <h3 className="text-base font-semibold text-slate-900 truncate">{propObj.label || propObj.prop_type}</h3>
                <p className="text-xs text-slate-500">{propObj.prop_type.replace('_', ' ')}</p>
              </div>
              {onToggleLock && (
                <button
                  type="button"
                  onClick={() => onToggleLock(`prop:${propObj.id}`)}
                  title={lockedKeys[`prop:${propObj.id}`] ? 'Unlock position' : 'Lock position'}
                  className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-semibold border cursor-pointer shrink-0 transition ${lockedKeys[`prop:${propObj.id}`]
                    ? 'bg-amber-50 border-amber-300 text-amber-700 hover:bg-amber-100'
                    : 'bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100'
                    }`}
                >
                  {lockedKeys[`prop:${propObj.id}`] ? <Lock className="w-3 h-3" /> : <Unlock className="w-3 h-3" />}
                  {lockedKeys[`prop:${propObj.id}`] ? 'Locked' : 'Lock'}
                </button>
              )}
            </div>

            {canEdit && (
              <div className="space-y-3 pt-2 border-t border-slate-200">
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">Pos X (m)</label>
                    <input
                      type="number"
                      step={0.2}
                      value={pxToM(propObj.x)}
                      onChange={(e) => onUpdatePropLocal(propObj!.id, { x: mToPx(Number(e.target.value)) })}
                      className="w-full bg-slate-50 border border-slate-200 rounded-lg px-2 py-1.5 text-xs text-slate-900"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">Pos Y (m)</label>
                    <input
                      type="number"
                      step={0.2}
                      value={pxToM(propObj.y)}
                      onChange={(e) => onUpdatePropLocal(propObj!.id, { y: mToPx(Number(e.target.value)) })}
                      className="w-full bg-slate-50 border border-slate-200 rounded-lg px-2 py-1.5 text-xs text-slate-900"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">
                      {isWallProp(propObj.prop_type) ? 'Wall Length (m)' : 'Width (m)'}
                    </label>
                    <input
                      type="number"
                      min={0.3}
                      step={0.2}
                      value={pxToM(propObj.width)}
                      onChange={(e) => onUpdatePropLocal(propObj!.id, { width: Math.max(16, mToPx(Number(e.target.value))) })}
                      className="w-full bg-slate-50 border border-slate-200 rounded-lg px-2 py-1.5 text-xs text-slate-900"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">
                      {isWallProp(propObj.prop_type) ? 'Wall Width (m)' : 'Length (m)'}
                    </label>
                    <input
                      type="number"
                      min={0.15}
                      step={0.05}
                      value={pxToM(propObj.height)}
                      onChange={(e) => onUpdatePropLocal(propObj!.id, { height: Math.max(8, mToPx(Number(e.target.value))) })}
                      className="w-full bg-slate-50 border border-slate-200 rounded-lg px-2 py-1.5 text-xs text-slate-900"
                    />
                  </div>
                </div>

                {propObj.prop_type !== 'CEILING_LIGHT' && propObj.prop_type !== 'AC_UNIT' && (
                  <>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 mb-1">
                        Placement Surface (3D)
                      </label>
                      <div className="grid grid-cols-2 gap-1.5">
                        <button
                          type="button"
                          onClick={() => onUpdatePropLocal(propObj!.id, { on_table: false })}
                          className={`py-1.5 rounded-lg text-[11px] font-medium border cursor-pointer ${!propObj.on_table
                            ? 'bg-indigo-600 text-white border-indigo-600'
                            : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                            }`}
                        >
                          On Ground
                        </button>
                        <button
                          type="button"
                          onClick={() => onUpdatePropLocal(propObj!.id, { on_table: true })}
                          className={`py-1.5 rounded-lg text-[11px] font-medium border cursor-pointer ${propObj.on_table
                            ? 'bg-indigo-600 text-white border-indigo-600'
                            : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                            }`}
                        >
                          On Table
                        </button>
                      </div>
                    </div>

                    <ColorPickerRow
                      label={
                        propObj.prop_type === 'WALL_TEXT' || propObj.prop_type === 'WALL_LOGO'
                          ? '3D Sign / Letter Color'
                          : propObj.prop_type === 'FLOWER_VASE' || propObj.prop_type === 'FLOOR_PLANT'
                            ? 'Pot / Vase Color'
                            : 'Object Color'
                      }
                      value={propObj.color || '#ffffff'}
                      onChange={(c) => onUpdatePropLocal(propObj!.id, { color: c })}
                    />
                  </>
                )}

                {propObj.prop_type === 'AC_UNIT' && (
                  <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 space-y-2.5">
                    <div className="text-[11px] font-semibold text-slate-700 uppercase tracking-wide">
                      Wall-Mounted AC Settings
                    </div>
                    <div>
                      <div className="flex items-center justify-between text-[11px] font-medium text-slate-600 mb-1">
                        <span>Height from Ground</span>
                        <span>{(propObj.metadata?.elevation ?? 2.45).toFixed(2)} m</span>
                      </div>
                      <input
                        type="range"
                        min={0.5}
                        max={Math.max(3.5, layout.ceiling_height ?? 3.2)}
                        step={0.05}
                        value={propObj.metadata?.elevation ?? 2.45}
                        onChange={(e) =>
                          onUpdatePropLocal(propObj!.id, {
                            metadata: { ...(propObj!.metadata ?? {}), elevation: Number(e.target.value) },
                          })
                        }
                        className="w-full accent-indigo-600"
                      />
                    </div>
                  </div>
                )}

                {propObj.prop_type === 'CEILING_LIGHT' && (
                  <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 space-y-2.5">
                    <div className="text-[11px] font-semibold text-slate-700 uppercase tracking-wide">
                      Top Light Settings
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 mb-1">Light Colour</label>
                      <div className="grid grid-cols-2 gap-1.5">
                        <button
                          type="button"
                          onClick={() =>
                            onUpdatePropLocal(propObj!.id, {
                              color: '#fde68a',
                              metadata: { ...(propObj!.metadata ?? {}), light_tone: 'warm' },
                            })
                          }
                          className={`flex items-center justify-center gap-1.5 py-1.5 rounded-lg text-[11px] font-medium border cursor-pointer ${propObj.metadata?.light_tone === 'warm'
                            ? 'bg-amber-500 text-white border-amber-600'
                            : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                            }`}
                        >
                          <span className="w-2.5 h-2.5 rounded-full bg-amber-200 border border-amber-400" />
                          Warm (3000K)
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            onUpdatePropLocal(propObj!.id, {
                              color: '#ffffff',
                              metadata: { ...(propObj!.metadata ?? {}), light_tone: 'white' },
                            })
                          }
                          className={`flex items-center justify-center gap-1.5 py-1.5 rounded-lg text-[11px] font-medium border cursor-pointer ${(propObj.metadata?.light_tone ?? 'white') === 'white'
                            ? 'bg-indigo-600 text-white border-indigo-600'
                            : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                            }`}
                        >
                          <span className="w-2.5 h-2.5 rounded-full bg-white border border-slate-300" />
                          White (6000K)
                        </button>
                      </div>
                    </div>
                  </div>
                )}

                {(propObj.prop_type === 'WALL_TEXT' || propObj.prop_type === 'WALL_LOGO') && (
                  <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 space-y-2.5">
                    <div className="text-[11px] font-semibold text-slate-700 uppercase tracking-wide">
                      {propObj.prop_type === 'WALL_TEXT' ? '3D Wall Text Settings' : '3D Wall Logo Settings'}
                    </div>

                    {propObj.prop_type === 'WALL_TEXT' && (
                      <>
                        <div>
                          <label className="block text-[11px] font-medium text-slate-600 mb-1">Text Content</label>
                          <input
                            type="text"
                            value={propObj.metadata?.text ?? 'OFFICE'}
                            onChange={(e) =>
                              onUpdatePropLocal(propObj!.id, {
                                label: e.target.value || 'Wall Text',
                                metadata: { ...(propObj!.metadata ?? {}), text: e.target.value },
                              })
                            }
                            placeholder="Enter wall text..."
                            className="w-full bg-white border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs text-slate-900"
                          />
                        </div>

                        <div>
                          <label className="block text-[11px] font-medium text-slate-600 mb-1">Font Style</label>
                          <select
                            value={propObj.metadata?.font ?? 'sans'}
                            onChange={(e) =>
                              onUpdatePropLocal(propObj!.id, {
                                metadata: {
                                  ...(propObj!.metadata ?? {}),
                                  font: e.target.value as 'sans' | 'serif' | 'mono' | 'display' | 'italic',
                                },
                              })
                            }
                            className="w-full bg-white border border-slate-200 rounded-lg px-2 py-1.5 text-xs text-slate-900"
                          >
                            <option value="sans">Modern Sans-Serif</option>
                            <option value="display">Bold Display (Impact)</option>
                            <option value="serif">Classic Serif (Georgia)</option>
                            <option value="mono">Technical Monospace</option>
                            <option value="italic">Elegant Italic Serif</option>
                          </select>
                        </div>
                      </>
                    )}

                    {propObj.prop_type === 'WALL_LOGO' && (
                      <div className="space-y-1.5">
                        <label className="block text-[11px] font-medium text-slate-600">Upload Logo Image (PNG/SVG/JPG)</label>
                        <input
                          type="file"
                          accept="image/*"
                          onChange={(e) => {
                            const file = e.target.files?.[0];
                            if (!file) return;
                            const reader = new FileReader();
                            reader.onload = () => {
                              const img = new window.Image();
                              img.onload = () => {
                                const maxDim = 256;
                                const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
                                const canvas = document.createElement('canvas');
                                canvas.width = Math.max(1, Math.round(img.width * scale));
                                canvas.height = Math.max(1, Math.round(img.height * scale));
                                const ctx = canvas.getContext('2d');
                                if (ctx) {
                                  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
                                  const dataUrl = canvas.toDataURL('image/png');
                                  onUpdatePropLocal(propObj!.id, {
                                    metadata: { ...(propObj!.metadata ?? {}), logo_data: dataUrl },
                                  });
                                }
                              };
                              img.src = String(reader.result);
                            };
                            reader.readAsDataURL(file);
                          }}
                          className="w-full text-[11px] text-slate-600 file:mr-2 file:py-1 file:px-2.5 file:rounded-md file:border-0 file:text-[11px] file:font-medium file:bg-indigo-50 file:text-indigo-700 hover:file:bg-indigo-100 cursor-pointer"
                        />
                        {propObj.metadata?.logo_data && (
                          <div className="flex items-center justify-between gap-2 pt-1">
                            <img
                              src={propObj.metadata.logo_data}
                              alt="Wall logo preview"
                              className="h-8 max-w-[120px] object-contain rounded border border-slate-200 bg-white p-0.5"
                            />
                            <button
                              type="button"
                              onClick={() =>
                                onUpdatePropLocal(propObj!.id, {
                                  metadata: { ...(propObj!.metadata ?? {}), logo_data: '' },
                                })
                              }
                              className="text-[11px] text-rose-600 hover:underline cursor-pointer"
                            >
                              Clear
                            </button>
                          </div>
                        )}
                      </div>
                    )}

                    <div>
                      <div className="flex items-center justify-between text-[11px] font-medium text-slate-600 mb-1">
                        <span>Size (Height)</span>
                        <span>{(propObj.metadata?.font_size ?? (propObj.prop_type === 'WALL_LOGO' ? 0.6 : 0.45)).toFixed(2)} m</span>
                      </div>
                      <input
                        type="range"
                        min={0.15}
                        max={1.8}
                        step={0.05}
                        value={propObj.metadata?.font_size ?? (propObj.prop_type === 'WALL_LOGO' ? 0.6 : 0.45)}
                        onChange={(e) =>
                          onUpdatePropLocal(propObj!.id, {
                            metadata: { ...(propObj!.metadata ?? {}), font_size: Number(e.target.value) },
                          })
                        }
                        className="w-full accent-indigo-600"
                      />
                    </div>

                    <div>
                      <div className="flex items-center justify-between text-[11px] font-medium text-slate-600 mb-1">
                        <span>Projecting Thickness</span>
                        <span>{Math.round((propObj.metadata?.depth ?? 0.08) * 100)} cm</span>
                      </div>
                      <input
                        type="range"
                        min={0.02}
                        max={0.3}
                        step={0.01}
                        value={propObj.metadata?.depth ?? 0.08}
                        onChange={(e) =>
                          onUpdatePropLocal(propObj!.id, {
                            metadata: { ...(propObj!.metadata ?? {}), depth: Number(e.target.value) },
                          })
                        }
                        className="w-full accent-indigo-600"
                      />
                    </div>

                    <div>
                      <div className="flex items-center justify-between text-[11px] font-medium text-slate-600 mb-1">
                        <span>Height from Ground</span>
                        <span>{(propObj.metadata?.elevation ?? 1.8).toFixed(2)} m</span>
                      </div>
                      <input
                        type="range"
                        min={0.2}
                        max={3.5}
                        step={0.05}
                        value={propObj.metadata?.elevation ?? 1.8}
                        onChange={(e) =>
                          onUpdatePropLocal(propObj!.id, {
                            metadata: { ...(propObj!.metadata ?? {}), elevation: Number(e.target.value) },
                          })
                        }
                        className="w-full accent-indigo-600"
                      />
                    </div>
                  </div>
                )}

                {(propObj.prop_type === 'WINDOW_SINGLE' || propObj.prop_type === 'WINDOW_DOUBLE') && (
                  <div className="p-2.5 rounded-lg bg-sky-50 border border-sky-200 space-y-2.5">
                    <div className="text-[11px] font-semibold text-sky-900 uppercase tracking-wide">
                      Window Size
                    </div>
                    <p className="text-[10px] text-sky-700/80 leading-snug">
                      Drag edge handles on the canvas to change width, or set height below.
                    </p>
                    <div>
                      <div className="flex items-center justify-between text-[11px] font-medium text-slate-600 mb-1">
                        <span>Sill Height</span>
                        <span>{(propObj.metadata?.sill_height ?? 0.9).toFixed(2)} m</span>
                      </div>
                      <input
                        type="range"
                        min={0.3}
                        max={1.6}
                        step={0.05}
                        value={propObj.metadata?.sill_height ?? 0.9}
                        onChange={(e) =>
                          onUpdatePropLocal(propObj!.id, {
                            metadata: { ...(propObj!.metadata ?? {}), sill_height: Number(e.target.value) },
                          })
                        }
                        className="w-full accent-sky-600"
                      />
                    </div>
                    <div>
                      <div className="flex items-center justify-between text-[11px] font-medium text-slate-600 mb-1">
                        <span>Glass Height</span>
                        <span>{(propObj.metadata?.window_height ?? 1.2).toFixed(2)} m</span>
                      </div>
                      <input
                        type="range"
                        min={0.5}
                        max={2.4}
                        step={0.05}
                        value={propObj.metadata?.window_height ?? 1.2}
                        onChange={(e) =>
                          onUpdatePropLocal(propObj!.id, {
                            metadata: { ...(propObj!.metadata ?? {}), window_height: Number(e.target.value) },
                          })
                        }
                        className="w-full accent-sky-600"
                      />
                    </div>
                    <div className="grid grid-cols-2 gap-1.5">
                      <button
                        type="button"
                        onClick={() => onUpdatePropLocal(propObj!.id, { prop_type: 'WINDOW_SINGLE' } as any)}
                        className={`py-1.5 rounded-lg text-[11px] font-medium border cursor-pointer ${
                          propObj.prop_type === 'WINDOW_SINGLE'
                            ? 'bg-sky-600 text-white border-sky-600'
                            : 'bg-white text-slate-700 border-slate-200 hover:bg-sky-50'
                        }`}
                      >
                        Single Pane
                      </button>
                      <button
                        type="button"
                        onClick={() => onUpdatePropLocal(propObj!.id, { prop_type: 'WINDOW_DOUBLE' } as any)}
                        className={`py-1.5 rounded-lg text-[11px] font-medium border cursor-pointer ${
                          propObj.prop_type === 'WINDOW_DOUBLE'
                            ? 'bg-sky-600 text-white border-sky-600'
                            : 'bg-white text-slate-700 border-slate-200 hover:bg-sky-50'
                        }`}
                      >
                        Double Pane
                      </button>
                    </div>
                  </div>
                )}

                {propObj.prop_type.startsWith('DOOR_') && (
                  <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 space-y-2.5">
                    <div className="text-[11px] font-semibold text-slate-700 uppercase tracking-wide">
                      Door Opening Side
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 mb-1">Swing Direction</label>
                      <div className="grid grid-cols-2 gap-1.5">
                        <button
                          type="button"
                          onClick={() =>
                            onUpdatePropLocal(propObj!.id, {
                              metadata: { ...(propObj!.metadata ?? {}), door_swing: 'IN' },
                            })
                          }
                          className={`py-1.5 rounded-lg text-[11px] font-medium border cursor-pointer ${(propObj.metadata?.door_swing ?? 'IN') === 'IN'
                            ? 'bg-indigo-600 text-white border-indigo-600'
                            : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                            }`}
                        >
                          Side A (Inward)
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            onUpdatePropLocal(propObj!.id, {
                              metadata: { ...(propObj!.metadata ?? {}), door_swing: 'OUT' },
                            })
                          }
                          className={`py-1.5 rounded-lg text-[11px] font-medium border cursor-pointer ${propObj.metadata?.door_swing === 'OUT'
                            ? 'bg-indigo-600 text-white border-indigo-600'
                            : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                            }`}
                        >
                          Side B (Outward)
                        </button>
                      </div>
                    </div>
                    {!propObj.prop_type.includes('DOUBLE') && (
                      <div>
                        <label className="block text-[11px] font-medium text-slate-600 mb-1">Hinge Side</label>
                        <div className="grid grid-cols-2 gap-1.5">
                          <button
                            type="button"
                            onClick={() =>
                              onUpdatePropLocal(propObj!.id, {
                                metadata: { ...(propObj!.metadata ?? {}), door_hinge: 'LEFT' },
                              })
                            }
                            className={`py-1.5 rounded-lg text-[11px] font-medium border cursor-pointer ${(propObj.metadata?.door_hinge ?? 'LEFT') === 'LEFT'
                              ? 'bg-indigo-600 text-white border-indigo-600'
                              : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                              }`}
                          >
                            Left Hinge
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              onUpdatePropLocal(propObj!.id, {
                                metadata: { ...(propObj!.metadata ?? {}), door_hinge: 'RIGHT' },
                              })
                            }
                            className={`py-1.5 rounded-lg text-[11px] font-medium border cursor-pointer ${propObj.metadata?.door_hinge === 'RIGHT'
                              ? 'bg-indigo-600 text-white border-indigo-600'
                              : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                              }`}
                          >
                            Right Hinge
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {isGlassProp(propObj) && onUpdateGlassStyle && (
                  <GlassStyleCard
                    title="Glass Appearance"
                    value={resolveGlassStyle(`prop:${propObj.id}`, glassStyles, globalGlassStyle)}
                    onChange={(patch) => onUpdateGlassStyle(`prop:${propObj!.id}`, patch)}
                    onApplyAll={onApplyGlobalGlassStyle}
                  />
                )}

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">Angle (°)</label>
                    <input
                      type="number"
                      min={0}
                      max={359}
                      step={1}
                      value={Math.round(propObj.rotation)}
                      onChange={(e) => onUpdatePropLocal(propObj!.id, { rotation: ((Number(e.target.value) % 360) + 360) % 360 })}
                      className="w-full bg-slate-50 border border-slate-200 rounded-lg px-2 py-1.5 text-xs text-slate-900"
                    />
                  </div>
                  <div className="flex items-end">
                    <button
                      type="button"
                      onClick={() => onUpdatePropLocal(propObj!.id, { rotation: (propObj!.rotation + 90) % 360 })}
                      className="w-full flex items-center justify-center gap-1.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-xs text-slate-800 cursor-pointer"
                    >
                      <RotateCw className="w-3.5 h-3.5" /> +90°
                    </button>
                  </div>
                </div>

                {propObj.prop_type === 'VENDING_MACHINE' && (
                  <div className="rounded-xl border border-indigo-200 bg-indigo-50/50 p-3 space-y-2">
                    <div className="text-[11px] font-semibold text-indigo-900">Front Face Direction</div>
                    <p className="text-[10px] text-indigo-700/80 leading-snug">
                      Choose which way the glass display face points.
                    </p>
                    <div className="grid grid-cols-4 gap-1.5">
                      {(
                        [
                          { label: 'N', rot: 180 },
                          { label: 'E', rot: 90 },
                          { label: 'S', rot: 0 },
                          { label: 'W', rot: 270 },
                        ] as const
                      ).map((face) => {
                        const active = ((Math.round(propObj.rotation) % 360) + 360) % 360 === face.rot;
                        return (
                          <button
                            key={face.label}
                            type="button"
                            onClick={() => onUpdatePropLocal(propObj!.id, { rotation: face.rot })}
                            className={`py-1.5 rounded-lg text-xs font-bold cursor-pointer border transition ${
                              active
                                ? 'bg-indigo-600 text-white border-indigo-600 shadow-sm'
                                : 'bg-white text-slate-700 border-slate-200 hover:border-indigo-300 hover:bg-indigo-50'
                            }`}
                          >
                            {face.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {isWallProp(propObj.prop_type) && propObj.width >= 60 && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      runAction(async () => {
                        const gap = 12;
                        const halfW = Math.max(24, Math.round((propObj!.width - gap) / 2));
                        const rad = (propObj!.rotation * Math.PI) / 180;
                        const cos = Math.cos(rad);
                        const sin = Math.sin(rad);
                        const cx = propObj!.x + propObj!.width / 2;
                        const cy = propObj!.y + propObj!.height / 2;
                        const offsetDist = (halfW + gap) / 2;

                        // First piece center shifted -offsetDist along wall axis
                        const c1x = cx - offsetDist * cos;
                        const c1y = cy - offsetDist * sin;
                        // Second piece center shifted +offsetDist along wall axis
                        const c2x = cx + offsetDist * cos;
                        const c2y = cy + offsetDist * sin;

                        await officeMapService.updateProp(propObj!.id, {
                          x: Math.round(c1x - halfW / 2),
                          y: Math.round(c1y - propObj!.height / 2),
                          width: halfW,
                        });
                        await officeMapService.createProp({
                          floor: propObj!.floor,
                          prop_type: propObj!.prop_type,
                          label: `${propObj!.label || 'Wall'} (Part 2)`,
                          x: Math.round(c2x - halfW / 2),
                          y: Math.round(c2y - propObj!.height / 2),
                          width: halfW,
                          height: propObj!.height,
                          rotation: propObj!.rotation,
                          color: propObj!.color,
                          on_table: false,
                        });
                      })
                    }
                    className="w-full flex items-center justify-center gap-1.5 py-1.5 rounded-lg bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 text-xs font-medium text-indigo-700 cursor-pointer"
                  >
                    <Scissors className="w-3.5 h-3.5" /> Split / Clip Wall into 2 Pieces
                  </button>
                )}

                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    runAction(async () => {
                      await officeMapService.deleteProp(propObj!.id);
                      onClose();
                    })
                  }
                  className="w-full flex items-center justify-center gap-1.5 py-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 border border-rose-200 text-xs text-rose-700 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" /> Remove Object
                </button>
              </div>
            )}
          </div>
        )}

        {/* SEAT INSPECTOR */}
        {selected.kind === 'seat' && seatObj && tableObj && roomObj && (
          <div className="space-y-4">
            <div>
              <div className="flex items-center justify-between">
                <h3 className="text-base font-semibold text-slate-900">Seat {seatObj.seat_label}</h3>
                <span
                  className={`text-[10px] px-2 py-0.5 rounded-full font-semibold ${seatObj.current_assignment ? 'bg-indigo-100 text-indigo-700' : 'bg-slate-100 text-slate-600'
                    }`}
                >
                  {seatObj.current_assignment ? 'Occupied' : 'Vacant'}
                </span>
              </div>
              <p className="text-xs text-slate-500 mt-0.5">
                {(() => {
                  const cx = tableObj.x + tableObj.width / 2;
                  const cy = tableObj.y + tableObj.height / 2;
                  const zones = layout.rooms
                    .filter(
                      (r) =>
                        r.wall_style === 'OPEN' &&
                        cx >= r.x &&
                        cx <= r.x + r.width &&
                        cy >= r.y &&
                        cy <= r.y + r.height,
                    )
                    .sort((a, b) => a.width * a.height - b.width * b.height);
                  const zone = zones[0];
                  const roomLabel = zone?.name || roomObj.name;
                  return `${roomLabel} → ${tableObj.label}`;
                })()}
              </p>
            </div>

            {seatObj.current_assignment ? (
              <div className="p-3 rounded-xl bg-indigo-50/60 border border-indigo-200 space-y-3">
                {(() => {
                  const d = seatObj.current_assignment!.employee_detail;
                  const dir = employees.find((e) => e.id === seatObj.current_assignment!.employee);
                  const emp = { ...d, ...(dir || {}) };
                  const photo =
                    emp.profile_photo_url ||
                    `https://ui-avatars.com/api/?name=${encodeURIComponent(emp.full_name || 'Employee')}&background=4F46E5&color=fff&size=128&bold=true`;
                  return (
                    <div className="flex items-start gap-3">
                      <img
                        src={photo}
                        alt={emp.full_name}
                        className="w-14 h-14 rounded-xl object-cover border border-indigo-200 bg-white shrink-0 shadow-sm"
                        loading="lazy"
                        referrerPolicy="no-referrer"
                      />
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="text-sm font-semibold text-slate-900 truncate">{emp.full_name}</div>
                        <div className="text-[11px] text-indigo-700 font-medium truncate">
                          {emp.designation || '—'}
                        </div>
                        <div className="grid grid-cols-[auto_1fr] gap-x-2 gap-y-0.5 text-[10px] pt-0.5">
                          {emp.employee_code && (
                            <>
                              <span className="text-slate-500">Code</span>
                              <span className="text-slate-800 font-mono truncate">{emp.employee_code}</span>
                            </>
                          )}
                          {emp.department_name && (
                            <>
                              <span className="text-slate-500">Dept</span>
                              <span className="text-slate-800 truncate">{emp.department_name}</span>
                            </>
                          )}
                          {emp.branch_name && (
                            <>
                              <span className="text-slate-500">Branch</span>
                              <span className="text-slate-800 truncate">{emp.branch_name}</span>
                            </>
                          )}
                          {emp.email && (
                            <>
                              <span className="text-slate-500">Email</span>
                              <span className="text-slate-800 truncate">{emp.email}</span>
                            </>
                          )}
                          {emp.gender && (
                            <>
                              <span className="text-slate-500">Gender</span>
                              <span className="text-slate-800 truncate">{emp.gender}</span>
                            </>
                          )}
                          {emp.role && (
                            <>
                              <span className="text-slate-500">Role</span>
                              <span className="text-slate-800 truncate">{emp.role.replace(/_/g, ' ')}</span>
                            </>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })()}
                {perms.can_manage_seating && (
                  <div className="space-y-2 pt-1">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        if (window.confirm(`Unassign ${seatObj!.current_assignment!.employee_detail.full_name} from ${seatObj!.seat_label}?`)) {
                          runAction(async () => {
                            await officeMapService.unassignSeat(seatObj!.id, 'Manual unassign');
                          });
                        }
                      }}
                      className="w-full flex items-center justify-center gap-1.5 py-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 border border-rose-200 text-xs text-rose-700 cursor-pointer"
                    >
                      <UserMinus className="w-3.5 h-3.5" /> Unassign Employee
                    </button>

                    <div className="pt-2 border-t border-indigo-200/70 space-y-1.5">
                      <label className="block text-[11px] font-medium text-slate-700">
                        Switch / Swap Employee
                      </label>
                      <select
                        value={selectedEmployeeId}
                        onChange={(e) => setSelectedEmployeeId(e.target.value)}
                        className="w-full bg-white border border-slate-200 rounded-lg px-2 py-1.5 text-xs text-slate-900"
                      >
                        <option value="">Select employee to switch/swap...</option>
                        {employees
                          .filter((e) => e.id !== seatObj!.current_assignment!.employee)
                          .map((e) => (
                            <option key={e.id} value={e.id}>
                              {e.full_name} ({e.current_seat ? `Swap from ${e.current_seat.table_label} ${e.current_seat.seat_label}` : 'Unseated'})
                            </option>
                          ))}
                      </select>
                      <button
                        type="button"
                        disabled={!selectedEmployeeId || busy}
                        onClick={() =>
                          runAction(async () => {
                            await officeMapService.placeOrSwapEmployee(Number(selectedEmployeeId), seatObj!.id, 'Switch/Swap via Inspector');
                            setSelectedEmployeeId('');
                          })
                        }
                        className="w-full py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-xs font-medium text-white cursor-pointer"
                      >
                        Switch / Swap Seat
                      </button>
                    </div>
                  </div>
                )}
              </div>
            ) : (
              perms.can_manage_seating && (
                <div className="space-y-2 pt-2 border-t border-slate-200">
                  <label className="block text-xs font-medium text-slate-700">Assign Employee to Seat</label>
                  <select
                    value={selectedEmployeeId}
                    onChange={(e) => setSelectedEmployeeId(e.target.value)}
                    className="w-full bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs text-slate-900"
                  >
                    <option value="">Select employee...</option>
                    {employees.map((emp) => (
                      <option key={emp.id} value={emp.id}>
                        {emp.full_name} {emp.current_seat ? `(Seated @ ${emp.current_seat.seat_label})` : '(Unseated)'}
                      </option>
                    ))}
                  </select>

                  {(() => {
                    const chosen = employees.find((e) => String(e.id) === selectedEmployeeId);
                    if (!chosen) return null;
                    return chosen.current_seat ? (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          runAction(async () => {
                            await officeMapService.moveEmployee(chosen.id, seatObj!.id, 'Moved via map inspector');
                          })
                        }
                        className="w-full flex items-center justify-center gap-1.5 py-2 rounded-lg bg-amber-600 hover:bg-amber-700 text-xs font-medium text-white cursor-pointer"
                      >
                        <ArrowRightLeft className="w-3.5 h-3.5" /> Move from {chosen.current_seat.seat_label}
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          runAction(async () => {
                            await officeMapService.assignEmployee(chosen.id, seatObj!.id, 'Assigned via map inspector');
                          })
                        }
                        className="w-full flex items-center justify-center gap-1.5 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-xs font-medium text-white cursor-pointer"
                      >
                        <UserPlus className="w-3.5 h-3.5" /> Assign Employee
                      </button>
                    );
                  })()}
                </div>
              )
            )}

            {/* Assets at seat + assets assigned to the seated employee */}
            {(() => {
              const empId = seatObj.current_assignment?.employee ?? null;
              const seatMappedIds = new Set(seatObj.assets.map((loc) => loc.asset));
              const employeeAssets = empId
                ? assets.filter((a) => a.assigned_to === empId && !seatMappedIds.has(a.id))
                : [];
              const totalCount = seatObj.assets.length + employeeAssets.length;
              const alreadyListed = new Set<number>([
                ...seatMappedIds,
                ...employeeAssets.map((a) => a.id),
              ]);

              return (
                <div className="space-y-2 pt-3 border-t border-slate-200">
                  <div className="text-xs font-medium text-slate-700 flex items-center gap-1.5">
                    <Laptop className="w-3.5 h-3.5 text-emerald-600" /> Assigned Assets ({totalCount})
                  </div>

                  {totalCount === 0 && (
                    <div className="text-[11px] text-slate-500 bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-2">
                      No assets mapped to this seat
                      {empId ? ' or assigned to this employee' : ''}.
                    </div>
                  )}

                  {seatObj.assets.map((loc) => {
                    const d = loc.asset_detail;
                    const dir = assets.find((a) => a.id === loc.asset);
                    return (
                      <button
                        key={`seat-asset-${loc.id}`}
                        type="button"
                        onClick={() => onSelect({ kind: 'asset', id: loc.asset })}
                        className="w-full text-left p-2.5 rounded-lg bg-emerald-50/70 border border-emerald-200 hover:border-emerald-300 space-y-1.5 cursor-pointer"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="text-[10px] font-mono font-semibold text-emerald-700 truncate">
                              {d.asset_id}
                            </div>
                            <div className="text-xs font-medium text-slate-900 truncate">{d.name}</div>
                          </div>
                          <span className="shrink-0 text-[9px] font-semibold uppercase tracking-wide px-1.5 py-0.5 rounded-full bg-emerald-100 text-emerald-800">
                            At seat
                          </span>
                        </div>
                        <div className="grid grid-cols-2 gap-x-2 gap-y-0.5 text-[10px]">
                          <span className="text-slate-500">Type</span>
                          <span className="text-slate-800 truncate">{d.segment_name || '—'}</span>
                          <span className="text-slate-500">Brand / Model</span>
                          <span className="text-slate-800 truncate">
                            {[d.brand, d.model_number].filter(Boolean).join(' ') || '—'}
                          </span>
                          {(d.serial_number || dir?.serial_number) && (
                            <>
                              <span className="text-slate-500">Serial</span>
                              <span className="font-mono text-slate-800 truncate">
                                {d.serial_number || dir?.serial_number}
                              </span>
                            </>
                          )}
                          <span className="text-slate-500">Status</span>
                          <span className="text-slate-800 font-medium">{d.status}</span>
                        </div>
                        {perms.can_manage_assets && (
                          <div
                            className="pt-1 border-t border-emerald-200/80 flex justify-end"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() =>
                                runAction(async () => {
                                  await officeMapService.unplaceAsset(loc.asset);
                                })
                              }
                              className="text-[10px] text-rose-600 hover:text-rose-700 font-medium cursor-pointer"
                            >
                              Unplace
                            </button>
                          </div>
                        )}
                      </button>
                    );
                  })}

                  {employeeAssets.map((a) => (
                    <button
                      key={`emp-asset-${a.id}`}
                      type="button"
                      onClick={() => onSelect({ kind: 'asset', id: a.id })}
                      className="w-full text-left p-2.5 rounded-lg bg-indigo-50/70 border border-indigo-200 hover:border-indigo-300 space-y-1.5 cursor-pointer"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-[10px] font-mono font-semibold text-indigo-700 truncate">
                            {a.asset_id}
                          </div>
                          <div className="text-xs font-medium text-slate-900 truncate">{a.name}</div>
                        </div>
                        <span className="shrink-0 text-[9px] font-semibold uppercase tracking-wide px-1.5 py-0.5 rounded-full bg-indigo-100 text-indigo-800">
                          Assigned
                        </span>
                      </div>
                      <div className="grid grid-cols-2 gap-x-2 gap-y-0.5 text-[10px]">
                        <span className="text-slate-500">Type</span>
                        <span className="text-slate-800 truncate">{a.segment_name || '—'}</span>
                        <span className="text-slate-500">Brand / Model</span>
                        <span className="text-slate-800 truncate">
                          {[a.brand, a.model_number].filter(Boolean).join(' ') || '—'}
                        </span>
                        {a.serial_number && (
                          <>
                            <span className="text-slate-500">Serial</span>
                            <span className="font-mono text-slate-800 truncate">{a.serial_number}</span>
                          </>
                        )}
                        <span className="text-slate-500">Status</span>
                        <span className="text-slate-800 font-medium">{a.status}</span>
                        <span className="text-slate-500">Map</span>
                        <span className={a.mapped_location ? 'text-emerald-700' : 'text-amber-600'}>
                          {a.mapped_location
                            ? [a.mapped_location.table_label, a.mapped_location.seat_label]
                                .filter(Boolean)
                                .join(' · ') || 'Mapped'
                            : 'Not placed on map'}
                        </span>
                      </div>
                    </button>
                  ))}

                  {perms.can_manage_assets && (
                    <div className="flex gap-1.5">
                      <select
                        value={selectedAssetId}
                        onChange={(e) => setSelectedAssetId(e.target.value)}
                        className="flex-1 min-w-0 bg-slate-50 border border-slate-200 rounded-lg px-2 py-1.5 text-xs text-slate-900"
                      >
                        <option value="">Place asset at seat...</option>
                        {assets
                          .filter((a) => !alreadyListed.has(a.id))
                          .map((a) => (
                            <option key={a.id} value={a.id}>
                              {a.asset_id} — {a.name}
                            </option>
                          ))}
                      </select>
                      <button
                        type="button"
                        disabled={!selectedAssetId || busy}
                        onClick={() =>
                          runAction(async () => {
                            await officeMapService.placeAsset(Number(selectedAssetId), 'SEAT', seatObj!.id);
                          })
                        }
                        className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-xs text-white cursor-pointer shrink-0"
                      >
                        Place
                      </button>
                    </div>
                  )}
                </div>
              );
            })()}

            {canEdit && (
              <div className="pt-2 border-t border-slate-200 space-y-3">
                <div className="text-[11px] font-semibold text-slate-700 uppercase tracking-wide">
                  Chair Placement
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">Offset X (m)</label>
                    <input
                      type="number"
                      step={0.05}
                      value={pxToM(seatObj.rel_x)}
                      onChange={(e) => onUpdateSeatLocal(seatObj!.id, { rel_x: mToPx(Number(e.target.value)) })}
                      className="w-full bg-slate-50 border border-slate-200 rounded-lg px-2 py-1.5 text-xs text-slate-900"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">Offset Y (m)</label>
                    <input
                      type="number"
                      step={0.05}
                      value={pxToM(seatObj.rel_y)}
                      onChange={(e) => onUpdateSeatLocal(seatObj!.id, { rel_y: mToPx(Number(e.target.value)) })}
                      className="w-full bg-slate-50 border border-slate-200 rounded-lg px-2 py-1.5 text-xs text-slate-900"
                    />
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">Angle (°)</label>
                    <input
                      type="number"
                      min={0}
                      max={359}
                      step={1}
                      value={Math.round(seatObj.rotation)}
                      onChange={(e) =>
                        onUpdateSeatLocal(seatObj!.id, { rotation: ((Number(e.target.value) % 360) + 360) % 360 })
                      }
                      className="w-full bg-slate-50 border border-slate-200 rounded-lg px-2 py-1.5 text-xs text-slate-900"
                    />
                  </div>
                  <div className="flex items-end">
                    <button
                      type="button"
                      onClick={() => onUpdateSeatLocal(seatObj!.id, { rotation: (seatObj!.rotation + 90) % 360 })}
                      className="w-full flex items-center justify-center gap-1.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-xs text-slate-800 cursor-pointer"
                    >
                      <RotateCw className="w-3.5 h-3.5" /> +90°
                    </button>
                  </div>
                </div>
                <ColorPickerRow
                  label="Chair Color"
                  value={seatObj.color || '#1e293b'}
                  onChange={(c) => onUpdateSeatLocal(seatObj!.id, { color: c })}
                />
              </div>
            )}

            {canEdit && !seatObj.current_assignment && (
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  runAction(async () => {
                    await officeMapService.deleteSeat(seatObj!.id);
                    onClose();
                  })
                }
                className="w-full flex items-center justify-center gap-1.5 py-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 border border-rose-200 text-xs text-rose-700 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" /> Remove Vacant Seat
              </button>
            )}

            {seatHistory.length > 0 && (
              <div className="pt-3 border-t border-slate-200 space-y-1.5">
                <div className="text-[11px] font-medium text-slate-500 flex items-center gap-1">
                  <History className="w-3 h-3" /> Assignment History
                </div>
                {seatHistory.slice(0, 5).map((h) => (
                  <div key={h.id} className="text-[11px] text-slate-600 bg-slate-50 px-2.5 py-1.5 rounded border border-slate-200">
                    <span className="text-slate-900 font-medium">{h.employee_detail.full_name}</span>
                    <span className="text-slate-500"> · {h.is_active ? 'Active' : 'Ended'}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* ASSET INSPECTOR */}
        {selected.kind === 'asset' && assetObj && (
          <div className="space-y-3">
            <div>
              <span className="text-[10px] font-mono text-indigo-600 font-semibold">{assetObj.asset_id}</span>
              <h3 className="text-base font-semibold text-slate-900">{assetObj.name}</h3>
              <p className="text-xs text-slate-500">
                {assetObj.segment_name} · {assetObj.brand} {assetObj.model_number}
              </p>
            </div>

            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-2 text-xs">
              <div className="flex justify-between">
                <span className="text-slate-500">Status</span>
                <span className="font-medium text-slate-900">{assetObj.status}</span>
              </div>
              {assetObj.serial_number && (
                <div className="flex justify-between">
                  <span className="text-slate-500">Serial No.</span>
                  <span className="font-mono text-slate-800">{assetObj.serial_number}</span>
                </div>
              )}
              <div className="flex justify-between">
                <span className="text-slate-500">Assigned To</span>
                <span className="text-slate-800">{assetObj.assigned_to_name || 'Unassigned'}</span>
              </div>
              <div className="pt-1 border-t border-slate-200">
                <span className="text-slate-500 block mb-0.5">Physical Location</span>
                <span className={assetObj.mapped_location ? 'text-emerald-700 font-medium' : 'text-amber-600 font-medium'}>
                  {assetObj.mapped_location
                    ? [
                      assetObj.mapped_location.floor_name,
                      assetObj.mapped_location.room_name,
                      assetObj.mapped_location.table_label,
                      assetObj.mapped_location.seat_label,
                    ]
                      .filter(Boolean)
                      .join(' → ')
                    : 'Location not mapped'}
                </span>
              </div>
            </div>

            {perms.can_manage_assets && assetObj.mapped_location && (
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  runAction(async () => {
                    await officeMapService.unplaceAsset(assetObj!.id);
                  })
                }
                className="w-full py-2 rounded-lg bg-rose-50 hover:bg-rose-100 border border-rose-200 text-xs text-rose-700 cursor-pointer"
              >
                Unplace from Map
              </button>
            )}
          </div>
        )}
      </div>
    </aside>
  );
};
