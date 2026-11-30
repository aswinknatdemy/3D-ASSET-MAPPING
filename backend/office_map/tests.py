from django.contrib.auth import get_user_model
from django.urls import reverse
from rest_framework import status
from rest_framework.test import APITestCase

from erp_core.models import Company, Branch, Department, Employee, AssetSegment, Asset
from office_map.models import (
    OfficeFloor,
    OfficeRoom,
    TableGroup,
    OfficeTable,
    OfficeSeat,
    EmployeeSeatAssignment,
    AssetLocation,
)

User = get_user_model()


class OfficeMapAPITests(APITestCase):
    def setUp(self):
        self.company = Company.objects.create(name='Vandmark', short_name='VMK')
        self.branch = Branch.objects.create(company=self.company, name='HQ')
        self.dept = Department.objects.create(company=self.company, name='Engineering', code='ENG')

        self.admin_user = User.objects.create_user('admin_t', password='pw', is_superuser=True)
        self.hr_user = User.objects.create_user('hr_t', password='pw')
        self.viewer_user = User.objects.create_user('viewer_t', password='pw')

        self.emp_admin = Employee.objects.create(
            user=self.admin_user, company=self.company, branch=self.branch, department=self.dept,
            employee_code='E-01', full_name='Admin One', role=Employee.ROLE_ADMIN,
        )
        self.emp_hr = Employee.objects.create(
            user=self.hr_user, company=self.company, branch=self.branch, department=self.dept,
            employee_code='E-02', full_name='HR One', role=Employee.ROLE_HR,
        )
        self.emp_viewer = Employee.objects.create(
            user=self.viewer_user, company=self.company, branch=self.branch, department=self.dept,
            employee_code='E-03', full_name='Viewer One', role=Employee.ROLE_EMPLOYEE,
        )

        self.segment = AssetSegment.objects.create(name='Laptop', section='ASSET', icon='laptop')
        self.asset_mapped = Asset.objects.create(
            company=self.company, segment=self.segment, asset_id='AST-001',
            name='ThinkPad T14', serial_number='SN-SECRET-999', status='AVAILABLE',
        )
        self.asset_unmapped = Asset.objects.create(
            company=self.company, segment=self.segment, asset_id='AST-002',
            name='MacBook Air', serial_number='SN-UNMAPPED-111', status='AVAILABLE',
        )

        self.floor = OfficeFloor.objects.create(company=self.company, branch=self.branch, name='Floor 1')
        self.room1 = OfficeRoom.objects.create(floor=self.floor, name='Room A')
        self.room2 = OfficeRoom.objects.create(floor=self.floor, name='Room B')

    def test_unauthenticated_blocked(self):
        res = self.client.get('/api/v1/office-map/floors/')
        self.assertEqual(res.status_code, status.HTTP_401_UNAUTHORIZED)

    def test_viewer_cannot_mutate_layout_seating_or_assets(self):
        self.client.force_authenticate(self.viewer_user)
        self.assertEqual(self.client.get(f'/api/v1/office-map/floors/{self.floor.id}/layout/').status_code, 200)
        self.assertEqual(
            self.client.post('/api/v1/office-map/rooms/', {'floor': self.floor.id, 'name': 'Hack'}).status_code,
            status.HTTP_403_FORBIDDEN,
        )
        self.assertEqual(
            self.client.post('/api/v1/office-map/assignments/assign/', {'employee_id': self.emp_viewer.id, 'seat_id': 1}).status_code,
            status.HTTP_403_FORBIDDEN,
        )
        self.assertEqual(
            self.client.post('/api/v1/office-map/asset-locations/place/', {'asset_id': self.asset_mapped.id, 'location_type': 'ROOM', 'target_id': self.room1.id}).status_code,
            status.HTTP_403_FORBIDDEN,
        )

    def test_hr_can_manage_seating_but_not_layout_or_assets(self):
        self.client.force_authenticate(self.hr_user)
        self.assertEqual(
            self.client.post('/api/v1/office-map/rooms/', {'floor': self.floor.id, 'name': 'HR Room'}).status_code,
            status.HTTP_403_FORBIDDEN,
        )
        table = OfficeTable.objects.create(room=self.room1, label='T-1')
        seat = OfficeSeat.objects.create(table=table, seat_label='S1')
        res = self.client.post('/api/v1/office-map/assignments/assign/', {'employee_id': self.emp_viewer.id, 'seat_id': seat.id})
        self.assertEqual(res.status_code, status.HTTP_201_CREATED)

    def test_table_creation_with_2_plus_2_seats_and_group_room_validation(self):
        self.client.force_authenticate(self.admin_user)
        res = self.client.post('/api/v1/office-map/tables/', {
            'room': self.room1.id,
            'label': 'DESK-2x2',
            'table_type': 'DOUBLE',
            'top_seats': 2,
            'bottom_seats': 2,
        })
        self.assertEqual(res.status_code, status.HTTP_201_CREATED)
        self.assertEqual(len(res.data['seats']), 4)

        other_group = TableGroup.objects.create(room=self.room2, name='Other Room Group')
        bad = self.client.post('/api/v1/office-map/tables/', {
            'room': self.room1.id,
            'group': other_group.id,
            'label': 'BAD',
        })
        self.assertEqual(bad.status_code, status.HTTP_400_BAD_REQUEST)

    def test_employee_assignment_conflicts_and_move_history(self):
        self.client.force_authenticate(self.admin_user)
        table = OfficeTable.objects.create(room=self.room1, label='T-10')
        s1 = OfficeSeat.objects.create(table=table, seat_label='S1')
        s2 = OfficeSeat.objects.create(table=table, seat_label='S2')

        # Assign emp_viewer to s1
        res = self.client.post('/api/v1/office-map/assignments/assign/', {'employee_id': self.emp_viewer.id, 'seat_id': s1.id})
        self.assertEqual(res.status_code, status.HTTP_201_CREATED)

        # Prevent second employee on same seat
        res_dup_seat = self.client.post('/api/v1/office-map/assignments/assign/', {'employee_id': self.emp_hr.id, 'seat_id': s1.id})
        self.assertEqual(res_dup_seat.status_code, status.HTTP_400_BAD_REQUEST)

        # Prevent duplicate active seating for same employee
        res_dup_emp = self.client.post('/api/v1/office-map/assignments/assign/', {'employee_id': self.emp_viewer.id, 'seat_id': s2.id})
        self.assertEqual(res_dup_emp.status_code, status.HTTP_400_BAD_REQUEST)

        # Move emp_viewer from s1 to s2 atomically
        res_move = self.client.post('/api/v1/office-map/assignments/move/', {
            'employee_id': self.emp_viewer.id,
            'target_seat_id': s2.id,
            'reason': 'Team reorganization',
        })
        self.assertEqual(res_move.status_code, status.HTTP_200_OK)
        self.assertEqual(EmployeeSeatAssignment.objects.filter(employee=self.emp_viewer, is_active=True).count(), 1)
        self.assertEqual(EmployeeSeatAssignment.objects.filter(employee=self.emp_viewer).count(), 2)

        # Occupied seat cannot be deleted
        del_seat = self.client.delete(f'/api/v1/office-map/seats/{s2.id}/')
        self.assertEqual(del_seat.status_code, status.HTTP_400_BAD_REQUEST)

    def test_asset_placement_search_unmapped_and_sensitive_field_hiding(self):
        self.client.force_authenticate(self.admin_user)
        table = OfficeTable.objects.create(room=self.room1, label='T-20')
        seat = OfficeSeat.objects.create(table=table, seat_label='S1')

        res_place = self.client.post('/api/v1/office-map/asset-locations/place/', {
            'asset_id': self.asset_mapped.id,
            'location_type': 'SEAT',
            'target_id': seat.id,
        })
        self.assertEqual(res_place.status_code, status.HTTP_201_CREATED)

        # Admin searches by serial number -> found & mapped
        s_admin = self.client.get('/api/v1/office-map/search/?q=SN-SECRET-999')
        self.assertEqual(s_admin.status_code, 200)
        self.assertEqual(len(s_admin.data['assets']), 1)
        self.assertTrue(s_admin.data['assets'][0]['mapped'])

        # Search unmapped asset -> mapped=False & 'Location not mapped'
        s_unmapped = self.client.get('/api/v1/office-map/search/?q=AST-002')
        self.assertEqual(len(s_unmapped.data['assets']), 1)
        self.assertFalse(s_unmapped.data['assets'][0]['mapped'])
        self.assertEqual(s_unmapped.data['assets'][0]['location_label'], 'Location not mapped')

        # Viewer cannot see serial_number in asset directory
        self.client.force_authenticate(self.viewer_user)
        dir_viewer = self.client.get('/api/v1/office-map/assets/')
        self.assertEqual(dir_viewer.status_code, 200)
        self.assertNotIn('serial_number', dir_viewer.data[0])

    def test_layout_save_optimistic_concurrency_conflict(self):
        self.client.force_authenticate(self.admin_user)
        res1 = self.client.post(f'/api/v1/office-map/floors/{self.floor.id}/save_layout/', {
            'version': 1,
            'rooms': [{'id': self.room1.id, 'x': 100, 'y': 100, 'width': 400, 'height': 300, 'name': 'Room A'}],
            'tables': [],
            'seats': [],
        }, format='json')
        self.assertEqual(res1.status_code, 200)
        self.assertEqual(res1.data['version'], 2)

        # Stale version 1 -> 409 Conflict
        res_stale = self.client.post(f'/api/v1/office-map/floors/{self.floor.id}/save_layout/', {
            'version': 1,
            'rooms': [],
            'tables': [],
            'seats': [],
        }, format='json')
        self.assertEqual(res_stale.status_code, status.HTTP_409_CONFLICT)

    def test_non_empty_room_delete_protected(self):
        self.client.force_authenticate(self.admin_user)
        OfficeTable.objects.create(room=self.room1, label='T-Block')
        res = self.client.delete(f'/api/v1/office-map/rooms/{self.room1.id}/')
        self.assertEqual(res.status_code, status.HTTP_400_BAD_REQUEST)
