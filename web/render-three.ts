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

export interface RenderBackend {
  mount(canvas: HTMLCanvasElement): void;
  setCamera(pos: V3, yaw: number, pitch: number, fov?: number): void;
  render(renderables: ReadonlyArray<Renderable>): void;
  resize(w: number, h: number): void;
}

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
function createMaterial(key: string, vertexColors: boolean): THREE.Material {
  if (vertexColors && key === 'terrain') {
    // Painted ground: the world ships per-vertex colours, so the base stays white.
    return new THREE.MeshLambertMaterial({ color: 0xffffff, vertexColors: true });
  }
  switch (key) {
    case 'terrain':
      return new THREE.MeshLambertMaterial({ color: 0x5c8a3a });
    case 'water':
      return new THREE.MeshLambertMaterial({
        color: 0x2f6f9f,
        transparent: true,
        opacity: 0.65,
        depthWrite: false,
      });
    default:
      return new THREE.MeshLambertMaterial({ color: 0x9a9a9a });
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

export function createRenderBackend(): RenderBackend {
  let renderer: THREE.WebGLRenderer | null = null;
  let scene: THREE.Scene | null = null;
  let camera: THREE.PerspectiveCamera | null = null;

  const materials = new Map<string, THREE.Material>();
  const entries = new Map<number, MeshEntry>();

  // Calls made before mount() are remembered and applied once the camera exists,
  // so the runtime does not have to care about call order.
  let pendingCamera: { pos: V3; yaw: number; pitch: number; fov: number } | null = null;
  let pendingSize: { w: number; h: number } | null = null;

  function materialFor(key: string, vertexColors: boolean): THREE.Material {
    const cacheKey = vertexColors ? key + ':vc' : key;
    let material = materials.get(cacheKey);
    if (!material) {
      material = createMaterial(key, vertexColors);
      materials.set(cacheKey, material);
    }
    return material;
  }

  function applyResize(w: number, h: number): void {
    if (!renderer || !camera) {
      pendingSize = { w, h };
      return;
    }
    renderer.setSize(w, h, false);
    // A zero-height canvas would make the aspect NaN; keep the last usable one.
    camera.aspect = h > 0 ? w / h : 1;
    camera.updateProjectionMatrix();
  }

  function applyCamera(pos: V3, yaw: number, pitch: number, fov: number): void {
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

      const sun = new THREE.DirectionalLight(0xffffff, 2.5);
      sun.position.set(60, 100, 40);
      world.add(sun);
      world.add(new THREE.AmbientLight(0xffffff, 0.8));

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

    setCamera(pos: V3, yaw: number, pitch: number, fov: number = 60): void {
      applyCamera(pos, yaw, pitch, fov);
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

      renderer.render(scene, camera);
    },

    resize(w: number, h: number): void {
      applyResize(w, h);
    },
  };
}
