from rest_framework.permissions import BasePermission, SAFE_METHODS
from erp_core.models import Employee


def get_user_role(user):
    if not user or not user.is_authenticated:
        return None
    if user.is_superuser:
        return Employee.ROLE_ADMIN
    emp = getattr(user, 'employee_profile', None)
    return emp.role if emp else Employee.ROLE_EMPLOYEE


def user_can_view_sensitive(user):
    return get_user_role(user) in (Employee.ROLE_ADMIN, Employee.ROLE_IT_ADMIN, Employee.ROLE_HR)


class CanViewOfficeMap(BasePermission):
    def has_permission(self, request, view):
        return bool(request.user and request.user.is_authenticated)


class CanEditLayout(BasePermission):
    def has_permission(self, request, view):
        if not request.user or not request.user.is_authenticated:
            return False
        if request.method in SAFE_METHODS:
            return True
        return get_user_role(request.user) in (Employee.ROLE_ADMIN, Employee.ROLE_IT_ADMIN)


class CanManageSeating(BasePermission):
    def has_permission(self, request, view):
        if not request.user or not request.user.is_authenticated:
            return False
        if request.method in SAFE_METHODS:
            return True
        return get_user_role(request.user) in (Employee.ROLE_ADMIN, Employee.ROLE_IT_ADMIN, Employee.ROLE_HR)


class CanManageAssetLocations(BasePermission):
    def has_permission(self, request, view):
        if not request.user or not request.user.is_authenticated:
            return False
        if request.method in SAFE_METHODS:
            return True
        return get_user_role(request.user) in (Employee.ROLE_ADMIN, Employee.ROLE_IT_ADMIN)
