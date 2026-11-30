from django.contrib import admin
from .models import (
    OfficeFloor,
    OfficeRoom,
    TableGroup,
    OfficeTable,
    OfficeSeat,
    EmployeeSeatAssignment,
    AssetLocation,
    LayoutRevision,
)

admin.site.register(OfficeFloor)
admin.site.register(OfficeRoom)
admin.site.register(TableGroup)
admin.site.register(OfficeTable)
admin.site.register(OfficeSeat)
admin.site.register(EmployeeSeatAssignment)
admin.site.register(AssetLocation)
admin.site.register(LayoutRevision)
