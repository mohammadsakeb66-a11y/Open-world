use crate::mesh_builder::{hex_rgb, shade_rgb, ChunkMeshSet, MaterialId};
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
const MARKING_Y: f32 = 0.028;
const CURB_Y: f32 = 0.18;
const PLOT_Y: f32 = 0.18;

/// Flat stride for tree instances: `[lx, y, lz, scale, rot_y, tint_seed]`.
pub const TREE_INSTANCE_STRIDE: usize = 6;
/// Flat stride for streetlight instances: `[lx, y, lz, dir_x, dir_z]`.
pub const STREETLIGHT_INSTANCE_STRIDE: usize = 5;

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
    pub meshes: ChunkMeshSet,
    /// Flat array `[lx, y, lz, scale, rot_y, tint_seed, ...]` for global `THREE.InstancedMesh` rendering.
    pub tree_instances: Vec<f32>,
    /// Flat array `[lx, y, lz, dir_x, dir_z, ...]` for global `THREE.InstancedMesh` rendering.
    pub streetlight_instances: Vec<f32>,
    pub building_count: u32,
    pub tree_count: u32,
    pub streetlight_count: u32,
}

/// Deterministic world-space district selection so neighborhoods cluster naturally across chunk borders.
fn pick_district(world_seed: u64, cx: i32, cz: i32) -> DistrictType {
    if cx == 0 && cz == 0 {
        return DistrictType::CampusQuad;
    }

    let fx = cx as f32 * 0.48 + (world_seed as f32 * 0.001).sin() * 2.0;
    let fz = cz as f32 * 0.48 + (world_seed as f32 * 0.001).cos() * 2.0;
    let macro_val = (fx.sin() * fz.cos() + (fx * 0.63 + fz * 0.81).sin()) * 0.5;

    let mut rng = Rng::from_chunk(world_seed, cx, cz, 0xD157_41C7);
    let v = macro_val + rng.range_f32(-0.22, 0.22);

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

/// Generate a seamless 200m x 200m chunk with UV-mapped PBR material groups
/// plus separate instance arrays for trees and streetlights.
pub fn generate_chunk(world_seed: u64, cx: i32, cz: i32) -> ChunkData {
    let district = pick_district(world_seed, cx, cz);
    let mut meshes = ChunkMeshSet::new();
    let mut tree_instances: Vec<f32> = Vec::with_capacity(64 * TREE_INSTANCE_STRIDE);
    let mut streetlight_instances: Vec<f32> = Vec::with_capacity(24 * STREETLIGHT_INSTANCE_STRIDE);

    let mut building_count = 0u32;
    let mut tree_count = 0u32;

    build_roads_and_intersections(&mut meshes);
    let streetlight_count = collect_streetlights(&mut streetlight_instances);

    let blocks: [(f32, f32, f32, f32, bool, bool); 4] = [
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

        build_footpath_ring(&mut meshes, bx0, bz0, bx1, bz1, px0, pz0, px1, pz1);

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
                &mut meshes,
                &mut tree_instances,
                &mut block_rng,
                px0,
                pz0,
                px1,
                pz1,
                cx == 0 && cz == 0 && bi == 0,
            ),
            DistrictType::CivicMidrise => build_civic_midrise_block(
                &mut meshes,
                &mut tree_instances,
                &mut block_rng,
                px0,
                pz0,
                px1,
                pz1,
            ),
            DistrictType::ResidentialVillage => build_residential_block(
                &mut meshes,
                &mut tree_instances,
                &mut block_rng,
                px0,
                pz0,
                px1,
                pz1,
            ),
            DistrictType::CampusPark => build_park_block(
                &mut meshes,
                &mut tree_instances,
                &mut block_rng,
                px0,
                pz0,
                px1,
                pz1,
            ),
        };

        building_count += b;
        tree_count += t;

        // Corner avenue tree accent on footpath plaza
        if block_rng.chance(0.68) {
            push_tree(
                &mut tree_instances,
                bx0 + sw_west * 0.52,
                CURB_Y,
                bz0 + sw_north * 0.52,
                block_rng.range_f32(0.82, 1.05),
                &mut block_rng,
            );
            tree_count += 1;
        }
    }

    ChunkData {
        cx,
        cz,
        district,
        meshes,
        tree_instances,
        streetlight_instances,
        building_count,
        tree_count,
        streetlight_count,
    }
}

#[inline]
fn push_tree(instances: &mut Vec<f32>, x: f32, y: f32, z: f32, scale: f32, rng: &mut Rng) {
    let rot_y = rng.range_f32(0.0, std::f32::consts::TAU);
    let tint_seed = rng.next_f32();
    instances.extend_from_slice(&[x, y, z, scale, rot_y, tint_seed]);
}

fn collect_streetlights(out: &mut Vec<f32>) -> u32 {
    let positions_along = [28.0, 60.0, 88.0, 112.0, 140.0, 172.0];
    let outer_edge = OUTER_HALF_ROAD + 0.90;
    let far_outer = CHUNK_SIZE - OUTER_HALF_ROAD - 0.90;
    let mut count = 0u32;

    for &p in &positions_along {
        // West arterial footpath (arm reaches -X over road)
        out.extend_from_slice(&[outer_edge, CURB_Y, p, -1.0, 0.0]);
        // East arterial footpath (arm reaches +X over road)
        out.extend_from_slice(&[far_outer, CURB_Y, p, 1.0, 0.0]);
        // North arterial footpath (arm reaches -Z over road)
        out.extend_from_slice(&[p, CURB_Y, outer_edge, 0.0, -1.0]);
        // South arterial footpath (arm reaches +Z over road)
        out.extend_from_slice(&[p, CURB_Y, far_outer, 0.0, 1.0]);
        count += 4;
    }

    count
}

fn build_roads_and_intersections(meshes: &mut ChunkMeshSet) {
    let road_tint = hex_rgb(0xFFFFFF);
    let intersection_tint = hex_rgb(0xEAECEE);
    let lane_white = hex_rgb(0xF0F2F5);
    let center_amber = hex_rgb(0xE8B44A);

    let xs = [
        0.0,
        OUTER_HALF_ROAD,
        100.0 - INNER_HALF_ROAD,
        100.0 + INNER_HALF_ROAD,
        CHUNK_SIZE - OUTER_HALF_ROAD,
        CHUNK_SIZE,
    ];
    let zs = xs;

    for ix in 0..5 {
        for iz in 0..5 {
            let x_is_road = ix == 0 || ix == 2 || ix == 4;
            let z_is_road = iz == 0 || iz == 2 || iz == 4;
            if !x_is_road && !z_is_road {
                continue;
            }
            let tint = if x_is_road && z_is_road {
                intersection_tint
            } else {
                road_tint
            };
            // 12m world-space repeat keeps asphalt grain crisp without repetition banding
            meshes.add_rect_xz(MaterialId::Asphalt, xs[ix], zs[iz], xs[ix + 1], zs[iz + 1], ROAD_Y, 12.0, tint);
        }
    }

    let seg_spans = [
        (OUTER_HALF_ROAD + 4.5, 100.0 - INNER_HALF_ROAD - 4.5),
        (100.0 + INNER_HALF_ROAD + 4.5, CHUNK_SIZE - OUTER_HALF_ROAD - 4.5),
    ];
    let seam_off = 0.28;
    let stripe_w = 0.22;

    for &(s0, s1) in &seg_spans {
        let len_uv = (s1 - s0) / 8.0;
        // Double-amber avenue centerline (paired across chunk borders with zero z-fighting)
        meshes.add_rect_xz_uv(MaterialId::RoadMarkings, seam_off, s0, seam_off + stripe_w, s1, MARKING_Y, 0.0, 0.0, 1.0, len_uv, center_amber);
        meshes.add_rect_xz_uv(MaterialId::RoadMarkings, CHUNK_SIZE - seam_off - stripe_w, s0, CHUNK_SIZE - seam_off, s1, MARKING_Y, 0.0, 0.0, 1.0, len_uv, center_amber);
        meshes.add_rect_xz_uv(MaterialId::RoadMarkings, s0, seam_off, s1, seam_off + stripe_w, MARKING_Y, 0.0, 0.0, len_uv, 1.0, center_amber);
        meshes.add_rect_xz_uv(MaterialId::RoadMarkings, s0, CHUNK_SIZE - seam_off - stripe_w, s1, CHUNK_SIZE - seam_off, MARKING_Y, 0.0, 0.0, len_uv, 1.0, center_amber);

        // Subtle dashed white lane dividers on internal cross-streets
        let dash_len = 3.8;
        let dash_gap = 4.2;
        let mut p = s0 + 1.0;
        while p + dash_len < s1 - 1.0 {
            meshes.add_rect_xz_uv(MaterialId::RoadMarkings, 99.89, p, 100.11, p + dash_len, MARKING_Y, 0.0, 0.0, 1.0, 1.0, lane_white);
            meshes.add_rect_xz_uv(MaterialId::RoadMarkings, p, 99.89, p + dash_len, 100.11, MARKING_Y, 0.0, 0.0, 1.0, 1.0, lane_white);
            p += dash_len + dash_gap;
        }
    }

    // Zebra crosswalks at central 4-way intersection
    add_crosswalk_x(meshes, 95.8, 104.2, 92.2, 94.8, lane_white);
    add_crosswalk_x(meshes, 95.8, 104.2, 105.2, 107.8, lane_white);
    add_crosswalk_z(meshes, 92.2, 94.8, 95.8, 104.2, lane_white);
    add_crosswalk_z(meshes, 105.2, 107.8, 95.8, 104.2, lane_white);

    // Mid-border crosswalks
    add_crosswalk_x(meshes, 95.8, 104.2, OUTER_HALF_ROAD + 0.5, OUTER_HALF_ROAD + 3.0, lane_white);
    add_crosswalk_x(meshes, 95.8, 104.2, CHUNK_SIZE - OUTER_HALF_ROAD - 3.0, CHUNK_SIZE - OUTER_HALF_ROAD - 0.5, lane_white);
    add_crosswalk_z(meshes, OUTER_HALF_ROAD + 0.5, OUTER_HALF_ROAD + 3.0, 95.8, 104.2, lane_white);
    add_crosswalk_z(meshes, CHUNK_SIZE - OUTER_HALF_ROAD - 3.0, CHUNK_SIZE - OUTER_HALF_ROAD - 0.5, 95.8, 104.2, lane_white);

    // Outer corner arterial crosswalks
    for &start_z in &[OUTER_HALF_ROAD + 0.6, CHUNK_SIZE - OUTER_HALF_ROAD - 3.2] {
        for &ox in &[0.8, 3.0, 5.2] {
            meshes.add_rect_xz_uv(MaterialId::RoadMarkings, ox, start_z, ox + 1.2, start_z + 2.6, MARKING_Y, 0.0, 0.0, 1.0, 1.0, lane_white);
            meshes.add_rect_xz_uv(MaterialId::RoadMarkings, CHUNK_SIZE - ox - 1.2, start_z, CHUNK_SIZE - ox, start_z + 2.6, MARKING_Y, 0.0, 0.0, 1.0, 1.0, lane_white);
        }
    }
    for &start_x in &[OUTER_HALF_ROAD + 0.6, CHUNK_SIZE - OUTER_HALF_ROAD - 3.2] {
        for &oz in &[0.8, 3.0, 5.2] {
            meshes.add_rect_xz_uv(MaterialId::RoadMarkings, start_x, oz, start_x + 2.6, oz + 1.2, MARKING_Y, 0.0, 0.0, 1.0, 1.0, lane_white);
            meshes.add_rect_xz_uv(MaterialId::RoadMarkings, start_x, CHUNK_SIZE - oz - 1.2, start_x + 2.6, CHUNK_SIZE - oz, MARKING_Y, 0.0, 0.0, 1.0, 1.0, lane_white);
        }
    }
}

fn add_crosswalk_x(meshes: &mut ChunkMeshSet, x0: f32, x1: f32, z0: f32, z1: f32, color: [f32; 3]) {
    let count = 5;
    let step = (x1 - x0) / count as f32;
    for i in 0..count {
        let sx0 = x0 + i as f32 * step + step * 0.18;
        let sx1 = x0 + (i + 1) as f32 * step - step * 0.18;
        meshes.add_rect_xz_uv(MaterialId::RoadMarkings, sx0, z0, sx1, z1, MARKING_Y, 0.0, 0.0, 1.0, 1.0, color);
    }
}

fn add_crosswalk_z(meshes: &mut ChunkMeshSet, x0: f32, x1: f32, z0: f32, z1: f32, color: [f32; 3]) {
    let count = 5;
    let step = (z1 - z0) / count as f32;
    for i in 0..count {
        let sz0 = z0 + i as f32 * step + step * 0.18;
        let sz1 = z0 + (i + 1) as f32 * step - step * 0.18;
        meshes.add_rect_xz_uv(MaterialId::RoadMarkings, x0, sz0, x1, sz1, MARKING_Y, 0.0, 0.0, 1.0, 1.0, color);
    }
}

#[allow(clippy::too_many_arguments)]
fn build_footpath_ring(
    meshes: &mut ChunkMeshSet,
    bx0: f32,
    bz0: f32,
    bx1: f32,
    bz1: f32,
    px0: f32,
    pz0: f32,
    px1: f32,
    pz1: f32,
) {
    let top_tint = hex_rgb(0xF6F4EE);
    let curb_tint = hex_rgb(0xB8B5AE);

    meshes.add_rect_xz(MaterialId::Sidewalk, bx0, bz0, bx1, pz0, CURB_Y, 6.0, top_tint);
    meshes.add_rect_xz(MaterialId::Sidewalk, bx0, pz1, bx1, bz1, CURB_Y, 6.0, top_tint);
    meshes.add_rect_xz(MaterialId::Sidewalk, bx0, pz0, px0, pz1, CURB_Y, 6.0, top_tint);
    meshes.add_rect_xz(MaterialId::Sidewalk, px1, pz0, bx1, pz1, CURB_Y, 6.0, top_tint);

    let inv = 1.0 / 4.0;
    let cm = meshes.group_mut(MaterialId::Sidewalk);
    let len_x = (bx1 - bx0) * inv;
    let len_z = (bz1 - bz0) * inv;
    let h = CURB_Y * inv;

    cm.add_quad_oriented([bx1, CURB_Y, bz0], [bx1, ROAD_Y, bz0], [bx0, ROAD_Y, bz0], [bx0, CURB_Y, bz0], [0.0, h], [0.0, 0.0], [len_x, 0.0], [len_x, h], [0.0, 0.0, -1.0], curb_tint);
    cm.add_quad_oriented([bx0, CURB_Y, bz1], [bx0, ROAD_Y, bz1], [bx1, ROAD_Y, bz1], [bx1, CURB_Y, bz1], [0.0, h], [0.0, 0.0], [len_x, 0.0], [len_x, h], [0.0, 0.0, 1.0], curb_tint);
    cm.add_quad_oriented([bx0, CURB_Y, bz0], [bx0, ROAD_Y, bz0], [bx0, ROAD_Y, bz1], [bx0, CURB_Y, bz1], [0.0, h], [0.0, 0.0], [len_z, 0.0], [len_z, h], [-1.0, 0.0, 0.0], curb_tint);
    cm.add_quad_oriented([bx1, CURB_Y, bz1], [bx1, ROAD_Y, bz1], [bx1, ROAD_Y, bz0], [bx1, CURB_Y, bz0], [0.0, h], [0.0, 0.0], [len_z, 0.0], [len_z, h], [1.0, 0.0, 0.0], curb_tint);
}

#[allow(clippy::too_many_arguments)]
fn build_campus_quad_block(
    meshes: &mut ChunkMeshSet,
    tree_instances: &mut Vec<f32>,
    rng: &mut Rng,
    px0: f32,
    pz0: f32,
    px1: f32,
    pz1: f32,
    include_clock_tower: bool,
) -> (u32, u32) {
    let lawn_tint = hex_rgb(0xEEF4E8);
    let path_tint = hex_rgb(0xF3EFE6);
    let roof_palette = [0x6E7885, 0x9C604E, 0x5B6E82, 0x7A6054];
    let stucco_palette = [0xF5ECDC, 0xECE0CC, 0xE6DED0, 0xF0E6D6];
    let brick_palette = [0xC9806B, 0xBA7260, 0xD1937C];

    meshes.add_rect_xz(MaterialId::Grass, px0, pz0, px1, pz1, PLOT_Y, 14.0, lawn_tint);

    let mx = (px0 + px1) * 0.5;
    let mz = (pz0 + pz1) * 0.5;

    meshes.add_rect_xz(MaterialId::Sidewalk, mx - 2.6, pz0, mx + 2.6, pz1, PLOT_Y + 0.025, 6.0, path_tint);
    meshes.add_rect_xz(MaterialId::Sidewalk, px0, mz - 2.6, px1, mz + 2.6, PLOT_Y + 0.025, 6.0, path_tint);
    meshes.add_rect_xz(MaterialId::Sidewalk, mx - 8.5, mz - 8.5, mx + 8.5, mz + 8.5, PLOT_Y + 0.035, 5.5, hex_rgb(0xFAF6EE));

    let mut buildings = 0u32;
    let mut trees = 0u32;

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
            si == 0 || si == 2 || rng.chance(0.58)
        };

        if should_build {
            let use_brick = rng.chance(0.45);
            let wall_mat = if use_brick {
                MaterialId::FacadeBrick
            } else {
                MaterialId::FacadeStucco
            };
            let wall_c = hex_rgb(if use_brick {
                *rng.pick(&brick_palette)
            } else {
                *rng.pick(&stucco_palette)
            });
            let roof_c = hex_rgb(*rng.pick(&roof_palette));

            let w = (sx1 - sx0) * rng.range_f32(0.72, 0.94);
            let d = (sz1 - sz0) * rng.range_f32(0.62, 0.88);
            let bx = (sx0 + sx1) * 0.5;
            let bz = (sz0 + sz1) * 0.5;
            let stories = rng.range_usize(2, 5);
            let floor_h = 3.8;
            let h = stories as f32 * floor_h;

            let x0 = bx - w * 0.5;
            let x1 = bx + w * 0.5;
            let z0 = bz - d * 0.5;
            let z1 = bz + d * 0.5;

            // Stone plinth
            meshes.add_box_bounds(MaterialId::Sidewalk, MaterialId::Sidewalk, x0 - 0.5, PLOT_Y, z0 - 0.5, x1 + 0.5, PLOT_Y + 0.95, z1 + 0.5, 5.0, 5.0, hex_rgb(0xCFC9BD), hex_rgb(0xDBD5C9));
            // Main hall body
            meshes.add_box_bounds(wall_mat, wall_mat, x0, PLOT_Y + 0.95, z0, x1, PLOT_Y + 0.95 + h, z1, 7.5, 7.5, wall_c, shade_rgb(wall_c, 0.95));
            // Reflective glass windows with selective warm emissive interior rooms
            meshes.add_window_facade_bands(x0, z0, x1, z1, PLOT_Y + 0.95, PLOT_Y + 0.95 + h, floor_h, rng.next_f32(), rng.next_f32());
            // Cornice trim
            meshes.add_box_bounds(MaterialId::Sidewalk, MaterialId::Sidewalk, x0 - 0.45, PLOT_Y + 0.95 + h, z0 - 0.45, x1 + 0.45, PLOT_Y + 1.48 + h, z1 + 0.45, 5.0, 5.0, hex_rgb(0xF5F0E6), hex_rgb(0xFAF6EE));
            // Gabled roof
            meshes.add_gable_roof(MaterialId::Roof, wall_mat, x0 - 0.55, z0 - 0.55, x1 + 0.55, z1 + 0.55, PLOT_Y + 1.48 + h, rng.range_f32(3.6, 5.4), w >= d, roof_c, wall_c);
            buildings += 1;

            if include_clock_tower && si == 0 {
                let tx = x1 - 4.0;
                let tz = z1 - 4.0;
                let tower_h = h + 18.5;
                meshes.add_box_centered(MaterialId::FacadeStucco, MaterialId::Sidewalk, tx, PLOT_Y + 0.95, tz, 6.2, tower_h, 6.2, 6.5, 5.0, hex_rgb(0xF5ECDC), hex_rgb(0xEDE6D8));
                // Glowing clock faces using GlassWindow emissive accent band
                let face_y = PLOT_Y + 0.95 + tower_h - 4.2;
                meshes.add_box_centered(MaterialId::GlassWindow, MaterialId::Sidewalk, tx, face_y, tz, 6.45, 2.7, 2.7, 2.7, 4.0, hex_rgb(0xFFF3D4), hex_rgb(0xEDE6D8));
                meshes.add_box_centered(MaterialId::GlassWindow, MaterialId::Sidewalk, tx, face_y, tz, 2.7, 2.7, 6.45, 2.7, 4.0, hex_rgb(0xFFF3D4), hex_rgb(0xEDE6D8));
                // Spire
                meshes.add_pyramid_roof(MaterialId::Roof, tx - 3.7, tz - 3.7, tx + 3.7, tz + 3.7, PLOT_Y + 0.95 + tower_h, 8.2, hex_rgb(0x4F687E));
            }
        } else {
            let count = rng.range_usize(3, 6);
            for _ in 0..count {
                let tx = rng.range_f32(sx0 + 3.5, sx1 - 3.5);
                let tz = rng.range_f32(sz0 + 3.5, sz1 - 3.5);
                push_tree(tree_instances, tx, PLOT_Y, tz, rng.range_f32(1.0, 1.5), rng);
                trees += 1;
            }
        }
    }

    // Quad sculpture pedestal
    meshes.add_prism(MaterialId::Sidewalk, MaterialId::Sidewalk, mx, PLOT_Y + 0.035, mz, 2.6, 2.2, 0.72, 8, 4.0, hex_rgb(0xC9C3B8), hex_rgb(0xDED8CD));
    meshes.add_prism(MaterialId::Sidewalk, MaterialId::Sidewalk, mx, PLOT_Y + 0.755, mz, 0.85, 0.55, 2.5, 6, 3.0, hex_rgb(0xECE7DE), hex_rgb(0xF6F2EA));

    (buildings, trees)
}

#[allow(clippy::too_many_arguments)]
fn build_civic_midrise_block(
    meshes: &mut ChunkMeshSet,
    tree_instances: &mut Vec<f32>,
    rng: &mut Rng,
    px0: f32,
    pz0: f32,
    px1: f32,
    pz1: f32,
) -> (u32, u32) {
    let plaza_tint = hex_rgb(0xDFDFE2);
    let stucco_palette = [0xEDF0F2, 0xD8DFE6, 0xE6E4DF, 0xC8D1DA];
    let trim_tint = hex_rgb(0xF2F4F6);

    meshes.add_rect_xz(MaterialId::Sidewalk, px0, pz0, px1, pz1, PLOT_Y, 6.5, plaza_tint);

    let mx = (px0 + px1) * 0.5;
    let mz = (pz0 + pz1) * 0.5;
    meshes.add_rect_xz(MaterialId::Grass, mx - 4.2, mz - 4.2, mx + 4.2, mz + 4.2, PLOT_Y + 0.04, 12.0, hex_rgb(0xEEF4E8));

    let mut buildings = 0u32;
    let mut trees = 0u32;

    let slots = [
        (px0 + 3.0, pz0 + 3.0, mx - 3.5, mz - 3.5),
        (mx + 3.5, pz0 + 3.0, px1 - 3.0, mz - 3.5),
        (px0 + 3.0, mz + 3.5, mx - 3.5, pz1 - 3.0),
        (mx + 3.5, mz + 3.5, px1 - 3.0, pz1 - 3.0),
    ];

    for &(sx0, sz0, sx1, sz1) in &slots {
        if rng.chance(0.14) {
            meshes.add_rect_xz(MaterialId::Grass, sx0 + 1.5, sz0 + 1.5, sx1 - 1.5, sz1 - 1.5, PLOT_Y + 0.03, 12.0, hex_rgb(0xEEF4E8));
            for _ in 0..4 {
                push_tree(
                    tree_instances,
                    rng.range_f32(sx0 + 4.0, sx1 - 4.0),
                    PLOT_Y + 0.03,
                    rng.range_f32(sz0 + 4.0, sz1 - 4.0),
                    rng.range_f32(0.95, 1.38),
                    rng,
                );
                trees += 1;
            }
            continue;
        }

        let cx = (sx0 + sx1) * 0.5;
        let cz = (sz0 + sz1) * 0.5;
        let w = (sx1 - sx0) * rng.range_f32(0.72, 0.92);
        let d = (sz1 - sz0) * rng.range_f32(0.72, 0.92);
        let wall_c = hex_rgb(*rng.pick(&stucco_palette));
        let floor_h = 3.6;
        let stories = rng.range_usize(5, 12);
        let h = stories as f32 * floor_h;

        let podium_h = (h * 0.24).clamp(4.2, 8.5);
        meshes.add_box_centered(MaterialId::FacadeStucco, MaterialId::Roof, cx, PLOT_Y, cz, w, podium_h, d, 8.0, 6.0, shade_rgb(wall_c, 0.94), hex_rgb(0xA4ACB5));
        meshes.add_window_facade_bands(cx - w * 0.5, cz - d * 0.5, cx + w * 0.5, cz + d * 0.5, PLOT_Y + 0.35, PLOT_Y + podium_h, floor_h, rng.next_f32(), rng.next_f32());

        let tw = w * rng.range_f32(0.68, 0.86);
        let td = d * rng.range_f32(0.68, 0.86);
        let tx0 = cx - tw * 0.5;
        let tx1 = cx + tw * 0.5;
        let tz0 = cz - td * 0.5;
        let tz1 = cz + td * 0.5;

        meshes.add_box_bounds(MaterialId::FacadeStucco, MaterialId::Roof, tx0, PLOT_Y + podium_h, tz0, tx1, PLOT_Y + h, tz1, 8.0, 6.0, wall_c, hex_rgb(0x9BA3AC));
        meshes.add_window_facade_bands(tx0, tz0, tx1, tz1, PLOT_Y + podium_h, PLOT_Y + h, floor_h, rng.next_f32(), rng.next_f32());

        meshes.add_box_bounds(MaterialId::Sidewalk, MaterialId::Roof, tx0 - 0.22, PLOT_Y + h, tz0 - 0.22, tx1 + 0.22, PLOT_Y + h + 0.8, tz1 + 0.22, 5.0, 5.0, trim_tint, hex_rgb(0x929AA3));

        // Mechanical rooftop penthouse
        let pw = tw * 0.42;
        let pd = td * 0.36;
        meshes.add_box_centered(
            MaterialId::Sidewalk,
            MaterialId::Roof,
            cx + rng.range_f32(-tw * 0.12, tw * 0.12),
            PLOT_Y + h + 0.8,
            cz + rng.range_f32(-td * 0.12, td * 0.12),
            pw,
            rng.range_f32(2.2, 4.2),
            pd,
            5.0,
            5.0,
            hex_rgb(0x9DA5AE),
            hex_rgb(0x838B95),
        );
        buildings += 1;
    }

    push_tree(tree_instances, mx, PLOT_Y + 0.04, mz, 1.35, rng);
    trees += 1;

    (buildings, trees)
}

#[allow(clippy::too_many_arguments)]
fn build_residential_block(
    meshes: &mut ChunkMeshSet,
    tree_instances: &mut Vec<f32>,
    rng: &mut Rng,
    px0: f32,
    pz0: f32,
    px1: f32,
    pz1: f32,
) -> (u32, u32) {
    let stucco_palette = [0xF4EAE0, 0xEED8C2, 0xDDE2D8, 0xF0E9DE];
    let brick_palette = [0xCA8770, 0xBE7A66, 0xD49D83];
    let roof_palette = [0xAE644E, 0x6E6764, 0x5B6F7D, 0x935C4C];

    meshes.add_rect_xz(MaterialId::Grass, px0, pz0, px1, pz1, PLOT_Y, 13.0, hex_rgb(0xF0F5EA));

    let mx = (px0 + px1) * 0.5;
    meshes.add_rect_xz(MaterialId::Sidewalk, mx - 1.5, pz0, mx + 1.5, pz1, PLOT_Y + 0.025, 5.5, hex_rgb(0xEFEAE0));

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
                push_tree(tree_instances, (sx0 + sx1) * 0.5, PLOT_Y, (sz0 + sz1) * 0.5, rng.range_f32(1.0, 1.45), rng);
                trees += 1;
                continue;
            }

            let w = (sx1 - sx0) * rng.range_f32(0.68, 0.90);
            let d = (sz1 - sz0) * rng.range_f32(0.68, 0.90);
            let cx = (sx0 + sx1) * 0.5;
            let cz = (sz0 + sz1) * 0.5;
            let floor_h = 3.4;
            let stories = rng.range_usize(2, 4);
            let h = stories as f32 * floor_h;

            let use_brick = rng.chance(0.38);
            let wall_mat = if use_brick { MaterialId::FacadeBrick } else { MaterialId::FacadeStucco };
            let wall_c = hex_rgb(if use_brick { *rng.pick(&brick_palette) } else { *rng.pick(&stucco_palette) });
            let roof_c = hex_rgb(*rng.pick(&roof_palette));

            let x0 = cx - w * 0.5;
            let x1 = cx + w * 0.5;
            let z0 = cz - d * 0.5;
            let z1 = cz + d * 0.5;

            meshes.add_box_bounds(wall_mat, wall_mat, x0, PLOT_Y, z0, x1, PLOT_Y + h, z1, 6.8, 6.8, wall_c, shade_rgb(wall_c, 0.94));
            meshes.add_window_facade_bands(x0, z0, x1, z1, PLOT_Y, PLOT_Y + h, floor_h, rng.next_f32(), rng.next_f32());

            if rng.chance(0.65) {
                meshes.add_gable_roof(MaterialId::Roof, wall_mat, x0 - 0.35, z0 - 0.35, x1 + 0.35, z1 + 0.35, PLOT_Y + h, rng.range_f32(2.6, 4.2), w >= d, roof_c, wall_c);
            } else {
                meshes.add_box_bounds(MaterialId::Sidewalk, MaterialId::Roof, x0 - 0.25, PLOT_Y + h, z0 - 0.25, x1 + 0.25, PLOT_Y + h + 0.55, z1 + 0.25, 5.0, 5.0, hex_rgb(0xF5F0E6), hex_rgb(0x9A9690));
            }
            buildings += 1;

            if rng.chance(0.55) {
                push_tree(
                    tree_instances,
                    if ix == 0 { sx0 - 1.2 } else { sx1 + 1.2 },
                    PLOT_Y,
                    cz + rng.range_f32(-4.0, 4.0),
                    rng.range_f32(0.88, 1.28),
                    rng,
                );
                trees += 1;
            }
        }
    }

    (buildings, trees)
}

#[allow(clippy::too_many_arguments)]
fn build_park_block(
    meshes: &mut ChunkMeshSet,
    tree_instances: &mut Vec<f32>,
    rng: &mut Rng,
    px0: f32,
    pz0: f32,
    px1: f32,
    pz1: f32,
) -> (u32, u32) {
    meshes.add_rect_xz(MaterialId::Grass, px0, pz0, px1, pz1, PLOT_Y, 14.0, hex_rgb(0xE8F3E2));

    let mx = (px0 + px1) * 0.5;
    let mz = (pz0 + pz1) * 0.5;

    meshes.add_rect_xz(MaterialId::Sidewalk, mx - 2.4, pz0, mx + 2.4, pz1, PLOT_Y + 0.025, 5.5, hex_rgb(0xEFEAE0));
    meshes.add_rect_xz(MaterialId::Sidewalk, px0, mz - 2.4, px1, mz + 2.4, PLOT_Y + 0.025, 5.5, hex_rgb(0xEFEAE0));
    meshes.add_prism(MaterialId::Sidewalk, MaterialId::Sidewalk, mx, PLOT_Y + 0.025, mz, 11.2, 11.2, 0.08, 8, 5.5, hex_rgb(0xC9C4BA), hex_rgb(0xEDE8DF));

    // Fountain basin + reflective water disk + tiered spire
    meshes.add_prism(MaterialId::Sidewalk, MaterialId::Sidewalk, mx, PLOT_Y + 0.105, mz, 5.2, 5.4, 0.65, 8, 4.0, hex_rgb(0xC8C4BC), hex_rgb(0xDEDAD2));
    meshes.add_prism(MaterialId::Water, MaterialId::Water, mx, PLOT_Y + 0.145, mz, 4.45, 4.45, 0.52, 8, 3.5, hex_rgb(0xFFFFFF), hex_rgb(0xFFFFFF));
    meshes.add_prism(MaterialId::Sidewalk, MaterialId::Sidewalk, mx, PLOT_Y + 0.665, mz, 1.0, 0.7, 2.2, 6, 3.0, hex_rgb(0xD8D4CC), hex_rgb(0xE6E2DA));
    meshes.add_prism(MaterialId::Sidewalk, MaterialId::Water, mx, PLOT_Y + 2.865, mz, 1.7, 1.9, 0.35, 8, 3.0, hex_rgb(0xD2CEC6), hex_rgb(0xFFFFFF));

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
            push_tree(tree_instances, tx, PLOT_Y, tz, rng.range_f32(0.95, 1.65), rng);
            trees += 1;
        }
    }

    (0, trees)
}
