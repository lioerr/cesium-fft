// Global ocean shell fragment shader. Task 1: solid colour.
export const GLOBAL_OCEAN_FRAG = /* glsl */ `
in vec3 v_worldPos;

void main() {
  out_FragColor = vec4(0.0, 0.05, 0.08, 1.0);
}
`;
