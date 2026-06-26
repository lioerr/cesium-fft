import {
  Buffer,
  BufferUsage,
  Cartesian3,
  ComponentDatatype,
  DrawCommand,
  IndexDatatype,
  Matrix4,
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
import { MASK_HEIGHT, MASK_WIDTH, TILE_CACHE_BUDGET } from './globalOceanConfig';
import { buildTileBounds, buildTileGeometry, tileKey } from './oceanTile';
import { GLOBAL_OCEAN_VERT } from './shaders/globalOcean.vert';
import { GLOBAL_OCEAN_FRAG } from './shaders/globalOcean.frag';

const ATTRIBUTE_LOCATIONS = { a_position: 0 };

// Task 2 only: render every face at this fixed depth (replaced by the
// camera-driven quadtree traversal in Task 4).
const SKELETON_LEVEL = 3;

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

  constructor(scene: Scene) {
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

    const tiles = 2 ** SKELETON_LEVEL;
    for (let face = 0; face < 6; face++) {
      for (let i = 0; i < tiles; i++) {
        for (let j = 0; j < tiles; j++) {
          const res = this.ensureTile(face, SKELETON_LEVEL, i, j);
          res.lastUsedFrame = this.frameNumber;
          this.visibleTileCount++;
          frameState.commandList.push(res.command);
        }
      }
    }

    this.evict();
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
