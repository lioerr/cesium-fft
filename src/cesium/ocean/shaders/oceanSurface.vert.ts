// Ocean surface vertex shader: tiled FFT displacement over the patch.
export const OCEAN_SURFACE_VERT = /* glsl */ `
in vec3 a_position;   // patch-local ENU metres (east, north, up=0)
in vec2 a_uv;         // [0,1] across the patch

out vec2 v_uv;        // tiled sample coordinate (for the normal map)
out vec2 v_maskUv;    // untiled [0,1] (for the coastline mask)
out vec3 v_positionENU;

uniform sampler2D u_displacementMap;
uniform float u_size;       // FFT domain size in metres (store 'size')
uniform float u_patchSize;  // PATCH_SIZE metres
uniform float u_amplitude;  // displacement gain

void main() {
  float tiles = u_patchSize / u_size;
  vec2 sampleUv = a_uv * tiles;            // REPEAT wrap -> seamless tiling
  vec3 d = texture(u_displacementMap, sampleUv).rgb * u_amplitude;
  // waves-master convention: x=east, y=up, z=north -> ENU (east, north, up)
  vec3 disp = vec3(d.r, d.b, d.g);
  vec3 positionENU = a_position + disp;
  v_uv = sampleUv;
  v_maskUv = a_uv;
  v_positionENU = positionENU;
  gl_Position = czm_modelViewProjection * vec4(positionENU, 1.0);
}
`;
