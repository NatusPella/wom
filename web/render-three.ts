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
import { noiseTexture, wantsTexture } from '../engine/texture.ts';
import { Precipitation, type PrecipitationKind } from './precipitation.ts';
import {
  FIRE_LIGHT_COLOUR,
  FIRE_LIGHT_DISTANCE,
  FIRE_LIGHT_INTENSITY,
  MAX_FIRE_LIGHTS,
  fireFlicker,
  fireLightFor,
  fireLightVisibility,
  planFireLights,
  type FireLightSource,
} from './fire-light.ts';
import { groundLook } from './wet-ground.ts';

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
  /** How wet the ground is, 0 (dry) .. 1 (soaked); see #16. */
  setWetness(wetness: number): void;
  /**
   * Where the burning fires stand, in metres, with their remaining burn time
   * (#30). Presentation only: the fires themselves are world state, and the
   * renderer derives lamps from them without sending anything back.
   */
  setFires(fires: ReadonlyArray<FireLightSource>): void;
  /** How many fires currently have a lamp. For a check, not for gameplay. */
  litFireLights(): number;
  /**
   * The brightness of the strongest fire lamp right now, 0 when none burns. The
   * flicker is the only thing this can prove from outside, so it has to be
   * readable without a screenshot.
   */
  fireLightBrightness(): number;
  /**
   * How many fire lamps the renderer actually lights with. Three skips invisible
   * lights when it builds its light list, and the shader variant depends on that
   * count, so this must stay at MAX_FIRE_LIGHTS for the pool to be free: hiding
   * a lamp to "switch it off" forces the recompile the pool exists to avoid.
   */
  fireLampCount(): number;
  /** Hoeveel procedurele textures de renderer heeft gemaakt (#76). */
  textureCount(): number;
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
  /** 0 (dry) .. 1 (soaked). The ground darkens and gets a highlight with it. */
  wetness: number;
  /** What is falling. Presentation only; the sim does not know this exists. */
  precipitation: PrecipitationKind;
  /** 0..1, how hard it falls. Scales the number of particles drawn. */
  intensity: number;
  /**
   * Background colour of this moment, weather included, as [r, g, b] in 0..1.
   * The world computes it from `(seed, tick)`; the renderer only copies it, so
   * it never has to know what a season or a rain cloud is (ADR 0005).
   */
  sky: Rgb;
  /** Unit vector towards the sun; the world derives it from the hour. */
  sunDirection: V3;
  /** Colour of the sunlight at this hour, [r, g, b] in 0..1. */
  sunColour: Rgb;
  /**
   * 0..1, how strong the sun lamp is. The world says it, including that it
   * reaches zero by night: the direction turns from west to east there, and a
   * lamp still on would show that turn as a snap.
   */
  sunStrength: number;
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
 *
 * Terrain is Phong rather than Lambert so wetness can do something: shininess 0
 * and a black specular are pixel-identical to Lambert, so a dry world looks
 * exactly as it did before (#16).
 */
function createMaterial(key: string, vertexColors: boolean, palette: Record<string, Rgb>): THREE.Material {
  if (vertexColors && key === 'terrain') {
    // Painted ground: the world ships per-vertex colours, so the base stays
    // white. flatShading makes every heightmap cell read as a flat plane (RCT).
    return new THREE.MeshPhongMaterial({
      color: 0xffffff,
      vertexColors: true,
      flatShading: true,
      shininess: 0,
      specular: 0x000000,
    });
  }
  switch (key) {
    case 'terrain':
      return new THREE.MeshPhongMaterial({
        color: 0x5c8a3a, flatShading: true, shininess: 0, specular: 0x000000,
      });
    case 'water':
      return new THREE.MeshLambertMaterial({
        color: 0x2f6f9f,
        transparent: true,
        opacity: 0.65,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
    case 'fire': {
      // A fire is the only thing that glows: without emissive it is an orange
      // box that turns black at night, which is exactly when a fire matters
      // (#28). Lambert keeps it cheap and flat like the rest of the bodies.
      const rgb = palette.fire;
      return new THREE.MeshLambertMaterial({
        color: new THREE.Color(rgb[0], rgb[1], rgb[2]),
        emissive: new THREE.Color(0.85, 0.35, 0.08),
        flatShading: true,
      });
    }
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
  // Procedurele textures (#76), één per material key, lui gemaakt.
  const textures = new Map<string, THREE.DataTexture>();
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
  /** Whether the shadow map is on; decided once, from the renderer's GPU name. */
  let shadowsEnabled = false;
  /**
   * Fires that cast light (#30), in a pool that is reused. A new PointLight per
   * frame would leak one object per frame and force a shader recompile whenever
   * the count changes, so lamps are created once and parked at intensity 0.
   */
  const fireLamps: THREE.PointLight[] = [];
  /** The fires as last heard from the world, already in metres. */
  let fireSources: FireLightSource[] = [];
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

  function textureFor(key: string): THREE.DataTexture {
    let texture = textures.get(key);
    if (!texture) {
      const noise = noiseTexture(key);
      // Een eigen ArrayBuffer, zodat het type klopt met wat THREE verwacht.
      const data = new Uint8Array(noise.data.length);
      data.set(noise.data);
      texture = new THREE.DataTexture(data, noise.size, noise.size, THREE.RGBAFormat);
      texture.wrapS = THREE.RepeatWrapping;
      texture.wrapT = THREE.RepeatWrapping;
      texture.magFilter = THREE.NearestFilter;
      texture.minFilter = THREE.LinearFilter;
      texture.needsUpdate = true;
      textures.set(key, texture);
    }
    return texture;
  }

  function materialFor(key: string, vertexColors: boolean): THREE.Material {
    const cacheKey = vertexColors ? key + ':vc' : key;
    let material = materials.get(cacheKey);
    if (!material) {
      material = createMaterial(key, vertexColors, palette);
      // #76: een korrel op alles wat klein en dichtbij is; het terrein houdt zijn
      // vertexkleuren en de lucht heeft geen textuur nodig.
      // Ook met vertexkleuren: de grijze korrel vermenigvuldigt met de kleur, dus
      // een blok of dier krijgt textuur zonder zijn paletkleur te verliezen.
      if (wantsTexture(key)) {
        const lambert = material as THREE.MeshLambertMaterial;
        lambert.map = textureFor(key);
        lambert.needsUpdate = true;
      }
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

  /**
   * Place the fire lamps and set their brightness (#30).
   *
   * The plan (which fires, nearest first) comes from `fire-light.ts`, so the
   * choice is the same on every client and testable without a GPU. Aiming the
   * plan at the *camera* rather than a fixed point keeps the six lamps with the
   * player in a world of ninety-six metres.
   */
  function applyFireLamps(): void {
    const anchor = isoActive && isoCamera ? isoCamera : camera;
    const chosen = planFireLights(fireSources, anchor ? anchor.position : { x: 0, y: 0, z: 0 });
    const daylight = lastSky ? lastSky.light : 0;
    const visibility = fireLightVisibility(daylight);
    const flicker = fireFlicker(performance.now() / 1000);
    for (let i = 0; i < fireLamps.length; i++) {
      const lamp = fireLamps[i];
      const fire = chosen[i];
      if (!fire) {
        // Dark, not hidden: see the note at the pool in mount().
        lamp.intensity = 0;
        continue;
      }
      lamp.position.set(fire.x, fire.y + 0.4, fire.z);
      // A fire that is out contributes nothing; `planFireLights` already dropped
      // them, so this is the fade in the last minute.
      lamp.intensity = FIRE_LIGHT_INTENSITY * fireLightFor(fire.remainingMs) * visibility * flicker;
    }
  }

  /**
   * Push a wetness value onto the terrain materials. Dry (0) restores shininess
   * 0 and a black specular, which is exactly what the old Lambert ground looked
   * like, so a dry world is unchanged rather than almost-changed.
   */
  function applyWetness(wetness: number): void {
    const look = groundLook(wetness);
    for (const [key, material] of materials) {
      if (!key.startsWith('terrain')) continue;
      const phong = material as THREE.MeshPhongMaterial;
      if (phong.shininess !== undefined) {
        phong.shininess = look.shininess;
        phong.specular.setRGB(look.specular[0], look.specular[1], look.specular[2]);
        // The tint multiplies the (white) base colour; vertex colours carry the
        // painted ground, so both paths darken together.
        phong.color.setRGB(look.tint[0], look.tint[1], look.tint[2]);
      }
    }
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

      // Shadows are the one weather effect that can halve the framerate, and on
      // a software rasteriser (headless Chromium, a machine without a driver)
      // they cost far more than they add. Detect it and stay off there: a client
      // that cannot keep up is a worse bug than a shadowless morning.
      const gl = webgl.getContext();
      const info = gl.getExtension('WEBGL_debug_renderer_info');
      const gpuName = info ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) : '';
      const software = /swiftshader|llvmpipe|software|angle \(google/i.test(gpuName);
      shadowsEnabled = !software;
      // The fire lamps get no such brake. They are already in the scene from
      // mount() and the shader counts them either way, so switching them off
      // saves the light loop but not the variant - and it would make the one
      // check that proves #30 fail on the only renderer CI has (#30).
      webgl.shadowMap.enabled = shadowsEnabled;
      // Cheap and soft enough for flat-shaded terrain; PCFSoft doubles the taps.
      webgl.shadowMap.type = THREE.PCFShadowMap;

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
      sun.castShadow = shadowsEnabled;
      if (shadowsEnabled) {
        // The world is 96 wide; one map over that whole span would be too coarse
        // to read. 1024 keeps a shadow of a player visible without a GPU budget
        // that only a desktop card can pay.
        sun.shadow.mapSize.set(1024, 1024);
        const shadowCam = sun.shadow.camera;
        shadowCam.left = -70;
        shadowCam.right = 70;
        shadowCam.top = 70;
        shadowCam.bottom = -70;
        shadowCam.near = 1;
        shadowCam.far = 400;
        sun.shadow.bias = -0.0015;
        shadowCam.updateProjectionMatrix();
      }
      world.add(sun);
      sunLight = sun;
      const ambient = new THREE.AmbientLight(0xffffff, 0.8);
      world.add(ambient);
      ambientLight = ambient;

      // Fire lamps exist from the first frame and burn at intensity 0, so the
      // scene's shaders are compiled once with all six point lights. They must
      // stay *visible*: three's `traverseVisible` skips invisible lights, so
      // hiding one changes NUM_POINT_LIGHTS and forces exactly the recompile
      // that lighting a fire would otherwise cause (#30).
      for (let i = 0; i < MAX_FIRE_LIGHTS; i++) {
        const lamp = new THREE.PointLight(
          new THREE.Color(FIRE_LIGHT_COLOUR[0], FIRE_LIGHT_COLOUR[1], FIRE_LIGHT_COLOUR[2]).getHex(),
          0,
          FIRE_LIGHT_DISTANCE,
          2,
        );
        lamp.castShadow = false;
        world.add(lamp);
        fireLamps.push(lamp);
      }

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
      // Copied, not kept by reference: setWetness and setParticleScale write to
      // the remembered sky, and mutating the caller's object would make main.ts
      // believe its own state changed behind its back.
      lastSky = { ...next };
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
      if (sunLight) {
        // The world says how strong the sun is (#22). Deriving it from
        // `light` here put the lamp at 62% at midnight, exactly where the
        // direction turns from west to east, so the shadows snapped.
        sunLight.intensity = 2.5 * next.sunStrength * gloom;
        // The world says where the sun is and what colour it is; the renderer
        // only places the light (#17). It does not clamp or normalise: the
        // direction arrives as a unit vector that already sits above the
        // horizon (see lightDirection), and a second clamp here would disagree
        // with the numbers the HUD and the dev hook report.
        const d = next.sunDirection;
        sunLight.position.set(d.x * 120, d.y * 120, d.z * 120);
        sunLight.color.setRGB(next.sunColour[0], next.sunColour[1], next.sunColour[2]);
      }
      if (ambientLight) ambientLight.intensity = 0.8 * (0.35 + 0.65 * brightness) * gloom;
      scene.background = new THREE.Color(next.sky[0], next.sky[1], next.sky[2]);
      applyWetness(next.wetness);
      // Daylight changed, so a fire may matter more or less (#30).
      applyFireLamps();
    },

    /**
     * How wet the ground is (0 dry .. 1 soaked). Only the terrain materials are
     * touched: every other surface keeps its cheap Lambert look.
     */
    setWetness(wetness: number): void {
      const w = Number.isFinite(wetness) ? Math.min(1, Math.max(0, wetness)) : 0;
      if (lastSky) lastSky.wetness = w;
      applyWetness(w);
    },

    setCamera(pos: V3, yaw: number, pitch: number, fov: number = 60): void {
      applyCamera(pos, yaw, pitch, fov);
    },

    /**
     * Remember where the fires are and refresh the lamps (#30).
     *
     * `render` refreshes them every frame for the flicker; doing it here too
     * means a fire lit while the page is not drawing (a background tab, a check
     * that never renders) is already lit on the next frame instead of a frame
     * late.
     */
    setFires(fires: ReadonlyArray<FireLightSource>): void {
      fireSources = fires.map((fire) => ({ ...fire }));
      applyFireLamps();
    },

    litFireLights(): number {
      let count = 0;
      for (const lamp of fireLamps) if (lamp.intensity > 0) count++;
      return count;
    },

    fireLightBrightness(): number {
      let best = 0;
      for (const lamp of fireLamps) if (lamp.intensity > best) best = lamp.intensity;
      return best;
    },

    textureCount(): number {
      return textures.size;
    },

    fireLampCount(): number {
      let count = 0;
      for (const lamp of fireLamps) if (lamp.visible) count++;
      return count;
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
          // The ground receives, everything smaller casts. A player or an animal
          // casting onto the terrain is what makes the sun's direction readable;
          // making the terrain cast onto itself only produces acne on the slopes.
          mesh.receiveShadow = shadowsEnabled && renderable.materialKey === 'terrain';
          mesh.castShadow = shadowsEnabled && renderable.materialKey !== 'terrain';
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

      // The fire flicker is a per-frame thing (#30): the positions only change on
      // a tick, but the brightness has to move while the world stands still.
      applyFireLamps();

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



