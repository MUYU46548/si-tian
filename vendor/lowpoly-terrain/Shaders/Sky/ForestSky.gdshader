shader_type sky;

uniform vec3 high : source_color = vec3(0.15, 0.60, 0.93);
uniform vec3 low : source_color = vec3(0.94, 0.95, 0.79);
uniform vec3 ivory : source_color = vec3(1.0, 0.98, 0.90);

float hash2(vec2 p) {
    vec3 h = fract(p.xyx * vec3(0.1031, 0.1137, 0.0973));
    h += dot(h, h.yzx + 19.19);
    return fract((h.x + h.y) * h.z);
}

float patch(vec2 p) {
    vec2 a = floor(p);
    vec2 b = smoothstep(vec2(0.0), vec2(1.0), fract(p));
    return mix(mix(hash2(a), hash2(a+vec2(1,0)), b.x),
               mix(hash2(a+vec2(0,1)), hash2(a+vec2(1,1)), b.x), b.y);
}

void sky() {
    float h = max(EYEDIR.y, 0.0);
    vec3 air = mix(low, high, smoothstep(0.0, 0.72, pow(h, 0.68)));
    vec2 p = 1.55 * EYEDIR.xz / (h + 0.14);
    float field = patch(p) + 0.38 * patch(p*3.0) + 0.14 * patch(p*8.0);
    float cloud = smoothstep(0.91, 0.94, field) * smoothstep(0.04, 0.19, h);
    vec3 shade = mix(low*0.89, ivory, smoothstep(0.94, 1.02, field));
    COLOR = mix(air, shade, cloud);
    if (LIGHT0_ENABLED) {
        float sun = max(dot(EYEDIR, LIGHT0_DIRECTION), 0.0);
        COLOR += ivory * (0.38*pow(sun, 18.0) + 0.42*pow(sun, 120.0) + smoothstep(0.998,0.9985,sun));
    }
}
