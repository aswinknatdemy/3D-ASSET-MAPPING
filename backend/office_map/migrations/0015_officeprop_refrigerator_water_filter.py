from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ('office_map', '0014_officetable_seat_only_type'),
    ]

    operations = [
        migrations.AlterField(
            model_name='officeprop',
            name='prop_type',
            field=models.CharField(
                choices=[
                    ('AC_UNIT', 'Split AC Unit'),
                    ('WASTE_BASKET', 'Waste Basket'),
                    ('FLOWER_VASE', 'Flower Vase with Flower'),
                    ('FLOOR_PLANT', 'Potted Floor Plant'),
                    ('GLASS_WALL', 'Glass Partition Wall'),
                    ('SOLID_WALL', 'Solid Wall'),
                    ('WALL_HALF', 'Half Solid Wall (1/2)'),
                    ('WALL_QUARTER', 'Quarter Solid Wall (1/4)'),
                    ('WALL_3_4', '3/4 Solid Wall'),
                    ('WALL_3_4_GLASS', '3/4 Wall + Glass'),
                    ('ROUTER', 'Wi-Fi Router'),
                    ('PRINTER', 'Office Printer'),
                    ('STAIR', 'Staircase'),
                    ('STAIR_DOWN', 'Staircase (Down)'),
                    ('VENDING_MACHINE', 'Vending Machine'),
                    ('COFFEE_MACHINE', 'Coffee Machine'),
                    ('REFRIGERATOR', 'Refrigerator'),
                    ('WATER_FILTER', 'Water Filter / Dispenser'),
                    ('DOOR_SINGLE_GLASS', 'Single Glass Door'),
                    ('DOOR_DOUBLE_GLASS', 'Double Glass Door'),
                    ('DOOR_SINGLE_WOOD', 'Single Wood Door'),
                    ('DOOR_DOUBLE_WOOD', 'Double Wood Door'),
                    ('WINDOW_SINGLE', 'Single Window'),
                    ('WINDOW_DOUBLE', 'Double Window'),
                    ('WALL_TEXT', '3D Wall Text'),
                    ('WALL_LOGO', '3D Wall Logo'),
                    ('CEILING_LIGHT', 'Top / Ceiling Light'),
                ],
                max_length=20,
            ),
        ),
    ]
