export interface UserPermissions {
  can_view_map: boolean;
  can_edit_layout: boolean;
  can_manage_seating: boolean;
  can_manage_assets: boolean;
  can_administer_floors: boolean;
  can_view_sensitive_fields: boolean;
}

export interface AuthUser {
  id: number;
  username: string;
  email: string;
  role: 'ADMIN' | 'IT_ADMIN' | 'HR' | 'EMPLOYEE';
  employee_id: number | null;
  employee_code: string | null;
  full_name: string;
  permissions: UserPermissions;
}

export interface AssetBrief {
  id: number;
  asset_id: string;
  name: string;
  brand: string;
  model_number: string;
  serial_number?: string;
  status: 'AVAILABLE' | 'ASSIGNED' | 'MAINTENANCE' | 'RETIRED';
  segment: number;
  segment_name: string;
  segment_icon: string;
  assigned_to: number | null;
  assigned_to_name: string | null;
  specifications?: string;
}

export interface AssetLocation {
  id: number;
  asset: number;
  asset_detail: AssetBrief;
  location_type: 'SEAT' | 'TABLE' | 'ROOM' | 'FLOOR';
  seat: number | null;
  table: number | null;
  room: number | null;
  floor: number | null;
  floor_name: string | null;
  room_name: string | null;
  table_label: string | null;
  seat_label: string | null;
  x: number | null;
  y: number | null;
  notes: string;
  started_at: string;
  ended_at: string | null;
  is_active: boolean;
  updated_by_name: string | null;
}

export interface EmployeeBrief {
  id: number;
  employee_code?: string;
  full_name: string;
  designation: string;
  department_name: string;
  branch?: number | null;
  branch_name?: string;
  role: string;
  gender?: 'MALE' | 'FEMALE' | 'OTHER' | '';
  email?: string;
  profile_photo_url?: string | null;
  current_seat?: {
    assignment_id: number;
    seat_id: number;
    seat_label: string;
    table_id: number;
    table_label: string;
    room_id: number;
    room_name: string;
    floor_id: number;
    floor_name: string;
  } | null;
}

export interface EmployeeSeatAssignment {
  id: number;
  employee: number;
  employee_detail: EmployeeBrief;
  seat: number;
  seat_label: string;
  table_label: string;
  room_name: string;
  floor_name: string;
  reason: string;
  started_at: string;
  ended_at: string | null;
  is_active: boolean;
  assigned_by_name: string | null;
}

export interface OfficeSeat {
  id: number;
  table: number;
  seat_label: string;
  side: 'TOP' | 'BOTTOM' | 'LEFT' | 'RIGHT' | 'CUSTOM';
  rel_x: number;
  rel_y: number;
  rotation: number;
  color: string;
  is_active: boolean;
  current_assignment: EmployeeSeatAssignment | null;
  assets: AssetLocation[];
}

export interface TableGroup {
  id: number;
  room: number;
  name: string;
  code: string;
  color: string;
  is_active: boolean;
}

export interface OfficeTable {
  id: number;
  room: number;
  group: number | null;
  group_name: string | null;
  group_color: string | null;
  label: string;
  table_type: 'SINGLE' | 'DOUBLE' | 'BENCH' | 'ROUND' | 'L_SHAPED' | 'SEAT_ONLY';
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
  z_index: number;
  color: string;
  group_key?: string;
  is_locked?: boolean;
  is_active: boolean;
  seats: OfficeSeat[];
  assets: AssetLocation[];
}

export interface OfficeRoom {
  id: number;
  floor: number;
  name: string;
  code: string;
  room_type: 'WORK_AREA' | 'MEETING' | 'CABIN' | 'SERVER' | 'LOUNGE' | 'OTHER';
  wall_style: 'GLASS' | 'SOLID' | 'OPEN';
  x: number;
  y: number;
  width: number;
  height: number;
  wall_height: number;
  color: string;
  group_key?: string;
  is_locked?: boolean;
  is_active: boolean;
  table_groups: TableGroup[];
  tables: OfficeTable[];
  assets: AssetLocation[];
}

export type PropType =
  | 'AC_UNIT'
  | 'WASTE_BASKET'
  | 'FLOWER_VASE'
  | 'FLOOR_PLANT'
  | 'GLASS_WALL'
  | 'SOLID_WALL'
  | 'WALL_HALF'
  | 'WALL_QUARTER'
  | 'WALL_3_4'
  | 'WALL_3_4_GLASS'
  | 'ROUTER'
  | 'PRINTER'
  | 'STAIR'
  | 'STAIR_DOWN'
  | 'VENDING_MACHINE'
  | 'COFFEE_MACHINE'
  | 'REFRIGERATOR'
  | 'WATER_FILTER'
  | 'DOOR_SINGLE_GLASS'
  | 'DOOR_DOUBLE_GLASS'
  | 'DOOR_SINGLE_WOOD'
  | 'DOOR_DOUBLE_WOOD'
  | 'WINDOW_SINGLE'
  | 'WINDOW_DOUBLE'
  | 'WALL_TEXT'
  | 'WALL_LOGO'
  | 'CEILING_LIGHT';

export interface PropMetadata {
  text?: string;
  font?: 'sans' | 'serif' | 'mono' | 'display' | 'italic';
  font_size?: number;
  depth?: number;
  elevation?: number;
  logo_data?: string;
  door_hinge?: 'LEFT' | 'RIGHT';
  door_swing?: 'IN' | 'OUT';
  light_tone?: 'warm' | 'white';
  /** Window sill height from floor (meters) */
  sill_height?: number;
  /** Window glass opening height (meters) */
  window_height?: number;
}

export interface OfficeProp {
  id: number;
  floor: number;
  room: number | null;
  table: number | null;
  prop_type: PropType;
  label: string;
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
  on_table: boolean;
  color: string;
  group_key?: string;
  metadata?: PropMetadata;
  is_locked?: boolean;
  is_active: boolean;
}

export interface OfficeFloor {
  id: number;
  company: number;
  company_name: string;
  branch: number | null;
  branch_name: string;
  name: string;
  code: string;
  level_number: number;
  sort_order: number;
  width: number;
  height: number;
  ceiling_height: number;
  floor_color: string;
  version: number;
  is_active: boolean;
  room_count: number;
}

export interface OfficeFloorLayout extends OfficeFloor {
  rooms: OfficeRoom[];
  props: OfficeProp[];
  floor_assets: AssetLocation[];
}

export interface AssetDirectoryItem extends AssetBrief {
  mapped_location: {
    id: number;
    location_type: 'SEAT' | 'TABLE' | 'ROOM' | 'FLOOR';
    floor_id: number | null;
    floor_name: string | null;
    room_id: number | null;
    room_name: string | null;
    table_id: number | null;
    table_label: string | null;
    seat_id: number | null;
    seat_label: string | null;
  } | null;
}

export interface SearchHit {
  type: 'employee' | 'asset' | 'room';
  id: number;
  asset_id?: string;
  title: string;
  subtitle: string;
  mapped: boolean;
  floor_id: number | null;
  room_id: number | null;
  table_id: number | null;
  seat_id: number | null;
  location_label: string;
}

export interface UnifiedSearchResponse {
  employees: SearchHit[];
  assets: SearchHit[];
  rooms: SearchHit[];
}

export type SelectedEntity =
  | { kind: 'floor'; id: number }
  | { kind: 'room'; id: number }
  | { kind: 'table'; id: number }
  | { kind: 'seat'; id: number }
  | { kind: 'asset'; id: number }
  | { kind: 'prop'; id: number }
  | null;
