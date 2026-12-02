from django.conf import settings
from django.core.exceptions import ValidationError
from django.db import models
from django.db.models import Q
from django.utils import timezone


class OfficeFloor(models.Model):
    company = models.ForeignKey('erp_core.Company', on_delete=models.CASCADE, related_name='office_floors')
    branch = models.ForeignKey('erp_core.Branch', on_delete=models.SET_NULL, null=True, blank=True, related_name='office_floors')
    name = models.CharField(max_length=120)
    code = models.CharField(max_length=30, blank=True, default='')
    level_number = models.IntegerField(default=1)
    sort_order = models.PositiveIntegerField(default=1)
    width = models.PositiveIntegerField(default=1600)
    height = models.PositiveIntegerField(default=1000)
    ceiling_height = models.FloatField(default=3.2)
    floor_color = models.CharField(max_length=30, default='#f4f6f9')
    version = models.PositiveIntegerField(default=1)
    is_active = models.BooleanField(default=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ['sort_order', 'level_number', 'name']

    def __str__(self):
        return f"{self.name} (v{self.version})"


class OfficeRoom(models.Model):
    ROOM_TYPES = [
        ('WORK_AREA', 'Work Area'),
        ('MEETING', 'Meeting Room'),
        ('CABIN', 'Private Cabin'),
        ('SERVER', 'Server / IT Room'),
        ('LOUNGE', 'Lounge / Pantry'),
        ('OTHER', 'Other'),
    ]
    WALL_STYLES = [
        ('GLASS', 'Glass Partition'),
        ('SOLID', 'Solid Wall'),
        ('OPEN', 'Open Zone'),
    ]

    floor = models.ForeignKey(OfficeFloor, on_delete=models.CASCADE, related_name='rooms')
    name = models.CharField(max_length=120)
    code = models.CharField(max_length=30, blank=True, default='')
    room_type = models.CharField(max_length=20, choices=ROOM_TYPES, default='WORK_AREA')
    wall_style = models.CharField(max_length=15, choices=WALL_STYLES, default='GLASS')
    x = models.FloatField(default=40)
    y = models.FloatField(default=40)
    width = models.FloatField(default=460)
    height = models.FloatField(default=340)
    wall_height = models.FloatField(default=2.65)
    color = models.CharField(max_length=30, default='#1e293b')
    group_key = models.CharField(max_length=60, blank=True, default='')
    is_locked = models.BooleanField(default=False)
    is_active = models.BooleanField(default=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ['name']

    def __str__(self):
        return f"{self.floor.name} / {self.name}"


class TableGroup(models.Model):
    room = models.ForeignKey(OfficeRoom, on_delete=models.CASCADE, related_name='table_groups')
    name = models.CharField(max_length=120)
    code = models.CharField(max_length=30, blank=True, default='')
    color = models.CharField(max_length=30, default='#6366f1')
    is_active = models.BooleanField(default=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ['name']

    def __str__(self):
        return f"{self.room.name} - {self.name}"


class OfficeTable(models.Model):
    TABLE_TYPES = [
        ('SINGLE', 'Single-Sided Desk'),
        ('DOUBLE', 'Double-Sided Desk'),
        ('BENCH', 'Long Bench Desk'),
        ('ROUND', 'Round Table'),
        ('L_SHAPED', 'L-Shaped Desk'),
        ('SEAT_ONLY', 'Standalone Seat (no desk)'),
    ]

    room = models.ForeignKey(OfficeRoom, on_delete=models.CASCADE, related_name='tables')
    group = models.ForeignKey(TableGroup, on_delete=models.SET_NULL, null=True, blank=True, related_name='tables')
    label = models.CharField(max_length=80)
    table_type = models.CharField(max_length=20, choices=TABLE_TYPES, default='DOUBLE')
    x = models.FloatField(default=80)
    y = models.FloatField(default=80)
    width = models.FloatField(default=180)
    height = models.FloatField(default=90)
    rotation = models.FloatField(default=0)
    z_index = models.IntegerField(default=1)
    color = models.CharField(max_length=30, default='#fcfcfd')
    group_key = models.CharField(max_length=60, blank=True, default='')
    is_locked = models.BooleanField(default=False)
    is_active = models.BooleanField(default=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ['z_index', 'label']

    def clean(self):
        if self.group and self.group.room_id != self.room_id:
            raise ValidationError('Table group must belong to the same room as the table.')

    def __str__(self):
        return f"{self.label} ({self.room.name})"


class OfficeSeat(models.Model):
    SIDE_CHOICES = [
        ('TOP', 'Top'),
        ('BOTTOM', 'Bottom'),
        ('LEFT', 'Left'),
        ('RIGHT', 'Right'),
        ('CUSTOM', 'Custom'),
    ]

    table = models.ForeignKey(OfficeTable, on_delete=models.CASCADE, related_name='seats')
    seat_label = models.CharField(max_length=40)
    side = models.CharField(max_length=15, choices=SIDE_CHOICES, default='TOP')
    rel_x = models.FloatField(default=0)
    rel_y = models.FloatField(default=0)
    rotation = models.FloatField(default=0)
    color = models.CharField(max_length=30, default='#1e293b')
    is_active = models.BooleanField(default=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ['seat_label']
        indexes = [
            models.Index(fields=['table', 'is_active']),
        ]

    def __str__(self):
        return f"{self.table.label}:{self.seat_label}"


class EmployeeSeatAssignment(models.Model):
    employee = models.ForeignKey('erp_core.Employee', on_delete=models.CASCADE, related_name='seat_assignments')
    seat = models.ForeignKey(OfficeSeat, on_delete=models.CASCADE, related_name='assignments')
    assigned_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='seat_assignments_made',
    )
    reason = models.CharField(max_length=255, blank=True, default='')
    started_at = models.DateTimeField(default=timezone.now)
    ended_at = models.DateTimeField(null=True, blank=True)
    is_active = models.BooleanField(default=True, db_index=True)

    class Meta:
        ordering = ['-started_at']
        constraints = [
            models.UniqueConstraint(
                fields=['employee'],
                condition=Q(is_active=True),
                name='uniq_active_seat_per_employee',
            ),
            models.UniqueConstraint(
                fields=['seat'],
                condition=Q(is_active=True),
                name='uniq_active_employee_per_seat',
            ),
        ]

    def __str__(self):
        status_str = 'Active' if self.is_active else 'Ended'
        return f"{self.employee.full_name} -> {self.seat} ({status_str})"


class AssetLocation(models.Model):
    LOCATION_TYPES = [
        ('SEAT', 'Seat'),
        ('TABLE', 'Table'),
        ('ROOM', 'Room'),
        ('FLOOR', 'Floor'),
    ]

    asset = models.ForeignKey('erp_core.Asset', on_delete=models.CASCADE, related_name='map_locations')
    location_type = models.CharField(max_length=15, choices=LOCATION_TYPES, default='SEAT')
    seat = models.ForeignKey(OfficeSeat, on_delete=models.SET_NULL, null=True, blank=True, related_name='asset_locations')
    table = models.ForeignKey(OfficeTable, on_delete=models.SET_NULL, null=True, blank=True, related_name='asset_locations')
    room = models.ForeignKey(OfficeRoom, on_delete=models.SET_NULL, null=True, blank=True, related_name='asset_locations')
    floor = models.ForeignKey(OfficeFloor, on_delete=models.SET_NULL, null=True, blank=True, related_name='asset_locations')
    x = models.FloatField(null=True, blank=True)
    y = models.FloatField(null=True, blank=True)
    updated_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='asset_locations_updated',
    )
    notes = models.CharField(max_length=255, blank=True, default='')
    started_at = models.DateTimeField(default=timezone.now)
    ended_at = models.DateTimeField(null=True, blank=True)
    is_active = models.BooleanField(default=True, db_index=True)

    class Meta:
        ordering = ['-started_at']
        constraints = [
            models.UniqueConstraint(
                fields=['asset'],
                condition=Q(is_active=True),
                name='uniq_active_location_per_asset',
            ),
        ]

    def clean(self):
        if self.location_type == 'SEAT':
            if not self.seat or not self.seat.is_active:
                raise ValidationError('An active seat is required for SEAT location_type.')
            self.table = self.seat.table
            self.room = self.seat.table.room
            self.floor = self.seat.table.room.floor
        elif self.location_type == 'TABLE':
            if not self.table or not self.table.is_active:
                raise ValidationError('An active table is required for TABLE location_type.')
            self.seat = None
            self.room = self.table.room
            self.floor = self.table.room.floor
        elif self.location_type == 'ROOM':
            if not self.room or not self.room.is_active:
                raise ValidationError('An active room is required for ROOM location_type.')
            self.seat = None
            self.table = None
            self.floor = self.room.floor
        elif self.location_type == 'FLOOR':
            if not self.floor or not self.floor.is_active:
                raise ValidationError('An active floor is required for FLOOR location_type.')
            self.seat = None
            self.table = None
            self.room = None

    def __str__(self):
        return f"{self.asset.asset_id} @ {self.location_type}"


class LayoutRevision(models.Model):
    floor = models.ForeignKey(OfficeFloor, on_delete=models.CASCADE, related_name='revisions')
    version = models.PositiveIntegerField()
    changed_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='layout_revisions',
    )
    summary = models.CharField(max_length=255, blank=True, default='')
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ['-created_at']

    def __str__(self):
        return f"{self.floor.name} v{self.version}"


class OfficeProp(models.Model):
    PROP_TYPES = [
        ('AC_UNIT', 'Split AC Unit'),
        ('WASTE_BASKET', 'Waste Basket'),
        ('FLOWER_VASE', 'Flower Vase with Flower'),
        ('FLOOR_PLANT', 'Potted Floor Plant'),
        ('GLASS_WALL', 'Glass Partition Wall'),
        ('SOLID_WALL', 'Solid Wall'),
        ('WALL_HALF', 'Half Solid Wall (1/2)'),
        ('WALL_QUARTER', 'Quarter Solid Wall (1/4)'),
        ('WALL_3_4', '3/4 Solid Wall'),
        ('WALL_3_4_GLASS', '3/4 Wall + Glass'),
        ('ROUTER', 'Wi-Fi Router'),
        ('PRINTER', 'Office Printer'),
        ('STAIR', 'Staircase'),
        ('STAIR_DOWN', 'Staircase (Down)'),
        ('VENDING_MACHINE', 'Vending Machine'),
        ('COFFEE_MACHINE', 'Coffee Machine'),
        ('REFRIGERATOR', 'Refrigerator'),
        ('WATER_FILTER', 'Water Filter / Dispenser'),
        ('DOOR_SINGLE_GLASS', 'Single Glass Door'),
        ('DOOR_DOUBLE_GLASS', 'Double Glass Door'),
        ('DOOR_SINGLE_WOOD', 'Single Wood Door'),
        ('DOOR_DOUBLE_WOOD', 'Double Wood Door'),
        ('WINDOW_SINGLE', 'Single Window'),
        ('WINDOW_DOUBLE', 'Double Window'),
        ('WALL_TEXT', '3D Wall Text'),
        ('WALL_LOGO', '3D Wall Logo'),
        ('CEILING_LIGHT', 'Top / Ceiling Light'),
    ]

    floor = models.ForeignKey(OfficeFloor, on_delete=models.CASCADE, related_name='props')
    room = models.ForeignKey(OfficeRoom, on_delete=models.SET_NULL, null=True, blank=True, related_name='props')
    table = models.ForeignKey(OfficeTable, on_delete=models.SET_NULL, null=True, blank=True, related_name='props')
    prop_type = models.CharField(max_length=20, choices=PROP_TYPES)
    label = models.CharField(max_length=80, blank=True, default='')
    x = models.FloatField(default=120)
    y = models.FloatField(default=120)
    width = models.FloatField(default=40)
    height = models.FloatField(default=40)
    rotation = models.FloatField(default=0)
    on_table = models.BooleanField(default=False)
    color = models.CharField(max_length=30, default='#ffffff')
    group_key = models.CharField(max_length=60, blank=True, default='')
    metadata = models.JSONField(default=dict, blank=True)
    is_active = models.BooleanField(default=True)
    is_locked = models.BooleanField(default=False)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ['prop_type', 'id']

    def __str__(self):
        return f"{self.get_prop_type_display()} ({self.floor.name})"
