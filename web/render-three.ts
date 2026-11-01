// THREE render backend: the one place that talks to the GPU. Everything above
// this seam (sim, world provider, runtime) deals in plain GeometryData; here it
// becomes BufferGeometry + Mesh and gets drawn.
//
// This is the ONLY file allowed to import THREE. Pure modules must stay free of
// it so they keep running headless (node --test, dedicated server, sim tests).
//
// Node type-stripping safe: no enum, no parameter properties, no namespace.

import * as THREE from 'three';
import type { GeometryData, Renderable, V3 } from '../contracts/world-provider.ts';
import { Precipitation, type PrecipitationKind } from './precipitation.ts';

/** A plain RGB triple (0..1), as the game palette hands them out. */
export type Rgb = [number, number, number];

export interface RenderBackend {
  mount(canvas: HTMLCanvasElement): void;
  setCamera(pos: V3, yaw: number, pitch: number, fov?: number): void;
  /** Fixed isometric orthographic view (SimCity-2000 style). */
  setIsoCamera(center: V3, zoom: number): void;
  /** A world-space ray through a canvas-local screen pixel. */
  pickRay(screenX: number, screenY: number): { origin: V3; direction: V3 } | null;
  render(renderables: ReadonlyArray<Renderable>): void;
  resize(w: number, h: number): void;
  /** Apply the world's sky for this moment: light level and rain/storm mood. */
  setSky(sky: SkyState): void;
  /**
   * Advance the weather effects. Called by `render`, and exposed so a test or a
   * profiling harness can step them without drawing a frame.
   */
  stepPrecipitation(): void;
  /** How many precipitation particles are currently drawn (0 when dry). */
  drawnPrecipitation(): number;
  /** A cheap fingerprint of the particle buffer, to see that it is really moving. */
  precipitationSample(): string;
  /**
   * Scale the weather's own intensity for the particles (#20). 0 turns them off
   * without touching the weather, the sky's gloom or the sim: this is the
   * quality knob, not a change in the world.
   */
  setParticleScale(scale: number): void;
}

/**
 * What the sky looks like right now, derived from the sim's weather.
 *
 * Note what is *not* here: no tick, no seed, no wind direction. The renderer is
 * told what it looks like, not what the weather is — see ADR 0005.
 */
export interface SkyState {
  /** 0 (night) .. 1 (noon). */
  light: number;
  /** 0 (clear) .. 1 (storm). */
  gloom: number;
  /** True while it rains or storms: darkens the ground and keeps it dark. */
  wet: boolean;
  /** What is falling. Presentation only; the sim does not know this exists. */
  precipitation: PrecipitationKind;
  /** 0..1, how hard it falls. Scales the number of particles drawn. */
  intensity: number;
}

const SKY_CLEAR = new THREE.Color(0x87b6d9);
const SKY_NIGHT = new THREE.Color(0x101a2b);
const SKY_GLOOM = new THREE.Color(0x6d7c8c);

/** A mesh plus the bookkeeping needed to spot changed geometry. */
interface MeshEntry {
  mesh: THREE.Mesh;
  /** The geometry currently uploaded to the GPU. */
  geometry: THREE.BufferGeometry;
  /** The GeometryData object `geometry` was built from (identity compare). */
  source: GeometryData;
  /** Material key the current material was resolved from. */
  materialKey: string;
}

const SKY_COLOR = 0x9ed8ff;

/**
 * Material palette. Small on purpose: the world only hands out keys, the engine
 * decides what they look like. Unknown keys fall back to a neutral grey so a new
 * world never renders invisible.
 */
function createMaterial(key: string, vertexColors: boolean, palette: Record<string, Rgb>): THREE.Material {
  if (vertexColors && key === 'terrain') {
    // Painted ground: the world ships per-vertex colours, so the base stays
    // white. flatShading makes every heightmap cell read as a flat plane (RCT).
    return new THREE.MeshLambertMaterial({ color: 0xffffff, vertexColors: true, flatShading: true });
  }
  switch (key) {
    case 'terrain':
      return new THREE.MeshLambertMaterial({ color: 0x5c8a3a, flatShading: true });
    case 'water':
      return new THREE.MeshLambertMaterial({
        color: 0x2f6f9f,
        transparent: true,
        opacity: 0.65,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
    default: {
      // Everything else is a small body (animal, bush, player): flat and cheap,
      // coloured by the palette key so a new species needs no engine change.
      const rgb = palette[key];
      if (rgb) {
        return new THREE.MeshLambertMaterial({
          color: new THREE.Color(rgb[0], rgb[1], rgb[2]),
          flatShading: true,
        });
      }
      return new THREE.MeshLambertMaterial({ color: 0x9a9a9a });
    }
  }
}

/** Wrap plain typed arrays from the world into a GPU geometry. */
function buildGeometry(data: GeometryData): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(data.positions, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(data.normals, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(data.uvs, 2));
  if (data.colors) geometry.setAttribute('color', new THREE.BufferAttribute(data.colors, 3));
  geometry.setIndex(new THREE.BufferAttribute(data.indices, 1));
  geometry.computeBoundingSphere();
  return geometry;
}

export function createRenderBackend(palette: Record<string, Rgb> = {}): RenderBackend {
  let renderer: THREE.WebGLRenderer | null = null;
  let scene: THREE.Scene | null = null;
  let sunLight: THREE.DirectionalLight | null = null;
  let ambientLight: THREE.AmbientLight | null = null;
  let camera: THREE.PerspectiveCamera | null = null;
  let isoCamera: THREE.OrthographicCamera | null = null;
  let isoActive = false;
  let lastIso: { center: V3; zoom: number } | null = null;
  let lastW = 1;
  let lastH = 1;

  const materials = new Map<string, THREE.Material>();
  const entries = new Map<number, MeshEntry>();

  // Weather effects (ADR 0005): a box of falling points that lives around the
  // camera. It is presentation only — no game rule reads it and nothing about it
  // is saved or sent. The buffer is allocated once and recycled in place.
  const PRECIP_COUNT = 4000;
  const precip = new Precipitation(PRECIP_COUNT, 0x5eed);
  let precipPoints: THREE.Points | null = null;
  let precipGeom: THREE.BufferGeometry | null = null;
  let precipMat: THREE.PointsMaterial | null = null;
  let precipScale = 1;
  let lastPrecipAt = 0;
  /**
   * The last sky handed to setSky, kept so a particle-scale change can be applied
   * without waiting for the weather to change. Without it, turning the rain off
   * would only take effect on the next different sky key - which on a steady
   * drizzle is a while, and looks broken.
   */
  let lastSky: SkyState | null = null;

  // Calls made before mount() are remembered and applied once the camera exists,
  // so the runtime does not have to care about call order.
  let pendingCamera: { pos: V3; yaw: number; pitch: number; fov: number } | null = null;
  let pendingSize: { w: number; h: number } | null = null;

  function materialFor(key: string, vertexColors: boolean): THREE.Material {
    const cacheKey = vertexColors ? key + ':vc' : key;
    let material = materials.get(cacheKey);
    if (!material) {
      material = createMaterial(key, vertexColors, palette);
      materials.set(cacheKey, material);
    }
    return material;
  }

  function applyResize(w: number, h: number): void {
    lastW = w;
    lastH = h;
    if (!renderer || !camera) {
      pendingSize = { w, h };
      return;
    }
    renderer.setSize(w, h, false);
    // A zero-height canvas would make the aspect NaN; keep the last usable one.
    camera.aspect = h > 0 ? w / h : 1;
    camera.updateProjectionMatrix();
    if (lastIso) applyIso(lastIso.center, lastIso.zoom);
  }

  /** Fixed isometric orthographic view: camera at center + (d,d,d), looking in. */
  function applyIso(center: V3, zoom: number): void {
    lastIso = { center, zoom };
    isoActive = true;
    if (!renderer) return;
    if (!isoCamera) isoCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 2000);
    const aspect = lastH > 0 ? lastW / lastH : 1;
    const halfH = zoom;
    const halfW = halfH * aspect;
    isoCamera.left = -halfW;
    isoCamera.right = halfW;
    isoCamera.top = halfH;
    isoCamera.bottom = -halfH;
    const d = 300;
    isoCamera.position.set(center.x + d, center.y + d, center.z + d);
    isoCamera.lookAt(center.x, center.y, center.z);
    isoCamera.updateProjectionMatrix();
  }

  function applyCamera(pos: V3, yaw: number, pitch: number, fov: number): void {
    isoActive = false;
    if (!camera) {
      pendingCamera = { pos, yaw, pitch, fov };
      return;
    }
    camera.position.set(pos.x, pos.y, pos.z);
    camera.rotation.order = 'YXZ';
    camera.rotation.y = yaw;
    camera.rotation.x = pitch;
    if (camera.fov !== fov) {
      camera.fov = fov;
      camera.updateProjectionMatrix();
    }
  }

  return {
    mount(canvas: HTMLCanvasElement): void {
      const webgl = new THREE.WebGLRenderer({ canvas, antialias: true });
      webgl.setPixelRatio(Math.min(window.devicePixelRatio, 2));

      const world = new THREE.Scene();
      world.background = new THREE.Color(SKY_COLOR);

      const cam = new THREE.PerspectiveCamera(60, 1, 0.1, 1000);
      cam.rotation.order = 'YXZ';

      const precipGeometry = new THREE.BufferGeometry();
      precipGeometry.setAttribute('position', new THREE.BufferAttribute(precip.positions, 3));
      precipGeometry.setDrawRange(0, 0);
      const precipMaterial = new THREE.PointsMaterial({
        color: 0xcfe3f2,
        size: 0.09,
        transparent: true,
        opacity: 0.55,
        depthWrite: false,
        sizeAttenuation: true,
      });
      const points = new THREE.Points(precipGeometry, precipMaterial);
      // Drawn after the world and never culled: the box follows the camera, so
      // its bounding sphere is meaningless and frustum culling would blink it.
      points.frustumCulled = false;
      points.renderOrder = 10;
      world.add(points);
      precipPoints = points;
      precipGeom = precipGeometry;
      precipMat = precipMaterial;

      const sun = new THREE.DirectionalLight(0xffffff, 2.5);
      sun.position.set(60, 100, 40);
      world.add(sun);
      sunLight = sun;
      const ambient = new THREE.AmbientLight(0xffffff, 0.8);
      world.add(ambient);
      ambientLight = ambient;

      renderer = webgl;
      scene = world;
      camera = cam;

      if (pendingCamera) {
        const p = pendingCamera;
        pendingCamera = null;
        applyCamera(p.pos, p.yaw, p.pitch, p.fov);
      }
      if (pendingSize) {
        const s = pendingSize;
        pendingSize = null;
        applyResize(s.w, s.h);
      }
    },

    setSky(next: SkyState): void {
      lastSky = next;
      // The particle box follows the weather even before the scene exists: it is
      // pure arithmetic, and the first frame after mount() should already have
      // drops in the right place instead of waiting for a second setSky.
      precip.setKind(next.precipitation, next.intensity * precipScale);
      // Colour and size carry the difference between rain and snow: a flat
      // white speck reads as snow, a bluish narrow one as rain.
      if (precipMat) {
        precipMat.color.set(next.precipitation === 'sneeuw' ? 0xffffff : 0xcfe3f2);
        precipMat.size = next.precipitation === 'sneeuw' ? 0.14 : 0.075;
      }
      if (!scene) return;
      // Night dims everything; a storm both dims and desaturates the sky, so
      // weather is readable from the light alone, without a single texture.
      const brightness = 0.25 + 0.75 * next.light;
      const gloom = 1 - 0.45 * next.gloom;
      if (sunLight) sunLight.intensity = 2.5 * brightness * gloom;
      if (ambientLight) ambientLight.intensity = 0.8 * (0.35 + 0.65 * brightness) * gloom;
      const background = SKY_CLEAR.clone()
        .lerp(SKY_NIGHT, 1 - next.light)
        .lerp(SKY_GLOOM, next.gloom * 0.7);
      scene.background = background;
    },

    setCamera(pos: V3, yaw: number, pitch: number, fov: number = 60): void {
      applyCamera(pos, yaw, pitch, fov);
    },

    setIsoCamera(center: V3, zoom: number): void {
      applyIso(center, zoom);
    },

    pickRay(screenX: number, screenY: number): { origin: V3; direction: V3 } | null {
      const cam = isoActive && isoCamera ? isoCamera : camera;
      if (!cam) return null;
      const ndcX = (screenX / lastW) * 2 - 1;
      const ndcY = -(screenY / lastH) * 2 + 1;
      const near = new THREE.Vector3(ndcX, ndcY, -1).unproject(cam);
      const far = new THREE.Vector3(ndcX, ndcY, 1).unproject(cam);
      const dir = far.sub(near).normalize();
      return { origin: { x: near.x, y: near.y, z: near.z }, direction: { x: dir.x, y: dir.y, z: dir.z } };
    },

    render(renderables: ReadonlyArray<Renderable>): void {
      // Not mounted (yet): nothing to draw and nothing to leak.
      if (!renderer || !scene || !camera) return;

      const alive = new Set<number>();

      for (const renderable of renderables) {
        alive.add(renderable.id);
        const hasColors = !!renderable.geometry.colors;
        const cacheKey = hasColors ? renderable.materialKey + ':vc' : renderable.materialKey;
        let entry = entries.get(renderable.id);

        if (!entry) {
          const geometry = buildGeometry(renderable.geometry);
          const mesh = new THREE.Mesh(geometry, materialFor(renderable.materialKey, hasColors));
          mesh.name = `renderable:${renderable.id}`;
          scene.add(mesh);
          entry = {
            mesh,
            geometry,
            source: renderable.geometry,
            materialKey: cacheKey,
          };
          entries.set(renderable.id, entry);
        } else if (entry.source !== renderable.geometry) {
          // The world builds a fresh GeometryData object when a renderable
          // changes, so identity tells us the GPU copy is stale.
          const geometry = buildGeometry(renderable.geometry);
          entry.geometry.dispose();
          entry.geometry = geometry;
          entry.mesh.geometry = geometry;
          entry.source = renderable.geometry;
        }

        if (entry.materialKey !== cacheKey) {
          entry.mesh.material = materialFor(renderable.materialKey, hasColors);
          entry.materialKey = cacheKey;
        }

        // A matrix means the world positions the mesh itself; otherwise the mesh
        // stays at the origin and keeps its default auto-updated transform.
        const matrix = renderable.matrix;
        if (matrix) {
          entry.mesh.matrix.fromArray(matrix);
          entry.mesh.matrixAutoUpdate = false;
        } else if (!entry.mesh.matrixAutoUpdate) {
          entry.mesh.matrix.identity();
          entry.mesh.matrixAutoUpdate = true;
        }
      }

      // Drop meshes whose id disappeared from the world.
      for (const [id, entry] of entries) {
        if (alive.has(id)) continue;
        scene.remove(entry.mesh);
        entry.geometry.dispose();
        entries.delete(id);
      }

      this.stepPrecipitation();

      renderer.render(scene, isoActive && isoCamera ? isoCamera : camera);
    },

    /**
     * Move the particle box one frame and re-anchor it to the camera.
     *
     * Deliberately driven from render, not from the sim: it must advance with
     * wall-clock frames (so it looks right on any framerate) and must never
     * touch game state. When nothing falls this is one branch.
     */
    drawnPrecipitation(): number {
      if (!precipGeom || !precipMat || !precipMat.visible) return 0;
      return precipGeom.drawRange.count;
    },

    setParticleScale(scale: number): void {
      const clamped = Number.isFinite(scale) ? Math.min(1, Math.max(0, scale)) : 1;
      precipScale = clamped;
      // Re-apply the sky we already have: the weather did not change, only how
      // much of it we are willing to draw.
      if (lastSky) precip.setKind(lastSky.precipitation, lastSky.intensity * precipScale);
    },

    precipitationSample(): string {
      // A few positions is enough to tell "moving" from "frozen" without
      // shipping four thousand floats over the debugging protocol.
      const step = Math.max(3, Math.floor(precip.positions.length / 30) * 3);
      let s = '';
      for (let i = 0; i < precip.positions.length; i += step) s += precip.positions[i].toFixed(2) + ',';
      return s;
    },

    stepPrecipitation(): void {
      if (!precipGeom || !precipPoints || !camera) return;
      const now = performance.now();
      const dt = lastPrecipAt === 0 ? 0 : Math.min(0.1, (now - lastPrecipAt) / 1000);
      lastPrecipAt = now;

      const anchor = isoActive && isoCamera ? isoCamera : camera;
      precip.step(dt, { x: anchor.position.x, y: anchor.position.y, z: anchor.position.z });
      precipPoints.position.set(precip.center.x, precip.center.y, precip.center.z);

      const visible = precip.visible;
      precipGeom.setDrawRange(0, visible);
      if (precipMat) precipMat.visible = visible > 0;
      if (visible > 0) {
        // Only the drawn part of the buffer needs uploading; the rest is stale
        // by design and would cost bandwidth for nothing.
        const attr = precipGeom.getAttribute('position') as THREE.BufferAttribute;
        attr.needsUpdate = true;
      }
    },

    resize(w: number, h: number): void {
      applyResize(w, h);
    },
  };
}
