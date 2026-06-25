// Stockham FFT sub-transform pass. Ported from waves-master SUBTRANSFORM_FRAGMENT_SOURCE.
// Build two variants by prepending '#define HORIZONTAL\n' for the horizontal pass.
export const SUBTRANSFORM_FRAG = `
const float PI = 3.14159265359;

uniform sampler2D u_input;
uniform float u_transformSize;
uniform float u_subtransformSize;

in vec2 v_textureCoordinates;

vec2 multiplyComplex(vec2 a, vec2 b) {
    return vec2(a[0] * b[0] - a[1] * b[1], a[1] * b[0] + a[0] * b[1]);
}

void main() {
    #ifdef HORIZONTAL
    float index = v_textureCoordinates.x * u_transformSize - 0.5;
    #else
    float index = v_textureCoordinates.y * u_transformSize - 0.5;
    #endif

    float evenIndex = floor(index / u_subtransformSize) * (u_subtransformSize * 0.5) + mod(index, u_subtransformSize * 0.5);

    #ifdef HORIZONTAL
    vec4 even = texture(u_input, vec2(evenIndex + 0.5, gl_FragCoord.y) / u_transformSize).rgba;
    vec4 odd = texture(u_input, vec2(evenIndex + u_transformSize * 0.5 + 0.5, gl_FragCoord.y) / u_transformSize).rgba;
    #else
    vec4 even = texture(u_input, vec2(gl_FragCoord.x, evenIndex + 0.5) / u_transformSize).rgba;
    vec4 odd = texture(u_input, vec2(gl_FragCoord.x, evenIndex + u_transformSize * 0.5 + 0.5) / u_transformSize).rgba;
    #endif

    float twiddleArgument = -2.0 * PI * (index / u_subtransformSize);
    vec2 twiddle = vec2(cos(twiddleArgument), sin(twiddleArgument));

    vec2 outputA = even.xy + multiplyComplex(twiddle, odd.xy);
    vec2 outputB = even.zw + multiplyComplex(twiddle, odd.zw);

    out_FragColor = vec4(outputA, outputB);
}
`;
