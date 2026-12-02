import type {
  AuthUser,
  OfficeFloor,
  OfficeFloorLayout,
  EmployeeBrief,
  AssetDirectoryItem,
  UnifiedSearchResponse,
} from '../types/officeMap';

export type OfficeMapFixture = {
  generated_at?: string;
  mode?: string;
  auth_user: AuthUser;
  companies: Array<{ id: number; name: string }>;
  branches: Array<{ id: number; company: number; name: string; address: string }>;
  floors: OfficeFloor[];
  layouts: Record<string, OfficeFloorLayout>;
  employees: EmployeeBrief[];
  assets: AssetDirectoryItem[];
};

const FIXTURE_URL = '/data/office-map-fixture.json';
const LOCAL_STORAGE_KEY = 'office_mapper_json_fixture_overrides';

/** Enable with VITE_USE_JSON_FIXTURE=true — loads backend dump from public/data. */
export const USE_JSON_FIXTURE =
  String(import.meta.env.VITE_USE_JSON_FIXTURE || '').toLowerCase() === 'true' ||
  String(import.meta.env.VITE_USE_JSON_FIXTURE || '') === '1';

let fixturePromise: Promise<OfficeMapFixture> | null = null;
let mutableFixture: OfficeMapFixture | null = null;

const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

const loadOverrides = (): Partial<OfficeMapFixture> | null => {
  try {
    const raw = localStorage.getItem(LOCAL_STORAGE_KEY);
    return raw ? (JSON.parse(raw) as Partial<OfficeMapFixture>) : null;
  } catch {
    return null;
  }
};

const persistOverrides = (fixture: OfficeMapFixture) => {
  try {
    localStorage.setItem(
      LOCAL_STORAGE_KEY,
      JSON.stringify({
        floors: fixture.floors,
        layouts: fixture.layouts,
        employees: fixture.employees,
        assets: fixture.assets,
      }),
    );
  } catch {
    /* ignore quota */
  }
};

export const loadOfficeMapFixture = async (): Promise<OfficeMapFixture> => {
  if (mutableFixture) return mutableFixture;
  if (!fixturePromise) {
    fixturePromise = fetch(`${FIXTURE_URL}?t=${Date.now()}`)
      .then(async (res) => {
        if (!res.ok) throw new Error(`Failed to load JSON fixture (${res.status})`);
        const base = (await res.json()) as OfficeMapFixture;
        const overrides = loadOverrides();
        mutableFixture = {
          ...base,
          floors: overrides?.floors ?? base.floors,
          layouts: overrides?.layouts ?? base.layouts,
          employees: overrides?.employees ?? base.employees,
          assets: overrides?.assets ?? base.assets,
        };
        return mutableFixture;
      })
      .catch((err) => {
        fixturePromise = null;
        throw err;
      });
  }
  return fixturePromise;
};

export const getFixtureSync = (): OfficeMapFixture | null => mutableFixture;

export const updateFixtureLayout = (floorId: number, layout: OfficeFloorLayout) => {
  if (!mutableFixture) return;
  mutableFixture.layouts[String(floorId)] = clone(layout);
  // Keep floors list version/name in sync when layout includes floor fields
  const floorMeta = layout as OfficeFloorLayout & { id?: number; name?: string; version?: number };
  mutableFixture.floors = mutableFixture.floors.map((f) =>
    Number(f.id) === Number(floorId)
      ? {
          ...f,
          name: floorMeta.name ?? f.name,
          version: floorMeta.version ?? f.version,
          width: (layout as any).width ?? f.width,
          height: (layout as any).height ?? f.height,
        }
      : f,
  );
  persistOverrides(mutableFixture);
};

export const upsertFixtureFloor = (floor: OfficeFloor) => {
  if (!mutableFixture) return floor;
  const idx = mutableFixture.floors.findIndex((f) => Number(f.id) === Number(floor.id));
  if (idx >= 0) mutableFixture.floors[idx] = { ...mutableFixture.floors[idx], ...floor };
  else mutableFixture.floors = [...mutableFixture.floors, floor];
  if (!mutableFixture.layouts[String(floor.id)]) {
    mutableFixture.layouts[String(floor.id)] = {
      ...(floor as any),
      rooms: [],
      props: [],
      asset_locations: [],
    } as OfficeFloorLayout;
  }
  persistOverrides(mutableFixture);
  return floor;
};

export const removeFixtureFloor = (floorId: number) => {
  if (!mutableFixture) return;
  mutableFixture.floors = mutableFixture.floors.filter((f) => Number(f.id) !== Number(floorId));
  delete mutableFixture.layouts[String(floorId)];
  persistOverrides(mutableFixture);
};

export const searchFixture = (q: string): UnifiedSearchResponse => {
  const fixture = mutableFixture;
  if (!fixture || !q.trim()) return { employees: [], assets: [], rooms: [] };
  const needle = q.trim().toLowerCase();

  const employees = fixture.employees
    .filter(
      (e) =>
        (e.full_name || '').toLowerCase().includes(needle) ||
        (e.employee_code || '').toLowerCase().includes(needle) ||
        (e.department_name || '').toLowerCase().includes(needle),
    )
    .slice(0, 15)
    .map((e) => {
      const seat = e.current_seat;
      return {
        type: 'employee' as const,
        id: e.id,
        title: e.full_name,
        subtitle: `${e.designation || e.role}${e.employee_code ? ` · ${e.employee_code}` : ''}`,
        mapped: Boolean(seat),
        floor_id: seat?.floor_id ?? null,
        room_id: seat?.room_id ?? null,
        table_id: seat?.table_id ?? null,
        seat_id: seat?.seat_id ?? null,
        location_label: seat
          ? `${seat.floor_name} → ${seat.room_name} → ${seat.table_label} → ${seat.seat_label}`
          : 'Not seated',
      };
    });

  const assets = fixture.assets
    .filter(
      (a) =>
        (a.asset_id || '').toLowerCase().includes(needle) ||
        (a.name || '').toLowerCase().includes(needle) ||
        (a.segment_name || '').toLowerCase().includes(needle),
    )
    .slice(0, 15)
    .map((a) => {
      const loc = a.mapped_location;
      const parts = [loc?.floor_name, loc?.room_name, loc?.table_label, loc?.seat_label].filter(Boolean);
      return {
        type: 'asset' as const,
        id: a.id,
        asset_id: a.asset_id,
        title: `${a.asset_id} — ${a.name}`,
        subtitle: `${a.segment_name} · ${a.status}`,
        mapped: Boolean(loc),
        floor_id: loc?.floor_id ?? null,
        room_id: loc?.room_id ?? null,
        table_id: loc?.table_id ?? null,
        seat_id: loc?.seat_id ?? null,
        location_label: parts.length ? parts.join(' → ') : 'Location not mapped',
      };
    });

  const rooms: UnifiedSearchResponse['rooms'] = [];
  Object.values(fixture.layouts).forEach((layout) => {
    (layout.rooms || []).forEach((room: any) => {
      const name = String(room.name || '');
      const code = String(room.code || '');
      if (name.toLowerCase().includes(needle) || code.toLowerCase().includes(needle)) {
        rooms.push({
          type: 'room',
          id: room.id,
          title: name,
          subtitle: layout.name,
          mapped: true,
          floor_id: layout.id,
          room_id: room.id,
          table_id: null,
          seat_id: null,
          location_label: `${layout.name} → ${name}`,
        });
      }
    });
  });

  return { employees, assets, rooms: rooms.slice(0, 15) };
};

export const nextFixtureId = (items: Array<{ id: number }>) =>
  Math.max(0, ...items.map((i) => Number(i.id) || 0)) + 1;

export const resetFixtureOverrides = () => {
  localStorage.removeItem(LOCAL_STORAGE_KEY);
  mutableFixture = null;
  fixturePromise = null;
};
