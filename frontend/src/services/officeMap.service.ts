import axios from 'axios';
import type {
  AuthUser,
  OfficeFloor,
  OfficeFloorLayout,
  OfficeRoom,
  OfficeTable,
  OfficeSeat,
  OfficeProp,
  PropMetadata,
  TableGroup,
  EmployeeBrief,
  AssetDirectoryItem,
  UnifiedSearchResponse,
  EmployeeSeatAssignment,
  AssetLocation,
} from '../types/officeMap';
import {
  USE_JSON_FIXTURE,
  loadOfficeMapFixture,
  updateFixtureLayout,
  upsertFixtureFloor,
  removeFixtureFloor,
  searchFixture,
  nextFixtureId,
  getFixtureSync,
} from './officeMapFixture';

const TOKEN_KEY = 'office_mapper_access_token';
const REFRESH_TOKEN_KEY = 'office_mapper_refresh_token';
const USER_KEY = 'office_mapper_user';
const API_BASE_URL = import.meta.env.VITE_API_URL || '/api/v1';

export const UNAUTHORIZED_EVENT = 'office-mapper:unauthorized';

export const api = axios.create({
  baseURL: API_BASE_URL,
  headers: { 'Content-Type': 'application/json' },
});

api.interceptors.request.use((config) => {
  const token = localStorage.getItem(TOKEN_KEY);
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

let refreshPromise: Promise<string> | null = null;

const refreshAccessToken = (): Promise<string> => {
  if (!refreshPromise) {
    const refresh = localStorage.getItem(REFRESH_TOKEN_KEY);
    if (!refresh) {
      return Promise.reject(new Error('No refresh token'));
    }
    refreshPromise = axios
      .post<{ access: string; refresh?: string }>(`${API_BASE_URL}/auth/refresh/`, { refresh })
      .then((res) => {
        const { access, refresh: nextRefresh } = res.data;
        if (!access) throw new Error('Refresh response missing access token');
        localStorage.setItem(TOKEN_KEY, access);
        if (nextRefresh) localStorage.setItem(REFRESH_TOKEN_KEY, nextRefresh);
        return access;
      })
      .finally(() => {
        refreshPromise = null;
      });
  }
  return refreshPromise;
};

api.interceptors.response.use(
  (response) => response,
  async (error) => {
    const originalRequest = error.config as (typeof error.config & { _retry?: boolean }) | undefined;
    const url = originalRequest?.url || '';
    const isAuthEndpoint = url.includes('/auth/login/') || url.includes('/auth/refresh/');

    if (error.response?.status === 401 && originalRequest && !originalRequest._retry && !isAuthEndpoint) {
      originalRequest._retry = true;
      try {
        const access = await refreshAccessToken();
        originalRequest.headers = originalRequest.headers || {};
        originalRequest.headers.Authorization = `Bearer ${access}`;
        return api(originalRequest);
      } catch {
        authStorage.clear();
        window.dispatchEvent(new Event(UNAUTHORIZED_EVENT));
      }
    }
    return Promise.reject(error);
  },
);

export const authStorage = {
  getToken: () => localStorage.getItem(TOKEN_KEY),
  getUser: (): AuthUser | null => {
    const token = localStorage.getItem(TOKEN_KEY);
    const raw = localStorage.getItem(USER_KEY);
    if (!token || !raw) return null;
    try {
      return JSON.parse(raw) as AuthUser;
    } catch {
      return null;
    }
  },
  setSession: (token: string, user: AuthUser, refreshToken?: string) => {
    localStorage.setItem(TOKEN_KEY, token);
    if (refreshToken) {
      localStorage.setItem(REFRESH_TOKEN_KEY, refreshToken);
    }
    localStorage.setItem(USER_KEY, JSON.stringify(user));
  },
  clear: () => {
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(REFRESH_TOKEN_KEY);
    localStorage.removeItem(USER_KEY);
  },
};

const ensureFixture = async () => loadOfficeMapFixture();

const findSeatInLayouts = (seatId: number) => {
  const fixture = getFixtureSync();
  if (!fixture) return null;
  for (const layout of Object.values(fixture.layouts)) {
    for (const room of layout.rooms || []) {
      for (const table of room.tables || []) {
        const seat = (table.seats || []).find((s) => Number(s.id) === Number(seatId));
        if (seat) {
          return { layout, room, table, seat };
        }
      }
    }
  }
  return null;
};

export const officeMapService = {
  /** True when frontend serves data from public/data/office-map-fixture.json */
  isJsonFixtureMode: USE_JSON_FIXTURE,

  login: async (username: string, password: string) => {
    if (USE_JSON_FIXTURE) {
      const fixture = await ensureFixture();
      const user = fixture.auth_user;
      authStorage.setSession('json-fixture-token', user, 'json-fixture-refresh');
      return user;
    }
    const { data } = await api.post<{ access: string; refresh?: string; user: AuthUser }>('/auth/login/', {
      username,
      password,
    });
    authStorage.setSession(data.access, data.user, data.refresh);
    return data.user;
  },
  me: async () => {
    if (USE_JSON_FIXTURE) {
      const fixture = await ensureFixture();
      return fixture.auth_user;
    }
    const { data } = await api.get<AuthUser>('/auth/me/');
    return data;
  },
  getCompanies: async () => {
    if (USE_JSON_FIXTURE) {
      const fixture = await ensureFixture();
      return fixture.companies;
    }
    const { data } = await api.get('/master/companies/');
    return data.results ?? data;
  },
  getBranches: async (): Promise<Array<{ id: number; company: number; name: string; address: string }>> => {
    if (USE_JSON_FIXTURE) {
      const fixture = await ensureFixture();
      return fixture.branches;
    }
    const { data } = await api.get('/master/branches/');
    return data.results ?? data;
  },
  getFloors: async (): Promise<OfficeFloor[]> => {
    if (USE_JSON_FIXTURE) {
      const fixture = await ensureFixture();
      return fixture.floors;
    }
    const { data } = await api.get('/office-map/floors/');
    return data.results ?? data;
  },
  createFloor: async (payload: Partial<OfficeFloor> & { branch_name?: string }) => {
    if (USE_JSON_FIXTURE) {
      const fixture = await ensureFixture();
      const id = nextFixtureId(fixture.floors);
      const company = fixture.companies[0];
      const branch =
        fixture.branches.find((b) => Number(b.id) === Number(payload.branch)) ||
        fixture.branches.find((b) => b.name === payload.branch_name) ||
        fixture.branches[0];
      const floor: OfficeFloor = {
        id,
        company: Number(payload.company || company?.id || 1),
        company_name: company?.name || 'Company',
        branch: branch?.id ?? null,
        branch_name: payload.branch_name || branch?.name || '',
        name: payload.name || `Floor ${id}`,
        code: payload.code || `F${id}`,
        level_number: payload.level_number ?? 1,
        sort_order: payload.sort_order ?? id,
        width: payload.width ?? 40,
        height: payload.height ?? 30,
        ceiling_height: payload.ceiling_height ?? 3.2,
        floor_color: payload.floor_color || '#d4d4d8',
        version: 1,
        is_active: true,
        room_count: 0,
      };
      upsertFixtureFloor(floor);
      return floor;
    }
    const { data } = await api.post<OfficeFloor>('/office-map/floors/', payload);
    return data;
  },
  updateFloor: async (floorId: number, payload: Partial<OfficeFloor> & { branch_name?: string }) => {
    if (USE_JSON_FIXTURE) {
      const fixture = await ensureFixture();
      const current = fixture.floors.find((f) => Number(f.id) === Number(floorId));
      if (!current) throw new Error('Floor not found in JSON fixture');
      const updated = { ...current, ...payload, id: floorId };
      upsertFixtureFloor(updated);
      return updated;
    }
    const { data } = await api.patch<OfficeFloor>(`/office-map/floors/${floorId}/`, payload);
    return data;
  },
  deleteFloor: async (floorId: number, force = false) => {
    if (USE_JSON_FIXTURE) {
      removeFixtureFloor(floorId);
      return;
    }
    await api.delete(`/office-map/floors/${floorId}/${force ? '?force=true' : ''}`);
  },
  getFloorLayout: async (floorId: number): Promise<OfficeFloorLayout> => {
    if (USE_JSON_FIXTURE) {
      const fixture = await ensureFixture();
      const layout = fixture.layouts[String(floorId)];
      if (!layout) throw new Error(`Layout for floor ${floorId} not found in JSON fixture`);
      return JSON.parse(JSON.stringify(layout)) as OfficeFloorLayout;
    }
    const { data } = await api.get<OfficeFloorLayout>(`/office-map/floors/${floorId}/layout/`);
    return data;
  },
  saveFloorLayout: async (
    floorId: number,
    payload: {
      version: number;
      summary?: string;
      floor?: {
        name?: string;
        width?: number;
        height?: number;
        ceiling_height?: number;
        floor_color?: string;
        level_number?: number;
        sort_order?: number;
      };
      rooms: Array<{
        id: number;
        name: string;
        wall_style?: string;
        room_type?: string;
        wall_height?: number;
        color?: string;
        group_key?: string;
        x: number;
        y: number;
        width: number;
        height: number;
      }>;
      tables: Array<{
        id: number;
        room: number;
        group: number | null;
        label?: string;
        color?: string;
        group_key?: string;
        x: number;
        y: number;
        width: number;
        height: number;
        rotation: number;
        z_index: number;
      }>;
      seats: Array<{ id: number; rel_x: number; rel_y: number; rotation: number; color?: string }>;
      props?: Array<{
        id: number;
        x: number;
        y: number;
        width: number;
        height: number;
        rotation: number;
        on_table: boolean;
        color?: string;
        group_key?: string;
        label?: string;
        metadata?: PropMetadata;
      }>;
    },
  ): Promise<OfficeFloorLayout> => {
    if (USE_JSON_FIXTURE) {
      const fixture = await ensureFixture();
      const current = fixture.layouts[String(floorId)];
      if (!current) throw new Error(`Layout for floor ${floorId} not found in JSON fixture`);
      if (payload.version != null && current.version != null && Number(payload.version) !== Number(current.version)) {
        const err: any = new Error('Layout conflict');
        err.response = { status: 409, data: { current_version: current.version } };
        throw err;
      }

      // Apply geometric updates onto the existing nested layout (keeps seats/assets/assignments)
      const roomById = new Map((current.rooms || []).map((r) => [Number(r.id), r]));
      const nextRooms = payload.rooms.map((pr) => {
        const existing = roomById.get(Number(pr.id));
        const tables = (existing?.tables || []).map((t) => {
          const pt = payload.tables.find((x) => Number(x.id) === Number(t.id));
          if (!pt) return t;
          const seats = (t.seats || []).map((s) => {
            const ps = payload.seats.find((x) => Number(x.id) === Number(s.id));
            return ps
              ? {
                  ...s,
                  rel_x: ps.rel_x,
                  rel_y: ps.rel_y,
                  rotation: ps.rotation,
                  color: ps.color ?? s.color,
                }
              : s;
          });
          return {
            ...t,
            room: pt.room,
            group: pt.group,
            label: pt.label ?? t.label,
            color: pt.color ?? t.color,
            group_key: pt.group_key ?? t.group_key,
            x: pt.x,
            y: pt.y,
            width: pt.width,
            height: pt.height,
            rotation: pt.rotation,
            z_index: pt.z_index,
            seats,
          };
        });
        return {
          ...(existing || ({} as OfficeRoom)),
          id: pr.id,
          floor: floorId,
          name: pr.name,
          wall_style: (pr.wall_style as OfficeRoom['wall_style']) || existing?.wall_style || 'SOLID',
          room_type: (pr.room_type as OfficeRoom['room_type']) || existing?.room_type || 'WORK_AREA',
          wall_height: pr.wall_height ?? existing?.wall_height ?? 3,
          color: pr.color ?? existing?.color ?? '#94a3b8',
          group_key: pr.group_key ?? existing?.group_key,
          x: pr.x,
          y: pr.y,
          width: pr.width,
          height: pr.height,
          is_active: true,
          table_groups: existing?.table_groups || [],
          tables,
          assets: existing?.assets || [],
          code: existing?.code || `R${pr.id}`,
        } as OfficeRoom;
      });

      const nextProps = (payload.props || []).map((pp) => {
        const existing = (current.props || []).find((p) => Number(p.id) === Number(pp.id));
        return {
          ...(existing || ({} as OfficeProp)),
          id: pp.id,
          floor: floorId,
          x: pp.x,
          y: pp.y,
          width: pp.width,
          height: pp.height,
          rotation: pp.rotation,
          on_table: pp.on_table,
          color: pp.color ?? existing?.color ?? '#64748b',
          group_key: pp.group_key ?? existing?.group_key,
          label: pp.label ?? existing?.label ?? '',
          metadata: pp.metadata ?? existing?.metadata,
          is_active: true,
          prop_type: existing?.prop_type || 'SOLID_WALL',
          room: existing?.room ?? null,
          table: existing?.table ?? null,
        } as OfficeProp;
      });

      const nextLayout: OfficeFloorLayout = {
        ...current,
        ...payload.floor,
        version: Number(current.version || 1) + 1,
        rooms: nextRooms,
        props: nextProps.length ? nextProps : current.props,
      };
      updateFixtureLayout(floorId, nextLayout);
      return JSON.parse(JSON.stringify(nextLayout)) as OfficeFloorLayout;
    }
    const { data } = await api.post<OfficeFloorLayout>(`/office-map/floors/${floorId}/save_layout/`, payload);
    return data;
  },
  createRoom: async (payload: Partial<OfficeRoom>) => {
    if (USE_JSON_FIXTURE) {
      const fixture = await ensureFixture();
      const floorId = Number(payload.floor);
      const layout = fixture.layouts[String(floorId)];
      if (!layout) throw new Error('Floor layout missing in JSON fixture');
      const id = nextFixtureId(layout.rooms || []);
      const room = {
        id,
        floor: floorId,
        name: payload.name || `Room ${id}`,
        code: payload.code || `R${id}`,
        room_type: payload.room_type || 'WORK_AREA',
        wall_style: payload.wall_style || 'SOLID',
        x: payload.x ?? 1,
        y: payload.y ?? 1,
        width: payload.width ?? 6,
        height: payload.height ?? 4,
        wall_height: payload.wall_height ?? 3,
        color: payload.color || '#94a3b8',
        group_key: payload.group_key,
        is_active: true,
        table_groups: [],
        tables: [],
        assets: [],
      } as OfficeRoom;
      layout.rooms = [...(layout.rooms || []), room];
      updateFixtureLayout(floorId, layout);
      return room;
    }
    const { data } = await api.post<OfficeRoom>('/office-map/rooms/', payload);
    return data;
  },
  updateRoom: async (roomId: number, payload: Partial<OfficeRoom>) => {
    if (USE_JSON_FIXTURE) {
      const fixture = await ensureFixture();
      for (const [floorId, layout] of Object.entries(fixture.layouts)) {
        const idx = (layout.rooms || []).findIndex((r) => Number(r.id) === Number(roomId));
        if (idx >= 0) {
          layout.rooms[idx] = { ...layout.rooms[idx], ...payload, id: roomId };
          updateFixtureLayout(Number(floorId), layout);
          return layout.rooms[idx];
        }
      }
      throw new Error('Room not found in JSON fixture');
    }
    const { data } = await api.patch<OfficeRoom>(`/office-map/rooms/${roomId}/`, payload);
    return data;
  },
  deleteRoom: async (roomId: number) => {
    if (USE_JSON_FIXTURE) {
      const fixture = await ensureFixture();
      for (const [floorId, layout] of Object.entries(fixture.layouts)) {
        const before = layout.rooms?.length || 0;
        layout.rooms = (layout.rooms || []).filter((r) => Number(r.id) !== Number(roomId));
        if ((layout.rooms?.length || 0) !== before) {
          updateFixtureLayout(Number(floorId), layout);
          return;
        }
      }
      return;
    }
    await api.delete(`/office-map/rooms/${roomId}/`);
  },
  createProp: async (payload: Partial<OfficeProp>) => {
    if (USE_JSON_FIXTURE) {
      const fixture = await ensureFixture();
      const floorId = Number(payload.floor);
      const layout = fixture.layouts[String(floorId)];
      if (!layout) throw new Error('Floor layout missing in JSON fixture');
      const id = nextFixtureId(layout.props || []);
      const prop = {
        id,
        floor: floorId,
        room: payload.room ?? null,
        table: payload.table ?? null,
        prop_type: payload.prop_type || 'SOLID_WALL',
        label: payload.label || '',
        x: payload.x ?? 0,
        y: payload.y ?? 0,
        width: payload.width ?? 1,
        height: payload.height ?? 1,
        rotation: payload.rotation ?? 0,
        on_table: Boolean(payload.on_table),
        color: payload.color || '#64748b',
        group_key: payload.group_key,
        metadata: payload.metadata,
        is_active: true,
      } as OfficeProp;
      layout.props = [...(layout.props || []), prop];
      updateFixtureLayout(floorId, layout);
      return prop;
    }
    const { data } = await api.post<OfficeProp>('/office-map/props/', payload);
    return data;
  },
  updateProp: async (propId: number, payload: Partial<OfficeProp>) => {
    if (USE_JSON_FIXTURE) {
      const fixture = await ensureFixture();
      for (const [floorId, layout] of Object.entries(fixture.layouts)) {
        const idx = (layout.props || []).findIndex((p) => Number(p.id) === Number(propId));
        if (idx >= 0) {
          layout.props[idx] = { ...layout.props[idx], ...payload, id: propId };
          updateFixtureLayout(Number(floorId), layout);
          return layout.props[idx];
        }
      }
      throw new Error('Prop not found in JSON fixture');
    }
    const { data } = await api.patch<OfficeProp>(`/office-map/props/${propId}/`, payload);
    return data;
  },
  deleteProp: async (propId: number) => {
    if (USE_JSON_FIXTURE) {
      const fixture = await ensureFixture();
      for (const [floorId, layout] of Object.entries(fixture.layouts)) {
        const before = layout.props?.length || 0;
        layout.props = (layout.props || []).filter((p) => Number(p.id) !== Number(propId));
        if ((layout.props?.length || 0) !== before) {
          updateFixtureLayout(Number(floorId), layout);
          return;
        }
      }
      return;
    }
    await api.delete(`/office-map/props/${propId}/`);
  },
  createTable: async (
    payload: Partial<OfficeTable> & {
      top_seats?: number;
      bottom_seats?: number;
      left_seats?: number;
      right_seats?: number;
    },
  ) => {
    if (USE_JSON_FIXTURE) {
      const fixture = await ensureFixture();
      for (const [floorId, layout] of Object.entries(fixture.layouts)) {
        const room = (layout.rooms || []).find((r) => Number(r.id) === Number(payload.room));
        if (!room) continue;
        const id = nextFixtureId((layout.rooms || []).flatMap((r) => r.tables || []));
        const table = {
          id,
          room: Number(payload.room),
          group: payload.group ?? null,
          group_name: null,
          group_color: null,
          label: payload.label || `T${id}`,
          table_type: payload.table_type || 'DOUBLE',
          x: payload.x ?? 0,
          y: payload.y ?? 0,
          width: payload.width ?? 1.4,
          height: payload.height ?? 0.7,
          rotation: payload.rotation ?? 0,
          z_index: payload.z_index ?? 1,
          color: payload.color || '#cbd5e1',
          group_key: payload.group_key,
          is_active: true,
          seats: [],
          assets: [],
        } as OfficeTable;
        room.tables = [...(room.tables || []), table];
        updateFixtureLayout(Number(floorId), layout);
        return table;
      }
      throw new Error('Room not found in JSON fixture');
    }
    const { data } = await api.post<OfficeTable>('/office-map/tables/', payload);
    return data;
  },
  updateTable: async (tableId: number, payload: Partial<OfficeTable>) => {
    if (USE_JSON_FIXTURE) {
      const fixture = await ensureFixture();
      for (const [floorId, layout] of Object.entries(fixture.layouts)) {
        for (const room of layout.rooms || []) {
          const idx = (room.tables || []).findIndex((t) => Number(t.id) === Number(tableId));
          if (idx >= 0) {
            room.tables[idx] = { ...room.tables[idx], ...payload, id: tableId };
            updateFixtureLayout(Number(floorId), layout);
            return room.tables[idx];
          }
        }
      }
      throw new Error('Table not found in JSON fixture');
    }
    const { data } = await api.patch<OfficeTable>(`/office-map/tables/${tableId}/`, payload);
    return data;
  },
  duplicateTable: async (tableId: number) => {
    if (USE_JSON_FIXTURE) {
      const fixture = await ensureFixture();
      for (const [floorId, layout] of Object.entries(fixture.layouts)) {
        for (const room of layout.rooms || []) {
          const source = (room.tables || []).find((t) => Number(t.id) === Number(tableId));
          if (!source) continue;
          const id = nextFixtureId((layout.rooms || []).flatMap((r) => r.tables || []));
          const copy = {
            ...JSON.parse(JSON.stringify(source)),
            id,
            label: `${source.label} copy`,
            x: source.x + 0.5,
            y: source.y + 0.5,
            seats: (source.seats || []).map((s, i) => ({ ...s, id: id * 1000 + i + 1, table: id })),
          } as OfficeTable;
          room.tables = [...(room.tables || []), copy];
          updateFixtureLayout(Number(floorId), layout);
          return copy;
        }
      }
      throw new Error('Table not found in JSON fixture');
    }
    const { data } = await api.post<OfficeTable>(`/office-map/tables/${tableId}/duplicate/`);
    return data;
  },
  deleteTable: async (tableId: number) => {
    if (USE_JSON_FIXTURE) {
      const fixture = await ensureFixture();
      for (const [floorId, layout] of Object.entries(fixture.layouts)) {
        for (const room of layout.rooms || []) {
          const before = room.tables?.length || 0;
          room.tables = (room.tables || []).filter((t) => Number(t.id) !== Number(tableId));
          if ((room.tables?.length || 0) !== before) {
            updateFixtureLayout(Number(floorId), layout);
            return;
          }
        }
      }
      return;
    }
    await api.delete(`/office-map/tables/${tableId}/`);
  },
  generateSeats: async (
    tableId: number,
    counts: {
      top_seats?: number;
      bottom_seats?: number;
      left_seats?: number;
      right_seats?: number;
      gap?: number;
    },
  ) => {
    if (USE_JSON_FIXTURE) {
      // Keep existing seats in JSON mode; full seat regen still available via API backend.
      const hit = findSeatInLayouts(0);
      void hit;
      void counts;
      const fixture = await ensureFixture();
      for (const layout of Object.values(fixture.layouts)) {
        for (const room of layout.rooms || []) {
          const table = (room.tables || []).find((t) => Number(t.id) === Number(tableId));
          if (table) return table.seats || [];
        }
      }
      return [] as OfficeSeat[];
    }
    const { data } = await api.post<OfficeSeat[]>(`/office-map/tables/${tableId}/generate_seats/`, counts);
    return data;
  },
  deleteSeat: async (seatId: number) => {
    if (USE_JSON_FIXTURE) {
      const fixture = await ensureFixture();
      for (const [floorId, layout] of Object.entries(fixture.layouts)) {
        for (const room of layout.rooms || []) {
          for (const table of room.tables || []) {
            const before = table.seats?.length || 0;
            table.seats = (table.seats || []).filter((s) => Number(s.id) !== Number(seatId));
            if ((table.seats?.length || 0) !== before) {
              updateFixtureLayout(Number(floorId), layout);
              return;
            }
          }
        }
      }
      return;
    }
    await api.delete(`/office-map/seats/${seatId}/`);
  },
  createTableGroup: async (payload: Partial<TableGroup>) => {
    if (USE_JSON_FIXTURE) {
      return {
        id: Date.now(),
        room: Number(payload.room || 0),
        name: payload.name || 'Group',
        code: payload.code || 'G',
        color: payload.color || '#6366f1',
        is_active: true,
      } as TableGroup;
    }
    const { data } = await api.post<TableGroup>('/office-map/table-groups/', payload);
    return data;
  },
  dissolveTableGroup: async (groupId: number) => {
    if (USE_JSON_FIXTURE) return;
    await api.post(`/office-map/table-groups/${groupId}/dissolve/`);
  },
  assignEmployee: async (employee_id: number, seat_id: number, reason = '', replace_existing = false) => {
    if (USE_JSON_FIXTURE) {
      void replace_existing;
      const fixture = await ensureFixture();
      const hit = findSeatInLayouts(seat_id);
      const emp = fixture.employees.find((e) => Number(e.id) === Number(employee_id));
      if (!hit || !emp) throw new Error('Employee or seat not found in JSON fixture');
      const assignment = {
        id: Date.now(),
        employee: employee_id,
        employee_detail: emp,
        seat: seat_id,
        seat_label: hit.seat.seat_label,
        table_label: hit.table.label,
        room_name: hit.room.name,
        floor_name: hit.layout.name,
        reason,
        started_at: new Date().toISOString(),
        ended_at: null,
        is_active: true,
        assigned_by_name: 'JSON Fixture',
      } as EmployeeSeatAssignment;
      hit.seat.current_assignment = assignment;
      emp.current_seat = {
        assignment_id: assignment.id,
        seat_id,
        seat_label: hit.seat.seat_label,
        table_id: hit.table.id,
        table_label: hit.table.label,
        room_id: hit.room.id,
        room_name: hit.room.name,
        floor_id: hit.layout.id,
        floor_name: hit.layout.name,
      };
      updateFixtureLayout(hit.layout.id, hit.layout);
      return assignment;
    }
    const { data } = await api.post<EmployeeSeatAssignment>('/office-map/assignments/assign/', {
      employee_id,
      seat_id,
      reason,
      replace_existing,
    });
    return data;
  },
  moveEmployee: async (employee_id: number, target_seat_id: number, reason = '') => {
    if (USE_JSON_FIXTURE) {
      return officeMapService.assignEmployee(employee_id, target_seat_id, reason, true);
    }
    const { data } = await api.post<EmployeeSeatAssignment>('/office-map/assignments/move/', {
      employee_id,
      target_seat_id,
      reason,
    });
    return data;
  },
  placeOrSwapEmployee: async (employee_id: number, target_seat_id: number, reason = '') => {
    if (USE_JSON_FIXTURE) {
      return officeMapService.assignEmployee(employee_id, target_seat_id, reason, true);
    }
    const { data } = await api.post<EmployeeSeatAssignment>('/office-map/assignments/place_or_swap/', {
      employee_id,
      target_seat_id,
      reason,
    });
    return data;
  },
  swapSeats: async (seat_a_id: number, seat_b_id: number, reason = '') => {
    if (USE_JSON_FIXTURE) {
      const a = findSeatInLayouts(seat_a_id);
      const b = findSeatInLayouts(seat_b_id);
      if (!a || !b) throw new Error('Seats not found in JSON fixture');
      const tmp = a.seat.current_assignment;
      a.seat.current_assignment = b.seat.current_assignment;
      b.seat.current_assignment = tmp;
      updateFixtureLayout(a.layout.id, a.layout);
      if (a.layout.id !== b.layout.id) updateFixtureLayout(b.layout.id, b.layout);
      return (b.seat.current_assignment || a.seat.current_assignment) as EmployeeSeatAssignment;
    }
    const { data } = await api.post<EmployeeSeatAssignment>('/office-map/assignments/swap/', {
      seat_a_id,
      seat_b_id,
      reason,
    });
    return data;
  },
  unassignSeat: async (seat_id: number, reason = '') => {
    if (USE_JSON_FIXTURE) {
      void reason;
      const fixture = await ensureFixture();
      const hit = findSeatInLayouts(seat_id);
      if (!hit) throw new Error('Seat not found in JSON fixture');
      const prev = hit.seat.current_assignment;
      const empId = prev?.employee;
      hit.seat.current_assignment = null;
      if (empId) {
        const emp = fixture.employees.find((e) => Number(e.id) === Number(empId));
        if (emp) emp.current_seat = null;
      }
      updateFixtureLayout(hit.layout.id, hit.layout);
      return prev as EmployeeSeatAssignment;
    }
    const { data } = await api.post<EmployeeSeatAssignment>('/office-map/assignments/unassign/', {
      seat_id,
      reason,
    });
    return data;
  },
  getAssignmentHistory: async (params: { seat_id?: number; employee_id?: number }) => {
    if (USE_JSON_FIXTURE) {
      void params;
      return [] as EmployeeSeatAssignment[];
    }
    const { data } = await api.get<EmployeeSeatAssignment[]>('/office-map/assignments/history/', { params });
    return data;
  },
  placeAsset: async (
    asset_id: number,
    location_type: 'SEAT' | 'TABLE' | 'ROOM' | 'FLOOR',
    target_id: number,
    notes = '',
  ) => {
    if (USE_JSON_FIXTURE) {
      const fixture = await ensureFixture();
      const asset = fixture.assets.find((a) => Number(a.id) === Number(asset_id));
      if (!asset) throw new Error('Asset not found in JSON fixture');
      const loc = {
        id: Date.now(),
        asset: asset_id,
        asset_detail: asset,
        location_type,
        seat: location_type === 'SEAT' ? target_id : null,
        table: location_type === 'TABLE' ? target_id : null,
        room: location_type === 'ROOM' ? target_id : null,
        floor: location_type === 'FLOOR' ? target_id : null,
        floor_name: null,
        room_name: null,
        table_label: null,
        seat_label: null,
        x: null,
        y: null,
        notes,
        started_at: new Date().toISOString(),
        ended_at: null,
        is_active: true,
        updated_by_name: 'JSON Fixture',
      } as AssetLocation;
      asset.mapped_location = {
        id: loc.id,
        location_type,
        floor_id: loc.floor,
        floor_name: null,
        room_id: loc.room,
        room_name: null,
        table_id: loc.table,
        table_label: null,
        seat_id: loc.seat,
        seat_label: null,
      };
      return loc;
    }
    const { data } = await api.post<AssetLocation>('/office-map/asset-locations/place/', {
      asset_id,
      location_type,
      target_id,
      notes,
    });
    return data;
  },
  unplaceAsset: async (asset_id: number) => {
    if (USE_JSON_FIXTURE) {
      const fixture = await ensureFixture();
      const asset = fixture.assets.find((a) => Number(a.id) === Number(asset_id));
      if (!asset) throw new Error('Asset not found in JSON fixture');
      asset.mapped_location = null;
      return {
        id: Date.now(),
        asset: asset_id,
        asset_detail: asset,
        location_type: 'FLOOR',
        seat: null,
        table: null,
        room: null,
        floor: null,
        floor_name: null,
        room_name: null,
        table_label: null,
        seat_label: null,
        x: null,
        y: null,
        notes: '',
        started_at: new Date().toISOString(),
        ended_at: new Date().toISOString(),
        is_active: false,
        updated_by_name: 'JSON Fixture',
      } as AssetLocation;
    }
    const { data } = await api.post<AssetLocation>('/office-map/asset-locations/unplace/', { asset_id });
    return data;
  },
  getEmployees: async (q = ''): Promise<EmployeeBrief[]> => {
    if (USE_JSON_FIXTURE) {
      const fixture = await ensureFixture();
      const needle = q.trim().toLowerCase();
      if (!needle) return fixture.employees;
      return fixture.employees.filter(
        (e) =>
          (e.full_name || '').toLowerCase().includes(needle) ||
          (e.employee_code || '').toLowerCase().includes(needle) ||
          (e.department_name || '').toLowerCase().includes(needle),
      );
    }
    const { data } = await api.get<EmployeeBrief[]>('/office-map/employees/', { params: q ? { q } : {} });
    return data;
  },
  getAssets: async (q = ''): Promise<AssetDirectoryItem[]> => {
    if (USE_JSON_FIXTURE) {
      const fixture = await ensureFixture();
      const needle = q.trim().toLowerCase();
      if (!needle) return fixture.assets;
      return fixture.assets.filter(
        (a) =>
          (a.asset_id || '').toLowerCase().includes(needle) ||
          (a.name || '').toLowerCase().includes(needle) ||
          (a.segment_name || '').toLowerCase().includes(needle),
      );
    }
    const { data } = await api.get<AssetDirectoryItem[]>('/office-map/assets/', { params: q ? { q } : {} });
    return data;
  },
  search: async (q: string): Promise<UnifiedSearchResponse> => {
    if (USE_JSON_FIXTURE) {
      await ensureFixture();
      return searchFixture(q);
    }
    const { data } = await api.get<UnifiedSearchResponse>('/office-map/search/', { params: { q } });
    return data;
  },
};
