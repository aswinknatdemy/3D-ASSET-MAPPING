from django.contrib import admin
from django.urls import path, include

urlpatterns = [
    path('admin/', admin.site.urls),
    path('api/v1/', include('erp_core.urls')),
    path('api/v1/office-map/', include('office_map.urls')),
]
