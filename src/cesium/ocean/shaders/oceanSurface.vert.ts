// Ocean surface vertex shader. Task 1: flat projection only.
export const OCEAN_SURFACE_VERT = /* glsl */ `
in vec3 a_position;   // patch-local ENU metres (east, north, up=0)
in vec2 a_uv;         // [0,1] across the patch

out vec2 v_uv;
out vec2 v_maskUv;
out vec3 v_positionENU;

void main() {
  vec3 positionENU = a_position;
  v_uv = a_uv;
  v_maskUv = a_uv;
  v_positionENU = positionENU;
  gl_Position = czm_modelViewProjection * vec4(positionENU, 1.0);
}
`;
