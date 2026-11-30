from django.urls import path, include
from rest_framework.routers import DefaultRouter
from .views import (
    OfficeFloorViewSet,
    OfficeRoomViewSet,
    TableGroupViewSet,
    OfficeTableViewSet,
    OfficeSeatViewSet,
    OfficePropViewSet,
    EmployeeAssignmentViewSet,
    AssetLocationViewSet,
    EmployeeDirectoryView,
    AssetDirectoryView,
    UnifiedSearchView,
)

router = DefaultRouter()
router.register('floors', OfficeFloorViewSet, basename='office-floor')
router.register('rooms', OfficeRoomViewSet, basename='office-room')
router.register('table-groups', TableGroupViewSet, basename='table-group')
router.register('tables', OfficeTableViewSet, basename='office-table')
router.register('seats', OfficeSeatViewSet, basename='office-seat')
router.register('props', OfficePropViewSet, basename='office-prop')
router.register('assignments', EmployeeAssignmentViewSet, basename='seat-assignment')
router.register('asset-locations', AssetLocationViewSet, basename='asset-location')

urlpatterns = [
    path('employees/', EmployeeDirectoryView.as_view(), name='office-map-employees'),
    path('assets/', AssetDirectoryView.as_view(), name='office-map-assets'),
    path('search/', UnifiedSearchView.as_view(), name='office-map-search'),
    path('', include(router.urls)),
]
