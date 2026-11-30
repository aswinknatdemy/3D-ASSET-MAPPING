from django.db.models import Prefetch, Q
from rest_framework import status, viewsets, views
from rest_framework.decorators import action
from rest_framework.response import Response

from erp_core.models import Company, Branch, Employee, Asset
from .models import (
    OfficeFloor,
    OfficeRoom,
    TableGroup,
    OfficeTable,
    OfficeSeat,
    EmployeeSeatAssignment,
    AssetLocation,
    OfficeProp,
)
from .permissions import (
    CanViewOfficeMap,
    CanEditLayout,
    CanManageSeating,
    CanManageAssetLocations,
    user_can_view_sensitive,
)
from .serializers import (
    OfficeFloorListSerializer,
    OfficeFloorLayoutSerializer,
    OfficeRoomSerializer,
    TableGroupSerializer,
    OfficeTableSerializer,
    OfficeSeatSerializer,
    EmployeeSeatAssignmentSerializer,
    AssetLocationSerializer,
    EmployeeBriefSerializer,
    AssetBriefSerializer,
    LayoutRevisionSerializer,
    OfficePropSerializer,
)
from .services import (
    generate_seats_for_table,
    assign_employee_to_seat,
    unassign_seat,
    move_employee_seat,
    place_or_swap_employee_seat,
    swap_seat_employees,
    place_or_move_asset,
    unplace_asset,
    save_floor_layout_atomic,
)


def _floor_layout_queryset():
    active_assignments = EmployeeSeatAssignment.objects.filter(is_active=True).select_related(
        'employee__department', 'assigned_by'
    )
    active_asset_locs = AssetLocation.objects.filter(is_active=True).select_related(
        'asset__segment', 'asset__assigned_to', 'updated_by', 'floor', 'room', 'table', 'seat'
    )
    active_seats = OfficeSeat.objects.filter(is_active=True).prefetch_related(
        Prefetch('assignments', queryset=active_assignments),
        Prefetch('asset_locations', queryset=active_asset_locs),
    )
    active_tables = OfficeTable.objects.filter(is_active=True).select_related('group').prefetch_related(
        Prefetch('seats', queryset=active_seats),
        Prefetch('asset_locations', queryset=active_asset_locs),
    )
    active_groups = TableGroup.objects.filter(is_active=True)
    active_rooms = OfficeRoom.objects.filter(is_active=True).prefetch_related(
        Prefetch('tables', queryset=active_tables),
        Prefetch('table_groups', queryset=active_groups),
        Prefetch('asset_locations', queryset=active_asset_locs),
    )
    active_props = OfficeProp.objects.filter(is_active=True)
    return OfficeFloor.objects.filter(is_active=True).select_related('company', 'branch').prefetch_related(
        Prefetch('rooms', queryset=active_rooms),
        Prefetch('props', queryset=active_props),
        Prefetch('asset_locations', queryset=active_asset_locs),
    )


class OfficeFloorViewSet(viewsets.ModelViewSet):
    permission_classes = [CanEditLayout]
    serializer_class = OfficeFloorListSerializer

    def get_queryset(self):
        qs = OfficeFloor.objects.filter(is_active=True).select_related('company', 'branch')
        branch_id = self.request.query_params.get('branch')
        if branch_id:
            qs = qs.filter(branch_id=branch_id)
        return qs

    def _resolve_branch(self, request, company_id=None):
        branch_name = (request.data.get('branch_name') or '').strip()
        if not branch_name:
            return request.data.get('branch')
        company = Company.objects.filter(pk=company_id).first() if company_id else Company.objects.first()
        if not company:
            return None
        branch = Branch.objects.filter(company=company, name__iexact=branch_name, is_active=True).first()
        if not branch:
            branch = Branch.objects.create(company=company, name=branch_name)
        return branch.id

    def create(self, request, *args, **kwargs):
        data = request.data.copy()
        if not data.get('company'):
            first_co = Company.objects.first()
            if first_co:
                data['company'] = first_co.id
        resolved_branch = self._resolve_branch(request, data.get('company'))
        if resolved_branch:
            data['branch'] = resolved_branch
        serializer = self.get_serializer(data=data)
        serializer.is_valid(raise_exception=True)
        self.perform_create(serializer)
        return Response(serializer.data, status=status.HTTP_201_CREATED)

    def partial_update(self, request, *args, **kwargs):
        floor = self.get_object()
        data = request.data.copy()
        resolved_branch = self._resolve_branch(request, floor.company_id)
        if resolved_branch:
            data['branch'] = resolved_branch
        serializer = self.get_serializer(floor, data=data, partial=True)
        serializer.is_valid(raise_exception=True)
        self.perform_update(serializer)
        return Response(serializer.data)

    def destroy(self, request, *args, **kwargs):
        floor = self.get_object()
        has_rooms = floor.rooms.filter(is_active=True).exists()
        if has_rooms and request.query_params.get('force') != 'true':
            return Response(
                {'detail': 'Floor has active rooms. Archive or delete rooms first, or pass force=true.'},
                status=status.HTTP_400_BAD_REQUEST,
            )
        floor.is_active = False
        floor.save(update_fields=['is_active'])
        return Response(status=status.HTTP_204_NO_CONTENT)

    @action(detail=True, methods=['get'])
    def layout(self, request, pk=None):
        floor = _floor_layout_queryset().filter(pk=pk).first()
        if not floor:
            return Response({'detail': 'Floor not found.'}, status=status.HTTP_404_NOT_FOUND)
        serializer = OfficeFloorLayoutSerializer(floor, context={'request': request})
        return Response(serializer.data)

    @action(detail=True, methods=['post'])
    def save_layout(self, request, pk=None):
        expected_version = request.data.get('version')
        floor, current_version = save_floor_layout_atomic(pk, expected_version, request.data, request.user)
        if floor is None:
            return Response(
                {
                    'detail': 'Layout conflict: another user modified this floor. Reload before saving.',
                    'current_version': current_version,
                },
                status=status.HTTP_409_CONFLICT,
            )
        refreshed = _floor_layout_queryset().get(pk=floor.pk)
        return Response(OfficeFloorLayoutSerializer(refreshed, context={'request': request}).data)

    @action(detail=True, methods=['get'])
    def revisions(self, request, pk=None):
        floor = self.get_object()
        revs = floor.revisions.select_related('changed_by')[:20]
        return Response(LayoutRevisionSerializer(revs, many=True).data)


class OfficeRoomViewSet(viewsets.ModelViewSet):
    permission_classes = [CanEditLayout]
    serializer_class = OfficeRoomSerializer

    def get_queryset(self):
        qs = OfficeRoom.objects.filter(is_active=True).select_related('floor')
        floor_id = self.request.query_params.get('floor')
        if floor_id:
            qs = qs.filter(floor_id=floor_id)
        return qs

    def destroy(self, request, *args, **kwargs):
        room = self.get_object()
        has_tables = room.tables.filter(is_active=True).exists()
        has_assets = room.asset_locations.filter(is_active=True).exists()
        if (has_tables or has_assets) and request.query_params.get('force') != 'true':
            return Response(
                {'detail': 'Room contains active tables or mapped assets. Clear them or pass force=true.'},
                status=status.HTTP_400_BAD_REQUEST,
            )
        room.is_active = False
        room.save(update_fields=['is_active'])
        return Response(status=status.HTTP_204_NO_CONTENT)


class TableGroupViewSet(viewsets.ModelViewSet):
    permission_classes = [CanEditLayout]
    serializer_class = TableGroupSerializer

    def get_queryset(self):
        qs = TableGroup.objects.filter(is_active=True)
        room_id = self.request.query_params.get('room')
        if room_id:
            qs = qs.filter(room_id=room_id)
        return qs

    @action(detail=True, methods=['post'])
    def dissolve(self, request, pk=None):
        group = self.get_object()
        OfficeTable.objects.filter(group=group).update(group=None)
        group.is_active = False
        group.save(update_fields=['is_active'])
        return Response({'detail': 'Table group dissolved.'})


class OfficeTableViewSet(viewsets.ModelViewSet):
    permission_classes = [CanEditLayout]
    serializer_class = OfficeTableSerializer

    def get_queryset(self):
        qs = OfficeTable.objects.filter(is_active=True).select_related('room', 'group')
        room_id = self.request.query_params.get('room')
        if room_id:
            qs = qs.filter(room_id=room_id)
        return qs

    def create(self, request, *args, **kwargs):
        serializer = self.get_serializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        table = serializer.save()

        top_count = int(request.data.get('top_seats', 0) or 0)
        bottom_count = int(request.data.get('bottom_seats', 0) or 0)
        left_count = int(request.data.get('left_seats', 0) or 0)
        right_count = int(request.data.get('right_seats', 0) or 0)
        if any([top_count, bottom_count, left_count, right_count]):
            generate_seats_for_table(table, top_count, bottom_count, left_count, right_count)

        refreshed = _floor_layout_queryset().filter(rooms__tables=table).first()
        table_obj = OfficeTable.objects.prefetch_related('seats').get(pk=table.pk)
        return Response(OfficeTableSerializer(table_obj, context={'request': request}).data, status=status.HTTP_201_CREATED)

    def destroy(self, request, *args, **kwargs):
        table = self.get_object()
        occupied = EmployeeSeatAssignment.objects.filter(seat__table=table, is_active=True).exists()
        if occupied and request.query_params.get('force') != 'true':
            return Response(
                {'detail': 'Cannot delete a table with occupied seats. Unassign employees first.'},
                status=status.HTTP_400_BAD_REQUEST,
            )
        EmployeeSeatAssignment.objects.filter(seat__table=table, is_active=True).update(is_active=False)
        table.seats.update(is_active=False)
        table.is_active = False
        table.save(update_fields=['is_active'])
        return Response(status=status.HTTP_204_NO_CONTENT)

    @action(detail=True, methods=['post'])
    def generate_seats(self, request, pk=None):
        table = self.get_object()
        existing_count = table.seats.filter(is_active=True).count()
        gap_raw = request.data.get('gap', None)
        try:
            gap = float(gap_raw) if gap_raw is not None and gap_raw != '' else None
        except (TypeError, ValueError):
            gap = None
        seats = generate_seats_for_table(
            table,
            top_count=int(request.data.get('top_seats', 0) or 0),
            bottom_count=int(request.data.get('bottom_seats', 0) or 0),
            left_count=int(request.data.get('left_seats', 0) or 0),
            right_count=int(request.data.get('right_seats', 0) or 0),
            start_index=existing_count + 1,
            gap=gap,
        )
        return Response(OfficeSeatSerializer(seats, many=True, context={'request': request}).data)

    @action(detail=True, methods=['post'])
    def duplicate(self, request, pk=None):
        orig = self.get_object()
        copy = OfficeTable.objects.create(
            room=orig.room,
            group=orig.group,
            label=f"{orig.label} (Copy)",
            table_type=orig.table_type,
            x=orig.x + 30,
            y=orig.y + 30,
            width=orig.width,
            height=orig.height,
            rotation=orig.rotation,
            z_index=orig.z_index + 1,
            color=orig.color,
            group_key=orig.group_key,
            is_locked=False,
        )
        for s in orig.seats.filter(is_active=True):
            OfficeSeat.objects.create(
                table=copy,
                seat_label=s.seat_label,
                side=s.side,
                rel_x=s.rel_x,
                rel_y=s.rel_y,
                rotation=s.rotation,
            )
        return Response(OfficeTableSerializer(copy, context={'request': request}).data, status=status.HTTP_201_CREATED)


class OfficeSeatViewSet(viewsets.ModelViewSet):
    permission_classes = [CanEditLayout]
    serializer_class = OfficeSeatSerializer

    def get_queryset(self):
        return OfficeSeat.objects.filter(is_active=True).select_related('table')

    def destroy(self, request, *args, **kwargs):
        seat = self.get_object()
        if seat.assignments.filter(is_active=True).exists():
            return Response(
                {'detail': 'Cannot remove an occupied seat. Unassign the employee first.'},
                status=status.HTTP_400_BAD_REQUEST,
            )
        seat.is_active = False
        seat.save(update_fields=['is_active'])
        return Response(status=status.HTTP_204_NO_CONTENT)


class OfficePropViewSet(viewsets.ModelViewSet):
    permission_classes = [CanEditLayout]
    serializer_class = OfficePropSerializer

    def get_queryset(self):
        qs = OfficeProp.objects.filter(is_active=True)
        floor_id = self.request.query_params.get('floor')
        if floor_id:
            qs = qs.filter(floor_id=floor_id)
        return qs

    def destroy(self, request, *args, **kwargs):
        prop = self.get_object()
        prop.is_active = False
        prop.save(update_fields=['is_active'])
        return Response(status=status.HTTP_204_NO_CONTENT)


class EmployeeAssignmentViewSet(viewsets.ViewSet):
    permission_classes = [CanManageSeating]

    @action(detail=False, methods=['post'])
    def assign(self, request):
        assignment = assign_employee_to_seat(
            employee_id=request.data.get('employee_id'),
            seat_id=request.data.get('seat_id'),
            user=request.user,
            reason=request.data.get('reason', ''),
            replace_existing=bool(request.data.get('replace_existing', False)),
        )
        return Response(EmployeeSeatAssignmentSerializer(assignment, context={'request': request}).data, status=status.HTTP_201_CREATED)

    @action(detail=False, methods=['post'])
    def unassign(self, request):
        assignment = unassign_seat(
            seat_id=request.data.get('seat_id'),
            user=request.user,
            reason=request.data.get('reason', ''),
        )
        return Response(EmployeeSeatAssignmentSerializer(assignment, context={'request': request}).data)

    @action(detail=False, methods=['post'])
    def move(self, request):
        assignment = move_employee_seat(
            employee_id=request.data.get('employee_id'),
            target_seat_id=request.data.get('target_seat_id'),
            user=request.user,
            reason=request.data.get('reason', ''),
        )
        return Response(EmployeeSeatAssignmentSerializer(assignment, context={'request': request}).data)

    @action(detail=False, methods=['post'])
    def place_or_swap(self, request):
        assignment = place_or_swap_employee_seat(
            employee_id=request.data.get('employee_id'),
            target_seat_id=request.data.get('target_seat_id'),
            user=request.user,
            reason=request.data.get('reason', ''),
        )
        return Response(EmployeeSeatAssignmentSerializer(assignment, context={'request': request}).data)

    @action(detail=False, methods=['post'])
    def swap(self, request):
        assignment = swap_seat_employees(
            seat_a_id=request.data.get('seat_a_id'),
            seat_b_id=request.data.get('seat_b_id'),
            user=request.user,
            reason=request.data.get('reason', ''),
        )
        return Response(EmployeeSeatAssignmentSerializer(assignment, context={'request': request}).data)

    @action(detail=False, methods=['get'])
    def history(self, request):
        qs = EmployeeSeatAssignment.objects.select_related(
            'employee__department', 'seat__table__room__floor', 'assigned_by'
        )
        seat_id = request.query_params.get('seat_id')
        employee_id = request.query_params.get('employee_id')
        if seat_id:
            qs = qs.filter(seat_id=seat_id)
        if employee_id:
            qs = qs.filter(employee_id=employee_id)
        return Response(EmployeeSeatAssignmentSerializer(qs[:30], many=True, context={'request': request}).data)


class AssetLocationViewSet(viewsets.ViewSet):
    permission_classes = [CanManageAssetLocations]

    @action(detail=False, methods=['post'])
    def place(self, request):
        loc = place_or_move_asset(
            asset_id=request.data.get('asset_id'),
            location_type=request.data.get('location_type'),
            target_id=request.data.get('target_id'),
            user=request.user,
            notes=request.data.get('notes', ''),
            x=request.data.get('x'),
            y=request.data.get('y'),
        )
        return Response(AssetLocationSerializer(loc, context={'request': request}).data, status=status.HTTP_201_CREATED)

    @action(detail=False, methods=['post'])
    def unplace(self, request):
        loc = unplace_asset(asset_id=request.data.get('asset_id'))
        return Response(AssetLocationSerializer(loc, context={'request': request}).data)

    @action(detail=False, methods=['get'])
    def history(self, request):
        qs = AssetLocation.objects.select_related(
            'asset__segment', 'floor', 'room', 'table', 'seat', 'updated_by'
        )
        asset_id = request.query_params.get('asset_id')
        if asset_id:
            qs = qs.filter(asset_id=asset_id)
        return Response(AssetLocationSerializer(qs[:30], many=True, context={'request': request}).data)


class EmployeeDirectoryView(views.APIView):
    permission_classes = [CanViewOfficeMap]

    def get(self, request):
        q = request.query_params.get('q', '').strip()
        qs = Employee.objects.filter(is_active=True, is_deleted=False).select_related(
            'department', 'branch'
        )
        branch_id = request.query_params.get('branch')
        if branch_id:
            qs = qs.filter(branch_id=branch_id)
        if q:
            qs = qs.filter(Q(full_name__icontains=q) | Q(employee_code__icontains=q))
        active_map = {
            a.employee_id: a
            for a in EmployeeSeatAssignment.objects.filter(is_active=True).select_related('seat__table__room__floor')
        }
        results = []
        for emp in qs:
            item = EmployeeBriefSerializer(emp, context={'request': request}).data
            ass = active_map.get(emp.id)
            item['current_seat'] = (
                {
                    'assignment_id': ass.id,
                    'seat_id': ass.seat_id,
                    'seat_label': ass.seat.seat_label,
                    'table_id': ass.seat.table_id,
                    'table_label': ass.seat.table.label,
                    'room_id': ass.seat.table.room_id,
                    'room_name': ass.seat.table.room.name,
                    'floor_id': ass.seat.table.room.floor_id,
                    'floor_name': ass.seat.table.room.floor.name,
                }
                if ass
                else None
            )
            results.append(item)
        return Response(results)


class AssetDirectoryView(views.APIView):
    permission_classes = [CanViewOfficeMap]

    def get(self, request):
        q = request.query_params.get('q', '').strip()
        qs = Asset.objects.filter(is_active=True).select_related('segment', 'assigned_to')
        if q:
            filters = Q(asset_id__icontains=q) | Q(name__icontains=q) | Q(segment__name__icontains=q)
            if user_can_view_sensitive(request.user):
                filters |= Q(serial_number__icontains=q)
            qs = qs.filter(filters)

        active_locs = {
            loc.asset_id: loc
            for loc in AssetLocation.objects.filter(is_active=True).select_related(
                'floor', 'room', 'table', 'seat'
            )
        }
        results = []
        for asset in qs:
            item = AssetBriefSerializer(asset, context={'request': request}).data
            loc = active_locs.get(asset.id)
            item['mapped_location'] = (
                {
                    'id': loc.id,
                    'location_type': loc.location_type,
                    'floor_id': loc.floor_id,
                    'floor_name': loc.floor.name if loc.floor else None,
                    'room_id': loc.room_id,
                    'room_name': loc.room.name if loc.room else None,
                    'table_id': loc.table_id,
                    'table_label': loc.table.label if loc.table else None,
                    'seat_id': loc.seat_id,
                    'seat_label': loc.seat.seat_label if loc.seat else None,
                }
                if loc
                else None
            )
            results.append(item)
        return Response(results)


class UnifiedSearchView(views.APIView):
    permission_classes = [CanViewOfficeMap]

    def get(self, request):
        q = request.query_params.get('q', '').strip()
        if not q:
            return Response({'employees': [], 'assets': [], 'rooms': []})

        can_sensitive = user_can_view_sensitive(request.user)

        emp_q = Q(full_name__icontains=q)
        if can_sensitive:
            emp_q |= Q(employee_code__icontains=q)
        employees = Employee.objects.filter(emp_q, is_active=True, is_deleted=False).select_related('department')[:15]
        emp_assignments = {
            a.employee_id: a
            for a in EmployeeSeatAssignment.objects.filter(
                employee_id__in=[e.id for e in employees], is_active=True
            ).select_related('seat__table__room__floor')
        }
        emp_results = []
        for emp in employees:
            ass = emp_assignments.get(emp.id)
            emp_results.append({
                'type': 'employee',
                'id': emp.id,
                'title': emp.full_name,
                'subtitle': f"{emp.designation or emp.role}" + (f" · {emp.employee_code}" if can_sensitive else ''),
                'mapped': ass is not None,
                'floor_id': ass.seat.table.room.floor_id if ass else None,
                'room_id': ass.seat.table.room_id if ass else None,
                'table_id': ass.seat.table_id if ass else None,
                'seat_id': ass.seat_id if ass else None,
                'location_label': (
                    f"{ass.seat.table.room.floor.name} → {ass.seat.table.room.name} → {ass.seat.table.label} → {ass.seat.seat_label}"
                    if ass
                    else 'Not seated'
                ),
            })

        asset_q = Q(asset_id__icontains=q) | Q(name__icontains=q) | Q(segment__name__icontains=q) | Q(assigned_to__full_name__icontains=q)
        if can_sensitive:
            asset_q |= Q(serial_number__icontains=q)
        assets = Asset.objects.filter(asset_q, is_active=True).select_related('segment', 'assigned_to')[:15]
        asset_locs = {
            loc.asset_id: loc
            for loc in AssetLocation.objects.filter(
                asset_id__in=[a.id for a in assets], is_active=True
            ).select_related('floor', 'room', 'table', 'seat')
        }
        asset_results = []
        for asset in assets:
            loc = asset_locs.get(asset.id)
            loc_parts = []
            if loc:
                if loc.floor:
                    loc_parts.append(loc.floor.name)
                if loc.room:
                    loc_parts.append(loc.room.name)
                if loc.table:
                    loc_parts.append(loc.table.label)
                if loc.seat:
                    loc_parts.append(loc.seat.seat_label)
            asset_results.append({
                'type': 'asset',
                'id': asset.id,
                'asset_id': asset.asset_id,
                'title': f"{asset.asset_id} — {asset.name}",
                'subtitle': f"{asset.segment.name} · {asset.status}",
                'mapped': loc is not None,
                'floor_id': loc.floor_id if loc else None,
                'room_id': loc.room_id if loc else None,
                'table_id': loc.table_id if loc else None,
                'seat_id': loc.seat_id if loc else None,
                'location_label': ' → '.join(loc_parts) if loc else 'Location not mapped',
            })

        rooms = OfficeRoom.objects.filter(
            Q(name__icontains=q) | Q(code__icontains=q), is_active=True
        ).select_related('floor')[:10]
        room_results = [
            {
                'type': 'room',
                'id': r.id,
                'title': r.name,
                'subtitle': r.floor.name,
                'mapped': True,
                'floor_id': r.floor_id,
                'room_id': r.id,
                'table_id': None,
                'seat_id': None,
                'location_label': f"{r.floor.name} → {r.name}",
            }
            for r in rooms
        ]

        return Response({'employees': emp_results, 'assets': asset_results, 'rooms': room_results})
