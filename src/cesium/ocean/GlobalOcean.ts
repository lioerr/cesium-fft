import {
  BoundingSphere,
  Buffer,
  BufferUsage,
  Cartesian3,
  ComponentDatatype,
  type CullingVolume,
  DrawCommand,
  IndexDatatype,
  Intersect,
  Matrix4,
  Occluder,
  Pass,
  PixelDatatype,
  PixelFormat,
  PrimitiveType,
  RenderState,
  Sampler,
  ShaderProgram,
  Texture,
  TextureMagnificationFilter,
  TextureMinificationFilter,
  TextureWrap,
  VertexArray,
  type Scene,
} from 'cesium';
import maskUrl from '../../assets/global-ocean-mask.png';
import {
  MASK_HEIGHT,
  MASK_WIDTH,
  MAX_LOD_LEVEL,
  OCCLUDER_RADIUS,
  SSE_PIXEL_THRESHOLD,
  TILE_CACHE_BUDGET,
} from './globalOceanConfig';
import { buildTileBounds, buildTileGeometry, tileKey } from './oceanTile';
import { GLOBAL_OCEAN_VERT } from './shaders/globalOcean.vert';
import { GLOBAL_OCEAN_FRAG } from './shaders/globalOcean.frag';

const ATTRIBUTE_LOCATIONS = { a_position: 0 };

const LEVEL_COLORS = [
  new Cartesian3(0.9, 0.1, 0.1),
  new Cartesian3(0.9, 0.55, 0.1),
  new Cartesian3(0.9, 0.9, 0.1),
  new Cartesian3(0.2, 0.85, 0.2),
  new Cartesian3(0.1, 0.85, 0.85),
  new Cartesian3(0.2, 0.45, 0.95),
  new Cartesian3(0.65, 0.2, 0.95),
  new Cartesian3(0.95, 0.2, 0.75),
];

function levelColor(level: number): Cartesian3 {
  return LEVEL_COLORS[level % LEVEL_COLORS.length];
}

interface TileResource {
  vertexArray: VertexArray;
  command: DrawCommand;
  lastUsedFrame: number;
}

export class GlobalOcean {
  private readonly scene: Scene;
  private readonly context: object;
  private readonly shaderProgram: ShaderProgram;
  private readonly renderState: object;
  private readonly oceanColor = new Cartesian3(0.0, 0.06, 0.13);
  private readonly skyColor = new Cartesian3(0.45, 0.62, 0.85);
  private readonly exposure = 1.2;
  private readonly tiles = new Map<string, TileResource>();
  private maskTexture: Texture;
  private frameNumber = 0;
  visibleTileCount = 0;
  private debugMode = false;
  private destroyed = false;

  private readonly earthOccluderSphere = new BoundingSphere(new Cartesian3(0, 0, 0), OCCLUDER_RADIUS);
  private cullingVolume: CullingVolume | null = null;
  private occluder: Occluder | null = null;
  private fovy = 1.0;
  private viewportHeight = 1.0;
  private readonly cameraPosition = new Cartesian3();

  constructor(scene: Scene) {
    this.scene = scene;
    this.context = scene.context as unknown as object;

    this.shaderProgram = ShaderProgram.fromCache({
      context: this.context,
      vertexShaderSource: GLOBAL_OCEAN_VERT,
      fragmentShaderSource: GLOBAL_OCEAN_FRAG,
      attributeLocations: ATTRIBUTE_LOCATIONS,
    });

    this.renderState = RenderState.fromCache({
      depthTest: { enabled: true },
      depthMask: true,
      cull: { enabled: false },
    });

    this.maskTexture = createPlaceholderMask(this.context);
    this.loadMask(this.context);
  }

  update(frameState: { commandList: unknown[] }): void {
    if (this.destroyed) {
      return;
    }
    this.frameNumber++;
    this.visibleTileCount = 0;

    const camera = this.scene.camera;
    Cartesian3.clone(camera.positionWC, this.cameraPosition);
    this.cullingVolume = camera.frustum.computeCullingVolume(
      camera.positionWC,
      camera.directionWC,
      camera.upWC,
    );
    this.fovy = ('fovy' in camera.frustum ? camera.frustum.fovy : undefined) ?? 1.0;
    this.viewportHeight = this.scene.drawingBufferHeight;
    this.occluder = new Occluder(this.earthOccluderSphere, this.cameraPosition);

    for (let face = 0; face < 6; face++) {
      this.selectTile(frameState, face, 0, 0, 0);
    }

    this.evict();
  }

  private selectTile(
    frameState: { commandList: unknown[] },
    face: number,
    level: number,
    i: number,
    j: number,
  ): void {
    const { boundingSphere, geometricError } = buildTileBounds(face, level, i, j);

    // Cull: outside the view frustum, or below the horizon.
    if (this.cullingVolume!.computeVisibility(boundingSphere) === Intersect.OUTSIDE) {
      return;
    }
    if (!this.occluder!.isBoundingSphereVisible(boundingSphere)) {
      return;
    }

    const dist = Math.max(
      0,
      Cartesian3.distance(this.cameraPosition, boundingSphere.center) - boundingSphere.radius,
    );
    const errorPx =
      dist > 0
        ? (geometricError * this.viewportHeight) / (2 * dist * Math.tan(this.fovy * 0.5))
        : Number.POSITIVE_INFINITY;

    if (errorPx <= SSE_PIXEL_THRESHOLD || level >= MAX_LOD_LEVEL) {
      const res = this.ensureTile(face, level, i, j);
      res.lastUsedFrame = this.frameNumber;
      this.visibleTileCount++;
      frameState.commandList.push(res.command);
      return;
    }

    const i2 = i * 2;
    const j2 = j * 2;
    this.selectTile(frameState, face, level + 1, i2, j2);
    this.selectTile(frameState, face, level + 1, i2 + 1, j2);
    this.selectTile(frameState, face, level + 1, i2, j2 + 1);
    this.selectTile(frameState, face, level + 1, i2 + 1, j2 + 1);
  }

  private ensureTile(face: number, level: number, i: number, j: number): TileResource {
    const key = tileKey(face, level, i, j);
    const existing = this.tiles.get(key);
    if (existing) {
      return existing;
    }

    const { boundingSphere } = buildTileBounds(face, level, i, j);
    const { positions, indices } = buildTileGeometry(face, level, i, j);

    const vertexBuffer = Buffer.createVertexBuffer({
      context: this.context,
      typedArray: positions,
      usage: BufferUsage.STATIC_DRAW,
    });
    const indexBuffer = Buffer.createIndexBuffer({
      context: this.context,
      typedArray: indices,
      usage: BufferUsage.STATIC_DRAW,
      indexDatatype: IndexDatatype.UNSIGNED_INT,
    });
    const vertexArray = new VertexArray({
      context: this.context,
      attributes: [
        {
          index: ATTRIBUTE_LOCATIONS.a_position,
          vertexBuffer,
          componentsPerAttribute: 3,
          componentDatatype: ComponentDatatype.FLOAT,
        },
      ],
      indexBuffer,
    });

    const tileColor = levelColor(level);
    const command = new DrawCommand({
      modelMatrix: Matrix4.clone(Matrix4.IDENTITY, new Matrix4()),
      vertexArray,
      shaderProgram: this.shaderProgram,
      uniformMap: {
        u_oceanColor: () => this.oceanColor,
        u_skyColor: () => this.skyColor,
        u_exposure: () => this.exposure,
        u_maskMap: () => this.maskTexture,
        u_debugMode: () => (this.debugMode ? 1.0 : 0.0),
        u_tileColor: () => tileColor,
      },
      renderState: this.renderState,
      pass: Pass.OPAQUE,
      primitiveType: PrimitiveType.TRIANGLES,
      count: indices.length,
      boundingVolume: boundingSphere,
      owner: this,
    });

    const res: TileResource = { vertexArray, command, lastUsedFrame: this.frameNumber };
    this.tiles.set(key, res);
    return res;
  }

  private evict(): void {
    if (this.tiles.size <= TILE_CACHE_BUDGET) {
      return;
    }
    const entries = [...this.tiles.entries()].sort(
      (a, b) => a[1].lastUsedFrame - b[1].lastUsedFrame,
    );
    let removable = this.tiles.size - TILE_CACHE_BUDGET;
    for (const [key, res] of entries) {
      if (removable <= 0 || res.lastUsedFrame === this.frameNumber) {
        break;
      }
      res.vertexArray.destroy();
      this.tiles.delete(key);
      removable--;
    }
  }

  isDestroyed(): boolean {
    return this.destroyed;
  }

  destroy(): void {
    if (this.destroyed) {
      return;
    }
    this.destroyed = true;
    for (const res of this.tiles.values()) {
      res.vertexArray.destroy();
    }
    this.tiles.clear();
    this.shaderProgram.destroy();
    this.maskTexture.destroy();
  }

  setDebugMode(enabled: boolean): void {
    this.debugMode = enabled;
  }

  private loadMask(context: object): void {
    const img = new Image();
    img.onload = () => {
      if (this.destroyed) {
        return;
      }
      const w = MASK_WIDTH;
      const h = MASK_HEIGHT;
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        return;
      }
      ctx.drawImage(img, 0, 0, w, h);
      // Top-down image (row 0 = north). Texture.flipY defaults to true, so
      // Cesium flips it to GL bottom-up — north lands at v=1. Do NOT pre-flip.
      const data = new Uint8Array(ctx.getImageData(0, 0, w, h).data.buffer);
      const tex = new Texture({
        context,
        width: w,
        height: h,
        pixelFormat: PixelFormat.RGBA,
        pixelDatatype: PixelDatatype.UNSIGNED_BYTE,
        source: { arrayBufferView: data, width: w, height: h },
        sampler: new Sampler({
          minificationFilter: TextureMinificationFilter.LINEAR,
          magnificationFilter: TextureMagnificationFilter.LINEAR,
          wrapS: TextureWrap.REPEAT,
          wrapT: TextureWrap.CLAMP_TO_EDGE,
        }),
      });
      const old = this.maskTexture;
      this.maskTexture = tex;
      old.destroy();
    };
    img.onerror = () => {
      console.error('[GlobalOcean] Failed to load ocean mask:', maskUrl);
    };
    img.src = maskUrl;
  }
}

function createPlaceholderMask(context: object): Texture {
  return new Texture({
    context,
    width: 1,
    height: 1,
    pixelFormat: PixelFormat.RGBA,
    pixelDatatype: PixelDatatype.UNSIGNED_BYTE,
    source: { arrayBufferView: new Uint8Array([255, 255, 255, 255]), width: 1, height: 1 },
    sampler: new Sampler({
      minificationFilter: TextureMinificationFilter.LINEAR,
      magnificationFilter: TextureMagnificationFilter.LINEAR,
      wrapS: TextureWrap.CLAMP_TO_EDGE,
      wrapT: TextureWrap.CLAMP_TO_EDGE,
    }),
  });
}
