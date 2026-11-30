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

export const officeMapService = {
  login: async (username: string, password: string) => {
    const { data } = await api.post<{ access: string; refresh?: string; user: AuthUser }>('/auth/login/', { username, password });
    authStorage.setSession(data.access, data.user, data.refresh);
    return data.user;
  },
  me: async () => {
    const { data } = await api.get<AuthUser>('/auth/me/');
    return data;
  },
  getCompanies: async () => {
    const { data } = await api.get('/master/companies/');
    return data.results ?? data;
  },
  getBranches: async (): Promise<Array<{ id: number; company: number; name: string; address: string }>> => {
    const { data } = await api.get('/master/branches/');
    return data.results ?? data;
  },
  getFloors: async (): Promise<OfficeFloor[]> => {
    const { data } = await api.get('/office-map/floors/');
    return data.results ?? data;
  },
  createFloor: async (payload: Partial<OfficeFloor> & { branch_name?: string }) => {
    const { data } = await api.post<OfficeFloor>('/office-map/floors/', payload);
    return data;
  },
  updateFloor: async (floorId: number, payload: Partial<OfficeFloor> & { branch_name?: string }) => {
    const { data } = await api.patch<OfficeFloor>(`/office-map/floors/${floorId}/`, payload);
    return data;
  },
  deleteFloor: async (floorId: number, force = false) => {
    await api.delete(`/office-map/floors/${floorId}/${force ? '?force=true' : ''}`);
  },
  getFloorLayout: async (floorId: number): Promise<OfficeFloorLayout> => {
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
      rooms: Array<{ id: number; name: string; wall_style?: string; room_type?: string; wall_height?: number; color?: string; group_key?: string; x: number; y: number; width: number; height: number }>;
      tables: Array<{ id: number; room: number; group: number | null; label?: string; color?: string; group_key?: string; x: number; y: number; width: number; height: number; rotation: number; z_index: number }>;
      seats: Array<{ id: number; rel_x: number; rel_y: number; rotation: number; color?: string }>;
      props?: Array<{ id: number; x: number; y: number; width: number; height: number; rotation: number; on_table: boolean; color?: string; group_key?: string; label?: string; metadata?: PropMetadata }>;
    },
  ): Promise<OfficeFloorLayout> => {
    const { data } = await api.post<OfficeFloorLayout>(`/office-map/floors/${floorId}/save_layout/`, payload);
    return data;
  },
  createRoom: async (payload: Partial<OfficeRoom>) => {
    const { data } = await api.post<OfficeRoom>('/office-map/rooms/', payload);
    return data;
  },
  updateRoom: async (roomId: number, payload: Partial<OfficeRoom>) => {
    const { data } = await api.patch<OfficeRoom>(`/office-map/rooms/${roomId}/`, payload);
    return data;
  },
  deleteRoom: async (roomId: number) => {
    await api.delete(`/office-map/rooms/${roomId}/`);
  },
  createProp: async (payload: Partial<OfficeProp>) => {
    const { data } = await api.post<OfficeProp>('/office-map/props/', payload);
    return data;
  },
  updateProp: async (propId: number, payload: Partial<OfficeProp>) => {
    const { data } = await api.patch<OfficeProp>(`/office-map/props/${propId}/`, payload);
    return data;
  },
  deleteProp: async (propId: number) => {
    await api.delete(`/office-map/props/${propId}/`);
  },
  createTable: async (payload: Partial<OfficeTable> & { top_seats?: number; bottom_seats?: number; left_seats?: number; right_seats?: number }) => {
    const { data } = await api.post<OfficeTable>('/office-map/tables/', payload);
    return data;
  },
  updateTable: async (tableId: number, payload: Partial<OfficeTable>) => {
    const { data } = await api.patch<OfficeTable>(`/office-map/tables/${tableId}/`, payload);
    return data;
  },
  duplicateTable: async (tableId: number) => {
    const { data } = await api.post<OfficeTable>(`/office-map/tables/${tableId}/duplicate/`);
    return data;
  },
  deleteTable: async (tableId: number) => {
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
    const { data } = await api.post<OfficeSeat[]>(`/office-map/tables/${tableId}/generate_seats/`, counts);
    return data;
  },
  deleteSeat: async (seatId: number) => {
    await api.delete(`/office-map/seats/${seatId}/`);
  },
  createTableGroup: async (payload: Partial<TableGroup>) => {
    const { data } = await api.post<TableGroup>('/office-map/table-groups/', payload);
    return data;
  },
  dissolveTableGroup: async (groupId: number) => {
    await api.post(`/office-map/table-groups/${groupId}/dissolve/`);
  },
  assignEmployee: async (employee_id: number, seat_id: number, reason = '', replace_existing = false) => {
    const { data } = await api.post<EmployeeSeatAssignment>('/office-map/assignments/assign/', {
      employee_id,
      seat_id,
      reason,
      replace_existing,
    });
    return data;
  },
  moveEmployee: async (employee_id: number, target_seat_id: number, reason = '') => {
    const { data } = await api.post<EmployeeSeatAssignment>('/office-map/assignments/move/', {
      employee_id,
      target_seat_id,
      reason,
    });
    return data;
  },
  placeOrSwapEmployee: async (employee_id: number, target_seat_id: number, reason = '') => {
    const { data } = await api.post<EmployeeSeatAssignment>('/office-map/assignments/place_or_swap/', {
      employee_id,
      target_seat_id,
      reason,
    });
    return data;
  },
  swapSeats: async (seat_a_id: number, seat_b_id: number, reason = '') => {
    const { data } = await api.post<EmployeeSeatAssignment>('/office-map/assignments/swap/', {
      seat_a_id,
      seat_b_id,
      reason,
    });
    return data;
  },
  unassignSeat: async (seat_id: number, reason = '') => {
    const { data } = await api.post<EmployeeSeatAssignment>('/office-map/assignments/unassign/', {
      seat_id,
      reason,
    });
    return data;
  },
  getAssignmentHistory: async (params: { seat_id?: number; employee_id?: number }) => {
    const { data } = await api.get<EmployeeSeatAssignment[]>('/office-map/assignments/history/', { params });
    return data;
  },
  placeAsset: async (asset_id: number, location_type: 'SEAT' | 'TABLE' | 'ROOM' | 'FLOOR', target_id: number, notes = '') => {
    const { data } = await api.post<AssetLocation>('/office-map/asset-locations/place/', {
      asset_id,
      location_type,
      target_id,
      notes,
    });
    return data;
  },
  unplaceAsset: async (asset_id: number) => {
    const { data } = await api.post<AssetLocation>('/office-map/asset-locations/unplace/', { asset_id });
    return data;
  },
  getEmployees: async (q = ''): Promise<EmployeeBrief[]> => {
    const { data } = await api.get<EmployeeBrief[]>('/office-map/employees/', { params: q ? { q } : {} });
    return data;
  },
  getAssets: async (q = ''): Promise<AssetDirectoryItem[]> => {
    const { data } = await api.get<AssetDirectoryItem[]>('/office-map/assets/', { params: q ? { q } : {} });
    return data;
  },
  search: async (q: string): Promise<UnifiedSearchResponse> => {
    const { data } = await api.get<UnifiedSearchResponse>('/office-map/search/', { params: { q } });
    return data;
  },
};
