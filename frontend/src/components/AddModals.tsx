import React, { useEffect, useState } from 'react';
import { X, Building2, Plus, Trash2 } from 'lucide-react';
import type { OfficeFloor, OfficeRoom, OfficeTable } from '../types/officeMap';
import { FLOOR_LEVEL_OPTIONS, floorLevelLabel } from '../utils/floorLevels';
import { mToPx, pxToM, formatM } from '../utils/units';
import { officeMapService } from '../services/officeMap.service';

interface ModalWrapperProps {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
}

const ModalWrapper: React.FC<ModalWrapperProps> = ({ title, onClose, children }) => {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 backdrop-blur-xs p-4">
      <div className="w-full max-w-md bg-white border border-slate-200 rounded-2xl shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-200">
          <h3 className="text-sm font-semibold text-slate-900">{title}</h3>
          <button type="button" onClick={onClose} aria-label="Close modal" className="text-slate-400 hover:text-slate-700 cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="p-5">{children}</div>
      </div>
    </div>
  );
};

export const AddRoomModal: React.FC<{
  floorId: number;
  onClose: () => void;
  onCreate: (payload: { floor: number; name: string; code: string; room_type: OfficeRoom['room_type']; width: number; height: number }) => Promise<void>;
}> = ({ floorId, onClose, onCreate }) => {
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [roomType, setRoomType] = useState<OfficeRoom['room_type']>('WORK_AREA');
  const [widthM, setWidthM] = useState(9.6);
  const [heightM, setHeightM] = useState(6.8);
  const [saving, setSaving] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await onCreate({ floor: floorId, name, code, room_type: roomType, width: mToPx(widthM), height: mToPx(heightM) });
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <ModalWrapper title="Add Room / Zone" onClose={onClose}>
      <form onSubmit={submit} className="space-y-3.5">
        <div>
          <label className="block text-xs font-medium text-slate-700 mb-1">Room Name</label>
          <input
            autoFocus
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. Product Pod B"
            className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-sm text-slate-900"
          />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Code</label>
            <input
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder="RM-02"
              className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-sm text-slate-900"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Room Type</label>
            <select
              value={roomType}
              onChange={(e) => setRoomType(e.target.value as OfficeRoom['room_type'])}
              className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-sm text-slate-900"
            >
              <option value="WORK_AREA">Work Area</option>
              <option value="MEETING">Meeting Room</option>
              <option value="CABIN">Private Cabin</option>
              <option value="SERVER">Server / IT Room</option>
              <option value="LOUNGE">Lounge / Pantry</option>
            </select>
          </div>
        </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Width (m)</label>
              <input
                type="number"
                min={1}
                step={0.5}
                value={widthM}
                onChange={(e) => setWidthM(Number(e.target.value))}
                className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-sm text-slate-900"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Length (m)</label>
              <input
                type="number"
                min={1}
                step={0.5}
                value={heightM}
                onChange={(e) => setHeightM(Number(e.target.value))}
                className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-sm text-slate-900"
              />
            </div>
          </div>
        <div className="flex justify-end gap-2 pt-2">
          <button type="button" onClick={onClose} className="px-3 py-1.5 text-xs rounded-lg bg-slate-100 text-slate-700 cursor-pointer">
            Cancel
          </button>
          <button type="submit" disabled={saving} className="px-4 py-1.5 text-xs rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white font-medium cursor-pointer">
            {saving ? 'Creating...' : 'Create Room'}
          </button>
        </div>
      </form>
    </ModalWrapper>
  );
};

export const AddTableModal: React.FC<{
  roomId: number;
  defaultX?: number;
  defaultY?: number;
  onClose: () => void;
  onCreate: (payload: {
    room: number;
    label: string;
    table_type: OfficeTable['table_type'];
    x: number;
    y: number;
    width: number;
    height: number;
    top_seats: number;
    bottom_seats: number;
    left_seats: number;
    right_seats: number;
  }) => Promise<void>;
}> = ({ roomId, defaultX = 100, defaultY = 100, onClose, onCreate }) => {
  const [label, setLabel] = useState('DESK-NEW');
  const [tableType, setTableType] = useState<OfficeTable['table_type']>('DOUBLE');
  const [topSeats, setTopSeats] = useState(2);
  const [bottomSeats, setBottomSeats] = useState(2);
  const [leftSeats, setLeftSeats] = useState(0);
  const [rightSeats, setRightSeats] = useState(0);
  const [saving, setSaving] = useState(false);

  const applyPreset = (type: OfficeTable['table_type']) => {
    setTableType(type);
    if (type === 'SINGLE') {
      setTopSeats(1);
      setBottomSeats(0);
      setLeftSeats(0);
      setRightSeats(0);
    } else if (type === 'DOUBLE') {
      setTopSeats(2);
      setBottomSeats(2);
      setLeftSeats(0);
      setRightSeats(0);
    } else if (type === 'BENCH') {
      setTopSeats(4);
      setBottomSeats(0);
      setLeftSeats(0);
      setRightSeats(0);
    } else if (type === 'ROUND') {
      setTopSeats(2);
      setBottomSeats(2);
      setLeftSeats(1);
      setRightSeats(1);
    } else if (type === 'SEAT_ONLY') {
      setTopSeats(1);
      setBottomSeats(0);
      setLeftSeats(0);
      setRightSeats(0);
    }
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await onCreate({
        room: roomId,
        label,
        table_type: tableType,
        x: defaultX,
        y: defaultY,
        width: tableType === 'SEAT_ONLY' ? 40 : tableType === 'BENCH' ? 300 : tableType === 'ROUND' ? 160 : 220,
        height: tableType === 'SEAT_ONLY' ? 40 : tableType === 'SINGLE' ? 75 : tableType === 'ROUND' ? 110 : 90,
        top_seats: topSeats,
        bottom_seats: bottomSeats,
        left_seats: leftSeats,
        right_seats: rightSeats,
      });
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <ModalWrapper title="Add Desk / Table" onClose={onClose}>
      <form onSubmit={submit} className="space-y-3.5">
        <div>
          <label className="block text-xs font-medium text-slate-700 mb-1">Table Label / Code</label>
          <input
            autoFocus
            required
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-sm text-slate-900"
          />
        </div>
        <div>
          <label className="block text-xs font-medium text-slate-700 mb-1">Desk Configuration</label>
          <select
            value={tableType}
            onChange={(e) => applyPreset(e.target.value as OfficeTable['table_type'])}
            className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-sm text-slate-900"
          >
            <option value="DOUBLE">Double-Sided Desk (e.g. 2+2)</option>
            <option value="SINGLE">Single-Sided Desk</option>
            <option value="BENCH">Long Shared Bench Desk</option>
            <option value="ROUND">Round Meeting Table</option>
            <option value="L_SHAPED">L-Shaped Workstation</option>
            <option value="SEAT_ONLY">Standalone Seat (no desk · non-asset)</option>
          </select>
        </div>
        <div className="grid grid-cols-4 gap-2">
          <div>
            <label className="block text-[11px] text-slate-600 mb-1">Top</label>
            <input type="number" min={0} max={10} value={topSeats} onChange={(e) => setTopSeats(Number(e.target.value))} className="w-full bg-white border border-slate-300 rounded-lg px-2 py-1.5 text-sm text-slate-900" />
          </div>
          <div>
            <label className="block text-[11px] text-slate-600 mb-1">Bottom</label>
            <input type="number" min={0} max={10} value={bottomSeats} onChange={(e) => setBottomSeats(Number(e.target.value))} className="w-full bg-white border border-slate-300 rounded-lg px-2 py-1.5 text-sm text-slate-900" />
          </div>
          <div>
            <label className="block text-[11px] text-slate-600 mb-1">Left</label>
            <input type="number" min={0} max={6} value={leftSeats} onChange={(e) => setLeftSeats(Number(e.target.value))} className="w-full bg-white border border-slate-300 rounded-lg px-2 py-1.5 text-sm text-slate-900" />
          </div>
          <div>
            <label className="block text-[11px] text-slate-600 mb-1">Right</label>
            <input type="number" min={0} max={6} value={rightSeats} onChange={(e) => setRightSeats(Number(e.target.value))} className="w-full bg-white border border-slate-300 rounded-lg px-2 py-1.5 text-sm text-slate-900" />
          </div>
        </div>
        <div className="flex justify-end gap-2 pt-2">
          <button type="button" onClick={onClose} className="px-3 py-1.5 text-xs rounded-lg bg-slate-100 text-slate-700 cursor-pointer">
            Cancel
          </button>
          <button type="submit" disabled={saving} className="px-4 py-1.5 text-xs rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white font-medium cursor-pointer">
            {saving ? 'Adding...' : 'Add Table'}
          </button>
        </div>
      </form>
    </ModalWrapper>
  );
};

export const FloorManagerModal: React.FC<{
  floors: OfficeFloor[];
  activeFloorId: number | null;
  onSelectFloor: (floorId: number) => void;
  onRefresh: () => Promise<void>;
  onClose: () => void;
}> = ({ floors, activeFloorId, onSelectFloor, onRefresh, onClose }) => {
  const [branches, setBranches] = useState<Array<{ id: number; company: number; name: string; address: string }>>([]);
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [locationText, setLocationText] = useState('');
  const [floorEdits, setFloorEdits] = useState<
    Record<
      number,
      { branch_name: string; name: string; widthM: number; lengthM: number; heightM: number; level_number: number }
    >
  >({});
  const [levelNumber, setLevelNumber] = useState(1);
  const [widthM, setWidthM] = useState(30);
  const [heightM, setHeightM] = useState(18);
  const [ceilingM, setCeilingM] = useState(3.2);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    officeMapService.getBranches().then((list) => {
      setBranches(list);
      if (list[0]) setLocationText(list[0].name);
    });
  }, []);

  useEffect(() => {
    const map: Record<
      number,
      { branch_name: string; name: string; widthM: number; lengthM: number; heightM: number; level_number: number }
    > = {};
    floors.forEach((f) => {
      map[f.id] = {
        branch_name: f.branch_name || '',
        name: f.name,
        widthM: pxToM(f.width),
        lengthM: pxToM(f.height),
        heightM: f.ceiling_height ?? 3.2,
        level_number: f.level_number ?? 1,
      };
    });
    setFloorEdits(map);
  }, [floors]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!locationText.trim()) return;
    setError('');
    setSaving(true);
    try {
      const created = await officeMapService.createFloor({
        branch_name: locationText.trim(),
        name,
        code,
        level_number: levelNumber,
        sort_order: levelNumber + 100,
        width: mToPx(widthM),
        height: mToPx(heightM),
        ceiling_height: ceilingM,
      });
      setName('');
      setCode('');
      await onRefresh();
      const updatedBranches = await officeMapService.getBranches();
      setBranches(updatedBranches);
      onSelectFloor(created.id);
    } catch {
      setError('Failed to create floor.');
    } finally {
      setSaving(false);
    }
  };

  const handleFloorUpdate = async (floorId: number) => {
    const edit = floorEdits[floorId];
    if (!edit || !edit.branch_name.trim()) return;
    setError('');
    try {
      await officeMapService.updateFloor(floorId, {
        branch_name: edit.branch_name.trim(),
        name: edit.name.trim() || undefined,
        width: Math.max(100, mToPx(edit.widthM)),
        height: Math.max(100, mToPx(edit.lengthM)),
        ceiling_height: Math.max(2.0, edit.heightM),
        level_number: edit.level_number,
        sort_order: edit.level_number + 100,
      });
      const updatedBranches = await officeMapService.getBranches();
      setBranches(updatedBranches);
      await onRefresh();
    } catch {
      setError('Failed to update floor details.');
    }
  };

  const handleDelete = async (floor: OfficeFloor) => {
    setError('');
    const needsForce = floor.room_count > 0;
    if (
      needsForce &&
      !window.confirm(`"${floor.name}" has ${floor.room_count} active room(s). Archive this floor?`)
    ) {
      return;
    }
    try {
      await officeMapService.deleteFloor(floor.id, needsForce);
      await onRefresh();
    } catch (err: unknown) {
      const msg = (err as { response?: { data?: { detail?: string } } })?.response?.data?.detail || 'Cannot delete floor.';
      setError(msg);
    }
  };

  return (
    <ModalWrapper title="Manage Floors & Locations" onClose={onClose}>
      <datalist id="branch-location-suggestions">
        {branches.map((b) => (
          <option key={b.id} value={b.name} />
        ))}
      </datalist>
      <div className="space-y-4 max-h-[75vh] overflow-y-auto pr-1">
        {error && (
          <div className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2">{error}</div>
        )}

        <div className="space-y-2">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Existing Floors</div>
          {floors.map((f) => (
            <div
              key={f.id}
              className={`p-2.5 rounded-xl border space-y-2 ${
                f.id === activeFloorId ? 'bg-indigo-50/50 border-indigo-300' : 'bg-slate-50 border-slate-200'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => {
                    onSelectFloor(f.id);
                    onClose();
                  }}
                  className="text-left min-w-0 cursor-pointer"
                >
                  <div className="text-xs font-semibold text-slate-900 truncate">{f.name}</div>
                  <div className="text-[10px] text-slate-500">
                    {floorLevelLabel(f.level_number)} · {formatM(f.width)} × {formatM(f.height)} · {f.room_count} rooms
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => handleDelete(f)}
                  title="Archive floor"
                  className="p-1.5 rounded-lg text-rose-600 hover:bg-rose-100 cursor-pointer shrink-0"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
              <div>
                <label className="block text-[10px] text-slate-500 mb-0.5">Building stack position</label>
                <select
                  value={floorEdits[f.id]?.level_number ?? f.level_number}
                  onChange={(e) =>
                    setFloorEdits((prev) => ({
                      ...prev,
                      [f.id]: { ...prev[f.id], level_number: Number(e.target.value) },
                    }))
                  }
                  className="w-full bg-white border border-slate-200 rounded-lg px-2 py-1 text-[11px] text-slate-800"
                >
                  {!FLOOR_LEVEL_OPTIONS.some(
                    (o) => o.value === (floorEdits[f.id]?.level_number ?? f.level_number),
                  ) && (
                    <option value={floorEdits[f.id]?.level_number ?? f.level_number}>
                      Level {floorEdits[f.id]?.level_number ?? f.level_number}
                    </option>
                  )}
                  {FLOOR_LEVEL_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-3 gap-1.5">
                <div>
                  <label className="block text-[10px] text-slate-500 mb-0.5">Width (m)</label>
                  <input
                    type="number"
                    min={2}
                    step={0.5}
                    value={floorEdits[f.id]?.widthM ?? pxToM(f.width)}
                    onChange={(e) =>
                      setFloorEdits((prev) => ({
                        ...prev,
                        [f.id]: { ...prev[f.id], widthM: Number(e.target.value) },
                      }))
                    }
                    className="w-full bg-white border border-slate-200 rounded-lg px-2 py-1 text-[11px] text-slate-800"
                  />
                </div>
                <div>
                  <label className="block text-[10px] text-slate-500 mb-0.5">Length (m)</label>
                  <input
                    type="number"
                    min={2}
                    step={0.5}
                    value={floorEdits[f.id]?.lengthM ?? pxToM(f.height)}
                    onChange={(e) =>
                      setFloorEdits((prev) => ({
                        ...prev,
                        [f.id]: { ...prev[f.id], lengthM: Number(e.target.value) },
                      }))
                    }
                    className="w-full bg-white border border-slate-200 rounded-lg px-2 py-1 text-[11px] text-slate-800"
                  />
                </div>
                <div>
                  <label className="block text-[10px] text-slate-500 mb-0.5">Height (m)</label>
                  <input
                    type="number"
                    min={2}
                    step={0.1}
                    value={floorEdits[f.id]?.heightM ?? (f.ceiling_height ?? 3.2)}
                    onChange={(e) =>
                      setFloorEdits((prev) => ({
                        ...prev,
                        [f.id]: { ...prev[f.id], heightM: Number(e.target.value) },
                      }))
                    }
                    className="w-full bg-white border border-slate-200 rounded-lg px-2 py-1 text-[11px] text-slate-800"
                  />
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                <Building2 className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                <input
                  list="branch-location-suggestions"
                  value={floorEdits[f.id]?.branch_name ?? ''}
                  onChange={(e) =>
                    setFloorEdits((prev) => ({
                      ...prev,
                      [f.id]: { ...prev[f.id], branch_name: e.target.value },
                    }))
                  }
                  placeholder="Type location name..."
                  className="flex-1 min-w-0 bg-white border border-slate-200 rounded-lg px-2 py-1 text-[11px] text-slate-800"
                />
                <button
                  type="button"
                  onClick={() => handleFloorUpdate(f.id)}
                  className="px-2.5 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-[11px] font-medium text-white cursor-pointer shrink-0"
                >
                  Update
                </button>
              </div>
            </div>
          ))}
        </div>

        <form onSubmit={handleCreate} className="pt-3 border-t border-slate-200 space-y-2.5">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 flex items-center gap-1">
            <Plus className="w-3.5 h-3.5 text-indigo-600" /> Add New Floor
          </div>
          <div>
            <label className="block text-[11px] text-slate-600 mb-1">Location / Branch (type manually or pick)</label>
            <input
              required
              list="branch-location-suggestions"
              value={locationText}
              onChange={(e) => setLocationText(e.target.value)}
              placeholder="e.g. Bengaluru HQ, Calicut Hub..."
              className="w-full bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs text-slate-900"
            />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="block text-[11px] text-slate-600 mb-1">Floor Name</label>
              <input
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Floor 3 — Sales"
                className="w-full bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs text-slate-900"
              />
            </div>
            <div>
              <label className="block text-[11px] text-slate-600 mb-1">Building stack position</label>
              <select
                value={levelNumber}
                onChange={(e) => setLevelNumber(Number(e.target.value))}
                className="w-full bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs text-slate-900"
              >
                {FLOOR_LEVEL_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div className="grid grid-cols-3 gap-2">
            <div>
              <label className="block text-[11px] text-slate-600 mb-1">Width (m)</label>
              <input
                type="number"
                min={2}
                step={0.5}
                value={widthM}
                onChange={(e) => setWidthM(Number(e.target.value))}
                className="w-full bg-white border border-slate-300 rounded-lg px-2 py-1.5 text-xs text-slate-900"
              />
            </div>
            <div>
              <label className="block text-[11px] text-slate-600 mb-1">Length (m)</label>
              <input
                type="number"
                min={2}
                step={0.5}
                value={heightM}
                onChange={(e) => setHeightM(Number(e.target.value))}
                className="w-full bg-white border border-slate-300 rounded-lg px-2 py-1.5 text-xs text-slate-900"
              />
            </div>
            <div>
              <label className="block text-[11px] text-slate-600 mb-1">Height (m)</label>
              <input
                type="number"
                min={2}
                step={0.1}
                value={ceilingM}
                onChange={(e) => setCeilingM(Number(e.target.value))}
                className="w-full bg-white border border-slate-300 rounded-lg px-2 py-1.5 text-xs text-slate-900"
              />
            </div>
          </div>
          <button
            type="submit"
            disabled={saving}
            className="w-full py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-xs font-medium text-white cursor-pointer"
          >
            {saving ? 'Creating...' : 'Create Floor'}
          </button>
        </form>
      </div>
    </ModalWrapper>
  );
};
