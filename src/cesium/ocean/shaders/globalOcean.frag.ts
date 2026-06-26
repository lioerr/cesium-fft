// Global ocean shell fragment shader: world-space shading + coastline mask.
// Orbit realism: a broad rough-sea sunglint (not a mirror dot) plus a gentle
// low-frequency normal roughness so the sphere does not read as glass.
export const GLOBAL_OCEAN_FRAG = /* glsl */ `
in vec3 v_worldPos;

uniform vec3 u_oceanColor;
uniform vec3 u_skyColor;
uniform float u_exposure;
uniform sampler2D u_maskMap;
uniform float u_debugMode;
uniform vec3 u_tileColor;

const float PI = 3.141592653589793;
const float A_OVER_B_SQ = 1.0067394967422765;

// Compact 3D value noise for an irregular, non-mirror surface.
float hash13(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.yzx + 33.33);
  return fract((p.x + p.y) * p.z);
}
float vnoise(vec3 x) {
  vec3 i = floor(x);
  vec3 f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(hash13(i + vec3(0.0, 0.0, 0.0)), hash13(i + vec3(1.0, 0.0, 0.0)), f.x),
                 mix(hash13(i + vec3(0.0, 1.0, 0.0)), hash13(i + vec3(1.0, 1.0, 0.0)), f.x), f.y),
             mix(mix(hash13(i + vec3(0.0, 0.0, 1.0)), hash13(i + vec3(1.0, 0.0, 1.0)), f.x),
                 mix(hash13(i + vec3(0.0, 1.0, 1.0)), hash13(i + vec3(1.0, 1.0, 1.0)), f.x), f.y), f.z);
}

void main() {
  // --- coastline mask (geodetic lon/lat) ---
  float lon = atan(v_worldPos.y, v_worldPos.x);
  float pxy = sqrt(v_worldPos.x * v_worldPos.x + v_worldPos.y * v_worldPos.y);
  float lat = atan(A_OVER_B_SQ * v_worldPos.z, pxy);
  vec2 maskUv = vec2((lon + PI) / (2.0 * PI), (lat + 0.5 * PI) / PI);
  if (texture(u_maskMap, maskUv).r < 0.5) {
    discard;
  }

  if (u_debugMode > 0.5) {
    out_FragColor = vec4(u_tileColor, 1.0);
    return;
  }

  vec3 N = normalize(v_worldPos);
  vec3 Vd = normalize(czm_viewerPositionWC - v_worldPos);
  vec3 Ld = normalize(czm_lightDirectionWC);

  // Pole-safe tangent basis on the sphere.
  vec3 up = abs(N.z) < 0.99 ? vec3(0.0, 0.0, 1.0) : vec3(1.0, 0.0, 0.0);
  vec3 T = normalize(cross(up, N));
  vec3 Bt = cross(N, T);

  // Low-frequency normal roughness (features ~hundreds of km: smooth from orbit,
  // gentle swell when closer), 2 octaves. Breaks the mirror so the glint scatters.
  vec3 sp = N * 36.0;
  float e = 0.6;
  float n0 = vnoise(sp) + 0.5 * vnoise(sp * 2.03);
  float nT = (vnoise(sp + T * e) + 0.5 * vnoise((sp + T * e) * 2.03)) - n0;
  float nB = (vnoise(sp + Bt * e) + 0.5 * vnoise((sp + Bt * e) * 2.03)) - n0;
  N = normalize(N - (nT * T + nB * Bt) * 0.6);

  float ndl = clamp(dot(N, Ld), 0.0, 1.0);

  // Broad sunglint: rough GGX lobe (a rough sea spreads the reflection out).
  vec3 H = normalize(Vd + Ld);
  float ndh = max(dot(N, H), 0.0);
  float rough = 0.45;
  float alpha = rough * rough;
  float a2 = alpha * alpha;
  float denom = ndh * ndh * (a2 - 1.0) + 1.0;
  float glint = (a2 / (PI * denom * denom)) * ndl;

  // Schlick fresnel (water F0 ~ 0.02) — softened so the limb is not chrome.
  float fresnel = 0.02 + 0.98 * pow(1.0 - max(dot(N, Vd), 0.0), 5.0);

  vec3 water = u_oceanColor * (0.25 + 0.75 * ndl);
  vec3 color = mix(water, u_skyColor, fresnel * 0.6);
  color += u_skyColor * glint;

  color = vec3(1.0) - exp(-color * u_exposure);
  out_FragColor = vec4(color, 1.0);
}
`;
