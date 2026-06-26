// Minimal type declarations for Cesium internal renderer APIs that are exported
// from 'cesium' at runtime but absent from its public .d.ts (verified against
// cesium@1.142). Internal API — re-verify when bumping Cesium.
import type {
  PixelFormat,
  PixelDatatype,
  Matrix4,
  IndexDatatype,
  ComponentDatatype,
  PrimitiveType,
} from 'cesium';

declare module 'cesium' {
  // Raw WebGL GL constants (mirror Cesium's internal TextureWrap).
  export enum TextureWrap {
    CLAMP_TO_EDGE = 33071,
    REPEAT = 10497,
    MIRRORED_REPEAT = 33648,
  }

  // Internal sampler options (mirrors Cesium's internal Sampler constructor).
  export class Sampler {
    constructor(options?: {
      wrapS?: TextureWrap;
      wrapT?: TextureWrap;
      minificationFilter?: TextureMinificationFilter;
      magnificationFilter?: TextureMagnificationFilter;
    });
  }

  interface TextureOptions {
    context: object;            // internal Context (not publicly typed)
    width: number;
    height: number;
    pixelFormat: PixelFormat;
    pixelDatatype: PixelDatatype;
    source?: { arrayBufferView: ArrayBufferView; width: number; height: number };
    sampler?: Sampler;
  }
  export class Texture {
    constructor(options: TextureOptions);
    readonly width: number;
    readonly height: number;
    destroy(): void;
  }

  interface FramebufferOptions {
    context: object;
    colorTextures?: Texture[];
    destroyAttachments?: boolean;
  }
  export class Framebuffer {
    constructor(options: FramebufferOptions);
    destroy(): void;
  }

  // --- Renderer classes used by the OceanSurface custom primitive ---
  // Exported from 'cesium' at runtime but absent from the public .d.ts.

  export enum BufferUsage {
    STREAM_DRAW = 35040,
    STATIC_DRAW = 35044,
    DYNAMIC_DRAW = 35048,
  }

  export enum Pass {
    ENVIRONMENT = 0,
    COMPUTE = 1,
    GLOBE = 2,
    OPAQUE = 8,
    TRANSLUCENT = 9,
    OVERLAY = 13,
  }

  export class Buffer {
    static createVertexBuffer(options: {
      context: object;
      typedArray: ArrayBufferView;
      usage: BufferUsage;
    }): Buffer;
    static createIndexBuffer(options: {
      context: object;
      typedArray: ArrayBufferView;
      usage: BufferUsage;
      indexDatatype: IndexDatatype;
    }): Buffer;
    destroy(): void;
    isDestroyed(): boolean;
  }

  export class VertexArray {
    constructor(options: {
      context: object;
      attributes: Array<{
        index: number;
        vertexBuffer: Buffer;
        componentsPerAttribute: number;
        componentDatatype?: ComponentDatatype;
        offsetInBytes?: number;
        strideInBytes?: number;
        normalize?: boolean;
      }>;
      indexBuffer?: Buffer;
    });
    destroy(): void;
    isDestroyed(): boolean;
  }

  export class ShaderProgram {
    static fromCache(options: {
      context: object;
      vertexShaderSource: string;
      fragmentShaderSource: string;
      attributeLocations: Record<string, number>;
    }): ShaderProgram;
    destroy(): void;
    isDestroyed(): boolean;
  }

  export class RenderState {
    static fromCache(options?: object): object;
  }

  export class DrawCommand {
    constructor(options: {
      modelMatrix?: Matrix4;
      vertexArray?: VertexArray;
      shaderProgram?: ShaderProgram;
      uniformMap?: Record<string, () => unknown>;
      renderState?: object;
      pass?: Pass;
      primitiveType?: PrimitiveType;
      count?: number;
      owner?: object;
      cull?: boolean;
      boundingVolume?: object;
    });
    modelMatrix: Matrix4;
  }

  // GPGPU command: renders a viewport quad with a fragment shader into outputTexture.
  export class ComputeCommand {
    constructor(options: {
      fragmentShaderSource: string;
      outputTexture: Texture;
      uniformMap?: Record<string, () => unknown>;
      persists?: boolean;
      owner?: object;
      preExecute?: (command: ComputeCommand) => void;
    });
  }

  // Capability flags / readback live on the scene's renderer context.
  interface CesiumContext {
    readonly floatingPointTexture: boolean;
    readonly colorBufferFloat: boolean;
    readPixels(readState: {
      x?: number;
      y?: number;
      width?: number;
      height?: number;
      framebuffer?: unknown;
    }): Uint8Array;
  }

  interface Scene {
    readonly context: CesiumContext;
  }
}
