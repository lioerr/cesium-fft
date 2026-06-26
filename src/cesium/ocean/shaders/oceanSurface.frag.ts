// Ocean surface fragment shader: Fresnel sky/ocean mix in the local ENU frame.
// Ported from waves-master/simulation.js OCEAN_FRAGMENT_SOURCE.
export const OCEAN_SURFACE_FRAG = /* glsl */ `
in vec2 v_uv;
in vec2 v_maskUv;
in vec3 v_positionENU;

uniform sampler2D u_normalMap;
uniform sampler2D u_maskMap;
uniform vec3 u_cameraPositionENU;
uniform vec3 u_oceanColor;
uniform vec3 u_skyColor;
uniform mat3 u_worldToEnu;
uniform float u_exposure;

vec3 hdr(vec3 color, float exposure) {
  return 1.0 - exp(-color * exposure);
}

void main() {
  vec3 n = texture(u_normalMap, v_uv).rgb;
  // waves-master convention: x=east, y=up, z=north -> ENU (east, north, up)
  vec3 normal = normalize(vec3(n.r, n.b, n.g));

  vec3 view = normalize(u_cameraPositionENU - v_positionENU);
  float fresnel = 0.02 + 0.98 * pow(1.0 - max(dot(normal, view), 0.0), 5.0);
  vec3 sky = fresnel * u_skyColor;

  vec3 sunENU = normalize(u_worldToEnu * czm_lightDirectionWC);
  float diffuse = clamp(dot(normal, sunENU), 0.0, 1.0);
  vec3 water = (1.0 - fresnel) * u_oceanColor * u_skyColor * diffuse;

  vec3 color = hdr(sky + water, u_exposure);

  float mask = texture(u_maskMap, v_maskUv).r; // 1 = sea, 0 = land
  if (mask < 0.01) {
    discard;
  }
  out_FragColor = vec4(color, mask);
}
`;
