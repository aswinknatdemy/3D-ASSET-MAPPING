from rest_framework import serializers
from erp_core.models import Employee, Asset
from .models import (
    OfficeFloor,
    OfficeRoom,
    TableGroup,
    OfficeTable,
    OfficeSeat,
    EmployeeSeatAssignment,
    AssetLocation,
    LayoutRevision,
    OfficeProp,
)
from .permissions import user_can_view_sensitive


class EmployeeBriefSerializer(serializers.ModelSerializer):
    department_name = serializers.CharField(source='department.name', read_only=True, default='')
    branch_name = serializers.CharField(source='branch.name', read_only=True, default='')
    profile_photo_url = serializers.SerializerMethodField()

    class Meta:
        model = Employee
        fields = [
            'id',
            'employee_code',
            'full_name',
            'designation',
            'department_name',
            'branch',
            'branch_name',
            'role',
            'gender',
            'email',
            'profile_photo_url',
        ]

    def get_profile_photo_url(self, obj):
        # Stub office-map employees have no uploaded photo yet — use a stable avatar.
        name = (obj.full_name or obj.employee_code or 'Employee').strip() or 'Employee'
        from urllib.parse import quote
        return (
            f"https://ui-avatars.com/api/?name={quote(name)}"
            f"&background=4F46E5&color=fff&size=128&bold=true"
        )

    def to_representation(self, instance):
        data = super().to_representation(instance)
        request = self.context.get('request')
        if request and not user_can_view_sensitive(request.user):
            data.pop('employee_code', None)
            data.pop('email', None)
        return data


class AssetBriefSerializer(serializers.ModelSerializer):
    segment_name = serializers.CharField(source='segment.name', read_only=True)
    segment_icon = serializers.CharField(source='segment.icon', read_only=True)
    assigned_to_name = serializers.CharField(source='assigned_to.full_name', read_only=True, default=None)

    class Meta:
        model = Asset
        fields = [
            'id',
            'asset_id',
            'name',
            'brand',
            'model_number',
            'serial_number',
            'status',
            'segment',
            'segment_name',
            'segment_icon',
            'assigned_to',
            'assigned_to_name',
            'specifications',
        ]

    def to_representation(self, instance):
        data = super().to_representation(instance)
        request = self.context.get('request')
        if request and not user_can_view_sensitive(request.user):
            data.pop('serial_number', None)
            data.pop('specifications', None)
        return data


class AssetLocationSerializer(serializers.ModelSerializer):
    asset_detail = AssetBriefSerializer(source='asset', read_only=True)
    floor_name = serializers.CharField(source='floor.name', read_only=True, default=None)
    room_name = serializers.CharField(source='room.name', read_only=True, default=None)
    table_label = serializers.CharField(source='table.label', read_only=True, default=None)
    seat_label = serializers.CharField(source='seat.seat_label', read_only=True, default=None)
    updated_by_name = serializers.CharField(source='updated_by.username', read_only=True, default=None)

    class Meta:
        model = AssetLocation
        fields = [
            'id',
            'asset',
            'asset_detail',
            'location_type',
            'seat',
            'table',
            'room',
            'floor',
            'floor_name',
            'room_name',
            'table_label',
            'seat_label',
            'x',
            'y',
            'notes',
            'started_at',
            'ended_at',
            'is_active',
            'updated_by_name',
        ]


class EmployeeSeatAssignmentSerializer(serializers.ModelSerializer):
    employee_detail = EmployeeBriefSerializer(source='employee', read_only=True)
    seat_label = serializers.CharField(source='seat.seat_label', read_only=True)
    table_label = serializers.CharField(source='seat.table.label', read_only=True)
    room_name = serializers.CharField(source='seat.table.room.name', read_only=True)
    floor_name = serializers.CharField(source='seat.table.room.floor.name', read_only=True)
    assigned_by_name = serializers.CharField(source='assigned_by.username', read_only=True, default=None)

    class Meta:
        model = EmployeeSeatAssignment
        fields = [
            'id',
            'employee',
            'employee_detail',
            'seat',
            'seat_label',
            'table_label',
            'room_name',
            'floor_name',
            'reason',
            'started_at',
            'ended_at',
            'is_active',
            'assigned_by_name',
        ]


class OfficeSeatSerializer(serializers.ModelSerializer):
    current_assignment = serializers.SerializerMethodField()
    assets = serializers.SerializerMethodField()

    class Meta:
        model = OfficeSeat
        fields = [
            'id',
            'table',
            'seat_label',
            'side',
            'rel_x',
            'rel_y',
            'rotation',
            'color',
            'is_active',
            'current_assignment',
            'assets',
        ]

    def get_current_assignment(self, obj):
        active = [a for a in obj.assignments.all() if a.is_active]
        if not active:
            return None
        return EmployeeSeatAssignmentSerializer(active[0], context=self.context).data

    def get_assets(self, obj):
        active = [loc for loc in obj.asset_locations.all() if loc.is_active]
        return AssetLocationSerializer(active, many=True, context=self.context).data


class OfficeTableSerializer(serializers.ModelSerializer):
    seats = OfficeSeatSerializer(many=True, read_only=True)
    group_name = serializers.CharField(source='group.name', read_only=True, default=None)
    group_color = serializers.CharField(source='group.color', read_only=True, default=None)
    assets = serializers.SerializerMethodField()

    class Meta:
        model = OfficeTable
        fields = [
            'id',
            'room',
            'group',
            'group_name',
            'group_color',
            'label',
            'table_type',
            'x',
            'y',
            'width',
            'height',
            'rotation',
            'z_index',
            'color',
            'group_key',
            'is_locked',
            'is_active',
            'seats',
            'assets',
        ]

    def get_assets(self, obj):
        active = [loc for loc in obj.asset_locations.all() if loc.is_active and loc.location_type == 'TABLE']
        return AssetLocationSerializer(active, many=True, context=self.context).data

    def validate(self, attrs):
        room = attrs.get('room') or (self.instance.room if self.instance else None)
        group = attrs.get('group')
        if group and room and group.room_id != room.id:
            raise serializers.ValidationError({'group': 'Table group must belong to the same room.'})
        return attrs


class TableGroupSerializer(serializers.ModelSerializer):
    class Meta:
        model = TableGroup
        fields = ['id', 'room', 'name', 'code', 'color', 'is_active']


class OfficeRoomSerializer(serializers.ModelSerializer):
    tables = OfficeTableSerializer(many=True, read_only=True)
    table_groups = TableGroupSerializer(many=True, read_only=True)
    assets = serializers.SerializerMethodField()

    class Meta:
        model = OfficeRoom
        fields = [
            'id',
            'floor',
            'name',
            'code',
            'room_type',
            'wall_style',
            'x',
            'y',
            'width',
            'height',
            'wall_height',
            'color',
            'group_key',
            'is_locked',
            'is_active',
            'table_groups',
            'tables',
            'assets',
        ]

    def get_assets(self, obj):
        active = [loc for loc in obj.asset_locations.all() if loc.is_active and loc.location_type == 'ROOM']
        return AssetLocationSerializer(active, many=True, context=self.context).data


class OfficeFloorListSerializer(serializers.ModelSerializer):
    branch_name = serializers.CharField(source='branch.name', read_only=True, default='')
    company_name = serializers.CharField(source='company.short_name', read_only=True, default='')
    room_count = serializers.SerializerMethodField()

    class Meta:
        model = OfficeFloor
        fields = [
            'id',
            'company',
            'company_name',
            'branch',
            'branch_name',
            'name',
            'code',
            'level_number',
            'sort_order',
            'width',
            'height',
            'ceiling_height',
            'floor_color',
            'version',
            'is_active',
            'room_count',
        ]

    def get_room_count(self, obj):
        return obj.rooms.filter(is_active=True).count()


class OfficePropSerializer(serializers.ModelSerializer):
    class Meta:
        model = OfficeProp
        fields = [
            'id',
            'floor',
            'room',
            'table',
            'prop_type',
            'label',
            'x',
            'y',
            'width',
            'height',
            'rotation',
            'on_table',
            'color',
            'group_key',
            'metadata',
            'is_locked',
            'is_active',
        ]


class OfficeFloorLayoutSerializer(OfficeFloorListSerializer):
    rooms = OfficeRoomSerializer(many=True, read_only=True)
    props = OfficePropSerializer(many=True, read_only=True)
    floor_assets = serializers.SerializerMethodField()

    class Meta(OfficeFloorListSerializer.Meta):
        fields = OfficeFloorListSerializer.Meta.fields + ['rooms', 'props', 'floor_assets']

    def get_floor_assets(self, obj):
        active = [loc for loc in obj.asset_locations.all() if loc.is_active and loc.location_type == 'FLOOR']
        return AssetLocationSerializer(active, many=True, context=self.context).data


class LayoutRevisionSerializer(serializers.ModelSerializer):
    changed_by_name = serializers.CharField(source='changed_by.username', read_only=True, default=None)

    class Meta:
        model = LayoutRevision
        fields = ['id', 'floor', 'version', 'changed_by_name', 'summary', 'created_at']
