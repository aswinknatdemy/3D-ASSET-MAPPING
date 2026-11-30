/** Building stack positions — lower numbers sit below higher ones in 3D. */
export const FLOOR_LEVEL_OPTIONS: { value: number; label: string }[] = [
  { value: -2, label: 'Basement 2' },
  { value: -1, label: 'Basement 1' },
  { value: 0, label: 'Ground Floor' },
  { value: 1, label: '1st Floor' },
  { value: 2, label: '2nd Floor' },
  { value: 3, label: '3rd Floor' },
  { value: 4, label: '4th Floor' },
  { value: 5, label: '5th Floor' },
  { value: 6, label: '6th Floor' },
  { value: 7, label: '7th Floor' },
  { value: 8, label: '8th Floor' },
  { value: 9, label: '9th Floor' },
  { value: 10, label: '10th Floor' },
];

export function floorLevelLabel(level: number): string {
  return FLOOR_LEVEL_OPTIONS.find((o) => o.value === level)?.label ?? `Level ${level}`;
}
