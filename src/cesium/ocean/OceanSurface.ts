import {
  BlendingState,
  Buffer,
  BufferUsage,
  Cartesian3,
  ComponentDatatype,
  DrawCommand,
  IndexDatatype,
  Matrix3,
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
  Transforms,
  VertexArray,
  type Scene,
} from 'cesium';
import maskUrl from '../../assets/sf-ocean-mask.png';
import type { OceanSimulator } from './OceanSimulator';
import {
  GEOMETRY_RESOLUTION,
  MASK_RESOLUTION,
  ORIGIN_LAT,
  ORIGIN_LON,
  PATCH_SIZE,
} from './oceanPatch';
import { OCEAN_SURFACE_VERT } from './shaders/oceanSurface.vert';
import { OCEAN_SURFACE_FRAG } from './shaders/oceanSurface.frag';

const ATTRIBUTE_LOCATIONS = { a_position: 0, a_uv: 1 };

export class OceanSurface {
  private readonly scene: Scene;
  private readonly simulator: OceanSimulator;
  private readonly modelMatrix: Matrix4;
  private readonly inverseModelMatrix: Matrix4;
  private readonly cameraEnuScratch = new Cartesian3();
  private readonly vertexArray: VertexArray;
  private readonly shaderProgram: ShaderProgram;
  private readonly command: DrawCommand;
  private readonly oceanColor = new Cartesian3(0.0, 0.05, 0.08);
  private readonly skyColor = new Cartesian3(3.0, 5.0, 8.0);
  private readonly worldToEnu: Matrix3;
  private maskTexture: Texture;
  private size: number;
  private destroyed = false;

  constructor(scene: Scene, simulator: OceanSimulator) {
    this.scene = scene;
    this.simulator = simulator;
    this.size = 250; // seeded; updated via setSize()
    const context = scene.context as unknown as object;

    // ENU frame centred on the patch origin; local metres -> ECEF.
    this.modelMatrix = Transforms.eastNorthUpToFixedFrame(
      Cartesian3.fromDegrees(ORIGIN_LON, ORIGIN_LAT, 0.0),
    );
    this.inverseModelMatrix = Matrix4.inverse(this.modelMatrix, new Matrix4());
    // world→ENU rotation (transpose of the orthonormal ENU→world rotation),
    // used to express the scene light direction in the patch-local frame.
    this.worldToEnu = Matrix3.transpose(
      Matrix4.getMatrix3(this.modelMatrix, new Matrix3()),
      new Matrix3(),
    );

    const { positions, uvs, indices } = buildGrid();
    const vertexBuffer = Buffer.createVertexBuffer({
      context,
      typedArray: positions,
      usage: BufferUsage.STATIC_DRAW,
    });
    const uvBuffer = Buffer.createVertexBuffer({
      context,
      typedArray: uvs,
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
        {
          index: ATTRIBUTE_LOCATIONS.a_uv,
          vertexBuffer: uvBuffer,
          componentsPerAttribute: 2,
          componentDatatype: ComponentDatatype.FLOAT,
        },
      ],
      indexBuffer,
    });

    this.shaderProgram = ShaderProgram.fromCache({
      context,
      vertexShaderSource: OCEAN_SURFACE_VERT,
      fragmentShaderSource: OCEAN_SURFACE_FRAG,
      attributeLocations: ATTRIBUTE_LOCATIONS,
    });

    this.maskTexture = this.createPlaceholderMask(context);
    this.loadMask();

    const renderState = RenderState.fromCache({
      depthTest: { enabled: true },
      depthMask: false,
      blending: BlendingState.ALPHA_BLEND,
      cull: { enabled: false },
    });

    this.command = new DrawCommand({
      modelMatrix: this.modelMatrix,
      vertexArray: this.vertexArray,
      shaderProgram: this.shaderProgram,
      uniformMap: {
        u_displacementMap: () => this.simulator.displacementTexture,
        u_normalMap: () => this.simulator.normalTexture,
        u_maskMap: () => this.maskTexture,
        u_size: () => this.size,
        u_patchSize: () => PATCH_SIZE,
        u_amplitude: () => 1.0,
        u_cameraPositionENU: () => this.cameraPositionENU(),
        u_oceanColor: () => this.oceanColor,
        u_skyColor: () => this.skyColor,
        u_worldToEnu: () => this.worldToEnu,
        u_exposure: () => 0.4,
      },
      renderState,
      pass: Pass.TRANSLUCENT,
      primitiveType: PrimitiveType.TRIANGLES,
      count: indices.length,
      owner: this,
    });
  }

  /** Cesium primitive hook: enqueue the draw command for this frame. */
  update(frameState: { commandList: unknown[] }): void {
    if (this.destroyed) {
      return;
    }
    frameState.commandList.push(this.command);
  }

  /** Set the FFT domain size (metres); controls tile count = PATCH_SIZE / size. */
  setSize(size: number): void {
    this.size = size;
  }

  /** Camera position transformed into the patch-local ENU frame. */
  private cameraPositionENU(): Cartesian3 {
    return Matrix4.multiplyByPoint(
      this.inverseModelMatrix,
      this.scene.camera.positionWC,
      this.cameraEnuScratch,
    );
  }

  isDestroyed(): boolean {
    return this.destroyed;
  }

  destroy(): void {
    if (this.destroyed) {
      return;
    }
    this.destroyed = true;
    // VertexArray.destroy() cascades to free vertex and index buffers (vertexArrayDestroyable=true),
    // so the GPU Buffer objects passed to the VertexArray constructor do not require separate tracking.
    this.vertexArray.destroy();
    this.shaderProgram.destroy();
    this.maskTexture.destroy();
  }

  private createPlaceholderMask(context: object): Texture {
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

  private loadMask(): void {
    const context = this.scene.context as unknown as object;
    const img = new Image();
    img.onload = () => {
      if (this.destroyed) {
        return;
      }
      const n = MASK_RESOLUTION;
      const canvas = document.createElement('canvas');
      canvas.width = n;
      canvas.height = n;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        return;
      }
      ctx.drawImage(img, 0, 0, n, n);
      const top = ctx.getImageData(0, 0, n, n).data; // row 0 = top (north-up)
      // Flip vertically so GL's bottom-up rows align with v = north fraction.
      const flipped = new Uint8Array(n * n * 4);
      for (let row = 0; row < n; row++) {
        const src = (n - 1 - row) * n * 4;
        flipped.set(top.subarray(src, src + n * 4), row * n * 4);
      }
      const tex = new Texture({
        context,
        width: n,
        height: n,
        pixelFormat: PixelFormat.RGBA,
        pixelDatatype: PixelDatatype.UNSIGNED_BYTE,
        source: { arrayBufferView: flipped, width: n, height: n },
        sampler: new Sampler({
          minificationFilter: TextureMinificationFilter.LINEAR,
          magnificationFilter: TextureMagnificationFilter.LINEAR,
          wrapS: TextureWrap.CLAMP_TO_EDGE,
          wrapT: TextureWrap.CLAMP_TO_EDGE,
        }),
      });
      const old = this.maskTexture;
      this.maskTexture = tex;
      old.destroy();
    };
    img.onerror = () => {
      console.error('[OceanSurface] Failed to load coastline mask:', maskUrl);
    };
    img.src = maskUrl;
  }
}

/** Build a centred PATCH_SIZE grid of GEOMETRY_RESOLUTION^2 vertices. */
function buildGrid(): {
  positions: Float32Array;
  uvs: Float32Array;
  indices: Uint32Array;
} {
  const n = GEOMETRY_RESOLUTION;
  const positions = new Float32Array(n * n * 3);
  const uvs = new Float32Array(n * n * 2);
  const indices = new Uint32Array((n - 1) * (n - 1) * 6);

  let p = 0;
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const u = i / (n - 1);
      const v = j / (n - 1);
      positions[p * 3 + 0] = (u - 0.5) * PATCH_SIZE; // east
      positions[p * 3 + 1] = (v - 0.5) * PATCH_SIZE; // north
      positions[p * 3 + 2] = 0.0; // up
      uvs[p * 2 + 0] = u;
      uvs[p * 2 + 1] = v;
      p++;
    }
  }

  let idx = 0;
  for (let j = 0; j < n - 1; j++) {
    for (let i = 0; i < n - 1; i++) {
      const a = j * n + i;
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
  return { positions, uvs, indices };
}
