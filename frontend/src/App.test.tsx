import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import App from './App';
import { authStorage, officeMapService } from './services/officeMap.service';
import type { AuthUser, OfficeFloorLayout, EmployeeBrief, AssetDirectoryItem } from './types/officeMap';

const adminUser: AuthUser = {
  id: 1,
  username: 'admin',
  email: 'admin@vandmark.local',
  role: 'ADMIN',
  employee_id: 1,
  employee_code: 'EMP-1001',
  full_name: 'Aswin K',
  permissions: {
    can_view_map: true,
    can_edit_layout: true,
    can_manage_seating: true,
    can_manage_assets: true,
    can_administer_floors: true,
    can_view_sensitive_fields: true,
  },
};

const viewerUser: AuthUser = {
  ...adminUser,
  id: 3,
  username: 'viewer',
  role: 'EMPLOYEE',
  full_name: 'Rahul Menon',
  permissions: {
    can_view_map: true,
    can_edit_layout: false,
    can_manage_seating: false,
    can_manage_assets: false,
    can_administer_floors: false,
    can_view_sensitive_fields: false,
  },
};

const sampleLayout: OfficeFloorLayout = {
  id: 1,
  company: 1,
  company_name: 'Vandmark',
  branch: 1,
  branch_name: 'Bengaluru HQ',
  name: 'Floor 1',
  code: 'FL-01',
  level_number: 1,
  sort_order: 1,
  width: 1500,
  height: 920,
  ceiling_height: 3.2,
  floor_color: '#f4f6f9',
  version: 1,
  is_active: true,
  room_count: 1,
  floor_assets: [],
  props: [],
  rooms: [
    {
      id: 10,
      floor: 1,
      name: 'Engineering Bay',
      code: 'RM-ENG',
      room_type: 'WORK_AREA',
      wall_style: 'GLASS',
      x: 40,
      y: 40,
      width: 600,
      height: 400,
      wall_height: 2.65,
      color: '#1e293b',
      is_active: true,
      table_groups: [],
      assets: [],
      tables: [
        {
          id: 100,
          room: 10,
          group: null,
          group_name: null,
          group_color: null,
          label: 'DESK-A1',
          table_type: 'DOUBLE',
          x: 100,
          y: 120,
          width: 220,
          height: 90,
          rotation: 0,
          z_index: 1,
          color: '#fcfcfd',
          is_active: true,
          assets: [],
          seats: [
            {
              id: 1000,
              table: 100,
              seat_label: 'S1',
              side: 'TOP',
              rel_x: 70,
              rel_y: -22,
              rotation: 0,
              color: '#1e293b',
              is_active: true,
              current_assignment: null,
              assets: [],
            },
          ],
        },
      ],
    },
  ],
};

const sampleEmployees: EmployeeBrief[] = [
  {
    id: 2,
    employee_code: 'EMP-1004',
    full_name: 'Ananya Rao',
    designation: 'Backend Developer',
    department_name: 'Engineering',
    role: 'EMPLOYEE',
    current_seat: null,
  },
];

const sampleAssets: AssetDirectoryItem[] = [
  {
    id: 50,
    asset_id: 'VMK-LTP-011',
    name: 'HP EliteBook 840',
    brand: 'HP',
    model_number: '840G10',
    serial_number: 'HP-840-332',
    status: 'AVAILABLE',
    segment: 1,
    segment_name: 'Laptop',
    segment_icon: 'laptop',
    assigned_to: null,
    assigned_to_name: null,
    mapped_location: null,
  },
];

describe('Office Space & Asset Mapper UI', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
  });

  it('renders room layout, selects table and seat, rotates and saves layout', async () => {
    authStorage.setSession('tok', adminUser);
    vi.spyOn(officeMapService, 'getFloors').mockResolvedValue([sampleLayout]);
    vi.spyOn(officeMapService, 'getFloorLayout').mockResolvedValue(sampleLayout);
    vi.spyOn(officeMapService, 'getEmployees').mockResolvedValue(sampleEmployees);
    vi.spyOn(officeMapService, 'getAssets').mockResolvedValue(sampleAssets);
    vi.spyOn(officeMapService, 'getAssignmentHistory').mockResolvedValue([]);
    const saveSpy = vi.spyOn(officeMapService, 'saveFloorLayout').mockResolvedValue({ ...sampleLayout, version: 2 });

    render(<App />);

    await waitFor(() => expect(screen.getByText('Engineering Bay')).toBeInTheDocument());
    expect(screen.getByText('DESK-A1')).toBeInTheDocument();

    // Enable Edit Mode (switches to Top View)
    fireEvent.click(screen.getByRole('button', { name: /Enable Edit/i }));

    // Select table & rotate 90 deg
    fireEvent.pointerDown(screen.getByTestId('table-100'));
    await waitFor(() => expect(screen.getByText(/table Inspector/i)).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: /\+90/i }));

    expect(screen.getByText('Unsaved')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^Save$/i }));
    await waitFor(() => expect(saveSpy).toHaveBeenCalledTimes(1));

    // Select seat & assign employee
    fireEvent.pointerDown(screen.getByTestId('seat-1000'));
    await waitFor(() => expect(screen.getByText('Seat S1')).toBeInTheDocument());
    const assignSpy = vi.spyOn(officeMapService, 'assignEmployee').mockResolvedValue({} as never);
    const selects = screen.getAllByRole('combobox');
    const empSelect = selects.find((el) => el.innerHTML.includes('Ananya Rao'))!;
    fireEvent.change(empSelect, { target: { value: '2' } });
    fireEvent.click(screen.getByRole('button', { name: /Assign Employee/i }));
    await waitFor(() => expect(assignSpy).toHaveBeenCalledWith(2, 1000, 'Assigned via map inspector'));
  });

  it('shows unmapped asset status in asset details panel and hides edit controls for viewer', async () => {
    authStorage.setSession('tok', viewerUser);
    vi.spyOn(officeMapService, 'getFloors').mockResolvedValue([sampleLayout]);
    vi.spyOn(officeMapService, 'getFloorLayout').mockResolvedValue(sampleLayout);
    vi.spyOn(officeMapService, 'getEmployees').mockResolvedValue(sampleEmployees);
    vi.spyOn(officeMapService, 'getAssets').mockResolvedValue(sampleAssets);

    render(<App />);
    await waitFor(() => expect(screen.getByText('Engineering Bay')).toBeInTheDocument());

    // Viewer cannot see Enable Edit button
    expect(screen.queryByRole('button', { name: /Enable Edit/i })).not.toBeInTheDocument();

    // Click Assets tab in sidebar and select unmapped asset
    fireEvent.click(screen.getByRole('button', { name: /Assets \(1\)/i }));
    fireEvent.click(screen.getByText('VMK-LTP-011'));
    await waitFor(() => expect(screen.getByText(/asset Inspector/i)).toBeInTheDocument());
    expect(screen.getAllByText('Location not mapped').length).toBeGreaterThan(0);
  });

  it('handles error state when backend fails', async () => {
    authStorage.setSession('tok', adminUser);
    vi.spyOn(officeMapService, 'getFloors').mockRejectedValue(new Error('Network Error'));
    vi.spyOn(officeMapService, 'getEmployees').mockResolvedValue([]);
    vi.spyOn(officeMapService, 'getAssets').mockResolvedValue([]);

    render(<App />);
    await waitFor(() => expect(screen.getByText(/Failed to load office map data/i)).toBeInTheDocument());
  });
});
