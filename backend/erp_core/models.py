from django.conf import settings
from django.db import models


class Company(models.Model):
    name = models.CharField(max_length=255)
    short_name = models.CharField(max_length=50, blank=True, default='')
    prefix = models.CharField(max_length=20, blank=True, default='')
    is_active = models.BooleanField(default=True)

    def __str__(self):
        return self.short_name or self.name


class Branch(models.Model):
    company = models.ForeignKey(Company, on_delete=models.CASCADE, related_name='branches')
    name = models.CharField(max_length=255)
    address = models.TextField(blank=True, default='')
    is_active = models.BooleanField(default=True)

    def __str__(self):
        return f"{self.company.short_name or self.company.name} - {self.name}"


class Department(models.Model):
    company = models.ForeignKey(Company, on_delete=models.CASCADE, related_name='departments')
    name = models.CharField(max_length=150)
    code = models.CharField(max_length=30, blank=True, default='')
    is_active = models.BooleanField(default=True)

    def __str__(self):
        return self.name


class Employee(models.Model):
    ROLE_ADMIN = 'ADMIN'
    ROLE_IT_ADMIN = 'IT_ADMIN'
    ROLE_HR = 'HR'
    ROLE_EMPLOYEE = 'EMPLOYEE'

    ROLE_CHOICES = [
        (ROLE_ADMIN, 'Admin'),
        (ROLE_IT_ADMIN, 'IT Admin'),
        (ROLE_HR, 'HR Manager'),
        (ROLE_EMPLOYEE, 'Employee'),
    ]

    user = models.OneToOneField(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='employee_profile',
    )
    company = models.ForeignKey(Company, on_delete=models.CASCADE, related_name='employees')
    branch = models.ForeignKey(Branch, on_delete=models.SET_NULL, null=True, blank=True, related_name='employees')
    department = models.ForeignKey(Department, on_delete=models.SET_NULL, null=True, blank=True, related_name='employees')
    employee_code = models.CharField(max_length=50, unique=True)
    full_name = models.CharField(max_length=255)
    designation = models.CharField(max_length=150, blank=True, default='')
    email = models.EmailField(blank=True, default='')
    gender = models.CharField(
        max_length=10,
        choices=[('MALE', 'Male'), ('FEMALE', 'Female'), ('OTHER', 'Other')],
        blank=True,
        default='',
    )
    role = models.CharField(max_length=20, choices=ROLE_CHOICES, default=ROLE_EMPLOYEE)
    is_active = models.BooleanField(default=True)
    is_deleted = models.BooleanField(default=False)

    class Meta:
        ordering = ['full_name']

    def __str__(self):
        return f"{self.full_name} ({self.employee_code})"


class AssetSegment(models.Model):
    SECTION_CHOICES = [
        ('EQUIPMENT', 'Equipment'),
        ('ASSET', 'IT Asset'),
        ('VEHICLE', 'Vehicle'),
    ]
    name = models.CharField(max_length=100, unique=True)
    section = models.CharField(max_length=20, choices=SECTION_CHOICES, default='ASSET')
    icon = models.CharField(max_length=50, default='monitor')
    is_active = models.BooleanField(default=True)

    def __str__(self):
        return self.name


class Asset(models.Model):
    STATUS_AVAILABLE = 'AVAILABLE'
    STATUS_ASSIGNED = 'ASSIGNED'
    STATUS_MAINTENANCE = 'MAINTENANCE'
    STATUS_RETIRED = 'RETIRED'

    STATUS_CHOICES = [
        (STATUS_AVAILABLE, 'Available'),
        (STATUS_ASSIGNED, 'Assigned'),
        (STATUS_MAINTENANCE, 'Maintenance'),
        (STATUS_RETIRED, 'Retired'),
    ]

    company = models.ForeignKey(Company, on_delete=models.CASCADE, related_name='assets')
    segment = models.ForeignKey(AssetSegment, on_delete=models.PROTECT, related_name='assets')
    asset_id = models.CharField(max_length=60, unique=True, db_index=True)
    name = models.CharField(max_length=255)
    brand = models.CharField(max_length=100, blank=True, default='')
    model_number = models.CharField(max_length=100, blank=True, default='')
    serial_number = models.CharField(max_length=120, blank=True, default='', db_index=True)
    status = models.CharField(max_length=20, choices=STATUS_CHOICES, default=STATUS_AVAILABLE)
    assigned_to = models.ForeignKey(
        Employee,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='assigned_assets',
    )
    location = models.CharField(max_length=100, blank=True, default='')
    specifications = models.TextField(blank=True, default='')
    is_active = models.BooleanField(default=True)

    class Meta:
        ordering = ['asset_id']

    def __str__(self):
        return f"{self.asset_id} - {self.name}"
