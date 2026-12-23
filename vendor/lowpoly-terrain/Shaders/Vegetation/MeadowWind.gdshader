shader_type spatial;
render_mode cull_disabled;

uniform vec3 bend;

void vertex() {
    // Sample a shared moving gust at the instance base. The height mask
    // keeps every trunk foot and the buried endpoints of grass blades fixed.
    vec2 origin = MODEL_MATRIX[3].xz;
    vec2 wind = vec2(0.894427, 0.447214);
    float h = clamp(VERTEX.y / bend.x, 0.0, 1.0);
    float gust = sin(dot(origin, wind) * 0.58 - TIME * 1.75);
    float sway = sin(TIME * bend.z + dot(origin, vec2(0.91, 1.23)));
    float motion = (0.28 + 0.49 * gust + 0.23 * sway) * bend.y * h * h;
    // MultiMesh instances have random yaw and uniform scale. Project the
    // world wind into their local axes so neighbouring crowns lean together.
    vec3 local_wind = normalize(transpose(mat3(MODEL_MATRIX)) * vec3(wind.x, 0.0, wind.y));
    VERTEX += local_wind * motion;
}

void fragment() {
    ALBEDO = COLOR.rgb;
    ROUGHNESS = 1.0;
}
