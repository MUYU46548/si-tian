shader_type spatial;
render_mode cull_disabled, diffuse_lambert, specular_disabled;

uniform float snowline = 9.0;
varying vec3 world;
varying float up;

void vertex() {
    world = (MODEL_MATRIX * vec4(VERTEX,1.0)).xyz;
    up = normalize(MODEL_NORMAL_MATRIX * NORMAL).y;
    float wind = sin(1.8*TIME + dot(world.xz,vec2(0.48,0.31)));
    VERTEX.x += wind * min(VERTEX.y*0.009,0.035);
}

float hash(vec2 p) {
    vec3 q = fract(p.xyx*vec3(0.113,0.137,0.147));
    q += dot(q,q.zxy+29.3);
    return fract((q.x+q.y)*q.z);
}
float patch(vec2 p) {
    vec2 c = floor(p);
    vec2 f = smoothstep(vec2(0),vec2(1),fract(p));
    return mix(mix(hash(c),hash(c+vec2(1,0)),f.x),mix(hash(c+vec2(0,1)),hash(c+1.0),f.x),f.y);
}
void fragment() {
    vec2 p = world.xz;
    vec2 q = p+world.y*vec2(0.27,-0.37);
    float broad = patch(q*0.33);
    float fine = patch(q*2.85);
    float scatter = 0.76*broad+0.24*fine;
    float altitude = world.y + 4.2*(scatter-0.5);
    float root = MODEL_MATRIX[3].y;
    float frost = smoothstep(snowline-1.0,snowline+6.0,mix(root,altitude,0.40));
    frost *= smoothstep(0.43,0.62,abs(up)+0.24*(scatter-0.5));
    vec3 snow = mix(vec3(0.51,0.62,0.78),vec3(0.79,0.84,0.93),scatter);
    ALBEDO = mix(COLOR.rgb,snow,frost);
    ROUGHNESS = 1.0;
}
