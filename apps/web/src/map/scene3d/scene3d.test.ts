// @vitest-environment node
import { CUISINE_KEYS, destination } from '@bitemap/shared';
import maplibregl, { type CustomRenderMethodInput } from 'maplibre-gl';
import { Group, InstancedMesh, Matrix4, MeshBasicMaterial, Vector3, type Scene } from 'three';
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_MAP_CENTER } from '../cameras';
import { localFrame } from './coordinates';
import {
  PITCH_TOY_FULL,
  PITCH_TOY_HIDE,
  ToyTown3DLayer,
  ZOOM_TOY_FULL,
  ZOOM_TOY_HIDE,
  toyTownScaleForPitch,
  toyTownScaleForZoom,
} from './layer';
import { buildModels } from './models';
import { awningAccent, palette } from './palette';
import { fallbackYaw, generateTrees, nearestRoadYaw } from './trees';

const renderer = vi.hoisted(() => ({
  render: vi.fn<(scene: Scene) => void>(),
  resetState: vi.fn(),
  dispose: vi.fn(),
}));
vi.mock('three', async (original) => ({
  ...(await original<typeof import('three')>()),
  WebGLRenderer: vi.fn(
    class {
      render = renderer.render;
      resetState = renderer.resetState;
      dispose = renderer.dispose;
    },
  ),
}));

describe('toy town palette', () => {
  it('assigns each catalog and extended cuisine its awning color', () => {
    const families = [
      ['#E5583B', ['noodles', 'ramen', 'hotpot', 'snack']],
      ['#2D9A82', ['drink', 'coffee', 'dessert']],
      ['#E8A838', ['bento', 'breakfast', 'latenight']],
      ['#3A8D5C', ['curry', 'japanese', 'korean', 'unknown']],
    ] as const;
    const tested = new Set<string>();
    for (const [color, keys] of families)
      for (const key of keys) {
        expect(awningAccent(key)).toBe(color);
        tested.add(key);
      }
    expect(CUISINE_KEYS.every((key) => tested.has(key))).toBe(true);
    expect(palette('dark').window).toBe('#FFB95A');
    expect(palette('light').body).toBe('#FDF6E7');
  });
});

describe('stall orientation', () => {
  const eastWest = { start: { x: -10, z: 0 }, end: { x: 10, z: 0 }, clearance: 9 };
  const northSouth = { start: { x: 0, z: -10 }, end: { x: 0, z: 10 }, clearance: 9 };

  it.each([
    [eastWest, { x: 0, z: -3 }, 0],
    [eastWest, { x: 0, z: 3 }, Math.PI],
    [northSouth, { x: -3, z: 0 }, Math.PI / 2],
    [northSouth, { x: 3, z: 0 }, -Math.PI / 2],
  ] as const)('faces the road from each side', (road, point, expected) => {
    const yaw = nearestRoadYaw(point, [road], 'stall');
    expect(Math.sin(yaw)).toBeCloseTo(Math.sin(expected));
    expect(Math.cos(yaw)).toBeCloseTo(Math.cos(expected));
  });

  it('aims at the nearest endpoint beyond the end of a road', () => {
    const point = { x: 13, z: 3 };
    for (const roads of [
      [northSouth, eastWest],
      [eastWest, northSouth],
    ]) {
      expect(nearestRoadYaw(point, roads, 'stall')).toBeCloseTo((-3 * Math.PI) / 4);
    }
  });

  it('uses a deterministic perpendicular on the centerline', () => {
    const diagonal = { ...eastWest, start: { x: -10, z: -10 }, end: { x: 10, z: 10 } };
    const yaw = (id: string) => nearestRoadYaw({ x: 0, z: 0 }, [diagonal], id);
    expect(Math.sin(yaw('a')) + Math.cos(yaw('a'))).toBeCloseTo(0);
    expect(Math.cos(yaw('a') - yaw('b'))).toBeCloseTo(-1);
    expect(yaw('a')).toBe(yaw('a'));
  });

  it('includes roads at 120 metres and uses the seeded yaw outside coverage', () => {
    const point = { x: 130, z: 0 };
    expect(nearestRoadYaw(point, [eastWest], 'a')).toBeCloseTo(-Math.PI / 2);
    expect(nearestRoadYaw({ ...point, x: 131 }, [eastWest], 'a')).toBe(fallbackYaw('a'));
    expect(nearestRoadYaw(point, [], 'a')).toBe(fallbackYaw('a'));
  });

  it.each([0, 1.2, undefined])('applies yaw %s to the stall window', (yaw) => {
    const stall = { id: 'stall', category: 'ramen', open: true, x: 6, z: -3 };
    const models = buildModels([yaw === undefined ? stall : { ...stall, yaw }], [], 'dark');
    const window = models.group.children.find(
      (mesh): mesh is InstancedMesh =>
        mesh instanceof InstancedMesh && mesh.material instanceof MeshBasicMaterial,
    );
    const matrix = new Matrix4();
    window!.getMatrixAt(0, matrix);
    const expected = yaw ?? fallbackYaw(stall.id);
    const front = new Vector3(0, 0, 1).transformDirection(matrix);
    expect(front.x).toBeCloseTo(Math.sin(expected));
    expect(front.z).toBeCloseTo(Math.cos(expected));
    models.dispose();
  });
});

describe('cluster placement in local metres', () => {
  it('respects bounds, stalls, road ends and other crowns independent of query order', () => {
    const stalls = [
      { x: 10, z: 40 },
      { x: -15, z: 70 },
      { x: 120, z: -55 },
    ];
    const road = { start: { x: -80, z: 0 }, end: { x: 150, z: 0 }, clearance: 12 };
    const trees = generateTrees('campus', 250, stalls, [road]);
    expect(trees).toEqual(generateTrees('campus', 250, [...stalls].reverse(), [road]));
    expect(trees.length).toBeGreaterThanOrEqual(80);
    expect(trees.length).toBeLessThanOrEqual(140);
    for (const [i, tree] of trees.entries()) {
      expect(Math.hypot(tree.x, tree.z)).toBeLessThanOrEqual(250);
      for (const s of stalls)
        expect(Math.hypot(s.x - tree.x, s.z - tree.z)).toBeGreaterThanOrEqual(8);
      const dx = Math.max(-80 - tree.x, tree.x - 150, 0);
      expect(Math.hypot(dx, tree.z)).toBeGreaterThanOrEqual(road.clearance);
      for (const t of trees.slice(0, i))
        expect(Math.hypot(tree.x - t.x, tree.z - t.z)).toBeGreaterThanOrEqual(5);
    }
    expect(generateTrees('tiny', 2, [{ x: 0, z: 0 }], [])).toEqual([]);
  });

  it('round trips local positions through Mercator and preserves metre scale on every heading', () => {
    const frame = localFrame(DEFAULT_MAP_CENTER);
    expect(frame.project(DEFAULT_MAP_CENTER)).toEqual({ x: 0, z: 0 });
    for (let heading = 0; heading < 360; heading += 45) {
      const target = destination(DEFAULT_MAP_CENTER, heading, 100);
      const { x, z } = frame.project(target);
      expect(x).toBeCloseTo(100 * Math.sin((heading * Math.PI) / 180), 1);
      expect(z).toBeCloseTo(-100 * Math.cos((heading * Math.PI) / 180), 1);
      const p = new Vector3(x, 4, z).applyMatrix4(frame.matrix);
      const mercator = maplibregl.MercatorCoordinate.fromLngLat(target, 4);
      expect(p.x).toBeCloseTo(mercator.x, 14);
      expect(p.y).toBeCloseTo(mercator.y, 14);
      expect(p.z).toBeCloseTo(mercator.z, 11);
    }
  });
});

describe('toyTownScaleForZoom', () => {
  it('is 0 at and below the hide zoom and 1 at and above the full zoom', () => {
    expect(ZOOM_TOY_HIDE).toBe(16.1);
    expect(ZOOM_TOY_FULL).toBe(16.9);
    for (const zoom of [0, 13.5, 15.5, 16.0, ZOOM_TOY_HIDE - 0.01, ZOOM_TOY_HIDE]) {
      expect(toyTownScaleForZoom(zoom)).toBe(0);
    }
    for (const zoom of [ZOOM_TOY_FULL, ZOOM_TOY_FULL + 0.01, 17, 18.2, 20]) {
      expect(toyTownScaleForZoom(zoom)).toBe(1);
    }
  });

  it('is a monotonic smoothstep between the hide and full zooms', () => {
    const zooms: number[] = [];
    for (let i = 0; i <= 16; i++)
      zooms.push(ZOOM_TOY_HIDE + (i / 16) * (ZOOM_TOY_FULL - ZOOM_TOY_HIDE));
    const scales = zooms.map((zoom) => toyTownScaleForZoom(zoom));
    expect(scales[0]).toBe(0);
    expect(scales[scales.length - 1]).toBe(1);
    for (const [i, scale] of scales.entries()) {
      expect(scale).toBeGreaterThanOrEqual(0);
      expect(scale).toBeLessThanOrEqual(1);
      if (i > 0) expect(scale).toBeGreaterThan(scales[i - 1]!);
      const mirror = toyTownScaleForZoom(ZOOM_TOY_HIDE + ZOOM_TOY_FULL - zooms[i]!);
      expect(scale + mirror).toBeCloseTo(1);
    }
    const mid = (ZOOM_TOY_HIDE + ZOOM_TOY_FULL) / 2;
    expect(toyTownScaleForZoom(mid)).toBeCloseTo(0.5);
    expect(toyTownScaleForZoom(16.5)).toBeCloseTo(0.5);
  });
});

describe('toyTownScaleForPitch', () => {
  it('is 0 at and below the hide pitch and 1 at and above the full pitch', () => {
    expect(PITCH_TOY_HIDE).toBe(5);
    expect(PITCH_TOY_FULL).toBe(22);
    for (const pitch of [0, 1, 4, PITCH_TOY_HIDE - 0.01, PITCH_TOY_HIDE]) {
      expect(toyTownScaleForPitch(pitch)).toBe(0);
    }
    for (const pitch of [PITCH_TOY_FULL, PITCH_TOY_FULL + 0.01, 30, 50, 72]) {
      expect(toyTownScaleForPitch(pitch)).toBe(1);
    }
  });

  it('is a monotonic smoothstep between the hide and full pitches', () => {
    const pitches: number[] = [];
    for (let i = 0; i <= 16; i++)
      pitches.push(PITCH_TOY_HIDE + (i / 16) * (PITCH_TOY_FULL - PITCH_TOY_HIDE));
    const scales = pitches.map((pitch) => toyTownScaleForPitch(pitch));
    expect(scales[0]).toBe(0);
    expect(scales[scales.length - 1]).toBe(1);
    for (const [i, scale] of scales.entries()) {
      expect(scale).toBeGreaterThanOrEqual(0);
      expect(scale).toBeLessThanOrEqual(1);
      if (i > 0) expect(scale).toBeGreaterThan(scales[i - 1]!);
      const mirror = toyTownScaleForPitch(PITCH_TOY_HIDE + PITCH_TOY_FULL - pitches[i]!);
      expect(scale + mirror).toBeCloseTo(1);
    }
    const mid = (PITCH_TOY_HIDE + PITCH_TOY_FULL) / 2;
    expect(toyTownScaleForPitch(mid)).toBeCloseTo(0.5);
    expect(toyTownScaleForPitch(13.5)).toBeCloseTo(0.5);
  });
});

describe('custom layer', () => {
  it('batches stalls, lights only open night windows, and releases each attachment', () => {
    const triggerRepaint = vi.fn();
    const getZoom = vi.fn(() => 18);
    const map = { triggerRepaint, getZoom, getCanvas: () => ({}) } as unknown as maplibregl.Map;
    const gl = {} as WebGL2RenderingContext;
    const options = {
      defaultProjectionData: { mainMatrix: new Matrix4().elements },
    } as CustomRenderMethodInput;
    const layer = new ToyTown3DLayer();
    const place = {
      ...DEFAULT_MAP_CENTER,
      id: 'a',
      name: 'a',
      category: 'ramen',
      open: true,
      closesAt: null,
      score: 1,
      walkMin: 1,
    };
    layer.setPlaces([place, { ...place, id: 'b', open: false }]);
    layer.setTown({
      id: 't',
      name: 't',
      short: 't',
      slug: 't',
      centerLat: place.lat,
      centerLng: place.lng,
      radiusM: 250,
    });
    layer.onAdd(map, gl);
    const draw = () => layer.render(gl, options);
    const meshes = () => {
      const result: InstancedMesh[] = [];
      renderer.render.mock.lastCall?.[0].traverse((obj) => {
        if (obj instanceof InstancedMesh) result.push(obj as InstancedMesh);
      });
      return result;
    };
    draw();
    expect(meshes()).toHaveLength(3);
    const oldMesh = meshes()[0]!;
    const disposed = vi.spyOn(oldMesh.geometry, 'dispose');
    layer.setStyleMode('dark');
    draw();
    expect(disposed).toHaveBeenCalledOnce();
    expect(meshes()).toHaveLength(4);
    expect(meshes().find((m) => m.material instanceof MeshBasicMaterial)?.count).toBe(1);
    const darkMeshes = meshes();
    triggerRepaint.mockClear();
    draw();
    expect(meshes()[0]).toBe(darkMeshes[0]);
    expect(triggerRepaint).not.toHaveBeenCalled();
    layer.setVisible(false);
    renderer.render.mockClear();
    draw();
    layer.setVisible(true);
    getZoom.mockReturnValue(15.5);
    draw();
    expect(renderer.render).not.toHaveBeenCalled();
    getZoom.mockReturnValue(17);
    layer.setPlaces([]);
    draw();
    expect(meshes()).toHaveLength(2);
    layer.onRemove();
    expect(renderer.dispose).toHaveBeenCalledOnce();
    layer.onAdd(map, gl);
    draw();
    expect(meshes()).toHaveLength(2);
    layer.onRemove();
    expect(renderer.dispose).toHaveBeenCalledTimes(2);
  });

  it('skips rendering in 2D zoom and scales the toy group between zooms', () => {
    const getZoom = vi.fn(() => 15.5);
    const map = {
      triggerRepaint: vi.fn(),
      getZoom,
      getCanvas: () => ({}),
    } as unknown as maplibregl.Map;
    const gl = {} as WebGL2RenderingContext;
    const options = {
      defaultProjectionData: { mainMatrix: new Matrix4().elements },
    } as CustomRenderMethodInput;
    const layer = new ToyTown3DLayer();
    const place = {
      ...DEFAULT_MAP_CENTER,
      id: 'a',
      name: 'a',
      category: 'ramen',
      open: true,
      closesAt: null,
      score: 1,
      walkMin: 1,
    };
    layer.setPlaces([place]);
    layer.setTown({
      id: 't',
      name: 't',
      short: 't',
      slug: 't',
      centerLat: place.lat,
      centerLng: place.lng,
      radiusM: 250,
    });
    layer.onAdd(map, gl);
    renderer.render.mockClear();
    layer.render(gl, options);
    expect(renderer.render).not.toHaveBeenCalled();

    getZoom.mockReturnValue(16.5);
    layer.render(gl, options);
    expect(renderer.render).toHaveBeenCalledOnce();
    const scene = renderer.render.mock.lastCall![0];
    let group: Group | undefined;
    scene.traverse((obj) => {
      if (obj instanceof Group) group = obj;
    });
    expect(group).toBeDefined();
    expect(group!.scale.y).toBeCloseTo(toyTownScaleForZoom(16.5));
    expect(group!.scale.y).toBeCloseTo(0.5);
    expect(group!.scale.x).toBe(1);
    expect(group!.scale.z).toBe(1);

    getZoom.mockReturnValue(17);
    layer.render(gl, options);
    expect(group!.scale.y).toBe(1);

    layer.onRemove();
  });

  it('skips rendering at flat pitch even at high zoom and scales between pitches', () => {
    const getPitch = vi.fn(() => 0);
    const map = {
      triggerRepaint: vi.fn(),
      getZoom: () => 18.2,
      getPitch,
      getCanvas: () => ({}),
    } as unknown as maplibregl.Map;
    const gl = {} as WebGL2RenderingContext;
    const options = {
      defaultProjectionData: { mainMatrix: new Matrix4().elements },
    } as CustomRenderMethodInput;
    const layer = new ToyTown3DLayer();
    const place = {
      ...DEFAULT_MAP_CENTER,
      id: 'a',
      name: 'a',
      category: 'ramen',
      open: true,
      closesAt: null,
      score: 1,
      walkMin: 1,
    };
    layer.setPlaces([place]);
    layer.setTown({
      id: 't',
      name: 't',
      short: 't',
      slug: 't',
      centerLat: place.lat,
      centerLng: place.lng,
      radiusM: 250,
    });
    layer.onAdd(map, gl);
    const group = (): Group => {
      const scene = renderer.render.mock.lastCall![0];
      let found: Group | undefined;
      scene.traverse((obj) => {
        if (obj instanceof Group) found = obj;
      });
      expect(found).toBeDefined();
      return found!;
    };

    // Flat 2D (pitch 0) at zoom 18.2: no render, despite the high zoom.
    renderer.render.mockClear();
    layer.render(gl, options);
    expect(renderer.render).not.toHaveBeenCalled();

    // At the hide pitch the scale is still 0.
    getPitch.mockReturnValue(PITCH_TOY_HIDE);
    layer.render(gl, options);
    expect(renderer.render).not.toHaveBeenCalled();

    // Mid-pitch: smoothstep scale (zoom scale is 1 at 18.2).
    const midPitch = (PITCH_TOY_HIDE + PITCH_TOY_FULL) / 2;
    getPitch.mockReturnValue(midPitch);
    layer.render(gl, options);
    expect(renderer.render).toHaveBeenCalled();
    expect(group().scale.y).toBeCloseTo(toyTownScaleForPitch(midPitch));
    expect(group().scale.y).toBeCloseTo(0.5);

    // Between hide and full the scale rises smoothly.
    getPitch.mockReturnValue(10);
    layer.render(gl, options);
    expect(group().scale.y).toBeCloseTo(toyTownScaleForPitch(10));
    expect(group().scale.y).toBeGreaterThan(0);
    expect(group().scale.y).toBeLessThan(0.5);

    // At and above the full pitch the toy town is at full height.
    getPitch.mockReturnValue(PITCH_TOY_FULL);
    layer.render(gl, options);
    expect(group().scale.y).toBe(1);

    getPitch.mockReturnValue(50);
    layer.render(gl, options);
    expect(renderer.render).toHaveBeenCalled();
    expect(group().scale.y).toBe(1);

    layer.onRemove();
  });
});

describe('custom layer content reuse', () => {
  it('skips rebuild when town and places content is unchanged after a refetch', () => {
    const triggerRepaint = vi.fn();
    const map = {
      triggerRepaint,
      getZoom: () => 18,
      getCanvas: () => ({}),
    } as unknown as maplibregl.Map;
    const gl = {} as WebGL2RenderingContext;
    const options = {
      defaultProjectionData: { mainMatrix: new Matrix4().elements },
    } as CustomRenderMethodInput;
    const layer = new ToyTown3DLayer();
    const place = {
      ...DEFAULT_MAP_CENTER,
      id: 'a',
      name: 'a',
      category: 'ramen',
      open: true,
      closesAt: null,
      score: 1,
      walkMin: 1,
    };
    const second = { ...place, id: 'b', open: false };
    const town = {
      id: 't',
      name: 't',
      short: 't',
      slug: 't',
      centerLat: place.lat,
      centerLng: place.lng,
      radiusM: 250,
    };
    layer.setPlaces([place, second]);
    layer.setTown(town);
    layer.onAdd(map, gl);
    const draw = () => layer.render(gl, options);
    const meshes = () => {
      const result: InstancedMesh[] = [];
      renderer.render.mock.lastCall?.[0].traverse((obj) => {
        if (obj instanceof InstancedMesh) result.push(obj as InstancedMesh);
      });
      return result;
    };
    renderer.render.mockClear();
    draw();
    const built = meshes();
    expect(built).toHaveLength(3);

    // A refetch returns fresh objects with the same model-relevant content
    // (and changed display-only fields): no invalidate, no rebuild.
    triggerRepaint.mockClear();
    layer.setPlaces([
      { ...place, name: 'renamed', score: 99 },
      { ...second, name: 'also renamed' },
    ]);
    layer.setTown({ ...town, name: 'renamed town', short: 'renamed' });
    draw();
    expect(triggerRepaint).not.toHaveBeenCalled();
    expect(meshes()[0]).toBe(built[0]);

    // A model-relevant change (open flips) rebuilds the scene.
    layer.setPlaces([{ ...place, open: false }, second]);
    draw();
    expect(meshes()[0]).not.toBe(built[0]);
    const rebuilt = meshes();

    // A town centre move also rebuilds.
    triggerRepaint.mockClear();
    layer.setTown({ ...town, centerLat: town.centerLat + 0.001 });
    expect(triggerRepaint).toHaveBeenCalledOnce();
    draw();
    expect(meshes()[0]).not.toBe(rebuilt[0]);

    layer.onRemove();
  });

  it('rebuilds when a place moves or leaves the list', () => {
    const triggerRepaint = vi.fn();
    const map = {
      triggerRepaint,
      getZoom: () => 18,
      getCanvas: () => ({}),
    } as unknown as maplibregl.Map;
    const gl = {} as WebGL2RenderingContext;
    const options = {
      defaultProjectionData: { mainMatrix: new Matrix4().elements },
    } as CustomRenderMethodInput;
    const layer = new ToyTown3DLayer();
    const place = {
      ...DEFAULT_MAP_CENTER,
      id: 'a',
      name: 'a',
      category: 'ramen',
      open: true,
      closesAt: null,
      score: 1,
      walkMin: 1,
    };
    layer.setPlaces([place]);
    layer.onAdd(map, gl);
    const draw = () => layer.render(gl, options);
    const firstMesh = () => {
      let found: InstancedMesh | undefined;
      renderer.render.mock.lastCall?.[0].traverse((obj) => {
        if (found === undefined && obj instanceof InstancedMesh) found = obj;
      });
      return found;
    };
    renderer.render.mockClear();
    draw();
    const built = firstMesh()!;
    expect(built).toBeDefined();

    triggerRepaint.mockClear();
    layer.setPlaces([{ ...place }]);
    draw();
    expect(triggerRepaint).not.toHaveBeenCalled();
    expect(firstMesh()).toBe(built);

    layer.setPlaces([{ ...place, lat: place.lat + 0.0005 }]);
    draw();
    expect(firstMesh()).not.toBe(built);
    const moved = firstMesh()!;

    layer.setPlaces([]);
    draw();
    expect(firstMesh()).not.toBe(moved);

    // An engine that never had places sees no rebuild for an empty refetch.
    const empty = new ToyTown3DLayer();
    triggerRepaint.mockClear();
    empty.setPlaces([]);
    expect(triggerRepaint).not.toHaveBeenCalled();

    layer.onRemove();
  });
});
