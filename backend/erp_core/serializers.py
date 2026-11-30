from django.contrib.auth import get_user_model
from rest_framework import serializers
from .models import Company, Branch, Department, Employee, AssetSegment

User = get_user_model()


class BranchSerializer(serializers.ModelSerializer):
    class Meta:
        model = Branch
        fields = ['id', 'company', 'name', 'address', 'is_active']


class CompanySerializer(serializers.ModelSerializer):
    branches = BranchSerializer(many=True, read_only=True)

    class Meta:
        model = Company
        fields = ['id', 'name', 'short_name', 'prefix', 'is_active', 'branches']


class DepartmentSerializer(serializers.ModelSerializer):
    class Meta:
        model = Department
        fields = ['id', 'company', 'name', 'code']


class AssetSegmentSerializer(serializers.ModelSerializer):
    class Meta:
        model = AssetSegment
        fields = ['id', 'name', 'section', 'icon']


class CurrentUserSerializer(serializers.ModelSerializer):
    role = serializers.SerializerMethodField()
    employee_id = serializers.SerializerMethodField()
    employee_code = serializers.SerializerMethodField()
    full_name = serializers.SerializerMethodField()
    permissions = serializers.SerializerMethodField()

    class Meta:
        model = User
        fields = ['id', 'username', 'email', 'role', 'employee_id', 'employee_code', 'full_name', 'permissions']

    def _get_employee(self, obj):
        return getattr(obj, 'employee_profile', None)

    def get_role(self, obj):
        if obj.is_superuser:
            return Employee.ROLE_ADMIN
        emp = self._get_employee(obj)
        return emp.role if emp else Employee.ROLE_EMPLOYEE

    def get_employee_id(self, obj):
        emp = self._get_employee(obj)
        return emp.id if emp else None

    def get_employee_code(self, obj):
        emp = self._get_employee(obj)
        return emp.employee_code if emp else None

    def get_full_name(self, obj):
        emp = self._get_employee(obj)
        if emp:
            return emp.full_name
        return obj.get_full_name() or obj.username

    def get_permissions(self, obj):
        role = self.get_role(obj)
        is_admin = role in (Employee.ROLE_ADMIN, Employee.ROLE_IT_ADMIN)
        is_hr = role == Employee.ROLE_HR
        return {
            'can_view_map': True,
            'can_edit_layout': is_admin,
            'can_manage_seating': is_admin or is_hr,
            'can_manage_assets': is_admin,
            'can_administer_floors': is_admin,
            'can_view_sensitive_fields': is_admin or is_hr,
        }
