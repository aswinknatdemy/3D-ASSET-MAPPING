from django.urls import path, include
from rest_framework.routers import DefaultRouter
from rest_framework_simplejwt.views import TokenRefreshView
from .views import (
    LoginView,
    MeView,
    CompanyViewSet,
    BranchViewSet,
    DepartmentViewSet,
    AssetSegmentViewSet,
)

router = DefaultRouter()
router.register('master/companies', CompanyViewSet, basename='company')
router.register('master/branches', BranchViewSet, basename='branch')
router.register('hrm/departments', DepartmentViewSet, basename='department')
router.register('assets/segments', AssetSegmentViewSet, basename='asset-segment')

urlpatterns = [
    path('auth/login/', LoginView.as_view(), name='auth-login'),
    path('auth/refresh/', TokenRefreshView.as_view(), name='auth-refresh'),
    path('auth/me/', MeView.as_view(), name='auth-me'),
    path('', include(router.urls)),
]
