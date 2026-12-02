import React, { useDeferredValue, useEffect, useMemo, useState } from 'react';
import {
  Users,
  Laptop,
  MapPin,
  AlertTriangle,
  CheckCircle2,
  Blocks,
  Wind,
  Trash2,
  Flower2,
  Trees,
  Square,
  PanelLeft,
  Router,
  Printer,
  Table2,
  ArrowUpRight,
  ArrowDownRight,
  ShoppingBag,
  Coffee,
  DoorOpen,
  AppWindow,
  Type,
  Image,
  Lightbulb,
  Layers,
  Lock,
  Unlock,
  Armchair,
  Refrigerator,
  Droplets,
} from 'lucide-react';
import type { EmployeeBrief, AssetDirectoryItem, SelectedEntity, PropType, PropMetadata, OfficeTable, OfficeFloorLayout } from '../types/officeMap';
import { findZoneOrRoomAt } from '../utils/roomZones';

export type PaletteDragItem =
  | { kind: 'room'; name: string; wall_style: 'GLASS' | 'SOLID' | 'OPEN'; room_type: 'WORK_AREA' | 'MEETING' }
  | { kind: 'table'; label: string; table_type: OfficeTable['table_type']; top_seats: number; bottom_seats: number; width: number; height: number }
  | { kind: 'prop'; prop_type: PropType; label: string; width: number; height: number; on_table: boolean; color?: string; metadata?: PropMetadata };

/** Compact drag ghost — avoids Chrome capturing the whole scrollable sidebar as the drag image. */
function setCompactDragImage(e: React.DragEvent, label: string) {
  const ghost = document.createElement('div');
  ghost.textContent = label;
  Object.assign(ghost.style, {
    position: 'fixed',
    top: '-1000px',
    left: '-1000px',
    zIndex: '99999',
    padding: '8px 12px',
    borderRadius: '10px',
    background: '#ffffff',
    border: '1px solid #c7d2fe',
    boxShadow: '0 8px 20px rgba(15,23,42,0.18)',
    font: '600 12px/1.2 system-ui,Segoe UI,sans-serif',
    color: '#0f172a',
    pointerEvents: 'none',
    whiteSpace: 'nowrap',
    maxWidth: '220px',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
  } as CSSStyleDeclaration);
  document.body.appendChild(ghost);
  e.dataTransfer.setDragImage(ghost, 20, 16);
  window.requestAnimationFrame(() => {
    window.requestAnimationFrame(() => ghost.remove());
  });
}

const PALETTE_GROUPS: Array<{
  title: string;
  items: Array<{ id: string; title: string; subtitle: string; icon: React.ReactNode; payload: PaletteDragItem }>;
}> = [
    {
      title: 'Rooms & Partitions',
      items: [
        {
          id: 'room-glass',
          title: 'Glass Room',
          subtitle: 'Black-framed glass wall',
          icon: <PanelLeft className="w-4 h-4 text-sky-600" />,
          payload: { kind: 'room', name: 'Glass Bay', wall_style: 'GLASS', room_type: 'WORK_AREA' },
        },
        {
          id: 'room-solid',
          title: 'Solid Wall Room',
          subtitle: 'Enclosed dry-wall room',
          icon: <Square className="w-4 h-4 text-slate-700" />,
          payload: { kind: 'room', name: 'Private Office', wall_style: 'SOLID', room_type: 'MEETING' },
        },
        {
          id: 'room-zone',
          title: 'Invisible Zone',
          subtitle: 'Free-form named area (no walls)',
          icon: <Square className="w-4 h-4 text-violet-500" />,
          payload: { kind: 'room', name: 'Named Zone', wall_style: 'OPEN', room_type: 'WORK_AREA' },
        },
        {
          id: 'prop-glass-wall',
          title: 'Glass Separation',
          subtitle: 'Standalone glass divider',
          icon: <PanelLeft className="w-4 h-4 text-indigo-600" />,
          payload: { kind: 'prop', prop_type: 'GLASS_WALL', label: 'Glass Partition', width: 220, height: 10, on_table: false },
        },
        {
          id: 'prop-solid-wall',
          title: 'Solid Wall',
          subtitle: 'Full-height solid wall',
          icon: <Square className="w-4 h-4 text-slate-800" />,
          payload: { kind: 'prop', prop_type: 'SOLID_WALL', label: 'Partition Wall', width: 220, height: 12, on_table: false },
        },
        {
          id: 'prop-wall-3-4',
          title: '3/4 Solid Wall',
          subtitle: '75% height solid wall',
          icon: <Square className="w-4 h-4 text-slate-700" />,
          payload: { kind: 'prop', prop_type: 'WALL_3_4', label: '3/4 Wall', width: 220, height: 12, on_table: false },
        },
        {
          id: 'prop-wall-3-4-glass',
          title: '3/4 Wall + Glass',
          subtitle: '3/4 solid wall with 1m framed glass top',
          icon: <PanelLeft className="w-4 h-4 text-cyan-700" />,
          payload: { kind: 'prop', prop_type: 'WALL_3_4_GLASS', label: '3/4 Wall + Glass', width: 220, height: 12, on_table: false },
        },
        {
          id: 'prop-wall-half',
          title: 'Half Wall (1/2)',
          subtitle: '50% height half wall',
          icon: <Square className="w-4 h-4 text-slate-500" />,
          payload: { kind: 'prop', prop_type: 'WALL_HALF', label: 'Half Wall', width: 220, height: 12, on_table: false },
        },
        {
          id: 'prop-wall-quarter',
          title: 'Quarter Wall (1/4)',
          subtitle: '25% height low partition',
          icon: <Square className="w-4 h-4 text-slate-400" />,
          payload: { kind: 'prop', prop_type: 'WALL_QUARTER', label: 'Quarter Wall', width: 220, height: 12, on_table: false },
        },
        {
          id: 'door-single-glass',
          title: 'Single Glass Door',
          subtitle: '1-leaf framed glass door',
          icon: <DoorOpen className="w-4 h-4 text-sky-600" />,
          payload: { kind: 'prop', prop_type: 'DOOR_SINGLE_GLASS', label: 'Single Glass Door', width: 50, height: 10, on_table: false },
        },
        {
          id: 'door-double-glass',
          title: 'Double Glass Door',
          subtitle: '2-leaf framed glass door',
          icon: <DoorOpen className="w-4 h-4 text-indigo-600" />,
          payload: { kind: 'prop', prop_type: 'DOOR_DOUBLE_GLASS', label: 'Double Glass Door', width: 90, height: 10, on_table: false },
        },
        {
          id: 'door-single-wood',
          title: 'Single Wood Door',
          subtitle: '1-leaf solid wood door',
          icon: <DoorOpen className="w-4 h-4 text-amber-700" />,
          payload: { kind: 'prop', prop_type: 'DOOR_SINGLE_WOOD', label: 'Single Wood Door', width: 50, height: 12, on_table: false },
        },
        {
          id: 'door-double-wood',
          title: 'Double Wood Door',
          subtitle: '2-leaf solid wood door',
          icon: <DoorOpen className="w-4 h-4 text-amber-900" />,
          payload: { kind: 'prop', prop_type: 'DOOR_DOUBLE_WOOD', label: 'Double Wood Door', width: 90, height: 12, on_table: false },
        },
        {
          id: 'window-single',
          title: 'Single Window',
          subtitle: '1-pane wall window · resize width',
          icon: <AppWindow className="w-4 h-4 text-sky-500" />,
          payload: {
            kind: 'prop',
            prop_type: 'WINDOW_SINGLE',
            label: 'Single Window',
            width: 80,
            height: 12,
            on_table: false,
            color: '#7dd3fc',
            metadata: { sill_height: 0.9, window_height: 1.2 },
          },
        },
        {
          id: 'window-double',
          title: 'Double Window',
          subtitle: '2-pane wall window · resize width',
          icon: <AppWindow className="w-4 h-4 text-cyan-600" />,
          payload: {
            kind: 'prop',
            prop_type: 'WINDOW_DOUBLE',
            label: 'Double Window',
            width: 140,
            height: 12,
            on_table: false,
            color: '#7dd3fc',
            metadata: { sill_height: 0.9, window_height: 1.2 },
          },
        },
        {
          id: 'prop-stair',
          title: 'Staircase',
          subtitle: 'Multi-step floor stairs',
          icon: <ArrowUpRight className="w-4 h-4 text-amber-700" />,
          payload: { kind: 'prop', prop_type: 'STAIR', label: 'Staircase', width: 120, height: 70, on_table: false },
        },
        {
          id: 'prop-stair-down',
          title: 'Down Staircase',
          subtitle: 'Stairs going down',
          icon: <ArrowDownRight className="w-4 h-4 text-sky-700" />,
          payload: { kind: 'prop', prop_type: 'STAIR_DOWN', label: 'Down Staircase', width: 120, height: 70, on_table: false },
        },
        {
          id: 'prop-wall-text',
          title: '3D Wall Text',
          subtitle: 'Projecting 3D wall lettering',
          icon: <Type className="w-4 h-4 text-indigo-700" />,
          payload: {
            kind: 'prop',
            prop_type: 'WALL_TEXT',
            label: 'Wall Text',
            width: 110,
            height: 16,
            on_table: false,
            color: '#0f172a',
            metadata: { text: 'OFFICE', font: 'sans', font_size: 0.45, depth: 0.08, elevation: 1.8 },
          },
        },
        {
          id: 'prop-wall-logo',
          title: '3D Wall Logo',
          subtitle: 'Projecting 3D wall emblem/logo',
          icon: <Image className="w-4 h-4 text-sky-700" />,
          payload: {
            kind: 'prop',
            prop_type: 'WALL_LOGO',
            label: 'Wall Logo',
            width: 60,
            height: 16,
            on_table: false,
            color: '#2563eb',
            metadata: { font_size: 0.6, depth: 0.08, elevation: 1.8 },
          },
        },
      ],
    },
    {
      title: 'Desks & Tables',
      items: [
        {
          id: 'table-double',
          title: 'Double Desk (2+2)',
          subtitle: 'Adjustable 4-seat pod',
          icon: <Table2 className="w-4 h-4 text-amber-700" />,
          payload: { kind: 'table', label: 'DESK-2x2', table_type: 'DOUBLE', top_seats: 2, bottom_seats: 2, width: 100, height: 75 },
        },
        {
          id: 'table-single',
          title: 'Single Desk (1+0)',
          subtitle: 'Compact 1-seat desk',
          icon: <Table2 className="w-4 h-4 text-amber-600" />,
          payload: { kind: 'table', label: 'DESK-1', table_type: 'SINGLE', top_seats: 1, bottom_seats: 0, width: 100, height: 37.5 },
        },
        {
          id: 'table-single-2',
          title: 'Single Desk (2+0)',
          subtitle: '2-seat single-side desk',
          icon: <Table2 className="w-4 h-4 text-amber-600" />,
          payload: { kind: 'table', label: 'DESK-2x1', table_type: 'SINGLE', top_seats: 2, bottom_seats: 0, width: 100, height: 37.5 },
        },
        {
          id: 'table-bench',
          title: 'Long Bench (4+0)',
          subtitle: 'Wide team bench',
          icon: <Table2 className="w-4 h-4 text-indigo-600" />,
          payload: { kind: 'table', label: 'BENCH-4', table_type: 'BENCH', top_seats: 4, bottom_seats: 0, width: 160, height: 38 },
        },
        {
          id: 'table-round',
          title: 'Round Table',
          subtitle: 'Meeting / discussion',
          icon: <Table2 className="w-4 h-4 text-emerald-600" />,
          payload: { kind: 'table', label: 'CONF-RND', table_type: 'ROUND', top_seats: 2, bottom_seats: 2, width: 80, height: 60 },
        },
        {
          id: 'table-plain',
          title: 'Plain Table (0 Chairs)',
          subtitle: 'Adjustable table, add chairs anywhere',
          icon: <Table2 className="w-4 h-4 text-slate-600" />,
          payload: { kind: 'table', label: 'TABLE', table_type: 'BENCH', top_seats: 0, bottom_seats: 0, width: 100, height: 60 },
        },
        {
          id: 'seat-only',
          title: 'Standalone Seat',
          subtitle: 'Chair only · for non-asset employees',
          icon: <Armchair className="w-4 h-4 text-violet-600" />,
          payload: {
            kind: 'table',
            label: 'SEAT',
            table_type: 'SEAT_ONLY',
            top_seats: 1,
            bottom_seats: 0,
            width: 40,
            height: 40,
          },
        },
      ],
    },
    {
      title: 'Office Props & Fixtures',
      items: [
        {
          id: 'prop-ac',
          title: 'Split AC Unit',
          subtitle: 'Wall-mounted AC',
          icon: <Wind className="w-4 h-4 text-sky-600" />,
          payload: { kind: 'prop', prop_type: 'AC_UNIT', label: 'Split AC', width: 70, height: 20, on_table: false },
        },
        {
          id: 'prop-bin',
          title: 'Waste Basket',
          subtitle: 'Under-desk trash bin',
          icon: <Trash2 className="w-4 h-4 text-slate-600" />,
          payload: { kind: 'prop', prop_type: 'WASTE_BASKET', label: 'Waste Basket', width: 24, height: 24, on_table: false },
        },
        {
          id: 'prop-vase',
          title: 'Flower Vase',
          subtitle: 'Vase with flower (On Table)',
          icon: <Flower2 className="w-4 h-4 text-rose-500" />,
          payload: { kind: 'prop', prop_type: 'FLOWER_VASE', label: 'Flower Vase', width: 22, height: 22, on_table: true },
        },
        {
          id: 'prop-plant',
          title: 'Floor Plant',
          subtitle: 'Potted indoor plant',
          icon: <Trees className="w-4 h-4 text-emerald-600" />,
          payload: { kind: 'prop', prop_type: 'FLOOR_PLANT', label: 'Floor Plant', width: 32, height: 32, on_table: false },
        },
        {
          id: 'prop-router',
          title: 'Wi-Fi Router',
          subtitle: 'Desk network router',
          icon: <Router className="w-4 h-4 text-indigo-600" />,
          payload: { kind: 'prop', prop_type: 'ROUTER', label: 'Wi-Fi Router', width: 26, height: 20, on_table: true },
        },
        {
          id: 'prop-printer',
          title: 'Office Printer',
          subtitle: 'Shared multifunction printer',
          icon: <Printer className="w-4 h-4 text-slate-700" />,
          payload: { kind: 'prop', prop_type: 'PRINTER', label: 'Printer', width: 42, height: 36, on_table: false },
        },
        {
          id: 'prop-vending',
          title: 'Vending Machine',
          subtitle: 'Snack & beverage dispenser',
          icon: <ShoppingBag className="w-4 h-4 text-indigo-600" />,
          payload: { kind: 'prop', prop_type: 'VENDING_MACHINE', label: 'Vending Machine', width: 55, height: 42, on_table: false },
        },
        {
          id: 'prop-coffee',
          title: 'Coffee Machine',
          subtitle: 'Espresso / coffee station',
          icon: <Coffee className="w-4 h-4 text-amber-800" />,
          payload: { kind: 'prop', prop_type: 'COFFEE_MACHINE', label: 'Coffee Machine', width: 26, height: 24, on_table: true },
        },
        {
          id: 'prop-refrigerator',
          title: 'Refrigerator',
          subtitle: 'Office fridge / cooler',
          icon: <Refrigerator className="w-4 h-4 text-sky-700" />,
          payload: { kind: 'prop', prop_type: 'REFRIGERATOR', label: 'Refrigerator', width: 48, height: 42, on_table: false },
        },
        {
          id: 'prop-water-filter',
          title: 'Water Filter',
          subtitle: 'Floor water dispenser',
          icon: <Droplets className="w-4 h-4 text-cyan-600" />,
          payload: { kind: 'prop', prop_type: 'WATER_FILTER', label: 'Water Filter', width: 28, height: 28, on_table: false },
        },
        {
          id: 'prop-ceiling-light',
          title: 'Top Light (LED Panel)',
          subtitle: 'Ceiling light (Warm / White)',
          icon: <Lightbulb className="w-4 h-4 text-amber-500" />,
          payload: {
            kind: 'prop',
            prop_type: 'CEILING_LIGHT',
            label: 'Top Light',
            width: 25,
            height: 25,
            on_table: false,
            color: '#ffffff',
            metadata: { light_tone: 'white' },
          },
        },
      ],
    },
  ];

interface DirectorySidebarProps {
  employees: EmployeeBrief[];
  assets: AssetDirectoryItem[];
  layout?: OfficeFloorLayout | null;
  selected?: SelectedEntity;
  activeBranchId?: number | null;
  activeBranchName?: string;
  canEditLayout: boolean;
  lockedKeys?: Record<string, boolean>;
  onToggleLock?: (key: string) => void;
  onFocusLocation: (target: { floorId: number | null; roomId?: number | null; tableId?: number | null; seatId?: number | null }, select?: SelectedEntity) => void;
  onSelect?: (entity: SelectedEntity) => void;
  onDeleteEntity?: (entity: SelectedEntity) => Promise<void> | void;
  onQuickAddObject: (item: PaletteDragItem) => void;
}

export const DirectorySidebar: React.FC<DirectorySidebarProps> = ({
  employees,
  assets,
  layout,
  selected = null,
  activeBranchId = null,
  activeBranchName = '',
  canEditLayout,
  lockedKeys = {},
  onToggleLock,
  onFocusLocation,
  onSelect,
  onDeleteEntity,
  onQuickAddObject,
}) => {
  const [tab, setTab] = useState<'employees' | 'assets' | 'objects' | 'layers'>('employees');
  const [layerFilter, setLayerFilter] = useState<'all' | 'rooms' | 'tables' | 'props'>('all');
  const [filterText, setFilterText] = useState('');
  const deferredFilterText = useDeferredValue(filterText);
  const [selectedBranch, setSelectedBranch] = useState<string>('');
  const [selectedDepartment, setSelectedDepartment] = useState('');
  const [selectedAssetSegment, setSelectedAssetSegment] = useState('');
  const [onlyUnmapped, setOnlyUnmapped] = useState(false);

  const q = deferredFilterText.trim().toLowerCase();

  const branchOptions = useMemo(
    () =>
      Array.from(new Set(employees.map((e) => (e.branch_name || '').trim()).filter(Boolean))).sort((a, b) =>
        a.localeCompare(b),
      ),
    [employees],
  );

  // Follow the header/floor branch when it changes (unless user already chose All Branches).
  useEffect(() => {
    if (activeBranchName && branchOptions.includes(activeBranchName)) {
      setSelectedBranch(activeBranchName);
    }
  }, [activeBranchId, activeBranchName]); // eslint-disable-line react-hooks/exhaustive-deps

  const departmentOptions = Array.from(
    new Set(
      employees
        .filter((e) => !selectedBranch || (e.branch_name || '').trim() === selectedBranch)
        .map((e) => (e.department_name || '').trim())
        .filter(Boolean),
    ),
  ).sort((a, b) => a.localeCompare(b));

  const assetSegmentOptions = Array.from(
    new Set(assets.map((a) => (a.segment_name || '').trim()).filter(Boolean)),
  ).sort((a, b) => a.localeCompare(b));

  const filteredEmployees = useMemo(
    () =>
      employees.filter((e) => {
        if (onlyUnmapped && e.current_seat) return false;
        if (selectedBranch && (e.branch_name || '').trim() !== selectedBranch) return false;
        if (selectedDepartment && (e.department_name || '').trim() !== selectedDepartment) return false;
        if (!q) return true;
        return (
          e.full_name.toLowerCase().includes(q) ||
          (e.employee_code?.toLowerCase().includes(q) ?? false) ||
          e.department_name.toLowerCase().includes(q) ||
          (e.branch_name || '').toLowerCase().includes(q)
        );
      }),
    [employees, onlyUnmapped, selectedBranch, selectedDepartment, q],
  );

  const filteredAssets = useMemo(
    () =>
      assets.filter((a) => {
        if (onlyUnmapped && a.mapped_location) return false;
        if (selectedAssetSegment && (a.segment_name || '').trim() !== selectedAssetSegment) return false;
        if (!q) return true;
        return (
          a.asset_id.toLowerCase().includes(q) ||
          a.name.toLowerCase().includes(q) ||
          a.segment_name.toLowerCase().includes(q) ||
          (a.serial_number?.toLowerCase().includes(q) ?? false)
        );
      }),
    [assets, onlyUnmapped, selectedAssetSegment, q],
  );

  const layerRooms = (layout?.rooms ?? []).filter((r) => !q || r.name.toLowerCase().includes(q) || r.room_type.toLowerCase().includes(q));
  const layerTables = (layout?.rooms ?? []).flatMap((r) =>
    r.tables
      .filter((t) => !q || t.label.toLowerCase().includes(q) || r.name.toLowerCase().includes(q))
      .map((t) => ({ table: t, roomName: r.name })),
  );
  const layerProps = (layout?.props ?? []).filter(
    (p) => !q || (p.label || '').toLowerCase().includes(q) || p.prop_type.toLowerCase().includes(q),
  );
  const totalLayersCount = (layout?.rooms?.length ?? 0) + (layout?.rooms?.reduce((s, r) => s + r.tables.length, 0) ?? 0) + (layout?.props?.length ?? 0);

  return (
    <aside className="w-64 xl:w-72 shrink-0 bg-white border-r border-slate-200 flex flex-col h-full overflow-hidden">
      <div className="p-3 border-b border-slate-200 space-y-2.5">
        <div className={`grid ${canEditLayout ? 'grid-cols-4' : 'grid-cols-3'} gap-1 bg-slate-100 p-1 rounded-lg border border-slate-200`}>
          <button
            type="button"
            onClick={() => setTab('employees')}
            className={`flex items-center justify-center gap-1 py-1.5 rounded-md text-[10px] font-medium cursor-pointer transition ${tab === 'employees' ? 'bg-white text-indigo-600 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
          >
            <Users className="w-3 h-3 shrink-0" />
            <span className="truncate">Staff ({employees.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setTab('assets')}
            className={`flex items-center justify-center gap-1 py-1.5 rounded-md text-[10px] font-medium cursor-pointer transition ${tab === 'assets' ? 'bg-white text-indigo-600 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
          >
            <Laptop className="w-3 h-3 shrink-0" />
            <span className="truncate">Assets ({assets.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setTab('layers')}
            className={`flex items-center justify-center gap-1 py-1.5 rounded-md text-[10px] font-medium cursor-pointer transition ${tab === 'layers' ? 'bg-white text-indigo-600 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
          >
            <Layers className="w-3 h-3 shrink-0" />
            <span className="truncate">Layers ({totalLayersCount})</span>
          </button>
          {canEditLayout && (
            <button
              type="button"
              onClick={() => setTab('objects')}
              className={`flex items-center justify-center gap-1 py-1.5 rounded-md text-[10px] font-medium cursor-pointer transition ${tab === 'objects' ? 'bg-white text-indigo-600 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                }`}
            >
              <Blocks className="w-3 h-3 shrink-0" />
              <span className="truncate">Objects</span>
            </button>
          )}
        </div>

        {tab === 'layers' ? (
          <>
            <input
              type="text"
              value={filterText}
              onChange={(e) => setFilterText(e.target.value)}
              placeholder="Filter added objects..."
              autoComplete="off"
              className="w-full bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-indigo-500"
            />
            <div className="grid grid-cols-4 gap-1">
              {(['all', 'rooms', 'tables', 'props'] as const).map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setLayerFilter(cat)}
                  className={`py-1 rounded text-[10px] font-medium capitalize border cursor-pointer ${layerFilter === cat
                    ? 'bg-indigo-600 text-white border-indigo-600'
                    : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                    }`}
                >
                  {cat}
                </button>
              ))}
            </div>
          </>
        ) : tab !== 'objects' ? (
          <>
            <input
              value={filterText}
              onChange={(e) => setFilterText(e.target.value)}
              placeholder={tab === 'employees' ? 'Filter staff...' : 'Filter asset ID, serial...'}
              autoComplete="off"
              className="w-full bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-indigo-500 focus:bg-white"
            />
            {tab === 'employees' && branchOptions.length > 0 && (
              <select
                value={selectedBranch}
                onChange={(e) => {
                  setSelectedBranch(e.target.value);
                  setSelectedDepartment('');
                }}
                className="w-full bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs text-slate-900 focus:outline-none focus:border-indigo-500 focus:bg-white"
                aria-label="Filter staff by branch"
              >
                <option value="">All Branches ({employees.length})</option>
                {branchOptions.map((branch) => {
                  const count = employees.filter((e) => (e.branch_name || '').trim() === branch).length;
                  return (
                    <option key={branch} value={branch}>
                      {branch} ({count})
                    </option>
                  );
                })}
              </select>
            )}
            {tab === 'employees' && departmentOptions.length > 0 && (
              <select
                value={selectedDepartment}
                onChange={(e) => setSelectedDepartment(e.target.value)}
                className="w-full bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs text-slate-900 focus:outline-none focus:border-indigo-500 focus:bg-white"
              >
                <option value="">
                  All Departments (
                  {selectedBranch
                    ? employees.filter((e) => (e.branch_name || '').trim() === selectedBranch).length
                    : employees.length}
                  )
                </option>
                {departmentOptions.map((dept) => (
                  <option key={dept} value={dept}>
                    {dept}
                  </option>
                ))}
              </select>
            )}
            {tab === 'assets' && assetSegmentOptions.length > 0 && (
              <select
                value={selectedAssetSegment}
                onChange={(e) => setSelectedAssetSegment(e.target.value)}
                className="w-full bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs text-slate-900 focus:outline-none focus:border-indigo-500 focus:bg-white"
              >
                <option value="">All Asset Categories ({assets.length})</option>
                {assetSegmentOptions.map((seg) => (
                  <option key={seg} value={seg}>
                    {seg}
                  </option>
                ))}
              </select>
            )}
            <label className="flex items-center gap-2 text-[11px] text-slate-600 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={onlyUnmapped}
                onChange={(e) => setOnlyUnmapped(e.target.checked)}
                className="rounded border-slate-300 text-indigo-600"
              />
              {tab === 'employees' ? 'Show unseated only' : 'Show unmapped only'}
            </label>
          </>
        ) : (
          <p className="text-[11px] text-slate-500 leading-snug">
            Drag onto the 2D floor plan or click any item to add it immediately.
          </p>
        )}
      </div>

      <div className="flex-1 overflow-y-auto p-2 space-y-1.5 bg-slate-50/50">
        {tab === 'objects' &&
          PALETTE_GROUPS.map((grp) => (
            <div key={grp.title} className="mb-3">
              <div className="px-1.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                {grp.title}
              </div>
              <div className="grid grid-cols-1 gap-1.5">
                {grp.items.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    draggable
                    onDragStart={(e) => {
                      e.stopPropagation();
                      e.dataTransfer.setData('application/office-palette', JSON.stringify(item.payload));
                      e.dataTransfer.effectAllowed = 'copy';
                      setCompactDragImage(e, item.title);
                    }}
                    onClick={() => onQuickAddObject(item.payload)}
                    className="w-full text-left p-2 rounded-xl bg-white hover:bg-indigo-50/60 border border-slate-200 hover:border-indigo-300 flex items-center gap-2.5 transition cursor-grab active:cursor-grabbing shadow-2xs select-none"
                  >
                    <div className="w-8 h-8 rounded-lg bg-slate-100 flex items-center justify-center shrink-0">
                      {item.icon}
                    </div>
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-slate-900 truncate">{item.title}</div>
                      <div className="text-[10px] text-slate-500 truncate">{item.subtitle}</div>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          ))}

        {tab === 'employees' &&
          filteredEmployees.map((emp) => (
            <button
              key={emp.id}
              type="button"
              draggable
              onDragStart={(e) => {
                e.stopPropagation();
                e.dataTransfer.setData(
                  'application/office-person',
                  JSON.stringify({
                    id: emp.id,
                    full_name: emp.full_name,
                    designation: emp.designation,
                    gender: emp.gender,
                  }),
                );
                e.dataTransfer.effectAllowed = 'copy';
                setCompactDragImage(e, emp.full_name || 'Employee');
              }}
              onClick={() => {
                if (emp.current_seat) {
                  onFocusLocation(
                    {
                      floorId: emp.current_seat.floor_id,
                      roomId: emp.current_seat.room_id,
                      tableId: emp.current_seat.table_id,
                      seatId: emp.current_seat.seat_id,
                    },
                    { kind: 'seat', id: emp.current_seat.seat_id },
                  );
                }
              }}
              className="w-full text-left p-2.5 rounded-xl bg-white hover:bg-indigo-50/40 border border-slate-200 hover:border-indigo-300 transition cursor-grab active:cursor-grabbing shadow-2xs select-none"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-900 truncate">{emp.full_name}</span>
                {emp.employee_code && (
                  <span className="text-[10px] font-mono text-slate-500 shrink-0">{emp.employee_code}</span>
                )}
              </div>
              <div className="text-[11px] text-slate-500 truncate mt-0.5">{emp.designation}</div>
              <div className="mt-1.5 flex items-center gap-1 text-[10px]">
                {emp.current_seat ? (
                  <span className="inline-flex items-center gap-1 text-emerald-700 font-medium">
                    <CheckCircle2 className="w-3 h-3" />
                    {(() => {
                      let roomLabel = emp.current_seat!.room_name;
                      if (layout) {
                        for (const r of layout.rooms) {
                          const t = r.tables.find((tb) => tb.id === emp.current_seat!.table_id);
                          if (t) {
                            const zone = findZoneOrRoomAt(
                              layout.rooms,
                              t.x + t.width / 2,
                              t.y + t.height / 2,
                            );
                            if (zone) roomLabel = zone.name;
                            break;
                          }
                        }
                      }
                      return `${roomLabel} · ${emp.current_seat!.table_label} (${emp.current_seat!.seat_label})`;
                    })()}
                  </span>
                ) : (
                  <span className="text-amber-600 font-medium">Not seated</span>
                )}
              </div>
            </button>
          ))}

        {tab === 'assets' &&
          filteredAssets.map((asset) => (
            <button
              key={asset.id}
              type="button"
              onClick={() => {
                if (asset.mapped_location) {
                  onFocusLocation(
                    {
                      floorId: asset.mapped_location.floor_id,
                      roomId: asset.mapped_location.room_id,
                      tableId: asset.mapped_location.table_id,
                      seatId: asset.mapped_location.seat_id,
                    },
                    { kind: 'asset', id: asset.id },
                  );
                } else {
                  onFocusLocation({ floorId: null }, { kind: 'asset', id: asset.id });
                }
              }}
              className="w-full text-left p-2.5 rounded-xl bg-white hover:bg-indigo-50/40 border border-slate-200 hover:border-indigo-300 transition cursor-pointer shadow-2xs"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-900 truncate">{asset.asset_id}</span>
                <span
                  className={`text-[10px] px-1.5 py-0.5 rounded font-medium ${asset.status === 'MAINTENANCE'
                    ? 'bg-rose-100 text-rose-700'
                    : asset.status === 'ASSIGNED'
                      ? 'bg-indigo-100 text-indigo-700'
                      : 'bg-emerald-100 text-emerald-700'
                    }`}
                >
                  {asset.status}
                </span>
              </div>
              <div className="text-[11px] text-slate-600 truncate mt-0.5">{asset.name}</div>
              <div className="mt-1.5 flex items-center gap-1 text-[10px]">
                {asset.mapped_location ? (
                  <span className="inline-flex items-center gap-1 text-emerald-700 font-medium truncate">
                    <MapPin className="w-3 h-3 shrink-0" />
                    {[
                      (() => {
                        const loc = asset.mapped_location!;
                        if (layout && loc.table_id) {
                          for (const r of layout.rooms) {
                            const t = r.tables.find((tb) => tb.id === loc.table_id);
                            if (t) {
                              const zone = findZoneOrRoomAt(
                                layout.rooms,
                                t.x + t.width / 2,
                                t.y + t.height / 2,
                              );
                              return zone?.name || loc.room_name;
                            }
                          }
                        }
                        return loc.room_name;
                      })(),
                      asset.mapped_location.table_label,
                      asset.mapped_location.seat_label,
                    ]
                      .filter(Boolean)
                      .join(' → ')}
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 text-amber-600 font-medium">
                    <AlertTriangle className="w-3 h-3 shrink-0" />
                    Location not mapped
                  </span>
                )}
              </div>
            </button>
          ))}

        {tab === 'layers' && (
          <div className="space-y-3">
            {totalLayersCount === 0 && (
              <div className="text-xs text-slate-400 text-center py-6">
                No objects added on this floor yet.
              </div>
            )}

            {(layerFilter === 'all' || layerFilter === 'props') && layerProps.length > 0 && (
              <div>
                <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 px-1 mb-1.5">
                  Props & Fixtures ({layerProps.length})
                </div>
                <div className="space-y-1">
                  {layerProps.map((p) => {
                    const isSel = selected?.kind === 'prop' && selected.id === p.id;
                    return (
                      <div
                        key={`layer-prop-${p.id}`}
                        className={`flex items-center gap-1.5 p-2 rounded-lg border transition ${isSel
                          ? 'bg-indigo-50/80 border-indigo-400'
                          : 'bg-white border-slate-200 hover:border-indigo-300 hover:bg-slate-50'
                          }`}
                      >
                        <button
                          type="button"
                          onClick={() => onSelect?.({ kind: 'prop', id: p.id })}
                          className="flex-1 min-w-0 text-left cursor-pointer"
                        >
                          <div className="text-xs font-semibold text-slate-800 truncate">
                            {p.label || p.prop_type.replace(/_/g, ' ')}
                          </div>
                          <div className="text-[10px] text-slate-500 truncate">
                            {p.prop_type.replace(/_/g, ' ')} · {(p.width / 50).toFixed(2)}m × {(p.height / 50).toFixed(2)}m
                          </div>
                        </button>
                        {onToggleLock && (
                          <button
                            type="button"
                            title={lockedKeys[`prop:${p.id}`] ? 'Unlock position' : 'Lock position'}
                            onClick={() => onToggleLock(`prop:${p.id}`)}
                            className={`p-1 rounded cursor-pointer shrink-0 ${
                              lockedKeys[`prop:${p.id}`]
                                ? 'text-amber-600 bg-amber-50 hover:bg-amber-100'
                                : 'text-slate-400 hover:text-slate-700 hover:bg-slate-100'
                            }`}
                          >
                            {lockedKeys[`prop:${p.id}`] ? <Lock className="w-3.5 h-3.5" /> : <Unlock className="w-3.5 h-3.5" />}
                          </button>
                        )}
                        {canEditLayout && onDeleteEntity && (
                          <button
                            type="button"
                            title="Delete object"
                            onClick={() => onDeleteEntity({ kind: 'prop', id: p.id })}
                            className="p-1 rounded text-slate-400 hover:text-rose-600 hover:bg-rose-50 cursor-pointer shrink-0"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {(layerFilter === 'all' || layerFilter === 'tables') && layerTables.length > 0 && (
              <div>
                <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 px-1 mb-1.5">
                  Desks & Tables ({layerTables.length})
                </div>
                <div className="space-y-1">
                  {layerTables.map(({ table: t, roomName }) => {
                    const isSel = selected?.kind === 'table' && selected.id === t.id;
                    return (
                      <div
                        key={`layer-table-${t.id}`}
                        className={`flex items-center gap-1.5 p-2 rounded-lg border transition ${isSel
                          ? 'bg-indigo-50/80 border-indigo-400'
                          : 'bg-white border-slate-200 hover:border-indigo-300 hover:bg-slate-50'
                          }`}
                      >
                        <button
                          type="button"
                          onClick={() => onSelect?.({ kind: 'table', id: t.id })}
                          className="flex-1 min-w-0 text-left cursor-pointer"
                        >
                          <div className="text-xs font-semibold text-slate-800 truncate">{t.label}</div>
                          <div className="text-[10px] text-slate-500 truncate">
                            {roomName} · {t.seats.length} seats
                          </div>
                        </button>
                        {onToggleLock && (
                          <button
                            type="button"
                            title={lockedKeys[`table:${t.id}`] ? 'Unlock position' : 'Lock position'}
                            onClick={() => onToggleLock(`table:${t.id}`)}
                            className={`p-1 rounded cursor-pointer shrink-0 ${
                              lockedKeys[`table:${t.id}`]
                                ? 'text-amber-600 bg-amber-50 hover:bg-amber-100'
                                : 'text-slate-400 hover:text-slate-700 hover:bg-slate-100'
                            }`}
                          >
                            {lockedKeys[`table:${t.id}`] ? <Lock className="w-3.5 h-3.5" /> : <Unlock className="w-3.5 h-3.5" />}
                          </button>
                        )}
                        {canEditLayout && onDeleteEntity && (
                          <button
                            type="button"
                            title="Delete table"
                            onClick={() => onDeleteEntity({ kind: 'table', id: t.id })}
                            className="p-1 rounded text-slate-400 hover:text-rose-600 hover:bg-rose-50 cursor-pointer shrink-0"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {(layerFilter === 'all' || layerFilter === 'rooms') && layerRooms.length > 0 && (
              <div>
                <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 px-1 mb-1.5">
                  Rooms ({layerRooms.length})
                </div>
                <div className="space-y-1">
                  {layerRooms.map((r) => {
                    const isSel = selected?.kind === 'room' && selected.id === r.id;
                    return (
                      <div
                        key={`layer-room-${r.id}`}
                        className={`flex items-center gap-1.5 p-2 rounded-lg border transition ${isSel
                          ? 'bg-indigo-50/80 border-indigo-400'
                          : 'bg-white border-slate-200 hover:border-indigo-300 hover:bg-slate-50'
                          }`}
                      >
                        <button
                          type="button"
                          onClick={() => onSelect?.({ kind: 'room', id: r.id })}
                          className="flex-1 min-w-0 text-left cursor-pointer"
                        >
                          <div className="text-xs font-semibold text-slate-800 truncate">{r.name}</div>
                          <div className="text-[10px] text-slate-500 truncate">
                            {(r.width / 50).toFixed(1)}m × {(r.height / 50).toFixed(1)}m · {r.tables.length} tables
                          </div>
                        </button>
                        {onToggleLock && (
                          <button
                            type="button"
                            title={lockedKeys[`room:${r.id}`] ? 'Unlock position' : 'Lock position'}
                            onClick={() => onToggleLock(`room:${r.id}`)}
                            className={`p-1 rounded cursor-pointer shrink-0 ${
                              lockedKeys[`room:${r.id}`]
                                ? 'text-amber-600 bg-amber-50 hover:bg-amber-100'
                                : 'text-slate-400 hover:text-slate-700 hover:bg-slate-100'
                            }`}
                          >
                            {lockedKeys[`room:${r.id}`] ? <Lock className="w-3.5 h-3.5" /> : <Unlock className="w-3.5 h-3.5" />}
                          </button>
                        )}
                        {canEditLayout && onDeleteEntity && r.tables.length === 0 && (
                          <button
                            type="button"
                            title="Delete empty room"
                            onClick={() => onDeleteEntity({ kind: 'room', id: r.id })}
                            className="p-1 rounded text-slate-400 hover:text-rose-600 hover:bg-rose-50 cursor-pointer shrink-0"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </aside>
  );
};
