shader_type spatial;
render_mode cull_disabled, diffuse_lambert_wrap, specular_disabled;

uniform bool wind_enabled = true;

void vertex() {
    if (wind_enabled) {
        vec3 wind = vec3(0.894427, 0.0, 0.447214);
        vec3 world = (MODEL_MATRIX * vec4(VERTEX, 1.0)).xyz;
        float gust = sin(dot(world.xz, wind.xz) * 0.41 - TIME * 1.68);
        float flutter = sin(world.x * 1.9 + world.y * 2.3 + world.z - TIME * 4.1);
        float height = max(VERTEX.y - 0.35, 0.0);
        // Alpha is flexibility, not opacity. Hanging willow leaves move below the crown.
        float sway = height * 0.013 * (0.4 + gust) + COLOR.a * (0.043 * gust + 0.022 * flutter);
        VERTEX += normalize(transpose(mat3(MODEL_MATRIX)) * wind) * sway;
    }
}

void fragment() {
    ALBEDO = COLOR.rgb;
    ROUGHNESS = 1.0;
    // Soft skylight in the underside of the canopy, without brightening bark.
    EMISSION = COLOR.rgb * COLOR.a * 0.09;
}
