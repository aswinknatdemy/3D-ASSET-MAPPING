import type { OfficeProp, OfficeRoom } from '../types/officeMap';

export type GlassTextureType = 'clear' | 'frosted' | 'striped' | 'reeding' | 'grid';

export interface GlassStyleConfig {
  opacity: number; // 0.1 .. 0.95
  tint: string; // hex color
  texture: GlassTextureType;
}

export const DEFAULT_GLASS_STYLE: GlassStyleConfig = {
  opacity: 0.34,
  tint: '#bae6fd',
  texture: 'clear',
};

export const GLASS_TINT_PRESETS: Array<{ label: string; color: string }> = [
  { label: 'Cool Ice', color: '#bae6fd' },
  { label: 'Clear Crystal', color: '#e0f2fe' },
  { label: 'Cool Mint', color: '#ccfbf1' },
  { label: 'Arctic Blue', color: '#7dd3fc' },
  { label: 'Smoked Slate', color: '#64748b' },
  { label: 'Warm Bronze', color: '#fed7aa' },
];

export const GLASS_TEXTURE_OPTIONS: Array<{ value: GlassTextureType; label: string }> = [
  { value: 'clear', label: 'Clear' },
  { value: 'frosted', label: 'Frosted' },
  { value: 'striped', label: 'Privacy Stripes' },
  { value: 'reeding', label: 'Fluted / Reeding' },
  { value: 'grid', label: 'Etched Grid' },
];

export function isGlassProp(prop: Pick<OfficeProp, 'prop_type'>): boolean {
  return (
    prop.prop_type === 'GLASS_WALL' ||
    prop.prop_type === 'WALL_3_4_GLASS' ||
    prop.prop_type === 'DOOR_SINGLE_GLASS' ||
    prop.prop_type === 'DOOR_DOUBLE_GLASS'
  );
}

export function isGlassRoom(room: Pick<OfficeRoom, 'wall_style'>): boolean {
  return room.wall_style === 'GLASS';
}

export function resolveGlassStyle(
  key: string,
  glassStyles: Record<string, GlassStyleConfig> | undefined,
  globalStyle: GlassStyleConfig | undefined,
): GlassStyleConfig {
  return glassStyles?.[key] ?? globalStyle ?? DEFAULT_GLASS_STYLE;
}
