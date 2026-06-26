import {
  Buffer,
  BufferUsage,
  Cartesian3,
  ComponentDatatype,
  DrawCommand,
  IndexDatatype,
  Matrix4,
  Pass,
  PrimitiveType,
  RenderState,
  ShaderProgram,
  VertexArray,
  type Scene,
} from 'cesium';
import {
  A_OVER_B_SQ,
  CUBE_FACE_RESOLUTION,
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
  }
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
