import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  MapPin,
  Save,
  Undo2,
  Redo2,
  Plus,
  LogOut,
  Edit3,
  Eye,
  AlertTriangle,
  CheckCircle2,
  Loader2,
  Layers,
  Box,
  Map,
  Building2,
  PanelLeft,
  PanelRight,
  RotateCcw,
} from 'lucide-react';
import { authStorage, officeMapService, UNAUTHORIZED_EVENT } from './services/officeMap.service';
import { isWallProp } from './utils/wallCutouts';
import {
  DEFAULT_GLASS_STYLE,
  isGlassProp,
  isGlassRoom,
  type GlassStyleConfig,
} from './utils/glassStyle';
import type {
  AuthUser,
  OfficeFloor,
  OfficeFloorLayout,
  OfficeRoom,
  OfficeTable,
  OfficeSeat,
  OfficeProp,
  SelectedEntity,
  EmployeeBrief,
  AssetDirectoryItem,
} from './types/officeMap';
import { LoginPanel } from './components/LoginPanel';
import { FloorCanvas, type MultiSelectItem } from './components/FloorCanvas';
import { FloorCanvas3D } from './components/FloorCanvas3D';
import { DirectorySidebar, type PaletteDragItem } from './components/DirectorySidebar';
import { GlobalSearchBar } from './components/GlobalSearchBar';
import { InspectorPanel } from './components/InspectorPanel';
import { AddRoomModal, AddTableModal, FloorManagerModal } from './components/AddModals';

type SaveStatus = 'saved' | 'unsaved' | 'saving' | 'error' | 'conflict';

export function App() {
  const [user, setUser] = useState<AuthUser | null>(() => authStorage.getUser());
  const [floors, setFloors] = useState<OfficeFloor[]>([]);
  const [activeFloorId, setActiveFloorId] = useState<number | null>(() => {
    const saved = localStorage.getItem('office_mapper_active_floor_id');
    return saved ? Number(saved) : null;
  });
  const [branchFilterId, setBranchFilterId] = useState<number | ''>(() => {
    const saved = localStorage.getItem('office_mapper_branch_filter_id');
    if (saved === '' || saved == null) return '';
    const n = Number(saved);
    return Number.isFinite(n) ? n : '';
  });
  const [layout, setLayout] = useState<OfficeFloorLayout | null>(null);
  const [employees, setEmployees] = useState<EmployeeBrief[]>([]);
  const [assets, setAssets] = useState<AssetDirectoryItem[]>([]);

  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [viewDim, setViewDim] = useState<'2d' | '3d' | 'both' | 'stack'>(() => {
    if (typeof navigator !== 'undefined' && navigator.userAgent.includes('jsdom')) return '2d';
    const saved = localStorage.getItem('office_mapper_view_dim');
    return saved === '2d' || saved === '3d' || saved === 'both' || saved === 'stack' ? saved : '3d';
  });
  const [stackFloors, setStackFloors] = useState(() => localStorage.getItem('office_mapper_stack_floors') === 'true');
  const [stackedLayouts, setStackedLayouts] = useState<OfficeFloorLayout[]>([]);
  /** Floor dropdown "All" — show every floor in the branch together (stack view). */
  const [showAllFloors, setShowAllFloors] = useState(
    () => localStorage.getItem('office_mapper_show_all_floors') === 'true',
  );
  /** Floor ids unchecked here are hidden from the stacked 3D building. */
  const [stackFloorOff, setStackFloorOff] = useState<Record<number, boolean>>(() => {
    try {
      const raw = localStorage.getItem('office_mapper_stack_floor_off');
      if (!raw) return {};
      const parsed = JSON.parse(raw) as Record<string, boolean>;
      const normalized: Record<number, boolean> = {};
      Object.entries(parsed).forEach(([k, v]) => {
        if (v) normalized[Number(k)] = true;
      });
      return normalized;
    } catch {
      return {};
    }
  });
  const [showStackFloorPanel, setShowStackFloorPanel] = useState(false);
  /** Stack view: show only floor plates (no desks/walls) and corner-align them. */
  const [stackFloorsOnly, setStackFloorsOnly] = useState(
    () => localStorage.getItem('office_mapper_stack_floors_only') !== 'false',
  );
  const [alignStackedFloors, setAlignStackedFloors] = useState(
    () => localStorage.getItem('office_mapper_align_stacked_floors') !== 'false',
  );
  const isStackView = viewDim === 'stack' || stackFloors || showAllFloors;
  const [editMode, setEditMode] = useState(() => localStorage.getItem('office_mapper_edit_mode') === 'true');
  const [showGrid, setShowGrid] = useState(true);
  const [showScale, setShowScale] = useState(true);
  const [snapToGrid, setSnapToGrid] = useState(() => localStorage.getItem('office_mapper_snap_to_grid') === 'true');
  const [alignGuides, setAlignGuides] = useState(() => localStorage.getItem('office_mapper_align_guides') !== 'false');
  const [autoSave, setAutoSave] = useState(() => localStorage.getItem('office_mapper_auto_save') === 'true');
  const [showRoof, setShowRoof] = useState(() => localStorage.getItem('office_mapper_show_roof') === 'true');
  const [roofOpacity, setRoofOpacity] = useState(() => {
    const v = Number(localStorage.getItem('office_mapper_roof_opacity'));
    return Number.isFinite(v) && v >= 0.05 && v <= 1 ? v : 0.35;
  });
  const [globalGlassStyle, setGlobalGlassStyle] = useState<GlassStyleConfig>(() => {
    try {
      const raw = localStorage.getItem('office_mapper_global_glass_style');
      return raw ? { ...DEFAULT_GLASS_STYLE, ...(JSON.parse(raw) as Partial<GlassStyleConfig>) } : DEFAULT_GLASS_STYLE;
    } catch {
      return DEFAULT_GLASS_STYLE;
    }
  });
  const [glassStyles, setGlassStyles] = useState<Record<string, GlassStyleConfig>>({});
  const [lockedKeys, setLockedKeys] = useState<Record<string, boolean>>({});
  const [linkedMap, setLinkedMap] = useState<Record<string, string>>({});
  const [layers, setLayers] = useState({
    rooms: true,
    tables: true,
    seats: true,
    employees: true,
    assets: true,
  });

  const [selected, setSelected] = useState<SelectedEntity>(() => {
    try {
      const raw = localStorage.getItem('office_mapper_selected');
      return raw ? (JSON.parse(raw) as SelectedEntity) : null;
    } catch {
      return null;
    }
  });
  const [multiSelected, setMultiSelected] = useState<MultiSelectItem[]>([]);
  const [highlightTarget, setHighlightTarget] = useState<{
    roomId?: number | null;
    tableId?: number | null;
    seatId?: number | null;
  } | null>(null);
  const [focusNonce, setFocusNonce] = useState(0);

  const [saveStatus, setSaveStatus] = useState<SaveStatus>('saved');
  const [undoStack, setUndoStack] = useState<OfficeFloorLayout[]>([]);
  const [redoStack, setRedoStack] = useState<OfficeFloorLayout[]>([]);
  const [rollbackStack, setRollbackStack] = useState<OfficeFloorLayout[]>([]);
  const lastSavedLayoutRef = useRef<OfficeFloorLayout | null>(null);
  const skipCheckpointRef = useRef(false);

  const [showAddRoom, setShowAddRoom] = useState(false);
  const [showFloorManager, setShowFloorManager] = useState(false);
  const [addTableRoomId, setAddTableRoomId] = useState<number | null>(null);
  const [showLeftPanel, setShowLeftPanel] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 900 : true,
  );
  const [showRightPanel, setShowRightPanel] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 900 : true,
  );

  const viewportCenterRef = useRef<{ x: number; y: number } | null>(null);
  const copiedItemsRef = useRef<
    Array<{ kind: 'room'; data: OfficeRoom } | { kind: 'table'; data: OfficeTable } | { kind: 'prop'; data: OfficeProp }>
  >([]);
  const pasteCountRef = useRef(0);
  const [hasClipboard, setHasClipboard] = useState(false);

  const loadWorkspace = useCallback(async (preferredFloorId?: number) => {
    setLoading(true);
    setLoadError('');
    try {
      const [floorList, empList, assetList] = await Promise.all([
        officeMapService.getFloors(),
        officeMapService.getEmployees(),
        officeMapService.getAssets(),
      ]);
      setFloors(floorList);
      setEmployees(empList);
      setAssets(assetList);

      const candidateId = preferredFloorId ?? activeFloorId;
      const targetId =
        candidateId && floorList.some((f) => f.id === candidateId)
          ? candidateId
          : floorList[0]?.id ?? null;
      if (targetId) {
        setActiveFloorId(targetId);
        const floorLayout = await officeMapService.getFloorLayout(targetId);
        setLayout(floorLayout);
        lastSavedLayoutRef.current = structuredClone(floorLayout);
        setSaveStatus('saved');
        setUndoStack([]);
        setRedoStack([]);
        setRollbackStack([]);
      } else {
        setLayout(null);
      }
    } catch {
      setLoadError('Failed to load office map data. Check backend connection.');
    } finally {
      setLoading(false);
    }
  }, [activeFloorId]);

  useEffect(() => {
    if (activeFloorId !== null) localStorage.setItem('office_mapper_active_floor_id', String(activeFloorId));
  }, [activeFloorId]);

  useEffect(() => {
    localStorage.setItem('office_mapper_branch_filter_id', branchFilterId === '' ? '' : String(branchFilterId));
  }, [branchFilterId]);

  // Keep branch filter aligned with the active floor when floors first load.
  useEffect(() => {
    if (!floors.length || activeFloorId == null) return;
    const active = floors.find((f) => f.id === activeFloorId);
    if (active?.branch != null && branchFilterId === '') {
      setBranchFilterId(active.branch);
    }
  }, [floors, activeFloorId, branchFilterId]);

  useEffect(() => {
    localStorage.setItem('office_mapper_view_dim', viewDim);
  }, [viewDim]);

  useEffect(() => {
    localStorage.setItem('office_mapper_stack_floors', String(stackFloors));
  }, [stackFloors]);

  useEffect(() => {
    localStorage.setItem('office_mapper_show_all_floors', String(showAllFloors));
  }, [showAllFloors]);

  useEffect(() => {
    localStorage.setItem('office_mapper_stack_floor_off', JSON.stringify(stackFloorOff));
  }, [stackFloorOff]);

  useEffect(() => {
    localStorage.setItem('office_mapper_stack_floors_only', String(stackFloorsOnly));
  }, [stackFloorsOnly]);

  useEffect(() => {
    localStorage.setItem('office_mapper_align_stacked_floors', String(alignStackedFloors));
  }, [alignStackedFloors]);

  // Load sibling floors in the same branch when stacking / Stack / All floors is on.
  useEffect(() => {
    const stacking =
      showAllFloors ||
      viewDim === 'stack' ||
      (stackFloors && (viewDim === '3d' || viewDim === 'both'));
    if (!stacking || !layout) {
      setStackedLayouts([]);
      return;
    }
    const sameBranch = floors.filter(
      (f) => f.id !== layout.id && f.branch != null && f.branch === layout.branch,
    );
    const pool =
      sameBranch.length > 0
        ? sameBranch
        : floors.filter((f) => f.id !== layout.id && (branchFilterId === '' || f.branch === branchFilterId));
    let cancelled = false;
    Promise.all(pool.map((f) => officeMapService.getFloorLayout(f.id)))
      .then((layouts) => {
        if (!cancelled) setStackedLayouts(layouts);
      })
      .catch(() => {
        if (!cancelled) setStackedLayouts([]);
      });
    return () => {
      cancelled = true;
    };
  }, [stackFloors, showAllFloors, viewDim, layout?.id, layout?.branch, floors, branchFilterId]);

  useEffect(() => {
    localStorage.setItem('office_mapper_edit_mode', String(editMode));
  }, [editMode]);

  useEffect(() => {
    if (selected) localStorage.setItem('office_mapper_selected', JSON.stringify(selected));
    else localStorage.removeItem('office_mapper_selected');
  }, [selected]);

  useEffect(() => {
    if (user) {
      loadWorkspace();
    }
  }, [user]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const onUnauthorized = () => {
      setUser(null);
    };
    window.addEventListener(UNAUTHORIZED_EVENT, onUnauthorized);
    return () => window.removeEventListener(UNAUTHORIZED_EVENT, onUnauthorized);
  }, []);

  // Prevent browser page zoom (Ctrl/Meta+Wheel / trackpad pinch) so zoom stays inside the canvas
  useEffect(() => {
    const preventPageZoom = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
      }
    };
    window.addEventListener('wheel', preventPageZoom, { passive: false });
    return () => window.removeEventListener('wheel', preventPageZoom);
  }, []);

  useEffect(() => {
    const handler = (e: BeforeUnloadEvent) => {
      if (saveStatus === 'unsaved') {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [saveStatus]);

  const handleDeleteSelected = async () => {
    if (!layout || !editMode || !user?.permissions.can_edit_layout) return;
    const targets: Array<{ kind: 'room' | 'table' | 'prop' | 'seat'; id: number }> =
      multiSelected.length > 0
        ? multiSelected
        : selected && (selected.kind === 'room' || selected.kind === 'table' || selected.kind === 'prop' || selected.kind === 'seat')
          ? [{ kind: selected.kind, id: selected.id }]
          : [];
    if (targets.length === 0) return;

    const deletedRooms = new Set<number>();
    const deletedTables = new Set<number>();
    const deletedProps = new Set<number>();
    const deletedSeats = new Set<number>();

    try {
      for (const item of targets) {
        if (item.kind === 'prop') {
          await officeMapService.deleteProp(item.id);
          deletedProps.add(item.id);
        } else if (item.kind === 'table') {
          await officeMapService.deleteTable(item.id);
          deletedTables.add(item.id);
        } else if (item.kind === 'room') {
          const rm = layout.rooms.find((r) => r.id === item.id);
          if (rm && rm.tables.length > 0) {
            window.alert('Remove tables inside the room before deleting it.');
            continue;
          }
          await officeMapService.deleteRoom(item.id);
          deletedRooms.add(item.id);
        } else if (item.kind === 'seat') {
          const seat = layout.rooms.flatMap((r) => r.tables).flatMap((t) => t.seats).find((s) => s.id === item.id);
          if (seat && seat.current_assignment) {
            window.alert('Unassign employee before removing seat.');
            continue;
          }
          await officeMapService.deleteSeat(item.id);
          deletedSeats.add(item.id);
        }
      }

      if (deletedRooms.size + deletedTables.size + deletedProps.size + deletedSeats.size > 0) {
        setLayout((prev) => {
          if (!prev) return prev;
          return {
            ...prev,
            rooms: prev.rooms
              .filter((r) => !deletedRooms.has(r.id))
              .map((r) => ({
                ...r,
                tables: r.tables
                  .filter((t) => !deletedTables.has(t.id))
                  .map((t) => ({
                    ...t,
                    seats: t.seats.filter((s) => !deletedSeats.has(s.id)),
                  })),
              })),
            props: (prev.props ?? []).filter((p) => !deletedProps.has(p.id)),
          };
        });
        setSelected(null);
        setMultiSelected([]);
        setHighlightTarget(null);
      }
    } catch (err) {
      window.alert(err instanceof Error ? err.message : 'Failed to delete selected object');
    }
  };

  const handleCopySelected = () => {
    if (!layout) return;
    const targets: Array<{ kind: 'room' | 'table' | 'prop'; id: number }> =
      multiSelected.length > 0
        ? multiSelected
        : selected && (selected.kind === 'room' || selected.kind === 'table' || selected.kind === 'prop')
          ? [{ kind: selected.kind, id: selected.id }]
          : [];
    if (targets.length === 0) return;

    const copied: Array<
      { kind: 'room'; data: OfficeRoom } | { kind: 'table'; data: OfficeTable } | { kind: 'prop'; data: OfficeProp }
    > = [];
    targets.forEach((t) => {
      if (t.kind === 'room') {
        const rm = layout.rooms.find((r) => r.id === t.id);
        if (rm) copied.push({ kind: 'room', data: rm });
      } else if (t.kind === 'table') {
        const tb = layout.rooms.flatMap((r) => r.tables).find((x) => x.id === t.id);
        if (tb) copied.push({ kind: 'table', data: tb });
      } else {
        const pr = (layout.props ?? []).find((p) => p.id === t.id);
        if (pr) copied.push({ kind: 'prop', data: pr });
      }
    });
    if (copied.length > 0) {
      copiedItemsRef.current = copied;
      pasteCountRef.current = 0;
      setHasClipboard(true);
    }
  };

  const handlePasteCopied = async () => {
    if (!layout || !editMode || !user?.permissions.can_edit_layout) return;
    const items = copiedItemsRef.current;
    if (items.length === 0) return;
    pasteCountRef.current += 1;
    const offset = pasteCountRef.current * 24;

    const newSelection: Array<{ kind: 'room' | 'table' | 'prop'; id: number }> = [];
    for (const entry of items) {
      if (entry.kind === 'prop') {
        const p = entry.data;
        const clamped = clampGeometryToFloor(
          { x: p.x + offset, y: p.y + offset, width: p.width, height: p.height, rotation: p.rotation },
          layout.width,
          layout.height,
        );
        const created = await officeMapService.createProp({
          floor: layout.id,
          prop_type: p.prop_type,
          label: p.label,
          x: clamped.x,
          y: clamped.y,
          width: p.width,
          height: p.height,
          rotation: p.rotation,
          on_table: p.on_table,
          color: p.color,
          metadata: p.metadata,
        });
        setLayout((prev) => (prev ? { ...prev, props: [...(prev.props ?? []), created] } : prev));
        newSelection.push({ kind: 'prop', id: created.id });
      } else if (entry.kind === 'table') {
        const t = entry.data;
        const clamped = clampGeometryToFloor(
          { x: t.x + offset, y: t.y + offset, width: t.width, height: t.height, rotation: t.rotation },
          layout.width,
          layout.height,
        );
        const created = await officeMapService.createTable({
          room: t.room,
          label: `${t.label} (Copy)`,
          table_type: t.table_type,
          x: clamped.x,
          y: clamped.y,
          width: t.width,
          height: t.height,
          rotation: t.rotation,
          color: t.color,
          top_seats: t.seats.filter((s) => s.side === 'TOP').length,
          bottom_seats: t.seats.filter((s) => s.side === 'BOTTOM').length,
          left_seats: t.seats.filter((s) => s.side === 'LEFT').length,
          right_seats: t.seats.filter((s) => s.side === 'RIGHT').length,
        });
        setLayout((prev) =>
          prev
            ? {
              ...prev,
              rooms: prev.rooms.map((r) =>
                r.id === t.room ? { ...r, tables: [...r.tables, { ...created, seats: created.seats ?? [] }] } : r,
              ),
            }
            : prev,
        );
        newSelection.push({ kind: 'table', id: created.id });
      } else if (entry.kind === 'room') {
        const rm = entry.data;
        const clamped = clampGeometryToFloor(
          { x: rm.x + offset, y: rm.y + offset, width: rm.width, height: rm.height },
          layout.width,
          layout.height,
        );
        const created = await officeMapService.createRoom({
          floor: layout.id,
          name: `${rm.name} (Copy)`,
          wall_style: rm.wall_style,
          room_type: rm.room_type,
          wall_height: rm.wall_height,
          color: rm.color,
          x: clamped.x,
          y: clamped.y,
          width: rm.width,
          height: rm.height,
        });
        setLayout((prev) =>
          prev ? { ...prev, rooms: [...prev.rooms, { ...created, tables: created.tables ?? [] }] } : prev,
        );
        newSelection.push({ kind: 'room', id: created.id });
      }
    }

    if (newSelection.length === 1) {
      setMultiSelected([]);
      setSelected(newSelection[0]);
    } else if (newSelection.length > 1) {
      setMultiSelected(newSelection);
      setSelected(newSelection[0]);
    }
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isTyping =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);

      if (e.key === 'Escape') {
        setSelected(null);
        setMultiSelected([]);
        setHighlightTarget(null);
      } else if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'c' && !isTyping) {
        if (selected || multiSelected.length > 0) {
          e.preventDefault();
          handleCopySelected();
        }
      } else if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'v' && !isTyping && editMode) {
        if (copiedItemsRef.current.length > 0) {
          e.preventDefault();
          void handlePasteCopied();
        }
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && !isTyping && editMode) {
        if (selected || multiSelected.length > 0) {
          e.preventDefault();
          void handleDeleteSelected();
        }
      } else if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 's') {
        e.preventDefault();
        if (user?.permissions.can_edit_layout && editMode && layout) {
          void handleSaveLayout();
        }
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && editMode) {
        e.preventDefault();
        handleUndo();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y' && editMode) {
        e.preventDefault();
        handleRedo();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const handleFloorChange = async (newFloorId: number) => {
    if (saveStatus === 'unsaved' && !window.confirm('You have unsaved layout changes. Discard and switch floors?')) {
      return;
    }
    setShowAllFloors(false);
    setSelected(null);
    setHighlightTarget(null);
    const nextFloor = floors.find((f) => f.id === newFloorId);
    if (nextFloor?.branch != null) {
      setBranchFilterId(nextFloor.branch);
    }
    await loadWorkspace(newFloorId);
  };

  /** Floor dropdown "All" — show every floor in the branch stacked in 3D. */
  const handleShowAllFloors = () => {
    const pool =
      branchFilterId === '' ? floors : floors.filter((f) => f.branch === branchFilterId);
    if (pool.length < 2) {
      setShowAllFloors(false);
      return;
    }
    if (editMode) {
      if (saveStatus === 'unsaved' && !window.confirm('Disable Edit Mode and show all floors? Unsaved layout edits will remain until saved.')) {
        return;
      }
      setEditMode(false);
    }
    setShowAllFloors(true);
    setStackFloorsOnly(false);
    setAlignStackedFloors(true);
    setStackFloorOff({});
    setShowStackFloorPanel(true);
    setViewDim('stack');
    // Prefer keeping current floor as active base if it's in the filtered set
    const currentOk = activeFloorId != null && pool.some((f) => f.id === activeFloorId);
    if (!currentOk && pool[0]) {
      void loadWorkspace(pool[0].id);
    }
  };

  const handleBranchFilterChange = (next: number | '') => {
    setBranchFilterId(next);
    if (next === '') return;
    const inBranch = floors.filter((f) => f.branch === next);
    if (showAllFloors && inBranch.length > 1) {
      const currentOk = activeFloorId != null && inBranch.some((f) => f.id === activeFloorId);
      if (!currentOk && inBranch[0]) void loadWorkspace(inBranch[0].id);
      return;
    }
    setShowAllFloors(false);
    const active = floors.find((f) => f.id === activeFloorId);
    if (active?.branch === next) return;
    const firstInBranch = inBranch[0];
    if (firstInBranch) void handleFloorChange(firstInBranch.id);
  };

  const pushUndoSnapshot = (current: OfficeFloorLayout) => {
    setUndoStack((prev) => [...prev.slice(-19), structuredClone(current)]);
    setRedoStack([]);
  };

  const handleUndo = () => {
    if (!layout || undoStack.length === 0) return;
    const prev = undoStack[undoStack.length - 1];
    setRedoStack((r) => [...r, structuredClone(layout)]);
    setUndoStack((u) => u.slice(0, -1));
    setLayout({ ...prev, version: layout.version });
    setSaveStatus('unsaved');
  };

  const handleRedo = () => {
    if (!layout || redoStack.length === 0) return;
    const next = redoStack[redoStack.length - 1];
    setUndoStack((u) => [...u, structuredClone(layout)]);
    setRedoStack((r) => r.slice(0, -1));
    setLayout({ ...next, version: layout.version });
    setSaveStatus('unsaved');
  };

  const updateFloorLocal = (patch: Partial<OfficeFloorLayout>) => {
    setLayout((prev) => {
      if (!prev) return prev;
      if (saveStatus !== 'unsaved') pushUndoSnapshot(prev);
      setSaveStatus('unsaved');
      return { ...prev, ...patch };
    });
  };

  const clampGeometryToFloor = <T extends { x: number; y: number; width: number; height: number; rotation?: number }>(
    item: T,
    floorW: number,
    floorH: number,
  ): T => {
    const rad = ((item.rotation ?? 0) * Math.PI) / 180;
    const absCos = Math.abs(Math.cos(rad));
    const absSin = Math.abs(Math.sin(rad));
    const rotW = item.width * absCos + item.height * absSin;
    const rotH = item.width * absSin + item.height * absCos;
    const minX = (rotW - item.width) / 2;
    const maxX = Math.max(minX, floorW - (item.width + rotW) / 2);
    const minY = (rotH - item.height) / 2;
    const maxY = Math.max(minY, floorH - (item.height + rotH) / 2);
    return {
      ...item,
      x: Math.round(Math.min(maxX, Math.max(minX, item.x))),
      y: Math.round(Math.min(maxY, Math.max(minY, item.y))),
    };
  };

  const updateRoomLocal = (roomId: number, patch: Partial<OfficeRoom>) => {
    setLayout((prev) => {
      if (!prev) return prev;
      if (saveStatus !== 'unsaved') pushUndoSnapshot(prev);
      setSaveStatus('unsaved');
      const hasGeom = 'x' in patch || 'y' in patch || 'width' in patch || 'height' in patch;
      return {
        ...prev,
        rooms: prev.rooms.map((r) => {
          if (r.id !== roomId) return r;
          const next = { ...r, ...patch };
          return hasGeom ? clampGeometryToFloor(next, prev.width, prev.height) : next;
        }),
      };
    });
  };

  const updateTableLocal = (tableId: number, patch: Partial<OfficeTable>) => {
    setLayout((prev) => {
      if (!prev) return prev;
      if (saveStatus !== 'unsaved') pushUndoSnapshot(prev);
      setSaveStatus('unsaved');
      const hasGeom = 'x' in patch || 'y' in patch || 'width' in patch || 'height' in patch || 'rotation' in patch;
      return {
        ...prev,
        rooms: prev.rooms.map((r) => ({
          ...r,
          tables: r.tables.map((t) => {
            if (t.id !== tableId) return t;
            const next = { ...t, ...patch };
            return hasGeom ? clampGeometryToFloor(next, prev.width, prev.height) : next;
          }),
        })),
      };
    });
  };

  const updateSeatLocal = (seatId: number, patch: Partial<OfficeSeat>) => {
    setLayout((prev) => {
      if (!prev) return prev;
      if (saveStatus !== 'unsaved') pushUndoSnapshot(prev);
      setSaveStatus('unsaved');
      return {
        ...prev,
        rooms: prev.rooms.map((r) => ({
          ...r,
          tables: r.tables.map((t) => ({
            ...t,
            seats: t.seats.map((s) => (s.id === seatId ? { ...s, ...patch } : s)),
          })),
        })),
      };
    });
  };

  const updateSeatsLocal = (
    updates: Array<{ id: number; rel_x: number; rel_y: number; rotation?: number }>,
  ) => {
    if (!updates.length) return;
    const byId = new globalThis.Map(updates.map((u) => [u.id, u]));
    setLayout((prev) => {
      if (!prev) return prev;
      if (saveStatus !== 'unsaved') pushUndoSnapshot(prev);
      setSaveStatus('unsaved');
      return {
        ...prev,
        rooms: prev.rooms.map((r) => ({
          ...r,
          tables: r.tables.map((t) => ({
            ...t,
            seats: t.seats.map((s) => {
              const patch = byId.get(s.id);
              return patch ? { ...s, ...patch } : s;
            }),
          })),
        })),
      };
    });
  };

  const updatePropLocal = (propId: number, patch: Partial<OfficeProp>) => {
    setLayout((prev) => {
      if (!prev) return prev;
      if (saveStatus !== 'unsaved') pushUndoSnapshot(prev);
      setSaveStatus('unsaved');
      const hasGeom = 'x' in patch || 'y' in patch || 'width' in patch || 'height' in patch || 'rotation' in patch;
      return {
        ...prev,
        props: (prev.props ?? []).map((p) => {
          if (p.id !== propId) return p;
          const next = { ...p, ...patch };
          return hasGeom ? clampGeometryToFloor(next, prev.width, prev.height) : next;
        }),
      };
    });
  };

  const handleMoveMany = (updates: Array<{ kind: 'room' | 'table' | 'prop'; id: number; x: number; y: number }>) => {
    const roomMap = new globalThis.Map(updates.filter((u) => u.kind === 'room').map((u) => [u.id, u]));
    const tableMap = new globalThis.Map(updates.filter((u) => u.kind === 'table').map((u) => [u.id, u]));
    const propMap = new globalThis.Map(updates.filter((u) => u.kind === 'prop').map((u) => [u.id, u]));
    setLayout((prev) => {
      if (!prev) return prev;
      if (saveStatus !== 'unsaved') pushUndoSnapshot(prev);
      setSaveStatus('unsaved');
      return {
        ...prev,
        rooms: prev.rooms.map((r) => {
          const ru = roomMap.get(r.id);
          return {
            ...r,
            ...(ru ? { x: ru.x, y: ru.y } : {}),
            tables: r.tables.map((t) => {
              const tu = tableMap.get(t.id);
              return tu ? { ...t, x: tu.x, y: tu.y } : t;
            }),
          };
        }),
        props: (prev.props ?? []).map((p) => {
          const pu = propMap.get(p.id);
          return pu ? { ...p, x: pu.x, y: pu.y } : p;
        }),
      };
    });
  };

  useEffect(() => {
    if (!layout?.id) {
      setLinkedMap({});
      return;
    }
    try {
      const raw = localStorage.getItem(`office_mapper_links_${layout.id}`);
      setLinkedMap(raw ? (JSON.parse(raw) as Record<string, string>) : {});
    } catch {
      setLinkedMap({});
    }
    try {
      const rawGlass = localStorage.getItem(`office_mapper_glass_styles_${layout.id}`);
      setGlassStyles(rawGlass ? (JSON.parse(rawGlass) as Record<string, GlassStyleConfig>) : {});
    } catch {
      setGlassStyles({});
    }
    try {
      const rawLocked = localStorage.getItem(`office_mapper_locked_${layout.id}`);
      setLockedKeys(rawLocked ? (JSON.parse(rawLocked) as Record<string, boolean>) : {});
    } catch {
      setLockedKeys({});
    }
  }, [layout?.id]);

  const handleToggleLockKey = (key: string) => {
    setLockedKeys((prev) => {
      const next = { ...prev };
      if (next[key]) {
        delete next[key];
      } else {
        next[key] = true;
      }
      if (layout?.id) {
        localStorage.setItem(`office_mapper_locked_${layout.id}`, JSON.stringify(next));
      }
      return next;
    });
  };

  const handleUpdateGlassStyle = (key: string, patch: Partial<GlassStyleConfig>) => {
    setGlassStyles((prev) => {
      const current = prev[key] ?? globalGlassStyle;
      const next = { ...prev, [key]: { ...current, ...patch } };
      if (layout?.id) {
        localStorage.setItem(`office_mapper_glass_styles_${layout.id}`, JSON.stringify(next));
      }
      return next;
    });
  };

  const handleApplyGlobalGlassStyle = (cfg: GlassStyleConfig) => {
    setGlobalGlassStyle(cfg);
    localStorage.setItem('office_mapper_global_glass_style', JSON.stringify(cfg));
    if (!layout) return;
    const next: Record<string, GlassStyleConfig> = {};
    layout.rooms.forEach((r) => {
      if (isGlassRoom(r)) next[`room:${r.id}`] = cfg;
    });
    (layout.props ?? []).forEach((p) => {
      if (isGlassProp(p)) next[`prop:${p.id}`] = cfg;
    });
    setGlassStyles(next);
    localStorage.setItem(`office_mapper_glass_styles_${layout.id}`, JSON.stringify(next));
  };

  const handleGroupSelected = () => {
    if (multiSelected.length < 2) return;
    const newKey = `grp-${Date.now()}`;
    const roomIds = new Set(multiSelected.filter((m) => m.kind === 'room').map((m) => m.id));
    const tableIds = new Set(multiSelected.filter((m) => m.kind === 'table').map((m) => m.id));
    const propIds = new Set(multiSelected.filter((m) => m.kind === 'prop').map((m) => m.id));
    setLayout((prev) => {
      if (!prev) return prev;
      pushUndoSnapshot(prev);
      setSaveStatus('unsaved');
      return {
        ...prev,
        rooms: prev.rooms.map((r) => ({
          ...r,
          ...(roomIds.has(r.id) ? { group_key: newKey } : {}),
          tables: r.tables.map((t) => (tableIds.has(t.id) ? { ...t, group_key: newKey } : t)),
        })),
        props: (prev.props ?? []).map((p) => (propIds.has(p.id) ? { ...p, group_key: newKey } : p)),
      };
    });
  };

  const handleLinkItems = (
    primary: { kind: 'room' | 'table' | 'prop'; id: number },
    neighbors: Array<{ kind: 'room' | 'table' | 'prop'; id: number }>,
  ) => {
    const items = [primary, ...neighbors];
    if (items.length < 2 || !layout) return;

    // Close any small gap (<= 18px) between primary and its closest neighbor so they dock flush with 0px gap
    const getBounds = (k: 'room' | 'table' | 'prop', id: number) => {
      let item: { x: number; y: number; width: number; height: number; rotation?: number } | undefined;
      if (k === 'room') item = layout.rooms.find((r) => r.id === id);
      else if (k === 'table') item = layout.rooms.flatMap((r) => r.tables).find((t) => t.id === id);
      else item = (layout.props ?? []).find((p) => p.id === id);
      if (!item) return null;
      const rad = ((item.rotation ?? 0) * Math.PI) / 180;
      const rotW = Math.abs(item.width * Math.cos(rad)) + Math.abs(item.height * Math.sin(rad));
      const rotH = Math.abs(item.width * Math.sin(rad)) + Math.abs(item.height * Math.cos(rad));
      const cx = item.x + item.width / 2;
      const cy = item.y + item.height / 2;
      return {
        left: cx - rotW / 2,
        right: cx + rotW / 2,
        top: cy - rotH / 2,
        bottom: cy + rotH / 2,
      };
    };

    const pb = getBounds(primary.kind, primary.id);
    if (pb && neighbors.length > 0) {
      const nb = getBounds(neighbors[0].kind, neighbors[0].id);
      if (nb) {
        let dx = 0;
        let dy = 0;
        if (pb.right < nb.left && nb.left - pb.right <= 18) dx = nb.left - pb.right;
        else if (nb.right < pb.left && pb.left - nb.right <= 18) dx = -(pb.left - nb.right);
        if (pb.bottom < nb.top && nb.top - pb.bottom <= 18) dy = nb.top - pb.bottom;
        else if (nb.bottom < pb.top && pb.top - nb.bottom <= 18) dy = -(pb.top - nb.bottom);

        if (dx !== 0 || dy !== 0) {
          if (primary.kind === 'room') {
            const rm = layout.rooms.find((r) => r.id === primary.id);
            if (rm) updateRoomLocal(rm.id, { x: Math.round(rm.x + dx), y: Math.round(rm.y + dy) });
          } else if (primary.kind === 'table') {
            const tb = layout.rooms.flatMap((r) => r.tables).find((t) => t.id === primary.id);
            if (tb) updateTableLocal(tb.id, { x: Math.round(tb.x + dx), y: Math.round(tb.y + dy) });
          } else {
            const pr = (layout.props ?? []).find((p) => p.id === primary.id);
            if (pr) updatePropLocal(pr.id, { x: Math.round(pr.x + dx), y: Math.round(pr.y + dy) });
          }
        }
      }
    }

    setLinkedMap((prev) => {
      const keysToMerge = new Set<string>();
      items.forEach((it) => {
        const k = prev[`${it.kind}:${it.id}`];
        if (k) keysToMerge.add(k);
      });
      const sharedLinkKey = keysToMerge.values().next().value || `lnk-${Date.now()}`;
      const next: Record<string, string> = { ...prev };
      Object.keys(next).forEach((entry) => {
        if (keysToMerge.has(next[entry])) next[entry] = sharedLinkKey;
      });
      items.forEach((it) => {
        next[`${it.kind}:${it.id}`] = sharedLinkKey;
      });
      localStorage.setItem(`office_mapper_links_${layout.id}`, JSON.stringify(next));
      return next;
    });
  };

  const handleUnlinkSelected = () => {
    if (!layout || !selected) return;
    if (selected.kind !== 'room' && selected.kind !== 'table' && selected.kind !== 'prop') return;
    const key = linkedMap[`${selected.kind}:${selected.id}`];
    if (!key) return;
    setLinkedMap((prev) => {
      const next: Record<string, string> = {};
      Object.entries(prev).forEach(([k, v]) => {
        if (v !== key) next[k] = v;
      });
      localStorage.setItem(`office_mapper_links_${layout.id}`, JSON.stringify(next));
      return next;
    });
  };

  const handleUngroupSelected = () => {
    const targets: Array<{ kind: 'room' | 'table' | 'prop'; id: number }> = [...multiSelected];
    if (selected && (selected.kind === 'room' || selected.kind === 'table' || selected.kind === 'prop')) {
      if (!targets.some((t) => t.kind === selected.kind && t.id === selected.id)) {
        targets.push({ kind: selected.kind, id: selected.id });
      }
    }
    if (targets.length === 0) return;

    // Also clear any linkedMap entries for the ungrouped items
    if (layout) {
      const linkKeysToClear = new Set<string>();
      targets.forEach((t) => {
        const lk = linkedMap[`${t.kind}:${t.id}`];
        if (lk) linkKeysToClear.add(lk);
      });
      if (linkKeysToClear.size > 0) {
        setLinkedMap((prev) => {
          const next: Record<string, string> = {};
          Object.entries(prev).forEach(([k, v]) => {
            if (!linkKeysToClear.has(v)) next[k] = v;
          });
          localStorage.setItem(`office_mapper_links_${layout.id}`, JSON.stringify(next));
          return next;
        });
      }
    }

    setLayout((prev) => {
      if (!prev) return prev;
      const keysToClear = new Set<string>();
      const checkItem = (k: 'room' | 'table' | 'prop', id: number) => {
        if (k === 'room') {
          const g = prev.rooms.find((r) => r.id === id)?.group_key;
          if (g) keysToClear.add(g);
        } else if (k === 'table') {
          const g = prev.rooms.flatMap((r) => r.tables).find((t) => t.id === id)?.group_key;
          if (g) keysToClear.add(g);
        } else {
          const g = (prev.props ?? []).find((p) => p.id === id)?.group_key;
          if (g) keysToClear.add(g);
        }
      };
      targets.forEach((m) => checkItem(m.kind, m.id));
      if (keysToClear.size === 0) return prev;
      pushUndoSnapshot(prev);
      setSaveStatus('unsaved');
      return {
        ...prev,
        rooms: prev.rooms.map((r) => ({
          ...r,
          group_key: r.group_key && keysToClear.has(r.group_key) ? '' : r.group_key,
          tables: r.tables.map((t) => ({
            ...t,
            group_key: t.group_key && keysToClear.has(t.group_key) ? '' : t.group_key,
          })),
        })),
        props: (prev.props ?? []).map((p) => ({
          ...p,
          group_key: p.group_key && keysToClear.has(p.group_key) ? '' : p.group_key,
        })),
      };
    });
    setMultiSelected([]);
  };

  const handleAddPaletteItem = async (item: PaletteDragItem, dropX?: number, dropY?: number) => {
    if (!layout) return;
    try {
      const stagger = dropX === undefined ? (((layout.props?.length ?? 0) + layout.rooms.length) % 4) * 16 : 0;
      const viewCx = viewportCenterRef.current?.x ?? layout.width / 2;
      const viewCy = viewportCenterRef.current?.y ?? layout.height / 2;
      const itemW = item.kind === 'room' ? 440 : item.width;
      const itemH = item.kind === 'room' ? 320 : item.height;
      const x = dropX ?? Math.round(viewCx - itemW / 2 + stagger);
      const y = dropY ?? Math.round(viewCy - itemH / 2 + stagger);
      if (item.kind === 'room') {
        const isZone = item.wall_style === 'OPEN';
        const rw = isZone ? 360 : 440;
        const rh = isZone ? 280 : 320;
        const clamped = clampGeometryToFloor({ x, y, width: rw, height: rh }, layout.width, layout.height);
        const created = await officeMapService.createRoom({
          floor: layout.id,
          name: isZone ? 'Named Zone' : item.name,
          wall_style: item.wall_style,
          room_type: item.room_type,
          x: clamped.x,
          y: clamped.y,
          width: rw,
          height: rh,
          color: isZone ? '#ffffff' : undefined,
        });
        setLayout((prev) => {
          if (!prev) return prev;
          return {
            ...prev,
            rooms: [...prev.rooms, { ...created, tables: created.tables ?? [] }],
          };
        });
        setSelected({ kind: 'room', id: created.id });
      } else if (item.kind === 'table') {
        const hitX = dropX ?? viewCx;
        const hitY = dropY ?? viewCy;
        // Prefer the smallest containing room (named zones win over full Open Floor)
        const containing = layout.rooms
          .filter((r) => hitX >= r.x && hitX <= r.x + r.width && hitY >= r.y && hitY <= r.y + r.height)
          .sort((a, b) => a.width * a.height - b.width * b.height);
        let targetRoom = containing[0] ?? layout.rooms[0];
        if (!targetRoom) {
          const autoRoom = await officeMapService.createRoom({
            floor: layout.id,
            name: 'Open Floor',
            wall_style: 'OPEN',
            room_type: 'WORK_AREA',
            x: 0,
            y: 0,
            width: layout.width,
            height: layout.height,
          });
          targetRoom = { ...autoRoom, tables: autoRoom.tables ?? [] };
          setLayout((prev) => (prev ? { ...prev, rooms: [...prev.rooms, targetRoom!] } : prev));
        }
        const tx = dropX !== undefined ? dropX : x;
        const ty = dropY !== undefined ? dropY : y;
        const clamped = clampGeometryToFloor({ x: tx, y: ty, width: item.width, height: item.height }, layout.width, layout.height);
        const created = await officeMapService.createTable({
          room: targetRoom.id,
          label: item.label,
          table_type: item.table_type,
          x: clamped.x,
          y: clamped.y,
          width: item.width,
          height: item.height,
          top_seats: item.top_seats,
          bottom_seats: item.bottom_seats,
        });
        setLayout((prev) => {
          if (!prev) return prev;
          return {
            ...prev,
            rooms: prev.rooms.map((r) =>
              r.id === targetRoom.id
                ? { ...r, tables: [...r.tables, { ...created, seats: created.seats ?? [] }] }
                : r,
            ),
          };
        });
        const firstSeat = created.seats?.[0];
        if (item.table_type === 'SEAT_ONLY' && firstSeat) {
          setSelected({ kind: 'seat', id: firstSeat.id });
        } else {
          setSelected({ kind: 'table', id: created.id });
        }
      } else if (item.kind === 'prop') {
        let px = x;
        let py = y;
        let rotation = 0;
        const onTable = item.on_table;
        if (dropX === undefined && onTable) {
          const firstTable = layout.rooms.flatMap((r) => r.tables)[0];
          if (firstTable) {
            px = firstTable.x + firstTable.width / 2 - item.width / 2;
            py = firstTable.y + firstTable.height / 2 - item.height / 2;
          }
        }
        // If dropping a Door/Window onto a Wall, auto-align its rotation & centerline with that wall
        if (
          (item.prop_type.startsWith('DOOR_') || item.prop_type.startsWith('WINDOW_')) &&
          dropX !== undefined &&
          dropY !== undefined
        ) {
          const walls = (layout.props ?? []).filter((p) => isWallProp(p.prop_type));
          let bestDist = 45;
          for (const w of walls) {
            const rad = (w.rotation * Math.PI) / 180;
            const ux = Math.cos(rad);
            const uy = Math.sin(rad);
            const wcx = w.x + w.width / 2;
            const wcy = w.y + w.height / 2;
            const vx = dropX - wcx;
            const vy = dropY - wcy;
            const perp = Math.abs(-uy * vx + ux * vy);
            const along = vx * ux + vy * uy;
            if (perp < bestDist && Math.abs(along) <= w.width / 2 + 20) {
              bestDist = perp;
              rotation = w.rotation;
              const snapCx = wcx + along * ux;
              const snapCy = wcy + along * uy;
              px = Math.round(snapCx - item.width / 2);
              py = Math.round(snapCy - item.height / 2);
            }
          }
        }
        // If dropping a Split AC near a wall (prop wall, room wall, or floor perimeter), snap it flush onto the wall
        if (item.prop_type === 'AC_UNIT' && dropX !== undefined && dropY !== undefined) {
          let bestDist = 55;
          const walls = (layout.props ?? []).filter((p) => isWallProp(p.prop_type));
          for (const w of walls) {
            const rad = (w.rotation * Math.PI) / 180;
            const ux = Math.cos(rad);
            const uy = Math.sin(rad);
            const nx = -uy;
            const ny = ux;
            const wcx = w.x + w.width / 2;
            const wcy = w.y + w.height / 2;
            const vx = dropX - wcx;
            const vy = dropY - wcy;
            const signedPerp = nx * vx + ny * vy;
            const perp = Math.abs(signedPerp);
            const along = vx * ux + vy * uy;
            if (perp < bestDist && Math.abs(along) <= w.width / 2 + 20) {
              bestDist = perp;
              const side = signedPerp >= 0 ? 1 : -1;
              rotation = side >= 0 ? w.rotation : (w.rotation + 180) % 360;
              const offset = w.height / 2 + item.height / 2;
              const snapCx = wcx + along * ux + side * offset * nx;
              const snapCy = wcy + along * uy + side * offset * ny;
              px = Math.round(snapCx - item.width / 2);
              py = Math.round(snapCy - item.height / 2);
            }
          }
          // Also check room walls & perimeter walls
          const segments: Array<{ x1: number; y1: number; x2: number; y2: number; rot: number; nx: number; ny: number }> = [
            { x1: 0, y1: 0, x2: layout.width, y2: 0, rot: 0, nx: 0, ny: 1 },
            { x1: 0, y1: layout.height, x2: layout.width, y2: layout.height, rot: 180, nx: 0, ny: -1 },
            { x1: 0, y1: 0, x2: 0, y2: layout.height, rot: 270, nx: 1, ny: 0 },
            { x1: layout.width, y1: 0, x2: layout.width, y2: layout.height, rot: 90, nx: -1, ny: 0 },
          ];
          for (const r of layout.rooms) {
            if (r.wall_style === 'OPEN') continue;
            segments.push(
              { x1: r.x, y1: r.y, x2: r.x + r.width, y2: r.y, rot: 0, nx: 0, ny: 1 },
              { x1: r.x, y1: r.y + r.height, x2: r.x + r.width, y2: r.y + r.height, rot: 180, nx: 0, ny: -1 },
              { x1: r.x, y1: r.y, x2: r.x, y2: r.y + r.height, rot: 270, nx: 1, ny: 0 },
              { x1: r.x + r.width, y1: r.y, x2: r.x + r.width, y2: r.y + r.height, rot: 90, nx: -1, ny: 0 },
            );
          }
          for (const s of segments) {
            const isHoriz = s.y1 === s.y2;
            const minA = isHoriz ? Math.min(s.x1, s.x2) : Math.min(s.y1, s.y2);
            const maxA = isHoriz ? Math.max(s.x1, s.x2) : Math.max(s.y1, s.y2);
            const alongVal = isHoriz ? dropX : dropY;
            const dist = isHoriz ? Math.abs(dropY - s.y1) : Math.abs(dropX - s.x1);
            if (dist < bestDist && alongVal >= minA - 10 && alongVal <= maxA + 10) {
              bestDist = dist;
              const signed = isHoriz ? dropY - s.y1 : dropX - s.x1;
              const side = signed >= 0 ? 1 : -1;
              if (isHoriz) {
                rotation = side >= 0 ? 0 : 180;
                px = Math.round(dropX - item.width / 2);
                py = Math.round(s.y1 + side * (item.height / 2 + 4) - item.height / 2);
              } else {
                rotation = side >= 0 ? 270 : 90;
                px = Math.round(s.x1 + side * (item.height / 2 + 4) - item.width / 2);
                py = Math.round(dropY - item.height / 2);
              }
            }
          }
        }
        const clamped = clampGeometryToFloor(
          { x: px, y: py, width: item.width, height: item.height, rotation },
          layout.width,
          layout.height,
        );
        const created = await officeMapService.createProp({
          floor: layout.id,
          prop_type: item.prop_type,
          label: item.label,
          x: clamped.x,
          y: clamped.y,
          width: item.width,
          height: item.height,
          rotation,
          on_table: onTable,
          color: item.color,
          metadata: item.metadata,
        });
        setLayout((prev) => {
          if (!prev) return prev;
          return {
            ...prev,
            props: [...(prev.props ?? []), created],
          };
        });
        setSelected({ kind: 'prop', id: created.id });
      }
    } catch (err: any) {
      const detail =
        err?.response?.data?.detail ||
        err?.response?.data?.error ||
        (typeof err?.response?.data === 'string' ? err.response.data : null) ||
        err?.message ||
        'Failed to add item';
      window.alert(`Could not add item: ${detail}`);
      console.error('handleAddPaletteItem failed', err);
    }
  };

  const handleSaveLayout = async (overrideLayout?: OfficeFloorLayout) => {
    const targetLayout = overrideLayout ?? layout;
    if (!targetLayout) return;
    setSaveStatus('saving');
    try {
      const roomsPayload = targetLayout.rooms.map((r) => ({
        id: r.id,
        name: r.name,
        wall_style: r.wall_style,
        room_type: r.room_type,
        wall_height: r.wall_height,
        color: r.color,
        group_key: r.group_key || '',
        x: r.x,
        y: r.y,
        width: r.width,
        height: r.height,
      }));
      const tablesPayload = targetLayout.rooms.flatMap((r) =>
        r.tables.map((t) => ({
          id: t.id,
          room: t.room,
          group: t.group,
          label: t.label,
          color: t.color,
          group_key: t.group_key || '',
          x: t.x,
          y: t.y,
          width: t.width,
          height: t.height,
          rotation: t.rotation,
          z_index: t.z_index,
        })),
      );
      const seatsPayload = targetLayout.rooms.flatMap((r) =>
        r.tables.flatMap((t) =>
          t.seats.map((s) => ({
            id: s.id,
            rel_x: s.rel_x,
            rel_y: s.rel_y,
            rotation: s.rotation,
            color: s.color,
          })),
        ),
      );
      const propsPayload = (targetLayout.props ?? []).map((p) => ({
        id: p.id,
        x: p.x,
        y: p.y,
        width: p.width,
        height: p.height,
        rotation: p.rotation,
        on_table: p.on_table,
        color: p.color,
        group_key: p.group_key || '',
        label: p.label,
        metadata: p.metadata ?? {},
      }));

      const saved = await officeMapService.saveFloorLayout(targetLayout.id, {
        version: targetLayout.version,
        floor: {
          name: targetLayout.name,
          width: targetLayout.width,
          height: targetLayout.height,
          ceiling_height: targetLayout.ceiling_height,
          floor_color: targetLayout.floor_color,
          level_number: targetLayout.level_number,
          sort_order: targetLayout.sort_order,
        },
        rooms: roomsPayload,
        tables: tablesPayload,
        seats: seatsPayload,
        props: propsPayload,
      });
      if (!skipCheckpointRef.current && lastSavedLayoutRef.current) {
        const prevSaved = lastSavedLayoutRef.current;
        setRollbackStack((prev) => [...prev.slice(-14), prevSaved]);
      }
      skipCheckpointRef.current = false;
      lastSavedLayoutRef.current = structuredClone(saved);
      setLayout(saved);
      setSaveStatus('saved');
    } catch (err: unknown) {
      skipCheckpointRef.current = false;
      const axiosErr = err as { response?: { status?: number; data?: { current_version?: number } } };
      const status = axiosErr?.response?.status;
      if (status === 409) {
        const serverVersion = axiosErr?.response?.data?.current_version;
        if (typeof serverVersion === 'number' && layout) {
          // Align local version so the next save can succeed after Reload / retry
          setLayout((prev) => (prev ? { ...prev, version: serverVersion } : prev));
        }
        setSaveStatus('conflict');
      } else {
        setSaveStatus('error');
      }
    }
  };

  const handleRollback = async () => {
    if (!layout || rollbackStack.length === 0) return;
    const prevSaved = rollbackStack[rollbackStack.length - 1];
    setRollbackStack((prev) => prev.slice(0, -1));
    skipCheckpointRef.current = true;
    const restored: OfficeFloorLayout = { ...structuredClone(prevSaved), version: layout.version };
    setLayout(restored);
    await handleSaveLayout(restored);
  };

  useEffect(() => {
    if (!autoSave || !editMode || saveStatus !== 'unsaved' || !layout || !user?.permissions.can_edit_layout) {
      return;
    }
    const timer = window.setTimeout(() => {
      void handleSaveLayout();
    }, 1200);
    return () => window.clearTimeout(timer);
  }, [autoSave, editMode, saveStatus, layout, user?.permissions.can_edit_layout]);

  const focusLocation = useCallback(
    async (
      target: { floorId: number | null; roomId?: number | null; tableId?: number | null; seatId?: number | null },
      select?: SelectedEntity | null,
    ) => {
      setShowAllFloors(false);
      if (target.floorId && target.floorId !== activeFloorId) {
        await loadWorkspace(target.floorId);
      }
      setHighlightTarget({ roomId: target.roomId, tableId: target.tableId, seatId: target.seatId });
      if (select) setSelected(select);
      else setSelected(null);
      // Stay on the current view (2D stays 2D — do not force Both)
      setFocusNonce((n) => n + 1);
    },
    [activeFloorId, loadWorkspace],
  );

  const visibleStackedLayouts = useMemo(
    () => (isStackView ? stackedLayouts.filter((f) => !stackFloorOff[f.id]) : []),
    [isStackView, stackedLayouts, stackFloorOff],
  );

  const handleViewportCenter2D = useCallback((c: { x: number; y: number }) => {
    viewportCenterRef.current = c;
  }, []);

  const handleViewportCenter3D = useCallback((c: { x: number; y: number }) => {
    viewportCenterRef.current = c;
  }, []);

  const handleDropEmployeeToSeat = useCallback(
    async (employeeId: number, seatId: number) => {
      if (!layout || !user?.permissions.can_manage_seating) return;
      await officeMapService.placeOrSwapEmployee(employeeId, seatId);
      await loadWorkspace(layout.id);
      // Keep current view (2D mapping stays in 2D); highlight + zoom/blink the seat
      setSelected({ kind: 'seat', id: seatId });
      setHighlightTarget({ seatId });
      setFocusNonce((n) => n + 1);
    },
    [layout, loadWorkspace, user?.permissions.can_manage_seating],
  );

  if (!user) {
    return <LoginPanel onSuccess={(u) => setUser(u)} />;
  }

  const totalSeats = layout ? layout.rooms.reduce((acc, r) => acc + r.tables.reduce((a, t) => a + t.seats.length, 0), 0) : 0;
  const occupiedSeats = layout
    ? layout.rooms.reduce(
      (acc, r) => acc + r.tables.reduce((a, t) => a + t.seats.filter((s) => Boolean(s.current_assignment)).length, 0),
      0,
    )
    : 0;
  const mappedAssetsCount = assets.filter((a) => Boolean(a.mapped_location)).length;

  const branchOptions = Array.from(
    new globalThis.Map(
      floors
        .filter((f) => f.branch != null && (f.branch_name || '').trim())
        .map((f) => [f.branch as number, (f.branch_name || '').trim()]),
    ).entries(),
  ).sort((a, b) => a[1].localeCompare(b[1]));

  const floorsForSelect =
    branchFilterId === '' ? floors : floors.filter((f) => f.branch === branchFilterId);

  const activeBranchName =
    floors.find((f) => f.id === activeFloorId)?.branch_name ||
    branchOptions.find(([id]) => id === branchFilterId)?.[1] ||
    '';

  return (
    <div className="h-dvh w-screen flex flex-col bg-slate-50 text-slate-900 overflow-hidden">
      {/* Top Header */}
      <header className="shrink-0 bg-white border-b border-slate-200 px-3 py-2 flex flex-wrap items-center justify-between gap-2 shadow-2xs">
        <div className="flex items-center gap-2 min-w-0">
          <button
            type="button"
            onClick={() => setShowLeftPanel((v) => !v)}
            title="Toggle Staff, Assets & Objects sidebar"
            aria-label="Toggle left sidebar"
            className={`p-1.5 rounded-lg border cursor-pointer shrink-0 ${showLeftPanel ? 'bg-indigo-50 border-indigo-200 text-indigo-600' : 'bg-slate-100 border-slate-200 text-slate-600'
              }`}
          >
            <PanelLeft className="w-4 h-4" />
          </button>
          <div className="w-8 h-8 rounded-lg bg-indigo-50 border border-indigo-200 flex items-center justify-center text-indigo-600 shrink-0">
            <MapPin className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <h1 className="text-sm font-semibold text-slate-900 truncate">Office Space &amp; Asset Mapper</h1>
            <p className="text-[11px] text-slate-500 truncate">
              {occupiedSeats}/{totalSeats} seats · {mappedAssetsCount}/{assets.length} assets
            </p>
          </div>
        </div>

        {/* Floor Selector & Search */}
        <div className="flex items-center gap-2 flex-1 min-w-[240px] max-w-2xl">
          {branchOptions.length > 0 && (
            <select
              aria-label="Filter by branch"
              value={branchFilterId === '' ? '' : String(branchFilterId)}
              onChange={(e) => {
                const v = e.target.value;
                handleBranchFilterChange(v === '' ? '' : Number(v));
              }}
              className="bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs text-slate-900 max-w-[180px]"
              title="Branch filter"
            >
              <option value="">All Branches</option>
              {branchOptions.map(([id, name]) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </select>
          )}
          <select
            aria-label="Select floor"
            value={showAllFloors ? 'all' : (activeFloorId ?? '')}
            onChange={(e) => {
              const v = e.target.value;
              if (v === 'all') handleShowAllFloors();
              else void handleFloorChange(Number(v));
            }}
            className="bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs text-slate-900 max-w-[220px]"
            title={showAllFloors ? 'Showing all floors in this branch stacked' : 'Select floor'}
          >
            {floorsForSelect.length > 1 && (
              <option value="all">
                All floors ({floorsForSelect.length})
              </option>
            )}
            {floorsForSelect.map((f) => (
              <option key={f.id} value={f.id}>
                {branchFilterId === '' && f.branch_name ? `${f.branch_name} — ` : ''}
                {f.name}
              </option>
            ))}
          </select>

          {user.permissions.can_administer_floors && (
            <button
              type="button"
              onClick={() => setShowFloorManager(true)}
              title="Manage Floors & Locations"
              className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 border border-slate-200 text-xs font-medium text-slate-700 cursor-pointer shrink-0"
            >
              <Building2 className="w-3.5 h-3.5 text-indigo-600" />
              <span className="hidden lg:inline">Floors</span>
            </button>
          )}

          <GlobalSearchBar onFocusLocation={focusLocation} />
        </div>

        {/* Right Controls */}
        <div className="flex items-center gap-2 shrink-0">
          {/* 2D / 3D / Both / Stack */}
          <div className="flex items-center gap-1.5 relative">
            <div className="flex items-center bg-slate-100 border border-slate-200 rounded-lg p-0.5">
              <button
                type="button"
                onClick={() => setViewDim('2d')}
                className={`flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium cursor-pointer transition ${viewDim === '2d' ? 'bg-white text-indigo-600 shadow-2xs' : 'text-slate-600 hover:text-slate-900'
                  }`}
              >
                <Map className="w-3.5 h-3.5" /> Top (2D)
              </button>
              <button
                type="button"
                onClick={() => {
                  if (editMode) {
                    if (saveStatus === 'unsaved' && !window.confirm('Disable Edit Mode and switch to 3D View? Unsaved layout edits will remain until saved.')) {
                      return;
                    }
                    setEditMode(false);
                  }
                  setViewDim('3d');
                }}
                className={`flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium cursor-pointer transition ${viewDim === '3d' ? 'bg-white text-indigo-600 shadow-2xs' : 'text-slate-600 hover:text-slate-900'
                  }`}
              >
                <Box className="w-3.5 h-3.5" /> 3D
              </button>
              <button
                type="button"
                title="Show 2D and 3D together"
                onClick={() => {
                  if (editMode) {
                    if (saveStatus === 'unsaved' && !window.confirm('Disable Edit Mode and open Both views? Unsaved layout edits will remain until saved.')) {
                      return;
                    }
                    setEditMode(false);
                  }
                  setViewDim('both');
                }}
                className={`flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium cursor-pointer transition ${viewDim === 'both' ? 'bg-white text-indigo-600 shadow-2xs' : 'text-slate-600 hover:text-slate-900'
                  }`}
              >
                <Layers className="w-3.5 h-3.5" /> Both
              </button>
              <button
                type="button"
                title="Stacked building view — floors one above another"
                onClick={() => {
                  if (editMode) {
                    if (saveStatus === 'unsaved' && !window.confirm('Disable Edit Mode and open Stack view? Unsaved layout edits will remain until saved.')) {
                      return;
                    }
                    setEditMode(false);
                  }
                  setViewDim('stack');
                  setShowStackFloorPanel(true);
                }}
                className={`flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium cursor-pointer transition ${viewDim === 'stack' ? 'bg-white text-indigo-600 shadow-2xs' : 'text-slate-600 hover:text-slate-900'
                  }`}
              >
                <Building2 className="w-3.5 h-3.5" /> Stack
              </button>
            </div>
            {(viewDim === 'stack' || ((viewDim === '3d' || viewDim === 'both') && stackFloors)) && (
              <button
                type="button"
                title="Show / hide floors and stack options"
                onClick={() => setShowStackFloorPanel((v) => !v)}
                className={`flex items-center gap-1 px-2.5 py-1 rounded-lg border text-xs font-medium cursor-pointer transition ${
                  showStackFloorPanel
                    ? 'bg-indigo-50 border-indigo-300 text-indigo-700'
                    : 'bg-slate-50 border-slate-200 text-slate-600 hover:text-slate-900'
                }`}
              >
                <Eye className="w-3.5 h-3.5" /> Floors
              </button>
            )}
            {(viewDim === '3d' || viewDim === 'both') && (
              <button
                type="button"
                title="Also stack sibling floors in this 3D view"
                onClick={() => {
                  setStackFloors((v) => {
                    const next = !v;
                    if (next) setShowStackFloorPanel(true);
                    return next;
                  });
                }}
                className={`flex items-center gap-1 px-2.5 py-1 rounded-lg border text-xs font-medium cursor-pointer transition ${
                  stackFloors
                    ? 'bg-indigo-50 border-indigo-300 text-indigo-700'
                    : 'bg-slate-50 border-slate-200 text-slate-600 hover:text-slate-900'
                }`}
              >
                <Building2 className="w-3.5 h-3.5" /> Stack on
              </button>
            )}
            {isStackView && showStackFloorPanel && layout && (viewDim === 'stack' || viewDim === '3d' || viewDim === 'both') && (
              <div className="absolute top-full right-0 mt-1.5 z-50 w-72 rounded-xl border border-slate-200 bg-white shadow-lg p-2.5">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500 mb-1.5 px-0.5">
                  Building floors (tick = show)
                </div>
                <div className="max-h-48 overflow-y-auto space-y-0.5 mb-2">
                  {[layout, ...stackedLayouts]
                    .filter((f, i, arr) => arr.findIndex((x) => x.id === f.id) === i)
                    .sort((a, b) => a.level_number - b.level_number || a.sort_order - b.sort_order)
                    .map((f) => {
                      const on = !stackFloorOff[f.id];
                      return (
                        <label
                          key={f.id}
                          className="flex items-center gap-2 px-1.5 py-1.5 rounded-lg hover:bg-slate-50 cursor-pointer"
                        >
                          <input
                            type="checkbox"
                            checked={on}
                            onChange={() =>
                              setStackFloorOff((prev) => ({
                                ...prev,
                                [f.id]: on,
                              }))
                            }
                            className="rounded border-slate-300 text-indigo-600"
                          />
                          <span className="text-xs text-slate-800 truncate flex-1">
                            {f.name}
                            {f.id === layout.id ? ' (active)' : ''}
                          </span>
                          <span className="text-[10px] text-slate-400 shrink-0">L{f.level_number}</span>
                        </label>
                      );
                    })}
                </div>
                <div className="border-t border-slate-100 pt-2 space-y-1.5">
                  <label className="flex items-center gap-2 px-1.5 py-1 rounded-lg hover:bg-slate-50 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={stackFloorsOnly}
                      onChange={() => setStackFloorsOnly((v) => !v)}
                      className="rounded border-slate-300 text-indigo-600"
                    />
                    <span className="text-xs text-slate-800">Floors only</span>
                    <span className="text-[10px] text-slate-400">plates, no desks</span>
                  </label>
                  <label className="flex items-center gap-2 px-1.5 py-1 rounded-lg hover:bg-slate-50 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={alignStackedFloors}
                      onChange={() => setAlignStackedFloors((v) => !v)}
                      className="rounded border-slate-300 text-indigo-600"
                    />
                    <span className="text-xs text-slate-800">Align floors</span>
                    <span className="text-[10px] text-slate-400">match corners</span>
                  </label>
                </div>
              </div>
            )}
          </div>

          {user.permissions.can_edit_layout && (
            <div className="flex items-center gap-1.5 text-[11px] px-2.5 py-1 rounded-lg bg-slate-50 border border-slate-200">
              {saveStatus === 'saved' && (
                <>
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                  <span className="text-slate-700 font-medium">Saved</span>
                </>
              )}
              {saveStatus === 'unsaved' && (
                <>
                  <AlertTriangle className="w-3.5 h-3.5 text-amber-600" />
                  <span className="text-amber-700 font-medium">Unsaved</span>
                </>
              )}
              {saveStatus === 'saving' && (
                <>
                  <Loader2 className="w-3.5 h-3.5 text-indigo-600 animate-spin" />
                  <span className="text-indigo-700 font-medium">Saving...</span>
                </>
              )}
              {(saveStatus === 'error' || saveStatus === 'conflict') && (
                saveStatus === 'conflict' ? (
                  <button
                    type="button"
                    onClick={() => {
                      if (activeFloorId != null) void loadWorkspace(activeFloorId);
                    }}
                    className="text-rose-600 font-medium underline underline-offset-2 cursor-pointer hover:text-rose-700"
                    title="Reload floor from server to clear save conflict"
                  >
                    Conflict · Reload
                  </button>
                ) : (
                  <span className="text-rose-600 font-medium">Save failed</span>
                )
              )}
            </div>
          )}

          {user.permissions.can_edit_layout && (
            <>
              <button
                type="button"
                onClick={() => {
                  setEditMode((m) => !m);
                }}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer border transition ${editMode
                  ? 'bg-indigo-600 text-white border-indigo-600 shadow-xs'
                  : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                  }`}
              >
                {editMode ? <Edit3 className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                {editMode ? 'Disable Edit' : 'Enable Edit'}
              </button>

              {editMode && (
                <>
                  <button
                    type="button"
                    onClick={() => setShowAddRoom(true)}
                    className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-xs text-slate-800 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" /> Room
                  </button>
                  <button
                    type="button"
                    onClick={handleUndo}
                    disabled={undoStack.length === 0}
                    aria-label="Undo"
                    className="p-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 disabled:opacity-40 text-slate-700 cursor-pointer"
                  >
                    <Undo2 className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={handleRedo}
                    disabled={redoStack.length === 0}
                    aria-label="Redo"
                    className="p-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 disabled:opacity-40 text-slate-700 cursor-pointer"
                  >
                    <Redo2 className="w-3.5 h-3.5" />
                  </button>
                </>
              )}
              {editMode && (
                <button
                  type="button"
                  role="switch"
                  aria-checked={autoSave}
                  onClick={() => {
                    const next = !autoSave;
                    setAutoSave(next);
                    localStorage.setItem('office_mapper_auto_save', String(next));
                  }}
                  className={`flex items-center gap-2 px-2.5 py-1.5 rounded-lg border text-xs font-medium cursor-pointer transition ${autoSave
                    ? 'bg-emerald-50 border-emerald-300 text-emerald-700'
                    : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                    }`}
                  title="Automatically save layout changes 1.2s after editing"
                >
                  <span
                    className={`relative inline-flex h-4 w-7 shrink-0 items-center rounded-full transition-colors ${autoSave ? 'bg-emerald-600' : 'bg-slate-300'
                      }`}
                  >
                    <span
                      className={`inline-block h-3 w-3 transform rounded-full bg-white shadow transition-transform ${autoSave ? 'translate-x-3.5' : 'translate-x-0.5'
                        }`}
                    />
                  </span>
                  Auto Save
                </button>
              )}
              {editMode && rollbackStack.length > 0 && (
                <button
                  type="button"
                  onClick={() => void handleRollback()}
                  disabled={saveStatus === 'saving'}
                  title={`Rollback to previous saved layout (${rollbackStack.length} available)`}
                  className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-amber-300 bg-amber-50 hover:bg-amber-100 disabled:opacity-40 text-xs font-medium text-amber-800 cursor-pointer transition"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Rollback ({rollbackStack.length})
                </button>
              )}
              {!autoSave && (editMode || saveStatus === 'unsaved') && (
                <button
                  type="button"
                  onClick={() => void handleSaveLayout()}
                  disabled={saveStatus === 'saving'}
                  title="Save layout (Ctrl+Shift+S)"
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-xs font-medium text-white cursor-pointer"
                >
                  <Save className="w-3.5 h-3.5" /> Save
                </button>
              )}
            </>
          )}

          <div className="pl-2 border-l border-slate-200 flex items-center gap-1.5">
            <span className="text-[11px] text-slate-600 hidden xl:inline">
              {user.full_name} <span className="text-indigo-600 font-semibold">({user.role})</span>
            </span>
            <button
              type="button"
              onClick={() => {
                setShowRightPanel((v) => {
                  const next = !v;
                  if (!next) {
                    setSelected(null);
                    setHighlightTarget(null);
                  }
                  return next;
                });
              }}
              title="Toggle Inspector panel"
              aria-label="Toggle inspector panel"
              className={`p-1.5 rounded-lg border cursor-pointer ${showRightPanel ? 'bg-indigo-50 border-indigo-200 text-indigo-600' : 'bg-slate-100 border-slate-200 text-slate-600'
                }`}
            >
              <PanelRight className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => {
                authStorage.clear();
                setUser(null);
              }}
              aria-label="Sign out"
              className="p-1.5 rounded-lg bg-slate-100 hover:bg-rose-50 text-slate-600 hover:text-rose-600 cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </header>

      {/* Layer Bar */}
      <div className="shrink-0 bg-slate-50 border-b border-slate-200 px-3 py-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px]">
        <div className="flex items-center gap-3 text-slate-600">
          <span className="flex items-center gap-1 font-medium text-slate-800">
            <Layers className="w-3.5 h-3.5 text-indigo-600" /> Layers:
          </span>
          {(['rooms', 'tables', 'seats', 'employees', 'assets'] as const).map((key) => (
            <label key={key} className="flex items-center gap-1 cursor-pointer capitalize">
              <input
                type="checkbox"
                checked={layers[key]}
                onChange={(e) => setLayers((l) => ({ ...l, [key]: e.target.checked }))}
                className="rounded border-slate-300 text-indigo-600"
              />
              {key}
            </label>
          ))}
        </div>
        <div className="flex items-center gap-3">
          <label className="flex items-center gap-1.5 text-slate-600 cursor-pointer">
            <input
              type="checkbox"
              checked={showScale}
              onChange={(e) => setShowScale(e.target.checked)}
              className="rounded border-slate-300 text-indigo-600"
            />
            Scale (0.5m)
          </label>
          <label className="flex items-center gap-1.5 text-slate-600 cursor-pointer" title="Magnetically snap to 0.5m grid lines (or hold Shift while dragging)">
            <input
              type="checkbox"
              checked={snapToGrid}
              onChange={(e) => {
                setSnapToGrid(e.target.checked);
                localStorage.setItem('office_mapper_snap_to_grid', String(e.target.checked));
              }}
              className="rounded border-slate-300 text-indigo-600"
            />
            Snap to 0.5m grid
          </label>
          <label className="flex items-center gap-1.5 text-slate-600 cursor-pointer" title="Show Canva-style alignment guide lines and snap to other objects">
            <input
              type="checkbox"
              checked={alignGuides}
              onChange={(e) => {
                setAlignGuides(e.target.checked);
                localStorage.setItem('office_mapper_align_guides', String(e.target.checked));
              }}
              className="rounded border-slate-300 text-indigo-600"
            />
            Align guides
          </label>
          <div className="flex items-center gap-2 pl-2 border-l border-slate-200">
            <label className="flex items-center gap-1.5 text-slate-600 cursor-pointer" title="Toggle 3D ceiling/roof">
              <input
                type="checkbox"
                checked={showRoof}
                onChange={(e) => {
                  setShowRoof(e.target.checked);
                  localStorage.setItem('office_mapper_show_roof', String(e.target.checked));
                }}
                className="rounded border-slate-300 text-indigo-600"
              />
              Roof
            </label>
            {showRoof && (
              <label className="flex items-center gap-1.5 text-[11px] text-slate-500" title="Roof opacity">
                <input
                  type="range"
                  min={5}
                  max={100}
                  step={5}
                  value={Math.round(roofOpacity * 100)}
                  onChange={(e) => {
                    const next = Number(e.target.value) / 100;
                    setRoofOpacity(next);
                    localStorage.setItem('office_mapper_roof_opacity', String(next));
                  }}
                  className="w-16 accent-indigo-600 cursor-pointer"
                />
                <span className="tabular-nums w-8">{Math.round(roofOpacity * 100)}%</span>
              </label>
            )}
          </div>
        </div>
      </div>

      {/* Main 3-column Workspace */}
      <div className="flex-1 flex min-h-0 min-w-0 overflow-hidden relative">
        {showLeftPanel && (
          <div className="h-full shrink-0 max-md:absolute max-md:left-0 max-md:top-0 max-md:bottom-0 max-md:z-30 max-md:shadow-2xl">
            <DirectorySidebar
              employees={employees}
              assets={assets}
              layout={layout}
              selected={selected}
              activeBranchId={branchFilterId === '' ? null : branchFilterId}
              activeBranchName={activeBranchName}
              canEditLayout={user.permissions.can_edit_layout && editMode}
              lockedKeys={lockedKeys}
              onToggleLock={handleToggleLockKey}
              onFocusLocation={focusLocation}
              onSelect={setSelected}
              onDeleteEntity={async (entity) => {
                if (!layout || !entity) return;
                if (entity.kind === 'prop') {
                  await officeMapService.deleteProp(entity.id);
                  setLayout((prev) =>
                    prev ? { ...prev, props: (prev.props ?? []).filter((p) => p.id !== entity.id) } : prev,
                  );
                } else if (entity.kind === 'table') {
                  await officeMapService.deleteTable(entity.id);
                  setLayout((prev) =>
                    prev
                      ? {
                        ...prev,
                        rooms: prev.rooms.map((r) => ({
                          ...r,
                          tables: r.tables.filter((t) => t.id !== entity.id),
                        })),
                      }
                      : prev,
                  );
                } else if (entity.kind === 'room') {
                  const rm = layout.rooms.find((r) => r.id === entity.id);
                  if (rm && rm.tables.length > 0) {
                    window.alert('Remove tables inside the room before deleting it.');
                    return;
                  }
                  await officeMapService.deleteRoom(entity.id);
                  setLayout((prev) =>
                    prev ? { ...prev, rooms: prev.rooms.filter((r) => r.id !== entity.id) } : prev,
                  );
                }
                if (selected && selected.kind === entity.kind && selected.id === entity.id) {
                  setSelected(null);
                }
              }}
              onQuickAddObject={(item) => handleAddPaletteItem(item)}
            />
          </div>
        )}

        {loading && !layout ? (
          <div className="flex-1 flex items-center justify-center text-sm text-slate-500 gap-2">
            <Loader2 className="w-4 h-4 animate-spin text-indigo-600" /> Loading floor layout...
          </div>
        ) : loadError ? (
          <div className="flex-1 flex flex-col items-center justify-center text-sm text-rose-600 gap-2 p-6">
            <AlertTriangle className="w-6 h-6" />
            <span>{loadError}</span>
            <button type="button" onClick={() => loadWorkspace()} className="px-3 py-1.5 rounded-lg bg-slate-200 text-xs text-slate-800 cursor-pointer">
              Retry
            </button>
          </div>
        ) : layout ? (
          <div className={`flex-1 flex min-h-0 min-w-0 ${viewDim === 'both' ? 'flex-col lg:flex-row' : ''}`}>
            {(viewDim === '2d' || viewDim === 'both') && (
              <div className={`flex flex-col min-h-0 min-w-0 ${viewDim === 'both' ? 'flex-1 border-b lg:border-b-0 lg:border-r border-slate-200' : 'flex-1'}`}>
                <FloorCanvas
                  layout={layout}
                  assets={assets}
                  editMode={editMode}
                  showGrid={showGrid}
                  showScale={showScale}
                  snapToGrid={snapToGrid}
                  alignGuides={alignGuides}
                  layers={layers}
                  lockedKeys={lockedKeys}
                  selected={selected}
                  multiSelected={multiSelected}
                  linkedMap={linkedMap}
                  highlightTarget={highlightTarget}
                  focusNonce={focusNonce}
                  onSelect={setSelected}
                  onMultiSelectChange={setMultiSelected}
                  onGroupSelected={handleGroupSelected}
                  onUngroupSelected={handleUngroupSelected}
                  onLinkItems={handleLinkItems}
                  onUnlinkSelected={handleUnlinkSelected}
                  hasClipboard={hasClipboard}
                  onCopySelected={handleCopySelected}
                  onPasteCopied={() => void handlePasteCopied()}
                  onMoveMany={handleMoveMany}
                  onUpdateFloor={updateFloorLocal}
                  onUpdateRoom={updateRoomLocal}
                  onUpdateTable={updateTableLocal}
                  onUpdateProp={updatePropLocal}
                  onDropPaletteItem={handleAddPaletteItem}
                  onDropEmployeeToSeat={
                    user.permissions.can_manage_seating ? handleDropEmployeeToSeat : undefined
                  }
                  onViewportCenterChange={handleViewportCenter2D}
                  onToggleGrid={() => setShowGrid((g) => !g)}
                />
              </div>
            )}
            {(viewDim === '3d' || viewDim === 'both' || viewDim === 'stack') && (
              <div className="flex flex-col flex-1 min-h-0 min-w-0">
                <FloorCanvas3D
                  layout={layout}
                  stackedLayouts={visibleStackedLayouts}
                  hideActiveFloor={isStackView && !!stackFloorOff[layout.id]}
                  stackFloorsOnly={isStackView && stackFloorsOnly}
                  alignStackedFloors={isStackView && alignStackedFloors}
                  stackGroundUp={showAllFloors || viewDim === 'stack'}
                  assets={assets}
                  layers={layers}
                  editMode={editMode && viewDim === '3d'}
                  snapToGrid={snapToGrid}
                  showRoof={showRoof}
                  roofOpacity={roofOpacity}
                  glassStyles={glassStyles}
                  globalGlassStyle={globalGlassStyle}
                  lockedKeys={lockedKeys}
                  selected={selected}
                  highlightTarget={highlightTarget}
                  focusNonce={focusNonce}
                  onSelect={setSelected}
                  onUpdateRoom={updateRoomLocal}
                  onUpdateTable={updateTableLocal}
                  onUpdateProp={updatePropLocal}
                  onDropPaletteItem={handleAddPaletteItem}
                  onDropEmployeeToSeat={
                    user.permissions.can_manage_seating ? handleDropEmployeeToSeat : undefined
                  }
                  onViewportCenterChange={handleViewportCenter3D}
                />
              </div>
            )}
          </div>
        ) : (
          <div className="flex-1 flex items-center justify-center text-sm text-slate-500">
            No floors configured yet.
          </div>
        )}

        {layout && showRightPanel && (
          <div className="h-full shrink-0 max-md:absolute max-md:right-0 max-md:top-0 max-md:bottom-0 max-md:z-30 max-md:shadow-2xl">
            <InspectorPanel
              user={user}
              layout={layout}
              selected={selected}
              employees={employees}
              assets={assets}
              editMode={editMode}
              onClose={() => {
                setSelected(null);
                setHighlightTarget(null);
              }}
              onSelect={setSelected}
              onRefresh={() => loadWorkspace(layout.id)}
              onUpdateFloorLocal={updateFloorLocal}
              onUpdateRoomLocal={updateRoomLocal}
              onUpdateTableLocal={updateTableLocal}
              onUpdateSeatLocal={updateSeatLocal}
              onUpdateSeatsLocal={updateSeatsLocal}
              onUpdatePropLocal={updatePropLocal}
              onOpenAddTableModal={(roomId) => setAddTableRoomId(roomId)}
              glassStyles={glassStyles}
              globalGlassStyle={globalGlassStyle}
              onUpdateGlassStyle={handleUpdateGlassStyle}
              onApplyGlobalGlassStyle={handleApplyGlobalGlassStyle}
              lockedKeys={lockedKeys}
              onToggleLock={handleToggleLockKey}
            />
          </div>
        )}
      </div>

      {showAddRoom && layout && (
        <AddRoomModal
          floorId={layout.id}
          onClose={() => setShowAddRoom(false)}
          onCreate={async (payload) => {
            await officeMapService.createRoom(payload);
            await loadWorkspace(layout.id);
          }}
        />
      )}

      {addTableRoomId && layout && (
        <AddTableModal
          roomId={addTableRoomId}
          onClose={() => setAddTableRoomId(null)}
          onCreate={async (payload) => {
            await officeMapService.createTable(payload);
            await loadWorkspace(layout.id);
          }}
        />
      )}

      {showFloorManager && (
        <FloorManagerModal
          floors={floors}
          activeFloorId={activeFloorId}
          onSelectFloor={(id) => handleFloorChange(id)}
          onRefresh={() => loadWorkspace(activeFloorId ?? undefined)}
          onClose={() => setShowFloorManager(false)}
        />
      )}
    </div>
  );
}

export default App;
