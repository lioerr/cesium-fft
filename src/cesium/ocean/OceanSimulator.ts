import {
  ComputeCommand,
  Framebuffer,
  PixelDatatype,
  PixelFormat,
  Sampler,
  Texture,
  TextureMagnificationFilter,
  TextureMinificationFilter,
  TextureWrap,
  type Scene,
} from 'cesium';
import { PREVIEW_SIZE } from './constants';
import { PREVIEW_GRADIENT_FRAG } from './shaders/preview.frag';

export class OceanSimulator {
  private readonly scene: Scene;
  private readonly previewTexture: Texture;
  private readonly previewFramebuffer: Framebuffer;
  private readonly previewCommand: ComputeCommand;
  private destroyed = false;

  constructor(scene: Scene) {
    const context = scene.context;
    if (!context.floatingPointTexture || !context.colorBufferFloat) {
      throw new Error(
        'OceanSimulator: float color-buffer rendering is not supported by this device ' +
          '(needs OES_texture_float / EXT_color_buffer_float). Check context.floatingPointTexture / colorBufferFloat.',
      );
    }
    this.scene = scene;

    const nearestClamp = new Sampler({
      wrapS: TextureWrap.CLAMP_TO_EDGE,
      wrapT: TextureWrap.CLAMP_TO_EDGE,
      minificationFilter: TextureMinificationFilter.NEAREST,
      magnificationFilter: TextureMagnificationFilter.NEAREST,
    });

    // 8-bit preview target + framebuffer for readback.
    this.previewTexture = new Texture({
      context: context as unknown as object,
      width: PREVIEW_SIZE,
      height: PREVIEW_SIZE,
      pixelFormat: PixelFormat.RGBA,
      pixelDatatype: PixelDatatype.UNSIGNED_BYTE,
      sampler: nearestClamp,
    });
    this.previewFramebuffer = new Framebuffer({
      context: context as unknown as object,
      colorTextures: [this.previewTexture],
      destroyAttachments: false,
    });

    this.previewCommand = new ComputeCommand({
      fragmentShaderSource: PREVIEW_GRADIENT_FRAG,
      outputTexture: this.previewTexture,
      persists: true,
      owner: this,
    });
  }

  /** Cesium primitive hook: enqueue compute work for this frame. */
  update(frameState: { commandList: unknown[] }): void {
    if (this.destroyed) {
      return;
    }
    frameState.commandList.push(this.previewCommand);
  }

  /** Read the preview target back to CPU (RGBA bytes, bottom-up rows). */
  renderPreview(): Uint8Array {
    if (this.destroyed) {
      throw new Error('OceanSimulator.renderPreview: simulator is destroyed');
    }
    return this.scene.context.readPixels({
      framebuffer: this.previewFramebuffer,
      width: PREVIEW_SIZE,
      height: PREVIEW_SIZE,
    });
  }

  isDestroyed(): boolean {
    return this.destroyed;
  }

  destroy(): void {
    if (this.destroyed) {
      return;
    }
    this.previewFramebuffer.destroy();
    this.previewTexture.destroy();
    this.destroyed = true;
  }
}
