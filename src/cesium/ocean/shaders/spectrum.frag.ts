// Combine initial spectrum + phase + choppiness into the time-varying complex
// spectrum (packs hX, h, hZ). Ported from waves-master SPECTRUM_FRAGMENT_SOURCE.
export const SPECTRUM_FRAG = `
const float PI = 3.14159265359;
const float G = 9.81;
const float KM = 370.0;

in vec2 v_textureCoordinates;

uniform float u_size;
uniform float u_resolution;
uniform sampler2D u_phases;
uniform sampler2D u_initialSpectrum;
uniform float u_choppiness;

vec2 multiplyComplex(vec2 a, vec2 b) {
    return vec2(a[0] * b[0] - a[1] * b[1], a[1] * b[0] + a[0] * b[1]);
}
vec2 multiplyByI(vec2 z) { return vec2(-z[1], z[0]); }

void main() {
    vec2 coordinates = gl_FragCoord.xy - 0.5;
    float n = (coordinates.x < u_resolution * 0.5) ? coordinates.x : coordinates.x - u_resolution;
    float m = (coordinates.y < u_resolution * 0.5) ? coordinates.y : coordinates.y - u_resolution;
    vec2 waveVector = (2.0 * PI * vec2(n, m)) / u_size;

    float phase = texture(u_phases, v_textureCoordinates).r;
    vec2 phaseVector = vec2(cos(phase), sin(phase));

    vec2 h0 = texture(u_initialSpectrum, v_textureCoordinates).rg;
    vec2 h0Star = texture(u_initialSpectrum, vec2(1.0 - v_textureCoordinates + 1.0 / u_resolution)).rg;
    h0Star.y *= -1.0;

    vec2 h = multiplyComplex(h0, phaseVector) + multiplyComplex(h0Star, vec2(phaseVector.x, -phaseVector.y));

    vec2 hX = -multiplyByI(h * (waveVector.x / length(waveVector))) * u_choppiness;
    vec2 hZ = -multiplyByI(h * (waveVector.y / length(waveVector))) * u_choppiness;

    if (waveVector.x == 0.0 && waveVector.y == 0.0) {
        h = vec2(0.0);
        hX = vec2(0.0);
        hZ = vec2(0.0);
    }
    out_FragColor = vec4(hX + multiplyByI(h), hZ);
}
`;
