// Global ocean shell vertex shader: project ECEF world positions.
export const GLOBAL_OCEAN_VERT = /* glsl */ `
in vec3 a_position;   // ECEF world position (sea level + offset)

out vec3 v_worldPos;

void main() {
  v_worldPos = a_position;
  gl_Position = czm_modelViewProjection * vec4(a_position, 1.0);
}
`;
