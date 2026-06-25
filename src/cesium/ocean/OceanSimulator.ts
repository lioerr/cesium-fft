import {
  Cartesian2,
  Cartesian3,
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
import { PREVIEW_SIZE, RESOLUTION } from './constants';
import { PREVIEW_TONEMAP_FRAG } from './shaders/preview.frag';
import { NORMAL_MAP_FRAG } from './shaders/normalMap.frag';
import { INITIAL_SPECTRUM_FRAG } from './shaders/initialSpectrum.frag';
import { PHASE_FRAG } from './shaders/phase.frag';
import { SPECTRUM_FRAG } from './shaders/spectrum.frag';
import { createFftCommands } from './fftPasses';

export class OceanSimulator {
  private readonly scene: Scene;
  private readonly previewTexture: Texture;
  private readonly previewFramebuffer: Framebuffer;
  private previewCommand: ComputeCommand;
  private normalTextureInternal!: Texture;
  private normalCommand!: ComputeCommand;
  private normalPreviewTexture!: Texture;
  private normalPreviewFramebuffer!: Framebuffer;
  private normalPreviewCommand!: ComputeCommand;
  private destroyed = false;

  // Wind/domain/choppiness state
  private windX = 10.0;
  private windY = 10.0;
  private size = 250;
  private choppiness = 1.5;
  private spectrumChanged = true;
  private pingPhase = true;

  // Float textures for the spectrum chain
  private initialSpectrumTexture!: Texture;
  private pingPhaseTexture!: Texture;
  private pongPhaseTexture!: Texture;
  private spectrumTexture!: Texture;

  // FFT transform textures
  private pingTransformTexture!: Texture;
  private pongTransformTexture!: Texture;
  private displacementTextureInternal!: Texture;

  // Compute commands
  private initialSpectrumCommand!: ComputeCommand;
  private phasePingToPong!: ComputeCommand; // input ping → output pong
  private phasePongToPing!: ComputeCommand; // input pong → output ping
  private spectrumCommand!: ComputeCommand;
  private fftCommands!: ComputeCommand[];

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

    // Float textures for the spectrum chain
    this.initialSpectrumTexture = this.makeFloatTexture(TextureWrap.REPEAT);
    this.spectrumTexture = this.makeFloatTexture(TextureWrap.CLAMP_TO_EDGE);
    this.pongPhaseTexture = this.makeFloatTexture(TextureWrap.CLAMP_TO_EDGE);
    this.pingTransformTexture = this.makeFloatTexture(TextureWrap.CLAMP_TO_EDGE);
    this.pongTransformTexture = this.makeFloatTexture(TextureWrap.CLAMP_TO_EDGE);
    // displacement is sampled with LINEAR for smooth geometry later (subproject 3)
    this.displacementTextureInternal = new Texture({
      context: this.scene.context as unknown as object,
      width: RESOLUTION,
      height: RESOLUTION,
      pixelFormat: PixelFormat.RGBA,
      pixelDatatype: PixelDatatype.FLOAT,
      sampler: new Sampler({
        wrapS: TextureWrap.CLAMP_TO_EDGE,
        wrapT: TextureWrap.CLAMP_TO_EDGE,
        minificationFilter: TextureMinificationFilter.LINEAR,
        magnificationFilter: TextureMagnificationFilter.LINEAR,
      }),
    } as never);

    // Normal map texture (RGBA FLOAT, LINEAR, CLAMP)
    this.normalTextureInternal = new Texture({
      context: this.scene.context as unknown as object,
      width: RESOLUTION,
      height: RESOLUTION,
      pixelFormat: PixelFormat.RGBA,
      pixelDatatype: PixelDatatype.FLOAT,
      sampler: new Sampler({
        wrapS: TextureWrap.CLAMP_TO_EDGE,
        wrapT: TextureWrap.CLAMP_TO_EDGE,
        minificationFilter: TextureMinificationFilter.LINEAR,
        magnificationFilter: TextureMagnificationFilter.LINEAR,
      }),
    } as never);

    // 8-bit normal preview target + framebuffer for readback
    this.normalPreviewTexture = new Texture({
      context: context as unknown as object,
      width: PREVIEW_SIZE,
      height: PREVIEW_SIZE,
      pixelFormat: PixelFormat.RGBA,
      pixelDatatype: PixelDatatype.UNSIGNED_BYTE,
      sampler: nearestClamp,
    });
    this.normalPreviewFramebuffer = new Framebuffer({
      context: context as unknown as object,
      colorTextures: [this.normalPreviewTexture],
      destroyAttachments: false,
    });

    // Seed ping phase texture with random phases
    const phaseArray = new Float32Array(RESOLUTION * RESOLUTION * 4);
    for (let i = 0; i < RESOLUTION * RESOLUTION; i++) {
      phaseArray[i * 4] = Math.random() * 2.0 * Math.PI;
    }
    this.pingPhaseTexture = new Texture({
      context: context as unknown as object,
      width: RESOLUTION,
      height: RESOLUTION,
      pixelFormat: PixelFormat.RGBA,
      pixelDatatype: PixelDatatype.FLOAT,
      source: { arrayBufferView: phaseArray, width: RESOLUTION, height: RESOLUTION },
      sampler: new Sampler({
        wrapS: TextureWrap.CLAMP_TO_EDGE,
        wrapT: TextureWrap.CLAMP_TO_EDGE,
        minificationFilter: TextureMinificationFilter.NEAREST,
        magnificationFilter: TextureMagnificationFilter.NEAREST,
      }),
    } as never);

    // Initial spectrum compute command
    this.initialSpectrumCommand = new ComputeCommand({
      fragmentShaderSource: INITIAL_SPECTRUM_FRAG,
      outputTexture: this.initialSpectrumTexture,
      persists: true,
      owner: this,
      uniformMap: {
        u_wind: () => new Cartesian2(this.windX, this.windY),
        u_resolution: () => RESOLUTION,
        u_size: () => this.size,
      },
    });

    // Phase ping-pong commands
    this.phasePingToPong = this.makePhaseCommand(() => this.pingPhaseTexture, this.pongPhaseTexture);
    this.phasePongToPing = this.makePhaseCommand(() => this.pongPhaseTexture, this.pingPhaseTexture);

    // Spectrum command
    this.spectrumCommand = new ComputeCommand({
      fragmentShaderSource: SPECTRUM_FRAG,
      outputTexture: this.spectrumTexture,
      persists: true,
      owner: this,
      uniformMap: {
        u_initialSpectrum: () => this.initialSpectrumTexture,
        u_phases: () => (this.pingPhase ? this.pingPhaseTexture : this.pongPhaseTexture),
        u_resolution: () => RESOLUTION,
        u_size: () => this.size,
        u_choppiness: () => this.choppiness,
      },
    });

    // FFT commands (must be created AFTER spectrumTexture and transform textures exist)
    this.fftCommands = createFftCommands({
      spectrumTexture: this.spectrumTexture,
      pingTexture: this.pingTransformTexture,
      pongTexture: this.pongTransformTexture,
      displacementTexture: this.displacementTextureInternal,
      owner: this,
    });

    // Preview command: tone-map the displacement texture into the 8-bit preview target.
    // Must be created AFTER displacementTextureInternal exists.
    this.previewCommand = new ComputeCommand({
      fragmentShaderSource: PREVIEW_TONEMAP_FRAG,
      outputTexture: this.previewTexture,
      persists: true,
      owner: this,
      uniformMap: {
        u_source: () => this.displacementTextureInternal,
        u_scale: () => new Cartesian3(5.0, 5.0, 5.0),
        u_bias: () => new Cartesian3(0.5, 0.5, 0.5),
      },
    });

    // Normal map compute command: samples displacement, writes normals.
    this.normalCommand = new ComputeCommand({
      fragmentShaderSource: NORMAL_MAP_FRAG,
      outputTexture: this.normalTextureInternal,
      persists: true,
      owner: this,
      uniformMap: {
        u_displacementMap: () => this.displacementTextureInternal,
        u_resolution: () => RESOLUTION,
        u_size: () => this.size,
      },
    });

    // Normal preview command: tone-map normals into the 8-bit normal preview target.
    this.normalPreviewCommand = new ComputeCommand({
      fragmentShaderSource: PREVIEW_TONEMAP_FRAG,
      outputTexture: this.normalPreviewTexture,
      persists: true,
      owner: this,
      uniformMap: {
        u_source: () => this.normalTextureInternal,
        u_scale: () => new Cartesian3(0.5, 0.5, 0.5),
        u_bias: () => new Cartesian3(0.5, 0.5, 0.5),
      },
    });
  }

  /** Public getter for the displacement texture (used by subproject 3 geometry). */
  get displacementTexture(): Texture {
    return this.displacementTextureInternal;
  }

  /** Public getter for the normal map texture. */
  get normalTexture(): Texture {
    return this.normalTextureInternal;
  }

  /** Helper to create an RGBA FLOAT texture with the given wrap mode. */
  private makeFloatTexture(wrap: TextureWrap): Texture {
    return new Texture({
      context: this.scene.context as unknown as object,
      width: RESOLUTION,
      height: RESOLUTION,
      pixelFormat: PixelFormat.RGBA,
      pixelDatatype: PixelDatatype.FLOAT,
      sampler: new Sampler({
        wrapS: wrap,
        wrapT: wrap,
        minificationFilter: TextureMinificationFilter.NEAREST,
        magnificationFilter: TextureMagnificationFilter.NEAREST,
      }),
    } as never);
  }

  /** Helper to create a phase ping-pong compute command. */
  private makePhaseCommand(input: () => Texture, output: Texture): ComputeCommand {
    return new ComputeCommand({
      fragmentShaderSource: PHASE_FRAG,
      outputTexture: output,
      persists: true,
      owner: this,
      uniformMap: {
        u_phases: input,
        u_deltaTime: () => 1.0 / 60.0,
        u_resolution: () => RESOLUTION,
        u_size: () => this.size,
      },
    });
  }

  /** Cesium primitive hook: enqueue compute work for this frame. */
  update(frameState: { commandList: unknown[] }): void {
    if (this.destroyed) {
      return;
    }
    const list = frameState.commandList;
    if (this.spectrumChanged) {
      list.push(this.initialSpectrumCommand);
      this.spectrumChanged = false;
    }
    // Phase ping-pong: read current, write the other, then flip
    list.push(this.pingPhase ? this.phasePingToPong : this.phasePongToPing);
    this.pingPhase = !this.pingPhase;
    list.push(this.spectrumCommand);
    for (const cmd of this.fftCommands) {
      list.push(cmd);
    }
    list.push(this.normalCommand);
    list.push(this.previewCommand);
    list.push(this.normalPreviewCommand);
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

  /** Read the normal preview target back to CPU (RGBA bytes, bottom-up rows). */
  renderNormalPreview(): Uint8Array {
    if (this.destroyed) {
      throw new Error('OceanSimulator.renderNormalPreview: simulator is destroyed');
    }
    return this.scene.context.readPixels({
      framebuffer: this.normalPreviewFramebuffer,
      width: PREVIEW_SIZE,
      height: PREVIEW_SIZE,
    });
  }

  setWind(x: number, y: number): void {
    this.windX = x;
    this.windY = y;
    this.spectrumChanged = true;
  }

  setSize(s: number): void {
    this.size = s;
    this.spectrumChanged = true;
  }

  setChoppiness(c: number): void {
    this.choppiness = c;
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
    if (this.normalPreviewFramebuffer) this.normalPreviewFramebuffer.destroy();
    if (this.normalPreviewTexture) this.normalPreviewTexture.destroy();
    if (this.initialSpectrumTexture) this.initialSpectrumTexture.destroy();
    if (this.pingPhaseTexture) this.pingPhaseTexture.destroy();
    if (this.pongPhaseTexture) this.pongPhaseTexture.destroy();
    if (this.spectrumTexture) this.spectrumTexture.destroy();
    if (this.pingTransformTexture) this.pingTransformTexture.destroy();
    if (this.pongTransformTexture) this.pongTransformTexture.destroy();
    if (this.displacementTextureInternal) this.displacementTextureInternal.destroy();
    if (this.normalTextureInternal) this.normalTextureInternal.destroy();
    this.destroyed = true;
  }
}
