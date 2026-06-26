// Ocean surface fragment shader. Task 1: UV debug colour only.
export const OCEAN_SURFACE_FRAG = /* glsl */ `
in vec2 v_uv;
in vec2 v_maskUv;
in vec3 v_positionENU;

void main() {
  out_FragColor = vec4(v_uv, 0.5, 1.0);
}
`;
