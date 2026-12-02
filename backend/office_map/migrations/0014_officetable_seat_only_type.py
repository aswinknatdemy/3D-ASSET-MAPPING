from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ('office_map', '0013_alter_officeprop_prop_type_windows'),
    ]

    operations = [
        migrations.AlterField(
            model_name='officetable',
            name='table_type',
            field=models.CharField(
                choices=[
                    ('SINGLE', 'Single-Sided Desk'),
                    ('DOUBLE', 'Double-Sided Desk'),
                    ('BENCH', 'Long Bench Desk'),
                    ('ROUND', 'Round Table'),
                    ('L_SHAPED', 'L-Shaped Desk'),
                    ('SEAT_ONLY', 'Standalone Seat (no desk)'),
                ],
                default='DOUBLE',
                max_length=20,
            ),
        ),
    ]
