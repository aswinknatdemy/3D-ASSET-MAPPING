import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { Eye, Compass, ArrowDownToLine, RotateCcw, Footprints, LogOut } from 'lucide-react';
import type { OfficeFloorLayout, OfficeRoom, OfficeTable, OfficeSeat, OfficeProp, SelectedEntity, AssetDirectoryItem } from '../types/officeMap';
import type { PaletteDragItem } from './DirectorySidebar';

interface FloorCanvas3DProps {
  layout: OfficeFloorLayout;
  /** Other floors in the same branch to stack above/below the active floor in 3D. */
  stackedLayouts?: OfficeFloorLayout[];
  /** When stacking, hide the active floor's own meshes (still keeps lights / camera). */
  hideActiveFloor?: boolean;
  /** Render only floor plates (no furniture/walls) and corner-align them. */
  stackFloorsOnly?: boolean;
  /** Align stacked floor SW corners to the active floor footprint. */
  alignStackedFloors?: boolean;
  /** Stack from ground up (lowest level at y=0) and reframe camera — used by "All floors". */
  stackGroundUp?: boolean;
  assets?: AssetDirectoryItem[];
  layers?: { rooms: boolean; tables: boolean; seats: boolean; employees: boolean; assets: boolean };
  editMode: boolean;
  snapToGrid: boolean;
  showRoof?: boolean;
  roofOpacity?: number;
  glassStyles?: Record<string, GlassStyleConfig>;
  globalGlassStyle?: GlassStyleConfig;
  lockedKeys?: Record<string, boolean>;
  selected: SelectedEntity;
  highlightTarget: { roomId?: number | null; tableId?: number | null; seatId?: number | null } | null;
  /** Bumped when search/directory requests a camera fly-to on the current highlight/selection. */
  focusNonce?: number;
  onSelect: (entity: SelectedEntity) => void;
  onUpdateRoom: (roomId: number, patch: Partial<OfficeRoom>) => void;
  onUpdateTable: (tableId: number, patch: Partial<OfficeTable>) => void;
  onUpdateProp: (propId: number, patch: Partial<OfficeProp>) => void;
  onDropPaletteItem: (item: PaletteDragItem, x: number, y: number) => void;
  onDropEmployeeToSeat?: (employeeId: number, seatId: number) => void;
  onViewportCenterChange?: (center: { x: number; y: number }) => void;
}

import { PX_PER_METER } from '../utils/units';
import {
  findHostWallForDoor,
  getWallDoorHeaderSpans,
  getWallSegmentsTrimmed,
  type WallSegment,
} from '../utils/wallCutouts';
import {
  DEFAULT_GLASS_STYLE,
  resolveGlassStyle,
  type GlassStyleConfig,
  type GlassTextureType,
} from '../utils/glassStyle';

const toM = (px: number) => px / PX_PER_METER;
const toPx = (m: number) => m * PX_PER_METER;
const snap = (val: number, enabled: boolean) => (enabled ? Math.round(val / 25) * 25 : Math.round(val));

/** Typical door leaf height used when punching wall openings. */
const DOOR_LEAF_HEIGHT = 2.3;

/**
 * Fill the wall above each door cutout so openings don't leave a full-height notch.
 * Spans are in wall-local px; meshes are added in the wall's local group space.
 */
function addDoorHeaderFills(
  target: THREE.Group,
  wall: OfficeProp,
  allProps: OfficeProp[],
  wallH: number,
  depthM: number,
  solidMat: THREE.Material,
  glassMat?: THREE.Material,
  mullionMat?: THREE.Material,
) {
  const doorH = Math.min(DOOR_LEAF_HEIGHT, wallH * 0.85);
  const headerH = wallH - doorH;
  if (headerH <= 0.02) return;

  const spans: WallSegment[] = getWallDoorHeaderSpans(wall, allProps);
  const isGlassHost = wall.prop_type === 'GLASS_WALL' || wall.prop_type === 'WALL_3_4_GLASS';

  spans.forEach((span) => {
    const segW = toM(span.length);
    if (segW < 0.05) return;
    const localCenter = toM(span.start + span.length / 2 - wall.width / 2);

    if (isGlassHost && glassMat) {
      const glassT = Math.max(0.015, Math.min(0.04, depthM));
      const header = new THREE.Mesh(new THREE.BoxGeometry(segW, headerH, glassT), glassMat);
      header.position.set(localCenter, doorH + headerH / 2, 0);
      header.userData.isTransom = true;
      target.add(header);
      if (mullionMat) {
        const topFrame = new THREE.Mesh(new THREE.BoxGeometry(segW + 0.02, 0.05, 0.035), mullionMat);
        topFrame.position.set(localCenter, wallH - 0.025, 0);
        topFrame.userData.isTransom = true;
        target.add(topFrame);
        const botFrame = new THREE.Mesh(new THREE.BoxGeometry(segW + 0.02, 0.04, 0.035), mullionMat);
        botFrame.position.set(localCenter, doorH + 0.02, 0);
        botFrame.userData.isTransom = true;
        target.add(botFrame);
      }
    } else {
      const header = new THREE.Mesh(
        new THREE.BoxGeometry(segW, headerH, Math.max(0.1, depthM)),
        solidMat,
      );
      header.position.set(localCenter, doorH + headerH / 2, 0);
      header.castShadow = true;
      header.receiveShadow = true;
      header.userData.isTransom = true;
      target.add(header);
    }
  });
}

function createTiledFloorTexture(baseColor = '#f4f6f9'): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = baseColor || '#f4f6f9';
  ctx.fillRect(0, 0, 256, 256);
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.35)';
  ctx.lineWidth = 3;
  ctx.strokeRect(0, 0, 256, 256);
  ctx.strokeRect(0, 0, 128, 128);
  ctx.strokeRect(128, 128, 128, 128);
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(18, 12);
  return tex;
}

function createScreenTexture(variant: 'code' | 'dark' | 'alert'): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 160;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = variant === 'alert' ? '#450a0a' : '#0f172a';
  ctx.fillRect(0, 0, 256, 160);

  // Subtle top bar
  ctx.fillStyle = '#1e293b';
  ctx.fillRect(0, 0, 256, 18);
  ctx.fillStyle = '#38bdf8';
  ctx.fillRect(8, 5, 40, 7);

  // Code / UI lines
  const colors = variant === 'alert' ? ['#f87171', '#fca5a5', '#ef4444'] : ['#60a5fa', '#34d399', '#a78bfa', '#94a3b8'];
  for (let y = 28; y < 146; y += 11) {
    const w = 45 + ((y * 37) % 150);
    ctx.fillStyle = colors[(y / 11) % colors.length | 0];
    ctx.fillRect(14, y, w, 5);
  }
  return new THREE.CanvasTexture(canvas);
}

function buildErgonomicChair(
  occupied: boolean,
  isSelected: boolean,
  isHighlighted: boolean,
  customColor?: string,
): THREE.Group {
  const chair = new THREE.Group();

  const fabricColor = isSelected
    ? 0x2563eb
    : isHighlighted
      ? 0xd97706
      : customColor
        ? new THREE.Color(customColor).getHex()
        : 0x1e293b;

  const fabricMat = new THREE.MeshStandardMaterial({
    color: fabricColor,
    roughness: 0.75,
    metalness: 0.1,
    emissive: isSelected ? 0x2563eb : isHighlighted ? 0xf59e0b : 0x000000,
    emissiveIntensity: isSelected || isHighlighted ? 0.4 : 0,
  });
  const frameMat = new THREE.MeshStandardMaterial({
    color: 0x0f172a,
    roughness: 0.4,
    metalness: 0.5,
  });

  // 5-star caster base
  for (let i = 0; i < 5; i++) {
    const angle = (i * Math.PI * 2) / 5;
    const leg = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.03, 0.28), frameMat);
    leg.position.set(Math.sin(angle) * 0.12, 0.04, Math.cos(angle) * 0.12);
    leg.rotation.y = angle;
    leg.castShadow = true;
    chair.add(leg);
  }

  // Pneumatic cylinder
  const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.035, 0.36, 12), frameMat);
  stem.position.y = 0.22;
  chair.add(stem);

  // Seat cushion
  const cushion = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.07, 0.46), fabricMat);
  cushion.position.y = 0.43;
  cushion.castShadow = true;
  cushion.receiveShadow = true;
  chair.add(cushion);

  // Backrest (on -Z side so +Z faces the desk)
  const backrest = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.54, 0.06), fabricMat);
  backrest.position.set(0, 0.72, -0.21);
  backrest.rotation.x = -0.08;
  backrest.castShadow = true;
  chair.add(backrest);

  // Armrests
  [-0.25, 0.25].forEach((ax) => {
    const armPost = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.2, 0.04), frameMat);
    armPost.position.set(ax, 0.52, -0.02);
    chair.add(armPost);
    const armPad = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.03, 0.28), frameMat);
    armPad.position.set(ax, 0.62, 0.02);
    chair.add(armPad);
  });

  return chair;
}

function hashName(name: string): number {
  let h = 0;
  for (let i = 0; i < name.length; i++) {
    h = (h * 31 + name.charCodeAt(i)) | 0;
  }
  return Math.abs(h);
}

function inferPersonGender(fullName: string, explicitGender?: string): 'MALE' | 'FEMALE' {
  const g = (explicitGender || '').toUpperCase();
  if (g === 'FEMALE' || g === 'F') return 'FEMALE';
  if (g === 'MALE' || g === 'M') return 'MALE';
  const first = (fullName || '').trim().split(/\s+/)[0].toLowerCase();
  const femaleNames = new Set([
    'ananya', 'divya', 'meera', 'neha', 'priya', 'sneha', 'kavya', 'anjali',
    'pooja', 'shruti', 'aishwarya', 'lakshmi', 'nisha', 'riya', 'sara', 'mary',
    'anna', 'emma', 'sophia', 'deepa', 'revathi', 'keerti', 'aiswarya', 'arya',
  ]);
  if (femaleNames.has(first)) return 'FEMALE';
  if (first.endsWith('a') && !['aditya', 'krishna', 'surya', 'shiva', 'joshua'].includes(first)) {
    return 'FEMALE';
  }
  return 'MALE';
}

/** Soft emissive wash so a person/asset reads as selected in 3D. */
function paintHighlightGlow(root: THREE.Object3D, color: number, intensity = 0.55) {
  root.traverse((child) => {
    const mesh = child as THREE.Mesh;
    if (!mesh.isMesh) return;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    mats.forEach((mat) => {
      if (
        mat instanceof THREE.MeshStandardMaterial ||
        mat instanceof THREE.MeshPhysicalMaterial
      ) {
        mat.emissive = new THREE.Color(color);
        mat.emissiveIntensity = intensity;
        mat.userData.blinkBaseIntensity = intensity;
        mat.needsUpdate = true;
      }
    });
  });
}

/** Collect standard/physical materials currently under `root` (call before nesting people). */
function collectGlowMaterials(root: THREE.Object3D): Array<THREE.MeshStandardMaterial | THREE.MeshPhysicalMaterial> {
  const out: Array<THREE.MeshStandardMaterial | THREE.MeshPhysicalMaterial> = [];
  root.traverse((child) => {
    const mesh = child as THREE.Mesh;
    if (!mesh.isMesh) return;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    mats.forEach((mat) => {
      if (mat instanceof THREE.MeshStandardMaterial || mat instanceof THREE.MeshPhysicalMaterial) {
        out.push(mat);
      }
    });
  });
  return out;
}

/** Compact ground ring for empty seats / assets (no head beacon). */
function addFocusMarker(parent: THREE.Object3D, y: number, color = 0xf59e0b, radius = 0.38) {
  const g = new THREE.Group();
  g.name = 'focus-marker';
  const ring = new THREE.Mesh(
    new THREE.RingGeometry(radius * 0.72, radius, 40),
    new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.9,
      side: THREE.DoubleSide,
      depthWrite: false,
    }),
  );
  ring.rotation.x = -Math.PI / 2;
  ring.position.y = y;
  g.add(ring);
  parent.add(g);
  return g;
}

/** Soft iridescent cubemap so glass cursor reads without a scene environment. */
let glassCursorEnvMap: THREE.CubeTexture | null = null;
function createGlassCursorEnvMap(): THREE.CubeTexture {
  if (glassCursorEnvMap) return glassCursorEnvMap;
  const size = 64;
  const faces: HTMLCanvasElement[] = [];
  const stops = [
    ['#1e1b4b', '#4c1d95', '#06b6d4'],
    ['#312e81', '#7c3aed', '#a3e635'],
    ['#4c1d95', '#db2777', '#22d3ee'],
    ['#2e1065', '#6366f1', '#f472b6'],
    ['#1e3a8a', '#8b5cf6', '#67e8f9'],
    ['#3b0764', '#c026d3', '#84cc16'],
  ];
  for (let i = 0; i < 6; i++) {
    const c = document.createElement('canvas');
    c.width = size;
    c.height = size;
    const ctx = c.getContext('2d')!;
    const [a, b, d] = stops[i];
    const g = ctx.createLinearGradient(0, 0, size, size);
    g.addColorStop(0, a);
    g.addColorStop(0.45, b);
    g.addColorStop(1, d);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
    // Specular hotspots
    const rg = ctx.createRadialGradient(size * 0.3, size * 0.25, 2, size * 0.3, size * 0.25, size * 0.55);
    rg.addColorStop(0, 'rgba(255,255,255,0.85)');
    rg.addColorStop(0.35, 'rgba(255,255,255,0.15)');
    rg.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = rg;
    ctx.fillRect(0, 0, size, size);
    faces.push(c);
  }
  glassCursorEnvMap = new THREE.CubeTexture(faces);
  glassCursorEnvMap.colorSpace = THREE.SRGBColorSpace;
  glassCursorEnvMap.needsUpdate = true;
  return glassCursorEnvMap;
}

/** Classic mouse-pointer silhouette extruded into a thick 3D glass cursor. */
function buildGlassCursorGeometry(): THREE.ExtrudeGeometry {
  // Tip at +Y; stem at -Y (rotated later so tip aims at the head)
  const shape = new THREE.Shape();
  shape.moveTo(0, 1.05);
  shape.lineTo(-0.52, -0.28);
  shape.lineTo(-0.16, -0.12);
  shape.lineTo(-0.2, -0.98);
  shape.lineTo(0.16, -0.98);
  shape.lineTo(0.2, -0.18);
  shape.lineTo(0.68, -0.38);
  shape.lineTo(0, 1.05);

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 0.22,
    bevelEnabled: true,
    bevelThickness: 0.045,
    bevelSize: 0.04,
    bevelOffset: 0,
    bevelSegments: 5,
    curveSegments: 6,
  });
  geo.center();
  return geo;
}

/** RD-style 3D glass cursor above a person's head — bobbed in the render loop. */
function addPersonFocusArrow(person: THREE.Object3D, fullName: string, headY = 1.55): THREE.Group {
  const arrow = new THREE.Group();
  arrow.name = 'focus-arrow';
  arrow.userData.isFocusArrow = true;
  arrow.userData.baseY = headY;

  const envMap = createGlassCursorEnvMap();
  const geo = buildGlassCursorGeometry();

  // Deep purple glass body with iridescent clearcoat
  const glassMat = new THREE.MeshPhysicalMaterial({
    color: 0x4c1d95,
    metalness: 0.25,
    roughness: 0.08,
    transmission: 0.55,
    thickness: 0.65,
    ior: 1.45,
    transparent: true,
    opacity: 0.92,
    clearcoat: 1,
    clearcoatRoughness: 0.04,
    iridescence: 1,
    iridescenceIOR: 1.35,
    iridescenceThicknessRange: [180, 720],
    envMap,
    envMapIntensity: 1.65,
    emissive: new THREE.Color(0x6d28d9),
    emissiveIntensity: 0.22,
    attenuationColor: new THREE.Color(0x7c3aed),
    attenuationDistance: 0.8,
  });

  const cursor = new THREE.Mesh(geo, glassMat);
  // Tip straight down toward the head (no tilt / yaw)
  cursor.rotation.set(Math.PI, 0, 0);
  cursor.scale.setScalar(0.28);
  cursor.position.set(0, 0.28, 0);
  cursor.renderOrder = 2;
  arrow.add(cursor);

  // Chromatic rim (cyan / lime / magenta) along the silhouette
  const rimGeo = new THREE.EdgesGeometry(geo, 25);
  const rimColors = [0x22d3ee, 0xa3e635, 0xe879f9, 0x67e8f9, 0xc084fc];
  const rimPos = rimGeo.getAttribute('position');
  const colors = new Float32Array(rimPos.count * 3);
  for (let i = 0; i < rimPos.count; i++) {
    const c = new THREE.Color(rimColors[i % rimColors.length]);
    colors[i * 3] = c.r;
    colors[i * 3 + 1] = c.g;
    colors[i * 3 + 2] = c.b;
  }
  rimGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  const rim = new THREE.LineSegments(
    rimGeo,
    new THREE.LineBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0.95,
      depthWrite: false,
    }),
  );
  rim.rotation.copy(cursor.rotation);
  rim.scale.copy(cursor.scale);
  rim.position.copy(cursor.position);
  rim.renderOrder = 3;
  arrow.add(rim);

  // Soft outer glow shell
  const glowMat = new THREE.MeshBasicMaterial({
    color: 0x8b5cf6,
    transparent: true,
    opacity: 0.18,
    depthWrite: false,
    side: THREE.BackSide,
  });
  const glow = new THREE.Mesh(geo, glowMat);
  glow.rotation.copy(cursor.rotation);
  glow.scale.setScalar(0.3);
  glow.position.copy(cursor.position);
  glow.renderOrder = 1;
  arrow.add(glow);

  // Employee name label above the arrow (always faces camera)
  const displayName = (fullName || 'Employee').trim() || 'Employee';
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, 512, 128);
    const padX = 28;
    const pillH = 72;
    const pillY = (128 - pillH) / 2;
    ctx.font = 'bold 44px system-ui, Segoe UI, sans-serif';
    const textW = Math.min(456, ctx.measureText(displayName).width + padX * 2);
    const pillX = (512 - textW) / 2;
    // Glass-style pill
    const grad = ctx.createLinearGradient(pillX, pillY, pillX + textW, pillY + pillH);
    grad.addColorStop(0, 'rgba(76, 29, 149, 0.92)');
    grad.addColorStop(0.5, 'rgba(109, 40, 217, 0.9)');
    grad.addColorStop(1, 'rgba(6, 182, 212, 0.55)');
    ctx.fillStyle = grad;
    const r = 22;
    ctx.beginPath();
    ctx.moveTo(pillX + r, pillY);
    ctx.lineTo(pillX + textW - r, pillY);
    ctx.quadraticCurveTo(pillX + textW, pillY, pillX + textW, pillY + r);
    ctx.lineTo(pillX + textW, pillY + pillH - r);
    ctx.quadraticCurveTo(pillX + textW, pillY + pillH, pillX + textW - r, pillY + pillH);
    ctx.lineTo(pillX + r, pillY + pillH);
    ctx.quadraticCurveTo(pillX, pillY + pillH, pillX, pillY + pillH - r);
    ctx.lineTo(pillX, pillY + r);
    ctx.quadraticCurveTo(pillX, pillY, pillX + r, pillY);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = 'rgba(167, 243, 208, 0.55)';
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.fillStyle = '#faf5ff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(displayName, 256, 64 + 2, 456);
  }
  const labelTex = new THREE.CanvasTexture(canvas);
  labelTex.colorSpace = THREE.SRGBColorSpace;
  const labelMat = new THREE.SpriteMaterial({
    map: labelTex,
    transparent: true,
    depthWrite: false,
  });
  const label = new THREE.Sprite(labelMat);
  const aspect = 512 / 128;
  const labelH = 0.28;
  label.scale.set(labelH * aspect, labelH, 1);
  label.position.set(0, 0.78, 0);
  arrow.add(label);

  arrow.position.set(0, headY, -0.04);
  person.add(arrow);
  return arrow;
}

function buildSeatedPerson(
  gender: 'MALE' | 'FEMALE',
  fullName: string,
  highlighted = false,
): THREE.Group {
  const person = new THREE.Group();
  const h = hashName(fullName || 'Staff');

  const shirtPalette =
    gender === 'FEMALE'
      ? [0x0f766e, 0x4338ca, 0xbe185d, 0x1d4ed8, 0x6d28d9, 0x334155]
      : [0x1e3a8a, 0x334155, 0x0f766e, 0x374151, 0x1e40af, 0x475569];
  const skinPalette = [0xf1c27d, 0xe0ac69, 0xc68642, 0xd8a47f];
  const hairPalette = [0x1c1917, 0x292524, 0x3b2314, 0x171717];

  const shirtMat = new THREE.MeshStandardMaterial({
    color: shirtPalette[h % shirtPalette.length],
    roughness: 0.72,
    emissive: highlighted ? 0xf59e0b : 0x000000,
    emissiveIntensity: highlighted ? 0.45 : 0,
  });
  const pantsMat = new THREE.MeshStandardMaterial({
    color: h % 2 === 0 ? 0x1e293b : 0x0f172a,
    roughness: 0.8,
    emissive: highlighted ? 0xf59e0b : 0x000000,
    emissiveIntensity: highlighted ? 0.25 : 0,
  });
  const shoeMat = new THREE.MeshStandardMaterial({ color: 0x090d16, roughness: 0.5 });
  const skinMat = new THREE.MeshStandardMaterial({
    color: skinPalette[h % skinPalette.length],
    roughness: 0.62,
    emissive: highlighted ? 0xfbbf24 : 0x000000,
    emissiveIntensity: highlighted ? 0.2 : 0,
  });
  const hairMat = new THREE.MeshStandardMaterial({
    color: hairPalette[h % hairPalette.length],
    roughness: 0.78,
  });

  // Hip / pelvis seated on cushion (y=0.465)
  const hip = new THREE.Mesh(
    new THREE.BoxGeometry(gender === 'FEMALE' ? 0.3 : 0.32, 0.1, 0.24),
    pantsMat,
  );
  hip.position.set(0, 0.5, -0.05);
  hip.castShadow = true;
  person.add(hip);

  // Thighs + lower legs + shoes
  [-0.095, 0.095].forEach((lx) => {
    const thigh = new THREE.Mesh(new THREE.CapsuleGeometry(0.055, 0.24, 6, 10), pantsMat);
    thigh.rotation.x = Math.PI / 2;
    thigh.position.set(lx, 0.5, 0.12);
    thigh.castShadow = true;
    person.add(thigh);

    const shin = new THREE.Mesh(new THREE.CapsuleGeometry(0.045, 0.28, 6, 10), pantsMat);
    shin.position.set(lx, 0.26, 0.25);
    shin.castShadow = true;
    person.add(shin);

    const shoe = new THREE.Mesh(new THREE.BoxGeometry(0.085, 0.055, 0.16), shoeMat);
    shoe.position.set(lx, 0.04, 0.29);
    shoe.castShadow = true;
    person.add(shoe);
  });

  // Torso & Shoulders
  const shoulderW = gender === 'FEMALE' ? 0.34 : 0.4;
  const torsoTopR = gender === 'FEMALE' ? 0.135 : 0.165;
  const torsoBotR = gender === 'FEMALE' ? 0.115 : 0.145;
  const torso = new THREE.Mesh(
    new THREE.CylinderGeometry(torsoTopR, torsoBotR, 0.42, 14),
    shirtMat,
  );
  torso.scale.z = 0.65;
  torso.position.set(0, 0.74, -0.07);
  torso.rotation.x = 0.06;
  torso.castShadow = true;
  person.add(torso);

  // Shoulders cap
  const shoulders = new THREE.Mesh(new THREE.CapsuleGeometry(0.055, shoulderW - 0.1, 6, 10), shirtMat);
  shoulders.rotation.z = Math.PI / 2;
  shoulders.position.set(0, 0.91, -0.06);
  shoulders.castShadow = true;
  person.add(shoulders);

  // Arms reaching forward onto the desk surface (keyboard/mouse)
  const armX = shoulderW / 2 - 0.01;
  [-armX, armX].forEach((ax) => {
    const upperArm = new THREE.Mesh(new THREE.CapsuleGeometry(0.038, 0.22, 6, 10), shirtMat);
    upperArm.position.set(ax, 0.80, 0.02);
    upperArm.rotation.x = -0.52;
    upperArm.castShadow = true;
    person.add(upperArm);

    const foreArm = new THREE.Mesh(new THREE.CapsuleGeometry(0.032, 0.28, 6, 10), skinMat);
    foreArm.position.set(ax * 0.78, 0.775, 0.26);
    foreArm.rotation.x = Math.PI / 2 - 0.04;
    foreArm.castShadow = true;
    person.add(foreArm);

    const hand = new THREE.Mesh(new THREE.SphereGeometry(0.032, 10, 10), skinMat);
    hand.scale.set(0.95, 0.65, 1.25);
    hand.position.set(ax * 0.72, 0.785, 0.42);
    person.add(hand);
  });

  // Neck & Head
  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.048, 0.09, 10), skinMat);
  neck.position.set(0, 0.99, -0.05);
  person.add(neck);

  const head = new THREE.Mesh(new THREE.SphereGeometry(0.115, 18, 16), skinMat);
  head.scale.set(0.92, 1.05, 0.98);
  head.position.set(0, 1.12, -0.04);
  head.castShadow = true;
  person.add(head);

  // Subtle facial features (eyes) facing +Z
  const eyeMat = new THREE.MeshBasicMaterial({ color: 0x1e293b });
  [-0.036, 0.036].forEach((ex) => {
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.012, 8, 8), eyeMat);
    eye.position.set(ex, 1.13, 0.065);
    person.add(eye);
  });

  // Gender-specific hairstyle
  if (gender === 'FEMALE') {
    // Top & crown hair
    const crown = new THREE.Mesh(
      new THREE.SphereGeometry(0.122, 18, 14, 0, Math.PI * 2, 0, Math.PI * 0.62),
      hairMat,
    );
    crown.position.set(0, 1.135, -0.05);
    crown.rotation.x = -0.18;
    crown.castShadow = true;
    person.add(crown);

    if (h % 2 === 0) {
      // Long flowing hair down back & sides (smooth rounded silhouette)
      const backHair = new THREE.Mesh(new THREE.SphereGeometry(0.125, 14, 12), hairMat);
      backHair.scale.set(0.95, 1.45, 0.55);
      backHair.position.set(0, 1.01, -0.12);
      backHair.castShadow = true;
      person.add(backHair);

      [-0.095, 0.095].forEach((sx) => {
        const sideLock = new THREE.Mesh(new THREE.CapsuleGeometry(0.032, 0.18, 6, 8), hairMat);
        sideLock.position.set(sx, 1.03, -0.04);
        sideLock.castShadow = true;
        person.add(sideLock);
      });
    } else {
      // Sleek high bun / ponytail
      const backWrap = new THREE.Mesh(new THREE.SphereGeometry(0.118, 14, 12), hairMat);
      backWrap.scale.set(0.95, 0.95, 0.7);
      backWrap.position.set(0, 1.12, -0.09);
      person.add(backWrap);

      const bun = new THREE.Mesh(new THREE.SphereGeometry(0.065, 14, 12), hairMat);
      bun.position.set(0, 1.16, -0.18);
      bun.castShadow = true;
      person.add(bun);
    }
  } else {
    // Male short cropped hair + subtle top volume
    const cap = new THREE.Mesh(
      new THREE.SphereGeometry(0.12, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.55),
      hairMat,
    );
    cap.position.set(0, 1.135, -0.048);
    cap.rotation.x = -0.15;
    cap.castShadow = true;
    person.add(cap);

    const topHair = new THREE.Mesh(new THREE.SphereGeometry(0.112, 14, 10), hairMat);
    topHair.scale.set(0.92, 0.42, 0.98);
    topHair.position.set(0, 1.215, -0.035);
    topHair.rotation.x = 0.08;
    person.add(topHair);
  }

  if (highlighted) {
    addPersonFocusArrow(person, fullName, 1.55);
  }

  return person;
}

/** Standing figure with hinged limbs for Person View walk animation. Faces +Z. */
function buildWalkingPerson(gender: 'MALE' | 'FEMALE', fullName: string): THREE.Group {
  const person = new THREE.Group();
  const h = hashName(fullName || 'Walker');
  const shirtPalette =
    gender === 'FEMALE'
      ? [0x0f766e, 0x4338ca, 0xbe185d, 0x1d4ed8, 0x6d28d9, 0x334155]
      : [0x1e3a8a, 0x334155, 0x0f766e, 0x374151, 0x1e40af, 0x475569];
  const skinPalette = [0xf1c27d, 0xe0ac69, 0xc68642, 0xd8a47f];
  const hairPalette = [0x1c1917, 0x292524, 0x3b2314, 0x171717];
  const shirtMat = new THREE.MeshStandardMaterial({
    color: shirtPalette[h % shirtPalette.length],
    roughness: 0.7,
  });
  const pantsMat = new THREE.MeshStandardMaterial({
    color: h % 2 === 0 ? 0x1e293b : 0x0f172a,
    roughness: 0.78,
  });
  const shoeMat = new THREE.MeshStandardMaterial({ color: 0x0a0a0a, roughness: 0.45, metalness: 0.15 });
  const skinMat = new THREE.MeshStandardMaterial({
    color: skinPalette[h % skinPalette.length],
    roughness: 0.55,
  });
  const hairMat = new THREE.MeshStandardMaterial({
    color: hairPalette[h % hairPalette.length],
    roughness: 0.75,
  });

  // Body root — slight vertical bob applied in the walk loop
  const body = new THREE.Group();
  body.name = 'walkBody';
  person.add(body);

  // --- Legs (pivots at hip; shoe sole rests on y=0 when standing) ---
  const hipY = 0.94;
  const makeLeg = (side: number) => {
    const pivot = new THREE.Group();
    pivot.position.set(side * 0.085, hipY, 0);
    const thigh = new THREE.Mesh(new THREE.CapsuleGeometry(0.048, 0.34, 6, 12), pantsMat);
    thigh.position.set(0, -0.22, 0);
    thigh.castShadow = true;
    pivot.add(thigh);
    const knee = new THREE.Mesh(new THREE.SphereGeometry(0.045, 10, 10), pantsMat);
    knee.position.set(0, -0.42, 0.01);
    pivot.add(knee);
    const shin = new THREE.Mesh(new THREE.CapsuleGeometry(0.04, 0.32, 6, 12), pantsMat);
    shin.position.set(0, -0.6, 0);
    shin.castShadow = true;
    pivot.add(shin);
    const shoe = new THREE.Mesh(new THREE.BoxGeometry(0.095, 0.05, 0.2), shoeMat);
    shoe.position.set(0, -0.915, 0.035);
    shoe.castShadow = true;
    pivot.add(shoe);
    const toe = new THREE.Mesh(new THREE.BoxGeometry(0.088, 0.035, 0.06), shoeMat);
    toe.position.set(0, -0.92, 0.12);
    pivot.add(toe);
    body.add(pivot);
    return pivot;
  };
  const leftLeg = makeLeg(-1);
  const rightLeg = makeLeg(1);

  // Hip / pelvis
  const hip = new THREE.Mesh(
    new THREE.BoxGeometry(gender === 'FEMALE' ? 0.27 : 0.3, 0.14, 0.2),
    pantsMat,
  );
  hip.position.set(0, hipY - 0.02, 0);
  hip.castShadow = true;
  body.add(hip);

  // Torso
  const shoulderW = gender === 'FEMALE' ? 0.36 : 0.42;
  const torso = new THREE.Mesh(
    new THREE.CylinderGeometry(
      gender === 'FEMALE' ? 0.125 : 0.15,
      gender === 'FEMALE' ? 0.11 : 0.135,
      0.46,
      16,
    ),
    shirtMat,
  );
  torso.scale.z = 0.7;
  torso.position.set(0, 1.22, 0);
  torso.castShadow = true;
  body.add(torso);

  const shoulders = new THREE.Mesh(new THREE.CapsuleGeometry(0.052, shoulderW - 0.12, 6, 12), shirtMat);
  shoulders.rotation.z = Math.PI / 2;
  shoulders.position.set(0, 1.42, 0);
  shoulders.castShadow = true;
  body.add(shoulders);

  // Arms hang naturally at sides
  const makeArm = (side: number) => {
    const pivot = new THREE.Group();
    pivot.position.set(side * (shoulderW / 2 - 0.015), 1.4, 0);
    pivot.rotation.z = side * 0.08;
    const upper = new THREE.Mesh(new THREE.CapsuleGeometry(0.034, 0.26, 6, 12), shirtMat);
    upper.position.set(0, -0.17, 0);
    upper.castShadow = true;
    pivot.add(upper);
    const elbow = new THREE.Mesh(new THREE.SphereGeometry(0.032, 10, 10), skinMat);
    elbow.position.set(0, -0.33, 0);
    pivot.add(elbow);
    const fore = new THREE.Mesh(new THREE.CapsuleGeometry(0.028, 0.24, 6, 12), skinMat);
    fore.position.set(0, -0.48, 0.01);
    fore.castShadow = true;
    pivot.add(fore);
    const hand = new THREE.Mesh(new THREE.SphereGeometry(0.032, 10, 10), skinMat);
    hand.scale.set(0.9, 1.05, 1.15);
    hand.position.set(0, -0.64, 0.02);
    pivot.add(hand);
    body.add(pivot);
    return pivot;
  };
  const leftArm = makeArm(-1);
  const rightArm = makeArm(1);

  // Neck & head (skin visible — hair only on crown)
  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.046, 0.1, 12), skinMat);
  neck.position.set(0, 1.5, 0);
  body.add(neck);

  const head = new THREE.Mesh(new THREE.SphereGeometry(0.118, 20, 18), skinMat);
  head.scale.set(0.9, 1.05, 0.95);
  head.position.set(0, 1.64, 0.015);
  head.castShadow = true;
  body.add(head);

  const eyeWhite = new THREE.MeshBasicMaterial({ color: 0xf8fafc });
  const eyeIris = new THREE.MeshBasicMaterial({ color: 0x1e293b });
  [-0.038, 0.038].forEach((ex) => {
    const white = new THREE.Mesh(new THREE.SphereGeometry(0.016, 8, 8), eyeWhite);
    white.position.set(ex, 1.65, 0.095);
    white.scale.set(1, 0.85, 0.55);
    body.add(white);
    const iris = new THREE.Mesh(new THREE.SphereGeometry(0.009, 8, 8), eyeIris);
    iris.position.set(ex, 1.65, 0.108);
    body.add(iris);
  });

  if (gender === 'FEMALE') {
    const crown = new THREE.Mesh(
      new THREE.SphereGeometry(0.125, 18, 14, 0, Math.PI * 2, 0, Math.PI * 0.58),
      hairMat,
    );
    crown.position.set(0, 1.66, -0.01);
    crown.rotation.x = -0.2;
    crown.castShadow = true;
    body.add(crown);
    const backHair = new THREE.Mesh(new THREE.SphereGeometry(0.118, 14, 12), hairMat);
    backHair.scale.set(0.92, 1.4, 0.5);
    backHair.position.set(0, 1.5, -0.1);
    body.add(backHair);
  } else {
    const cap = new THREE.Mesh(
      new THREE.SphereGeometry(0.122, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.52),
      hairMat,
    );
    cap.position.set(0, 1.665, -0.01);
    cap.rotation.x = -0.18;
    cap.castShadow = true;
    body.add(cap);
    const top = new THREE.Mesh(new THREE.SphereGeometry(0.1, 12, 10), hairMat);
    top.scale.set(0.9, 0.35, 0.95);
    top.position.set(0, 1.74, 0);
    body.add(top);
  }

  // No floating name / purple tags in Person View
  person.userData.walkBody = body;
  person.userData.leftLeg = leftLeg;
  person.userData.rightLeg = rightLeg;
  person.userData.leftArm = leftArm;
  person.userData.rightArm = rightArm;
  person.userData.isWalkAvatar = true;
  return person;
}

function buildLaptop(isMac: boolean, screenTex: THREE.CanvasTexture): THREE.Group {
  const g = new THREE.Group();
  const bodyColor = isMac ? 0xd1d5db : 0x334155;
  const bodyMat = new THREE.MeshStandardMaterial({ color: bodyColor, roughness: 0.32, metalness: 0.65 });
  const keyMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.75 });
  const wellMat = new THREE.MeshStandardMaterial({ color: isMac ? 0x94a3b8 : 0x1e293b, roughness: 0.6 });
  const trackpadMat = new THREE.MeshStandardMaterial({ color: isMac ? 0xb8c0cc : 0x1e293b, roughness: 0.25, metalness: 0.3 });

  // Unibody Base
  const base = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.014, 0.24), bodyMat);
  base.position.y = 0.007;
  base.castShadow = true;
  g.add(base);

  // Recessed Keyboard Well
  const well = new THREE.Mesh(new THREE.BoxGeometry(0.31, 0.002, 0.115), wellMat);
  well.position.set(0, 0.0145, -0.035);
  g.add(well);

  // Sculpted Keycap Rows
  for (let r = 0; r < 4; r++) {
    const rz = -0.075 + r * 0.025;
    if (r === 3) {
      // Bottom row with wide spacebar
      const spacebar = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.004, 0.018), keyMat);
      spacebar.position.set(0, 0.0165, rz);
      g.add(spacebar);
      [-0.105, 0.105].forEach((sx) => {
        const sideKeys = new THREE.Mesh(new THREE.BoxGeometry(0.065, 0.004, 0.018), keyMat);
        sideKeys.position.set(sx, 0.0165, rz);
        g.add(sideKeys);
      });
    } else {
      for (let c = 0; c < 11; c++) {
        const kx = -0.135 + c * 0.027;
        const cap = new THREE.Mesh(new THREE.BoxGeometry(0.021, 0.004, 0.018), keyMat);
        cap.position.set(kx, 0.0165, rz);
        g.add(cap);
      }
    }
  }

  // Trackpad on palmrest
  const trackpad = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.002, 0.068), trackpadMat);
  trackpad.position.set(0, 0.0148, 0.068);
  g.add(trackpad);

  // Lid + Thin-Bezel Glowing Screen
  const lidGroup = new THREE.Group();
  lidGroup.position.set(0, 0.013, -0.118);
  lidGroup.rotation.x = -0.32;

  const lid = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.23, 0.009), bodyMat);
  lid.position.set(0, 0.115, 0);
  lid.castShadow = true;
  lidGroup.add(lid);

  const bezel = new THREE.Mesh(
    new THREE.BoxGeometry(0.348, 0.218, 0.002),
    new THREE.MeshStandardMaterial({ color: 0x090d16, roughness: 0.4 }),
  );
  bezel.position.set(0, 0.115, 0.0045);
  lidGroup.add(bezel);

  const screen = new THREE.Mesh(
    new THREE.PlaneGeometry(0.332, 0.20),
    new THREE.MeshBasicMaterial({ map: screenTex }),
  );
  screen.position.set(0, 0.115, 0.006);
  lidGroup.add(screen);

  g.add(lidGroup);
  return g;
}

function buildKeyboard(): THREE.Group {
  const g = new THREE.Group();
  const chassisMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.35, metalness: 0.45 });
  const plateMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.7 });
  const keyMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.65 });
  const accentMat = new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.6 });

  const tiltGrp = new THREE.Group();
  tiltGrp.rotation.x = 0.05;

  const base = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.014, 0.14), chassisMat);
  base.position.y = 0.008;
  base.castShadow = true;
  tiltGrp.add(base);

  const plate = new THREE.Mesh(new THREE.BoxGeometry(0.355, 0.004, 0.118), plateMat);
  plate.position.y = 0.015;
  tiltGrp.add(plate);

  // 4 rows of sculpted keycaps
  for (let r = 0; r < 4; r++) {
    const rz = -0.042 + r * 0.027;
    if (r === 3) {
      const spacebar = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.006, 0.02), keyMat);
      spacebar.position.set(-0.01, 0.019, rz);
      tiltGrp.add(spacebar);
      [-0.125, 0.12].forEach((sx) => {
        const mod = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.006, 0.02), accentMat);
        mod.position.set(sx, 0.019, rz);
        tiltGrp.add(mod);
      });
    } else {
      for (let c = 0; c < 13; c++) {
        const kx = -0.156 + c * 0.026;
        const cap = new THREE.Mesh(
          new THREE.BoxGeometry(0.02, 0.006, 0.02),
          c === 0 || c === 12 ? accentMat : keyMat,
        );
        cap.position.set(kx, 0.019, rz);
        tiltGrp.add(cap);
      }
    }
  }

  g.add(tiltGrp);
  return g;
}

function buildMouse(): THREE.Group {
  const g = new THREE.Group();
  const body = new THREE.Mesh(
    new THREE.SphereGeometry(0.032, 10, 8),
    new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.35 }),
  );
  body.scale.set(0.85, 0.55, 1.35);
  body.position.y = 0.016;
  g.add(body);
  return g;
}

function buildDesktopPC(): THREE.Group {
  const g = new THREE.Group();
  const tower = new THREE.Mesh(
    new THREE.BoxGeometry(0.18, 0.38, 0.36),
    new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.4, metalness: 0.3 }),
  );
  tower.position.y = 0.19;
  tower.castShadow = true;
  g.add(tower);
  const led = new THREE.Mesh(
    new THREE.BoxGeometry(0.02, 0.02, 0.006),
    new THREE.MeshBasicMaterial({ color: 0x22c55e }),
  );
  led.position.set(0, 0.32, 0.182);
  g.add(led);
  return g;
}

function buildMobilePhone(): THREE.Group {
  const g = new THREE.Group();
  const body = new THREE.Mesh(
    new THREE.BoxGeometry(0.075, 0.01, 0.15),
    new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.25, metalness: 0.4 }),
  );
  body.position.y = 0.005;
  g.add(body);
  const screen = new THREE.Mesh(
    new THREE.BoxGeometry(0.068, 0.003, 0.138),
    new THREE.MeshBasicMaterial({ color: 0x38bdf8 }),
  );
  screen.position.y = 0.011;
  g.add(screen);
  return g;
}

function buildCamera(): THREE.Group {
  const g = new THREE.Group();
  const mat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.4, metalness: 0.3 });
  const body = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.09, 0.07), mat);
  body.position.y = 0.045;
  body.castShadow = true;
  g.add(body);
  const lens = new THREE.Mesh(
    new THREE.CylinderGeometry(0.032, 0.034, 0.09, 14),
    new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.25, metalness: 0.5 }),
  );
  lens.rotation.x = Math.PI / 2;
  lens.position.set(0, 0.045, 0.065);
  g.add(lens);
  return g;
}

function buildMonitor(screenTex: THREE.CanvasTexture): THREE.Group {
  const g = new THREE.Group();
  const darkMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.45, metalness: 0.4 });

  const standBase = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.015, 0.16), darkMat);
  standBase.castShadow = true;
  g.add(standBase);

  const neck = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.18, 0.03), darkMat);
  neck.position.set(0, 0.09, -0.04);
  g.add(neck);

  const panel = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.36, 0.025), darkMat);
  panel.position.set(0, 0.26, -0.01);
  panel.castShadow = true;
  g.add(panel);

  const screen = new THREE.Mesh(
    new THREE.PlaneGeometry(0.59, 0.33),
    new THREE.MeshBasicMaterial({ map: screenTex }),
  );
  screen.position.set(0, 0.26, 0.004);
  g.add(screen);

  return g;
}

function buildDeskPlant(): THREE.Group {
  const g = new THREE.Group();

  // Ceramic saucer + tapered planter pot
  const potMat = new THREE.MeshStandardMaterial({ color: 0xf1f5f9, roughness: 0.45, metalness: 0.05 });
  const saucer = new THREE.Mesh(new THREE.CylinderGeometry(0.082, 0.076, 0.014, 18), potMat);
  saucer.position.y = 0.007;
  saucer.receiveShadow = true;
  g.add(saucer);

  const pot = new THREE.Mesh(new THREE.CylinderGeometry(0.088, 0.062, 0.14, 18), potMat);
  pot.position.y = 0.08;
  pot.castShadow = true;
  pot.receiveShadow = true;
  g.add(pot);

  const rim = new THREE.Mesh(new THREE.TorusGeometry(0.088, 0.009, 8, 22), potMat);
  rim.rotation.x = Math.PI / 2;
  rim.position.y = 0.15;
  g.add(rim);

  // Dark potting soil
  const soil = new THREE.Mesh(
    new THREE.CylinderGeometry(0.08, 0.08, 0.012, 16),
    new THREE.MeshStandardMaterial({ color: 0x3b271c, roughness: 0.95 }),
  );
  soil.position.y = 0.142;
  soil.userData.preserveColor = true;
  g.add(soil);

  // Indoor Areca / Parlor Palm canes + arching feathery fronds
  const caneMat = new THREE.MeshStandardMaterial({ color: 0x4d7c0f, roughness: 0.75 });
  const palmGreens = [0x15803d, 0x166534, 0x1e7e34, 0x22c55e, 0x4ade80];

  const fronds = [
    // Lower arching outer palm fronds
    { angle: 0.0, caneH: 0.16, lean: 0.55, frondLen: 0.21, droop: 0.45, yBase: 0.14 },
    { angle: 1.05, caneH: 0.18, lean: 0.52, frondLen: 0.22, droop: 0.42, yBase: 0.14 },
    { angle: 2.1, caneH: 0.15, lean: 0.58, frondLen: 0.20, droop: 0.48, yBase: 0.14 },
    { angle: 3.15, caneH: 0.17, lean: 0.54, frondLen: 0.22, droop: 0.44, yBase: 0.14 },
    { angle: 4.2, caneH: 0.16, lean: 0.56, frondLen: 0.21, droop: 0.46, yBase: 0.14 },
    { angle: 5.25, caneH: 0.18, lean: 0.50, frondLen: 0.22, droop: 0.42, yBase: 0.14 },
    // Mid-height fuller fronds
    { angle: 0.52, caneH: 0.24, lean: 0.36, frondLen: 0.19, droop: 0.32, yBase: 0.14 },
    { angle: 1.78, caneH: 0.25, lean: 0.34, frondLen: 0.19, droop: 0.30, yBase: 0.14 },
    { angle: 3.04, caneH: 0.23, lean: 0.38, frondLen: 0.18, droop: 0.34, yBase: 0.14 },
    { angle: 4.30, caneH: 0.25, lean: 0.35, frondLen: 0.19, droop: 0.31, yBase: 0.14 },
    { angle: 5.55, caneH: 0.24, lean: 0.37, frondLen: 0.18, droop: 0.33, yBase: 0.14 },
    // Tall upright center fronds
    { angle: 0.9, caneH: 0.31, lean: 0.16, frondLen: 0.15, droop: 0.18, yBase: 0.14 },
    { angle: 3.0, caneH: 0.32, lean: 0.14, frondLen: 0.15, droop: 0.16, yBase: 0.14 },
    { angle: 5.1, caneH: 0.30, lean: 0.18, frondLen: 0.14, droop: 0.20, yBase: 0.14 },
  ];

  fronds.forEach((f, idx) => {
    const frondPivot = new THREE.Group();
    frondPivot.position.set(Math.sin(f.angle) * 0.022, f.yBase, Math.cos(f.angle) * 0.022);
    frondPivot.rotation.y = f.angle;

    // Slender palm cane
    const cane = new THREE.Mesh(new THREE.CylinderGeometry(0.004, 0.007, f.caneH, 6), caneMat);
    cane.position.set(0, f.caneH * 0.5, Math.sin(f.lean) * 0.02);
    cane.rotation.x = f.lean * 0.45;
    cane.castShadow = true;
    cane.userData.preserveColor = true;
    frondPivot.add(cane);

    // Arching frond stem (rachis) at top of cane
    const rachisGrp = new THREE.Group();
    rachisGrp.position.set(0, f.caneH * 0.94, Math.sin(f.lean) * 0.045);
    rachisGrp.rotation.x = f.lean;

    const leafMat = new THREE.MeshStandardMaterial({
      color: palmGreens[idx % palmGreens.length],
      roughness: 0.52,
      metalness: 0.04,
    });

    const segs = 3;
    const segLen = f.frondLen / segs;
    let curY = 0;
    let curZ = 0;
    let curPitch = 0;

    for (let s = 0; s < segs; s++) {
      curPitch += f.droop / segs;
      const midZ = curZ + Math.cos(curPitch) * segLen * 0.5;
      const midY = curY - Math.sin(curPitch) * segLen * 0.5;

      const spine = new THREE.Mesh(
        new THREE.CylinderGeometry(0.002, 0.003, segLen, 5),
        caneMat,
      );
      spine.position.set(0, midY, midZ);
      spine.rotation.x = Math.PI / 2 + curPitch;
      spine.userData.preserveColor = true;
      rachisGrp.add(spine);

      // Paired narrow palm leaflets along each segment
      const pairs = s === 0 ? 3 : 4;
      for (let p = 0; p < pairs; p++) {
        const t = (p + 0.5) / pairs;
        const pz = curZ + Math.cos(curPitch) * segLen * t;
        const py = curY - Math.sin(curPitch) * segLen * t;
        const taper = 1 - (s * 0.25 + (p / pairs) * 0.2);
        const leafletLen = 0.055 * taper;
        const leafletW = 0.0085 * taper;

        [-1, 1].forEach((side) => {
          const leaflet = new THREE.Mesh(new THREE.SphereGeometry(1, 6, 5), leafMat);
          leaflet.scale.set(leafletW, 0.0025, leafletLen);
          leaflet.position.set(side * leafletLen * 0.72, py + 0.004, pz + leafletLen * 0.28);
          leaflet.rotation.y = side * 0.95;
          leaflet.rotation.x = curPitch + 0.22;
          leaflet.rotation.z = -side * 0.25;
          leaflet.castShadow = true;
          leaflet.userData.preserveColor = true;
          rachisGrp.add(leaflet);
        });
      }

      curZ += Math.cos(curPitch) * segLen;
      curY -= Math.sin(curPitch) * segLen;
    }

    frondPivot.add(rachisGrp);
    g.add(frondPivot);
  });

  return g;
}

function buildRouter(): THREE.Group {
  const g = new THREE.Group();
  const whiteMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.4 });
  const body = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.035, 0.14), whiteMat);
  body.position.y = 0.0175;
  body.castShadow = true;
  g.add(body);

  [-0.08, 0.08].forEach((ax, idx) => {
    const ant = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.008, 0.16, 8), whiteMat);
    ant.position.set(ax, 0.09, -0.05);
    ant.rotation.z = idx === 0 ? 0.3 : -0.3;
    g.add(ant);
  });
  return g;
}

function buildWasteBasket(): THREE.Group {
  const g = new THREE.Group();
  const binMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.65, metalness: 0.25 });
  const rimMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.5 });
  const body = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.12, 0.36, 16, 1, true), binMat);
  body.position.y = 0.18;
  body.castShadow = true;
  g.add(body);
  const bottom = new THREE.Mesh(new THREE.CircleGeometry(0.12, 16), rimMat);
  bottom.rotation.x = -Math.PI / 2;
  bottom.position.y = 0.005;
  g.add(bottom);
  const rim = new THREE.Mesh(new THREE.TorusGeometry(0.16, 0.012, 8, 20), rimMat);
  rim.rotation.x = Math.PI / 2;
  rim.position.y = 0.36;
  g.add(rim);
  return g;
}

function buildFlowerVase(): THREE.Group {
  const g = new THREE.Group();
  const vaseMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.25, metalness: 0.05 });

  // Sculpted ceramic vase using LatheGeometry (rounded belly, narrow neck, flared lip)
  const vasePoints = [
    new THREE.Vector2(0.0, 0.0),
    new THREE.Vector2(0.058, 0.0),
    new THREE.Vector2(0.078, 0.055),
    new THREE.Vector2(0.072, 0.115),
    new THREE.Vector2(0.042, 0.165),
    new THREE.Vector2(0.052, 0.195),
    new THREE.Vector2(0.045, 0.195),
    new THREE.Vector2(0.036, 0.165),
  ];
  const vase = new THREE.Mesh(new THREE.LatheGeometry(vasePoints, 22), vaseMat);
  vase.castShadow = true;
  vase.receiveShadow = true;
  g.add(vase);

  // Foliage leaves around the vase rim
  const leafMat = new THREE.MeshStandardMaterial({ color: 0x15803d, roughness: 0.6 });
  for (let i = 0; i < 6; i++) {
    const a = (i * Math.PI * 2) / 6 + 0.25;
    const leaf = new THREE.Mesh(new THREE.SphereGeometry(1, 8, 6), leafMat);
    leaf.scale.set(0.022, 0.005, 0.055);
    leaf.position.set(Math.sin(a) * 0.042, 0.21, Math.cos(a) * 0.042);
    leaf.rotation.y = a;
    leaf.rotation.x = 0.72;
    leaf.userData.preserveColor = true;
    g.add(leaf);
  }

  // Multi-petal realistic flowers
  const stemMat = new THREE.MeshStandardMaterial({ color: 0x166534, roughness: 0.75 });
  const centerMat = new THREE.MeshStandardMaterial({ color: 0xfacc15, roughness: 0.5 });
  const flowerSpecs = [
    { col: 0xe11d48, angle: 0.0, r: 0.0, h: 0.34, tilt: 0.05 },
    { col: 0xfb7185, angle: 0.3, r: 0.045, h: 0.30, tilt: 0.28 },
    { col: 0xfef3c7, angle: 1.55, r: 0.048, h: 0.31, tilt: 0.32 },
    { col: 0xf43f5e, angle: 2.8, r: 0.042, h: 0.285, tilt: 0.30 },
    { col: 0xc084fc, angle: 4.1, r: 0.046, h: 0.305, tilt: 0.26 },
    { col: 0xfdba74, angle: 5.3, r: 0.044, h: 0.29, tilt: 0.31 },
  ];

  flowerSpecs.forEach((f) => {
    const dx = Math.sin(f.angle) * f.r;
    const dz = Math.cos(f.angle) * f.r;
    const stemH = f.h - 0.16;
    const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.0035, 0.0045, stemH, 6), stemMat);
    stem.position.set(dx * 0.5, 0.16 + stemH * 0.5, dz * 0.5);
    stem.rotation.z = -Math.sin(f.angle) * f.tilt;
    stem.rotation.x = Math.cos(f.angle) * f.tilt;
    stem.userData.preserveColor = true;
    g.add(stem);

    const bloomGrp = new THREE.Group();
    bloomGrp.position.set(dx, f.h, dz);
    bloomGrp.rotation.z = -Math.sin(f.angle) * f.tilt * 0.7;
    bloomGrp.rotation.x = Math.cos(f.angle) * f.tilt * 0.7;

    const petalMat = new THREE.MeshStandardMaterial({ color: f.col, roughness: 0.45 });
    const petalCount = 6;
    for (let p = 0; p < petalCount; p++) {
      const pa = (p * Math.PI * 2) / petalCount;
      const petal = new THREE.Mesh(new THREE.SphereGeometry(1, 8, 6), petalMat);
      petal.scale.set(0.015, 0.005, 0.022);
      petal.position.set(Math.sin(pa) * 0.017, 0.004, Math.cos(pa) * 0.017);
      petal.rotation.y = pa;
      petal.rotation.x = -0.35;
      petal.userData.preserveColor = true;
      bloomGrp.add(petal);
    }

    const core = new THREE.Mesh(new THREE.SphereGeometry(0.011, 8, 8), centerMat);
    core.position.y = 0.008;
    core.userData.preserveColor = true;
    bloomGrp.add(core);

    g.add(bloomGrp);
  });

  return g;
}

function buildSplitAC(w = 1.15, d = 0.24): THREE.Group {
  const g = new THREE.Group();
  const acMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    emissive: 0xffffff,
    emissiveIntensity: 0.08,
    roughness: 0.22,
    metalness: 0.04,
  });
  const body = new THREE.Mesh(new THREE.BoxGeometry(w, 0.32, d), acMat);
  body.castShadow = true;
  g.add(body);
  const trimMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.3 });
  const vent = new THREE.Mesh(new THREE.BoxGeometry(Math.max(0.2, w - 0.12), 0.045, 0.015), trimMat);
  vent.position.set(0, -0.09, d / 2 + 0.004);
  g.add(vent);
  return g;
}

function buildPrinter(): THREE.Group {
  const g = new THREE.Group();
  const mat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.5 });
  const darkMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.6 });
  const body = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.45, 0.48), mat);
  body.position.y = 0.225;
  body.castShadow = true;
  g.add(body);
  const tray = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.04, 0.14), darkMat);
  tray.position.set(0, 0.38, 0.25);
  g.add(tray);
  return g;
}

const STAIR_STEP_COUNT = 12;

function buildStaircase(w: number, d: number, h = 2.6): THREE.Group {
  const g = new THREE.Group();
  const stepCount = STAIR_STEP_COUNT;
  const treadMat = new THREE.MeshStandardMaterial({ color: 0xe8edf3, roughness: 0.55, metalness: 0.05 });
  const riserMat = new THREE.MeshStandardMaterial({ color: 0xd0d7e0, roughness: 0.65 });
  const stringerMat = new THREE.MeshStandardMaterial({ color: 0xcbd5e1, roughness: 0.7 });
  const railMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.35, metalness: 0.55 });
  const stepW = w / stepCount;
  const stepH = h / stepCount;
  const treadT = 0.045;
  const nosing = 0.02;

  // Sloped side stringers (thin boards following the stair angle — not a solid block)
  const slope = Math.atan2(h, w);
  const stringerLen = Math.hypot(w, h);
  [-d / 2 + 0.05, d / 2 - 0.05].forEach((sz) => {
    const stringer = new THREE.Mesh(new THREE.BoxGeometry(stringerLen, 0.18, 0.06), stringerMat);
    stringer.position.set(0, h / 2 - 0.05, sz);
    stringer.rotation.z = slope;
    stringer.castShadow = true;
    stringer.receiveShadow = true;
    g.add(stringer);
  });

  for (let i = 0; i < stepCount; i++) {
    const treadY = stepH * (i + 1);
    const cx = -w / 2 + stepW * (i + 0.5);

    // Riser
    const riser = new THREE.Mesh(new THREE.BoxGeometry(0.04, stepH, d - 0.1), riserMat);
    riser.position.set(-w / 2 + stepW * i + 0.02, treadY - stepH / 2, 0);
    riser.castShadow = true;
    riser.receiveShadow = true;
    g.add(riser);

    // Tread with slight nosing overhang
    const tread = new THREE.Mesh(
      new THREE.BoxGeometry(stepW + nosing, treadT, d - 0.08),
      treadMat,
    );
    tread.position.set(cx + nosing / 2, treadY - treadT / 2, 0);
    tread.castShadow = true;
    tread.receiveShadow = true;
    g.add(tread);
  }

  // Top landing plate
  const landing = new THREE.Mesh(new THREE.BoxGeometry(Math.min(0.35, stepW * 1.2), treadT, d - 0.08), treadMat);
  landing.position.set(w / 2 - 0.1, h - treadT / 2, 0);
  landing.receiveShadow = true;
  g.add(landing);

  // Handrails along both sides following the slope
  const railLen = Math.hypot(w, h);
  [-d / 2 + 0.05, d / 2 - 0.05].forEach((rz) => {
    const railY0 = 0.92;
    const rail = new THREE.Mesh(new THREE.BoxGeometry(railLen, 0.045, 0.045), railMat);
    rail.position.set(0, railY0 + h / 2, rz);
    rail.rotation.z = slope;
    rail.castShadow = true;
    g.add(rail);

    // Balusters every other step
    for (let i = 0; i < stepCount; i += 2) {
      const along = stepW * (i + 0.5);
      const px = -w / 2 + along;
      const py = stepH * (i + 1);
      const postH = 0.9;
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.035, postH, 0.035), railMat);
      post.position.set(px, py + postH / 2, rz);
      g.add(post);
    }

    // Newel posts at bottom & top
    const bottomPost = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.95, 0.06), railMat);
    bottomPost.position.set(-w / 2 + 0.04, 0.475, rz);
    g.add(bottomPost);
    const topPost = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.95, 0.06), railMat);
    topPost.position.set(w / 2 - 0.04, h + 0.475, rz);
    g.add(topPost);
  });

  g.userData.stairMeta = { kind: 'UP' as const, w, d, h, stepCount, stepW, stepH };
  return g;
}

interface FloorHole {
  x: number;
  z: number;
  w: number;
  d: number;
  rotY: number;
}

function createPlaneGeometryWithHoles(
  w: number,
  d: number,
  centerX: number,
  centerZ: number,
  holes: FloorHole[],
): THREE.BufferGeometry {
  const hw = w / 2;
  const hd = d / 2;
  const overlapping = holes.filter((hole) => {
    const r = Math.hypot(hole.w / 2, hole.d / 2);
    return (
      Math.abs(hole.x - centerX) <= hw + r &&
      Math.abs(hole.z - centerZ) <= hd + r
    );
  });
  if (overlapping.length === 0) {
    return new THREE.PlaneGeometry(w, d);
  }

  // Outer rectangle CCW in Shape XY (where Shape Y maps to -worldZ after rotation.x = -PI/2)
  const shape = new THREE.Shape();
  shape.moveTo(-hw, -hd);
  shape.lineTo(hw, -hd);
  shape.lineTo(hw, hd);
  shape.lineTo(-hw, hd);
  shape.closePath();

  overlapping.forEach((hole) => {
    const hhw = hole.w / 2;
    const hhd = hole.d / 2;
    // Rotate local corners by rotY around Y: x' = x*cos + z*sin, z' = -x*sin + z*cos
    // Then clamp inside [centerX - hw, centerX + hw] x [centerZ - hd, centerZ + hd]
    const cos = Math.cos(hole.rotY);
    const sin = Math.sin(hole.rotY);
    const localCorners: Array<[number, number]> = [
      [-hhw, -hhd],
      [-hhw, hhd],
      [hhw, hhd],
      [hhw, -hhd],
    ];
    const holePath = new THREE.Path();
    localCorners.forEach(([lx, lz], idx) => {
      const wx = hole.x + (lx * cos + lz * sin) - centerX;
      const wz = hole.z + (-lx * sin + lz * cos) - centerZ;
      const clampedX = Math.max(-hw + 0.01, Math.min(hw - 0.01, wx));
      const clampedY = Math.max(-hd + 0.01, Math.min(hd - 0.01, -wz));
      if (idx === 0) holePath.moveTo(clampedX, clampedY);
      else holePath.lineTo(clampedX, clampedY);
    });
    holePath.closePath();
    shape.holes.push(holePath);
  });

  const geo = new THREE.ShapeGeometry(shape);
  const posAttr = geo.attributes.position;
  const uvs = new Float32Array(posAttr.count * 2);
  for (let i = 0; i < posAttr.count; i++) {
    uvs[i * 2] = (posAttr.getX(i) + hw) / w;
    uvs[i * 2 + 1] = (posAttr.getY(i) + hd) / d;
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  return geo;
}

function buildDownStaircase(w: number, d: number, h = 2.6): THREE.Group {
  const g = new THREE.Group();
  const stepCount = STAIR_STEP_COUNT;
  const treadMat = new THREE.MeshStandardMaterial({ color: 0xe8edf3, roughness: 0.55 });
  const riserMat = new THREE.MeshStandardMaterial({ color: 0xd0d7e0, roughness: 0.65 });
  const shaftMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.85, side: THREE.DoubleSide });
  const railMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.35, metalness: 0.55 });
  const stepW = w / stepCount;
  const stepH = h / stepCount;
  const treadT = 0.045;

  // Descending treads from y=0 (entry at x=-w/2) down to y=-h (at x=+w/2)
  for (let i = 0; i < stepCount; i++) {
    const treadY = -stepH * (i + 1);
    const cx = -w / 2 + stepW * (i + 0.5);

    const riser = new THREE.Mesh(new THREE.BoxGeometry(0.04, stepH, d - 0.12), riserMat);
    riser.position.set(-w / 2 + stepW * i + 0.02, treadY + stepH / 2, 0);
    riser.castShadow = true;
    g.add(riser);

    const tread = new THREE.Mesh(new THREE.BoxGeometry(stepW + 0.02, treadT, d - 0.1), treadMat);
    tread.position.set(cx, treadY - treadT / 2, 0);
    tread.castShadow = true;
    tread.receiveShadow = true;
    g.add(tread);
  }

  // Stairwell shaft walls below floor
  [-d / 2 + 0.02, d / 2 - 0.02].forEach((sz) => {
    const wall = new THREE.Mesh(new THREE.BoxGeometry(w, h, 0.04), shaftMat);
    wall.position.set(0, -h / 2, sz);
    wall.receiveShadow = true;
    g.add(wall);
  });
  const endWall = new THREE.Mesh(new THREE.BoxGeometry(0.04, h, d), shaftMat);
  endWall.position.set(w / 2 - 0.02, -h / 2, 0);
  g.add(endWall);

  const shaftFloor = new THREE.Mesh(new THREE.BoxGeometry(w, 0.04, d), shaftMat);
  shaftFloor.position.set(0, -h - 0.02, 0);
  shaftFloor.receiveShadow = true;
  g.add(shaftFloor);

  // Floor-level safety rails (entry open at -w/2)
  [-d / 2 + 0.04, d / 2 - 0.04].forEach((rz) => {
    const topRail = new THREE.Mesh(new THREE.BoxGeometry(w, 0.05, 0.05), railMat);
    topRail.position.set(0, 0.9, rz);
    g.add(topRail);
    const midRail = new THREE.Mesh(new THREE.BoxGeometry(w, 0.03, 0.03), railMat);
    midRail.position.set(0, 0.45, rz);
    g.add(midRail);
    for (let i = 0; i <= 4; i++) {
      const px = -w / 2 + (w * i) / 4;
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.9, 0.04), railMat);
      post.position.set(px, 0.45, rz);
      g.add(post);
    }
  });
  const endTopRail = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.05, d), railMat);
  endTopRail.position.set(w / 2 - 0.04, 0.9, 0);
  g.add(endTopRail);

  g.userData.stairMeta = { kind: 'DOWN' as const, w, d, h, stepCount, stepW, stepH };
  return g;
}

const FONT_CSS_MAP: Record<string, string> = {
  sans: 'bold 140px Inter, system-ui, -apple-system, Arial, sans-serif',
  display: '900 140px Impact, "Arial Black", sans-serif',
  serif: 'bold 140px Georgia, "Times New Roman", serif',
  mono: 'bold 132px "Courier New", Consolas, monospace',
  italic: 'italic bold 140px Georgia, "Times New Roman", serif',
};

function buildExtrudedCanvasSign(
  frontCanvas: HTMLCanvasElement,
  sideColorHex: string,
  w: number,
  signH: number,
  depth: number,
): THREE.Group {
  const g = new THREE.Group();
  const frontTex = new THREE.CanvasTexture(frontCanvas);
  frontTex.colorSpace = THREE.SRGBColorSpace;
  frontTex.anisotropy = 4;

  // Build shaded side extrusion canvas using the alpha mask of frontCanvas
  const sideCanvas = document.createElement('canvas');
  sideCanvas.width = frontCanvas.width;
  sideCanvas.height = frontCanvas.height;
  const sCtx = sideCanvas.getContext('2d');
  if (sCtx) {
    sCtx.drawImage(frontCanvas, 0, 0);
    sCtx.globalCompositeOperation = 'source-in';
    sCtx.fillStyle = sideColorHex;
    sCtx.fillRect(0, 0, sideCanvas.width, sideCanvas.height);
  }
  const sideTex = new THREE.CanvasTexture(sideCanvas);
  sideTex.colorSpace = THREE.SRGBColorSpace;

  const geo = new THREE.PlaneGeometry(w, signH);
  const slices = Math.max(8, Math.min(24, Math.round(depth * 180)));
  const sideMat = new THREE.MeshStandardMaterial({
    map: sideTex,
    alphaTest: 0.35,
    roughness: 0.45,
    metalness: 0.2,
    side: THREE.DoubleSide,
  });

  for (let i = 0; i < slices; i++) {
    const z = (i / slices) * depth;
    const slice = new THREE.Mesh(geo, sideMat);
    slice.position.z = z;
    slice.castShadow = i === 0 || i === slices - 1;
    g.add(slice);
  }

  const frontMat = new THREE.MeshStandardMaterial({
    map: frontTex,
    alphaTest: 0.35,
    roughness: 0.22,
    metalness: 0.15,
    side: THREE.DoubleSide,
  });
  const front = new THREE.Mesh(geo, frontMat);
  front.position.z = depth + 0.002;
  front.castShadow = true;
  front.receiveShadow = true;
  g.add(front);

  return g;
}

function shadeHexColor(hex: string, factor: number): string {
  const c = new THREE.Color(hex || '#0f172a');
  c.multiplyScalar(factor);
  return `#${c.getHexString()}`;
}

function buildWallText(
  text: string,
  fontKey: string,
  colorHex: string,
  w: number,
  signH: number,
  depth: number,
): THREE.Group {
  const displayText = (text || 'OFFICE').trim() || 'OFFICE';
  const canvas = document.createElement('canvas');
  const pxW = 1024;
  const pxH = Math.max(128, Math.round(pxW * (signH / Math.max(0.3, w))));
  canvas.width = pxW;
  canvas.height = pxH;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, pxW, pxH);
    const fontSpec = FONT_CSS_MAP[fontKey] || FONT_CSS_MAP.sans;
    ctx.font = fontSpec;
    const measured = ctx.measureText(displayText).width || 1;
    const scale = Math.min((pxW * 0.92) / measured, (pxH * 0.78) / 140);
    ctx.save();
    ctx.translate(pxW / 2, pxH / 2);
    ctx.scale(scale, scale);
    ctx.fillStyle = colorHex || '#0f172a';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(displayText, 0, 0);
    ctx.restore();
  }
  return buildExtrudedCanvasSign(canvas, shadeHexColor(colorHex || '#0f172a', 0.55), w, signH, depth);
}

function buildWallLogo(
  logoData: string | undefined,
  colorHex: string,
  w: number,
  signH: number,
  depth: number,
): THREE.Group {
  const g = new THREE.Group();
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d');

  if (!logoData) {
    // Default geometric 3D emblem
    if (ctx) {
      ctx.clearRect(0, 0, 512, 512);
      ctx.fillStyle = colorHex || '#2563eb';
      ctx.beginPath();
      ctx.moveTo(256, 40);
      ctx.lineTo(460, 175);
      ctx.lineTo(385, 450);
      ctx.lineTo(127, 450);
      ctx.lineTo(52, 175);
      ctx.closePath();
      ctx.fill();

      ctx.globalCompositeOperation = 'destination-out';
      ctx.beginPath();
      ctx.arc(256, 265, 95, 0, Math.PI * 2);
      ctx.fill();
    }
    return buildExtrudedCanvasSign(canvas, shadeHexColor(colorHex || '#2563eb', 0.55), w, signH, depth);
  }

  // Render asynchronously once image data loads into the group
  const img = new window.Image();
  img.onload = () => {
    if (ctx) {
      ctx.clearRect(0, 0, 512, 512);
      const scale = Math.min(480 / img.width, 480 / img.height);
      const dw = img.width * scale;
      const dh = img.height * scale;
      ctx.drawImage(img, (512 - dw) / 2, (512 - dh) / 2, dw, dh);
      const sign = buildExtrudedCanvasSign(canvas, shadeHexColor(colorHex || '#334155', 0.65), w, signH, depth);
      g.add(sign);
    }
  };
  img.src = logoData;
  return g;
}

function buildVendingMachine(): THREE.Group {
  const g = new THREE.Group();
  // Front face is +Z — hollow shell so snacks are visible through glass
  const bodyMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.38, metalness: 0.35 });
  const trimMat = new THREE.MeshStandardMaterial({ color: 0xcbd5e1, roughness: 0.25, metalness: 0.85 });
  const glassMat = new THREE.MeshStandardMaterial({
    color: 0x93c5fd,
    roughness: 0.12,
    metalness: 0.05,
    transparent: true,
    opacity: 0.28,
    depthWrite: false,
  });
  const darkMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.55, metalness: 0.2 });
  const ledMat = new THREE.MeshStandardMaterial({
    color: 0xfef08a,
    emissive: 0xfacc15,
    emissiveIntensity: 0.9,
    roughness: 0.4,
  });
  const markPreserve = (mesh: THREE.Mesh) => {
    mesh.userData.preserveColor = true;
    return mesh;
  };
  const addBody = (mesh: THREE.Mesh) => {
    mesh.userData.isBody = true;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    g.add(mesh);
    return mesh;
  };

  const W = 1.05;
  const H = 1.95;
  const D = 0.78;
  const wall = 0.06;
  const frontZ = D / 2;
  const cavityW = 0.66;
  const cavityX = -0.08;

  const placeBody = (geo: THREE.BufferGeometry, x: number, y: number, z: number) => {
    const mesh = new THREE.Mesh(geo, bodyMat);
    mesh.position.set(x, y, z);
    return addBody(mesh);
  };

  // Hollow cabinet: back / left / right / top / bottom (open toward +Z)
  placeBody(new THREE.BoxGeometry(W, H, wall), 0, H / 2, -D / 2 + wall / 2);
  placeBody(new THREE.BoxGeometry(wall, H, D), -W / 2 + wall / 2, H / 2, 0);
  placeBody(new THREE.BoxGeometry(wall, H, D), W / 2 - wall / 2, H / 2, 0);
  placeBody(new THREE.BoxGeometry(W, wall, D), 0, H - wall / 2, 0);
  placeBody(new THREE.BoxGeometry(W, wall, D), 0, wall / 2, 0);

  // Front fascia around the glass opening (left of keypad column)
  placeBody(new THREE.BoxGeometry(0.72, 0.12, 0.05), cavityX, 1.78, frontZ - 0.02);
  placeBody(new THREE.BoxGeometry(0.72, 0.18, 0.05), cavityX, 0.52, frontZ - 0.02);
  placeBody(new THREE.BoxGeometry(0.06, 1.08, 0.05), cavityX - cavityW / 2 - 0.02, 1.15, frontZ - 0.02);
  placeBody(new THREE.BoxGeometry(0.06, 1.08, 0.05), cavityX + cavityW / 2 + 0.02, 1.15, frontZ - 0.02);

  // Chrome trim around glass
  (
    [
      [0.72, 0.04, 0.03, cavityX, 1.72, frontZ],
      [0.72, 0.04, 0.03, cavityX, 0.58, frontZ],
      [0.04, 1.14, 0.03, cavityX - 0.34, 1.15, frontZ],
      [0.04, 1.14, 0.03, cavityX + 0.34, 1.15, frontZ],
    ] as Array<[number, number, number, number, number, number]>
  ).forEach(([w, h, d, x, y, z]) => {
    const f = markPreserve(new THREE.Mesh(new THREE.BoxGeometry(w, h, d), trimMat));
    f.position.set(x, y, z);
    g.add(f);
  });

  // Glass (semi-transparent, no depthWrite so snacks show through)
  const glass = markPreserve(new THREE.Mesh(new THREE.BoxGeometry(cavityW, 1.08, 0.015), glassMat));
  glass.position.set(cavityX, 1.15, frontZ + 0.01);
  glass.userData.vendingFace = 'front';
  glass.name = 'vending-front-glass';
  g.add(glass);

  // Bright interior back wall
  const interior = markPreserve(
    new THREE.Mesh(
      new THREE.BoxGeometry(cavityW - 0.02, 1.06, 0.02),
      new THREE.MeshStandardMaterial({
        color: 0xfffbeb,
        roughness: 0.7,
        emissive: 0xfef08a,
        emissiveIntensity: 0.35,
      }),
    ),
  );
  interior.position.set(cavityX, 1.15, -0.12);
  g.add(interior);

  // LED strip
  const led = markPreserve(new THREE.Mesh(new THREE.BoxGeometry(cavityW - 0.04, 0.03, 0.02), ledMat));
  led.position.set(cavityX, 1.66, frontZ - 0.08);
  g.add(led);

  // Shelves + dummy snacks (cans, bottles, chip bags, bars)
  const snacks: Array<{ kind: 'can' | 'bottle' | 'bag' | 'bar'; color: number; accent?: number }> = [
    { kind: 'can', color: 0xef4444 },
    { kind: 'bag', color: 0xf59e0b, accent: 0xfde68a },
    { kind: 'bottle', color: 0x22c55e },
    { kind: 'bar', color: 0x92400e, accent: 0xfbbf24 },
    { kind: 'can', color: 0x3b82f6 },
    { kind: 'bag', color: 0xec4899, accent: 0xfbcfe8 },
    { kind: 'bottle', color: 0x06b6d4 },
    { kind: 'bar', color: 0x7c2d12, accent: 0xf97316 },
    { kind: 'can', color: 0xa855f7 },
    { kind: 'bag', color: 0x84cc16, accent: 0xecfccb },
    { kind: 'bottle', color: 0xf43f5e },
    { kind: 'bar', color: 0x1d4ed8, accent: 0x93c5fd },
    { kind: 'can', color: 0xf97316 },
    { kind: 'bag', color: 0x6366f1, accent: 0xc7d2fe },
    { kind: 'bottle', color: 0x14b8a6 },
    { kind: 'bar', color: 0xb45309, accent: 0xfde68a },
  ];

  for (let row = 0; row < 4; row++) {
    const shelfY = 0.70 + row * 0.26;
    const shelf = markPreserve(
      new THREE.Mesh(
        new THREE.BoxGeometry(cavityW - 0.04, 0.025, 0.48),
        new THREE.MeshStandardMaterial({ color: 0xcbd5e1, roughness: 0.55, metalness: 0.15 }),
      ),
    );
    shelf.position.set(cavityX, shelfY, 0.08);
    g.add(shelf);

    // Coil / rail hint at shelf front
    const rail = markPreserve(
      new THREE.Mesh(
        new THREE.BoxGeometry(cavityW - 0.06, 0.015, 0.015),
        new THREE.MeshStandardMaterial({ color: 0x94a3b8, metalness: 0.7, roughness: 0.3 }),
      ),
    );
    rail.position.set(cavityX, shelfY + 0.02, 0.28);
    g.add(rail);

    for (let col = 0; col < 4; col++) {
      const snack = snacks[row * 4 + col];
      const x = cavityX - 0.22 + col * 0.145;
      const z = 0.12;
      let item: THREE.Mesh;
      if (snack.kind === 'can') {
        item = markPreserve(
          new THREE.Mesh(
            new THREE.CylinderGeometry(0.048, 0.048, 0.13, 16),
            new THREE.MeshStandardMaterial({ color: snack.color, roughness: 0.35, metalness: 0.55 }),
          ),
        );
        item.position.set(x, shelfY + 0.08, z);
        const lid = markPreserve(
          new THREE.Mesh(
            new THREE.CylinderGeometry(0.05, 0.05, 0.01, 16),
            new THREE.MeshStandardMaterial({ color: 0xe2e8f0, metalness: 0.8, roughness: 0.25 }),
          ),
        );
        lid.position.set(x, shelfY + 0.145, z);
        g.add(lid);
      } else if (snack.kind === 'bottle') {
        item = markPreserve(
          new THREE.Mesh(
            new THREE.CylinderGeometry(0.035, 0.04, 0.16, 14),
            new THREE.MeshStandardMaterial({ color: snack.color, roughness: 0.25, metalness: 0.1, transparent: true, opacity: 0.85 }),
          ),
        );
        item.position.set(x, shelfY + 0.1, z);
        const cap = markPreserve(
          new THREE.Mesh(
            new THREE.CylinderGeometry(0.02, 0.022, 0.03, 12),
            new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.4 }),
          ),
        );
        cap.position.set(x, shelfY + 0.195, z);
        g.add(cap);
      } else if (snack.kind === 'bag') {
        item = markPreserve(
          new THREE.Mesh(
            new THREE.BoxGeometry(0.09, 0.13, 0.05),
            new THREE.MeshStandardMaterial({ color: snack.color, roughness: 0.65 }),
          ),
        );
        item.position.set(x, shelfY + 0.08, z);
        const stripe = markPreserve(
          new THREE.Mesh(
            new THREE.BoxGeometry(0.09, 0.03, 0.052),
            new THREE.MeshStandardMaterial({ color: snack.accent ?? 0xffffff, roughness: 0.55 }),
          ),
        );
        stripe.position.set(x, shelfY + 0.1, z);
        g.add(stripe);
      } else {
        item = markPreserve(
          new THREE.Mesh(
            new THREE.BoxGeometry(0.1, 0.045, 0.045),
            new THREE.MeshStandardMaterial({ color: snack.color, roughness: 0.5 }),
          ),
        );
        item.position.set(x, shelfY + 0.04, z);
        const wrap = markPreserve(
          new THREE.Mesh(
            new THREE.BoxGeometry(0.102, 0.02, 0.047),
            new THREE.MeshStandardMaterial({ color: snack.accent ?? 0xfbbf24, roughness: 0.4, metalness: 0.2 }),
          ),
        );
        wrap.position.set(x, shelfY + 0.04, z);
        g.add(wrap);
      }
      g.add(item);
    }
  }

  // Delivery flap
  const flap = markPreserve(new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.2, 0.03), darkMat));
  flap.position.set(cavityX, 0.34, frontZ + 0.01);
  flap.userData.vendingFace = 'front';
  g.add(flap);
  const flapHandle = markPreserve(new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.02, 0.02), trimMat));
  flapHandle.position.set(cavityX, 0.34, frontZ + 0.03);
  g.add(flapHandle);

  // Control panel column
  const panel = markPreserve(
    new THREE.Mesh(
      new THREE.BoxGeometry(0.24, 1.1, 0.06),
      new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.4, metalness: 0.3 }),
    ),
  );
  panel.position.set(0.38, 1.15, frontZ - 0.01);
  panel.userData.vendingFace = 'front';
  g.add(panel);

  const screen = markPreserve(
    new THREE.Mesh(
      new THREE.BoxGeometry(0.17, 0.12, 0.012),
      new THREE.MeshStandardMaterial({ color: 0x0ea5e9, emissive: 0x0284c7, emissiveIntensity: 0.6, roughness: 0.2 }),
    ),
  );
  screen.position.set(0.38, 1.5, frontZ + 0.03);
  g.add(screen);

  for (let r = 0; r < 4; r++) {
    for (let c = 0; c < 3; c++) {
      const btn = markPreserve(
        new THREE.Mesh(
          new THREE.BoxGeometry(0.04, 0.035, 0.012),
          new THREE.MeshStandardMaterial({ color: 0xf1f5f9, roughness: 0.35 }),
        ),
      );
      btn.position.set(0.31 + c * 0.055, 1.3 - r * 0.055, frontZ + 0.03);
      g.add(btn);
    }
  }

  const coin = markPreserve(new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.025, 0.01), darkMat));
  coin.position.set(0.38, 0.95, frontZ + 0.03);
  g.add(coin);

  const brand = markPreserve(
    new THREE.Mesh(
      new THREE.BoxGeometry(0.95, 0.1, 0.02),
      new THREE.MeshStandardMaterial({ color: 0x2563eb, emissive: 0x1d4ed8, emissiveIntensity: 0.3, roughness: 0.35 }),
    ),
  );
  brand.position.set(0, 1.88, frontZ);
  brand.userData.vendingFace = 'front';
  g.add(brand);

  const plinth = addBody(new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.06, 0.82), bodyMat));
  plinth.position.set(0, 0.03, 0);

  const faceHit = markPreserve(
    new THREE.Mesh(
      new THREE.PlaneGeometry(1.05, 1.95),
      new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.001, side: THREE.DoubleSide, depthWrite: false }),
    ),
  );
  faceHit.position.set(0, 0.975, frontZ + 0.06);
  faceHit.userData.vendingFace = 'front';
  faceHit.name = 'vending-front-face';
  g.add(faceHit);

  return g;
}

function buildCoffeeMachine(): THREE.Group {
  const g = new THREE.Group();
  const bodyMat = new THREE.MeshStandardMaterial({ color: 0x292524, roughness: 0.35, metalness: 0.5 });
  const steelMat = new THREE.MeshStandardMaterial({ color: 0xd6d3d1, roughness: 0.25, metalness: 0.8 });
  const cupMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.4 });

  const base = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.04, 0.34), steelMat);
  base.position.y = 0.02;
  base.castShadow = true;
  g.add(base);

  const tower = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.42, 0.24), bodyMat);
  tower.position.set(0, 0.23, -0.04);
  tower.castShadow = true;
  g.add(tower);

  const head = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.1, 0.32), steelMat);
  head.position.set(0, 0.39, 0.01);
  g.add(head);

  const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.035, 0.09, 12), cupMat);
  cup.position.set(0, 0.085, 0.08);
  g.add(cup);
  return g;
}

function buildRefrigerator(): THREE.Group {
  const g = new THREE.Group();
  const bodyMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.35, metalness: 0.35 });
  const doorMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.28, metalness: 0.45 });
  const handleMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.3, metalness: 0.85 });
  const sealMat = new THREE.MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.6 });

  const W = 0.72;
  const H = 1.72;
  const D = 0.68;

  const body = new THREE.Mesh(new THREE.BoxGeometry(W, H, D), bodyMat);
  body.position.y = H / 2;
  body.castShadow = true;
  body.receiveShadow = true;
  body.userData.isBody = true;
  g.add(body);

  // Upper fridge door
  const upper = new THREE.Mesh(new THREE.BoxGeometry(W - 0.04, H * 0.55, 0.04), doorMat);
  upper.position.set(0, H * 0.68, D / 2 + 0.01);
  upper.castShadow = true;
  upper.userData.preserveColor = true;
  g.add(upper);

  // Lower freezer door
  const lower = new THREE.Mesh(new THREE.BoxGeometry(W - 0.04, H * 0.32, 0.04), doorMat);
  lower.position.set(0, H * 0.22, D / 2 + 0.01);
  lower.castShadow = true;
  lower.userData.preserveColor = true;
  g.add(lower);

  // Door seal line
  const seal = new THREE.Mesh(new THREE.BoxGeometry(W - 0.08, 0.02, 0.02), sealMat);
  seal.position.set(0, H * 0.4, D / 2 + 0.03);
  seal.userData.preserveColor = true;
  g.add(seal);

  // Handles
  const h1 = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.22, 0.04), handleMat);
  h1.position.set(W / 2 - 0.1, H * 0.62, D / 2 + 0.04);
  h1.userData.preserveColor = true;
  g.add(h1);
  const h2 = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.14, 0.04), handleMat);
  h2.position.set(W / 2 - 0.1, H * 0.24, D / 2 + 0.04);
  h2.userData.preserveColor = true;
  g.add(h2);

  return g;
}

function buildWaterFilter(): THREE.Group {
  const g = new THREE.Group();
  const baseMat = new THREE.MeshStandardMaterial({ color: 0x0e7490, roughness: 0.45, metalness: 0.25 });
  const bodyMat = new THREE.MeshStandardMaterial({ color: 0x164e63, roughness: 0.4, metalness: 0.2 });
  const tankMat = new THREE.MeshPhysicalMaterial({
    color: 0x67e8f9,
    roughness: 0.15,
    metalness: 0.05,
    transparent: true,
    opacity: 0.55,
    transmission: 0.35,
  });
  const spoutMat = new THREE.MeshStandardMaterial({ color: 0xcbd5e1, roughness: 0.25, metalness: 0.8 });
  const waterMat = new THREE.MeshStandardMaterial({
    color: 0x22d3ee,
    emissive: 0x06b6d4,
    emissiveIntensity: 0.25,
    roughness: 0.3,
  });

  const base = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.24, 0.08, 20), baseMat);
  base.position.y = 0.04;
  base.castShadow = true;
  base.userData.isBody = true;
  g.add(base);

  const column = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.18, 0.72, 18), bodyMat);
  column.position.y = 0.44;
  column.castShadow = true;
  column.userData.isBody = true;
  g.add(column);

  // Dispenser face / drip tray
  const face = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.28, 0.08), bodyMat);
  face.position.set(0, 0.42, 0.14);
  face.userData.isBody = true;
  g.add(face);

  const tray = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.03, 0.14), spoutMat);
  tray.position.set(0, 0.28, 0.2);
  tray.userData.preserveColor = true;
  g.add(tray);

  // Hot / cold taps
  const cold = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.06, 10), spoutMat);
  cold.rotation.x = Math.PI / 2;
  cold.position.set(-0.05, 0.48, 0.2);
  cold.userData.preserveColor = true;
  g.add(cold);
  const hot = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.06, 10), spoutMat);
  hot.rotation.x = Math.PI / 2;
  hot.position.set(0.05, 0.48, 0.2);
  hot.userData.preserveColor = true;
  g.add(hot);

  // Top water bottle / tank
  const tank = new THREE.Mesh(new THREE.SphereGeometry(0.22, 20, 16), tankMat);
  tank.position.y = 1.02;
  tank.scale.y = 1.15;
  tank.castShadow = true;
  tank.userData.preserveColor = true;
  g.add(tank);

  const water = new THREE.Mesh(new THREE.SphereGeometry(0.16, 16, 12), waterMat);
  water.position.y = 0.98;
  water.scale.y = 1.05;
  water.userData.preserveColor = true;
  g.add(water);

  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.06, 0.08, 12), spoutMat);
  neck.position.y = 0.82;
  neck.userData.preserveColor = true;
  g.add(neck);

  return g;
}

function createGlassPatternTexture(texture: GlassTextureType): THREE.CanvasTexture | null {
  if (texture === 'clear') return null;
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, 128, 128);

  if (texture === 'frosted') {
    for (let i = 0; i < 900; i += 1) {
      const x = (i * 37) % 128;
      const y = (i * 73) % 128;
      ctx.fillStyle = i % 2 === 0 ? 'rgba(203,213,225,0.45)' : 'rgba(255,255,255,0.6)';
      ctx.fillRect(x, y, 2, 2);
    }
  } else if (texture === 'striped') {
    ctx.fillStyle = 'rgba(226,232,240,0.85)';
    for (let y = 16; y < 128; y += 24) {
      ctx.fillRect(0, y, 128, 10);
    }
  } else if (texture === 'reeding') {
    for (let x = 0; x < 128; x += 8) {
      ctx.fillStyle = x % 16 === 0 ? 'rgba(148,163,184,0.45)' : 'rgba(255,255,255,0.85)';
      ctx.fillRect(x, 0, 4, 128);
    }
  } else if (texture === 'grid') {
    ctx.strokeStyle = 'rgba(148,163,184,0.5)';
    ctx.lineWidth = 2;
    for (let i = 0; i <= 128; i += 32) {
      ctx.beginPath();
      ctx.moveTo(i, 0);
      ctx.lineTo(i, 128);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, i);
      ctx.lineTo(128, i);
      ctx.stroke();
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(3, 3);
  return tex;
}

interface DoorHinge {
  pivot: THREE.Group;
  openAngle: number;
}

interface DoorRuntimeState {
  id: number;
  x: number;
  z: number;
  open: boolean;
  autoOpened: boolean;
  progress: number;
  hinges: DoorHinge[];
}

/** Wall window: sill + glass pane(s) + header filling a wall cutout */
function buildWindow(
  isDouble: boolean,
  widthM: number,
  wallH: number,
  wallDepthM: number,
  sillH: number,
  glassH: number,
  frameColor = '#e2e8f0',
  wallColor = '#f8fafc',
  glassMat?: THREE.Material,
): THREE.Group {
  const g = new THREE.Group();
  const w = Math.max(0.6, widthM);
  const depth = Math.max(0.08, wallDepthM);
  const sill = Math.max(0.2, Math.min(sillH, wallH - 0.4));
  const openingH = Math.max(0.4, Math.min(glassH, wallH - sill - 0.15));
  const headerH = Math.max(0.05, wallH - sill - openingH);

  const wallMat = new THREE.MeshStandardMaterial({ color: wallColor, roughness: 0.8 });
  const frameMat = new THREE.MeshStandardMaterial({
    color: frameColor || '#e2e8f0',
    roughness: 0.35,
    metalness: 0.25,
  });
  const paneMat =
    glassMat ??
    new THREE.MeshStandardMaterial({
      color: 0x7dd3fc,
      transparent: true,
      opacity: 0.35,
      roughness: 0.1,
      metalness: 0.05,
      depthWrite: false,
    });

  // Sill wall (below glass)
  if (sill > 0.02) {
    const sillMesh = new THREE.Mesh(new THREE.BoxGeometry(w, sill, depth), wallMat);
    sillMesh.position.set(0, sill / 2, 0);
    sillMesh.castShadow = true;
    sillMesh.receiveShadow = true;
    sillMesh.userData.isTransom = true;
    g.add(sillMesh);
  }

  // Header wall (above glass)
  if (headerH > 0.02) {
    const header = new THREE.Mesh(new THREE.BoxGeometry(w, headerH, depth), wallMat);
    header.position.set(0, sill + openingH + headerH / 2, 0);
    header.castShadow = true;
    header.receiveShadow = true;
    header.userData.isTransom = true;
    g.add(header);
  }

  const frameT = 0.04;
  const glassY = sill + openingH / 2;

  // Outer frame
  [-w / 2 + frameT / 2, w / 2 - frameT / 2].forEach((fx) => {
    const post = new THREE.Mesh(new THREE.BoxGeometry(frameT, openingH, depth * 0.85), frameMat);
    post.position.set(fx, glassY, 0);
    g.add(post);
  });
  [sill + frameT / 2, sill + openingH - frameT / 2].forEach((fy) => {
    const bar = new THREE.Mesh(new THREE.BoxGeometry(w, frameT, depth * 0.85), frameMat);
    bar.position.set(0, fy, 0);
    g.add(bar);
  });

  // Sill ledge protruding indoors
  const ledge = new THREE.Mesh(
    new THREE.BoxGeometry(w + 0.04, 0.03, depth * 0.55),
    new THREE.MeshStandardMaterial({ color: 0xf1f5f9, roughness: 0.5 }),
  );
  ledge.position.set(0, sill + 0.01, depth * 0.15);
  g.add(ledge);

  const innerW = w - frameT * 2;
  const innerH = openingH - frameT * 2;
  if (isDouble) {
    const mullion = new THREE.Mesh(new THREE.BoxGeometry(frameT, innerH, depth * 0.7), frameMat);
    mullion.position.set(0, glassY, 0);
    g.add(mullion);
    const paneW = (innerW - frameT) / 2;
    [-1, 1].forEach((side) => {
      const pane = new THREE.Mesh(new THREE.BoxGeometry(paneW, innerH, 0.02), paneMat);
      pane.position.set(side * (paneW / 2 + frameT / 2), glassY, 0);
      pane.userData.preserveColor = true;
      g.add(pane);
    });
  } else {
    const pane = new THREE.Mesh(new THREE.BoxGeometry(innerW, innerH, 0.02), paneMat);
    pane.position.set(0, glassY, 0);
    pane.userData.preserveColor = true;
    g.add(pane);
  }

  return g;
}

function buildDoor(
  isDouble: boolean,
  isGlass: boolean,
  widthM: number,
  doorH = 2.2,
  customGlassMat?: THREE.Material,
  doorHinge: 'LEFT' | 'RIGHT' = 'LEFT',
  doorSwing: 'IN' | 'OUT' = 'IN',
): { group: THREE.Group; hinges: DoorHinge[] } {
  const g = new THREE.Group();
  const hinges: DoorHinge[] = [];
  const w = Math.max(0.85, widthM);
  const frameMat = new THREE.MeshStandardMaterial({
    color: isGlass ? 0x1e293b : 0x78350f,
    roughness: 0.45,
    metalness: isGlass ? 0.5 : 0.1,
  });
  const leafMat = isGlass
    ? customGlassMat ?? new THREE.MeshPhysicalMaterial({ color: 0xbae6fd, transparent: true, opacity: 0.42, roughness: 0.08 })
    : new THREE.MeshStandardMaterial({ color: 0xb45309, roughness: 0.65 });
  const handleMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, metalness: 0.85, roughness: 0.2 });

  // Outer door frame (left, right, top lintel)
  const frameDepth = isGlass ? 0.035 : 0.12;
  const leafDepth = isGlass ? 0.015 : 0.04;
  [-w / 2, w / 2].forEach((fx) => {
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.06, doorH, frameDepth), frameMat);
    post.position.set(fx, doorH / 2, 0);
    g.add(post);
  });
  const topBar = new THREE.Mesh(new THREE.BoxGeometry(w + 0.06, 0.06, frameDepth), frameMat);
  topBar.position.set(0, doorH, 0);
  g.add(topBar);

  const swingSign = doorSwing === 'OUT' ? -1 : 1;

  if (!isDouble) {
    const leafW = w - 0.08;
    const pivot = new THREE.Group();
    const isRight = doorHinge === 'RIGHT';
    pivot.position.set(isRight ? w / 2 - 0.04 : -w / 2 + 0.04, 0, 0);
    const leaf = new THREE.Mesh(new THREE.BoxGeometry(leafW, doorH - 0.06, leafDepth), leafMat);
    leaf.position.set(isRight ? -leafW / 2 : leafW / 2, (doorH - 0.06) / 2, 0);
    leaf.castShadow = true;
    pivot.add(leaf);

    const handle = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.28, 0.09), handleMat);
    handle.position.set(isRight ? -leafW + 0.1 : leafW - 0.1, 1.05, 0);
    pivot.add(handle);

    g.add(pivot);
    hinges.push({ pivot, openAngle: (isRight ? -1 : 1) * swingSign * Math.PI * 0.48 });
  } else {
    const leafW = (w - 0.1) / 2;
    const leftPivot = new THREE.Group();
    leftPivot.position.set(-w / 2 + 0.04, 0, 0);
    const leftLeaf = new THREE.Mesh(new THREE.BoxGeometry(leafW, doorH - 0.06, leafDepth), leafMat);
    leftLeaf.position.set(leafW / 2, (doorH - 0.06) / 2, 0);
    leftLeaf.castShadow = true;
    leftPivot.add(leftLeaf);
    const leftHandle = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.3, 0.09), handleMat);
    leftHandle.position.set(leafW - 0.07, 1.05, 0);
    leftPivot.add(leftHandle);
    g.add(leftPivot);
    hinges.push({ pivot: leftPivot, openAngle: swingSign * Math.PI * 0.48 });

    const rightPivot = new THREE.Group();
    rightPivot.position.set(w / 2 - 0.04, 0, 0);
    const rightLeaf = new THREE.Mesh(new THREE.BoxGeometry(leafW, doorH - 0.06, leafDepth), leafMat);
    rightLeaf.position.set(-leafW / 2, (doorH - 0.06) / 2, 0);
    rightLeaf.castShadow = true;
    rightPivot.add(rightLeaf);
    const rightHandle = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.3, 0.09), handleMat);
    rightHandle.position.set(-leafW + 0.07, 1.05, 0);
    rightPivot.add(rightHandle);
    g.add(rightPivot);
    hinges.push({ pivot: rightPivot, openAngle: -swingSign * Math.PI * 0.48 });
  }
  return { group: g, hinges };
}

function buildCeilingLight(w: number, d: number, tone: 'warm' | 'white'): THREE.Group {
  const g = new THREE.Group();
  const isWarm = tone === 'warm';
  const frameMat = new THREE.MeshStandardMaterial({
    color: 0xe2e8f0,
    roughness: 0.35,
    metalness: 0.4,
  });
  const frame = new THREE.Mesh(new THREE.BoxGeometry(w, 0.04, d), frameMat);
  g.add(frame);

  const panelW = Math.max(0.15, w - 0.06);
  const panelD = Math.max(0.12, d - 0.06);
  const diffuserMat = new THREE.MeshBasicMaterial({
    color: isWarm ? 0xffe4b5 : 0xffffff,
  });
  const diffuser = new THREE.Mesh(new THREE.BoxGeometry(panelW, 0.015, panelD), diffuserMat);
  diffuser.position.y = -0.018;
  g.add(diffuser);

  const glow = new THREE.PointLight(isWarm ? 0xffcb7d : 0xf8fafc, 0.85, Math.max(6, Math.max(w, d) * 4), 1.6);
  glow.position.y = -0.15;
  g.add(glow);

  return g;
}

/** Sibling-floor mesh for multi-storey stacking (includes desks, seats, people, assets). */
function buildStackedFloorGroup(
  other: OfficeFloorLayout,
  glassMat: THREE.Material,
  mullionMat: THREE.Material,
  opts?: {
    floorsOnly?: boolean;
    /** When set with alignCorners, shift so SW corners match the reference footprint. */
    alignCorners?: boolean;
    refFloorW?: number;
    refFloorD?: number;
    assets?: AssetDirectoryItem[];
    layers?: { rooms: boolean; tables: boolean; seats: boolean; employees: boolean; assets: boolean };
  },
): THREE.Group {
  const root = new THREE.Group();
  root.name = `stacked-floor-${other.id}`;
  const fw = toM(other.width);
  const fd = toM(other.height);
  const wallH = other.ceiling_height ?? 3.2;
  const layerOpts = opts?.layers ?? {
    rooms: true,
    tables: true,
    seats: true,
    employees: true,
    assets: true,
  };
  const allAssets = opts?.assets ?? [];
  const pxToWorld = (px: number, py: number) => ({
    x: toM(px) - fw / 2,
    z: toM(py) - fd / 2,
  });

  if (opts?.alignCorners && opts.refFloorW != null && opts.refFloorD != null) {
    // Align south-west corners to the active floor footprint
    root.position.x = (fw - opts.refFloorW) / 2;
    root.position.z = (fd - opts.refFloorD) / 2;
  }

  const slabThickness = opts?.floorsOnly ? 0.28 : 0.14;
  const slab = new THREE.Mesh(
    new THREE.BoxGeometry(fw, slabThickness, fd),
    new THREE.MeshStandardMaterial(
      opts?.floorsOnly
        ? {
            color: new THREE.Color(other.floor_color || '#cbd5e1').getHex(),
            roughness: 0.4,
            metalness: 0.05,
          }
        : {
            map: createTiledFloorTexture(other.floor_color || '#f4f6f9'),
            roughness: 0.25,
            metalness: 0.05,
          },
    ),
  );
  // Keep the walkable surface at local y=0 so furniture aligns with the active floor.
  slab.position.y = -slabThickness / 2;
  slab.receiveShadow = true;
  slab.castShadow = true;
  root.add(slab);

  // Edge rim so stacked storeys read clearly from the side
  const rimMat = new THREE.MeshStandardMaterial({ color: 0x64748b, roughness: 0.55, metalness: 0.2 });
  const rimH = opts?.floorsOnly ? 0.06 : 0.04;
  const rimT = 0.08;
  const rimY = rimH / 2;
  [
    { w: fw, h: rimH, d: rimT, x: 0, y: rimY, z: -fd / 2 + rimT / 2 },
    { w: fw, h: rimH, d: rimT, x: 0, y: rimY, z: fd / 2 - rimT / 2 },
    { w: rimT, h: rimH, d: fd, x: -fw / 2 + rimT / 2, y: rimY, z: 0 },
    { w: rimT, h: rimH, d: fd, x: fw / 2 - rimT / 2, y: rimY, z: 0 },
  ].forEach((r) => {
    const rim = new THREE.Mesh(new THREE.BoxGeometry(r.w, r.h, r.d), rimMat);
    rim.position.set(r.x, r.y, r.z);
    root.add(rim);
  });

  if (opts?.floorsOnly) {
    // Label only — skip furniture / walls in floors-only stack view
    const labelCanvas = document.createElement('canvas');
    labelCanvas.width = 512;
    labelCanvas.height = 128;
    const ctx = labelCanvas.getContext('2d')!;
    ctx.fillStyle = 'rgba(15, 23, 42, 0.78)';
    ctx.fillRect(16, 24, 480, 80);
    ctx.fillStyle = '#f8fafc';
    ctx.font = 'bold 42px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(other.name || `Level ${other.level_number}`, 256, 64);
    const labelTex = new THREE.CanvasTexture(labelCanvas);
    const label = new THREE.Mesh(
      new THREE.PlaneGeometry(4.5, 1.1),
      new THREE.MeshBasicMaterial({ map: labelTex, transparent: true, depthWrite: false }),
    );
    label.position.set(0, slabThickness + 0.9, -fd / 2 - 0.15);
    root.add(label);
    return root;
  }

  const codeTex = createScreenTexture('code');
  const darkTex = createScreenTexture('dark');
  const alertTex = createScreenTexture('alert');

  (other.rooms ?? []).forEach((room) => {
    const rw = toM(room.width);
    const rd = toM(room.height);
    const center = pxToWorld(room.x + room.width / 2, room.y + room.height / 2);
    if (layerOpts.rooms) {
      const defaultPadColor =
        room.room_type === 'MEETING' ? '#e0f2fe' : room.room_type === 'SERVER' ? '#e2e8f0' : '#f8fafc';
      const padColor =
        room.color && !['#1e293b', '#0f172a', '#1e1b4b', '#172554'].includes(room.color.toLowerCase())
          ? room.color
          : defaultPadColor;
      const pad = new THREE.Mesh(
        new THREE.PlaneGeometry(Math.max(0.1, rw - 0.1), Math.max(0.1, rd - 0.1)),
        new THREE.MeshStandardMaterial({ color: padColor, roughness: 0.3 }),
      );
      pad.rotation.x = -Math.PI / 2;
      pad.position.set(center.x, 0.004, center.z);
      root.add(pad);
    }

    if (!layerOpts.tables) return;

    (room.tables ?? []).forEach((table) => {
      const tw = toM(table.width);
      const td = toM(table.height);
      const tCenter = pxToWorld(table.x + table.width / 2, table.y + table.height / 2);
      const g = new THREE.Group();
      g.position.set(tCenter.x, 0, tCenter.z);
      g.rotation.y = (-table.rotation * Math.PI) / 180;
      const deskH = 0.74;
      const deskColor = table.color ? new THREE.Color(table.color).getHex() : 0xfcfcfd;
      const deskMat = new THREE.MeshStandardMaterial({
        color: deskColor,
        roughness: 0.45,
      });
      const top =
        table.table_type === 'ROUND'
          ? new THREE.Mesh(new THREE.CylinderGeometry(tw / 2, tw / 2, 0.04, 20), deskMat)
          : new THREE.Mesh(new THREE.BoxGeometry(tw, 0.04, td), deskMat);
      if (table.table_type === 'ROUND') top.scale.z = td / Math.max(tw, 0.01);
      top.position.y = deskH;
      top.castShadow = true;
      g.add(top);

      const legMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.5, metalness: 0.6 });
      if (table.table_type === 'ROUND') {
        const legX = tw / 2 - 0.14;
        const legZ = td / 2 - 0.14;
        [
          [-legX, -legZ],
          [legX, -legZ],
          [-legX, legZ],
          [legX, legZ],
        ].forEach(([lx, lz]) => {
          const leg = new THREE.Mesh(new THREE.BoxGeometry(0.045, deskH, 0.045), legMat);
          leg.position.set(lx, deskH / 2, lz);
          g.add(leg);
        });
      } else {
        const panelMat = new THREE.MeshStandardMaterial({
          color: deskColor,
          roughness: 0.55,
          metalness: 0.05,
        });
        [-tw / 2 + 0.02, tw / 2 - 0.02].forEach((px) => {
          const sidePanel = new THREE.Mesh(
            new THREE.BoxGeometry(0.04, deskH, Math.max(0.1, td - 0.02)),
            panelMat,
          );
          sidePanel.position.set(px, deskH / 2, 0);
          g.add(sidePanel);
        });
      }

      // Seats, seated people, and desk assets (same data as the active floor)
      (table.seats ?? []).forEach((seat: OfficeSeat) => {
        const sx = toM(seat.rel_x - table.width / 2);
        const sz = toM(seat.rel_y - table.height / 2);
        const occupied = Boolean(seat.current_assignment);

        if (layerOpts.seats) {
          const chair = buildErgonomicChair(occupied, false, false, seat.color);
          if (layerOpts.employees && seat.current_assignment?.employee_detail) {
            const empDetail = seat.current_assignment.employee_detail;
            const gender = inferPersonGender(empDetail.full_name, empDetail.gender);
            chair.add(buildSeatedPerson(gender, empDetail.full_name));
          }
          chair.position.set(sx, 0, sz);
          chair.rotation.y = (-seat.rotation * Math.PI) / 180;
          g.add(chair);
        }

        if (!layerOpts.assets) return;

        const deskEdgeZ =
          seat.side === 'TOP' ? -td / 2 + 0.24 : seat.side === 'BOTTOM' ? td / 2 - 0.24 : sz;
        const deskEdgeX =
          seat.side === 'LEFT' ? -tw / 2 + 0.24 : seat.side === 'RIGHT' ? tw / 2 - 0.24 : sx;

        const seatMappedAssets = (seat.assets ?? []).map((loc) => ({
          id: loc.asset,
          detail: loc.asset_detail,
        }));
        const empId = seat.current_assignment?.employee;
        const empAssignedAssets = empId
          ? allAssets
              .filter((a) => a.assigned_to === empId && !seatMappedAssets.some((m) => m.id === a.id))
              .map((a) => ({ id: a.id, detail: a }))
          : [];
        const combinedAssets = [...seatMappedAssets, ...empAssignedAssets];

        combinedAssets.forEach((item, aIdx) => {
          if (!item.detail) return;
          const isMaint = item.detail.status === 'MAINTENANCE';
          const tex = isMaint ? alertTex : aIdx % 2 === 0 ? codeTex : darkTex;
          const cat = (item.detail.segment_name || '').toUpperCase();
          const isMac = (item.detail.name || '').toLowerCase().includes('mac');

          let sysObj: THREE.Group;
          let localDx = 0;
          let localDz = 0;
          let extraRotY = 0;

          if (cat.includes('KEYBOARD')) {
            sysObj = buildKeyboard();
            localDz = -0.12;
          } else if (cat.includes('MOUSE')) {
            sysObj = buildMouse();
            localDx = -0.24;
            localDz = -0.12;
          } else if (cat.includes('MOBILE')) {
            sysObj = buildMobilePhone();
            localDx = 0.25;
            localDz = -0.1;
          } else if (cat.includes('CAMERA')) {
            sysObj = buildCamera();
            localDx = 0.28;
            localDz = 0.04;
          } else if (cat === 'PC') {
            sysObj = buildDesktopPC();
            localDx = -0.44;
            localDz = 0.11;
          } else if (cat.includes('MONITOR')) {
            sysObj = buildMonitor(tex);
            localDz = 0.08;
          } else {
            sysObj = buildLaptop(isMac, tex);
            const hasMonitor = combinedAssets.some((x) =>
              (x.detail?.segment_name || '').toUpperCase().includes('MONITOR'),
            );
            if (hasMonitor) {
              localDx = 0.44;
              localDz = -0.02;
              extraRotY = 0.42;
            } else {
              localDz = -0.04;
            }
          }

          const rotRad = (-seat.rotation * Math.PI) / 180;
          const wx = deskEdgeX + localDx * Math.cos(rotRad) + localDz * Math.sin(rotRad);
          const wz = deskEdgeZ - localDx * Math.sin(rotRad) + localDz * Math.cos(rotRad);
          sysObj.position.set(wx, deskH + 0.022, wz);
          sysObj.rotation.y = rotRad + Math.PI + extraRotY;
          g.add(sysObj);
        });
      });

      root.add(g);
    });
  });

  (other.props ?? []).forEach((prop) => {
    const pw = toM(prop.width);
    const pd = toM(prop.height);
    const pPos = pxToWorld(prop.x + prop.width / 2, prop.y + prop.height / 2);
    let propObj: THREE.Object3D | null = null;

    if (prop.prop_type === 'GLASS_WALL') {
      const grp = new THREE.Group();
      const glassT = 0.015;
      const segs = getWallSegmentsTrimmed(prop, other.props ?? []);
      segs.forEach((seg) => {
        const segW = toM(seg.length);
        const localCenter = toM(seg.start + seg.length / 2 - prop.width / 2);
        const gMesh = new THREE.Mesh(new THREE.BoxGeometry(segW, wallH, glassT), glassMat);
        gMesh.position.set(localCenter, wallH / 2, 0);
        grp.add(gMesh);
        const topFrame = new THREE.Mesh(new THREE.BoxGeometry(segW + 0.02, 0.05, 0.035), mullionMat);
        topFrame.position.set(localCenter, wallH - 0.025, 0);
        grp.add(topFrame);
      });
      addDoorHeaderFills(
        grp,
        prop,
        other.props ?? [],
        wallH,
        glassT,
        new THREE.MeshStandardMaterial({ color: prop.color || '#f8fafc', roughness: 0.8 }),
        glassMat,
        mullionMat,
      );
      grp.position.set(pPos.x, 0, pPos.z);
      propObj = grp;
    } else if (
      prop.prop_type === 'SOLID_WALL' ||
      prop.prop_type === 'WALL_HALF' ||
      prop.prop_type === 'WALL_QUARTER' ||
      prop.prop_type === 'WALL_3_4' ||
      prop.prop_type === 'WALL_3_4_GLASS'
    ) {
      const grp = new THREE.Group();
      const segs = getWallSegmentsTrimmed(prop, other.props ?? []);
      const solidWallH =
        prop.prop_type === 'WALL_QUARTER'
          ? wallH * 0.25
          : prop.prop_type === 'WALL_HALF'
            ? wallH * 0.5
            : prop.prop_type === 'WALL_3_4' || prop.prop_type === 'WALL_3_4_GLASS'
              ? wallH * 0.75
              : wallH;
      const sMat = new THREE.MeshStandardMaterial({ color: prop.color || '#f8fafc', roughness: 0.8 });
      segs.forEach((seg) => {
        const segW = toM(seg.length);
        const localCenter = toM(seg.start + seg.length / 2 - prop.width / 2);
        const sMesh = new THREE.Mesh(new THREE.BoxGeometry(segW, solidWallH, Math.max(0.1, pd)), sMat);
        sMesh.position.set(localCenter, solidWallH / 2, 0);
        sMesh.castShadow = true;
        grp.add(sMesh);
        if (prop.prop_type === 'WALL_3_4_GLASS') {
          const glassH = wallH - solidWallH;
          const gMesh = new THREE.Mesh(new THREE.BoxGeometry(segW, glassH, 0.015), glassMat);
          gMesh.position.set(localCenter, solidWallH + glassH / 2, 0);
          grp.add(gMesh);
        }
      });
      if (prop.prop_type === 'SOLID_WALL' || prop.prop_type === 'WALL_3_4_GLASS' || solidWallH >= wallH - 0.05) {
        addDoorHeaderFills(
          grp,
          prop,
          other.props ?? [],
          wallH,
          Math.max(0.1, pd),
          sMat,
          glassMat,
          mullionMat,
        );
      }
      grp.position.set(pPos.x, 0, pPos.z);
      propObj = grp;
    } else if (prop.prop_type === 'WINDOW_SINGLE' || prop.prop_type === 'WINDOW_DOUBLE') {
      const sillH = Math.max(0.3, prop.metadata?.sill_height ?? 0.9);
      const glassH = Math.max(0.5, prop.metadata?.window_height ?? 1.2);
      const g = new THREE.Group();
      const frame = new THREE.Mesh(
        new THREE.BoxGeometry(pw, glassH + 0.08, Math.max(0.08, pd)),
        new THREE.MeshStandardMaterial({ color: prop.color || '#e2e8f0', roughness: 0.6 }),
      );
      frame.position.set(0, sillH + glassH / 2, 0);
      const pane = new THREE.Mesh(new THREE.BoxGeometry(pw * 0.92, glassH * 0.9, 0.02), glassMat);
      pane.position.set(0, sillH + glassH / 2, 0);
      g.add(frame, pane);
      g.position.set(pPos.x, 0, pPos.z);
      propObj = g;
    } else if (
      prop.prop_type === 'DOOR_SINGLE_GLASS' ||
      prop.prop_type === 'DOOR_DOUBLE_GLASS' ||
      prop.prop_type === 'DOOR_SINGLE_WOOD' ||
      prop.prop_type === 'DOOR_DOUBLE_WOOD'
    ) {
      const doorH = Math.min(DOOR_LEAF_HEIGHT, wallH * 0.85);
      const g = new THREE.Group();
      const leaf = new THREE.Mesh(
        new THREE.BoxGeometry(pw * 0.92, doorH, 0.04),
        new THREE.MeshStandardMaterial({
          color: prop.prop_type.includes('WOOD') ? 0x92400e : 0xcbd5e1,
          roughness: 0.55,
          transparent: prop.prop_type.includes('GLASS'),
          opacity: prop.prop_type.includes('GLASS') ? 0.45 : 1,
        }),
      );
      leaf.position.set(0, doorH / 2, 0);
      g.add(leaf);
      // Always fill above the door leaf
      const transomH = wallH - doorH;
      if (transomH > 0.02) {
        const hostWall = findHostWallForDoor(prop, other.props ?? []);
        const isGlassHost =
          hostWall?.prop_type === 'GLASS_WALL' || hostWall?.prop_type === 'WALL_3_4_GLASS';
        const fillW = pw + 0.04;
        if (isGlassHost) {
          const tGlass = new THREE.Mesh(new THREE.BoxGeometry(fillW, transomH, 0.015), glassMat);
          tGlass.position.set(0, doorH + transomH / 2, 0);
          g.add(tGlass);
        } else {
          const tSolid = new THREE.Mesh(
            new THREE.BoxGeometry(
              fillW,
              transomH,
              Math.max(0.1, hostWall ? toM(hostWall.height) : pd),
            ),
            new THREE.MeshStandardMaterial({
              color: hostWall?.color || prop.color || '#f8fafc',
              roughness: 0.8,
            }),
          );
          tSolid.position.set(0, doorH + transomH / 2, 0);
          g.add(tSolid);
        }
      }
      g.position.set(pPos.x, 0, pPos.z);
      propObj = g;
    } else if (prop.prop_type === 'AC_UNIT') {
      const acElev = Math.max(0.5, prop.metadata?.elevation ?? 2.45);
      propObj = buildSplitAC(Math.max(0.5, pw), Math.min(0.32, Math.max(0.18, pd)));
      propObj.position.set(pPos.x, acElev, pPos.z);
    } else if (prop.prop_type === 'WASTE_BASKET') {
      propObj = buildWasteBasket();
      propObj.position.set(pPos.x, prop.on_table ? 0.76 : 0, pPos.z);
    } else if (prop.prop_type === 'FLOWER_VASE') {
      propObj = buildFlowerVase();
      if (!prop.on_table) propObj.scale.set(1.5, 1.5, 1.5);
      propObj.position.set(pPos.x, prop.on_table ? 0.76 : 0, pPos.z);
    } else if (prop.prop_type === 'FLOOR_PLANT') {
      propObj = buildDeskPlant();
      const s = prop.on_table ? 1.15 : 2.1;
      propObj.scale.set(s, prop.on_table ? 1.15 : 2.4, s);
      propObj.position.set(pPos.x, prop.on_table ? 0.76 : 0, pPos.z);
    } else if (prop.prop_type === 'PRINTER') {
      propObj = buildPrinter();
      propObj.position.set(pPos.x, prop.on_table ? 0.76 : 0, pPos.z);
    } else if (prop.prop_type === 'STAIR') {
      propObj = buildStaircase(Math.max(1.4, pw), Math.max(1.0, pd), wallH);
      propObj.position.set(pPos.x, 0, pPos.z);
    } else if (prop.prop_type === 'STAIR_DOWN') {
      propObj = buildDownStaircase(Math.max(1.4, pw), Math.max(1.0, pd), wallH);
      propObj.position.set(pPos.x, 0, pPos.z);
    } else if (prop.prop_type === 'VENDING_MACHINE') {
      propObj = buildVendingMachine();
      propObj.position.set(pPos.x, 0, pPos.z);
    } else if (prop.prop_type === 'COFFEE_MACHINE') {
      propObj = buildCoffeeMachine();
      propObj.position.set(pPos.x, prop.on_table ? 0.76 : 0, pPos.z);
    } else if (prop.prop_type === 'REFRIGERATOR') {
      propObj = buildRefrigerator();
      propObj.position.set(pPos.x, 0, pPos.z);
    } else if (prop.prop_type === 'WATER_FILTER') {
      propObj = buildWaterFilter();
      propObj.position.set(pPos.x, 0, pPos.z);
    } else if (prop.prop_type === 'WALL_TEXT') {
      const signH = Math.max(0.15, prop.metadata?.font_size ?? 0.45);
      const depth = Math.max(0.02, prop.metadata?.depth ?? 0.08);
      const elev = Math.max(0.1, prop.metadata?.elevation ?? 1.8);
      propObj = buildWallText(
        prop.metadata?.text ?? prop.label ?? 'OFFICE',
        prop.metadata?.font ?? 'sans',
        prop.color || '#0f172a',
        Math.max(0.4, pw),
        signH,
        depth,
      );
      propObj.position.set(pPos.x, elev, pPos.z);
    } else if (prop.prop_type === 'WALL_LOGO') {
      const signH = Math.max(0.15, prop.metadata?.font_size ?? 0.6);
      const depth = Math.max(0.02, prop.metadata?.depth ?? 0.08);
      const elev = Math.max(0.1, prop.metadata?.elevation ?? 1.8);
      propObj = buildWallLogo(
        prop.metadata?.logo_data,
        prop.color || '#2563eb',
        Math.max(0.3, pw),
        signH,
        depth,
      );
      propObj.position.set(pPos.x, elev, pPos.z);
    }

    if (propObj) {
      propObj.rotation.y = (-prop.rotation * Math.PI) / 180;
      root.add(propObj);
    }
  });

  // Floor name label along the slab edge (not floating above the storey)
  const labelCanvas = document.createElement('canvas');
  labelCanvas.width = 512;
  labelCanvas.height = 128;
  const ctx = labelCanvas.getContext('2d')!;
  ctx.fillStyle = 'rgba(15, 23, 42, 0.72)';
  ctx.fillRect(16, 24, 480, 80);
  ctx.fillStyle = '#f8fafc';
  ctx.font = 'bold 42px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(other.name || `Level ${other.level_number}`, 256, 64);
  const labelTex = new THREE.CanvasTexture(labelCanvas);
  const label = new THREE.Mesh(
    new THREE.PlaneGeometry(3.6, 0.9),
    new THREE.MeshBasicMaterial({ map: labelTex, transparent: true, depthWrite: false }),
  );
  label.position.set(0, 1.05, -fd / 2 - 0.2);
  root.add(label);

  return root;
}

/** Vertical distance from one storey slab to the next (tight pack for All floors / Stack). */
function floorStoryHeight(fl: OfficeFloorLayout, gap = 0.1): number {
  return (fl.ceiling_height || 3.2) + gap;
}

/**
 * Y offsets for a multi-storey stack.
 * - groundUp: lowest level_number at y=0 (building sits on the ground)
 * - else: keep active floor at y=0 (siblings above/below)
 */
function computeFloorYOffsets(
  active: OfficeFloorLayout,
  others: OfficeFloorLayout[],
  groundUp = false,
): Map<number, number> {
  const all = [active, ...others].sort(
    (a, b) => a.level_number - b.level_number || a.sort_order - b.sort_order || a.id - b.id,
  );
  const offsets = new globalThis.Map<number, number>();
  if (groundUp) {
    let y = 0;
    for (const fl of all) {
      offsets.set(fl.id, y);
      y += floorStoryHeight(fl);
    }
    return offsets;
  }
  const activeIdx = Math.max(
    0,
    all.findIndex((f) => f.id === active.id),
  );
  let y = 0;
  for (let i = 0; i < activeIdx; i++) {
    y -= floorStoryHeight(all[i]);
  }
  for (const fl of all) {
    offsets.set(fl.id, y);
    y += floorStoryHeight(fl);
  }
  return offsets;
}

/** Opaque wall boxes used to keep orbit / focus cameras from looking through walls. */
interface OrbitWallCollider {
  cx: number;
  cz: number;
  hw: number;
  hd: number;
  cos: number;
  sin: number;
  topY: number;
}

function solidWallTopY(propType: string, ceilingH: number): number {
  if (propType === 'WALL_QUARTER') return ceilingH * 0.25;
  if (propType === 'WALL_HALF') return ceilingH * 0.5;
  if (propType === 'WALL_3_4' || propType === 'WALL_3_4_GLASS') return ceilingH * 0.75;
  // SOLID_WALL / GLASS_WALL — treat as full occluders for a clear inspect view
  return ceilingH;
}

function pointHitsOrbitWall(
  x: number,
  y: number,
  z: number,
  walls: OrbitWallCollider[],
  margin = 0.14,
): boolean {
  for (const w of walls) {
    if (y > w.topY + 0.08) continue;
    const dx = x - w.cx;
    const dz = z - w.cz;
    const lx = dx * w.cos - dz * w.sin;
    const lz = dx * w.sin + dz * w.cos;
    if (Math.abs(lx) < w.hw + margin && Math.abs(lz) < w.hd + margin) return true;
  }
  return false;
}

/** Pull camera toward the subject until the path is clear of walls. */
function clearViewFromTarget(
  target: THREE.Vector3,
  ideal: THREE.Vector3,
  walls: OrbitWallCollider[],
  minDist = 1.55,
): THREE.Vector3 {
  if (!walls.length) return ideal.clone();
  const dir = ideal.clone().sub(target);
  const maxDist = dir.length();
  if (maxDist < 1e-4) return ideal.clone();
  dir.multiplyScalar(1 / maxDist);

  const steps = 28;
  let hitAt = maxDist;
  for (let i = 1; i <= steps; i++) {
    const t = (i / steps) * maxDist;
    const px = target.x + dir.x * t;
    const py = target.y + dir.y * t;
    const pz = target.z + dir.z * t;
    if (pointHitsOrbitWall(px, py, pz, walls, 0.12)) {
      hitAt = Math.max(minDist, t - 0.28);
      break;
    }
  }

  let dist = Math.min(maxDist, hitAt);
  for (let k = 0; k < 10; k++) {
    const px = target.x + dir.x * dist;
    const py = target.y + dir.y * dist;
    const pz = target.z + dir.z * dist;
    if (!pointHitsOrbitWall(px, py, pz, walls, 0.2)) break;
    dist = Math.max(minDist, dist * 0.88);
  }
  return new THREE.Vector3(
    target.x + dir.x * dist,
    target.y + dir.y * dist,
    target.z + dir.z * dist,
  );
}

function orbitIdealPosition(
  target: THREE.Vector3,
  dist: number,
  polar: number,
  azimuth: number,
): THREE.Vector3 {
  return new THREE.Vector3(
    target.x + Math.sin(polar) * Math.sin(azimuth) * dist,
    target.y + Math.cos(polar) * dist,
    target.z + Math.sin(polar) * Math.cos(azimuth) * dist,
  );
}

/** Clear distance along an orbit ray (before any pull-in). */
function orbitClearDistance(
  target: THREE.Vector3,
  dist: number,
  polar: number,
  azimuth: number,
  walls: OrbitWallCollider[],
): number {
  const ideal = orbitIdealPosition(target, dist, polar, azimuth);
  return clearViewFromTarget(target, ideal, walls, 1.55).distanceTo(target);
}

/**
 * Prefer lifting (more top-down) over yanking distance — keeps orbit smooth near walls.
 */
function resolveOrbitClearance(
  target: THREE.Vector3,
  dist: number,
  basePolar: number,
  azimuth: number,
  walls: OrbitWallCollider[],
): { polar: number; dist: number } {
  if (!walls.length) return { polar: basePolar, dist };
  const polarSteps = [
    basePolar,
    basePolar * 0.88,
    basePolar * 0.72,
    Math.min(basePolar, Math.PI / 4.8),
    Math.min(basePolar, Math.PI / 5.8),
    Math.min(basePolar, Math.PI / 7.2),
    Math.PI / 9,
  ];
  for (const pol of polarSteps) {
    const clear = orbitClearDistance(target, dist, pol, azimuth, walls);
    if (clear >= dist * 0.88) return { polar: pol, dist };
  }
  // Last resort: keep a lifted angle and accept a shorter distance
  const lifted = Math.PI / 8;
  const clear = orbitClearDistance(target, dist, lifted, azimuth, walls);
  return { polar: lifted, dist: Math.max(1.7, clear) };
}

/** Choose an azimuth that keeps distance, lifting only when needed for clear LOS. */
function resolveClearOrbitPose(
  target: THREE.Vector3,
  dist: number,
  polar: number,
  preferredAzimuth: number,
  walls: OrbitWallCollider[],
): { pos: THREE.Vector3; azimuth: number; polar: number; dist: number } {
  if (!walls.length) {
    const pos = orbitIdealPosition(target, dist, polar, preferredAzimuth);
    return { pos, azimuth: preferredAzimuth, polar, dist };
  }

  let bestAz = preferredAzimuth;
  let best = resolveOrbitClearance(target, dist, polar, preferredAzimuth, walls);
  let bestScore = best.dist - (polar - best.polar) * 0.3;

  const samples = 24;
  for (let i = 0; i < samples; i++) {
    const step = Math.ceil((i + 1) / 2) * ((Math.PI * 2) / samples);
    const az = preferredAzimuth + (i % 2 === 0 ? step : -step);
    const cleared = resolveOrbitClearance(target, dist, polar, az, walls);
    const azDelta = Math.abs(Math.atan2(Math.sin(az - preferredAzimuth), Math.cos(az - preferredAzimuth)));
    const score = cleared.dist - (polar - cleared.polar) * 0.35 - azDelta * 0.12;
    if (score > bestScore) {
      bestScore = score;
      bestAz = az;
      best = cleared;
    }
    if (cleared.dist >= dist * 0.92 && cleared.polar >= polar * 0.92) {
      bestAz = az;
      best = cleared;
      break;
    }
  }

  const pos = orbitIdealPosition(target, best.dist, best.polar, bestAz);
  return { pos, azimuth: bestAz, polar: best.polar, dist: best.dist };
}

export const FloorCanvas3D: React.FC<FloorCanvas3DProps> = React.memo(({
  layout,
  stackedLayouts = [],
  hideActiveFloor = false,
  stackFloorsOnly = false,
  alignStackedFloors = true,
  stackGroundUp = false,
  assets = [],
  layers = { rooms: true, tables: true, seats: true, employees: true, assets: true },
  editMode,
  snapToGrid,
  showRoof = false,
  roofOpacity = 0.35,
  glassStyles,
  globalGlassStyle = DEFAULT_GLASS_STYLE,
  lockedKeys = {},
  selected,
  highlightTarget,
  focusNonce = 0,
  onSelect,
  onUpdateRoom,
  onUpdateTable,
  onUpdateProp,
  onDropPaletteItem,
  onDropEmployeeToSeat,
  onViewportCenterChange,
}) => {
  const camStorageKey = `office_mapper_3d_cam_${layout.id}`;
  const mountRef = useRef<HTMLDivElement>(null);
  const onViewportCenterChangeRef = useRef(onViewportCenterChange);
  onViewportCenterChangeRef.current = onViewportCenterChange;
  const lockedKeysRef = useRef(lockedKeys);
  lockedKeysRef.current = lockedKeys;
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const controlsRef = useRef<OrbitControls | null>(null);
  const sceneRef = useRef<THREE.Scene | null>(null);
  const roofMeshRef = useRef<THREE.Mesh | null>(null);
  const pickablesRef = useRef<THREE.Object3D[]>([]);
  const savedCameraRef = useRef<{ pos: THREE.Vector3; target: THREE.Vector3 } | null>(null);
  const preWalkCamRef = useRef<{ pos: THREE.Vector3; target: THREE.Vector3 } | null>(null);
  const doorStatesRef = useRef<Map<number, DoorRuntimeState>>(new Map());
  const walkAvatarRef = useRef<THREE.Group | null>(null);
  const walkStateRef = useRef<{
    active: boolean;
    x: number;
    z: number;
    yaw: number;
    pitch: number;
    keys: Set<string>;
    isLooking: boolean;
    lastX: number;
    lastY: number;
    name: string;
    gender: 'MALE' | 'FEMALE';
    phase: number;
    moving: boolean;
    /** Right-drag on floor relocates the avatar */
    isPlacing: boolean;
    /** Feet height (stairs / floor) */
    y: number;
  }>({
    active: false,
    x: 0,
    z: 0,
    yaw: 0,
    pitch: 0.22,
    keys: new Set(),
    isLooking: false,
    lastX: 0,
    lastY: 0,
    name: 'Walkthrough',
    gender: 'MALE',
    phase: 0,
    moving: false,
    y: 0,
    isPlacing: false,
  });
  /** Latest walk collision test from the WebGL scene effect (used when entering Person View). */
  const walkBlockedFnRef = useRef<((wx: number, wz: number) => boolean) | null>(null);
  /** Wall occluders for focus / auto-orbit clear-view camera. */
  const orbitWallsRef = useRef<OrbitWallCollider[]>([]);
  const focusOrbitRef = useRef(false);
  const focusAnimRef = useRef<number | null>(null);
  const autoOrbitRef = useRef<{
    active: boolean;
    target: THREE.Vector3;
    dist: number;
    polar: number;
    azimuth: number;
    speed: number;
    /** Smoothed distance / polar while dodging walls (avoids snap jumps). */
    smoothDist: number;
    smoothPolar: number;
  } | null>(null);
  /** Smoothed camera pos for manual focus-orbit wall avoidance. */
  const focusCamSmoothRef = useRef<THREE.Vector3 | null>(null);
  const [focusOrbit, setFocusOrbit] = useState(false);
  const [walkPerson, setWalkPerson] = useState<{ name: string } | null>(null);
  const [preset, setPreset] = useState<'photo' | 'iso' | 'top' | 'eye'>(editMode ? 'top' : 'photo');
  const [webglError, setWebglError] = useState('');

  if (!savedCameraRef.current) {
    try {
      const raw = localStorage.getItem(camStorageKey);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed.pos && parsed.target) {
          savedCameraRef.current = {
            pos: new THREE.Vector3(parsed.pos.x, parsed.pos.y, parsed.pos.z),
            target: new THREE.Vector3(parsed.target.x, parsed.target.y, parsed.target.z),
          };
        }
      }
    } catch {
      // ignore
    }
  }

  const floorW = toM(layout.width);
  const floorD = toM(layout.height);

  // Update roof visibility & transparency instantly without rebuilding scene
  useEffect(() => {
    const mesh = roofMeshRef.current;
    if (!mesh) return;
    mesh.visible = showRoof;
    const mat = mesh.material;
    if (mat instanceof THREE.MeshStandardMaterial) {
      mat.opacity = roofOpacity;
      mat.depthWrite = roofOpacity >= 0.98;
      mat.needsUpdate = true;
    }
  }, [showRoof, roofOpacity]);

  // Prefer Top View when Edit Mode is enabled (rotation stays available via right-drag)
  useEffect(() => {
    if (editMode) {
      applyCameraPreset('top');
    }
    if (controlsRef.current) {
      controlsRef.current.enableRotate = true;
    }
  }, [editMode]); // eslint-disable-line react-hooks/exhaustive-deps

  const stopAutoOrbit = () => {
    if (autoOrbitRef.current) autoOrbitRef.current.active = false;
  };

  const setDefaultOrbitLimits = (ctrl: OrbitControls) => {
    ctrl.minPolarAngle = 0.08;
    ctrl.maxPolarAngle = Math.PI * 0.49;
    ctrl.mouseButtons = {
      LEFT: THREE.MOUSE.PAN,
      MIDDLE: THREE.MOUSE.DOLLY,
      RIGHT: THREE.MOUSE.ROTATE,
    };
    focusOrbitRef.current = false;
    stopAutoOrbit();
    setFocusOrbit(false);
  };

  /** Inspect mode: auto-orbit + drag around the focused person/asset; tilt stays top→down. */
  const setFocusOrbitLimits = (ctrl: OrbitControls) => {
    ctrl.minPolarAngle = 0.12; // near top-down
    ctrl.maxPolarAngle = Math.PI * 0.42; // angled down, never flat/under
    ctrl.mouseButtons = {
      LEFT: THREE.MOUSE.ROTATE,
      MIDDLE: THREE.MOUSE.DOLLY,
      RIGHT: THREE.MOUSE.PAN,
    };
    focusOrbitRef.current = true;
    setFocusOrbit(true);
  };

  const resolveFocusWorldPoint = (): THREE.Vector3 | null => {
    const pxToWorld = (px: number, py: number) => ({
      x: toM(px) - floorW / 2,
      z: toM(py) - floorD / 2,
    });

    const seatId =
      highlightTarget?.seatId ?? (selected?.kind === 'seat' ? selected.id : null);
    const tableId =
      highlightTarget?.tableId ?? (selected?.kind === 'table' ? selected.id : null);
    const roomId =
      highlightTarget?.roomId ?? (selected?.kind === 'room' ? selected.id : null);

    // Asset selection → resolve via mapped seat/table/room
    if (selected?.kind === 'asset') {
      const asset = assets.find((a) => a.id === selected.id);
      const loc = asset?.mapped_location;
      if (loc?.seat_id) {
        for (const room of layout.rooms) {
          for (const table of room.tables) {
            const seat = table.seats.find((s) => s.id === loc.seat_id);
            if (seat) {
              const p = pxToWorld(table.x + seat.rel_x, table.y + seat.rel_y);
              return new THREE.Vector3(p.x, 1.15, p.z);
            }
          }
        }
      }
      if (loc?.table_id) {
        for (const room of layout.rooms) {
          const table = room.tables.find((t) => t.id === loc.table_id);
          if (table) {
            const p = pxToWorld(table.x + table.width / 2, table.y + table.height / 2);
            return new THREE.Vector3(p.x, 0.9, p.z);
          }
        }
      }
      if (loc?.room_id) {
        const room = layout.rooms.find((r) => r.id === loc.room_id);
        if (room) {
          const p = pxToWorld(room.x + room.width / 2, room.y + room.height / 2);
          return new THREE.Vector3(p.x, 0.6, p.z);
        }
      }
    }

    if (seatId) {
      for (const room of layout.rooms) {
        for (const table of room.tables) {
          const seat = table.seats.find((s) => s.id === seatId);
          if (seat) {
            const p = pxToWorld(table.x + seat.rel_x, table.y + seat.rel_y);
            return new THREE.Vector3(p.x, 1.15, p.z);
          }
        }
      }
    }
    if (tableId) {
      for (const room of layout.rooms) {
        const table = room.tables.find((t) => t.id === tableId);
        if (table) {
          const p = pxToWorld(table.x + table.width / 2, table.y + table.height / 2);
          return new THREE.Vector3(p.x, 0.9, p.z);
        }
      }
    }
    if (roomId) {
      const room = layout.rooms.find((r) => r.id === roomId);
      if (room) {
        const p = pxToWorld(room.x + room.width / 2, room.y + room.height / 2);
        return new THREE.Vector3(p.x, 0.6, p.z);
      }
    }
    return null;
  };

  const focusCameraOnPoint = (target: THREE.Vector3) => {
    const cam = cameraRef.current;
    const ctrl = controlsRef.current;
    if (!cam || !ctrl) return;
    if (walkStateRef.current.active) exitWalkMode();

    if (focusAnimRef.current != null) {
      cancelAnimationFrame(focusAnimRef.current);
      focusAnimRef.current = null;
    }
    stopAutoOrbit();

    setFocusOrbitLimits(ctrl);
    // Disable controls during fly-in + auto-orbit drive (re-enabled when user grabs view)
    ctrl.enabled = false;

    const startPos = cam.position.clone();
    const startTarget = ctrl.target.clone();
    const offset = startPos.clone().sub(startTarget);
    let azimuth = Math.atan2(offset.x, offset.z);
    if (!Number.isFinite(azimuth)) azimuth = Math.PI * 0.25;

    // Perfect inspect framing: look down from above/side, then auto-orbit around subject
    const dist = Math.max(3.8, Math.min(9.5, Math.hypot(floorW, floorD) * 0.09));
    const polar = Math.PI / 3.35; // ~54° from zenith — clear top→down read of person/desk
    const walls = orbitWallsRef.current;
    const clearPose = resolveClearOrbitPose(target, dist, polar, azimuth, walls);
    const endPos = clearPose.pos;
    azimuth = clearPose.azimuth;
    const orbitPolar = clearPose.polar;
    const orbitDist = Math.max(dist * 0.55, clearPose.dist);
    const endTarget = target.clone();

    const duration = 480;
    const t0 = performance.now();
    const ease = (t: number) => 1 - Math.pow(1 - t, 3);

    const step = (now: number) => {
      const u = ease(Math.min(1, (now - t0) / duration));
      cam.position.lerpVectors(startPos, endPos, u);
      ctrl.target.lerpVectors(startTarget, endTarget, u);
      cam.lookAt(ctrl.target);
      if (u < 1) {
        focusAnimRef.current = requestAnimationFrame(step);
      } else {
        focusAnimRef.current = null;
        // Start continuous automatic orbit around the selection (walls avoided each frame)
        autoOrbitRef.current = {
          active: true,
          target: endTarget.clone(),
          dist: orbitDist,
          polar: orbitPolar,
          azimuth,
          speed: 0.45, // rad/s — smooth showcase spin
          smoothDist: orbitDist,
          smoothPolar: orbitPolar,
        };
        focusCamSmoothRef.current = null;
        savedCameraRef.current = { pos: cam.position.clone(), target: ctrl.target.clone() };
        localStorage.setItem(
          camStorageKey,
          JSON.stringify({
            pos: { x: cam.position.x, y: cam.position.y, z: cam.position.z },
            target: { x: ctrl.target.x, y: ctrl.target.y, z: ctrl.target.z },
          }),
        );
      }
    };
    focusAnimRef.current = requestAnimationFrame(step);
    setPreset('iso');
  };

  const applyCameraPreset = (mode: 'photo' | 'iso' | 'top' | 'eye') => {
    if (walkStateRef.current.active) {
      exitWalkMode();
    }
    if (focusAnimRef.current != null) {
      cancelAnimationFrame(focusAnimRef.current);
      focusAnimRef.current = null;
    }
    stopAutoOrbit();
    setPreset(mode);
    const cam = cameraRef.current;
    const ctrl = controlsRef.current;
    if (!cam || !ctrl) return;

    setDefaultOrbitLimits(ctrl);
    ctrl.enabled = true;

    if (mode === 'photo') {
      cam.position.set(-floorW * 0.36, 4.4, floorD * 0.44);
      ctrl.target.set(0, 0.7, -floorD * 0.08);
    } else if (mode === 'iso') {
      cam.position.set(floorW * 0.52, 13, floorD * 0.58);
      ctrl.target.set(0, 0, 0);
    } else if (mode === 'top') {
      cam.position.set(0, 24, 0.01);
      ctrl.target.set(0, 0, 0);
    } else if (mode === 'eye') {
      cam.position.set(-floorW * 0.25, 1.75, floorD * 0.28);
      ctrl.target.set(0, 1.1, -floorD * 0.15);
    }
    ctrl.update();
    savedCameraRef.current = { pos: cam.position.clone(), target: ctrl.target.clone() };
    localStorage.setItem(
      camStorageKey,
      JSON.stringify({
        pos: { x: cam.position.x, y: cam.position.y, z: cam.position.z },
        target: { x: ctrl.target.x, y: ctrl.target.y, z: ctrl.target.z },
      }),
    );
  };

  // Fly camera to search / directory selection and orbit around it
  useEffect(() => {
    if (!focusNonce) return;
    // Wait a frame so floor switch / layout settle can complete
    const id = window.setTimeout(() => {
      const pt = resolveFocusWorldPoint();
      if (pt) focusCameraOnPoint(pt);
    }, 40);
    return () => window.clearTimeout(id);
  }, [focusNonce, layout.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const ensureWalkAvatar = (name: string, gender: 'MALE' | 'FEMALE') => {
    const scene = sceneRef.current;
    if (!scene) return;
    const existing = walkAvatarRef.current;
    if (existing) {
      scene.remove(existing);
      walkAvatarRef.current = null;
    }
    const avatar = buildWalkingPerson(gender, name);
    avatar.position.set(walkStateRef.current.x, 0, walkStateRef.current.z);
    // Model faces +Z; walk forward is −Z at yaw 0
    avatar.rotation.y = walkStateRef.current.yaw + Math.PI;
    scene.add(avatar);
    walkAvatarRef.current = avatar;
  };

  const enterWalkMode = (
    x: number,
    z: number,
    name: string,
    gender: 'MALE' | 'FEMALE' = 'MALE',
  ) => {
    const cam = cameraRef.current;
    const ctrl = controlsRef.current;
    if (!cam || !ctrl) return;
    if (!walkStateRef.current.active) {
      preWalkCamRef.current = {
        pos: cam.position.clone(),
        target: ctrl.target.clone(),
      };
    }
    let clampedX = Math.max(-floorW / 2 + 0.4, Math.min(floorW / 2 - 0.4, x));
    let clampedZ = Math.max(-floorD / 2 + 0.4, Math.min(floorD / 2 - 0.4, z));
    // Nudge spawn out of walls so the first keypress can move
    const blocked = walkBlockedFnRef.current;
    if (blocked?.(clampedX, clampedZ)) {
      let found = false;
      for (let r = 0.5; r <= 8 && !found; r += 0.5) {
        for (let a = 0; a < 16; a++) {
          const ang = (a / 16) * Math.PI * 2;
          const nx = clampedX + Math.cos(ang) * r;
          const nz = clampedZ + Math.sin(ang) * r;
          if (
            nx > -floorW / 2 + 0.4 &&
            nx < floorW / 2 - 0.4 &&
            nz > -floorD / 2 + 0.4 &&
            nz < floorD / 2 - 0.4 &&
            !blocked(nx, nz)
          ) {
            clampedX = nx;
            clampedZ = nz;
            found = true;
            break;
          }
        }
      }
    }
    ctrl.enabled = false;
    walkStateRef.current.active = true;
    walkStateRef.current.x = clampedX;
    walkStateRef.current.z = clampedZ;
    walkStateRef.current.yaw = 0;
    walkStateRef.current.pitch = 0.22;
    walkStateRef.current.keys.clear();
    walkStateRef.current.isLooking = false;
    walkStateRef.current.isPlacing = false;
    walkStateRef.current.name = name;
    walkStateRef.current.gender = gender;
    walkStateRef.current.phase = 0;
    walkStateRef.current.moving = false;
    walkStateRef.current.y = 0;
    ensureWalkAvatar(name, gender);
    // Third-person start pose behind the avatar
    const dist = 3.1;
    cam.position.set(clampedX, 2.1, clampedZ + dist);
    cam.lookAt(clampedX, 1.35, clampedZ);
    setWalkPerson({ name });
    // Focus canvas so WASD / arrows are not eaten by toolbar buttons or sidebars
    requestAnimationFrame(() => {
      const el = mountRef.current;
      if (el) {
        if (document.activeElement instanceof HTMLElement) {
          document.activeElement.blur();
        }
        el.focus({ preventScroll: true });
      }
    });
  };

  const exitWalkMode = () => {
    if (!walkStateRef.current.active) return;
    walkStateRef.current.active = false;
    walkStateRef.current.keys.clear();
    walkStateRef.current.isLooking = false;
    walkStateRef.current.isPlacing = false;
    setWalkPerson(null);
    const avatar = walkAvatarRef.current;
    const scene = sceneRef.current;
    if (avatar && scene) {
      scene.remove(avatar);
      walkAvatarRef.current = null;
    }
    const cam = cameraRef.current;
    const ctrl = controlsRef.current;
    if (cam && ctrl) {
      cam.rotation.set(0, 0, 0);
      if (preWalkCamRef.current) {
        cam.position.copy(preWalkCamRef.current.pos);
        ctrl.target.copy(preWalkCamRef.current.target);
      }
      ctrl.enabled = true;
      ctrl.update();
    }
  };

  const WALK_KEYS = new Set([
    'KeyW',
    'KeyA',
    'KeyS',
    'KeyD',
    'ArrowUp',
    'ArrowDown',
    'ArrowLeft',
    'ArrowRight',
    'ShiftLeft',
    'ShiftRight',
    'KeyQ',
    'KeyE',
  ]);

  useEffect(() => {
    if (!walkPerson) return undefined;
    const isTypingTarget = (t: EventTarget | null) => {
      if (!(t instanceof HTMLElement)) return false;
      const tag = t.tagName;
      return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || t.isContentEditable;
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (!walkStateRef.current.active) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        exitWalkMode();
        return;
      }
      if (!WALK_KEYS.has(e.code) || isTypingTarget(e.target) || isTypingTarget(document.activeElement)) {
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      walkStateRef.current.keys.add(e.code);
      // Keep canvas focused while walking
      if (document.activeElement !== mountRef.current) {
        mountRef.current?.focus({ preventScroll: true });
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      walkStateRef.current.keys.delete(e.code);
    };
    const onBlur = () => {
      walkStateRef.current.keys.clear();
    };
    // Capture phase so arrows aren't stolen by focused buttons / lists
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('keyup', onKeyUp, true);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('keyup', onKeyUp, true);
      window.removeEventListener('blur', onBlur);
      walkStateRef.current.keys.clear();
    };
  }, [walkPerson]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    let renderer: THREE.WebGLRenderer;
    let controls: OrbitControls;
    try {
      const width = Math.max(1, container.clientWidth);
      const height = Math.max(1, container.clientHeight);
      const scene = new THREE.Scene();
      scene.background = new THREE.Color(0xeef2f6);
      sceneRef.current = scene;

      const camera = new THREE.PerspectiveCamera(48, width / height, 0.1, 400);
      if (savedCameraRef.current) {
        camera.position.copy(savedCameraRef.current.pos);
      } else {
        camera.position.set(-floorW * 0.36, 4.4, floorD * 0.44);
      }
      cameraRef.current = camera;

      renderer = new THREE.WebGLRenderer({ antialias: true });
      renderer.setSize(width, height, false);
      renderer.domElement.style.width = '100%';
      renderer.domElement.style.height = '100%';
      renderer.domElement.style.display = 'block';
      renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.domElement.style.display = 'block';
      renderer.domElement.style.width = '100%';
      renderer.domElement.style.height = '100%';
      renderer.domElement.style.touchAction = 'none';
      renderer.shadowMap.enabled = true;
      renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      container.appendChild(renderer.domElement);

      controls = new OrbitControls(camera, renderer.domElement);
      controls.enableDamping = true;
      controls.dampingFactor = 0.08;
      // Screen-space pan so dragging vertically moves the view up/down as expected
      controls.screenSpacePanning = true;
      controls.zoomToCursor = true;
      controls.zoomSpeed = 1.8;
      controls.panSpeed = 1.0;
      controls.mouseButtons = {
        LEFT: THREE.MOUSE.PAN,
        MIDDLE: THREE.MOUSE.DOLLY,
        RIGHT: THREE.MOUSE.ROTATE,
      };
      // Trackpad: 1-finger/drag already via mouseButtons; 2-finger handled in custom wheel below
      controls.touches = {
        ONE: THREE.TOUCH.PAN,
        TWO: THREE.TOUCH.DOLLY_PAN,
      };
      // Always allow orbit — edit mode uses left-drag for object moves when not in focus-orbit
      controls.enableRotate = true;
      setDefaultOrbitLimits(controls);
      if (focusOrbitRef.current) setFocusOrbitLimits(controls);
      controls.minDistance = 0.8;
      controls.maxDistance = Math.max(140, Math.hypot(floorW, floorD) * 2.5);

      // Trackpad: 2-finger scroll = pan, pinch (ctrl/meta) = zoom. Mouse wheel = zoom.
      // Capture-phase so OrbitControls' default "all wheel = zoom" does not fight us.
      const onTrackpadWheel = (ev: WheelEvent) => {
        ev.preventDefault();
        if (walkStateRef.current.active || !controls.enabled) return;

        const isPinch = ev.ctrlKey || ev.metaKey;
        let dx = ev.deltaX;
        let dy = ev.deltaY;
        if (ev.deltaMode === 1) {
          dx *= 16;
          dy *= 16;
        } else if (ev.deltaMode === 2) {
          dx *= renderer.domElement.clientHeight;
          dy *= renderer.domElement.clientHeight;
        }

        // Discrete mouse wheel notches → zoom; smooth trackpad scroll → pan
        const isMouseWheelZoom =
          !isPinch &&
          Math.abs(dx) < 1 &&
          ev.deltaMode === 0 &&
          Math.abs(dy) >= 40 &&
          Math.abs(dy) % 10 === 0;

        if (isPinch || isMouseWheelZoom) {
          ev.stopImmediatePropagation();
          // Trackpad pinch deltas are small; use a higher gain so 2-finger zoom feels snappy.
          const zoomGain = isPinch ? 0.07 : 0.02;
          const scale = Math.pow(0.95, controls.zoomSpeed * Math.abs(dy) * zoomGain);
          if (dy < 0) controls.dollyIn(scale);
          else if (dy > 0) controls.dollyOut(scale);
        } else {
          ev.stopImmediatePropagation();
          controls.pan(dx * controls.panSpeed, dy * controls.panSpeed);
        }
      };
      renderer.domElement.addEventListener('wheel', onTrackpadWheel, { passive: false, capture: true });
      if (savedCameraRef.current) {
        controls.target.copy(savedCameraRef.current.target);
      } else {
        controls.target.set(0, 0.7, -floorD * 0.08);
      }
      controls.update();
      controlsRef.current = controls;

      // Bright Office Daylight Lighting
      const hemiLight = new THREE.HemisphereLight(0xffffff, 0xcbd5e1, 1.15);
      scene.add(hemiLight);

      const dirLight = new THREE.DirectionalLight(0xffffff, 1.1);
      dirLight.position.set(-8, 18, 10);
      dirLight.castShadow = true;
      dirLight.shadow.mapSize.width = 2048;
      dirLight.shadow.mapSize.height = 2048;
      dirLight.shadow.camera.near = 1;
      dirLight.shadow.camera.far = 50;
      dirLight.shadow.camera.left = -20;
      dirLight.shadow.camera.right = 20;
      dirLight.shadow.camera.top = 20;
      dirLight.shadow.camera.bottom = -20;
      scene.add(dirLight);

      const zoneLabels: THREE.Object3D[] = [];

      // Collect stairwell cutouts for STAIR_DOWN props so descending steps are visible through the floor
      const downStairHoles: FloorHole[] = (layout.props ?? [])
        .filter((p) => p.prop_type === 'STAIR_DOWN')
        .map((p) => ({
          x: toM(p.x + p.width / 2) - floorW / 2,
          z: toM(p.y + p.height / 2) - floorD / 2,
          w: Math.max(1.4, toM(p.width)),
          d: Math.max(1.0, toM(p.height)),
          rotY: -(p.rotation * Math.PI) / 180,
        }));

      // Glossy Tiled Office Floor (supports custom floor_color and STAIR_DOWN openings)
      const floorTex = createTiledFloorTexture(layout.floor_color || '#f4f6f9');
      const floorMesh = new THREE.Mesh(
        createPlaneGeometryWithHoles(floorW, floorD, 0, 0, downStairHoles),
        new THREE.MeshStandardMaterial({ map: floorTex, roughness: 0.25, metalness: 0.05 }),
      );
      floorMesh.rotation.x = -Math.PI / 2;
      floorMesh.receiveShadow = true;
      scene.add(floorMesh);

      // No default layout walls — only user-added wall props are rendered.
      const wallH = layout.ceiling_height ?? 3.2;

      // Optional Toggleable Ceiling / Roof Slab with Adjustable Transparency
      const roofMat = new THREE.MeshStandardMaterial({
        color: 0xf1f5f9,
        roughness: 0.9,
        transparent: true,
        opacity: roofOpacity,
        depthWrite: roofOpacity >= 0.98,
        side: THREE.DoubleSide,
      });
      const roofMesh = new THREE.Mesh(new THREE.BoxGeometry(floorW, 0.08, floorD), roofMat);
      roofMesh.position.set(0, wallH + 0.04, 0);
      roofMesh.visible = showRoof;
      scene.add(roofMesh);
      roofMeshRef.current = roofMesh;

      // Shared Screen Textures
      const codeTex = createScreenTexture('code');
      const darkTex = createScreenTexture('dark');
      const alertTex = createScreenTexture('alert');

      // Raycast targets
      const pickables: THREE.Object3D[] = [];
      pickablesRef.current = pickables;
      const registerPickable = (obj: THREE.Object3D, entity: SelectedEntity) => {
        obj.userData.entity = entity;
        pickables.push(obj);
      };

      // Coordinate converter: 2D canvas (0..width, 0..height) -> 3D centered (-floorW/2..floorW/2)
      const pxToWorld = (px: number, py: number) => ({
        x: toM(px) - floorW / 2,
        z: toM(py) - floorD / 2,
      });

      // Bobbing purple focus arrows + blinking focus chairs (collected while building)
      const focusArrows: THREE.Object3D[] = [];
      const focusBlinkMats: Array<THREE.MeshStandardMaterial | THREE.MeshPhysicalMaterial> = [];

      // Render Rooms & Glass Materials (supports per-object & global glass style)
      const patternCache = new globalThis.Map<GlassTextureType, THREE.CanvasTexture | null>();
      const getGlassMaterial = (key: string) => {
        const cfg = resolveGlassStyle(key, glassStyles, globalGlassStyle);
        if (!patternCache.has(cfg.texture)) {
          patternCache.set(cfg.texture, createGlassPatternTexture(cfg.texture));
        }
        const tex = patternCache.get(cfg.texture) ?? null;
        return new THREE.MeshPhysicalMaterial({
          color: cfg.tint,
          transparent: true,
          opacity: cfg.opacity,
          roughness: cfg.texture === 'frosted' ? 0.72 : cfg.texture === 'clear' ? 0.08 : 0.28,
          metalness: 0.08,
          map: tex,
          depthWrite: cfg.opacity >= 0.9,
        });
      };
      const glassMat = getGlassMaterial('global');
      const mullionMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.4, metalness: 0.6 });

      layout.rooms.forEach((room: OfficeRoom) => {
        const rw = toM(room.width);
        const rd = toM(room.height);
        const center = pxToWorld(room.x + room.width / 2, room.y + room.height / 2);

        const isRoomSel = selected?.kind === 'room' && selected.id === room.id;
        const isRoomHi = highlightTarget?.roomId === room.id;
        const isZone = room.wall_style === 'OPEN';

        // Subtle room floor zone pad (invisible zones stay nearly transparent)
        if (!isZone || isRoomSel || isRoomHi) {
          const defaultPadColor =
            room.room_type === 'MEETING' ? '#e0f2fe' : room.room_type === 'SERVER' ? '#e2e8f0' : '#f8fafc';
          const padColor =
            isZone
              ? '#ede9fe'
              : room.color && !['#1e293b', '#0f172a', '#1e1b4b', '#172554'].includes(room.color.toLowerCase())
                ? room.color
                : defaultPadColor;
          const pad = new THREE.Mesh(
            createPlaneGeometryWithHoles(rw - 0.1, rd - 0.1, center.x, center.z, downStairHoles),
            new THREE.MeshStandardMaterial({
              color: padColor,
              roughness: 0.3,
              transparent: isZone,
              opacity: isZone ? 0.22 : 1,
            }),
          );
          pad.rotation.x = -Math.PI / 2;
          pad.position.set(center.x, isZone ? 0.006 : 0.004, center.z);
          pad.receiveShadow = !isZone;
          registerPickable(pad, { kind: 'room', id: room.id });
          scene.add(pad);
        } else {
          // Invisible hit plane so zones stay selectable in 3D
          const hit = new THREE.Mesh(
            new THREE.PlaneGeometry(rw, rd),
            new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false }),
          );
          hit.rotation.x = -Math.PI / 2;
          hit.position.set(center.x, 0.005, center.z);
          registerPickable(hit, { kind: 'room', id: room.id });
          scene.add(hit);
        }

        // Floating name for invisible zones
        if (isZone) {
          const labelCanvas = document.createElement('canvas');
          labelCanvas.width = 512;
          labelCanvas.height = 96;
          const ctx = labelCanvas.getContext('2d');
          if (ctx) {
            ctx.clearRect(0, 0, 512, 96);
            ctx.fillStyle = 'rgba(91, 33, 182, 0.88)';
            const rx = 40;
            const ry = 18;
            const rwL = 432;
            const rhL = 60;
            const rr = 16;
            ctx.beginPath();
            ctx.moveTo(rx + rr, ry);
            ctx.lineTo(rx + rwL - rr, ry);
            ctx.quadraticCurveTo(rx + rwL, ry, rx + rwL, ry + rr);
            ctx.lineTo(rx + rwL, ry + rhL - rr);
            ctx.quadraticCurveTo(rx + rwL, ry + rhL, rx + rwL - rr, ry + rhL);
            ctx.lineTo(rx + rr, ry + rhL);
            ctx.quadraticCurveTo(rx, ry + rhL, rx, ry + rhL - rr);
            ctx.lineTo(rx, ry + rr);
            ctx.quadraticCurveTo(rx, ry, rx + rr, ry);
            ctx.closePath();
            ctx.fill();
            ctx.fillStyle = '#faf5ff';
            ctx.font = 'bold 36px system-ui, sans-serif';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(room.name || 'Zone', 256, 50, 400);
          }
          const labelTex = new THREE.CanvasTexture(labelCanvas);
          labelTex.colorSpace = THREE.SRGBColorSpace;
          const label = new THREE.Sprite(
            new THREE.SpriteMaterial({ map: labelTex, transparent: true, depthWrite: false }),
          );
          label.scale.set(2.4, 0.45, 1);
          label.position.set(center.x, 1.1, center.z - rd / 2 + 0.4);
          label.userData.isZoneLabel = true;
          zoneLabels.push(label);
          scene.add(label);
        }

        // No default room walls — only wall props the user added are rendered.
        if (isRoomSel || isRoomHi) {
          const outline = new THREE.Mesh(
            new THREE.RingGeometry(Math.min(rw, rd) * 0.45, Math.min(rw, rd) * 0.47, 4),
            new THREE.MeshBasicMaterial({
              color: isRoomSel ? (isZone ? 0x7c3aed : 0x2563eb) : 0xd97706,
              side: THREE.DoubleSide,
            }),
          );
          outline.rotation.x = -Math.PI / 2;
          outline.rotation.z = Math.PI / 4;
          outline.position.set(center.x, 0.015, center.z);
          scene.add(outline);
        }

        // Render Tables, Systems & Empty Ergonomic Chairs
        room.tables.forEach((table: OfficeTable, tIdx: number) => {
          const tw = toM(table.width);
          const td = toM(table.height);
          const tCenter = pxToWorld(table.x + table.width / 2, table.y + table.height / 2);

          const isTableSel = selected?.kind === 'table' && selected.id === table.id;
          // Only tint the whole desk when the TABLE itself is the focus — not when a seat/person/asset is selected
          const isTableHi =
            highlightTarget?.tableId === table.id &&
            !highlightTarget?.seatId &&
            selected?.kind !== 'seat' &&
            selected?.kind !== 'asset';

          const tableGroup = new THREE.Group();
          tableGroup.position.set(tCenter.x, 0, tCenter.z);
          tableGroup.rotation.y = (-table.rotation * Math.PI) / 180;
          const isSeatOnly = table.table_type === 'SEAT_ONLY';

          // Matte Desk Surface (skipped for standalone seats — chair only)
          if (!isSeatOnly) {
            const deskColor = isTableSel
              ? 0xdbeafe
              : isTableHi
                ? 0xfef3c7
                : table.color
                  ? new THREE.Color(table.color).getHex()
                  : 0xfcfcfd;
            const deskMat = new THREE.MeshStandardMaterial({
              color: deskColor,
              roughness: 0.45,
              metalness: 0.05,
            });
            const legMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.5, metalness: 0.6 });

            const deskH = 0.74;
            let topMesh: THREE.Mesh;
            if (table.table_type === 'ROUND') {
              topMesh = new THREE.Mesh(new THREE.CylinderGeometry(tw / 2, tw / 2, 0.04, 28), deskMat);
              topMesh.scale.z = td / tw;
            } else {
              topMesh = new THREE.Mesh(new THREE.BoxGeometry(tw, 0.04, td), deskMat);
            }
            topMesh.position.y = deskH;
            topMesh.castShadow = true;
            topMesh.receiveShadow = true;
            registerPickable(topMesh, { kind: 'table', id: table.id });
            tableGroup.add(topMesh);

            if (table.table_type === 'ROUND') {
              // Round table pedestal + 4 legs
              const legX = tw / 2 - 0.14;
              const legZ = td / 2 - 0.14;
              [
                [-legX, -legZ],
                [legX, -legZ],
                [-legX, legZ],
                [legX, legZ],
              ].forEach(([lx, lz]) => {
                const leg = new THREE.Mesh(new THREE.BoxGeometry(0.045, deskH, 0.045), legMat);
                leg.position.set(lx, deskH / 2, lz);
                leg.castShadow = true;
                tableGroup.add(leg);
              });
            } else {
              // Closed both-side end panels (top to bottom)
              const panelMat = new THREE.MeshStandardMaterial({
                color: deskColor,
                roughness: 0.55,
                metalness: 0.05,
              });
              [-tw / 2 + 0.02, tw / 2 - 0.02].forEach((px) => {
                const sidePanel = new THREE.Mesh(new THREE.BoxGeometry(0.04, deskH, Math.max(0.1, td - 0.02)), panelMat);
                sidePanel.position.set(px, deskH / 2, 0);
                sidePanel.castShadow = true;
                sidePanel.receiveShadow = true;
                tableGroup.add(sidePanel);
              });

              // Middle under-table partition (half-height from chair seat height up to desktop; empty underneath)
              const midZ = table.table_type === 'SINGLE' ? td / 2 - 0.02 : 0;
              const seatClearanceH = 0.42;
              const dividerH = Math.max(0.15, deskH - seatClearanceH);
              const midDivider = new THREE.Mesh(
                new THREE.BoxGeometry(Math.max(0.1, tw - 0.06), dividerH, 0.03),
                new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.6 }),
              );
              midDivider.position.set(0, seatClearanceH + dividerH / 2, midZ);
              midDivider.castShadow = true;
              midDivider.receiveShadow = true;
              tableGroup.add(midDivider);
            }

            // Subtle desk seam / divider on DOUBLE desks
            if (table.table_type === 'DOUBLE') {
              const seam = new THREE.Mesh(
                new THREE.BoxGeometry(tw - 0.06, 0.008, 0.015),
                new THREE.MeshStandardMaterial({ color: 0xcbd5e1 }),
              );
              seam.position.y = deskH + 0.022;
              tableGroup.add(seam);
            }
          } else {
            // Invisible pick pad so standalone seats stay selectable in 3D
            const pad = new THREE.Mesh(
              new THREE.CircleGeometry(Math.max(tw, td) * 0.55, 20),
              new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.001, depthWrite: false }),
            );
            pad.rotation.x = -Math.PI / 2;
            pad.position.y = 0.02;
            registerPickable(pad, { kind: 'table', id: table.id });
            tableGroup.add(pad);
          }

          // Seats (Ergonomic Chairs) & Real Assigned/Mapped Assets Only
          table.seats.forEach((seat: OfficeSeat) => {
            const sx = toM(seat.rel_x - table.width / 2);
            const sz = toM(seat.rel_y - table.height / 2);

            const isSeatSel = selected?.kind === 'seat' && selected.id === seat.id;
            const isSeatHi = highlightTarget?.seatId === seat.id;
            // Asset selected that lives on this seat
            const seatAssetSelected =
              selected?.kind === 'asset' &&
              (seat.assets.some((loc) => loc.asset === selected.id) ||
                (seat.current_assignment?.employee != null &&
                  assets.some(
                    (a) =>
                      a.id === selected.id &&
                      a.assigned_to === seat.current_assignment!.employee,
                  )));
            const focusSeat = isSeatSel || isSeatHi || seatAssetSelected;
            const occupied = Boolean(seat.current_assignment);

            // Chair faces the desk center (supports custom seat.color)
            if (layers.seats) {
              const chair = buildErgonomicChair(occupied, isSeatSel || seatAssetSelected, isSeatHi, seat.color);
              if (focusSeat) {
                paintHighlightGlow(chair, isSeatSel || seatAssetSelected ? 0x3b82f6 : 0xf59e0b, 0.45);
                focusBlinkMats.push(...collectGlowMaterials(chair));
              }
              if (layers.employees && seat.current_assignment) {
                const empDetail = seat.current_assignment.employee_detail;
                const gender = inferPersonGender(empDetail.full_name, empDetail.gender);
                const seatedPerson = buildSeatedPerson(
                  gender,
                  empDetail.full_name,
                  focusSeat && !seatAssetSelected,
                );
                // When focusing an asset on this seat, still mark the person softly
                if (seatAssetSelected) {
                  paintHighlightGlow(seatedPerson, 0x38bdf8, 0.2);
                }
                seatedPerson.traverse((child) => {
                  if (child.userData.isFocusArrow) focusArrows.push(child);
                });
                chair.add(seatedPerson);
              } else if (focusSeat) {
                // Empty seat still gets a clear floor marker
                addFocusMarker(chair, 0.02, isSeatSel ? 0x3b82f6 : 0xf59e0b, 0.36);
              }
              chair.position.set(sx, 0, sz);
              chair.rotation.y = (-seat.rotation * Math.PI) / 180;
              registerPickable(chair, { kind: 'seat', id: seat.id });
              tableGroup.add(chair);
            }

            // Place Systems on the desk ONLY for assets mapped to this seat or assigned to the seated employee
            // Standalone seats have no desk surface — skip hardware placement
            if (isSeatOnly) return;

            const deskH = 0.74;
            const deskEdgeZ =
              seat.side === 'TOP'
                ? -td / 2 + 0.24
                : seat.side === 'BOTTOM'
                  ? td / 2 - 0.24
                  : sz;
            const deskEdgeX =
              seat.side === 'LEFT'
                ? -tw / 2 + 0.24
                : seat.side === 'RIGHT'
                  ? tw / 2 - 0.24
                  : sx;

            const seatMappedAssets = seat.assets.map((loc) => ({
              id: loc.asset,
              detail: loc.asset_detail,
            }));
            const empId = seat.current_assignment?.employee;
            const empAssignedAssets = empId
              ? assets
                .filter((a) => a.assigned_to === empId && !seatMappedAssets.some((m) => m.id === a.id))
                .map((a) => ({ id: a.id, detail: a }))
              : [];
            const combinedAssets = layers.assets ? [...seatMappedAssets, ...empAssignedAssets] : [];

            combinedAssets.forEach((item, aIdx) => {
              const isMaint = item.detail.status === 'MAINTENANCE';
              const tex = isMaint ? alertTex : aIdx % 2 === 0 ? codeTex : darkTex;
              const cat = (item.detail.segment_name || '').toUpperCase();
              const isMac = item.detail.name.toLowerCase().includes('mac');
              const isAssetSel = selected?.kind === 'asset' && selected.id === item.id;
              const isAssetHi = focusSeat && !isAssetSel;

              let sysObj: THREE.Group;
              let localDx = 0;
              let localDz = 0;
              let extraRotY = 0;

              if (cat.includes('KEYBOARD')) {
                sysObj = buildKeyboard();
                localDz = -0.12;
              } else if (cat.includes('MOUSE')) {
                sysObj = buildMouse();
                localDx = -0.24;
                localDz = -0.12;
              } else if (cat.includes('MOBILE')) {
                sysObj = buildMobilePhone();
                localDx = 0.25;
                localDz = -0.10;
              } else if (cat.includes('CAMERA')) {
                sysObj = buildCamera();
                localDx = 0.28;
                localDz = 0.04;
              } else if (cat === 'PC') {
                sysObj = buildDesktopPC();
                localDx = -0.44;
                localDz = 0.11;
              } else if (cat.includes('MONITOR')) {
                sysObj = buildMonitor(tex);
                localDz = 0.08;
              } else {
                sysObj = buildLaptop(isMac, tex);
                const hasMonitor = combinedAssets.some((x) =>
                  (x.detail.segment_name || '').toUpperCase().includes('MONITOR'),
                );
                if (hasMonitor) {
                  localDx = 0.44;
                  localDz = -0.02;
                  extraRotY = 0.42;
                } else {
                  localDz = -0.04;
                }
              }

              if (isAssetSel) {
                paintHighlightGlow(sysObj, 0xf59e0b, 0.7);
                addFocusMarker(sysObj, 0.02, 0xf59e0b, 0.28);
              } else if (isAssetHi) {
                paintHighlightGlow(sysObj, 0x38bdf8, 0.25);
              }

              const rotRad = (-seat.rotation * Math.PI) / 180;
              const wx = deskEdgeX + localDx * Math.cos(rotRad) + localDz * Math.sin(rotRad);
              const wz = deskEdgeZ - localDx * Math.sin(rotRad) + localDz * Math.cos(rotRad);
              sysObj.position.set(wx, deskH + 0.022, wz);
              sysObj.rotation.y = rotRad + Math.PI + extraRotY;
              registerPickable(sysObj, { kind: 'asset', id: item.id });
              tableGroup.add(sysObj);
            });
          });

          scene.add(tableGroup);
        });
      });

      // Render Custom Office Props (AC Units, Waste Baskets, Flower Vases, Floor Plants, Partitions, Printers)
      (layout.props ?? []).forEach((prop) => {
        const pPos = pxToWorld(prop.x + prop.width / 2, prop.y + prop.height / 2);
        const pw = toM(prop.width);
        const pd = toM(prop.height);
        const baseY = prop.on_table ? 0.76 : 0;
        let propObj: THREE.Object3D;

        const addGlassWith1mFrames = (
          targetGrp: THREE.Group,
          segW: number,
          localCenter: number,
          yBottom: number,
          glassH: number,
          mat: THREE.Material,
          isTransom = false,
        ) => {
          const glassT = 0.015; // 15mm architectural glass thickness
          const frameT = 0.035;
          const gMesh = new THREE.Mesh(new THREE.BoxGeometry(segW, glassH, glassT), mat);
          gMesh.position.set(localCenter, yBottom + glassH / 2, 0);
          if (isTransom) gMesh.userData.isTransom = true;
          targetGrp.add(gMesh);

          const topFrame = new THREE.Mesh(new THREE.BoxGeometry(segW + 0.02, 0.045, frameT), mullionMat);
          topFrame.position.set(localCenter, yBottom + glassH - 0.0225, 0);
          if (isTransom) topFrame.userData.isTransom = true;
          targetGrp.add(topFrame);

          const botFrame = new THREE.Mesh(new THREE.BoxGeometry(segW + 0.02, 0.045, frameT), mullionMat);
          botFrame.position.set(localCenter, yBottom + 0.0225, 0);
          if (isTransom) botFrame.userData.isTransom = true;
          targetGrp.add(botFrame);

          // Vertical mullions every 1.0m along the segment
          const startX = localCenter - segW / 2;
          const stepCount = Math.max(1, Math.ceil(segW / 1.0));
          for (let i = 0; i <= stepCount; i++) {
            const offset = i === stepCount ? segW : Math.min(segW, i * 1.0);
            const post = new THREE.Mesh(new THREE.BoxGeometry(0.035, glassH, frameT), mullionMat);
            post.position.set(startX + offset, yBottom + glassH / 2, 0);
            if (isTransom) post.userData.isTransom = true;
            targetGrp.add(post);
          }
        };

        if (prop.prop_type === 'AC_UNIT') {
          const acElev = Math.max(0.5, prop.metadata?.elevation ?? 2.45);
          propObj = buildSplitAC(Math.max(0.5, pw), Math.min(0.32, Math.max(0.18, pd)));
          propObj.position.set(pPos.x, acElev, pPos.z);
        } else if (prop.prop_type === 'WASTE_BASKET') {
          propObj = buildWasteBasket();
          propObj.position.set(pPos.x, baseY, pPos.z);
        } else if (prop.prop_type === 'FLOWER_VASE') {
          propObj = buildFlowerVase();
          if (!prop.on_table) {
            propObj.scale.set(1.5, 1.5, 1.5);
          }
          propObj.position.set(pPos.x, baseY, pPos.z);
        } else if (prop.prop_type === 'FLOOR_PLANT') {
          propObj = buildDeskPlant();
          const s = prop.on_table ? 1.15 : 2.1;
          propObj.scale.set(s, prop.on_table ? 1.15 : 2.4, s);
          propObj.position.set(pPos.x, baseY, pPos.z);
        } else if (prop.prop_type === 'ROUTER') {
          propObj = buildRouter();
          propObj.position.set(pPos.x, baseY, pPos.z);
        } else if (prop.prop_type === 'PRINTER') {
          propObj = buildPrinter();
          propObj.position.set(pPos.x, baseY, pPos.z);
        } else if (prop.prop_type === 'STAIR') {
          propObj = buildStaircase(Math.max(1.4, pw), Math.max(1.0, pd), wallH);
          propObj.position.set(pPos.x, 0, pPos.z);
        } else if (prop.prop_type === 'STAIR_DOWN') {
          propObj = buildDownStaircase(Math.max(1.4, pw), Math.max(1.0, pd), wallH);
          propObj.position.set(pPos.x, 0, pPos.z);
        } else if (prop.prop_type === 'WALL_TEXT') {
          const signH = Math.max(0.15, prop.metadata?.font_size ?? 0.45);
          const depth = Math.max(0.02, prop.metadata?.depth ?? 0.08);
          const elev = Math.max(0.1, prop.metadata?.elevation ?? 1.8);
          const signW = Math.max(0.4, pw);
          propObj = buildWallText(
            prop.metadata?.text ?? prop.label ?? 'OFFICE',
            prop.metadata?.font ?? 'sans',
            prop.color || '#0f172a',
            signW,
            signH,
            depth,
          );
          if (selected?.kind === 'prop' && selected.id === prop.id) {
            const topGuide = new THREE.Mesh(
              new THREE.BoxGeometry(signW, 0.03, Math.max(0.12, depth)),
              new THREE.MeshBasicMaterial({ color: 0x2563eb }),
            );
            topGuide.position.y = signH / 2 + 0.02;
            propObj.add(topGuide);
          }
          propObj.position.set(pPos.x, elev, pPos.z);
        } else if (prop.prop_type === 'WALL_LOGO') {
          const signH = Math.max(0.15, prop.metadata?.font_size ?? 0.6);
          const depth = Math.max(0.02, prop.metadata?.depth ?? 0.08);
          const elev = Math.max(0.1, prop.metadata?.elevation ?? 1.8);
          const signW = Math.max(0.3, pw);
          propObj = buildWallLogo(
            prop.metadata?.logo_data,
            prop.color || '#2563eb',
            signW,
            signH,
            depth,
          );
          if (selected?.kind === 'prop' && selected.id === prop.id) {
            const topGuide = new THREE.Mesh(
              new THREE.BoxGeometry(signW, 0.03, Math.max(0.12, depth)),
              new THREE.MeshBasicMaterial({ color: 0x2563eb }),
            );
            topGuide.position.y = signH / 2 + 0.02;
            propObj.add(topGuide);
          }
          propObj.position.set(pPos.x, elev, pPos.z);
        } else if (prop.prop_type === 'VENDING_MACHINE') {
          propObj = buildVendingMachine();
          propObj.position.set(pPos.x, 0, pPos.z);
        } else if (prop.prop_type === 'COFFEE_MACHINE') {
          propObj = buildCoffeeMachine();
          propObj.position.set(pPos.x, baseY, pPos.z);
        } else if (prop.prop_type === 'REFRIGERATOR') {
          propObj = buildRefrigerator();
          propObj.position.set(pPos.x, 0, pPos.z);
        } else if (prop.prop_type === 'WATER_FILTER') {
          propObj = buildWaterFilter();
          propObj.position.set(pPos.x, 0, pPos.z);
        } else if (prop.prop_type === 'CEILING_LIGHT') {
          propObj = buildCeilingLight(
            Math.max(0.3, pw),
            Math.max(0.2, pd),
            prop.metadata?.light_tone === 'warm' ? 'warm' : 'white',
          );
          propObj.position.set(pPos.x, wallH - 0.03, pPos.z);
        } else if (prop.prop_type === 'WINDOW_SINGLE' || prop.prop_type === 'WINDOW_DOUBLE') {
          const hostWall = findHostWallForDoor(prop, layout.props ?? []);
          const hostH =
            hostWall?.prop_type === 'WALL_QUARTER'
              ? wallH * 0.25
              : hostWall?.prop_type === 'WALL_HALF'
                ? wallH * 0.5
                : hostWall?.prop_type === 'WALL_3_4'
                  ? wallH * 0.75
                  : wallH;
          const hostPd = hostWall ? toM(hostWall.height) : Math.max(0.12, pd);
          const sillH = Math.max(0.3, prop.metadata?.sill_height ?? 0.9);
          const glassH = Math.max(0.5, prop.metadata?.window_height ?? 1.2);
          propObj = buildWindow(
            prop.prop_type === 'WINDOW_DOUBLE',
            pw,
            hostH,
            hostPd,
            sillH,
            glassH,
            prop.color && prop.color.toLowerCase() !== '#ffffff' ? prop.color : '#e2e8f0',
            hostWall?.color || '#f8fafc',
            getGlassMaterial(`prop:${prop.id}`),
          );
          propObj.position.set(pPos.x, 0, pPos.z);
        } else if (
          prop.prop_type === 'DOOR_SINGLE_GLASS' ||
          prop.prop_type === 'DOOR_DOUBLE_GLASS' ||
          prop.prop_type === 'DOOR_SINGLE_WOOD' ||
          prop.prop_type === 'DOOR_DOUBLE_WOOD'
        ) {
          const doorH = Math.min(DOOR_LEAF_HEIGHT, wallH * 0.85);
          const doorGlassMat = prop.prop_type.includes('GLASS') ? getGlassMaterial(`prop:${prop.id}`) : undefined;
          const { group: doorGrp, hinges } = buildDoor(
            prop.prop_type.includes('DOUBLE'),
            prop.prop_type.includes('GLASS'),
            pw,
            doorH,
            doorGlassMat,
            prop.metadata?.door_hinge === 'RIGHT' ? 'RIGHT' : 'LEFT',
            prop.metadata?.door_swing === 'OUT' ? 'OUT' : 'IN',
          );
          doorGrp.userData.doorPropId = prop.id;
          const prevDoor = doorStatesRef.current.get(prop.id);
          const initOpen = prevDoor?.open ?? false;
          const initProg = prevDoor?.progress ?? (initOpen ? 1 : 0);
          hinges.forEach((h) => {
            h.pivot.rotation.y = h.openAngle * initProg;
          });
          doorStatesRef.current.set(prop.id, {
            id: prop.id,
            x: pPos.x,
            z: pPos.z,
            open: initOpen,
            autoOpened: prevDoor?.autoOpened ?? false,
            progress: initProg,
            hinges,
          });
          // Fill above the door leaf. Prefer host-wall headers (added on the wall mesh);
          // always add a door-local header too so notches never stay open if host match fails.
          const hostWall = findHostWallForDoor(prop, layout.props ?? []);
          const hostH =
            hostWall?.prop_type === 'WALL_QUARTER'
              ? wallH * 0.25
              : hostWall?.prop_type === 'WALL_HALF'
                ? wallH * 0.5
                : hostWall?.prop_type === 'WALL_3_4' || hostWall?.prop_type === 'WALL_3_4_GLASS'
                  ? wallH * 0.75
                  : wallH;
          const fillTop = Math.max(hostH || 0, wallH);
          const transomH = fillTop - doorH;
          if (transomH > 0.02) {
            const hostPd = hostWall ? toM(hostWall.height) : Math.max(0.12, pd);
            const isGlassHost =
              hostWall?.prop_type === 'GLASS_WALL' || hostWall?.prop_type === 'WALL_3_4_GLASS';
            // Slightly narrower/thinner than wall header so they nest without heavy z-fight
            const fillW = pw + 0.02;
            const fillDepth = isGlassHost ? 0.012 : Math.max(0.08, hostPd * 0.85);
            if (isGlassHost && hostWall) {
              const hostGlassMat = getGlassMaterial(`prop:${hostWall.id}`);
              const tGlass = new THREE.Mesh(new THREE.BoxGeometry(fillW, transomH, fillDepth), hostGlassMat);
              tGlass.position.set(0, doorH + transomH / 2, 0);
              tGlass.userData.isTransom = true;
              doorGrp.add(tGlass);
              const tFrame = new THREE.Mesh(new THREE.BoxGeometry(fillW + 0.02, 0.05, 0.035), mullionMat);
              tFrame.position.set(0, fillTop - 0.025, 0);
              tFrame.userData.isTransom = true;
              doorGrp.add(tFrame);
            } else {
              const tMat = new THREE.MeshStandardMaterial({
                color: hostWall?.color || prop.color || '#f8fafc',
                roughness: 0.8,
              });
              const tSolid = new THREE.Mesh(new THREE.BoxGeometry(fillW, transomH, fillDepth), tMat);
              tSolid.position.set(0, doorH + transomH / 2, 0);
              tSolid.castShadow = true;
              tSolid.receiveShadow = true;
              tSolid.userData.isTransom = true;
              doorGrp.add(tSolid);
            }
          }
          doorGrp.position.set(pPos.x, 0, pPos.z);
          propObj = doorGrp;
        } else if (prop.prop_type === 'GLASS_WALL') {
          const grp = new THREE.Group();
          const glassT = 0.015; // 15mm architectural glass thickness
          const frameT = 0.035;
          const propGlassMat = getGlassMaterial(`prop:${prop.id}`);
          const segs = getWallSegmentsTrimmed(prop, layout.props ?? []);
          segs.forEach((seg) => {
            const segW = toM(seg.length);
            const localCenter = toM(seg.start + seg.length / 2 - prop.width / 2);
            const gMesh = new THREE.Mesh(new THREE.BoxGeometry(segW, wallH, glassT), propGlassMat);
            gMesh.position.set(localCenter, wallH / 2, 0);
            grp.add(gMesh);
            const topFrame = new THREE.Mesh(new THREE.BoxGeometry(segW + 0.02, 0.05, frameT), mullionMat);
            topFrame.position.set(localCenter, wallH - 0.025, 0);
            grp.add(topFrame);
          });
          // Headers above door cutouts (keeps wall continuous above the leaf)
          addDoorHeaderFills(
            grp,
            prop,
            layout.props ?? [],
            wallH,
            glassT,
            new THREE.MeshStandardMaterial({ color: prop.color || '#f8fafc', roughness: 0.8 }),
            propGlassMat,
            mullionMat,
          );
          grp.position.set(pPos.x, 0, pPos.z);
          propObj = grp;
        } else if (prop.prop_type === 'WALL_3_4_GLASS') {
          const grp = new THREE.Group();
          const segs = getWallSegmentsTrimmed(prop, layout.props ?? []);
          const solidH = wallH * 0.75;
          const glassH = wallH - solidH;
          const propGlassMat = getGlassMaterial(`prop:${prop.id}`);
          const sMat = new THREE.MeshStandardMaterial({ color: prop.color || '#f8fafc', roughness: 0.8 });
          segs.forEach((seg) => {
            const segW = toM(seg.length);
            const localCenter = toM(seg.start + seg.length / 2 - prop.width / 2);
            const sMesh = new THREE.Mesh(new THREE.BoxGeometry(segW, solidH, Math.max(0.1, pd)), sMat);
            sMesh.position.set(localCenter, solidH / 2, 0);
            sMesh.castShadow = true;
            sMesh.receiveShadow = true;
            grp.add(sMesh);
            addGlassWith1mFrames(grp, segW, localCenter, solidH, glassH, propGlassMat);
          });
          addDoorHeaderFills(
            grp,
            prop,
            layout.props ?? [],
            wallH,
            Math.max(0.1, pd),
            sMat,
            propGlassMat,
            mullionMat,
          );
          grp.position.set(pPos.x, 0, pPos.z);
          propObj = grp;
        } else if (
          prop.prop_type === 'SOLID_WALL' ||
          prop.prop_type === 'WALL_HALF' ||
          prop.prop_type === 'WALL_QUARTER' ||
          prop.prop_type === 'WALL_3_4'
        ) {
          const grp = new THREE.Group();
          const segs = getWallSegmentsTrimmed(prop, layout.props ?? []);
          const solidWallH =
            prop.prop_type === 'WALL_QUARTER'
              ? wallH * 0.25
              : prop.prop_type === 'WALL_HALF'
                ? wallH * 0.5
                : prop.prop_type === 'WALL_3_4'
                  ? wallH * 0.75
                  : wallH;
          const sMat = new THREE.MeshStandardMaterial({ color: prop.color || '#f8fafc', roughness: 0.8 });
          segs.forEach((seg) => {
            const segW = toM(seg.length);
            const localCenter = toM(seg.start + seg.length / 2 - prop.width / 2);
            const sMesh = new THREE.Mesh(new THREE.BoxGeometry(segW, solidWallH, Math.max(0.1, pd)), sMat);
            sMesh.position.set(localCenter, solidWallH / 2, 0);
            sMesh.castShadow = true;
            sMesh.receiveShadow = true;
            grp.add(sMesh);
          });
          if (prop.prop_type === 'SOLID_WALL' || solidWallH >= wallH - 0.05) {
            addDoorHeaderFills(grp, prop, layout.props ?? [], wallH, Math.max(0.1, pd), sMat);
          }
          grp.position.set(pPos.x, 0, pPos.z);
          propObj = grp;
        } else {
          const grp = new THREE.Group();
          const segs = getWallSegmentsTrimmed(prop, layout.props ?? []);
          const sMat = new THREE.MeshStandardMaterial({ color: prop.color || '#f8fafc', roughness: 0.8 });
          segs.forEach((seg) => {
            const segW = toM(seg.length);
            const localCenter = toM(seg.start + seg.length / 2 - prop.width / 2);
            const sMesh = new THREE.Mesh(new THREE.BoxGeometry(segW, wallH, Math.max(0.1, pd)), sMat);
            sMesh.position.set(localCenter, wallH / 2, 0);
            sMesh.castShadow = true;
            sMesh.receiveShadow = true;
            grp.add(sMesh);
          });
          grp.position.set(pPos.x, 0, pPos.z);
          propObj = grp;
        }

        if (
          prop.color &&
          prop.color.toLowerCase() !== '#ffffff' &&
          prop.prop_type !== 'SOLID_WALL' &&
          prop.prop_type !== 'WALL_HALF' &&
          prop.prop_type !== 'WALL_QUARTER' &&
          prop.prop_type !== 'WALL_3_4' &&
          prop.prop_type !== 'WALL_3_4_GLASS' &&
          prop.prop_type !== 'CEILING_LIGHT' &&
          prop.prop_type !== 'AC_UNIT' &&
          prop.prop_type !== 'VENDING_MACHINE' &&
          prop.prop_type !== 'COFFEE_MACHINE' &&
          prop.prop_type !== 'REFRIGERATOR' &&
          prop.prop_type !== 'WATER_FILTER' &&
          prop.prop_type !== 'WINDOW_SINGLE' &&
          prop.prop_type !== 'WINDOW_DOUBLE'
        ) {
          propObj.traverse((child) => {
            if ((child as THREE.Mesh).isMesh && !child.userData.isTransom && !child.userData.preserveColor) {
              const m = (child as THREE.Mesh).material;
              if (m instanceof THREE.MeshStandardMaterial || m instanceof THREE.MeshPhysicalMaterial) {
                m.color.set(prop.color);
              }
            }
          });
        } else if (
          (prop.prop_type === 'VENDING_MACHINE' ||
            prop.prop_type === 'REFRIGERATOR' ||
            prop.prop_type === 'WATER_FILTER') &&
          prop.color &&
          prop.color.toLowerCase() !== '#ffffff'
        ) {
          // Only recolor cabinet body — keep glass, products, keypad intact
          propObj.traverse((child) => {
            if ((child as THREE.Mesh).isMesh && child.userData.isBody) {
              const m = (child as THREE.Mesh).material;
              if (m instanceof THREE.MeshStandardMaterial) m.color.set(prop.color);
            }
          });
        }

        propObj.rotation.y = (-prop.rotation * Math.PI) / 180;
        registerPickable(propObj, { kind: 'prop', id: prop.id });
        scene.add(propObj);
      });

      // Stack sibling floors with the active floor into a multi-storey building.
      const stackOpts = {
        floorsOnly: stackFloorsOnly,
        alignCorners: alignStackedFloors,
        refFloorW: floorW,
        refFloorD: floorD,
        assets,
        layers,
      };

      if (stackedLayouts.length > 0 || stackFloorsOnly) {
        const useGroundUp = stackGroundUp || stackedLayouts.length > 0;
        const offsets = computeFloorYOffsets(layout, stackedLayouts, useGroundUp);
        const activeY = offsets.get(layout.id) ?? 0;

        // Lift the already-built active floor content to its storey height.
        if (Math.abs(activeY) > 0.001 && !hideActiveFloor && !stackFloorsOnly) {
          const activeRoot = new THREE.Group();
          activeRoot.name = 'active-floor-content';
          const move: THREE.Object3D[] = [];
          scene.children.forEach((child) => {
            if (child instanceof THREE.Light) return;
            if (child === camera) return;
            move.push(child);
          });
          move.forEach((child) => activeRoot.add(child));
          activeRoot.position.y = activeY;
          scene.add(activeRoot);
        }

        // Floors-only: also draw the active plate; otherwise only siblings (active already in scene).
        const stackList = stackFloorsOnly
          ? [...(hideActiveFloor ? [] : [layout]), ...stackedLayouts].filter(
              (f, i, arr) => arr.findIndex((x) => x.id === f.id) === i,
            )
          : stackedLayouts;

        stackList.forEach((other) => {
          const y = offsets.get(other.id) ?? 0;
          const group = buildStackedFloorGroup(other, glassMat, mullionMat, stackOpts);
          group.name = `stacked-floor-${other.id}`;
          group.position.y += y;
          scene.add(group);
        });

        // Reframe so stacked storeys fill the view without exaggerated empty air.
        const totalH = [layout, ...stackedLayouts].reduce((s, f) => s + floorStoryHeight(f), 0);
        const midY = Math.max(1.2, totalH * 0.4);
        camera.position.set(
          -Math.max(floorW * 0.5, 16),
          Math.max(6.5, totalH * 0.7 + 2.5),
          Math.max(floorD * 0.75, 12),
        );
        controls.target.set(0, midY, 0);
        controls.maxDistance = Math.max(160, Math.hypot(floorW, floorD) * 2.8, totalH * 6);
        controls.update();
        setPreset('iso');
      }

      if (hideActiveFloor || stackFloorsOnly) {
        scene.children.forEach((child) => {
          if (
            child instanceof THREE.Light ||
            (typeof child.name === 'string' && child.name.startsWith('stacked-floor-'))
          ) {
            return;
          }
          child.visible = false;
        });
      }

      // Pointer click raycasting + 3D Top-View drag-to-move in Edit Mode
      const floorPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
      const getFloorPoint = (clientX: number, clientY: number) => {
        const rect = renderer.domElement.getBoundingClientRect();
        const mouse = new THREE.Vector2(
          ((clientX - rect.left) / rect.width) * 2 - 1,
          -((clientY - rect.top) / rect.height) * 2 + 1,
        );
        const rc = new THREE.Raycaster();
        rc.setFromCamera(mouse, camera);
        const pt = new THREE.Vector3();
        rc.ray.intersectPlane(floorPlane, pt);
        return pt;
      };

      let downX = 0;
      let downY = 0;
      let isShiftRotating = false;
      let rotLastX = 0;
      let rotLastY = 0;
      let draggingEntity: { kind: 'room' | 'table' | 'prop'; id: number; origX: number; origY: number; startPt: THREE.Vector3 } | null = null;

      const onPointerDown = (e: PointerEvent) => {
        downX = e.clientX;
        downY = e.clientY;
        if (walkStateRef.current.active) {
          // Right-click / middle-click / Alt+left: drag avatar to a new floor spot
          const placeGesture = e.button === 2 || e.button === 1 || (e.button === 0 && e.altKey);
          if (placeGesture) {
            const pt = getFloorPoint(e.clientX, e.clientY);
            if (pt && !isWalkBlocked(pt.x, pt.z)) {
              walkStateRef.current.x = Math.max(-floorW / 2 + 0.4, Math.min(floorW / 2 - 0.4, pt.x));
              walkStateRef.current.z = Math.max(-floorD / 2 + 0.4, Math.min(floorD / 2 - 0.4, pt.z));
              walkStateRef.current.y = getWalkFloorY(walkStateRef.current.x, walkStateRef.current.z);
            }
            walkStateRef.current.isPlacing = true;
            walkStateRef.current.isLooking = false;
          } else {
            walkStateRef.current.isLooking = true;
            walkStateRef.current.isPlacing = false;
          }
          walkStateRef.current.lastX = e.clientX;
          walkStateRef.current.lastY = e.clientY;
          mountRef.current?.focus({ preventScroll: true });
          e.preventDefault();
          e.stopImmediatePropagation();
          return;
        }
        // User grabs the view → stop auto-orbit and hand control back
        if (autoOrbitRef.current?.active) {
          const ao = autoOrbitRef.current;
          ao.active = false;
          const cam = cameraRef.current;
          if (cam) {
            const off = cam.position.clone().sub(ao.target);
            ao.azimuth = Math.atan2(off.x, off.z);
            ao.dist = Math.hypot(off.x, off.z, cam.position.y - ao.target.y);
          }
          controls.enabled = true;
          controls.target.copy(ao.target);
          controls.update();
        }
        if (!editMode && e.button === 0 && e.shiftKey) {
          isShiftRotating = true;
          rotLastX = e.clientX;
          rotLastY = e.clientY;
          controls.enabled = false;
          e.stopImmediatePropagation();
          return;
        }
        if (!editMode) return;

        const rect = renderer.domElement.getBoundingClientRect();
        const mouse = new THREE.Vector2(
          ((e.clientX - rect.left) / rect.width) * 2 - 1,
          -((e.clientY - rect.top) / rect.height) * 2 + 1,
        );
        const rc = new THREE.Raycaster();
        rc.setFromCamera(mouse, camera);
        const hits = rc.intersectObjects(pickables, true);
        if (hits.length > 0) {
          let cur: THREE.Object3D | null = hits[0].object;
          while (cur && !cur.userData.entity) cur = cur.parent;
          const ent = cur?.userData.entity as SelectedEntity | undefined;
          if (ent && (ent.kind === 'table' || ent.kind === 'prop' || ent.kind === 'room')) {
            let origX = 0;
            let origY = 0;
            if (ent.kind === 'room') {
              const r = layout.rooms.find((x) => x.id === ent.id);
              if (r) { origX = r.x; origY = r.y; }
            } else if (ent.kind === 'table') {
              const t = layout.rooms.flatMap((r) => r.tables).find((x) => x.id === ent.id);
              if (t) { origX = t.x; origY = t.y; }
            } else if (ent.kind === 'prop') {
              const p = (layout.props ?? []).find((x) => x.id === ent.id);
              if (p) { origX = p.x; origY = p.y; }
            }
            if (!lockedKeysRef.current[`${ent.kind}:${ent.id}`]) {
              draggingEntity = {
                kind: ent.kind,
                id: ent.id,
                origX,
                origY,
                startPt: getFloorPoint(e.clientX, e.clientY),
              };
              controls.enabled = false;
            }
          }
        }
      };

      const onPointerMove = (e: PointerEvent) => {
        if (walkStateRef.current.active) {
          if (walkStateRef.current.isPlacing) {
            const pt = getFloorPoint(e.clientX, e.clientY);
            if (pt) {
              const nx = Math.max(-floorW / 2 + 0.4, Math.min(floorW / 2 - 0.4, pt.x));
              const nz = Math.max(-floorD / 2 + 0.4, Math.min(floorD / 2 - 0.4, pt.z));
              if (!isWalkBlocked(nx, nz)) {
                walkStateRef.current.x = nx;
                walkStateRef.current.z = nz;
                walkStateRef.current.y = getWalkFloorY(nx, nz);
              }
            }
            walkStateRef.current.lastX = e.clientX;
            walkStateRef.current.lastY = e.clientY;
          } else if (walkStateRef.current.isLooking) {
            const dx = e.clientX - walkStateRef.current.lastX;
            const dy = e.clientY - walkStateRef.current.lastY;
            walkStateRef.current.lastX = e.clientX;
            walkStateRef.current.lastY = e.clientY;
            walkStateRef.current.yaw -= dx * 0.0045;
            walkStateRef.current.pitch = Math.max(0.05, Math.min(1.15, walkStateRef.current.pitch + dy * 0.0045));
          }
          return;
        }
        if (isShiftRotating) {
          const dx = e.clientX - rotLastX;
          const dy = e.clientY - rotLastY;
          rotLastX = e.clientX;
          rotLastY = e.clientY;

          const offset = camera.position.clone().sub(controls.target);
          const spherical = new THREE.Spherical().setFromVector3(offset);
          spherical.theta -= dx * 0.007;
          spherical.phi = Math.max(0.08, Math.min(Math.PI / 2 - 0.04, spherical.phi - dy * 0.007));
          offset.setFromSpherical(spherical);
          camera.position.copy(controls.target).add(offset);
          camera.lookAt(controls.target);
          return;
        }
        if (!draggingEntity) return;
        const curPt = getFloorPoint(e.clientX, e.clientY);
        const dxPx = toPx(curPt.x - draggingEntity.startPt.x);
        const dyPx = toPx(curPt.z - draggingEntity.startPt.z);
        const nx = Math.max(0, snap(draggingEntity.origX + dxPx, snapToGrid));
        const ny = Math.max(0, snap(draggingEntity.origY + dyPx, snapToGrid));

        if (draggingEntity.kind === 'table') {
          onUpdateTable(draggingEntity.id, { x: nx, y: ny });
        } else if (draggingEntity.kind === 'prop') {
          onUpdateProp(draggingEntity.id, { x: nx, y: ny });
        } else if (draggingEntity.kind === 'room') {
          onUpdateRoom(draggingEntity.id, { x: nx, y: ny });
        }
      };

      const onPointerUp = (e: PointerEvent) => {
        if (walkStateRef.current.active) {
          walkStateRef.current.isLooking = false;
          walkStateRef.current.isPlacing = false;
          const dist = Math.hypot(e.clientX - downX, e.clientY - downY);
          if (dist <= 5) {
            const rect = renderer.domElement.getBoundingClientRect();
            const mouse = new THREE.Vector2(
              ((e.clientX - rect.left) / rect.width) * 2 - 1,
              -((e.clientY - rect.top) / rect.height) * 2 + 1,
            );
            const raycaster = new THREE.Raycaster();
            raycaster.setFromCamera(mouse, camera);
            const hits = raycaster.intersectObjects(pickables, true);
            if (hits.length > 0) {
              let cur: THREE.Object3D | null = hits[0].object;
              while (cur && cur.userData.doorPropId == null) {
                cur = cur.parent;
              }
              if (cur && cur.userData.doorPropId != null) {
                const dState = doorStatesRef.current.get(Number(cur.userData.doorPropId));
                if (dState) {
                  dState.open = !dState.open;
                  dState.autoOpened = false;
                }
              }
            }
          }
          return;
        }
        if (isShiftRotating) {
          isShiftRotating = false;
          controls.enabled = true;
          controls.update();
          return;
        }
        const wasDragging = draggingEntity !== null && Math.hypot(e.clientX - downX, e.clientY - downY) > 5;
        draggingEntity = null;
        controls.enabled = true;
        if (wasDragging) return;

        const dist = Math.hypot(e.clientX - downX, e.clientY - downY);
        if (dist > 5) return;

        const rect = renderer.domElement.getBoundingClientRect();
        const mouse = new THREE.Vector2(
          ((e.clientX - rect.left) / rect.width) * 2 - 1,
          -((e.clientY - rect.top) / rect.height) * 2 + 1,
        );
        const raycaster = new THREE.Raycaster();
        raycaster.setFromCamera(mouse, camera);
        const hits = raycaster.intersectObjects(pickables, true);
        if (hits.length > 0) {
          let doorCur: THREE.Object3D | null = hits[0].object;
          while (doorCur && doorCur.userData.doorPropId == null) {
            doorCur = doorCur.parent;
          }
          if (!editMode && doorCur && doorCur.userData.doorPropId != null) {
            const dState = doorStatesRef.current.get(Number(doorCur.userData.doorPropId));
            if (dState) {
              dState.open = !dState.open;
              dState.autoOpened = false;
            }
          }
          let cur: THREE.Object3D | null = hits[0].object;
          while (cur && !cur.userData.entity) {
            cur = cur.parent;
          }
          if (cur?.userData.entity) {
            onSelect(cur.userData.entity as SelectedEntity);
          }
        } else {
          onSelect({ kind: 'floor', id: layout.id });
        }
      };

      const onContextMenu = (e: Event) => {
        if (walkStateRef.current.active) e.preventDefault();
      };
      renderer.domElement.addEventListener('pointerdown', onPointerDown, { capture: true });
      renderer.domElement.addEventListener('pointermove', onPointerMove);
      renderer.domElement.addEventListener('pointerup', onPointerUp);
      renderer.domElement.addEventListener('contextmenu', onContextMenu);

      const onResize = () => {
        if (!container) return;
        const w = Math.max(1, container.clientWidth);
        const h = Math.max(1, container.clientHeight);
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        renderer.setSize(w, h, false);
      };
      window.addEventListener('resize', onResize);
      const resizeObs = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(onResize) : null;
      resizeObs?.observe(container);

      // Build 2D oriented wall colliders for Person Walk Mode (doorways are excluded via getWallSegmentsTrimmed)
      interface WalkCollider {
        cx: number;
        cz: number;
        hw: number;
        hd: number;
        cos: number;
        sin: number;
      }
      interface StairSurface {
        cx: number;
        cz: number;
        hw: number;
        hd: number;
        cos: number;
        sin: number;
        kind: 'UP' | 'DOWN';
        stepCount: number;
        stepW: number;
        stepH: number;
      }
      const wallColliders: WalkCollider[] = [];
      const stairSurfaces: StairSurface[] = [];
      const orbitWalls: OrbitWallCollider[] = [];
      (layout.props ?? []).forEach((p) => {
        if (
          p.prop_type === 'GLASS_WALL' ||
          p.prop_type === 'SOLID_WALL' ||
          p.prop_type === 'WALL_HALF' ||
          p.prop_type === 'WALL_QUARTER' ||
          p.prop_type === 'WALL_3_4' ||
          p.prop_type === 'WALL_3_4_GLASS'
        ) {
          const rot = -(p.rotation * Math.PI) / 180;
          const cos = Math.cos(rot);
          const sin = Math.sin(rot);
          const pCenter = {
            x: toM(p.x + p.width / 2) - floorW / 2,
            z: toM(p.y + p.height / 2) - floorD / 2,
          };
          const topY = solidWallTopY(p.prop_type, wallH);
          const segs = getWallSegmentsTrimmed(p, layout.props ?? []);
          segs.forEach((seg) => {
            const segW = toM(seg.length);
            const localX = toM(seg.start + seg.length / 2 - p.width / 2);
            const cx = pCenter.x + localX * cos;
            const cz = pCenter.z - localX * sin;
            const hw = segW / 2;
            const hd = Math.max(0.08, toM(p.height) / 2);
            wallColliders.push({ cx, cz, hw, hd, cos, sin });
            orbitWalls.push({ cx, cz, hw, hd, cos, sin, topY });
          });
        } else if (p.prop_type === 'STAIR' || p.prop_type === 'STAIR_DOWN') {
          const rot = -(p.rotation * Math.PI) / 180;
          const sw = Math.max(1.4, toM(p.width));
          const sd = Math.max(1.0, toM(p.height));
          const stepCount = STAIR_STEP_COUNT;
          stairSurfaces.push({
            cx: toM(p.x + p.width / 2) - floorW / 2,
            cz: toM(p.y + p.height / 2) - floorD / 2,
            hw: sw / 2,
            hd: sd / 2,
            cos: Math.cos(rot),
            sin: Math.sin(rot),
            kind: p.prop_type === 'STAIR_DOWN' ? 'DOWN' : 'UP',
            stepCount,
            stepW: sw / stepCount,
            stepH: wallH / stepCount,
          });
        }
      });
      orbitWallsRef.current = orbitWalls;

      const getWalkFloorY = (wx: number, wz: number) => {
        let y = 0;
        for (const s of stairSurfaces) {
          const dx = wx - s.cx;
          const dz = wz - s.cz;
          const lx = dx * s.cos - dz * s.sin;
          const lz = dx * s.sin + dz * s.cos;
          if (Math.abs(lx) > s.hw + 0.02 || Math.abs(lz) > s.hd + 0.02) continue;
          const along = lx + s.hw; // 0 at bottom entry → full width at top
          if (along <= 0.01) {
            y = s.kind === 'DOWN' ? 0 : Math.max(y, 0);
            continue;
          }
          const idx = Math.min(s.stepCount - 1, Math.max(0, Math.floor(along / s.stepW)));
          if (s.kind === 'UP') {
            y = Math.max(y, s.stepH * (idx + 1));
          } else {
            // Down stair owns the footprint — return immediately
            return -s.stepH * (idx + 1);
          }
        }
        return y;
      };

      const isWalkBlocked = (wx: number, wz: number) => {
        if (wx < -floorW / 2 + 0.28 || wx > floorW / 2 - 0.28 || wz < -floorD / 2 + 0.28 || wz > floorD / 2 - 0.28) {
          return true;
        }
        // Allow free movement on stair footprints
        for (const s of stairSurfaces) {
          const dx = wx - s.cx;
          const dz = wz - s.cz;
          const lx = dx * s.cos - dz * s.sin;
          const lz = dx * s.sin + dz * s.cos;
          if (Math.abs(lx) <= s.hw + 0.05 && Math.abs(lz) <= s.hd + 0.05) {
            return false;
          }
        }
        const r = 0.2;
        for (const wc of wallColliders) {
          const dx = wx - wc.cx;
          const dz = wz - wc.cz;
          const lx = dx * wc.cos - dz * wc.sin;
          const lz = dx * wc.sin + dz * wc.cos;
          if (Math.abs(lx) < wc.hw + r && Math.abs(lz) < wc.hd + r) {
            return true;
          }
        }
        return false;
      };
      walkBlockedFnRef.current = isWalkBlocked;

      let animId = 0;
      let lastFrameTime = performance.now();
      const animate = (now = performance.now()) => {
        animId = requestAnimationFrame(animate);
        const dt = Math.min(0.05, Math.max(0.001, (now - lastFrameTime) / 1000));
        lastFrameTime = now;

        const ws = walkStateRef.current;
        const autoOrbit = autoOrbitRef.current;
        if (autoOrbit?.active && !ws.active) {
          const { target, dist, polar } = autoOrbit;
          const walls = orbitWallsRef.current;
          // Look ahead so we ease before the wall, not after we hit it
          const lookAz = autoOrbit.azimuth + autoOrbit.speed * 0.4;
          const nowClear = resolveOrbitClearance(target, dist, polar, autoOrbit.azimuth, walls);
          const aheadClear = resolveOrbitClearance(target, dist, polar, lookAz, walls);
          const desiredPolar = Math.min(nowClear.polar, aheadClear.polar);
          const desiredDist = Math.min(nowClear.dist, aheadClear.dist);

          // Soft spring — slower ease keeps wall transitions buttery
          const ease = 1 - Math.exp(-dt * 3.0);
          autoOrbit.smoothDist += (desiredDist - autoOrbit.smoothDist) * ease;
          autoOrbit.smoothPolar += (desiredPolar - autoOrbit.smoothPolar) * ease;

          // Slow spin slightly while lifting over a wall, then resume
          const liftAmount = Math.max(0, polar - autoOrbit.smoothPolar);
          const speedScale = Math.max(0.42, 1 - liftAmount * 2.2);
          autoOrbit.azimuth += autoOrbit.speed * speedScale * dt;

          camera.position.copy(
            orbitIdealPosition(target, autoOrbit.smoothDist, autoOrbit.smoothPolar, autoOrbit.azimuth),
          );
          controls.target.copy(target);
          camera.lookAt(target);
        } else if (ws.active) {
          // Auto-open doors when approaching in Person View, auto-close after passing
          doorStatesRef.current.forEach((door) => {
            const dist = Math.hypot(ws.x - door.x, ws.z - door.z);
            if (dist < 1.65 && !door.open) {
              door.open = true;
              door.autoOpened = true;
            } else if (dist > 2.6 && door.autoOpened) {
              door.open = false;
              door.autoOpened = false;
            }
          });

          const turnSpeed = 2.2 * dt;
          if (ws.keys.has('ArrowLeft') || ws.keys.has('KeyQ')) ws.yaw += turnSpeed;
          if (ws.keys.has('ArrowRight') || ws.keys.has('KeyE')) ws.yaw -= turnSpeed;

          let moveFwd = 0;
          let moveRight = 0;
          if (ws.keys.has('KeyW') || ws.keys.has('ArrowUp')) moveFwd += 1;
          if (ws.keys.has('KeyS') || ws.keys.has('ArrowDown')) moveFwd -= 1;
          if (ws.keys.has('KeyD')) moveRight += 1;
          if (ws.keys.has('KeyA')) moveRight -= 1;

          ws.moving = moveFwd !== 0 || moveRight !== 0;
          if (ws.moving) {
            const len = Math.hypot(moveFwd, moveRight) || 1;
            const sprint = ws.keys.has('ShiftLeft') || ws.keys.has('ShiftRight');
            const speed = (sprint ? 5.5 : 3.4) * dt;
            const nf = moveFwd / len;
            const nr = moveRight / len;
            const sinY = Math.sin(ws.yaw);
            const cosY = Math.cos(ws.yaw);
            // Forward in Three.js camera with yaw is (-sinY, -cosY); right is (cosY, -sinY)
            const vx = (-sinY * nf + cosY * nr) * speed;
            const vz = (-cosY * nf - sinY * nr) * speed;
            const nextX = ws.x + vx;
            const nextZ = ws.z + vz;
            if (!isWalkBlocked(nextX, nextZ)) {
              ws.x = nextX;
              ws.z = nextZ;
            } else {
              // Slide along walls when a diagonal step is blocked
              if (!isWalkBlocked(nextX, ws.z)) ws.x = nextX;
              else if (!isWalkBlocked(ws.x, nextZ)) ws.z = nextZ;
            }
            ws.phase += dt * (sprint ? 11 : 8);
          } else {
            // Ease limbs back to idle
            ws.phase *= Math.max(0, 1 - dt * 4);
          }

          // Spawn avatar if scene rebuilt while walking
          if (!walkAvatarRef.current) {
            const avatar = buildWalkingPerson(ws.gender, ws.name);
            scene.add(avatar);
            walkAvatarRef.current = avatar;
          }
          // Hide purple zone name tags while walking
          for (const zl of zoneLabels) zl.visible = false;

          // Climb / descend stairs — smooth height follow
          const targetY = getWalkFloorY(ws.x, ws.z);
          const heightEase = 1 - Math.exp(-dt * 14);
          ws.y += (targetY - ws.y) * heightEase;

          const avatar = walkAvatarRef.current;
          if (avatar) {
            avatar.position.set(ws.x, ws.y, ws.z);
            avatar.rotation.y = ws.yaw + Math.PI;
            const swing = ws.moving ? Math.sin(ws.phase) * 0.55 : 0;
            const armSwing = ws.moving ? Math.sin(ws.phase) * 0.4 : 0;
            const leftLeg = avatar.userData.leftLeg as THREE.Group | undefined;
            const rightLeg = avatar.userData.rightLeg as THREE.Group | undefined;
            const leftArm = avatar.userData.leftArm as THREE.Group | undefined;
            const rightArm = avatar.userData.rightArm as THREE.Group | undefined;
            const walkBody = avatar.userData.walkBody as THREE.Group | undefined;
            if (leftLeg) leftLeg.rotation.x = swing;
            if (rightLeg) rightLeg.rotation.x = -swing;
            if (leftArm) leftArm.rotation.x = -armSwing;
            if (rightArm) rightArm.rotation.x = armSwing;
            if (walkBody) {
              walkBody.position.y = ws.moving ? Math.abs(Math.sin(ws.phase)) * 0.035 : Math.sin(now * 0.003) * 0.008;
            }
          }

          // Third-person follow camera — orbit behind the animated person
          const pitch = Math.max(0.05, Math.min(1.15, ws.pitch));
          const dist = 2.4 + pitch * 1.6;
          const camH = ws.y + 1.15 + pitch * 1.35;
          const behindX = Math.sin(ws.yaw) * dist;
          const behindZ = Math.cos(ws.yaw) * dist;
          camera.position.set(ws.x + behindX, camH, ws.z + behindZ);
          camera.lookAt(ws.x, ws.y + 1.4, ws.z);
        } else {
          // Restore zone labels when not in Person View
          for (const zl of zoneLabels) zl.visible = true;
          if (!autoOrbit?.active) {
            controls.update();
            // Manual focus orbit: ease away from walls instead of snapping
            if (focusOrbitRef.current && orbitWallsRef.current.length) {
              const cleared = clearViewFromTarget(
                controls.target,
                camera.position.clone(),
                orbitWallsRef.current,
                1.4,
              );
              if (!focusCamSmoothRef.current) {
                focusCamSmoothRef.current = camera.position.clone();
              }
              const ease = 1 - Math.exp(-dt * 3.4);
              focusCamSmoothRef.current.lerp(cleared, ease);
              camera.position.copy(focusCamSmoothRef.current);
              camera.lookAt(controls.target);
            } else {
              focusCamSmoothRef.current = null;
            }
          }
        }

        // Smoothly animate hinged doors (open <-> closed)
        doorStatesRef.current.forEach((door) => {
          const target = door.open ? 1 : 0;
          if (Math.abs(door.progress - target) > 0.002) {
            door.progress += (target - door.progress) * Math.min(1, dt * 8);
            door.hinges.forEach((h) => {
              h.pivot.rotation.y = h.openAngle * door.progress;
            });
          } else if (door.progress !== target) {
            door.progress = target;
            door.hinges.forEach((h) => {
              h.pivot.rotation.y = h.openAngle * target;
            });
          }
        });

        // Bob purple focus arrows above selected people
        for (const arrow of focusArrows) {
          const baseY = typeof arrow.userData.baseY === 'number' ? arrow.userData.baseY : 1.55;
          arrow.position.y = baseY + Math.sin(now * 0.005) * 0.14;
        }

        // Blink focused chair glow (soft pulse so it stays readable)
        if (focusBlinkMats.length) {
          const pulse = 0.2 + (Math.sin(now * 0.009) * 0.5 + 0.5) * 0.95; // ~0.2 → 1.15
          for (const mat of focusBlinkMats) {
            const base =
              typeof mat.userData.blinkBaseIntensity === 'number' ? mat.userData.blinkBaseIntensity : 0.45;
            mat.emissiveIntensity = base * pulse;
          }
        }

        renderer.render(scene, camera);
      };
      animate();

      const saveCam = () => {
        const camSnap = {
          pos: camera.position.clone(),
          target: controls.target.clone(),
        };
        savedCameraRef.current = camSnap;
        localStorage.setItem(
          camStorageKey,
          JSON.stringify({
            pos: { x: camSnap.pos.x, y: camSnap.pos.y, z: camSnap.pos.z },
            target: { x: camSnap.target.x, y: camSnap.target.y, z: camSnap.target.z },
          }),
        );
        onViewportCenterChangeRef.current?.({
          x: Math.round(toPx(camSnap.target.x + floorW / 2)),
          y: Math.round(toPx(camSnap.target.z + floorD / 2)),
        });
      };
      onViewportCenterChangeRef.current?.({
        x: Math.round(toPx(controls.target.x + floorW / 2)),
        y: Math.round(toPx(controls.target.z + floorD / 2)),
      });
      controls.addEventListener('end', saveCam);

      return () => {
        controls.removeEventListener('end', saveCam);
        saveCam();
        cancelAnimationFrame(animId);
        window.removeEventListener('resize', onResize);
        resizeObs?.disconnect();
        renderer.domElement.removeEventListener('wheel', onTrackpadWheel, { capture: true } as EventListenerOptions);
        renderer.domElement.removeEventListener('pointerdown', onPointerDown, { capture: true });
        renderer.domElement.removeEventListener('pointermove', onPointerMove);
        renderer.domElement.removeEventListener('pointerup', onPointerUp);
        renderer.domElement.removeEventListener('contextmenu', onContextMenu);
        if (walkAvatarRef.current) {
          scene.remove(walkAvatarRef.current);
          walkAvatarRef.current = null;
        }
        walkBlockedFnRef.current = null;
        orbitWallsRef.current = [];
        sceneRef.current = null;
        controls.dispose();
        renderer.dispose();
        if (renderer.domElement.parentNode === container) {
          container.removeChild(renderer.domElement);
        }
      };
    } catch (err) {
      setWebglError(err instanceof Error ? err.message : 'Unable to initialize 3D WebGL view.');
      return undefined;
    }
  }, [layout, stackedLayouts, hideActiveFloor, stackFloorsOnly, alignStackedFloors, stackGroundUp, assets, layers.rooms, layers.tables, layers.seats, layers.employees, layers.assets, selected, highlightTarget, floorW, floorD, glassStyles, globalGlassStyle]); // eslint-disable-line react-hooks/exhaustive-deps

  if (webglError) {
    return (
      <div className="flex-1 flex items-center justify-center bg-slate-100 p-6 text-center">
        <div className="max-w-md bg-white border border-slate-200 rounded-xl p-5 shadow-sm">
          <p className="text-sm font-semibold text-slate-900">3D View Unavailable</p>
          <p className="text-xs text-slate-500 mt-1">{webglError}</p>
        </div>
      </div>
    );
  }

  return (
    <div
      data-testid="floor-canvas-3d"
      className={`relative flex-1 min-w-0 min-h-0 bg-slate-100 overflow-hidden select-none ${editMode ? 'ring-2 ring-inset ring-indigo-500/50' : ''}`}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('application/office-person')) {
          e.preventDefault();
          e.dataTransfer.dropEffect = 'copy';
          return;
        }
        if (editMode && e.dataTransfer.types.includes('application/office-palette')) {
          e.preventDefault();
          e.dataTransfer.dropEffect = 'copy';
        }
      }}
      onDrop={(e) => {
        const cam = cameraRef.current;
        const container = mountRef.current;
        if (!cam || !container) return;

        const personRaw = e.dataTransfer.getData('application/office-person');
        if (personRaw) {
          e.preventDefault();
          try {
            const person = JSON.parse(personRaw) as {
              id: number;
              full_name: string;
              gender?: string;
            };
            const rect = container.getBoundingClientRect();
            const mouse = new THREE.Vector2(
              ((e.clientX - rect.left) / rect.width) * 2 - 1,
              -((e.clientY - rect.top) / rect.height) * 2 + 1,
            );
            const rc = new THREE.Raycaster();
            rc.setFromCamera(mouse, cam);

            // Check if dropped onto a chair/seat first (skip while already in Person View relocate)
            if (!walkStateRef.current.active && onDropEmployeeToSeat && pickablesRef.current.length > 0) {
              const hits = rc.intersectObjects(pickablesRef.current, true);
              for (const hit of hits) {
                let cur: THREE.Object3D | null = hit.object;
                while (cur && !cur.userData?.entity) {
                  cur = cur.parent;
                }
                const entity = cur?.userData?.entity as SelectedEntity | undefined;
                if (entity?.kind === 'seat') {
                  onDropEmployeeToSeat(person.id, entity.id);
                  return;
                }
                if (entity) break;
              }
            }

            const pt = new THREE.Vector3();
            rc.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), pt);
            const gender = inferPersonGender(person.full_name || 'Staff', person.gender);
            enterWalkMode(pt.x, pt.z, person.full_name || 'Staff', gender);
          } catch {
            // ignore
          }
          return;
        }

        if (!editMode) return;
        const raw = e.dataTransfer.getData('application/office-palette');
        if (!raw) return;
        e.preventDefault();
        try {
          const item = JSON.parse(raw) as PaletteDragItem;
          const rect = container.getBoundingClientRect();
          const mouse = new THREE.Vector2(
            ((e.clientX - rect.left) / rect.width) * 2 - 1,
            -((e.clientY - rect.top) / rect.height) * 2 + 1,
          );
          const rc = new THREE.Raycaster();
          rc.setFromCamera(mouse, cam);
          const pt = new THREE.Vector3();
          rc.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), pt);
          const dropX = Math.max(0, snap(toPx(pt.x + floorW / 2), snapToGrid));
          const dropY = Math.max(0, snap(toPx(pt.z + floorD / 2), snapToGrid));
          onDropPaletteItem(item, dropX, dropY);
        } catch {
          // ignore
        }
      }}
    >
      <div
        ref={mountRef}
        tabIndex={0}
        className="w-full h-full min-w-0 min-h-0 overflow-hidden outline-none focus:outline-none"
      />

      {/* 3D Mode Badge */}
      <div className="absolute top-3 left-3 right-3 z-20 pointer-events-none flex items-center justify-between gap-2">
        <span
          className={`px-3 py-1 rounded-full text-[11px] font-semibold border shadow-sm truncate max-w-full ${walkPerson
            ? 'bg-emerald-600 text-white border-emerald-700'
            : editMode
              ? 'bg-indigo-600 text-white border-indigo-700'
              : 'bg-white/95 text-slate-700 border-slate-200'
            }`}
        >
          {walkPerson
            ? `PERSON VIEW (${walkPerson.name}) · Animated avatar · Drag look · Right/Alt-drag place · WASD walk · Q/E turn · Shift run · Esc exit`
            : focusOrbit
              ? 'AUTO ORBIT · Circling selection · Click/drag to take control · Scroll zoom · Top↔down tilt locked'
              : editMode
                ? '3D TOP VIEW (EDIT MODE) · Drag objects to move, drag floor to pan, drop from Objects sidebar'
                : '3D OFFICE VIEW · Drag a person onto floor for Person View · Click door to open/close · Right-drag to rotate'}
        </span>
        {walkPerson && (
          <button
            type="button"
            onClick={exitWalkMode}
            className="pointer-events-auto shrink-0 flex items-center gap-1.5 px-3 py-1 rounded-full bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-semibold shadow-md cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" /> Exit Person View
          </button>
        )}
      </div>

      {/* Camera Presets */}
      <div className="absolute bottom-3 right-3 z-20 flex flex-wrap items-center justify-end gap-1 max-w-[calc(100%-1.5rem)] bg-white/95 border border-slate-200 rounded-xl p-1.5 shadow-lg text-xs">
        <button
          type="button"
          onClick={() => {
            if (walkPerson) {
              exitWalkMode();
            } else {
              const tgt = controlsRef.current?.target;
              enterWalkMode(tgt?.x ?? 0, tgt?.z ?? 0, 'Walkthrough');
            }
          }}
          className={`flex items-center gap-1 px-2.5 py-1.5 rounded-lg cursor-pointer font-medium ${walkPerson ? 'bg-emerald-600 text-white' : 'text-slate-700 hover:bg-slate-100'
            }`}
        >
          <Footprints className="w-3.5 h-3.5" /> {walkPerson ? 'Exit Walk' : 'Person View'}
        </button>
        <button
          type="button"
          onClick={() => applyCameraPreset('photo')}
          className={`flex items-center gap-1 px-2.5 py-1.5 rounded-lg cursor-pointer font-medium ${preset === 'photo' ? 'bg-indigo-600 text-white' : 'text-slate-700 hover:bg-slate-100'
            }`}
        >
          <Eye className="w-3.5 h-3.5" /> Room Angle
        </button>
        <button
          type="button"
          onClick={() => applyCameraPreset('iso')}
          className={`flex items-center gap-1 px-2.5 py-1.5 rounded-lg cursor-pointer font-medium ${preset === 'iso' ? 'bg-indigo-600 text-white' : 'text-slate-700 hover:bg-slate-100'
            }`}
        >
          <Compass className="w-3.5 h-3.5" /> Isometric
        </button>
        <button
          type="button"
          onClick={() => applyCameraPreset('top')}
          className={`flex items-center gap-1 px-2.5 py-1.5 rounded-lg cursor-pointer font-medium ${preset === 'top' ? 'bg-indigo-600 text-white' : 'text-slate-700 hover:bg-slate-100'
            }`}
        >
          <ArrowDownToLine className="w-3.5 h-3.5" /> Top
        </button>
        <button
          type="button"
          onClick={() => applyCameraPreset('eye')}
          className={`flex items-center gap-1 px-2.5 py-1.5 rounded-lg cursor-pointer font-medium ${preset === 'eye' ? 'bg-indigo-600 text-white' : 'text-slate-700 hover:bg-slate-100'
            }`}
        >
          <RotateCcw className="w-3.5 h-3.5" /> Eye-Level
        </button>
      </div>
    </div>
  );
});

FloorCanvas3D.displayName = 'FloorCanvas3D';
