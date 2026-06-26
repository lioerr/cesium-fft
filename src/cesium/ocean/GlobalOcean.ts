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
import {
  A_OVER_B_SQ,
  CUBE_FACE_RESOLUTION,
  MASK_HEIGHT,
  MASK_WIDTH,
  SEA_LEVEL_OFFSET,
} from './globalOceanConfig';
import { GLOBAL_OCEAN_VERT } from './shaders/globalOcean.vert';
import { GLOBAL_OCEAN_FRAG } from './shaders/globalOcean.frag';

const ATTRIBUTE_LOCATIONS = { a_position: 0 };

// Cube faces: vertex direction = normalize(forward + s*right + t*up), s,t in [-1,1].
const FACES = [
  { forward: [1, 0, 0], right: [0, 0, -1], up: [0, 1, 0] }, // +X
  { forward: [-1, 0, 0], right: [0, 0, 1], up: [0, 1, 0] }, // -X
  { forward: [0, 1, 0], right: [1, 0, 0], up: [0, 0, -1] }, // +Y
  { forward: [0, -1, 0], right: [1, 0, 0], up: [0, 0, 1] }, // -Y
  { forward: [0, 0, 1], right: [1, 0, 0], up: [0, 1, 0] }, // +Z
  { forward: [0, 0, -1], right: [-1, 0, 0], up: [0, 1, 0] }, // -Z
];

export class GlobalOcean {
  private readonly vertexArray: VertexArray;
  private readonly shaderProgram: ShaderProgram;
  private readonly command: DrawCommand;
  private readonly oceanColor = new Cartesian3(0.0, 0.05, 0.10);
  private readonly skyColor = new Cartesian3(0.4, 0.6, 0.9);
  private readonly exposure = 1.0;
  private maskTexture: Texture;
  private destroyed = false;

  constructor(scene: Scene) {
    const context = scene.context as unknown as object;

    const { positions, indices } = buildCubeSphere();
    const vertexBuffer = Buffer.createVertexBuffer({
      context,
      typedArray: positions,
      usage: BufferUsage.STATIC_DRAW,
    });
    const indexBuffer = Buffer.createIndexBuffer({
      context,
      typedArray: indices,
      usage: BufferUsage.STATIC_DRAW,
      indexDatatype: IndexDatatype.UNSIGNED_INT,
    });

    this.vertexArray = new VertexArray({
      context,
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

    this.shaderProgram = ShaderProgram.fromCache({
      context,
      vertexShaderSource: GLOBAL_OCEAN_VERT,
      fragmentShaderSource: GLOBAL_OCEAN_FRAG,
      attributeLocations: ATTRIBUTE_LOCATIONS,
    });

    this.maskTexture = createPlaceholderMask(context);
    this.loadMask(context);

    const renderState = RenderState.fromCache({
      depthTest: { enabled: true },
      depthMask: true,
      cull: { enabled: false },
    });

    this.command = new DrawCommand({
      modelMatrix: Matrix4.clone(Matrix4.IDENTITY, new Matrix4()),
      vertexArray: this.vertexArray,
      shaderProgram: this.shaderProgram,
      uniformMap: {
        u_oceanColor: () => this.oceanColor,
        u_skyColor: () => this.skyColor,
        u_exposure: () => this.exposure,
        u_maskMap: () => this.maskTexture,
      },
      renderState,
      pass: Pass.OPAQUE,
      primitiveType: PrimitiveType.TRIANGLES,
      count: indices.length,
      owner: this,
    });
  }

  update(frameState: { commandList: unknown[] }): void {
    if (this.destroyed) {
      return;
    }
    frameState.commandList.push(this.command);
  }

  isDestroyed(): boolean {
    return this.destroyed;
  }

  destroy(): void {
    if (this.destroyed) {
      return;
    }
    this.destroyed = true;
    // VertexArray.destroy() cascades to its vertex + index buffers.
    this.vertexArray.destroy();
    this.shaderProgram.destroy();
    this.maskTexture.destroy();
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
      const top = ctx.getImageData(0, 0, w, h).data; // row 0 = north
      // Flip vertically so GL's bottom-up rows put south at v=0.
      const flipped = new Uint8Array(w * h * 4);
      const rowBytes = w * 4;
      for (let row = 0; row < h; row++) {
        const src = (h - 1 - row) * rowBytes;
        flipped.set(top.subarray(src, src + rowBytes), row * rowBytes);
      }
      const tex = new Texture({
        context,
        width: w,
        height: h,
        pixelFormat: PixelFormat.RGBA,
        pixelDatatype: PixelDatatype.UNSIGNED_BYTE,
        source: { arrayBufferView: flipped, width: w, height: h },
        sampler: new Sampler({
          minificationFilter: TextureMinificationFilter.LINEAR,
          magnificationFilter: TextureMagnificationFilter.LINEAR,
          wrapS: TextureWrap.REPEAT, // longitude wraps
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

/** Build a cube-sphere of ECEF positions on the ellipsoid at SEA_LEVEL_OFFSET. */
function buildCubeSphere(): {
  positions: Float32Array;
  indices: Uint32Array;
} {
  const n = CUBE_FACE_RESOLUTION;
  const faces = FACES.length;
  const positions = new Float32Array(faces * n * n * 3);
  const indices = new Uint32Array(faces * (n - 1) * (n - 1) * 6);
  const scratch = new Cartesian3();

  let p = 0;
  let idx = 0;
  for (let f = 0; f < faces; f++) {
    const { forward, right, up } = FACES[f];
    const base = f * n * n;
    for (let j = 0; j < n; j++) {
      const t = (j / (n - 1)) * 2 - 1;
      for (let i = 0; i < n; i++) {
        const s = (i / (n - 1)) * 2 - 1;
        const dx = forward[0] + s * right[0] + t * up[0];
        const dy = forward[1] + s * right[1] + t * up[1];
        const dz = forward[2] + s * right[2] + t * up[2];
        const len = Math.hypot(dx, dy, dz);
        const nx = dx / len;
        const ny = dy / len;
        const nz = dz / len;
        const lon = Math.atan2(ny, nx);
        const lat = Math.atan2(A_OVER_B_SQ * nz, Math.hypot(nx, ny));
        Cartesian3.fromRadians(lon, lat, SEA_LEVEL_OFFSET, undefined, scratch);
        positions[p++] = scratch.x;
        positions[p++] = scratch.y;
        positions[p++] = scratch.z;
      }
    }
    for (let j = 0; j < n - 1; j++) {
      for (let i = 0; i < n - 1; i++) {
        const a = base + j * n + i;
        const b = a + 1;
        const c = a + n;
        const d = c + 1;
        indices[idx++] = a;
        indices[idx++] = c;
        indices[idx++] = b;
        indices[idx++] = b;
        indices[idx++] = c;
        indices[idx++] = d;
      }
    }
  }
  return { positions, indices };
}
