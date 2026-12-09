import {
  BoxGeometry,
  Color,
  CylinderGeometry,
  DirectionalLight,
  Group,
  HemisphereLight,
  IcosahedronGeometry,
  InstancedMesh,
  Matrix4,
  MeshBasicMaterial,
  MeshLambertMaterial,
  Object3D,
  type BufferGeometry,
  type Material,
} from 'three';
import type { MapPlace } from '../MapContext';
import type { MapStyleMode } from '../styles';
import type { GroundPoint } from './coordinates';
import { awningAccent, palette } from './palette';
import { fallbackYaw, type ToyTree } from './trees';

type Part = { matrix: Matrix4; color: string };
export type ToyStall = GroundPoint & Pick<MapPlace, 'id' | 'category' | 'open'> & { yaw?: number };

/** All kiosks and trees together use at most four instanced draws. */
export function buildModels(stalls: ToyStall[], trees: ToyTree[], mode: MapStyleMode) {
  const group = new Group();
  const colors = palette(mode);
  const boxes: Part[] = [],
    windows: Part[] = [],
    trunks: Part[] = [],
    canopies: Part[] = [];
  const pose = new Object3D();
  const base = new Object3D();
  function part(
    batch: Part[],
    color: string,
    x: number,
    y: number,
    z: number,
    width: number,
    height: number,
    depth: number,
    pitch = 0,
  ) {
    pose.position.set(x, y, z);
    pose.scale.set(width, height, depth);
    pose.rotation.x = pitch;
    pose.updateMatrix();
    batch.push({ color, matrix: new Matrix4().multiplyMatrices(base.matrix, pose.matrix) });
  }

  for (const stall of stalls) {
    base.position.set(stall.x, 0.05, stall.z);
    base.rotation.y = stall.yaw ?? fallbackYaw(stall.id);
    base.updateMatrix();
    const accent = awningAccent(stall.category);
    // Side piers and a shallow back wall leave a real opening above the sill.
    part(boxes, colors.body, 0, 1.55, -0.35, 5.5, 3.1, 2.8);
    for (const side of [-1, 1]) part(boxes, colors.body, side * 2.6, 1.55, 1.4, 0.3, 3.1, 0.7);
    part(boxes, colors.body, 0, 0.55, 1.4, 5.2, 1.1, 0.7);
    part(boxes, colors.counter, 0, 1.14, 1.55, 5.4, 0.14, 1.0);
    const lit = mode === 'dark' && stall.open;
    part(
      lit ? windows : boxes,
      lit || mode === 'light' ? colors.window : colors.trim,
      0,
      1.98,
      1.06,
      4.94,
      1.5,
      0.06,
    );
    part(boxes, colors.trim, 0, 3.12, 0, 5.76, 0.22, 3.7);
    const stripes = 9,
      stripeWidth = 5.76 / stripes;
    for (let i = 0; i < stripes; i++) {
      const x = (i - (stripes - 1) / 2) * stripeWidth;
      const color = i % 2 === 0 ? accent : colors.stripe;
      part(boxes, color, x, 2.97, 1.78, stripeWidth, 0.12, 1.48, 0.26);
      part(boxes, color, x, 2.69, 2.48, stripeWidth, 0.22, 0.1);
    }
    for (const side of [-1, 1]) part(boxes, accent, side * 1.07, 3.43, 0.32, 0.14, 0.65, 0.16);
    part(boxes, accent, 0, 3.78, 0.32, 2.75, 0.48, 0.24);
    part(boxes, colors.stripe, 0, 3.78, 0.45, 2.43, 0.2, 0.05);
  }

  for (const tree of trees) {
    base.position.set(tree.x, 0, tree.z);
    base.scale.setScalar(tree.size);
    base.rotation.y = tree.x % (2 * Math.PI);
    base.updateMatrix();
    part(trunks, colors.trunk, 0, 0.96, 0, 1, 1.92, 1);
    part(canopies, colors.leaves[tree.shade], 0, 2.82, 0, 1.66, 1.95, 1.66);
  }

  const geometries: BufferGeometry[] = [];
  const materials: Material[] = [];
  const meshes: InstancedMesh[] = [];
  const box = new BoxGeometry();
  const trunk = new CylinderGeometry(0.21, 0.33, 1, 6);
  const canopy = new IcosahedronGeometry(1, 0);
  geometries.push(box, trunk, canopy);
  const matte = new MeshLambertMaterial({ flatShading: true });
  const glow = new MeshBasicMaterial();
  materials.push(matte, glow);
  function batch(parts: Part[], geometry: BufferGeometry, material: Material) {
    if (!parts.length) return;
    const mesh = new InstancedMesh(geometry, material, parts.length);
    parts.forEach((p, i) => {
      mesh.setMatrixAt(i, p.matrix);
      mesh.setColorAt(i, new Color(p.color));
    });
    group.add(mesh);
    meshes.push(mesh);
  }
  batch(boxes, box, matte);
  batch(windows, box, glow);
  batch(trunks, trunk, matte);
  batch(canopies, canopy, matte);

  const night = mode === 'dark';
  group.add(new HemisphereLight(0xfffcf5, 0xc7b9a6, (night ? 0.45 : 0.8) * Math.PI));
  const sun = new DirectionalLight(0xfff5df, (night ? 0.28 : 0.57) * Math.PI);
  sun.position.set(-3, 6, 4);
  group.add(sun);
  return {
    group,
    dispose() {
      meshes.forEach((mesh) => mesh.dispose());
      geometries.forEach((geometry) => geometry.dispose());
      materials.forEach((material) => material.dispose());
      group.clear();
    },
  };
}
