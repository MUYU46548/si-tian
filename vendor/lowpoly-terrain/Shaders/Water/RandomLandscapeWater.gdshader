shader_type spatial;
render_mode unshaded, cull_back;

uniform float level = 0.0;
uniform vec3 sky_tint : source_color = vec3(0.55, 0.79, 0.96);
varying vec2 p;
varying float depth;

void vertex() {
    float surface = level + UV.x;
    depth = surface - VERTEX.y;
    p = VERTEX.xz;
    VERTEX.y = surface;
}

void fragment() {
    if (depth <= 0.0) { discard; }
    float phase = p.y * 3.2 - TIME * 1.2 + sin(p.x * 1.6 + p.y * 1.7);
    float wave = sin(phase) + cos(phase * 1.9 + p.x * 2.7 + TIME);
    float deep = smoothstep(0.0, 2.3, depth);
    vec3 pool = mix(vec3(0.32,0.67,0.56), vec3(0.04,0.32,0.42), deep);
    float fresnel = pow(1.0 - abs(dot(VIEW, (VIEW_MATRIX * vec4(0.,1.,0.,0.)).xyz)), 3.0);
    float glint = smoothstep(1.87,2.0,wave) * smoothstep(0.5,1.0,sin(p.y*18.0 + phase));
    float line = 1.0 - smoothstep(0.01,0.046,abs(depth - 0.09 - 0.025 * wave));
    vec3 water = mix(pool, sky_tint, 0.16 + 0.68 * fresnel) + wave * 0.012;
    ALBEDO = mix(water, vec3(0.92,0.98,1.0), max(glint,line * 0.53));
}
