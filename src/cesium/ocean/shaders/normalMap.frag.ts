// Normal map from the displacement map (horizontal + vertical displacements).
// Ported from waves-master NORMAL_MAP_FRAGMENT_SOURCE.
export const NORMAL_MAP_FRAG = `
in vec2 v_textureCoordinates;

uniform sampler2D u_displacementMap;
uniform float u_resolution;
uniform float u_size;

void main() {
    float texel = 1.0 / u_resolution;
    float texelSize = u_size / u_resolution;

    vec3 center = texture(u_displacementMap, v_textureCoordinates).rgb;
    vec3 right = vec3(texelSize, 0.0, 0.0) + texture(u_displacementMap, v_textureCoordinates + vec2(texel, 0.0)).rgb - center;
    vec3 left = vec3(-texelSize, 0.0, 0.0) + texture(u_displacementMap, v_textureCoordinates + vec2(-texel, 0.0)).rgb - center;
    vec3 top = vec3(0.0, 0.0, -texelSize) + texture(u_displacementMap, v_textureCoordinates + vec2(0.0, -texel)).rgb - center;
    vec3 bottom = vec3(0.0, 0.0, texelSize) + texture(u_displacementMap, v_textureCoordinates + vec2(0.0, texel)).rgb - center;

    vec3 topRight = cross(right, top);
    vec3 topLeft = cross(top, left);
    vec3 bottomLeft = cross(left, bottom);
    vec3 bottomRight = cross(bottom, right);

    out_FragColor = vec4(normalize(topRight + topLeft + bottomLeft + bottomRight), 1.0);
}
`;
