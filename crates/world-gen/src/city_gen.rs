use crate::mesh_builder::{hex_rgb, shade_rgb, MeshBuilder};
use crate::rng::Rng;

/// World chunk dimension in meters (200m x 200m).
pub const CHUNK_SIZE: f32 = 200.0;

/// Half-width of perimeter arterial roads placed along each chunk boundary.
/// Two neighboring chunks meet seamlessly to form a full 14.0m avenue.
pub const OUTER_HALF_ROAD: f32 = 7.0;

/// Half-width of the internal cross-street bisecting each chunk at x = 100 and z = 100 (10.0m wide).
pub const INNER_HALF_ROAD: f32 = 5.0;

/// Width of raised footpaths/sidewalks bordering the outer arterial avenues.
pub const OUTER_SIDEWALK: f32 = 3.5;

/// Width of raised footpaths/sidewalks bordering the internal cross-streets.
pub const INNER_SIDEWALK: f32 = 3.0;

/// Elevation of roads, markings, and raised footpaths (chosen to prevent any z-fighting).
const ROAD_Y: f32 = 0.0;
const MARKING_Y: f32 = 0.025;
const CURB_Y: f32 = 0.18;
const PLOT_Y: f32 = 0.18;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum DistrictType {
    CampusQuad,
    CivicMidrise,
    ResidentialVillage,
    CampusPark,
}

impl DistrictType {
    pub fn as_str(&self) -> &'static str {
        match self {
            DistrictType::CampusQuad => "Campus Quad",
            DistrictType::CivicMidrise => "Civic District",
            DistrictType::ResidentialVillage => "University Village",
            DistrictType::CampusPark => "Central Green",
        }
    }
}

#[derive(Clone, Debug)]
pub struct ChunkData {
    pub cx: i32,
    pub cz: i32,
    pub district: DistrictType,
    pub mesh: MeshBuilder,
    pub building_count: u32,
    pub tree_count: u32,
}

/// Deterministic world-space district selection so neighborhoods cluster naturally across chunk borders.
fn pick_district(world_seed: u64, cx: i32, cz: i32) -> DistrictType {
    // Origin chunk is always a signature Campus Quad for a welcoming spawn view
    if cx == 0 && cz == 0 {
        return DistrictType::CampusQuad;
    }

    // Smooth low-frequency macro signal across chunks
    let fx = cx as f32 * 0.48 + (world_seed as f32 * 0.001).sin() * 2.0;
    let fz = cz as f32 * 0.48 + (world_seed as f32 * 0.001).cos() * 2.0;
    let macro_val = (fx.sin() * fz.cos() + (fx * 0.63 + fz * 0.81).sin()) * 0.5;

    let mut rng = Rng::from_chunk(world_seed, cx, cz, 0xD157_41C7);
    let jitter = rng.range_f32(-0.22, 0.22);
    let v = macro_val + jitter;

    if v > 0.42 {
        DistrictType::CivicMidrise
    } else if v > -0.05 {
        DistrictType::CampusQuad
    } else if v > -0.52 {
        DistrictType::ResidentialVillage
    } else {
        DistrictType::CampusPark
    }
}

/// Generate a complete, seamless 200m x 200m city/campus chunk in chunk-local coordinates [0, 200].
pub fn generate_chunk(world_seed: u64, cx: i32, cz: i32) -> ChunkData {
    let district = pick_district(world_seed, cx, cz);
    let mut rng = Rng::from_chunk(world_seed, cx, cz, 0xC4A7_1234);
    let mut mesh = MeshBuilder::with_capacity(4200, 6300);

    let mut building_count = 0u32;
    let mut tree_count = 0u32;

    build_roads_and_intersections(&mut mesh);
    build_streetlights(&mut mesh);

    // The 4 symmetric blocks inside a 200m x 200m chunk
    let blocks: [(f32, f32, f32, f32, bool, bool); 4] = [
        // (bx0, bz0, bx1, bz1, outer_west, outer_north)
        (OUTER_HALF_ROAD, OUTER_HALF_ROAD, 100.0 - INNER_HALF_ROAD, 100.0 - INNER_HALF_ROAD, true, true),
        (100.0 + INNER_HALF_ROAD, OUTER_HALF_ROAD, CHUNK_SIZE - OUTER_HALF_ROAD, 100.0 - INNER_HALF_ROAD, false, true),
        (OUTER_HALF_ROAD, 100.0 + INNER_HALF_ROAD, 100.0 - INNER_HALF_ROAD, CHUNK_SIZE - OUTER_HALF_ROAD, true, false),
        (100.0 + INNER_HALF_ROAD, 100.0 + INNER_HALF_ROAD, CHUNK_SIZE - OUTER_HALF_ROAD, CHUNK_SIZE - OUTER_HALF_ROAD, false, false),
    ];

    for (bi, &(bx0, bz0, bx1, bz1, outer_west, outer_north)) in blocks.iter().enumerate() {
        let mut block_rng = Rng::from_chunk(world_seed, cx, cz, 0xB10C_0000 + bi as u64);

        let sw_west = if outer_west { OUTER_SIDEWALK } else { INNER_SIDEWALK };
        let sw_east = if outer_west { INNER_SIDEWALK } else { OUTER_SIDEWALK };
        let sw_north = if outer_north { OUTER_SIDEWALK } else { INNER_SIDEWALK };
        let sw_south = if outer_north { INNER_SIDEWALK } else { OUTER_SIDEWALK };

        let px0 = bx0 + sw_west;
        let px1 = bx1 - sw_east;
        let pz0 = bz0 + sw_north;
        let pz1 = bz1 - sw_south;

        build_footpath_ring(&mut mesh, bx0, bz0, bx1, bz1, px0, pz0, px1, pz1);

        // Allow subtle block-level variation within each district
        let block_kind = match district {
            DistrictType::CampusQuad => {
                if bi == 0 && (cx + cz).rem_euclid(3) == 0 && (cx != 0 || cz != 0) {
                    DistrictType::CampusPark
                } else {
                    DistrictType::CampusQuad
                }
            }
            DistrictType::CivicMidrise => {
                if block_rng.chance(0.18) {
                    DistrictType::CampusPark
                } else {
                    DistrictType::CivicMidrise
                }
            }
            DistrictType::ResidentialVillage => {
                if block_rng.chance(0.22) {
                    DistrictType::CampusPark
                } else {
                    DistrictType::ResidentialVillage
                }
            }
            DistrictType::CampusPark => {
                if bi == 2 && block_rng.chance(0.55) {
                    DistrictType::CampusQuad
                } else {
                    DistrictType::CampusPark
                }
            }
        };

        let (b, t) = match block_kind {
            DistrictType::CampusQuad => build_campus_quad_block(
                &mut mesh,
                &mut block_rng,
                px0,
                pz0,
                px1,
                pz1,
                cx == 0 && cz == 0 && bi == 0,
            ),
            DistrictType::CivicMidrise => {
                build_civic_midrise_block(&mut mesh, &mut block_rng, px0, pz0, px1, pz1)
            }
            DistrictType::ResidentialVillage => {
                build_residential_block(&mut mesh, &mut block_rng, px0, pz0, px1, pz1)
            }
            DistrictType::CampusPark => {
                build_park_block(&mut mesh, &mut block_rng, px0, pz0, px1, pz1)
            }
        };

        building_count += b;
        tree_count += t;

        // Add subtle corner planter trees on sidewalk plazas for human scale
        if block_rng.chance(0.65) {
            add_tree(
                &mut mesh,
                bx0 + sw_west * 0.5,
                CURB_Y,
                bz0 + sw_north * 0.5,
                block_rng.range_f32(0.75, 0.95),
                &mut block_rng,
            );
            tree_count += 1;
        }
    }

    // Small variation check keeps deterministic rng active if extended later
    let _ = rng.next_u64();

    ChunkData {
        cx,
        cz,
        district,
        mesh,
        building_count,
        tree_count,
    }
}

fn build_roads_and_intersections(mesh: &mut MeshBuilder) {
    let asphalt = hex_rgb(0x3B4048);
    let asphalt_alt = hex_rgb(0x363B43);
    let intersection_c = hex_rgb(0x434952);
    let lane_white = hex_rgb(0xE8EBF0);
    let center_amber = hex_rgb(0xE4B24A);

    let xs = [
        0.0,
        OUTER_HALF_ROAD,
        100.0 - INNER_HALF_ROAD,
        100.0 + INNER_HALF_ROAD,
        CHUNK_SIZE - OUTER_HALF_ROAD,
        CHUNK_SIZE,
    ];
    let zs = xs;

    // Non-overlapping road tiles across the 5x5 band grid
    for ix in 0..5 {
        for iz in 0..5 {
            let x_is_road = ix == 0 || ix == 2 || ix == 4;
            let z_is_road = iz == 0 || iz == 2 || iz == 4;
            if !x_is_road && !z_is_road {
                continue;
            }
            let color = if x_is_road && z_is_road {
                intersection_c
            } else if (ix + iz) % 2 == 0 {
                asphalt
            } else {
                asphalt_alt
            };
            mesh.add_rect_xz(xs[ix], zs[iz], xs[ix + 1], zs[iz + 1], ROAD_Y, color);
        }
    }

    // Seamless double-amber center lines offset slightly inside chunk boundary seams
    // so adjacent chunks combine to form a crisp double-yellow avenue centerline with zero z-fighting.
    let seg_spans = [
        (OUTER_HALF_ROAD + 4.5, 100.0 - INNER_HALF_ROAD - 4.5),
        (100.0 + INNER_HALF_ROAD + 4.5, CHUNK_SIZE - OUTER_HALF_ROAD - 4.5),
    ];
    let seam_off = 0.28;
    let stripe_w = 0.20;
    for &(s0, s1) in &seg_spans {
        // West half-avenue (x = seam_off)
        mesh.add_rect_xz(seam_off, s0, seam_off + stripe_w, s1, MARKING_Y, center_amber);
        // East half-avenue (x = 200 - seam_off - stripe_w)
        mesh.add_rect_xz(
            CHUNK_SIZE - seam_off - stripe_w,
            s0,
            CHUNK_SIZE - seam_off,
            s1,
            MARKING_Y,
            center_amber,
        );
        // North half-avenue (z = seam_off)
        mesh.add_rect_xz(s0, seam_off, s1, seam_off + stripe_w, MARKING_Y, center_amber);
        // South half-avenue (z = 200 - seam_off - stripe_w)
        mesh.add_rect_xz(
            s0,
            CHUNK_SIZE - seam_off - stripe_w,
            s1,
            CHUNK_SIZE - seam_off,
            MARKING_Y,
            center_amber,
        );

        // Dashed white centerlines on the internal 10m cross-streets (x = 100, z = 100)
        let dash_len = 3.6;
        let dash_gap = 4.2;
        let mut p = s0 + 1.0;
        while p + dash_len < s1 - 1.0 {
            mesh.add_rect_xz(99.90, p, 100.10, p + dash_len, MARKING_Y, lane_white);
            mesh.add_rect_xz(p, 99.90, p + dash_len, 100.10, MARKING_Y, lane_white);
            p += dash_len + dash_gap;
        }
    }

    // Crosswalk zebra stripes at the central 4-way intersection (100, 100)
    add_crosswalk_x(mesh, 95.8, 104.2, 92.2, 94.8, lane_white);
    add_crosswalk_x(mesh, 95.8, 104.2, 105.2, 107.8, lane_white);
    add_crosswalk_z(mesh, 92.2, 94.8, 95.8, 104.2, lane_white);
    add_crosswalk_z(mesh, 105.2, 107.8, 95.8, 104.2, lane_white);

    // Crosswalk stripes at the 4 mid-border intersections (facing into the chunk)
    add_crosswalk_x(mesh, 95.8, 104.2, OUTER_HALF_ROAD + 0.5, OUTER_HALF_ROAD + 3.0, lane_white);
    add_crosswalk_x(
        mesh,
        95.8,
        104.2,
        CHUNK_SIZE - OUTER_HALF_ROAD - 3.0,
        CHUNK_SIZE - OUTER_HALF_ROAD - 0.5,
        lane_white,
    );
    add_crosswalk_z(mesh, OUTER_HALF_ROAD + 0.5, OUTER_HALF_ROAD + 3.0, 95.8, 104.2, lane_white);
    add_crosswalk_z(
        mesh,
        CHUNK_SIZE - OUTER_HALF_ROAD - 3.0,
        CHUNK_SIZE - OUTER_HALF_ROAD - 0.5,
        95.8,
        104.2,
        lane_white,
    );

    // Crosswalk stripes along the 4 outer corner arterial entrances
    for &start_z in &[OUTER_HALF_ROAD + 0.6, CHUNK_SIZE - OUTER_HALF_ROAD - 3.2] {
        mesh.add_rect_xz(0.8, start_z, 2.0, start_z + 2.6, MARKING_Y, lane_white);
        mesh.add_rect_xz(3.0, start_z, 4.2, start_z + 2.6, MARKING_Y, lane_white);
        mesh.add_rect_xz(5.2, start_z, 6.4, start_z + 2.6, MARKING_Y, lane_white);

        mesh.add_rect_xz(CHUNK_SIZE - 2.0, start_z, CHUNK_SIZE - 0.8, start_z + 2.6, MARKING_Y, lane_white);
        mesh.add_rect_xz(CHUNK_SIZE - 4.2, start_z, CHUNK_SIZE - 3.0, start_z + 2.6, MARKING_Y, lane_white);
        mesh.add_rect_xz(CHUNK_SIZE - 6.4, start_z, CHUNK_SIZE - 5.2, start_z + 2.6, MARKING_Y, lane_white);
    }
    for &start_x in &[OUTER_HALF_ROAD + 0.6, CHUNK_SIZE - OUTER_HALF_ROAD - 3.2] {
        mesh.add_rect_xz(start_x, 0.8, start_x + 2.6, 2.0, MARKING_Y, lane_white);
        mesh.add_rect_xz(start_x, 3.0, start_x + 2.6, 4.2, MARKING_Y, lane_white);
        mesh.add_rect_xz(start_x, 5.2, start_x + 2.6, 6.4, MARKING_Y, lane_white);

        mesh.add_rect_xz(start_x, CHUNK_SIZE - 2.0, start_x + 2.6, CHUNK_SIZE - 0.8, MARKING_Y, lane_white);
        mesh.add_rect_xz(start_x, CHUNK_SIZE - 4.2, start_x + 2.6, CHUNK_SIZE - 3.0, MARKING_Y, lane_white);
        mesh.add_rect_xz(start_x, CHUNK_SIZE - 6.4, start_x + 2.6, CHUNK_SIZE - 5.2, MARKING_Y, lane_white);
    }
}

fn add_crosswalk_x(mesh: &mut MeshBuilder, x0: f32, x1: f32, z0: f32, z1: f32, color: [f32; 3]) {
    let count = 5;
    let total = x1 - x0;
    let step = total / count as f32;
    for i in 0..count {
        let sx0 = x0 + i as f32 * step + step * 0.18;
        let sx1 = x0 + (i + 1) as f32 * step - step * 0.18;
        mesh.add_rect_xz(sx0, z0, sx1, z1, MARKING_Y, color);
    }
}

fn add_crosswalk_z(mesh: &mut MeshBuilder, x0: f32, x1: f32, z0: f32, z1: f32, color: [f32; 3]) {
    let count = 5;
    let total = z1 - z0;
    let step = total / count as f32;
    for i in 0..count {
        let sz0 = z0 + i as f32 * step + step * 0.18;
        let sz1 = z0 + (i + 1) as f32 * step - step * 0.18;
        mesh.add_rect_xz(x0, sz0, x1, sz1, MARKING_Y, color);
    }
}

/// Raised sidewalk/footpath frame surrounding the inner buildable plot with vertical curb edges.
#[allow(clippy::too_many_arguments)]
fn build_footpath_ring(
    mesh: &mut MeshBuilder,
    bx0: f32,
    bz0: f32,
    bx1: f32,
    bz1: f32,
    px0: f32,
    pz0: f32,
    px1: f32,
    pz1: f32,
) {
    let top_c = hex_rgb(0xC9C6BE);
    let top_alt = hex_rgb(0xC0BDB4);
    let curb_c = hex_rgb(0x939088);

    // 4 non-overlapping footpath strips at y = CURB_Y
    mesh.add_rect_xz(bx0, bz0, bx1, pz0, CURB_Y, top_c); // North strip
    mesh.add_rect_xz(bx0, pz1, bx1, bz1, CURB_Y, top_c); // South strip
    mesh.add_rect_xz(bx0, pz0, px0, pz1, CURB_Y, top_alt); // West strip
    mesh.add_rect_xz(px1, pz0, bx1, pz1, CURB_Y, top_alt); // East strip

    // Crisp outer curb vertical faces dropping from CURB_Y to ROAD_Y
    // North face (-Z)
    mesh.add_quad_oriented(
        [bx1, CURB_Y, bz0],
        [bx1, ROAD_Y, bz0],
        [bx0, ROAD_Y, bz0],
        [bx0, CURB_Y, bz0],
        [0.0, 0.0, -1.0],
        shade_rgb(curb_c, 0.92),
    );
    // South face (+Z)
    mesh.add_quad_oriented(
        [bx0, CURB_Y, bz1],
        [bx0, ROAD_Y, bz1],
        [bx1, ROAD_Y, bz1],
        [bx1, CURB_Y, bz1],
        [0.0, 0.0, 1.0],
        shade_rgb(curb_c, 1.02),
    );
    // West face (-X)
    mesh.add_quad_oriented(
        [bx0, CURB_Y, bz0],
        [bx0, ROAD_Y, bz0],
        [bx0, ROAD_Y, bz1],
        [bx0, CURB_Y, bz1],
        [-1.0, 0.0, 0.0],
        shade_rgb(curb_c, 0.88),
    );
    // East face (+X)
    mesh.add_quad_oriented(
        [bx1, CURB_Y, bz1],
        [bx1, ROAD_Y, bz1],
        [bx1, ROAD_Y, bz0],
        [bx1, CURB_Y, bz0],
        [1.0, 0.0, 0.0],
        shade_rgb(curb_c, 0.97),
    );
}

fn build_streetlights(mesh: &mut MeshBuilder) {
    let pole_c = hex_rgb(0x47505B);
    let lamp_c = hex_rgb(0xFFF3C4);

    let positions_along = [26.0, 56.0, 86.0, 114.0, 144.0, 174.0];
    let outer_edge = OUTER_HALF_ROAD + 0.85;
    let far_outer = CHUNK_SIZE - OUTER_HALF_ROAD - 0.85;

    for &p in &positions_along {
        // West and East arterial footpaths
        add_lamp_post(mesh, outer_edge, p, -1.0, 0.0, pole_c, lamp_c);
        add_lamp_post(mesh, far_outer, p, 1.0, 0.0, pole_c, lamp_c);
        // North and South arterial footpaths
        add_lamp_post(mesh, p, outer_edge, 0.0, -1.0, pole_c, lamp_c);
        add_lamp_post(mesh, p, far_outer, 0.0, 1.0, pole_c, lamp_c);
    }
}

fn add_lamp_post(
    mesh: &mut MeshBuilder,
    x: f32,
    z: f32,
    arm_dx: f32,
    arm_dz: f32,
    pole_c: [f32; 3],
    lamp_c: [f32; 3],
) {
    let pole_h = 6.2;
    mesh.add_box_centered(x, CURB_Y, z, 0.22, pole_h, 0.22, pole_c, pole_c);
    let arm_len = 1.4;
    let lx = x + arm_dx * arm_len;
    let lz = z + arm_dz * arm_len;
    mesh.add_box_centered(
        x + arm_dx * (arm_len * 0.5),
        CURB_Y + pole_h - 0.14,
        z + arm_dz * (arm_len * 0.5),
        if arm_dx.abs() > 0.1 { arm_len } else { 0.16 },
        0.14,
        if arm_dz.abs() > 0.1 { arm_len } else { 0.16 },
        pole_c,
        pole_c,
    );
    mesh.add_box_centered(lx, CURB_Y + pole_h - 0.30, lz, 0.42, 0.16, 0.42, lamp_c, pole_c);
}

/// Academic Campus Quad: lush lawn, paved courtyard walkway, limestone/brick halls, optional clock tower.
fn build_campus_quad_block(
    mesh: &mut MeshBuilder,
    rng: &mut Rng,
    px0: f32,
    pz0: f32,
    px1: f32,
    pz1: f32,
    include_clock_tower: bool,
) -> (u32, u32) {
    let lawn = hex_rgb(0x6FA063);
    let path_c = hex_rgb(0xD8D1C4);
    let roof_palette = [0x4B5563, 0x8B4A3A, 0x3D5166, 0x6A4E42];
    let wall_palette = [0xE4D8C3, 0xD9C8B0, 0xB86F5B, 0xDDD6C8, 0xC9B9A0];
    let glass = hex_rgb(0x4C6B82);

    mesh.add_rect_xz(px0, pz0, px1, pz1, PLOT_Y, lawn);

    let mx = (px0 + px1) * 0.5;
    let mz = (pz0 + pz1) * 0.5;

    // Cross walkway slightly elevated for crisp visual hierarchy
    mesh.add_rect_xz(mx - 2.6, pz0, mx + 2.6, pz1, PLOT_Y + 0.02, path_c);
    mesh.add_rect_xz(px0, mz - 2.6, px1, mz + 2.6, PLOT_Y + 0.02, path_c);
    mesh.add_rect_xz(mx - 8.5, mz - 8.5, mx + 8.5, mz + 8.5, PLOT_Y + 0.03, shade_rgb(path_c, 1.03));

    let mut buildings = 0u32;
    let mut trees = 0u32;

    // Place 2-3 academic halls on opposite corners of the quad
    let slots = [
        (px0 + 4.0, pz0 + 4.0, mx - 6.0, mz - 6.0),
        (mx + 6.0, pz0 + 4.0, px1 - 4.0, mz - 6.0),
        (px0 + 4.0, mz + 6.0, mx - 6.0, pz1 - 4.0),
        (mx + 6.0, mz + 6.0, px1 - 4.0, pz1 - 4.0),
    ];

    for (si, &(sx0, sz0, sx1, sz1)) in slots.iter().enumerate() {
        let should_build = if include_clock_tower {
            si != 3
        } else {
            si == 0 || si == 2 || rng.chance(0.55)
        };

        if should_build {
            let wall_c = hex_rgb(*rng.pick(&wall_palette));
            let roof_c = hex_rgb(*rng.pick(&roof_palette));
            let w = (sx1 - sx0) * rng.range_f32(0.72, 0.94);
            let d = (sz1 - sz0) * rng.range_f32(0.62, 0.88);
            let bx = (sx0 + sx1) * 0.5;
            let bz = (sz0 + sz1) * 0.5;
            let stories = rng.range_usize(2, 5);
            let h = stories as f32 * 3.8;

            let x0 = bx - w * 0.5;
            let x1 = bx + w * 0.5;
            let z0 = bz - d * 0.5;
            let z1 = bz + d * 0.5;

            // Stone plinth base
            mesh.add_box_bounds(x0 - 0.5, PLOT_Y, z0 - 0.5, x1 + 0.5, PLOT_Y + 0.9, z1 + 0.5, hex_rgb(0xB8B1A4), hex_rgb(0xC9C2B6));
            // Main hall body
            mesh.add_box_bounds(x0, PLOT_Y + 0.9, z0, x1, PLOT_Y + 0.9 + h, z1, wall_c, shade_rgb(wall_c, 0.94));
            // Window bands
            mesh.add_window_bands(x0, z0, x1, z1, PLOT_Y + 0.9, PLOT_Y + 0.9 + h, 3.8, glass);
            // Roof cornice trim
            mesh.add_box_bounds(x0 - 0.4, PLOT_Y + 0.9 + h, z0 - 0.4, x1 + 0.4, PLOT_Y + 1.4 + h, z1 + 0.4, hex_rgb(0xEDE6D8), hex_rgb(0xF3EEE4));
            // Pitched gable roof
            let ridge_h = rng.range_f32(3.6, 5.4);
            mesh.add_gable_roof(
                x0 - 0.5,
                z0 - 0.5,
                x1 + 0.5,
                z1 + 0.5,
                PLOT_Y + 1.4 + h,
                ridge_h,
                w >= d,
                roof_c,
                wall_c,
            );
            buildings += 1;

            // Add campus signature clock tower on origin block
            if include_clock_tower && si == 0 {
                let tx = x1 - 4.0;
                let tz = z1 - 4.0;
                let tower_h = h + 18.0;
                mesh.add_box_centered(tx, PLOT_Y + 0.9, tz, 6.2, tower_h, 6.2, shade_rgb(wall_c, 1.03), shade_rgb(wall_c, 0.95));
                // Clock faces accent
                let face_c = hex_rgb(0xF8F5EE);
                let face_y = PLOT_Y + 0.9 + tower_h - 4.2;
                mesh.add_box_centered(tx, face_y, tz, 6.45, 2.6, 2.6, face_c, face_c);
                mesh.add_box_centered(tx, face_y, tz, 2.6, 2.6, 6.45, face_c, face_c);
                // Spire pyramid roof
                mesh.add_pyramid_roof(tx - 3.6, tz - 3.6, tx + 3.6, tz + 3.6, PLOT_Y + 0.9 + tower_h, 7.8, hex_rgb(0x3B5368));
            }
        } else {
            // Courtyard grove of trees
            let count = rng.range_usize(3, 6);
            for _ in 0..count {
                let tx = rng.range_f32(sx0 + 3.5, sx1 - 3.5);
                let tz = rng.range_f32(sz0 + 3.5, sz1 - 3.5);
                add_tree(mesh, tx, PLOT_Y, tz, rng.range_f32(0.95, 1.45), rng);
                trees += 1;
            }
        }
    }

    // Center quad sculpture pedestal
    mesh.add_prism(mx, PLOT_Y + 0.03, mz, 2.6, 2.2, 0.7, 8, hex_rgb(0xACA69C), hex_rgb(0xC5BFB5));
    mesh.add_prism(mx, PLOT_Y + 0.73, mz, 0.85, 0.55, 2.4, 6, hex_rgb(0xD9D4CB), hex_rgb(0xE8E4DC));

    (buildings, trees)
}

/// Modern Civic / Innovation Mid-Rise District: stone plaza with stepped glass & concrete towers.
fn build_civic_midrise_block(
    mesh: &mut MeshBuilder,
    rng: &mut Rng,
    px0: f32,
    pz0: f32,
    px1: f32,
    pz1: f32,
) -> (u32, u32) {
    let plaza_c = hex_rgb(0xC7C9CC);
    let wall_palette = [0xD5DCE3, 0xBAC4CE, 0x8F9CAA, 0xE2DFD9, 0x6F7E8D];
    let trim_c = hex_rgb(0xEDF0F3);
    let glass_palette = [0x36546D, 0x2F4E66, 0x41647E, 0x2C4558];

    mesh.add_rect_xz(px0, pz0, px1, pz1, PLOT_Y, plaza_c);

    // Subtle inset plaza planter lawns
    let mx = (px0 + px1) * 0.5;
    let mz = (pz0 + pz1) * 0.5;
    mesh.add_rect_xz(mx - 4.0, mz - 4.0, mx + 4.0, mz + 4.0, PLOT_Y + 0.05, hex_rgb(0x6D9965));

    let mut buildings = 0u32;
    let mut trees = 0u32;

    let slots = [
        (px0 + 3.0, pz0 + 3.0, mx - 3.5, mz - 3.5),
        (mx + 3.5, pz0 + 3.0, px1 - 3.0, mz - 3.5),
        (px0 + 3.0, mz + 3.5, mx - 3.5, pz1 - 3.0),
        (mx + 3.5, mz + 3.5, px1 - 3.0, pz1 - 3.0),
    ];

    for &(sx0, sz0, sx1, sz1) in &slots {
        if rng.chance(0.12) {
            // Open pocket plaza with trees
            mesh.add_rect_xz(sx0 + 1.5, sz0 + 1.5, sx1 - 1.5, sz1 - 1.5, PLOT_Y + 0.03, hex_rgb(0x709C68));
            for _ in 0..4 {
                add_tree(
                    mesh,
                    rng.range_f32(sx0 + 4.0, sx1 - 4.0),
                    PLOT_Y + 0.03,
                    rng.range_f32(sz0 + 4.0, sz1 - 4.0),
                    rng.range_f32(0.95, 1.35),
                    rng,
                );
                trees += 1;
            }
            continue;
        }

        let cx = (sx0 + sx1) * 0.5;
        let cz = (sz0 + sz1) * 0.5;
        let max_w = sx1 - sx0;
        let max_d = sz1 - sz0;
        let w = max_w * rng.range_f32(0.72, 0.92);
        let d = max_d * rng.range_f32(0.72, 0.92);
        let wall_c = hex_rgb(*rng.pick(&wall_palette));
        let glass_c = hex_rgb(*rng.pick(&glass_palette));
        let stories = rng.range_usize(5, 12);
        let h = stories as f32 * 3.6;

        // Podium base
        let podium_h = (h * 0.24).clamp(4.2, 8.5);
        mesh.add_box_centered(cx, PLOT_Y, cz, w, podium_h, d, shade_rgb(wall_c, 0.94), hex_rgb(0xAEB5BC));
        mesh.add_window_bands(cx - w * 0.5, cz - d * 0.5, cx + w * 0.5, cz + d * 0.5, PLOT_Y + 0.4, PLOT_Y + podium_h, 3.6, glass_c);

        // Stepped tower setback
        let tw = w * rng.range_f32(0.68, 0.86);
        let td = d * rng.range_f32(0.68, 0.86);
        let tx0 = cx - tw * 0.5;
        let tx1 = cx + tw * 0.5;
        let tz0 = cz - td * 0.5;
        let tz1 = cz + td * 0.5;

        mesh.add_box_bounds(tx0, PLOT_Y + podium_h, tz0, tx1, PLOT_Y + h, tz1, wall_c, hex_rgb(0x9FA7AF));
        mesh.add_window_bands(tx0, tz0, tx1, tz1, PLOT_Y + podium_h, PLOT_Y + h, 3.6, glass_c);

        // Crisp parapet rim
        mesh.add_box_bounds(tx0 - 0.2, PLOT_Y + h, tz0 - 0.2, tx1 + 0.2, PLOT_Y + h + 0.8, tz1 + 0.2, trim_c, hex_rgb(0x959CA4));

        // Mechanical rooftop penthouse
        let pw = tw * 0.42;
        let pd = td * 0.36;
        mesh.add_box_centered(
            cx + rng.range_f32(-tw * 0.12, tw * 0.12),
            PLOT_Y + h + 0.8,
            cz + rng.range_f32(-td * 0.12, td * 0.12),
            pw,
            rng.range_f32(2.2, 4.2),
            pd,
            hex_rgb(0x7C8691),
            hex_rgb(0x6E7782),
        );
        buildings += 1;
    }

    // Center plaza accent tree
    add_tree(mesh, mx, PLOT_Y + 0.05, mz, 1.3, rng);
    trees += 1;

    (buildings, trees)
}

/// University Village / Residential Block: smaller cozy buildings, sloped roofs, green courtyards.
fn build_residential_block(
    mesh: &mut MeshBuilder,
    rng: &mut Rng,
    px0: f32,
    pz0: f32,
    px1: f32,
    pz1: f32,
) -> (u32, u32) {
    let grass_c = hex_rgb(0x79A66A);
    let wall_palette = [0xEADFD0, 0xDFC7AD, 0xC9B4A1, 0xCDD4C9, 0xD8B4A0, 0xE7E1D6];
    let roof_palette = [0xA45A45, 0x625B58, 0x4E616F, 0x8A5243];
    let glass_c = hex_rgb(0x4F697D);

    mesh.add_rect_xz(px0, pz0, px1, pz1, PLOT_Y, grass_c);

    let mx = (px0 + px1) * 0.5;
    let mz = (pz0 + pz1) * 0.5;
    // Narrow courtyard footpath
    mesh.add_rect_xz(mx - 1.5, pz0, mx + 1.5, pz1, PLOT_Y + 0.02, hex_rgb(0xCEC7BA));

    let mut buildings = 0u32;
    let mut trees = 0u32;

    let cells_x = 2;
    let cells_z = 3;
    let cell_w = (px1 - px0 - 6.0) / cells_x as f32;
    let cell_d = (pz1 - pz0 - 6.0) / cells_z as f32;

    for ix in 0..cells_x {
        for iz in 0..cells_z {
            let sx0 = px0 + 3.0 + ix as f32 * cell_w + 2.5;
            let sx1 = px0 + 3.0 + (ix + 1) as f32 * cell_w - 2.5;
            let sz0 = pz0 + 3.0 + iz as f32 * cell_d + 2.5;
            let sz1 = pz0 + 3.0 + (iz + 1) as f32 * cell_d - 2.5;

            if rng.chance(0.22) {
                add_tree(
                    mesh,
                    (sx0 + sx1) * 0.5,
                    PLOT_Y,
                    (sz0 + sz1) * 0.5,
                    rng.range_f32(1.0, 1.4),
                    rng,
                );
                trees += 1;
                continue;
            }

            let w = (sx1 - sx0) * rng.range_f32(0.68, 0.90);
            let d = (sz1 - sz0) * rng.range_f32(0.68, 0.90);
            let cx = (sx0 + sx1) * 0.5;
            let cz = (sz0 + sz1) * 0.5;
            let stories = rng.range_usize(2, 4);
            let h = stories as f32 * 3.4;
            let wall_c = hex_rgb(*rng.pick(&wall_palette));
            let roof_c = hex_rgb(*rng.pick(&roof_palette));

            let x0 = cx - w * 0.5;
            let x1 = cx + w * 0.5;
            let z0 = cz - d * 0.5;
            let z1 = cz + d * 0.5;

            mesh.add_box_bounds(x0, PLOT_Y, z0, x1, PLOT_Y + h, z1, wall_c, shade_rgb(wall_c, 0.92));
            mesh.add_window_bands(x0, z0, x1, z1, PLOT_Y, PLOT_Y + h, 3.4, glass_c);

            if rng.chance(0.65) {
                mesh.add_gable_roof(
                    x0 - 0.35,
                    z0 - 0.35,
                    x1 + 0.35,
                    z1 + 0.35,
                    PLOT_Y + h,
                    rng.range_f32(2.6, 4.2),
                    w >= d,
                    roof_c,
                    wall_c,
                );
            } else {
                mesh.add_box_bounds(
                    x0 - 0.25,
                    PLOT_Y + h,
                    z0 - 0.25,
                    x1 + 0.25,
                    PLOT_Y + h + 0.55,
                    z1 + 0.25,
                    hex_rgb(0xEDE8DF),
                    hex_rgb(0x8C8983),
                );
            }
            buildings += 1;

            if rng.chance(0.55) {
                add_tree(
                    mesh,
                    if ix == 0 { sx0 - 1.2 } else { sx1 + 1.2 },
                    PLOT_Y,
                    cz + rng.range_f32(-4.0, 4.0),
                    rng.range_f32(0.85, 1.25),
                    rng,
                );
                trees += 1;
            }
        }
    }

    let _ = mz;
    (buildings, trees)
}

/// Central Campus Green / Park Block: open turf, paved walkways, central fountain, scattered groves.
fn build_park_block(
    mesh: &mut MeshBuilder,
    rng: &mut Rng,
    px0: f32,
    pz0: f32,
    px1: f32,
    pz1: f32,
) -> (u32, u32) {
    let park_grass = hex_rgb(0x649A5B);
    let path_c = hex_rgb(0xD5CEBF);
    let stone_c = hex_rgb(0xB8B4AC);
    let water_c = hex_rgb(0x4EA3C4);

    mesh.add_rect_xz(px0, pz0, px1, pz1, PLOT_Y, park_grass);

    let mx = (px0 + px1) * 0.5;
    let mz = (pz0 + pz1) * 0.5;

    // Cross paths + central circular/octagonal plaza
    mesh.add_rect_xz(mx - 2.4, pz0, mx + 2.4, pz1, PLOT_Y + 0.02, path_c);
    mesh.add_rect_xz(px0, mz - 2.4, px1, mz + 2.4, PLOT_Y + 0.02, path_c);
    mesh.add_prism(mx, PLOT_Y + 0.02, mz, 11.0, 11.0, 0.06, 8, stone_c, path_c);

    // Fountain basin + water disk + tiered spire
    mesh.add_prism(mx, PLOT_Y + 0.08, mz, 5.2, 5.4, 0.65, 8, stone_c, hex_rgb(0xCBC7BF));
    mesh.add_prism(mx, PLOT_Y + 0.12, mz, 4.4, 4.4, 0.52, 8, water_c, water_c);
    mesh.add_prism(mx, PLOT_Y + 0.64, mz, 1.0, 0.7, 2.2, 6, stone_c, hex_rgb(0xDDDAD2));
    mesh.add_prism(mx, PLOT_Y + 2.84, mz, 1.7, 1.9, 0.35, 8, stone_c, water_c);

    // Scatter clusters of trees around the four lawn quadrants
    let mut trees = 0u32;
    let quads = [
        (px0 + 4.5, pz0 + 4.5, mx - 8.5, mz - 8.5),
        (mx + 8.5, pz0 + 4.5, px1 - 4.5, mz - 8.5),
        (px0 + 4.5, mz + 8.5, mx - 8.5, pz1 - 4.5),
        (mx + 8.5, mz + 8.5, px1 - 4.5, pz1 - 4.5),
    ];
    for &(qx0, qz0, qx1, qz1) in &quads {
        let count = rng.range_usize(4, 7);
        for _ in 0..count {
            let tx = rng.range_f32(qx0, qx1);
            let tz = rng.range_f32(qz0, qz1);
            add_tree(mesh, tx, PLOT_Y, tz, rng.range_f32(0.9, 1.65), rng);
            trees += 1;
        }
    }

    (0, trees)
}

fn add_tree(mesh: &mut MeshBuilder, x: f32, base_y: f32, z: f32, scale: f32, rng: &mut Rng) {
    let trunk_c = hex_rgb(0x6C4F3D);
    let foliage_palette = [0x4B8B4C, 0x5A9B52, 0x3F7C47, 0x6AA355, 0x50894D];
    let foliage_c = hex_rgb(*rng.pick(&foliage_palette));

    let trunk_h = 2.6 * scale;
    let trunk_r = 0.28 * scale;
    mesh.add_prism(x, base_y, z, trunk_r, trunk_r * 0.72, trunk_h, 5, trunk_c, trunk_c);

    let crown_r = 2.2 * scale;
    let crown_h = 2.6 * scale;
    mesh.add_canopy_cluster(x, base_y + trunk_h + crown_h * 0.55, z, crown_r, crown_h, foliage_c);

    if rng.chance(0.45) {
        mesh.add_canopy_cluster(
            x + rng.range_f32(-0.8, 0.8) * scale,
            base_y + trunk_h + crown_h * 1.15,
            z + rng.range_f32(-0.8, 0.8) * scale,
            crown_r * 0.65,
            crown_h * 0.68,
            shade_rgb(foliage_c, 1.09),
        );
    }
}
