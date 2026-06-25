// Minimal type declarations for Cesium internal renderer APIs that are exported
// from 'cesium' at runtime but absent from its public .d.ts (verified against
// cesium@1.142). Internal API — re-verify when bumping Cesium.
import type { Scene } from 'cesium';

declare module 'cesium' {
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

  // Internal Texture class — constructor accepts an opaque options bag typed as never
  // so callers must use `as never` to satisfy the structural cast requirement.
  export class Texture {
    constructor(options: never);
    destroy(): void;
  }

  // Internal Framebuffer class.
  export class Framebuffer {
    constructor(options: never);
    destroy(): void;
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
