from django.contrib import admin
from .models import Company, Branch, Department, Employee, AssetSegment, Asset

admin.site.register(Company)
admin.site.register(Branch)
admin.site.register(Department)
admin.site.register(Employee)
admin.site.register(AssetSegment)
admin.site.register(Asset)
