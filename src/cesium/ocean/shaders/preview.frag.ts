// Debug preview fragment shader. Samples a source texture and maps it into a
// visible 0..1 RGB range via u_scale / u_bias. For Task 1 there is no source yet,
// so the skeleton variant writes a UV gradient to prove the display path.
export const PREVIEW_GRADIENT_FRAG = `
in vec2 v_textureCoordinates;
void main() {
    out_FragColor = vec4(v_textureCoordinates, 0.0, 1.0);
}
`;

// Used from Task 3 onward to preview real float textures.
export const PREVIEW_TONEMAP_FRAG = `
uniform sampler2D u_source;
uniform vec3 u_scale;
uniform vec3 u_bias;
in vec2 v_textureCoordinates;
void main() {
    vec3 c = texture(u_source, v_textureCoordinates).rgb * u_scale + u_bias;
    out_FragColor = vec4(clamp(c, 0.0, 1.0), 1.0);
}
`;
