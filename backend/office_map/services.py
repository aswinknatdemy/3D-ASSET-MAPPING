from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import transaction
from django.utils import timezone
from rest_framework.exceptions import ValidationError

from erp_core.models import Employee, Asset
from .models import (
    OfficeFloor,
    OfficeRoom,
    OfficeTable,
    OfficeSeat,
    EmployeeSeatAssignment,
    AssetLocation,
    LayoutRevision,
    OfficeProp,
)


def _seat_positions_for_side(table: OfficeTable, side: str, count: int, gap=None):
    """Return [(rel_x, rel_y, rotation), ...] for `count` chairs on one side."""
    if count <= 0:
        return []

    edge = 11.0
    if side in ('TOP', 'BOTTOM'):
        ry = -edge if side == 'TOP' else round(table.height + edge, 1)
        rot = 0 if side == 'TOP' else 180
        if count == 1:
            return [(round(table.width / 2, 1), ry, rot)]
        if gap is not None and float(gap) > 0:
            g = float(gap)
            max_g = max(1.0, (table.width - 32.0) / (count - 1))
            g = min(g, max_g)
            total = g * (count - 1)
            start = (table.width - total) / 2
            return [(round(start + i * g, 1), ry, rot) for i in range(count)]
        ratio = 0.27 if count == 2 else 0.16
        cap = 30.0 if count == 2 else 22.0
        pad = min(cap, round(table.width * ratio, 1))
        return [
            (round(pad + ((table.width - 2 * pad) * i) / (count - 1), 1), ry, rot)
            for i in range(count)
        ]

    rx = -edge if side == 'LEFT' else round(table.width + edge, 1)
    rot = 270 if side == 'LEFT' else 90
    if count == 1:
        return [(rx, round(table.height / 2, 1), rot)]
    if gap is not None and float(gap) > 0:
        g = float(gap)
        max_g = max(1.0, (table.height - 32.0) / (count - 1))
        g = min(g, max_g)
        total = g * (count - 1)
        start = (table.height - total) / 2
        return [(rx, round(start + i * g, 1), rot) for i in range(count)]
    ratio = 0.27 if count == 2 else 0.16
    cap = 30.0 if count == 2 else 22.0
    pad = min(cap, round(table.height * ratio, 1))
    return [
        (rx, round(pad + ((table.height - 2 * pad) * i) / (count - 1), 1), rot)
        for i in range(count)
    ]


def redistribute_seats_on_side(table: OfficeTable, side: str, gap=None):
    """Reposition all active seats on a side (keeps labels / assignments)."""
    seats = list(
        OfficeSeat.objects.filter(table=table, side=side, is_active=True).order_by('id')
    )
    if not seats:
        return seats
    positions = _seat_positions_for_side(table, side, len(seats), gap=gap)
    for seat, (rx, ry, rot) in zip(seats, positions):
        seat.rel_x = rx
        seat.rel_y = ry
        seat.rotation = rot
    OfficeSeat.objects.bulk_update(seats, ['rel_x', 'rel_y', 'rotation'])
    return seats


def generate_seats_for_table(
    table: OfficeTable,
    top_count=0,
    bottom_count=0,
    left_count=0,
    right_count=0,
    start_index=1,
    gap=None,
):
    """Create OfficeSeat records, then redistribute each affected side evenly (or by gap)."""
    # Standalone seats (no desk): one centered chair for non-asset employee seating
    if table.table_type == 'SEAT_ONLY':
        count = max(1, int(top_count or 0) + int(bottom_count or 0) + int(left_count or 0) + int(right_count or 0))
        existing = OfficeSeat.objects.filter(table=table, is_active=True).count()
        created = []
        for i in range(count):
            created.append(OfficeSeat(
                table=table,
                seat_label=f"SEAT-{existing + i + 1}" if count > 1 else 'SEAT',
                side='CUSTOM',
                rel_x=round(table.width / 2, 1),
                rel_y=round(table.height / 2, 1),
                rotation=0,
                is_active=True,
            ))
        if created:
            OfficeSeat.objects.bulk_create(created)
        return OfficeSeat.objects.filter(table=table, is_active=True)

    seats = []
    idx = start_index
    affected = []

    def add_row(count, side):
        nonlocal idx
        if count <= 0:
            return
        affected.append(side)
        # Placeholder positions — redistribute_seats_on_side fixes them after create.
        for _ in range(count):
            seats.append(OfficeSeat(
                table=table,
                seat_label=f"S{idx}",
                side=side,
                rel_x=0,
                rel_y=0,
                rotation=0 if side == 'TOP' else 180 if side == 'BOTTOM' else 270 if side == 'LEFT' else 90,
                is_active=True,
            ))
            idx += 1

    add_row(top_count, 'TOP')
    add_row(bottom_count, 'BOTTOM')
    add_row(left_count, 'LEFT')
    add_row(right_count, 'RIGHT')

    if seats:
        OfficeSeat.objects.bulk_create(seats)
    for side in affected:
        redistribute_seats_on_side(table, side, gap=gap)
    return OfficeSeat.objects.filter(table=table, is_active=True)


@transaction.atomic
def assign_employee_to_seat(employee_id: int, seat_id: int, user, reason: str = '', replace_existing: bool = False):
    try:
        employee = Employee.objects.select_for_update().get(pk=employee_id, is_active=True, is_deleted=False)
    except Employee.DoesNotExist:
        raise ValidationError({'employee_id': 'Active employee not found.'})

    try:
        seat = OfficeSeat.objects.select_for_update().select_related('table__room__floor').get(pk=seat_id, is_active=True)
    except OfficeSeat.DoesNotExist:
        raise ValidationError({'seat_id': 'Active seat not found.'})

    if not seat.table.is_active or not seat.table.room.is_active or not seat.table.room.floor.is_active:
        raise ValidationError({'seat_id': 'Cannot assign to a seat in an inactive table, room, or floor.'})

    existing_seat_occ = EmployeeSeatAssignment.objects.select_for_update().filter(seat=seat, is_active=True).first()
    if existing_seat_occ:
        if existing_seat_occ.employee_id == employee.id:
            return existing_seat_occ
        raise ValidationError({'seat_id': f'Seat {seat.seat_label} is already occupied by {existing_seat_occ.employee.full_name}.'})

    existing_emp_occ = EmployeeSeatAssignment.objects.select_for_update().filter(employee=employee, is_active=True).first()
    if existing_emp_occ:
        if not replace_existing:
            raise ValidationError({
                'employee_id': f'{employee.full_name} is already seated at {existing_emp_occ.seat.table.label} / {existing_emp_occ.seat.seat_label}. Use move instead.'
            })
        existing_emp_occ.is_active = False
        existing_emp_occ.ended_at = timezone.now()
        existing_emp_occ.save(update_fields=['is_active', 'ended_at'])

    return EmployeeSeatAssignment.objects.create(
        employee=employee,
        seat=seat,
        assigned_by=user,
        reason=reason,
        is_active=True,
    )


@transaction.atomic
def unassign_seat(seat_id: int, user, reason: str = ''):
    assignment = EmployeeSeatAssignment.objects.select_for_update().filter(seat_id=seat_id, is_active=True).first()
    if not assignment:
        raise ValidationError({'seat_id': 'Seat is currently vacant.'})
    assignment.is_active = False
    assignment.ended_at = timezone.now()
    if reason:
        assignment.reason = f"{assignment.reason} | Unassigned: {reason}".strip(' |')
    assignment.save(update_fields=['is_active', 'ended_at', 'reason'])
    return assignment


@transaction.atomic
def move_employee_seat(employee_id: int, target_seat_id: int, user, reason: str = ''):
    return assign_employee_to_seat(employee_id, target_seat_id, user, reason=reason, replace_existing=True)


@transaction.atomic
def place_or_swap_employee_seat(employee_id: int, target_seat_id: int, user, reason: str = ''):
    """Assign an employee to target_seat, or move/swap if already seated or target is occupied."""
    try:
        employee = Employee.objects.select_for_update().get(pk=employee_id, is_active=True, is_deleted=False)
    except Employee.DoesNotExist:
        raise ValidationError({'employee_id': 'Active employee not found.'})

    try:
        target_seat = OfficeSeat.objects.select_for_update().select_related('table__room__floor').get(pk=target_seat_id, is_active=True)
    except OfficeSeat.DoesNotExist:
        raise ValidationError({'seat_id': 'Active seat not found.'})

    if not target_seat.table.is_active or not target_seat.table.room.is_active or not target_seat.table.room.floor.is_active:
        raise ValidationError({'seat_id': 'Cannot assign to a seat in an inactive table, room, or floor.'})

    target_occ = EmployeeSeatAssignment.objects.select_for_update().filter(seat=target_seat, is_active=True).first()
    if target_occ and target_occ.employee_id == employee.id:
        return target_occ

    source_occ = EmployeeSeatAssignment.objects.select_for_update().filter(employee=employee, is_active=True).first()
    source_seat = source_occ.seat if source_occ else None
    other_employee = target_occ.employee if target_occ else None
    now = timezone.now()

    if source_occ:
        source_occ.is_active = False
        source_occ.ended_at = now
        source_occ.save(update_fields=['is_active', 'ended_at'])

    if target_occ:
        target_occ.is_active = False
        target_occ.ended_at = now
        target_occ.save(update_fields=['is_active', 'ended_at'])

    new_assignment = EmployeeSeatAssignment.objects.create(
        employee=employee,
        seat=target_seat,
        assigned_by=user,
        reason=reason or ('Swapped seat' if (source_seat and other_employee) else 'Dragged to seat'),
        is_active=True,
    )

    if source_seat and other_employee:
        EmployeeSeatAssignment.objects.create(
            employee=other_employee,
            seat=source_seat,
            assigned_by=user,
            reason=reason or f'Swapped with {employee.full_name}',
            is_active=True,
        )

    return new_assignment


@transaction.atomic
def swap_seat_employees(seat_a_id: int, seat_b_id: int, user, reason: str = ''):
    if seat_a_id == seat_b_id:
        raise ValidationError({'seat_b_id': 'Select a different seat to swap.'})
    occ_a = EmployeeSeatAssignment.objects.select_for_update().filter(seat_id=seat_a_id, is_active=True).first()
    occ_b = EmployeeSeatAssignment.objects.select_for_update().filter(seat_id=seat_b_id, is_active=True).first()
    if not occ_a and not occ_b:
        raise ValidationError({'seat_a_id': 'At least one seat must be occupied.'})
    if occ_a:
        return place_or_swap_employee_seat(occ_a.employee_id, seat_b_id, user, reason=reason)
    return place_or_swap_employee_seat(occ_b.employee_id, seat_a_id, user, reason=reason)


@transaction.atomic
def place_or_move_asset(asset_id: int, location_type: str, target_id: int, user, notes: str = '', x=None, y=None):
    try:
        asset = Asset.objects.select_for_update().get(pk=asset_id, is_active=True)
    except Asset.DoesNotExist:
        raise ValidationError({'asset_id': 'Active asset not found.'})

    location_type = (location_type or '').upper()
    kwargs = {'asset': asset, 'location_type': location_type, 'updated_by': user, 'notes': notes, 'x': x, 'y': y}

    if location_type == 'SEAT':
        kwargs['seat'] = OfficeSeat.objects.filter(pk=target_id, is_active=True).select_related('table__room__floor').first()
    elif location_type == 'TABLE':
        kwargs['table'] = OfficeTable.objects.filter(pk=target_id, is_active=True).select_related('room__floor').first()
    elif location_type == 'ROOM':
        kwargs['room'] = OfficeRoom.objects.filter(pk=target_id, is_active=True).select_related('floor').first()
    elif location_type == 'FLOOR':
        kwargs['floor'] = OfficeFloor.objects.filter(pk=target_id, is_active=True).first()
    else:
        raise ValidationError({'location_type': 'Invalid location_type. Must be SEAT, TABLE, ROOM, or FLOOR.'})

    current = AssetLocation.objects.select_for_update().filter(asset=asset, is_active=True).first()
    if current:
        current.is_active = False
        current.ended_at = timezone.now()
        current.save(update_fields=['is_active', 'ended_at'])

    new_loc = AssetLocation(**kwargs)
    try:
        new_loc.clean()
    except DjangoValidationError as exc:
        raise ValidationError(exc.message_dict if hasattr(exc, 'message_dict') else {'detail': exc.messages})

    new_loc.save()
    return new_loc


@transaction.atomic
def unplace_asset(asset_id: int):
    current = AssetLocation.objects.select_for_update().filter(asset_id=asset_id, is_active=True).first()
    if not current:
        raise ValidationError({'asset_id': 'Asset has no active mapped location.'})
    current.is_active = False
    current.ended_at = timezone.now()
    current.save(update_fields=['is_active', 'ended_at'])
    return current


@transaction.atomic
def save_floor_layout_atomic(floor_id: int, expected_version: int, payload: dict, user):
    floor = OfficeFloor.objects.select_for_update().get(pk=floor_id, is_active=True)
    if expected_version is not None and int(expected_version) != floor.version:
        return None, floor.version

    floor_data = payload.get('floor') or {}
    if 'name' in floor_data:
        floor.name = floor_data['name']
    if 'width' in floor_data:
        floor.width = max(400, int(floor_data['width']))
    if 'height' in floor_data:
        floor.height = max(300, int(floor_data['height']))
    if 'ceiling_height' in floor_data:
        floor.ceiling_height = max(2.0, float(floor_data['ceiling_height']))
    if 'floor_color' in floor_data:
        floor.floor_color = floor_data['floor_color']
    if 'level_number' in floor_data:
        floor.level_number = int(floor_data['level_number'])
    if 'sort_order' in floor_data:
        floor.sort_order = max(0, int(floor_data['sort_order']))

    rooms_data = payload.get('rooms', [])
    tables_data = payload.get('tables', [])
    seats_data = payload.get('seats', [])
    props_data = payload.get('props', [])

    for r_item in rooms_data:
        upd = {
            'x': r_item['x'],
            'y': r_item['y'],
            'width': max(160, r_item['width']),
            'height': max(120, r_item['height']),
        }
        if 'name' in r_item:
            upd['name'] = r_item['name']
        if 'wall_style' in r_item:
            upd['wall_style'] = r_item['wall_style']
        if 'room_type' in r_item:
            upd['room_type'] = r_item['room_type']
        if 'wall_height' in r_item:
            upd['wall_height'] = max(1.0, float(r_item['wall_height']))
        if 'color' in r_item:
            upd['color'] = r_item['color']
        if 'group_key' in r_item:
            upd['group_key'] = r_item['group_key']
        OfficeRoom.objects.filter(pk=r_item['id'], floor=floor).update(**upd)

    for t_item in tables_data:
        upd_t = {
            'x': t_item['x'],
            'y': t_item['y'],
            'width': max(60, t_item['width']),
            'height': max(40, t_item['height']),
            'rotation': t_item.get('rotation', 0) % 360,
            'z_index': t_item.get('z_index', 1),
            'group_id': t_item.get('group', None),
        }
        if 'label' in t_item:
            upd_t['label'] = t_item['label']
        if 'color' in t_item:
            upd_t['color'] = t_item['color']
        if 'group_key' in t_item:
            upd_t['group_key'] = t_item['group_key']
        if 'room' in t_item:
            upd_t['room_id'] = t_item['room']
        OfficeTable.objects.filter(pk=t_item['id'], room__floor=floor).update(**upd_t)

    for s_item in seats_data:
        upd_s = {
            'rel_x': s_item['rel_x'],
            'rel_y': s_item['rel_y'],
            'rotation': s_item.get('rotation', 0) % 360,
        }
        if 'color' in s_item:
            upd_s['color'] = s_item['color']
        OfficeSeat.objects.filter(pk=s_item['id'], table__room__floor=floor).update(**upd_s)

    for p_item in props_data:
        upd_p = {
            'x': p_item['x'],
            'y': p_item['y'],
            'width': max(16, p_item.get('width', 40)),
            'height': max(16, p_item.get('height', 40)),
            'rotation': p_item.get('rotation', 0) % 360,
            'on_table': bool(p_item.get('on_table', False)),
        }
        if 'color' in p_item:
            upd_p['color'] = p_item['color']
        if 'group_key' in p_item:
            upd_p['group_key'] = p_item['group_key']
        if 'label' in p_item:
            upd_p['label'] = p_item['label']
        if 'metadata' in p_item and isinstance(p_item['metadata'], dict):
            upd_p['metadata'] = p_item['metadata']
        OfficeProp.objects.filter(pk=p_item['id'], floor=floor).update(**upd_p)

    floor.version += 1
    floor.save(update_fields=[
        'name', 'width', 'height', 'ceiling_height', 'floor_color',
        'level_number', 'sort_order', 'version', 'updated_at',
    ])

    LayoutRevision.objects.create(
        floor=floor,
        version=floor.version,
        changed_by=user,
        summary=payload.get('summary', 'Updated floor layout'),
    )
    return floor, floor.version
