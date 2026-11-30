from django.contrib.auth import get_user_model
from django.core.management.base import BaseCommand
from django.db import transaction

from erp_core.models import Company, Branch, Department, Employee, AssetSegment, Asset
from office_map.models import (
    OfficeFloor,
    OfficeRoom,
    TableGroup,
    OfficeTable,
    EmployeeSeatAssignment,
    AssetLocation,
)
from office_map.services import generate_seats_for_table

User = get_user_model()


class Command(BaseCommand):
    help = 'Seed realistic demo ERP & Office Space Mapper data'

    @transaction.atomic
    def handle(self, *args, **options):
        if Company.objects.exists():
            self.stdout.write(self.style.WARNING('Demo data already exists. Skipping.'))
            return

        company = Company.objects.create(name='Vandmark Technologies Pvt Ltd', short_name='Vandmark', prefix='VMK')
        hq = Branch.objects.create(company=company, name='Bengaluru HQ', address='HSR Layout, Sector 2, Bengaluru')
        kochi = Branch.objects.create(company=company, name='Kochi Tech Park', address='Infopark Phase 2, Kochi')

        dept_eng = Department.objects.create(company=company, name='Engineering', code='ENG')
        dept_design = Department.objects.create(company=company, name='Product & Design', code='DES')
        dept_hr = Department.objects.create(company=company, name='People & HR', code='HR')
        dept_it = Department.objects.create(company=company, name='IT & Infra', code='IT')

        def mk_user(username, password, is_super=False):
            u = User.objects.create_user(username=username, password=password, is_superuser=is_super, is_staff=is_super)
            return u

        u_admin = mk_user('admin', 'admin123', is_super=True)
        u_hr = mk_user('hr', 'hr123')
        u_viewer = mk_user('viewer', 'viewer123')

        emp_rows = [
            (u_admin, 'EMP-1001', 'Aswin K', 'Lead Systems Architect', dept_eng, Employee.ROLE_ADMIN),
            (u_hr, 'EMP-1002', 'Meera Nair', 'HR Operations Manager', dept_hr, Employee.ROLE_HR),
            (u_viewer, 'EMP-1003', 'Rahul Menon', 'Senior Frontend Engineer', dept_eng, Employee.ROLE_EMPLOYEE),
            (None, 'EMP-1004', 'Ananya Rao', 'Backend Developer', dept_eng, Employee.ROLE_EMPLOYEE),
            (None, 'EMP-1005', 'Vikram Joshi', 'UI/UX Designer', dept_design, Employee.ROLE_EMPLOYEE),
            (None, 'EMP-1006', 'Sneha Kapoor', 'QA Automation Lead', dept_eng, Employee.ROLE_EMPLOYEE),
            (None, 'EMP-1007', 'Karthik Raj', 'DevOps Engineer', dept_it, Employee.ROLE_IT_ADMIN),
            (None, 'EMP-1008', 'Divya Sharma', 'Product Manager', dept_design, Employee.ROLE_EMPLOYEE),
            (None, 'EMP-1009', 'Arjun Verma', 'Data Analyst', dept_eng, Employee.ROLE_EMPLOYEE),
            (None, 'EMP-1010', 'Neha Gupta', 'Talent Acquisition', dept_hr, Employee.ROLE_EMPLOYEE),
            (None, 'EMP-1011', 'Rohan Das', 'Support Specialist', dept_it, Employee.ROLE_EMPLOYEE),
            (None, 'EMP-1012', 'Priya Iyer', 'Full Stack Engineer', dept_eng, Employee.ROLE_EMPLOYEE),
        ]
        employees = {}
        for user, code, name, desig, dept, role in emp_rows:
            employees[code] = Employee.objects.create(
                user=user,
                company=company,
                branch=hq,
                department=dept,
                employee_code=code,
                full_name=name,
                designation=desig,
                email=f"{code.lower()}@vandmark.local",
                role=role,
            )

        seg_desktop = AssetSegment.objects.create(name='Desktop CPU', section='ASSET', icon='cpu')
        seg_monitor = AssetSegment.objects.create(name='Monitor', section='ASSET', icon='monitor')
        seg_laptop = AssetSegment.objects.create(name='Laptop', section='ASSET', icon='laptop')
        seg_mac = AssetSegment.objects.create(name='MacBook / Mac', section='ASSET', icon='laptop')
        seg_periph = AssetSegment.objects.create(name='Keyboard & Mouse', section='EQUIPMENT', icon='keyboard')

        assets = [
            Asset.objects.create(company=company, segment=seg_mac, asset_id='VMK-MAC-001', name='MacBook Pro 16" M3', brand='Apple', model_number='A2991', serial_number='C02X1122MAC1', status='ASSIGNED', assigned_to=employees['EMP-1001']),
            Asset.objects.create(company=company, segment=seg_monitor, asset_id='VMK-MON-002', name='Dell UltraSharp 27" 4K', brand='Dell', model_number='U2723QE', serial_number='DL-MON-88201', status='ASSIGNED', assigned_to=employees['EMP-1001']),
            Asset.objects.create(company=company, segment=seg_laptop, asset_id='VMK-LTP-003', name='ThinkPad X1 Carbon G11', brand='Lenovo', model_number='21HM', serial_number='PF4X9011', status='ASSIGNED', assigned_to=employees['EMP-1003']),
            Asset.objects.create(company=company, segment=seg_monitor, asset_id='VMK-MON-004', name='LG 27" IPS QHD', brand='LG', model_number='27QN600', serial_number='LG-992104', status='ASSIGNED', assigned_to=employees['EMP-1003']),
            Asset.objects.create(company=company, segment=seg_desktop, asset_id='VMK-CPU-005', name='Workstation Tower i9', brand='HP', model_number='Z2 G9', serial_number='HPZ2-77412', status='ASSIGNED', assigned_to=employees['EMP-1004']),
            Asset.objects.create(company=company, segment=seg_monitor, asset_id='VMK-MON-006', name='Samsung 32" Curved', brand='Samsung', model_number='S32A', serial_number='SM-328810', status='ASSIGNED', assigned_to=employees['EMP-1005']),
            Asset.objects.create(company=company, segment=seg_mac, asset_id='VMK-MAC-007', name='Mac Studio M2 Max', brand='Apple', model_number='A2615', serial_number='C02M2MAX77', status='ASSIGNED', assigned_to=employees['EMP-1005']),
            Asset.objects.create(company=company, segment=seg_periph, asset_id='VMK-KBD-008', name='Logitech MX Keys Combo', brand='Logitech', model_number='MX-920', serial_number='LOGI-44210', status='AVAILABLE'),
            Asset.objects.create(company=company, segment=seg_laptop, asset_id='VMK-LTP-009', name='Dell Latitude 7440', brand='Dell', model_number='7440', serial_number='DL-7440-91', status='MAINTENANCE'),
            Asset.objects.create(company=company, segment=seg_desktop, asset_id='VMK-CPU-010', name='Rack Server Node 1', brand='Dell', model_number='PowerEdge R750', serial_number='PE-R750-01', status='AVAILABLE'),
            Asset.objects.create(company=company, segment=seg_laptop, asset_id='VMK-LTP-011', name='HP EliteBook 840 G10', brand='HP', model_number='840G10', serial_number='HP-840-332', status='AVAILABLE'),
            Asset.objects.create(company=company, segment=seg_monitor, asset_id='VMK-MON-012', name='BenQ 24" Designer', brand='BenQ', model_number='PD2506Q', serial_number='BQ-2506-12', status='AVAILABLE'),
        ]

        floor1 = OfficeFloor.objects.create(
            company=company, branch=hq, name='Floor 1 — Engineering & Design', code='FL-01', level_number=1, sort_order=1, width=1500, height=920
        )
        floor2 = OfficeFloor.objects.create(
            company=company, branch=hq, name='Floor 2 — Operations & HR', code='FL-02', level_number=2, sort_order=2, width=1500, height=920
        )
        OfficeFloor.objects.create(
            company=company, branch=kochi, name='Kochi Ground Floor', code='KCH-01', level_number=1, sort_order=1, width=1400, height=850
        )

        room_eng = OfficeRoom.objects.create(
            floor=floor1, name='Engineering Bay', code='RM-ENG', room_type='WORK_AREA', x=40, y=40, width=760, height=520, color='#1e293b'
        )
        room_design = OfficeRoom.objects.create(
            floor=floor1, name='Design Studio', code='RM-DES', room_type='WORK_AREA', x=840, y=40, width=580, height=520, color='#1e1b4b'
        )
        room_meet = OfficeRoom.objects.create(
            floor=floor1, name='Board Room Alpha', code='RM-MT1', room_type='MEETING', x=40, y=600, width=500, height=270, color='#0f172a'
        )
        room_server = OfficeRoom.objects.create(
            floor=floor1, name='IT & Server Room', code='RM-IT', room_type='SERVER', x=580, y=600, width=360, height=270, color='#172554'
        )
        room_hr = OfficeRoom.objects.create(
            floor=floor2, name='People & HR Suite', code='RM-HR', room_type='WORK_AREA', x=60, y=60, width=680, height=440, color='#1e293b'
        )

        grp_pod_a = TableGroup.objects.create(room=room_eng, name='Core Platform Pod', code='POD-A', color='#6366f1')

        t1 = OfficeTable.objects.create(room=room_eng, group=grp_pod_a, label='DESK-A1 (2+2)', table_type='DOUBLE', x=110, y=130, width=220, height=90, rotation=0)
        t1_seats = list(generate_seats_for_table(t1, top_count=2, bottom_count=2))

        t2 = OfficeTable.objects.create(room=room_eng, group=grp_pod_a, label='DESK-A2 (2+2)', table_type='DOUBLE', x=370, y=130, width=220, height=90, rotation=0)
        t2_seats = list(generate_seats_for_table(t2, top_count=2, bottom_count=2))

        t3 = OfficeTable.objects.create(room=room_eng, label='BENCH-B1 (3+0)', table_type='BENCH', x=110, y=350, width=320, height=70, rotation=0)
        t3_seats = list(generate_seats_for_table(t3, top_count=3))

        t_des = OfficeTable.objects.create(room=room_design, label='STUDIO-D1', table_type='DOUBLE', x=930, y=150, width=220, height=90, rotation=0)
        t_des_seats = list(generate_seats_for_table(t_des, top_count=2, bottom_count=1))

        t_meet = OfficeTable.objects.create(room=room_meet, label='CONF-1', table_type='ROUND', x=190, y=675, width=160, height=110, rotation=0)
        generate_seats_for_table(t_meet, top_count=2, bottom_count=2, left_count=1, right_count=1)

        t_hr = OfficeTable.objects.create(room=room_hr, label='HR-DESK-1', table_type='SINGLE', x=150, y=170, width=200, height=75, rotation=0)
        t_hr_seats = list(generate_seats_for_table(t_hr, top_count=2))

        # Assign employees
        EmployeeSeatAssignment.objects.create(employee=employees['EMP-1001'], seat=t1_seats[0], assigned_by=u_admin, reason='Initial seating')
        EmployeeSeatAssignment.objects.create(employee=employees['EMP-1003'], seat=t1_seats[1], assigned_by=u_admin, reason='Initial seating')
        EmployeeSeatAssignment.objects.create(employee=employees['EMP-1004'], seat=t1_seats[2], assigned_by=u_admin, reason='Initial seating')
        EmployeeSeatAssignment.objects.create(employee=employees['EMP-1006'], seat=t2_seats[0], assigned_by=u_admin, reason='Initial seating')
        EmployeeSeatAssignment.objects.create(employee=employees['EMP-1009'], seat=t3_seats[0], assigned_by=u_admin, reason='Initial seating')
        EmployeeSeatAssignment.objects.create(employee=employees['EMP-1005'], seat=t_des_seats[0], assigned_by=u_admin, reason='Initial seating')
        EmployeeSeatAssignment.objects.create(employee=employees['EMP-1008'], seat=t_des_seats[1], assigned_by=u_admin, reason='Initial seating')
        EmployeeSeatAssignment.objects.create(employee=employees['EMP-1002'], seat=t_hr_seats[0], assigned_by=u_admin, reason='Initial seating')

        # Map assets (leaving VMK-LTP-011 and VMK-MON-012 unmapped intentionally for search tests)
        AssetLocation.objects.create(asset=assets[0], location_type='SEAT', seat=t1_seats[0], table=t1, room=room_eng, floor=floor1, updated_by=u_admin)
        AssetLocation.objects.create(asset=assets[1], location_type='SEAT', seat=t1_seats[0], table=t1, room=room_eng, floor=floor1, updated_by=u_admin)
        AssetLocation.objects.create(asset=assets[2], location_type='SEAT', seat=t1_seats[1], table=t1, room=room_eng, floor=floor1, updated_by=u_admin)
        AssetLocation.objects.create(asset=assets[3], location_type='SEAT', seat=t1_seats[1], table=t1, room=room_eng, floor=floor1, updated_by=u_admin)
        AssetLocation.objects.create(asset=assets[4], location_type='SEAT', seat=t1_seats[2], table=t1, room=room_eng, floor=floor1, updated_by=u_admin)
        AssetLocation.objects.create(asset=assets[5], location_type='SEAT', seat=t_des_seats[0], table=t_des, room=room_design, floor=floor1, updated_by=u_admin)
        AssetLocation.objects.create(asset=assets[6], location_type='SEAT', seat=t_des_seats[0], table=t_des, room=room_design, floor=floor1, updated_by=u_admin)
        AssetLocation.objects.create(asset=assets[7], location_type='TABLE', table=t2, room=room_eng, floor=floor1, updated_by=u_admin)
        AssetLocation.objects.create(asset=assets[8], location_type='ROOM', room=room_server, floor=floor1, updated_by=u_admin, notes='Under screen repair')
        AssetLocation.objects.create(asset=assets[9], location_type='ROOM', room=room_server, floor=floor1, updated_by=u_admin)

        self.stdout.write(self.style.SUCCESS('Seeded demo data! Logins: admin/admin123, hr/hr123, viewer/viewer123'))
