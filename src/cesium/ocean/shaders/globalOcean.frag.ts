// Global ocean shell fragment shader: world-space Fresnel + sun specular.
export const GLOBAL_OCEAN_FRAG = /* glsl */ `
in vec3 v_worldPos;

uniform vec3 u_oceanColor;
uniform vec3 u_skyColor;
uniform float u_exposure;

void main() {
  vec3 normal = normalize(v_worldPos);                       // sphere normal
  vec3 view = normalize(czm_viewerPositionWC - v_worldPos);
  vec3 sun = normalize(czm_lightDirectionWC);

  float fresnel = 0.02 + 0.98 * pow(1.0 - max(dot(normal, view), 0.0), 5.0);
  float ndl = clamp(dot(normal, sun), 0.0, 1.0);
  vec3 h = normalize(view + sun);
  float spec = pow(max(dot(normal, h), 0.0), 200.0) * ndl;

  vec3 color = mix(u_oceanColor * (0.3 + 0.7 * ndl), u_skyColor, fresnel) + vec3(spec);
  color = vec3(1.0) - exp(-color * u_exposure);

  out_FragColor = vec4(color, 1.0);
}
`;
