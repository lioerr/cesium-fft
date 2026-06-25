import { ComputeCommand, type Texture } from 'cesium';
import { RESOLUTION } from './constants';
import { SUBTRANSFORM_FRAG } from './shaders/subtransform.frag';

const HORIZONTAL_FRAG = '#define HORIZONTAL\n' + SUBTRANSFORM_FRAG;
const VERTICAL_FRAG = SUBTRANSFORM_FRAG;

/**
 * Build the 18 ping-pong FFT sub-transform commands. Output of pass i feeds
 * pass i+1; first reads the spectrum, last writes the displacement texture.
 * Mirrors waves-master's scheduling exactly.
 */
export function createFftCommands(opts: {
  spectrumTexture: Texture;
  pingTexture: Texture;
  pongTexture: Texture;
  displacementTexture: Texture;
  owner: object;
}): ComputeCommand[] {
  const { spectrumTexture, pingTexture, pongTexture, displacementTexture, owner } = opts;
  const iterations = Math.log2(RESOLUTION) * 2; // 18
  const half = iterations / 2; // 9
  const commands: ComputeCommand[] = [];

  for (let i = 0; i < iterations; i++) {
    const horizontal = i < half;
    const subtransformSize = Math.pow(2, (i % half) + 1);

    let inputTexture: Texture;
    let outputTexture: Texture;
    if (i === 0) {
      inputTexture = spectrumTexture;
      outputTexture = pingTexture;
    } else if (i === iterations - 1) {
      inputTexture = iterations % 2 === 0 ? pingTexture : pongTexture;
      outputTexture = displacementTexture;
    } else if (i % 2 === 1) {
      inputTexture = pingTexture;
      outputTexture = pongTexture;
    } else {
      inputTexture = pongTexture;
      outputTexture = pingTexture;
    }

    commands.push(
      new ComputeCommand({
        fragmentShaderSource: horizontal ? HORIZONTAL_FRAG : VERTICAL_FRAG,
        outputTexture,
        persists: true,
        owner,
        uniformMap: {
          u_input: () => inputTexture,
          u_transformSize: () => RESOLUTION,
          u_subtransformSize: () => subtransformSize,
        },
      }),
    );
  }
  return commands;
}
