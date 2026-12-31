/// Convert a single sRGB channel [0, 1] into linear color space for Three.js PBR rendering.
#[inline]
fn srgb_channel_to_linear(c: f32) -> f32 {
    if c <= 0.04045 {
        c / 12.92
    } else {
        ((c + 0.055) / 1.055).powf(2.4)
    }
}

/// Convert a 0xRRGGBB hex color into linear float [r, g, b].
#[inline]
pub fn hex_rgb(hex: u32) -> [f32; 3] {
    let r = ((hex >> 16) & 0xFF) as f32 / 255.0;
    let g = ((hex >> 8) & 0xFF) as f32 / 255.0;
    let b = (hex & 0xFF) as f32 / 255.0;
    [
        srgb_channel_to_linear(r),
        srgb_channel_to_linear(g),
        srgb_channel_to_linear(b),
    ]
}

/// Slightly scale a linear RGB color to create subtle architectural face variation / shading.
#[inline]
pub fn shade_rgb(c: [f32; 3], factor: f32) -> [f32; 3] {
    [
        (c[0] * factor).clamp(0.0, 1.0),
        (c[1] * factor).clamp(0.0, 1.0),
        (c[2] * factor).clamp(0.0, 1.0),
    ]
}

#[inline]
fn sub(a: [f32; 3], b: [f32; 3]) -> [f32; 3] {
    [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}

#[inline]
fn cross(a: [f32; 3], b: [f32; 3]) -> [f32; 3] {
    [
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
    ]
}

#[inline]
fn dot(a: [f32; 3], b: [f32; 3]) -> f32 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}

#[inline]
fn normalize(v: [f32; 3]) -> [f32; 3] {
    let len_sq = v[0] * v[0] + v[1] * v[1] + v[2] * v[2];
    if len_sq <= 1e-10 {
        [0.0, 1.0, 0.0]
    } else {
        let inv = len_sq.sqrt().recip();
        [v[0] * inv, v[1] * inv, v[2] * inv]
    }
}

/// Flat-shaded indexed vertex mesh builder outputting buffers directly consumable by Three.js.
#[derive(Clone, Debug, Default)]
pub struct MeshBuilder {
    pub positions: Vec<f32>,
    pub normals: Vec<f32>,
    pub colors: Vec<f32>,
    pub indices: Vec<u32>,
}

impl MeshBuilder {
    pub fn with_capacity(vertices: usize, indices: usize) -> Self {
        Self {
            positions: Vec::with_capacity(vertices * 3),
            normals: Vec::with_capacity(vertices * 3),
            colors: Vec::with_capacity(vertices * 3),
            indices: Vec::with_capacity(indices),
        }
    }

    #[inline]
    pub fn vertex_count(&self) -> usize {
        self.positions.len() / 3
    }

    #[inline]
    pub fn triangle_count(&self) -> usize {
        self.indices.len() / 3
    }

    #[inline]
    fn push_vertex(&mut self, p: [f32; 3], n: [f32; 3], c: [f32; 3]) -> u32 {
        let idx = (self.positions.len() / 3) as u32;
        self.positions.extend_from_slice(&p);
        self.normals.extend_from_slice(&n);
        self.colors.extend_from_slice(&c);
        idx
    }

    /// Add a single triangle with automatic CCW winding oriented toward `normal_hint`.
    pub fn add_tri_oriented(
        &mut self,
        a: [f32; 3],
        b: [f32; 3],
        c: [f32; 3],
        normal_hint: [f32; 3],
        color: [f32; 3],
    ) {
        let raw_n = cross(sub(b, a), sub(c, a));
        let (p1, p2, n) = if dot(raw_n, normal_hint) >= 0.0 {
            (b, c, normalize(raw_n))
        } else {
            (c, b, normalize([-raw_n[0], -raw_n[1], -raw_n[2]]))
        };
        let i0 = self.push_vertex(a, n, color);
        let i1 = self.push_vertex(p1, n, color);
        let i2 = self.push_vertex(p2, n, color);
        self.indices.extend_from_slice(&[i0, i1, i2]);
    }

    /// Add a flat quad oriented toward `normal_hint` (vertices ordered sequentially around perimeter).
    pub fn add_quad_oriented(
        &mut self,
        a: [f32; 3],
        b: [f32; 3],
        c: [f32; 3],
        d: [f32; 3],
        normal_hint: [f32; 3],
        color: [f32; 3],
    ) {
        let raw_n = cross(sub(b, a), sub(c, a));
        let (v0, v1, v2, v3, n) = if dot(raw_n, normal_hint) >= 0.0 {
            (a, b, c, d, normalize(raw_n))
        } else {
            (a, d, c, b, normalize([-raw_n[0], -raw_n[1], -raw_n[2]]))
        };
        let i0 = self.push_vertex(v0, n, color);
        let i1 = self.push_vertex(v1, n, color);
        let i2 = self.push_vertex(v2, n, color);
        let i3 = self.push_vertex(v3, n, color);
        self.indices.extend_from_slice(&[i0, i1, i2, i0, i2, i3]);
    }

    /// Horizontal upward-facing rectangle covering [x0, x1] x [z0, z1] at height `y`.
    #[inline]
    pub fn add_rect_xz(&mut self, x0: f32, z0: f32, x1: f32, z1: f32, y: f32, color: [f32; 3]) {
        if x1 <= x0 || z1 <= z0 {
            return;
        }
        let a = [x0, y, z0];
        let b = [x0, y, z1];
        let c = [x1, y, z1];
        let d = [x1, y, z0];
        let n = [0.0, 1.0, 0.0];
        let i0 = self.push_vertex(a, n, color);
        let i1 = self.push_vertex(b, n, color);
        let i2 = self.push_vertex(c, n, color);
        let i3 = self.push_vertex(d, n, color);
        self.indices.extend_from_slice(&[i0, i1, i2, i0, i2, i3]);
    }

    /// Axis-aligned box spanning [x0, x1] x [y0, y1] x [z0, z1], omitting the hidden bottom face.
    pub fn add_box_bounds(
        &mut self,
        x0: f32,
        y0: f32,
        z0: f32,
        x1: f32,
        y1: f32,
        z1: f32,
        side_color: [f32; 3],
        top_color: [f32; 3],
    ) {
        if x1 <= x0 || y1 <= y0 || z1 <= z0 {
            return;
        }
        // Top (+Y)
        self.add_rect_xz(x0, z0, x1, z1, y1, top_color);

        // Front (+Z)
        self.add_quad_oriented(
            [x0, y1, z1],
            [x0, y0, z1],
            [x1, y0, z1],
            [x1, y1, z1],
            [0.0, 0.0, 1.0],
            shade_rgb(side_color, 1.0),
        );
        // Back (-Z)
        self.add_quad_oriented(
            [x1, y1, z0],
            [x1, y0, z0],
            [x0, y0, z0],
            [x0, y1, z0],
            [0.0, 0.0, -1.0],
            shade_rgb(side_color, 0.90),
        );
        // Right (+X)
        self.add_quad_oriented(
            [x1, y1, z1],
            [x1, y0, z1],
            [x1, y0, z0],
            [x1, y1, z0],
            [1.0, 0.0, 0.0],
            shade_rgb(side_color, 0.96),
        );
        // Left (-X)
        self.add_quad_oriented(
            [x0, y1, z0],
            [x0, y0, z0],
            [x0, y0, z1],
            [x0, y1, z1],
            [-1.0, 0.0, 0.0],
            shade_rgb(side_color, 0.87),
        );
    }

    /// Center-aligned box with base at `base_y`.
    #[inline]
    pub fn add_box_centered(
        &mut self,
        cx: f32,
        base_y: f32,
        cz: f32,
        w: f32,
        h: f32,
        d: f32,
        side_color: [f32; 3],
        top_color: [f32; 3],
    ) {
        self.add_box_bounds(
            cx - w * 0.5,
            base_y,
            cz - d * 0.5,
            cx + w * 0.5,
            base_y + h,
            cz + d * 0.5,
            side_color,
            top_color,
        );
    }

    /// Low-poly gabled (pitched) roof aligned along either the X or Z ridge axis.
    pub fn add_gable_roof(
        &mut self,
        x0: f32,
        z0: f32,
        x1: f32,
        z1: f32,
        base_y: f32,
        ridge_h: f32,
        along_x: bool,
        roof_color: [f32; 3],
        gable_color: [f32; 3],
    ) {
        let top_y = base_y + ridge_h;
        if along_x {
            let mz = (z0 + z1) * 0.5;
            // North slope (-Z)
            self.add_quad_oriented(
                [x0, base_y, z0],
                [x1, base_y, z0],
                [x1, top_y, mz],
                [x0, top_y, mz],
                [0.0, 1.0, -1.0],
                shade_rgb(roof_color, 0.94),
            );
            // South slope (+Z)
            self.add_quad_oriented(
                [x1, base_y, z1],
                [x0, base_y, z1],
                [x0, top_y, mz],
                [x1, top_y, mz],
                [0.0, 1.0, 1.0],
                shade_rgb(roof_color, 1.04),
            );
            // West gable (-X)
            self.add_tri_oriented(
                [x0, base_y, z0],
                [x0, top_y, mz],
                [x0, base_y, z1],
                [-1.0, 0.0, 0.0],
                shade_rgb(gable_color, 0.88),
            );
            // East gable (+X)
            self.add_tri_oriented(
                [x1, base_y, z1],
                [x1, top_y, mz],
                [x1, base_y, z0],
                [1.0, 0.0, 0.0],
                shade_rgb(gable_color, 0.96),
            );
        } else {
            let mx = (x0 + x1) * 0.5;
            // West slope (-X)
            self.add_quad_oriented(
                [x0, base_y, z1],
                [x0, base_y, z0],
                [mx, top_y, z0],
                [mx, top_y, z1],
                [-1.0, 1.0, 0.0],
                shade_rgb(roof_color, 0.92),
            );
            // East slope (+X)
            self.add_quad_oriented(
                [x1, base_y, z0],
                [x1, base_y, z1],
                [mx, top_y, z1],
                [mx, top_y, z0],
                [1.0, 1.0, 0.0],
                shade_rgb(roof_color, 1.04),
            );
            // North gable (-Z)
            self.add_tri_oriented(
                [x1, base_y, z0],
                [mx, top_y, z0],
                [x0, base_y, z0],
                [0.0, 0.0, -1.0],
                shade_rgb(gable_color, 0.90),
            );
            // South gable (+Z)
            self.add_tri_oriented(
                [x0, base_y, z1],
                [mx, top_y, z1],
                [x1, base_y, z1],
                [0.0, 0.0, 1.0],
                shade_rgb(gable_color, 1.0),
            );
        }
    }

    /// Low-poly four-sided hipped pyramid roof (great for clock towers & campus pavilions).
    pub fn add_pyramid_roof(
        &mut self,
        x0: f32,
        z0: f32,
        x1: f32,
        z1: f32,
        base_y: f32,
        height: f32,
        color: [f32; 3],
    ) {
        let apex = [(x0 + x1) * 0.5, base_y + height, (z0 + z1) * 0.5];
        self.add_tri_oriented(
            [x0, base_y, z1],
            [x1, base_y, z1],
            apex,
            [0.0, 1.0, 1.0],
            shade_rgb(color, 1.04),
        );
        self.add_tri_oriented(
            [x1, base_y, z1],
            [x1, base_y, z0],
            apex,
            [1.0, 1.0, 0.0],
            shade_rgb(color, 0.98),
        );
        self.add_tri_oriented(
            [x1, base_y, z0],
            [x0, base_y, z0],
            apex,
            [0.0, 1.0, -1.0],
            shade_rgb(color, 0.91),
        );
        self.add_tri_oriented(
            [x0, base_y, z0],
            [x0, base_y, z1],
            apex,
            [-1.0, 1.0, 0.0],
            shade_rgb(color, 0.87),
        );
    }

    /// Vertical prism with `sides` faces (used for trunks, fountain basins, monuments).
    pub fn add_prism(
        &mut self,
        cx: f32,
        base_y: f32,
        cz: f32,
        radius_bottom: f32,
        radius_top: f32,
        height: f32,
        sides: usize,
        side_color: [f32; 3],
        cap_color: [f32; 3],
    ) {
        let sides = sides.max(3);
        let top_y = base_y + height;
        let step = std::f32::consts::TAU / sides as f32;
        for i in 0..sides {
            let a0 = i as f32 * step;
            let a1 = (i + 1) as f32 * step;
            let (s0, c0) = a0.sin_cos();
            let (s1, c1) = a1.sin_cos();
            let b0 = [cx + c0 * radius_bottom, base_y, cz + s0 * radius_bottom];
            let b1 = [cx + c1 * radius_bottom, base_y, cz + s1 * radius_bottom];
            let t0 = [cx + c0 * radius_top, top_y, cz + s0 * radius_top];
            let t1 = [cx + c1 * radius_top, top_y, cz + s1 * radius_top];
            let mid_ang = (a0 + a1) * 0.5;
            let (ms, mc) = mid_ang.sin_cos();
            let shade = 0.90 + 0.14 * (mc * 0.6 + ms * 0.4 + 1.0) * 0.5;
            self.add_quad_oriented(b0, b1, t1, t0, [mc, 0.2, ms], shade_rgb(side_color, shade));
            if radius_top > 0.01 {
                self.add_tri_oriented(
                    [cx, top_y, cz],
                    t1,
                    t0,
                    [0.0, 1.0, 0.0],
                    cap_color,
                );
            }
        }
    }

    /// Low-poly faceted sphere / crown approximation (stylized foliage canopy).
    pub fn add_canopy_cluster(
        &mut self,
        cx: f32,
        cy: f32,
        cz: f32,
        radius_xz: f32,
        radius_y: f32,
        color: [f32; 3],
    ) {
        let sides = 6;
        let step = std::f32::consts::TAU / sides as f32;
        let top = [cx, cy + radius_y, cz];
        let bot = [cx, cy - radius_y * 0.72, cz];
        let upper_y = cy + radius_y * 0.22;
        let lower_y = cy - radius_y * 0.22;

        for i in 0..sides {
            let a0 = i as f32 * step;
            let a1 = (i + 1) as f32 * step;
            let a0l = a0 + step * 0.5;
            let a1l = a1 + step * 0.5;

            let u0 = [cx + a0.cos() * radius_xz, upper_y, cz + a0.sin() * radius_xz];
            let u1 = [cx + a1.cos() * radius_xz, upper_y, cz + a1.sin() * radius_xz];
            let l0 = [cx + a0l.cos() * radius_xz * 0.92, lower_y, cz + a0l.sin() * radius_xz * 0.92];
            let l1 = [cx + a1l.cos() * radius_xz * 0.92, lower_y, cz + a1l.sin() * radius_xz * 0.92];

            let mid_ang = (a0 + a1) * 0.5;
            let shade = 0.90 + 0.16 * (mid_ang.cos() * 0.5 + 0.5);

            self.add_tri_oriented(u0, top, u1, [mid_ang.cos(), 0.9, mid_ang.sin()], shade_rgb(color, shade * 1.06));
            self.add_tri_oriented(l0, u0, u1, [mid_ang.cos(), 0.1, mid_ang.sin()], shade_rgb(color, shade * 0.94));
            self.add_tri_oriented(l0, u1, l1, [mid_ang.cos(), -0.1, mid_ang.sin()], shade_rgb(color, shade * 0.88));
            self.add_tri_oriented(l1, bot, l0, [mid_ang.cos(), -0.8, mid_ang.sin()], shade_rgb(color, shade * 0.78));
        }
    }

    /// Add horizontal window band strips around all 4 sides of a building box with tiny outward offset.
    pub fn add_window_bands(
        &mut self,
        x0: f32,
        z0: f32,
        x1: f32,
        z1: f32,
        base_y: f32,
        top_y: f32,
        floor_h: f32,
        glass_color: [f32; 3],
    ) {
        let eps = 0.04;
        let band_h = (floor_h * 0.44).clamp(0.9, 1.8);
        let mut y = base_y + floor_h * 0.42;
        while y + band_h < top_y - 0.55 {
            let yb = y;
            let yt = y + band_h;
            let inset = 0.9;
            if x1 - x0 > inset * 2.5 {
                // +Z
                self.add_quad_oriented(
                    [x0 + inset, yt, z1 + eps],
                    [x0 + inset, yb, z1 + eps],
                    [x1 - inset, yb, z1 + eps],
                    [x1 - inset, yt, z1 + eps],
                    [0.0, 0.0, 1.0],
                    glass_color,
                );
                // -Z
                self.add_quad_oriented(
                    [x1 - inset, yt, z0 - eps],
                    [x1 - inset, yb, z0 - eps],
                    [x0 + inset, yb, z0 - eps],
                    [x0 + inset, yt, z0 - eps],
                    [0.0, 0.0, -1.0],
                    shade_rgb(glass_color, 0.86),
                );
            }
            if z1 - z0 > inset * 2.5 {
                // +X
                self.add_quad_oriented(
                    [x1 + eps, yt, z1 - inset],
                    [x1 + eps, yb, z1 - inset],
                    [x1 + eps, yb, z0 + inset],
                    [x1 + eps, yt, z0 + inset],
                    [1.0, 0.0, 0.0],
                    shade_rgb(glass_color, 0.95),
                );
                // -X
                self.add_quad_oriented(
                    [x0 - eps, yt, z0 + inset],
                    [x0 - eps, yb, z0 + inset],
                    [x0 - eps, yb, z1 - inset],
                    [x0 - eps, yt, z1 - inset],
                    [-1.0, 0.0, 0.0],
                    shade_rgb(glass_color, 0.82),
                );
            }
            y += floor_h;
        }
    }
}
