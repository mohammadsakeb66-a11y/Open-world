/// Material slot IDs corresponding to PBR materials in Three.js.
#[repr(u8)]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum MaterialId {
    Asphalt = 0,
    RoadMarkings = 1,
    Sidewalk = 2,
    Grass = 3,
    FacadeStucco = 4,
    FacadeBrick = 5,
    Roof = 6,
    GlassWindow = 7,
    Water = 8,
    NeonSign = 9,
}

impl MaterialId {
    pub const COUNT: usize = 10;
}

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

/// Slightly scale a linear RGB color to create subtle architectural variation.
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

/// Indexed mesh buffer for a single PBR material slot, including meter-scaled UVs and vertex colors.
#[derive(Clone, Debug, Default)]
pub struct MaterialMesh {
    pub positions: Vec<f32>,
    pub normals: Vec<f32>,
    pub uvs: Vec<f32>,
    pub colors: Vec<f32>,
    pub indices: Vec<u32>,
}

impl MaterialMesh {
    pub fn with_capacity(vertices: usize, indices: usize) -> Self {
        Self {
            positions: Vec::with_capacity(vertices * 3),
            normals: Vec::with_capacity(vertices * 3),
            uvs: Vec::with_capacity(vertices * 2),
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
    pub fn is_empty(&self) -> bool {
        self.indices.is_empty()
    }

    #[inline]
    fn push_vertex(&mut self, p: [f32; 3], n: [f32; 3], uv: [f32; 2], c: [f32; 3]) -> u32 {
        let idx = (self.positions.len() / 3) as u32;
        self.positions.extend_from_slice(&p);
        self.normals.extend_from_slice(&n);
        self.uvs.extend_from_slice(&uv);
        self.colors.extend_from_slice(&c);
        idx
    }

    /// Add a triangle with automatic CCW winding oriented toward `normal_hint`.
    pub fn add_tri_oriented(
        &mut self,
        a: [f32; 3],
        b: [f32; 3],
        c: [f32; 3],
        uva: [f32; 2],
        uvb: [f32; 2],
        uvc: [f32; 2],
        normal_hint: [f32; 3],
        color: [f32; 3],
    ) {
        let raw_n = cross(sub(b, a), sub(c, a));
        let (p1, p2, uv1, uv2, n) = if dot(raw_n, normal_hint) >= 0.0 {
            (b, c, uvb, uvc, normalize(raw_n))
        } else {
            (c, b, uvc, uvb, normalize([-raw_n[0], -raw_n[1], -raw_n[2]]))
        };
        let i0 = self.push_vertex(a, n, uva, color);
        let i1 = self.push_vertex(p1, n, uv1, color);
        let i2 = self.push_vertex(p2, n, uv2, color);
        self.indices.extend_from_slice(&[i0, i1, i2]);
    }

    /// Add a quad oriented toward `normal_hint` with explicit UVs.
    #[allow(clippy::too_many_arguments)]
    pub fn add_quad_oriented(
        &mut self,
        a: [f32; 3],
        b: [f32; 3],
        c: [f32; 3],
        d: [f32; 3],
        uva: [f32; 2],
        uvb: [f32; 2],
        uvc: [f32; 2],
        uvd: [f32; 2],
        normal_hint: [f32; 3],
        color: [f32; 3],
    ) {
        let raw_n = cross(sub(b, a), sub(c, a));
        let (v1, v2, v3, uv1, uv2, uv3, n) = if dot(raw_n, normal_hint) >= 0.0 {
            (b, c, d, uvb, uvc, uvd, normalize(raw_n))
        } else {
            (d, c, b, uvd, uvc, uvb, normalize([-raw_n[0], -raw_n[1], -raw_n[2]]))
        };
        let i0 = self.push_vertex(a, n, uva, color);
        let i1 = self.push_vertex(v1, n, uv1, color);
        let i2 = self.push_vertex(v2, n, uv2, color);
        let i3 = self.push_vertex(v3, n, uv3, color);
        self.indices.extend_from_slice(&[i0, i1, i2, i0, i2, i3]);
    }
}

/// Multi-material chunk mesh builder distributing geometry across PBR material slots.
#[derive(Clone, Debug)]
pub struct ChunkMeshSet {
    pub groups: Vec<MaterialMesh>,
}

impl Default for ChunkMeshSet {
    fn default() -> Self {
        Self::new()
    }
}

impl ChunkMeshSet {
    pub fn new() -> Self {
        let mut groups = Vec::with_capacity(MaterialId::COUNT);
        for id in 0..MaterialId::COUNT {
            let (v, i) = match id {
                0 => (200, 300),   // Asphalt
                1 => (400, 600),   // RoadMarkings
                2 => (500, 750),   // Sidewalk / Concrete
                3 => (160, 240),   // Grass
                4 => (800, 1200),  // FacadeStucco
                5 => (800, 1200),  // FacadeBrick
                6 => (600, 900),   // Roof
                7 => (1200, 1800), // GlassWindow
                8 => (80, 120),    // Water
                9 => (240, 360),   // NeonSign
                _ => (64, 96),
            };
            groups.push(MaterialMesh::with_capacity(v, i));
        }
        Self { groups }
    }

    #[inline]
    pub fn group(&self, mat: MaterialId) -> &MaterialMesh {
        &self.groups[mat as usize]
    }

    #[inline]
    pub fn group_mut(&mut self, mat: MaterialId) -> &mut MaterialMesh {
        &mut self.groups[mat as usize]
    }

    pub fn total_triangles(&self) -> usize {
        self.groups.iter().map(|g| g.triangle_count()).sum()
    }

    /// Horizontal upward-facing rectangle covering `[x0, x1] x [z0, z1]` at height `y`.
    /// `uv_scale` is meters per 1.0 UV tile repeat.
    #[allow(clippy::too_many_arguments)]
    pub fn add_rect_xz(
        &mut self,
        mat: MaterialId,
        x0: f32,
        z0: f32,
        x1: f32,
        z1: f32,
        y: f32,
        uv_scale: f32,
        color: [f32; 3],
    ) {
        if x1 <= x0 || z1 <= z0 {
            return;
        }
        let inv = 1.0 / uv_scale.max(0.01);
        let mesh = self.group_mut(mat);
        let n = [0.0, 1.0, 0.0];
        let i0 = mesh.push_vertex([x0, y, z0], n, [x0 * inv, z0 * inv], color);
        let i1 = mesh.push_vertex([x0, y, z1], n, [x0 * inv, z1 * inv], color);
        let i2 = mesh.push_vertex([x1, y, z1], n, [x1 * inv, z1 * inv], color);
        let i3 = mesh.push_vertex([x1, y, z0], n, [x1 * inv, z0 * inv], color);
        mesh.indices.extend_from_slice(&[i0, i1, i2, i0, i2, i3]);
    }

    /// Horizontal rectangle with normalized `[0..u_rep] x [0..v_rep]` UVs (for road markings & crosswalks).
    #[allow(clippy::too_many_arguments)]
    pub fn add_rect_xz_uv(
        &mut self,
        mat: MaterialId,
        x0: f32,
        z0: f32,
        x1: f32,
        z1: f32,
        y: f32,
        u0: f32,
        v0: f32,
        u1: f32,
        v1: f32,
        color: [f32; 3],
    ) {
        if x1 <= x0 || z1 <= z0 {
            return;
        }
        let mesh = self.group_mut(mat);
        let n = [0.0, 1.0, 0.0];
        let i0 = mesh.push_vertex([x0, y, z0], n, [u0, v0], color);
        let i1 = mesh.push_vertex([x0, y, z1], n, [u0, v1], color);
        let i2 = mesh.push_vertex([x1, y, z1], n, [u1, v1], color);
        let i3 = mesh.push_vertex([x1, y, z0], n, [u1, v0], color);
        mesh.indices.extend_from_slice(&[i0, i1, i2, i0, i2, i3]);
    }

    /// Axis-aligned box with separate side and top materials, meter-scaled triplanar UVs,
    /// omitting the hidden bottom face.
    #[allow(clippy::too_many_arguments)]
    pub fn add_box_bounds(
        &mut self,
        side_mat: MaterialId,
        top_mat: MaterialId,
        x0: f32,
        y0: f32,
        z0: f32,
        x1: f32,
        y1: f32,
        z1: f32,
        side_uv_scale: f32,
        top_uv_scale: f32,
        side_color: [f32; 3],
        top_color: [f32; 3],
    ) {
        if x1 <= x0 || y1 <= y0 || z1 <= z0 {
            return;
        }
        // Top (+Y)
        self.add_rect_xz(top_mat, x0, z0, x1, z1, y1, top_uv_scale, top_color);

        let inv_s = 1.0 / side_uv_scale.max(0.01);
        let mesh = self.group_mut(side_mat);
        let w = (x1 - x0) * inv_s;
        let d = (z1 - z0) * inv_s;
        let h = (y1 - y0) * inv_s;

        // Front (+Z)
        mesh.add_quad_oriented(
            [x0, y1, z1],
            [x0, y0, z1],
            [x1, y0, z1],
            [x1, y1, z1],
            [0.0, h],
            [0.0, 0.0],
            [w, 0.0],
            [w, h],
            [0.0, 0.0, 1.0],
            side_color,
        );
        // Back (-Z)
        mesh.add_quad_oriented(
            [x1, y1, z0],
            [x1, y0, z0],
            [x0, y0, z0],
            [x0, y1, z0],
            [0.0, h],
            [0.0, 0.0],
            [w, 0.0],
            [w, h],
            [0.0, 0.0, -1.0],
            side_color,
        );
        // Right (+X)
        mesh.add_quad_oriented(
            [x1, y1, z1],
            [x1, y0, z1],
            [x1, y0, z0],
            [x1, y1, z0],
            [0.0, h],
            [0.0, 0.0],
            [d, 0.0],
            [d, h],
            [1.0, 0.0, 0.0],
            side_color,
        );
        // Left (-X)
        mesh.add_quad_oriented(
            [x0, y1, z0],
            [x0, y0, z0],
            [x0, y0, z1],
            [x0, y1, z1],
            [0.0, h],
            [0.0, 0.0],
            [d, 0.0],
            [d, h],
            [-1.0, 0.0, 0.0],
            side_color,
        );
    }

    /// Center-aligned box with base at `base_y`.
    #[allow(clippy::too_many_arguments)]
    #[inline]
    pub fn add_box_centered(
        &mut self,
        side_mat: MaterialId,
        top_mat: MaterialId,
        cx: f32,
        base_y: f32,
        cz: f32,
        w: f32,
        h: f32,
        d: f32,
        side_uv_scale: f32,
        top_uv_scale: f32,
        side_color: [f32; 3],
        top_color: [f32; 3],
    ) {
        self.add_box_bounds(
            side_mat,
            top_mat,
            cx - w * 0.5,
            base_y,
            cz - d * 0.5,
            cx + w * 0.5,
            base_y + h,
            cz + d * 0.5,
            side_uv_scale,
            top_uv_scale,
            side_color,
            top_color,
        );
    }

    /// Gabled (pitched) roof with meter-scaled slope UVs and matching gable walls.
    #[allow(clippy::too_many_arguments)]
    pub fn add_gable_roof(
        &mut self,
        roof_mat: MaterialId,
        gable_mat: MaterialId,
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
        let inv_r = 1.0 / 6.0;
        let inv_g = 1.0 / 7.5;

        if along_x {
            let mz = (z0 + z1) * 0.5;
            let len_x = (x1 - x0) * inv_r;
            let slope = (((z1 - z0) * 0.5).hypot(ridge_h)) * inv_r;

            let rmesh = self.group_mut(roof_mat);
            rmesh.add_quad_oriented(
                [x0, base_y, z0],
                [x1, base_y, z0],
                [x1, top_y, mz],
                [x0, top_y, mz],
                [0.0, 0.0],
                [len_x, 0.0],
                [len_x, slope],
                [0.0, slope],
                [0.0, 1.0, -1.0],
                roof_color,
            );
            rmesh.add_quad_oriented(
                [x1, base_y, z1],
                [x0, base_y, z1],
                [x0, top_y, mz],
                [x1, top_y, mz],
                [0.0, 0.0],
                [len_x, 0.0],
                [len_x, slope],
                [0.0, slope],
                [0.0, 1.0, 1.0],
                roof_color,
            );

            let gw = (z1 - z0) * inv_g;
            let gh = ridge_h * inv_g;
            let gmesh = self.group_mut(gable_mat);
            gmesh.add_tri_oriented(
                [x0, base_y, z0],
                [x0, top_y, mz],
                [x0, base_y, z1],
                [0.0, 0.0],
                [gw * 0.5, gh],
                [gw, 0.0],
                [-1.0, 0.0, 0.0],
                gable_color,
            );
            gmesh.add_tri_oriented(
                [x1, base_y, z1],
                [x1, top_y, mz],
                [x1, base_y, z0],
                [0.0, 0.0],
                [gw * 0.5, gh],
                [gw, 0.0],
                [1.0, 0.0, 0.0],
                gable_color,
            );
        } else {
            let mx = (x0 + x1) * 0.5;
            let len_z = (z1 - z0) * inv_r;
            let slope = (((x1 - x0) * 0.5).hypot(ridge_h)) * inv_r;

            let rmesh = self.group_mut(roof_mat);
            rmesh.add_quad_oriented(
                [x0, base_y, z1],
                [x0, base_y, z0],
                [mx, top_y, z0],
                [mx, top_y, z1],
                [0.0, 0.0],
                [len_z, 0.0],
                [len_z, slope],
                [0.0, slope],
                [-1.0, 1.0, 0.0],
                roof_color,
            );
            rmesh.add_quad_oriented(
                [x1, base_y, z0],
                [x1, base_y, z1],
                [mx, top_y, z1],
                [mx, top_y, z0],
                [0.0, 0.0],
                [len_z, 0.0],
                [len_z, slope],
                [0.0, slope],
                [1.0, 1.0, 0.0],
                roof_color,
            );

            let gw = (x1 - x0) * inv_g;
            let gh = ridge_h * inv_g;
            let gmesh = self.group_mut(gable_mat);
            gmesh.add_tri_oriented(
                [x1, base_y, z0],
                [mx, top_y, z0],
                [x0, base_y, z0],
                [0.0, 0.0],
                [gw * 0.5, gh],
                [gw, 0.0],
                [0.0, 0.0, -1.0],
                gable_color,
            );
            gmesh.add_tri_oriented(
                [x0, base_y, z1],
                [mx, top_y, z1],
                [x1, base_y, z1],
                [0.0, 0.0],
                [gw * 0.5, gh],
                [gw, 0.0],
                [0.0, 0.0, 1.0],
                gable_color,
            );
        }
    }

    /// Four-sided hipped pyramid roof (clock towers & campus pavilions).
    #[allow(clippy::too_many_arguments)]
    pub fn add_pyramid_roof(
        &mut self,
        mat: MaterialId,
        x0: f32,
        z0: f32,
        x1: f32,
        z1: f32,
        base_y: f32,
        height: f32,
        color: [f32; 3],
    ) {
        let apex = [(x0 + x1) * 0.5, base_y + height, (z0 + z1) * 0.5];
        let u_w = (x1 - x0) / 5.0;
        let v_h = (((x1 - x0) * 0.5).hypot(height)) / 5.0;
        let mesh = self.group_mut(mat);
        mesh.add_tri_oriented(
            [x0, base_y, z1],
            [x1, base_y, z1],
            apex,
            [0.0, 0.0],
            [u_w, 0.0],
            [u_w * 0.5, v_h],
            [0.0, 1.0, 1.0],
            color,
        );
        mesh.add_tri_oriented(
            [x1, base_y, z1],
            [x1, base_y, z0],
            apex,
            [0.0, 0.0],
            [u_w, 0.0],
            [u_w * 0.5, v_h],
            [1.0, 1.0, 0.0],
            color,
        );
        mesh.add_tri_oriented(
            [x1, base_y, z0],
            [x0, base_y, z0],
            apex,
            [0.0, 0.0],
            [u_w, 0.0],
            [u_w * 0.5, v_h],
            [0.0, 1.0, -1.0],
            color,
        );
        mesh.add_tri_oriented(
            [x0, base_y, z0],
            [x0, base_y, z1],
            apex,
            [0.0, 0.0],
            [u_w, 0.0],
            [u_w * 0.5, v_h],
            [-1.0, 1.0, 0.0],
            color,
        );
    }

    /// Vertical prism with separate side and cap materials (fountain basins, plazas, monuments).
    #[allow(clippy::too_many_arguments)]
    pub fn add_prism(
        &mut self,
        side_mat: MaterialId,
        cap_mat: MaterialId,
        cx: f32,
        base_y: f32,
        cz: f32,
        radius_bottom: f32,
        radius_top: f32,
        height: f32,
        sides: usize,
        uv_scale: f32,
        side_color: [f32; 3],
        cap_color: [f32; 3],
    ) {
        let sides = sides.max(3);
        let top_y = base_y + height;
        let step = std::f32::consts::TAU / sides as f32;
        let inv = 1.0 / uv_scale.max(0.01);
        let seg_u = (std::f32::consts::TAU * radius_bottom.max(0.5) / sides as f32) * inv;
        let v_h = height * inv;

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

            self.group_mut(side_mat).add_quad_oriented(
                b0,
                b1,
                t1,
                t0,
                [i as f32 * seg_u, 0.0],
                [(i + 1) as f32 * seg_u, 0.0],
                [(i + 1) as f32 * seg_u, v_h],
                [i as f32 * seg_u, v_h],
                [mc, 0.2, ms],
                side_color,
            );

            if radius_top > 0.01 {
                self.group_mut(cap_mat).add_tri_oriented(
                    [cx, top_y, cz],
                    t1,
                    t0,
                    [cx * inv, cz * inv],
                    [t1[0] * inv, t1[2] * inv],
                    [t0[0] * inv, t0[2] * inv],
                    [0.0, 1.0, 0.0],
                    cap_color,
                );
            }
        }
    }

    /// Add reflective curtain-wall / window glazing strips around all 4 sides of a building.
    /// UVs map cleanly to the 4x4 window pane atlas (with `uv_offset` varying lit interior rooms).
    #[allow(clippy::too_many_arguments)]
    pub fn add_window_facade_bands(
        &mut self,
        x0: f32,
        z0: f32,
        x1: f32,
        z1: f32,
        base_y: f32,
        top_y: f32,
        floor_h: f32,
        uv_offset_u: f32,
        uv_offset_v: f32,
    ) {
        let eps = 0.055;
        let band_h = (floor_h * 0.50).clamp(1.2, 2.0);
        let inset = 0.95;
        let white = [1.0, 1.0, 1.0];
        let tile_w_meters = 10.0; // 4 window panes per tile = 2.5m per pane
        let mesh = self.group_mut(MaterialId::GlassWindow);

        let mut floor_idx = 0usize;
        let mut y = base_y + floor_h * 0.36;
        while y + band_h < top_y - 0.55 {
            let yb = y;
            let yt = y + band_h;
            let v0 = (floor_idx as f32 * 0.25) + uv_offset_v;
            let v1 = v0 + 0.24;

            if x1 - x0 > inset * 2.5 {
                let span_u = ((x1 - x0) - inset * 2.0) / tile_w_meters;
                // +Z
                mesh.add_quad_oriented(
                    [x0 + inset, yt, z1 + eps],
                    [x0 + inset, yb, z1 + eps],
                    [x1 - inset, yb, z1 + eps],
                    [x1 - inset, yt, z1 + eps],
                    [uv_offset_u, v1],
                    [uv_offset_u, v0],
                    [uv_offset_u + span_u, v0],
                    [uv_offset_u + span_u, v1],
                    [0.0, 0.0, 1.0],
                    white,
                );
                // -Z
                let off_b = uv_offset_u + 0.37;
                mesh.add_quad_oriented(
                    [x1 - inset, yt, z0 - eps],
                    [x1 - inset, yb, z0 - eps],
                    [x0 + inset, yb, z0 - eps],
                    [x0 + inset, yt, z0 - eps],
                    [off_b, v1],
                    [off_b, v0],
                    [off_b + span_u, v0],
                    [off_b + span_u, v1],
                    [0.0, 0.0, -1.0],
                    white,
                );
            }
            if z1 - z0 > inset * 2.5 {
                let span_u = ((z1 - z0) - inset * 2.0) / tile_w_meters;
                // +X
                let off_r = uv_offset_u + 0.19;
                mesh.add_quad_oriented(
                    [x1 + eps, yt, z1 - inset],
                    [x1 + eps, yb, z1 - inset],
                    [x1 + eps, yb, z0 + inset],
                    [x1 + eps, yt, z0 + inset],
                    [off_r, v1],
                    [off_r, v0],
                    [off_r + span_u, v0],
                    [off_r + span_u, v1],
                    [1.0, 0.0, 0.0],
                    white,
                );
                // -X
                let off_l = uv_offset_u + 0.61;
                mesh.add_quad_oriented(
                    [x0 - eps, yt, z0 + inset],
                    [x0 - eps, yb, z0 + inset],
                    [x0 - eps, yb, z1 - inset],
                    [x0 - eps, yt, z1 - inset],
                    [off_l, v1],
                    [off_l, v0],
                    [off_l + span_u, v0],
                    [off_l + span_u, v1],
                    [-1.0, 0.0, 0.0],
                    white,
                );
            }
            floor_idx += 1;
            y += floor_h;
        }
    }

    /// Add a single neon signboard mapped to cell `(col, row)` of the 4x2 Hindi/English atlas.
    /// `facing`: 0 = +Z, 1 = -Z, 2 = +X, 3 = -X.
    #[allow(clippy::too_many_arguments)]
    pub fn add_neon_sign(
        &mut self,
        cx: f32,
        cy: f32,
        cz: f32,
        width: f32,
        height: f32,
        facing: u8,
        atlas_index: u8,
    ) {
        let col = (atlas_index % 4) as f32;
        let row = ((atlas_index / 4) % 2) as f32;
        let pad = 0.01;
        let u0 = col * 0.25 + pad;
        let u1 = (col + 1.0) * 0.25 - pad;
        let v1 = 1.0 - (row * 0.5 + pad);
        let v0 = 1.0 - ((row + 1.0) * 0.5 - pad);

        let hw = width * 0.5;
        let hh = height * 0.5;
        let white = [1.0, 1.0, 1.0];
        let mesh = self.group_mut(MaterialId::NeonSign);

        match facing {
            0 => mesh.add_quad_oriented(
                [cx - hw, cy + hh, cz],
                [cx - hw, cy - hh, cz],
                [cx + hw, cy - hh, cz],
                [cx + hw, cy + hh, cz],
                [u0, v1],
                [u0, v0],
                [u1, v0],
                [u1, v1],
                [0.0, 0.0, 1.0],
                white,
            ),
            1 => mesh.add_quad_oriented(
                [cx + hw, cy + hh, cz],
                [cx + hw, cy - hh, cz],
                [cx - hw, cy - hh, cz],
                [cx - hw, cy + hh, cz],
                [u0, v1],
                [u0, v0],
                [u1, v0],
                [u1, v1],
                [0.0, 0.0, -1.0],
                white,
            ),
            2 => mesh.add_quad_oriented(
                [cx, cy + hh, cz + hw],
                [cx, cy - hh, cz + hw],
                [cx, cy - hh, cz - hw],
                [cx, cy + hh, cz - hw],
                [u0, v1],
                [u0, v0],
                [u1, v0],
                [u1, v1],
                [1.0, 0.0, 0.0],
                white,
            ),
            _ => mesh.add_quad_oriented(
                [cx, cy + hh, cz - hw],
                [cx, cy - hh, cz - hw],
                [cx, cy - hh, cz + hw],
                [cx, cy + hh, cz + hw],
                [u0, v1],
                [u0, v0],
                [u1, v0],
                [u1, v1],
                [-1.0, 0.0, 0.0],
                white,
            ),
        }
    }

    /// Add a Delhi Metro Y-shaped concrete viaduct pillar spanning from `base_y` up to `deck_y`.
    pub fn add_metro_y_pillar(&mut self, cx: f32, cz: f32, base_y: f32, deck_y: f32) {
        let concrete = hex_rgb(0xCBC7C0);
        let dark_concrete = hex_rgb(0xA4A099);
        let shaft_top = base_y + (deck_y - base_y) * 0.56;

        // Concrete plinth base
        self.add_box_centered(
            MaterialId::Sidewalk,
            MaterialId::Sidewalk,
            cx,
            base_y,
            cz,
            3.6,
            0.9,
            2.4,
            4.0,
            4.0,
            dark_concrete,
            concrete,
        );
        // Central vertical shaft
        self.add_box_centered(
            MaterialId::Sidewalk,
            MaterialId::Sidewalk,
            cx,
            base_y + 0.9,
            cz,
            2.4,
            shaft_top - (base_y + 0.9),
            1.9,
            4.5,
            4.5,
            concrete,
            concrete,
        );
        // Two flared Y-arms supporting the elevated viaduct girder (spanning along Z)
        let arm_h = deck_y - shaft_top;
        let mesh = self.group_mut(MaterialId::Sidewalk);
        let half_x = 1.1;
        let inner_z = 0.95;
        let outer_z = 4.6;
        let z_spread = 1.45;

        // North arm (-Z) & South arm (+Z) as sturdy canted rectangular struts
        for &dir in &[-1.0f32, 1.0f32] {
            let zb0: f32 = 0.0;
            let zb1 = dir * inner_z;
            let zt0 = dir * (outer_z - z_spread);
            let zt1 = dir * outer_z;
            let (nb0, nb1) = (cz + zb0.min(zb1), cz + zb0.max(zb1));
            let (nt0, nt1) = (cz + zt0.min(zt1), cz + zt0.max(zt1));
            let x0 = cx - half_x;
            let x1 = cx + half_x;
            let yb = shaft_top - 0.15;
            let yt = deck_y;

            // +X face
            mesh.add_quad_oriented(
                [x1, yt, nt1], [x1, yb, nb1], [x1, yb, nb0], [x1, yt, nt0],
                [0.0, 1.0], [0.0, 0.0], [0.5, 0.0], [0.5, 1.0],
                [1.0, 0.0, 0.0],
                shade_rgb(concrete, 0.96),
            );
            // -X face
            mesh.add_quad_oriented(
                [x0, yt, nt0], [x0, yb, nb0], [x0, yb, nb1], [x0, yt, nt1],
                [0.0, 1.0], [0.0, 0.0], [0.5, 0.0], [0.5, 1.0],
                [-1.0, 0.0, 0.0],
                shade_rgb(concrete, 0.90),
            );
            // Outer sloped face
            let ez = if dir > 0.0 { nt1 } else { nt0 };
            let bz = if dir > 0.0 { nb1 } else { nb0 };
            mesh.add_quad_oriented(
                [x0, yt, ez], [x0, yb, bz], [x1, yb, bz], [x1, yt, ez],
                [0.0, 1.0], [0.0, 0.0], [0.6, 0.0], [0.6, 1.0],
                [0.0, -0.35, dir],
                dark_concrete,
            );
            // Inner sloped face
            let izt = if dir > 0.0 { nt0 } else { nt1 };
            let izb = if dir > 0.0 { nb0 } else { nb1 };
            mesh.add_quad_oriented(
                [x1, yt, izt], [x1, yb, izb], [x0, yb, izb], [x0, yt, izt],
                [0.0, 1.0], [0.0, 0.0], [0.6, 0.0], [0.6, 1.0],
                [0.0, 0.5, -dir],
                concrete,
            );
        }
        let _ = arm_h;
    }

    /// Low brick/stone college perimeter wall topped with rhythmic iron grille pickets.
    #[allow(clippy::too_many_arguments)]
    pub fn add_boundary_wall(
        &mut self,
        x0: f32,
        z0: f32,
        x1: f32,
        z1: f32,
        base_y: f32,
        wall_mat: MaterialId,
        wall_color: [f32; 3],
    ) {
        let len_x = (x1 - x0).abs();
        let len_z = (z1 - z0).abs();
        let along_x = len_x >= len_z;
        let thick = 0.42;
        let low_h = 1.15;
        let iron_c = hex_rgb(0x282E35);
        let cap_c = hex_rgb(0xF0ECE4);

        if along_x {
            let cz = (z0 + z1) * 0.5;
            let sx0 = x0.min(x1);
            let sx1 = x0.max(x1);
            self.add_box_bounds(wall_mat, MaterialId::Sidewalk, sx0, base_y, cz - thick * 0.5, sx1, base_y + low_h, cz + thick * 0.5, 4.5, 4.0, wall_color, cap_c);
            // Top iron rail
            self.add_box_bounds(MaterialId::Roof, MaterialId::Roof, sx0, base_y + 2.25, cz - 0.08, sx1, base_y + 2.38, cz + 0.08, 4.0, 4.0, iron_c, iron_c);
            // Periodic stone piers
            let mut x = sx0;
            while x <= sx1 + 0.05 {
                self.add_box_centered(wall_mat, MaterialId::Sidewalk, x.min(sx1), base_y, cz, 0.72, 2.55, 0.72, 3.0, 3.0, wall_color, cap_c);
                x += 8.5;
            }
        } else {
            let cx = (x0 + x1) * 0.5;
            let sz0 = z0.min(z1);
            let sz1 = z0.max(z1);
            self.add_box_bounds(wall_mat, MaterialId::Sidewalk, cx - thick * 0.5, base_y, sz0, cx + thick * 0.5, base_y + low_h, sz1, 4.5, 4.0, wall_color, cap_c);
            self.add_box_bounds(MaterialId::Roof, MaterialId::Roof, cx - 0.08, base_y + 2.25, sz0, cx + 0.08, base_y + 2.38, sz1, 4.0, 4.0, iron_c, iron_c);
            let mut z = sz0;
            while z <= sz1 + 0.05 {
                self.add_box_centered(wall_mat, MaterialId::Sidewalk, cx, base_y, z.min(sz1), 0.72, 2.55, 0.72, 3.0, 3.0, wall_color, cap_c);
                z += 8.5;
            }
        }
    }

    /// Flat sloped flyover ramp oriented along X axis.
    #[allow(clippy::too_many_arguments)]
    pub fn add_flyover_ramp_x(
        &mut self,
        x0: f32,
        x1: f32,
        z0: f32,
        z1: f32,
        y0: f32,
        y1: f32,
    ) {
        let asphalt_c = hex_rgb(0xECEEF0);
        let concrete_c = hex_rgb(0xC8C4BC);
        let inv = 1.0 / 10.0;
        let amesh = self.group_mut(MaterialId::Asphalt);
        amesh.add_quad_oriented(
            [x0, y0, z0], [x0, y0, z1], [x1, y1, z1], [x1, y1, z0],
            [x0 * inv, z0 * inv], [x0 * inv, z1 * inv], [x1 * inv, z1 * inv], [x1 * inv, z0 * inv],
            [-(y1 - y0), x1 - x0, 0.0],
            asphalt_c,
        );
        let cmesh = self.group_mut(MaterialId::Sidewalk);
        // Side retaining walls
        cmesh.add_quad_oriented(
            [x0, y0, z1], [x0, 0.0, z1], [x1, 0.0, z1], [x1, y1, z1],
            [0.0, 0.0], [0.0, 0.0], [2.0, 0.0], [2.0, 1.0],
            [0.0, 0.0, 1.0],
            concrete_c,
        );
        cmesh.add_quad_oriented(
            [x1, y1, z0], [x1, 0.0, z0], [x0, 0.0, z0], [x0, y0, z0],
            [2.0, 1.0], [2.0, 0.0], [0.0, 0.0], [0.0, 0.0],
            [0.0, 0.0, -1.0],
            shade_rgb(concrete_c, 0.90),
        );
        // Side concrete parapet lips
        let p_h = 0.85;
        cmesh.add_quad_oriented(
            [x0, y0 + p_h, z1], [x0, y0, z1], [x1, y1, z1], [x1, y1 + p_h, z1],
            [0.0, 0.2], [0.0, 0.0], [2.0, 0.0], [2.0, 0.2],
            [0.0, 0.0, 1.0],
            hex_rgb(0xDAD6CE),
        );
        cmesh.add_quad_oriented(
            [x1, y1 + p_h, z0], [x1, y1, z0], [x0, y0, z0], [x0, y0 + p_h, z0],
            [2.0, 0.2], [2.0, 0.0], [0.0, 0.0], [0.0, 0.2],
            [0.0, 0.0, -1.0],
            hex_rgb(0xD0CCC4),
        );
    }
}
