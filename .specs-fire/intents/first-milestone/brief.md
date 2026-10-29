# Intent: first milestone — browsable voxel loop

> Epic: #3 · Doel: een minimale voxel-wereld die in de browser draait op de
> engine (WorldProvider + THREE-render-backend + frame-loop).

## Werkitems

1. `wi-render-three` — `web/render-three.ts`: THREE-backend (`Renderable[]` → THREE).
2. `wi-voxel-world` — `game/voxel.ts` + `game/world-voxel.ts`: minimale voxel-`WorldProvider`.
3. `wi-web-boot` — `web/main.ts` + `web/index.html` + `tsconfig.build.json`: de bootstrap.

## API-contracten

- `RenderBackend` (`web/render-three.ts`):
  `mount(canvas)`, `setCamera(pos, yaw, pitch, fov?)`, `render(renderables)`, `resize(w, h)`.
- `VoxelWorld implements WorldProvider` (uit `contracts/world-provider.ts`), plus
  `placeBlock(bx,by,bz)` en `destroyBlock(bx,by,bz)`.
- `Renderable`/`GeometryData` uit `contracts/world-provider.ts`.

## Buiten scope

- Survival, utility-AI, chunks/streaming en greedy meshing: de eerste versie is
  één merged mesh (visible-face culling), genoeg om de loop te bewijzen.
