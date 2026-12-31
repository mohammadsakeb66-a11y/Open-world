use crate::mesh_builder::{hex_rgb, shade_rgb, ChunkMeshSet, MaterialId};
use crate::rng::Rng;

/// World chunk dimension in meters (200m x 200m).
pub const CHUNK_SIZE: f32 = 200.0;

/// Half-width of perimeter arterial roads placed along each chunk boundary (14m avenue across seams).
pub const OUTER_HALF_ROAD: f32 = 7.0;

/// Half-width of the internal cross-street bisecting each chunk at x = 100 and z = 100 (10m wide).
pub const INNER_HALF_ROAD: f32 = 5.0;

pub const OUTER_SIDEWALK: f32 = 3.5;
pub const INNER_SIDEWALK: f32 = 3.0;

const ROAD_Y: f32 = 0.0;
const MARKING_Y: f32 = 0.03;
const CURB_Y: f32 = 0.18;
const PLOT_Y: f32 = 0.18;

// Instance buffer strides exported to JS/Three.js
pub const TREE_STRIDE: usize = 6;        // [lx, y, lz, scale, rot_y, tint]
pub const STREETLIGHT_STRIDE: usize = 5; // [lx, y, lz, dir_x, dir_z]
pub const AUTO_STRIDE: usize = 5;        // [lx, y, lz, rot_y, tint]
pub const BIKE_STRIDE: usize = 5;        // [lx, y, lz, rot_y, tint]
pub const CART_STRIDE: usize = 5;        // [lx, y, lz, rot_y, tint]
pub const POLE_STRIDE: usize = 5;        // [lx, y, lz, dir_x, dir_z]
pub const TANK_STRIDE: usize = 4;        // [lx, y, lz, scale]
pub const BARRIER_STRIDE: usize = 5;     // [lx, y, lz, rot_y, kind]
pub const STALL_STRIDE: usize = 5;       // [lx, y, lz, rot_y, tint]
pub const BUSSTOP_STRIDE: usize = 4;     // [lx, y, lz, rot_y]
pub const ROCK_STRIDE: usize = 5;        // [lx, y, lz, scale, rot_y]
pub const AC_STRIDE: usize = 5;          // [lx, y, lz, rot_y, scale]
pub const POSTER_STRIDE: usize = 5;      // [lx, y, lz, rot_y, atlas_idx]
pub const METRO_LIGHT_STRIDE: usize = 5; // [lx, y, lz, rot_y, length]

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum DistrictType {
    /// St. Stephen's / Hindu / Miranda House inspired red-brick colonial colleges, clock tower, cricket ground, boundary walls & entrance gates.
    NorthCampusHeritage,
    /// Dense 3-4 story flat-roofed Kamla Nagar apartments, balconies, water tanks, AC units, tin awnings, shuttered shops & neon Hindi/English signboards.
    KamlaNagarMarket,
    /// Elevated concrete Delhi Metro viaduct with Y-pillars, tracks, full Vishwavidyalaya station, roundabouts, flyover ramps & divider railings.
    VishwavidyalayaMetro,
    /// Lush rocky Kamla Nehru Ridge forest trails with ruins/Flagstaff Tower on one side & bustling Sabzi Mandi open-air market on the other.
    RidgeAndSabziMandi,
}

impl DistrictType {
    pub fn as_str(&self) -> &'static str {
        match self {
            DistrictType::NorthCampusHeritage => "North Campus Heritage",
            DistrictType::KamlaNagarMarket => "Kamla Nagar Market",
            DistrictType::VishwavidyalayaMetro => "Vishwavidyalaya Metro",
            DistrictType::RidgeAndSabziMandi => "Ridge & Sabzi Mandi",
        }
    }
}

#[derive(Clone, Debug, Default)]
pub struct ChunkProps {
    pub trees: Vec<f32>,
    pub streetlights: Vec<f32>,
    pub autos: Vec<f32>,
    pub bikes: Vec<f32>,
    pub carts: Vec<f32>,
    pub poles: Vec<f32>,
    pub tanks: Vec<f32>,
    pub barriers: Vec<f32>,
    pub stalls: Vec<f32>,
    pub bus_stops: Vec<f32>,
    pub rocks: Vec<f32>,
    pub ac_units: Vec<f32>,
    pub posters: Vec<f32>,
    pub metro_lights: Vec<f32>,
}

#[derive(Clone, Debug)]
pub struct ChunkData {
    pub cx: i32,
    pub cz: i32,
    pub district: DistrictType,
    pub meshes: ChunkMeshSet,
    pub props: ChunkProps,
    /// Flat static AABB collider list `[cx, cy, cz, hx, hy, hz, ...]` in chunk-local meters.
    pub colliders: Vec<f32>,
    pub building_count: u32,
    pub tree_count: u32,
    pub streetlight_count: u32,
}

#[inline]
fn push_collider_bounds(out: &mut Vec<f32>, x0: f32, y0: f32, z0: f32, x1: f32, y1: f32, z1: f32) {
    let cx = (x0 + x1) * 0.5;
    let cy = (y0 + y1) * 0.5;
    let cz = (z0 + z1) * 0.5;
    let hx = ((x1 - x0) * 0.5).max(0.1);
    let hy = ((y1 - y0) * 0.5).max(0.1);
    let hz = ((z1 - z0) * 0.5).max(0.1);
    out.extend_from_slice(&[cx, cy, cz, hx, hy, hz]);
}

#[inline]
fn push_collider_centered(out: &mut Vec<f32>, cx: f32, base_y: f32, cz: f32, w: f32, h: f32, d: f32) {
    out.extend_from_slice(&[cx, base_y + h * 0.5, cz, w * 0.5, h * 0.5, d * 0.5]);
}

/// Returns true for every chunk row carrying the continuous East-West Delhi Metro viaduct.
#[inline]
fn is_metro_corridor(cz: i32) -> bool {
    cz.rem_euclid(4) == 3 // includes cz = -1 right next to origin!
}

/// Guarantee all 4 iconic Delhi zones cluster right around (0, 0) for instant exploration,
/// then smoothly repeat across the infinite world.
fn pick_district(world_seed: u64, cx: i32, cz: i32) -> DistrictType {
    if is_metro_corridor(cz) {
        return DistrictType::VishwavidyalayaMetro;
    }
    if cx == 0 && cz == 0 {
        return DistrictType::NorthCampusHeritage;
    }
    if cx == 1 && cz == 0 {
        return DistrictType::KamlaNagarMarket;
    }
    if cx == -1 && cz == 0 {
        return DistrictType::RidgeAndSabziMandi;
    }

    let fx = cx as f32 * 0.52 + (world_seed as f32 * 0.001).sin() * 1.6;
    let fz = cz as f32 * 0.52 + (world_seed as f32 * 0.001).cos() * 1.6;
    let signal = (fx.sin() * fz.cos() + (fx * 0.7 - fz * 0.6).cos()) * 0.5;
    let mut rng = Rng::from_chunk(world_seed, cx, cz, 0xD157_41C7);
    let v = signal + rng.range_f32(-0.18, 0.18);

    if v > 0.25 {
        DistrictType::KamlaNagarMarket
    } else if v > -0.22 {
        DistrictType::NorthCampusHeritage
    } else {
        DistrictType::RidgeAndSabziMandi
    }
}

pub fn generate_chunk(world_seed: u64, cx: i32, cz: i32) -> ChunkData {
    let district = pick_district(world_seed, cx, cz);
    let mut meshes = ChunkMeshSet::new();
    let mut props = ChunkProps::default();
    let mut colliders: Vec<f32> = Vec::with_capacity(96 * 6);
    let mut rng = Rng::from_chunk(world_seed, cx, cz, 0xDE14_0001);

    let mut building_count = 0u32;

    build_roads_and_intersections(&mut meshes, district == DistrictType::VishwavidyalayaMetro);
    let streetlight_count = collect_streetlights_and_poles(&mut props, &mut rng, district);
    populate_curb_clutter(&mut props, &mut rng, district);

    // Build continuous elevated Delhi Metro viaduct along z = 100 across every metro corridor chunk
    if district == DistrictType::VishwavidyalayaMetro {
        let has_station = cx.rem_euclid(2) == 0; // (0, -1) gets the signature Vishwavidyalaya Metro Station!
        build_metro_corridor(&mut meshes, &mut props, &mut colliders, has_station, cx == 0 && cz == -1);
    }

    let blocks: [(f32, f32, f32, f32, bool, bool); 4] = [
        (OUTER_HALF_ROAD, OUTER_HALF_ROAD, 100.0 - INNER_HALF_ROAD, 100.0 - INNER_HALF_ROAD, true, true),
        (100.0 + INNER_HALF_ROAD, OUTER_HALF_ROAD, CHUNK_SIZE - OUTER_HALF_ROAD, 100.0 - INNER_HALF_ROAD, false, true),
        (OUTER_HALF_ROAD, 100.0 + INNER_HALF_ROAD, 100.0 - INNER_HALF_ROAD, CHUNK_SIZE - OUTER_HALF_ROAD, true, false),
        (100.0 + INNER_HALF_ROAD, 100.0 + INNER_HALF_ROAD, CHUNK_SIZE - OUTER_HALF_ROAD, CHUNK_SIZE - OUTER_HALF_ROAD, false, false),
    ];

    for (bi, &(bx0, bz0, bx1, bz1, outer_west, outer_north)) in blocks.iter().enumerate() {
        let mut brng = Rng::from_chunk(world_seed, cx, cz, 0xB10C_0000 + bi as u64);

        let sw_west = if outer_west { OUTER_SIDEWALK } else { INNER_SIDEWALK };
        let sw_east = if outer_west { INNER_SIDEWALK } else { OUTER_SIDEWALK };
        let sw_north = if outer_north { OUTER_SIDEWALK } else { INNER_SIDEWALK };
        let sw_south = if outer_north { INNER_SIDEWALK } else { OUTER_SIDEWALK };

        let px0 = bx0 + sw_west;
        let px1 = bx1 - sw_east;
        let pz0 = bz0 + sw_north;
        let pz1 = bz1 - sw_south;

        build_footpath_ring(&mut meshes, bx0, bz0, bx1, bz1, px0, pz0, px1, pz1);

        let b = match district {
            DistrictType::NorthCampusHeritage => {
                build_north_campus_block(&mut meshes, &mut props, &mut colliders, &mut brng, px0, pz0, px1, pz1, cx == 0 && cz == 0, bi)
            }
            DistrictType::KamlaNagarMarket => {
                build_kamla_nagar_block(&mut meshes, &mut props, &mut colliders, &mut brng, px0, pz0, px1, pz1, bi)
            }
            DistrictType::VishwavidyalayaMetro => {
                build_metro_side_block(&mut meshes, &mut props, &mut colliders, &mut brng, px0, pz0, px1, pz1, bi)
            }
            DistrictType::RidgeAndSabziMandi => {
                if bi == 0 || bi == 2 {
                    build_kamla_nehru_ridge_block(&mut meshes, &mut props, &mut colliders, &mut brng, px0, pz0, px1, pz1, bi == 0)
                } else {
                    build_sabzi_mandi_block(&mut meshes, &mut props, &mut colliders, &mut brng, px0, pz0, px1, pz1)
                }
            }
        };

        building_count += b;

        // Dense Delhi streetlife right on footpaths (chai tapris, momo carts, neem trees, posters)
        populate_sidewalk_life(&mut props, &mut brng, bx0, bz0, bx1, bz1, px0, pz0, px1, pz1, district);
    }

    let tree_count = (props.trees.len() / TREE_STRIDE) as u32;

    ChunkData {
        cx,
        cz,
        district,
        meshes,
        props,
        colliders,
        building_count,
        tree_count,
        streetlight_count,
    }
}

#[inline]
fn push_tree(p: &mut ChunkProps, x: f32, y: f32, z: f32, scale: f32, rng: &mut Rng) {
    p.trees.extend_from_slice(&[x, y, z, scale, rng.range_f32(0.0, std::f32::consts::TAU), rng.next_f32()]);
}

fn collect_streetlights_and_poles(p: &mut ChunkProps, rng: &mut Rng, district: DistrictType) -> u32 {
    let positions = [26.0, 56.0, 84.0, 116.0, 144.0, 174.0];
    let outer_edge = OUTER_HALF_ROAD + 0.90;
    let far_outer = CHUNK_SIZE - OUTER_HALF_ROAD - 0.90;
    let mut count = 0u32;

    for (i, &pos) in positions.iter().enumerate() {
        p.streetlights.extend_from_slice(&[outer_edge, CURB_Y, pos, -1.0, 0.0]);
        p.streetlights.extend_from_slice(&[far_outer, CURB_Y, pos, 1.0, 0.0]);
        p.streetlights.extend_from_slice(&[pos, CURB_Y, outer_edge, 0.0, -1.0]);
        p.streetlights.extend_from_slice(&[pos, CURB_Y, far_outer, 0.0, 1.0]);
        count += 4;

        // Concrete Delhi utility poles with sagging overhead cables along markets & heritage lanes
        if district != DistrictType::VishwavidyalayaMetro && i % 2 == 0 {
            p.poles.extend_from_slice(&[outer_edge + 1.8, CURB_Y, pos + 4.0, -1.0, 0.0]);
            p.poles.extend_from_slice(&[far_outer - 1.8, CURB_Y, pos + 4.0, 1.0, 0.0]);
        }
    }

    // Add DTC bus stop shelters along arterial avenues
    p.bus_stops.extend_from_slice(&[outer_edge + 1.4, CURB_Y, 44.0, 0.0]);
    p.bus_stops.extend_from_slice(&[far_outer - 1.4, CURB_Y, 156.0, std::f32::consts::PI]);
    if rng.chance(0.75) {
        p.bus_stops.extend_from_slice(&[136.0, CURB_Y, outer_edge + 1.4, std::f32::consts::FRAC_PI_2]);
    }
    count
}

fn populate_curb_clutter(p: &mut ChunkProps, rng: &mut Rng, district: DistrictType) {
    let lane_spots = [22.0, 38.0, 52.0, 68.0, 79.0, 122.0, 138.0, 152.0, 166.0, 180.0];
    let density = match district {
        DistrictType::KamlaNagarMarket => 0.85,
        DistrictType::VishwavidyalayaMetro => 0.72,
        DistrictType::RidgeAndSabziMandi => 0.65,
        DistrictType::NorthCampusHeritage => 0.55,
    };

    for &s in &lane_spots {
        // Parked yellow-green Delhi auto-rickshaws & motorcycles hugging outer curbs
        if rng.chance(density * 0.45) {
            p.autos.extend_from_slice(&[OUTER_HALF_ROAD - 1.65, ROAD_Y, s, rng.range_f32(-0.08, 0.08), rng.next_f32()]);
        }
        if rng.chance(density * 0.40) {
            p.autos.extend_from_slice(&[CHUNK_SIZE - OUTER_HALF_ROAD + 1.65, ROAD_Y, s, std::f32::consts::PI + rng.range_f32(-0.08, 0.08), rng.next_f32()]);
        }
        if rng.chance(density * 0.62) {
            p.bikes.extend_from_slice(&[OUTER_HALF_ROAD + 0.55, CURB_Y, s + rng.range_f32(-2.0, 2.0), rng.range_f32(1.2, 1.8), rng.next_f32()]);
        }
        if rng.chance(density * 0.58) {
            p.bikes.extend_from_slice(&[s + rng.range_f32(-2.0, 2.0), CURB_Y, OUTER_HALF_ROAD + 0.60, rng.range_f32(-0.3, 0.3), rng.next_f32()]);
        }
        // Concrete Jersey barriers & dustbins
        if district == DistrictType::VishwavidyalayaMetro && rng.chance(0.70) {
            p.barriers.extend_from_slice(&[s, ROAD_Y, 94.8, std::f32::consts::FRAC_PI_2, 0.0]);
            p.barriers.extend_from_slice(&[s, ROAD_Y, 105.2, std::f32::consts::FRAC_PI_2, 0.0]);
        } else if rng.chance(0.28) {
            p.barriers.extend_from_slice(&[s, CURB_Y, OUTER_HALF_ROAD + 0.72, 0.0, 1.0]); // dustbin
        }
    }

    // Internal cross-street market congestion
    if district == DistrictType::KamlaNagarMarket || district == DistrictType::RidgeAndSabziMandi {
        for &s in &[24.0, 42.0, 62.0, 78.0, 124.0, 146.0, 170.0] {
            if rng.chance(0.55) {
                p.bikes.extend_from_slice(&[95.0 + 0.65, CURB_Y, s, 1.45, rng.next_f32()]);
            }
            if rng.chance(0.45) {
                p.autos.extend_from_slice(&[105.0 - 1.55, ROAD_Y, s, 0.0, rng.next_f32()]);
            }
        }
    }
}

#[allow(clippy::too_many_arguments)]
fn populate_sidewalk_life(
    p: &mut ChunkProps,
    rng: &mut Rng,
    bx0: f32,
    bz0: f32,
    bx1: f32,
    bz1: f32,
    px0: f32,
    pz0: f32,
    px1: f32,
    pz1: f32,
    district: DistrictType,
) {
    // Chai tapris & momo street-food carts on bustling footpaths
    let cart_chance = match district {
        DistrictType::KamlaNagarMarket => 0.85,
        DistrictType::RidgeAndSabziMandi => 0.75,
        DistrictType::VishwavidyalayaMetro => 0.70,
        DistrictType::NorthCampusHeritage => 0.60,
    };

    if rng.chance(cart_chance) {
        let cx = rng.range_f32(px0 + 8.0, px1 - 8.0);
        p.carts.extend_from_slice(&[cx, CURB_Y, bz0 + 1.85, 0.0, rng.next_f32()]);
    }
    if rng.chance(cart_chance * 0.75) {
        let cz = rng.range_f32(pz0 + 8.0, pz1 - 8.0);
        p.carts.extend_from_slice(&[bx1 - 1.85, CURB_Y, cz, std::f32::consts::FRAC_PI_2, rng.next_f32()]);
    }
    // Weathered street posters / DU election graffiti decals on corners
    if rng.chance(0.75) {
        p.posters.extend_from_slice(&[px0 + 5.0, CURB_Y + 1.05, pz0 - 0.12, 0.0, (rng.next_f32() * 4.0).floor()]);
    }
    // Roadside dustbins & bollards
    p.barriers.extend_from_slice(&[bx0 + 2.0, CURB_Y, bz1 - 2.0, 0.0, 1.0]);
    if rng.chance(0.65) {
        push_tree(p, bx0 + (px0 - bx0) * 0.52, CURB_Y, bz0 + (pz0 - bz0) * 0.52, rng.range_f32(0.85, 1.1), rng);
    }
    if district == DistrictType::KamlaNagarMarket && rng.chance(0.60) {
        let cx = rng.range_f32(px0 + 10.0, px1 - 10.0);
        p.carts.extend_from_slice(&[cx, CURB_Y, bz1 - 1.85, std::f32::consts::PI, rng.next_f32()]);
    }
}

fn build_roads_and_intersections(meshes: &mut ChunkMeshSet, is_metro: bool) {
    let road_tint = hex_rgb(0xFFFFFF);
    let intersection_tint = hex_rgb(0xECEEF0);
    let lane_white = hex_rgb(0xF0F2F5);
    let center_amber = hex_rgb(0xEAA83E);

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
            let tint = if x_is_road && z_is_road { intersection_tint } else { road_tint };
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
        meshes.add_rect_xz_uv(MaterialId::RoadMarkings, seam_off, s0, seam_off + stripe_w, s1, MARKING_Y, 0.0, 0.0, 1.0, len_uv, center_amber);
        meshes.add_rect_xz_uv(MaterialId::RoadMarkings, CHUNK_SIZE - seam_off - stripe_w, s0, CHUNK_SIZE - seam_off, s1, MARKING_Y, 0.0, 0.0, 1.0, len_uv, center_amber);
        meshes.add_rect_xz_uv(MaterialId::RoadMarkings, s0, seam_off, s1, seam_off + stripe_w, MARKING_Y, 0.0, 0.0, len_uv, 1.0, center_amber);
        meshes.add_rect_xz_uv(MaterialId::RoadMarkings, s0, CHUNK_SIZE - seam_off - stripe_w, s1, CHUNK_SIZE - seam_off, MARKING_Y, 0.0, 0.0, len_uv, 1.0, center_amber);

        let dash_len = 3.8;
        let dash_gap = 4.2;
        let mut p = s0 + 1.0;
        while p + dash_len < s1 - 1.0 {
            meshes.add_rect_xz_uv(MaterialId::RoadMarkings, 99.89, p, 100.11, p + dash_len, MARKING_Y, 0.0, 0.0, 1.0, 1.0, lane_white);
            meshes.add_rect_xz_uv(MaterialId::RoadMarkings, p, 99.89, p + dash_len, 100.11, MARKING_Y, 0.0, 0.0, 1.0, 1.0, lane_white);
            p += dash_len + dash_gap;
        }
    }

    // Zebra crosswalks
    add_crosswalk_x(meshes, 95.8, 104.2, 92.2, 94.8, lane_white);
    add_crosswalk_x(meshes, 95.8, 104.2, 105.2, 107.8, lane_white);
    add_crosswalk_z(meshes, 92.2, 94.8, 95.8, 104.2, lane_white);
    add_crosswalk_z(meshes, 105.2, 107.8, 95.8, 104.2, lane_white);

    add_crosswalk_x(meshes, 95.8, 104.2, OUTER_HALF_ROAD + 0.5, OUTER_HALF_ROAD + 3.0, lane_white);
    add_crosswalk_x(meshes, 95.8, 104.2, CHUNK_SIZE - OUTER_HALF_ROAD - 3.0, CHUNK_SIZE - OUTER_HALF_ROAD - 0.5, lane_white);
    add_crosswalk_z(meshes, OUTER_HALF_ROAD + 0.5, OUTER_HALF_ROAD + 3.0, 95.8, 104.2, lane_white);
    add_crosswalk_z(meshes, CHUNK_SIZE - OUTER_HALF_ROAD - 3.0, CHUNK_SIZE - OUTER_HALF_ROAD - 0.5, 95.8, 104.2, lane_white);

    // Central roundabout island & greenery on Metro highway intersections
    if is_metro {
        meshes.add_prism(MaterialId::Sidewalk, MaterialId::Grass, 100.0, ROAD_Y, 100.0, 6.2, 5.9, 0.28, 12, 6.0, hex_rgb(0xD2CEC6), hex_rgb(0xEEF4E8));
        meshes.add_prism(MaterialId::Sidewalk, MaterialId::Sidewalk, 100.0, ROAD_Y + 0.28, 100.0, 2.0, 1.5, 0.85, 8, 3.0, hex_rgb(0xC2BEB6), hex_rgb(0xE6E2DA));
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

    let inv = 0.25;
    let cm = meshes.group_mut(MaterialId::Sidewalk);
    let len_x = (bx1 - bx0) * inv;
    let len_z = (bz1 - bz0) * inv;
    let h = CURB_Y * inv;

    cm.add_quad_oriented([bx1, CURB_Y, bz0], [bx1, ROAD_Y, bz0], [bx0, ROAD_Y, bz0], [bx0, CURB_Y, bz0], [0.0, h], [0.0, 0.0], [len_x, 0.0], [len_x, h], [0.0, 0.0, -1.0], curb_tint);
    cm.add_quad_oriented([bx0, CURB_Y, bz1], [bx0, ROAD_Y, bz1], [bx1, ROAD_Y, bz1], [bx1, CURB_Y, bz1], [0.0, h], [0.0, 0.0], [len_x, 0.0], [len_x, h], [0.0, 0.0, 1.0], curb_tint);
    cm.add_quad_oriented([bx0, CURB_Y, bz0], [bx0, ROAD_Y, bz0], [bx0, ROAD_Y, bz1], [bx0, CURB_Y, bz1], [0.0, h], [0.0, 0.0], [len_z, 0.0], [len_z, h], [-1.0, 0.0, 0.0], curb_tint);
    cm.add_quad_oriented([bx1, CURB_Y, bz1], [bx1, ROAD_Y, bz1], [bx1, ROAD_Y, bz0], [bx1, CURB_Y, bz0], [0.0, h], [0.0, 0.0], [len_z, 0.0], [len_z, h], [1.0, 0.0, 0.0], curb_tint);
}

// =========================================================================
// DISTRICT 1: NORTH CAMPUS HERITAGE ZONE (St. Stephen's / Hindu / Miranda)
// =========================================================================
#[allow(clippy::too_many_arguments)]
fn build_north_campus_block(
    meshes: &mut ChunkMeshSet,
    props: &mut ChunkProps,
    colliders: &mut Vec<f32>,
    rng: &mut Rng,
    px0: f32,
    pz0: f32,
    px1: f32,
    pz1: f32,
    is_origin: bool,
    bi: usize,
) -> u32 {
    let red_brick = hex_rgb(0xB4533C);
    let deep_brick = hex_rgb(0x9E4632);
    let white_trim = hex_rgb(0xF7F4EC);
    let slate_roof = hex_rgb(0x4D5560);
    let terra_roof = hex_rgb(0x8E4332);

    meshes.add_rect_xz(MaterialId::Grass, px0, pz0, px1, pz1, PLOT_Y, 14.0, hex_rgb(0xEAF2E0));

    // Perimeter red-brick boundary walls with iron grille top rails + iconic entrance gate!
    let mx = (px0 + px1) * 0.5;
    let mz = (pz0 + pz1) * 0.5;
    let gate_gap = 6.5;

    meshes.add_boundary_wall(px0 + 0.5, pz0 + 0.5, mx - gate_gap, pz0 + 0.5, PLOT_Y, MaterialId::FacadeBrick, red_brick);
    push_collider_bounds(colliders, px0 + 0.5, PLOT_Y, pz0 + 0.25, mx - gate_gap, PLOT_Y + 2.5, pz0 + 0.75);
    meshes.add_boundary_wall(mx + gate_gap, pz0 + 0.5, px1 - 0.5, pz0 + 0.5, PLOT_Y, MaterialId::FacadeBrick, red_brick);
    push_collider_bounds(colliders, mx + gate_gap, PLOT_Y, pz0 + 0.25, px1 - 0.5, PLOT_Y + 2.5, pz0 + 0.75);
    meshes.add_boundary_wall(px0 + 0.5, pz1 - 0.5, mx - gate_gap, pz1 - 0.5, PLOT_Y, MaterialId::FacadeBrick, red_brick);
    push_collider_bounds(colliders, px0 + 0.5, PLOT_Y, pz1 - 0.75, mx - gate_gap, PLOT_Y + 2.5, pz1 - 0.25);
    meshes.add_boundary_wall(mx + gate_gap, pz1 - 0.5, px1 - 0.5, pz1 - 0.5, PLOT_Y, MaterialId::FacadeBrick, red_brick);
    push_collider_bounds(colliders, mx + gate_gap, PLOT_Y, pz1 - 0.75, px1 - 0.5, PLOT_Y + 2.5, pz1 - 0.25);
    meshes.add_boundary_wall(px0 + 0.5, pz0 + 0.5, px0 + 0.5, pz1 - 0.5, PLOT_Y, MaterialId::FacadeBrick, red_brick);
    push_collider_bounds(colliders, px0 + 0.25, PLOT_Y, pz0 + 0.5, px0 + 0.75, PLOT_Y + 2.5, pz1 - 0.5);
    meshes.add_boundary_wall(px1 - 0.5, pz0 + 0.5, px1 - 0.5, pz1 - 0.5, PLOT_Y, MaterialId::FacadeBrick, red_brick);
    push_collider_bounds(colliders, px1 - 0.75, PLOT_Y, pz0 + 0.5, px1 - 0.25, PLOT_Y + 2.5, pz1 - 0.5);

    // Iconic colonial college entrance gate pillars & arch lintel on South (+Z) side
    for &gx in &[mx - gate_gap, mx + gate_gap] {
        meshes.add_box_centered(MaterialId::FacadeBrick, MaterialId::Sidewalk, gx, PLOT_Y, pz1 - 0.5, 1.5, 5.2, 1.5, 3.5, 3.5, red_brick, white_trim);
        push_collider_centered(colliders, gx, PLOT_Y, pz1 - 0.5, 1.5, 5.2, 1.5);
        meshes.add_box_centered(MaterialId::FacadeStucco, MaterialId::Sidewalk, gx, PLOT_Y + 5.2, pz1 - 0.5, 1.9, 0.55, 1.9, 3.0, 3.0, white_trim, white_trim);
    }
    meshes.add_box_centered(MaterialId::FacadeStucco, MaterialId::Sidewalk, mx, PLOT_Y + 5.05, pz1 - 0.5, gate_gap * 2.0 + 1.8, 0.9, 1.1, 6.0, 4.0, white_trim, white_trim);
    // Gate college neon/brass signboard
    meshes.add_neon_sign(mx, PLOT_Y + 5.5, pz1 + 0.08, 6.2, 1.2, 0, if bi % 2 == 0 { 2 } else { 0 });

    // Paved walkways leading from entrance gate into quad
    meshes.add_rect_xz(MaterialId::Sidewalk, mx - 2.8, pz0 + 0.8, mx + 2.8, pz1 - 0.8, PLOT_Y + 0.025, 6.0, hex_rgb(0xEFEAE0));
    meshes.add_rect_xz(MaterialId::Sidewalk, px0 + 0.8, mz - 2.6, px1 - 0.8, mz + 2.6, PLOT_Y + 0.025, 6.0, hex_rgb(0xEFEAE0));

    // Block 1 on origin: dedicated Heritage Cricket Ground!
    if bi == 1 && is_origin {
        meshes.add_prism(MaterialId::Grass, MaterialId::Grass, mx, PLOT_Y + 0.01, mz, 33.0, 33.0, 0.03, 18, 10.0, hex_rgb(0xDCECCF), hex_rgb(0xDCECCF));
        meshes.add_rect_xz(MaterialId::Sidewalk, mx - 1.8, mz - 11.0, mx + 1.8, mz + 11.0, PLOT_Y + 0.048, 4.0, hex_rgb(0xDFC9A1));
        meshes.add_box_centered(MaterialId::FacadeBrick, MaterialId::Sidewalk, mx, PLOT_Y, pz0 + 8.5, 22.0, 5.2, 8.5, 6.0, 5.0, red_brick, white_trim);
        push_collider_centered(colliders, mx, PLOT_Y, pz0 + 8.5, 22.0, 5.2, 8.5);
        meshes.add_gable_roof(MaterialId::Roof, MaterialId::FacadeStucco, mx - 11.5, pz0 + 3.8, mx + 11.5, pz0 + 13.2, PLOT_Y + 5.2, 2.8, true, terra_roof, white_trim);
        for &col_x in &[-8.0, -4.0, 0.0, 4.0, 8.0] {
            meshes.add_box_centered(MaterialId::FacadeStucco, MaterialId::Sidewalk, mx + col_x, PLOT_Y, pz0 + 13.4, 0.55, 4.2, 0.55, 2.5, 2.5, white_trim, white_trim);
        }
        for &tx in &[px0 + 6.0, px1 - 6.0, px0 + 11.0, px1 - 11.0] {
            push_tree(props, tx, PLOT_Y, pz0 + 9.0, rng.range_f32(1.15, 1.55), rng);
            push_tree(props, tx, PLOT_Y, pz1 - 9.0, rng.range_f32(1.1, 1.5), rng);
        }
        return 1;
    }

    let mut buildings = 0u32;

    // Grand Red-Brick Colonial Main College Wing (North edge of quad)
    let wing_w = (px1 - px0) * 0.78;
    let wing_d = 17.5;
    let wing_h = if bi == 0 { 13.2 } else { 10.6 };
    let wx0 = mx - wing_w * 0.5;
    let wx1 = mx + wing_w * 0.5;
    let wz0 = pz0 + 5.5;
    let wz1 = wz0 + wing_d;

    meshes.add_box_bounds(MaterialId::Sidewalk, MaterialId::Sidewalk, wx0 - 0.6, PLOT_Y, wz0 - 0.6, wx1 + 0.6, PLOT_Y + 1.0, wz1 + 0.6, 5.0, 5.0, white_trim, white_trim);
    meshes.add_box_bounds(MaterialId::FacadeBrick, MaterialId::Sidewalk, wx0, PLOT_Y + 1.0, wz0, wx1, PLOT_Y + 1.0 + wing_h, wz1, 7.0, 6.0, red_brick, white_trim);
    push_collider_bounds(colliders, wx0 - 0.5, PLOT_Y, wz0 - 0.5, wx1 + 0.5, PLOT_Y + 1.0 + wing_h, wz1 + 1.6);

    let pillars = 9;
    for i in 0..pillars {
        let px = wx0 + 1.8 + i as f32 * ((wing_w - 3.6) / (pillars - 1) as f32);
        meshes.add_box_centered(MaterialId::FacadeStucco, MaterialId::Sidewalk, px, PLOT_Y + 1.0, wz1 + 1.55, 0.72, wing_h * 0.88, 0.72, 3.0, 3.0, white_trim, white_trim);
    }
    meshes.add_box_bounds(MaterialId::FacadeStucco, MaterialId::Sidewalk, wx0 - 0.5, PLOT_Y + 1.0 + wing_h * 0.88, wz1 - 0.2, wx1 + 0.5, PLOT_Y + 1.0 + wing_h + 0.5, wz1 + 2.2, 5.0, 5.0, white_trim, white_trim);
    meshes.add_window_facade_bands(wx0, wz0, wx1, wz1, PLOT_Y + 1.2, PLOT_Y + 1.0 + wing_h, 4.1, rng.next_f32(), rng.next_f32());
    meshes.add_gable_roof(MaterialId::Roof, MaterialId::FacadeStucco, wx0 - 0.6, wz0 - 0.6, wx1 + 0.6, wz1 + 0.6, PLOT_Y + 1.5 + wing_h, 4.8, true, if bi % 2 == 0 { terra_roof } else { slate_roof }, white_trim);
    buildings += 1;

    // Signature St. Stephen's / Faculty of Arts Clock Tower!
    if is_origin && bi == 0 {
        let tower_h = 26.5;
        meshes.add_box_centered(MaterialId::FacadeBrick, MaterialId::Sidewalk, mx, PLOT_Y + 1.0, wz1 + 1.2, 7.6, tower_h, 7.6, 6.0, 5.0, deep_brick, white_trim);
        push_collider_centered(colliders, mx, PLOT_Y, wz1 + 1.2, 7.6, tower_h + 1.0, 7.6);
        for &by in &[8.5, 16.5, 22.0] {
            meshes.add_box_centered(MaterialId::FacadeStucco, MaterialId::Sidewalk, mx, PLOT_Y + by, wz1 + 1.2, 8.1, 0.75, 8.1, 5.0, 5.0, white_trim, white_trim);
        }
        meshes.add_box_centered(MaterialId::GlassWindow, MaterialId::Sidewalk, mx, PLOT_Y + tower_h - 3.6, wz1 + 1.2, 7.9, 3.0, 3.0, 3.0, 3.0, hex_rgb(0xFFF1C6), white_trim);
        meshes.add_box_centered(MaterialId::GlassWindow, MaterialId::Sidewalk, mx, PLOT_Y + tower_h - 3.6, wz1 + 1.2, 3.0, 3.0, 7.9, 3.0, 3.0, hex_rgb(0xFFF1C6), white_trim);
        meshes.add_pyramid_roof(MaterialId::Roof, mx - 4.4, wz1 + 1.2 - 4.4, mx + 4.4, wz1 + 1.2 + 4.4, PLOT_Y + 1.0 + tower_h, 9.8, hex_rgb(0x3D4C5A));
    }

    // Flanking side wing hall
    let side_x = if bi % 2 == 0 { px0 + 13.0 } else { px1 - 13.0 };
    meshes.add_box_centered(MaterialId::FacadeBrick, MaterialId::Sidewalk, side_x, PLOT_Y, mz + 10.0, 13.5, 9.4, 24.0, 6.8, 5.0, red_brick, white_trim);
    push_collider_centered(colliders, side_x, PLOT_Y, mz + 10.0, 13.5, 9.4, 24.0);
    meshes.add_window_facade_bands(side_x - 6.75, mz - 2.0, side_x + 6.75, mz + 22.0, PLOT_Y + 0.5, PLOT_Y + 9.4, 3.8, rng.next_f32(), rng.next_f32());
    meshes.add_gable_roof(MaterialId::Roof, MaterialId::FacadeStucco, side_x - 7.2, mz - 2.5, side_x + 7.2, mz + 22.5, PLOT_Y + 9.4, 3.5, false, terra_roof, white_trim);
    buildings += 1;

    let tree_x_opp = if bi % 2 == 0 { px1 - 14.0 } else { px0 + 14.0 };
    for i in 0..6 {
        push_tree(
            props,
            tree_x_opp + rng.range_f32(-9.0, 9.0),
            PLOT_Y,
            mz + 2.0 + i as f32 * 4.5 + rng.range_f32(-1.5, 1.5),
            rng.range_f32(1.05, 1.65),
            rng,
        );
    }

    buildings
}

// =========================================================================
// DISTRICT 2: KAMLA NAGAR & OLD MARKET ZONE
// Dense flat-roofed Delhi apartments, balconies, water tanks, AC units, awnings & neon Hindi/English signs
// =========================================================================
#[allow(clippy::too_many_arguments)]
fn build_kamla_nagar_block(
    meshes: &mut ChunkMeshSet,
    props: &mut ChunkProps,
    colliders: &mut Vec<f32>,
    rng: &mut Rng,
    px0: f32,
    pz0: f32,
    px1: f32,
    pz1: f32,
    bi: usize,
) -> u32 {
    meshes.add_rect_xz(MaterialId::Sidewalk, px0, pz0, px1, pz1, PLOT_Y, 5.5, hex_rgb(0xDAD3C6));

    let plaster_palette = [0xF2DEC2, 0xE6D3B8, 0xD8E2D8, 0xF3D4CB, 0xDCE3EB, 0xEDE5C7];
    let awning_palette = [0xB33B2E, 0x295A82, 0x3C6E47, 0xC27B29, 0x6B4E71];
    let shutter_c = hex_rgb(0x5B636E);
    let parapet_c = hex_rgb(0xECE6DA);

    let cols = 3;
    let rows = 3;
    let cw = (px1 - px0 - 4.0) / cols as f32;
    let cd = (pz1 - pz0 - 4.0) / rows as f32;
    let mut buildings = 0u32;

    for ix in 0..cols {
        for iz in 0..rows {
            let x0 = px0 + 2.0 + ix as f32 * cw + 1.1;
            let x1 = px0 + 2.0 + (ix + 1) as f32 * cw - 1.1;
            let z0 = pz0 + 2.0 + iz as f32 * cd + 1.1;
            let z1 = pz0 + 2.0 + (iz + 1) as f32 * cd - 1.1;

            let stories = rng.range_usize(3, 5);
            let floor_h = 3.45;
            let h = stories as f32 * floor_h;
            let wall_c = hex_rgb(*rng.pick(&plaster_palette));
            let wall_mat = if rng.chance(0.28) { MaterialId::FacadeBrick } else { MaterialId::FacadeStucco };
            let awning_c = hex_rgb(*rng.pick(&awning_palette));

            meshes.add_box_bounds(wall_mat, MaterialId::Roof, x0, PLOT_Y, z0, x1, PLOT_Y + h, z1, 6.2, 5.5, wall_c, hex_rgb(0x9E9B95));
            push_collider_bounds(colliders, x0, PLOT_Y, z0, x1, PLOT_Y + h, z1);
            meshes.add_window_facade_bands(x0, z0, x1, z1, PLOT_Y + floor_h, PLOT_Y + h, floor_h, rng.next_f32(), rng.next_f32());

            // Flat rooftop parapet wall + stair bulkhead
            meshes.add_box_bounds(MaterialId::Sidewalk, MaterialId::Roof, x0 - 0.15, PLOT_Y + h, z0 - 0.15, x1 + 0.15, PLOT_Y + h + 0.95, z1 + 0.15, 4.5, 4.5, parapet_c, hex_rgb(0x8C8984));
            meshes.add_box_bounds(MaterialId::FacadeStucco, MaterialId::Roof, x0 + 1.8, PLOT_Y + h + 0.95, z0 + 1.8, x0 + 5.8, PLOT_Y + h + 3.4, z0 + 5.8, 4.0, 4.0, shade_rgb(wall_c, 0.94), hex_rgb(0x8D8B86));

            // Metal / Sintex rooftop water tanks (instanced!)
            props.tanks.extend_from_slice(&[x1 - 3.2, PLOT_Y + h + 0.95, z1 - 3.2, rng.range_f32(0.95, 1.35)]);
            if rng.chance(0.65) {
                props.tanks.extend_from_slice(&[x1 - 5.4, PLOT_Y + h + 0.95, z1 - 2.6, rng.range_f32(0.75, 1.05)]);
            }

            // Ground-floor corrugated tin awnings & shuttered shops on outer street faces
            let mx = (x0 + x1) * 0.5;
            let mz = (z0 + z1) * 0.5;
            let is_south = iz == rows - 1;
            let is_north = iz == 0;
            let is_east = ix == cols - 1;
            let is_west = ix == 0;

            if is_south {
                // Shuttered shop strip + tin awning + glowing Hindi/English Neon Sign!
                meshes.add_box_bounds(MaterialId::Roof, MaterialId::Roof, x0 + 0.8, PLOT_Y, z1, x1 - 0.8, PLOT_Y + 2.8, z1 + 0.18, 4.0, 4.0, shutter_c, shutter_c);
                meshes.add_box_bounds(MaterialId::Roof, MaterialId::Roof, x0 + 0.3, PLOT_Y + 2.95, z1, x1 - 0.3, PLOT_Y + 3.25, z1 + 2.2, 3.0, 3.0, awning_c, shade_rgb(awning_c, 1.08));
                // Glowing neon shop signboard
                let sign_idx = ((ix + iz * 3 + bi) % 8) as u8;
                meshes.add_neon_sign(mx, PLOT_Y + 4.35, z1 + 0.25, (x1 - x0) * 0.72, 1.55, 0, sign_idx);
                // Recessed concrete balcony slab on 2nd/3rd floor + split AC units!
                for fl in 1..stories {
                    let by = PLOT_Y + fl as f32 * floor_h;
                    meshes.add_box_bounds(MaterialId::Sidewalk, MaterialId::Sidewalk, x0 + 1.2, by, z1, x1 - 1.2, by + 0.25, z1 + 1.15, 4.0, 4.0, parapet_c, parapet_c);
                    meshes.add_box_bounds(MaterialId::Roof, MaterialId::Roof, x0 + 1.2, by + 0.95, z1 + 1.08, x1 - 1.2, by + 1.08, z1 + 1.16, 4.0, 4.0, hex_rgb(0x282E35), hex_rgb(0x282E35));
                    props.ac_units.extend_from_slice(&[x0 + 2.4, by + 1.2, z1 + 0.22, 0.0, rng.range_f32(0.85, 1.15)]);
                }
            }
            if is_north {
                meshes.add_box_bounds(MaterialId::Roof, MaterialId::Roof, x0 + 0.3, PLOT_Y + 2.95, z0 - 2.1, x1 - 0.3, PLOT_Y + 3.25, z0, 3.0, 3.0, awning_c, awning_c);
                let sign_idx = ((ix * 2 + bi + 3) % 8) as u8;
                meshes.add_neon_sign(mx, PLOT_Y + 4.35, z0 - 0.25, (x1 - x0) * 0.68, 1.5, 1, sign_idx);
                props.ac_units.extend_from_slice(&[x1 - 2.6, PLOT_Y + floor_h * 1.6, z0 - 0.22, std::f32::consts::PI, 1.0]);
            }
            if is_east {
                meshes.add_box_bounds(MaterialId::Roof, MaterialId::Roof, x1, PLOT_Y + 2.95, z0 + 0.3, x1 + 2.1, PLOT_Y + 3.25, z1 - 0.3, 3.0, 3.0, awning_c, awning_c);
                let sign_idx = ((iz + bi * 2 + 5) % 8) as u8;
                meshes.add_neon_sign(x1 + 0.25, PLOT_Y + 4.35, mz, (z1 - z0) * 0.68, 1.5, 2, sign_idx);
                props.ac_units.extend_from_slice(&[x1 + 0.22, PLOT_Y + floor_h * 2.2, z0 + 2.5, std::f32::consts::FRAC_PI_2, 1.0]);
            }
            if is_west {
                meshes.add_box_bounds(MaterialId::Roof, MaterialId::Roof, x0 - 2.1, PLOT_Y + 2.95, z0 + 0.3, x0, PLOT_Y + 3.25, z1 - 0.3, 3.0, 3.0, awning_c, awning_c);
                let sign_idx = ((iz * 3 + bi + 1) % 8) as u8;
                meshes.add_neon_sign(x0 - 0.25, PLOT_Y + 4.35, mz, (z1 - z0) * 0.68, 1.5, 3, sign_idx);
            }

            buildings += 1;
        }
    }

    buildings
}

// =========================================================================
// DISTRICT 3: VISHWAVIDYALAYA METRO & ARTERIAL HIGHWAY
// Massive elevated concrete viaduct, Y-pillars, tracks, full station, ramps & barriers
// =========================================================================
fn build_metro_corridor(
    meshes: &mut ChunkMeshSet,
    props: &mut ChunkProps,
    colliders: &mut Vec<f32>,
    has_station: bool,
    is_vishwavidyalaya: bool,
) {
    let viaduct_y = 9.4;
    let deck_thick = 1.65;
    let half_w = 5.4;
    let z_center = 100.0;
    let concrete = hex_rgb(0xCBC7C0);
    let dark_c = hex_rgb(0x9A968F);
    let rail_c = hex_rgb(0x525860);
    let metro_blue = hex_rgb(0x28568C);
    let metro_yellow = hex_rgb(0xE8B23A);

    meshes.add_box_bounds(MaterialId::Sidewalk, MaterialId::Sidewalk, 0.0, viaduct_y, z_center - half_w, CHUNK_SIZE, viaduct_y + deck_thick, z_center + half_w, 8.0, 8.0, concrete, dark_c);
    for &side in &[-1.0f32, 1.0f32] {
        let pz = z_center + side * (half_w - 0.35);
        meshes.add_box_bounds(MaterialId::Sidewalk, MaterialId::Sidewalk, 0.0, viaduct_y + deck_thick, pz - 0.35, CHUNK_SIZE, viaduct_y + deck_thick + 1.45, pz + 0.35, 6.0, 4.0, concrete, hex_rgb(0xD8D4CC));
        let stripe_z = z_center + side * (half_w + 0.04);
        meshes.add_box_bounds(MaterialId::RoadMarkings, MaterialId::RoadMarkings, 0.0, viaduct_y + deck_thick * 0.45, stripe_z - 0.05, CHUNK_SIZE, viaduct_y + deck_thick * 0.78, stripe_z + 0.05, 6.0, 4.0, metro_yellow, metro_yellow);
    }

    for &tz in &[z_center - 2.2, z_center + 2.2] {
        meshes.add_box_bounds(MaterialId::Roof, MaterialId::Roof, 0.0, viaduct_y + deck_thick, tz - 0.75, CHUNK_SIZE, viaduct_y + deck_thick + 0.22, tz + 0.75, 4.0, 4.0, rail_c, rail_c);
    }

    for &px in &[14.0, 42.0, 70.0, 130.0, 158.0, 186.0] {
        meshes.add_metro_y_pillar(px, z_center, ROAD_Y, viaduct_y);
        push_collider_centered(colliders, px, ROAD_Y, z_center, 3.4, viaduct_y, 2.2);
        meshes.add_box_centered(MaterialId::Roof, MaterialId::Roof, px, viaduct_y + deck_thick, z_center, 0.32, 4.8, 0.32, 3.0, 3.0, rail_c, rail_c);
        meshes.add_box_centered(MaterialId::Roof, MaterialId::Roof, px, viaduct_y + deck_thick + 4.4, z_center, 0.24, 0.22, 6.2, 3.0, 3.0, rail_c, rail_c);
    }

    if !has_station {
        meshes.add_flyover_ramp_x(18.0, 62.0, 108.0, 115.5, 0.0, 5.2);
        meshes.add_box_bounds(MaterialId::Asphalt, MaterialId::Asphalt, 62.0, 4.8, 108.0, 138.0, 5.2, 115.5, 10.0, 10.0, hex_rgb(0xECEEF0), hex_rgb(0xECEEF0));
        meshes.add_flyover_ramp_x(138.0, 182.0, 108.0, 115.5, 5.2, 0.0);
    }

    if has_station {
        let sx0 = 58.0;
        let sx1 = 142.0;
        let smx = 100.0;
        let st_z0 = z_center - 10.5;
        let st_z1 = z_center + 10.5;

        meshes.add_box_bounds(MaterialId::FacadeStucco, MaterialId::Sidewalk, sx0, 5.4, st_z0, sx1, 9.5, st_z1, 8.0, 6.0, hex_rgb(0xE8ECEF), concrete);
        meshes.add_window_facade_bands(sx0, st_z0, sx1, st_z1, 5.5, 9.3, 3.6, 0.1, 0.2);

        meshes.add_box_bounds(MaterialId::Roof, MaterialId::Roof, sx0 - 1.5, viaduct_y + 6.4, st_z0 - 1.2, sx1 + 1.5, viaduct_y + 7.2, st_z1 + 1.2, 8.0, 8.0, metro_blue, hex_rgb(0xC8D1DA));
        for i in 0..7 {
            let cx = sx0 + 4.0 + i as f32 * 12.6;
            meshes.add_box_centered(MaterialId::FacadeStucco, MaterialId::Sidewalk, cx, viaduct_y + deck_thick, st_z0 + 1.0, 0.6, 4.9, 0.6, 3.0, 3.0, hex_rgb(0xDCE2E8), metro_blue);
            meshes.add_box_centered(MaterialId::FacadeStucco, MaterialId::Sidewalk, cx, viaduct_y + deck_thick, st_z1 - 1.0, 0.6, 4.9, 0.6, 3.0, 3.0, hex_rgb(0xDCE2E8), metro_blue);
        }

        meshes.add_neon_sign(smx, 10.6, st_z1 + 0.3, 14.0, 2.3, 0, 4);
        meshes.add_neon_sign(smx, 10.6, st_z0 - 0.3, 14.0, 2.3, 1, 4);
        if is_vishwavidyalaya {
            meshes.add_neon_sign(sx1 + 0.3, 10.6, z_center, 11.0, 2.1, 2, 4);
            meshes.add_neon_sign(sx0 - 0.3, 10.6, z_center, 11.0, 2.1, 3, 4);
        }

        for &lx in &[72.0, 86.0, 100.0, 114.0, 128.0] {
            props.metro_lights.extend_from_slice(&[lx, viaduct_y + 6.28, z_center - 8.2, 0.0, 8.5]);
            props.metro_lights.extend_from_slice(&[lx, viaduct_y + 6.28, z_center + 8.2, 0.0, 8.5]);
        }

        for &side in &[-1.0f32, 1.0f32] {
            let sz = z_center + side * 14.5;
            meshes.add_box_centered(MaterialId::Sidewalk, MaterialId::Roof, sx0 + 8.0, 0.18, sz, 11.5, 5.4, 5.5, 5.0, 5.0, concrete, metro_blue);
            push_collider_centered(colliders, sx0 + 8.0, 0.18, sz, 11.5, 5.4, 5.5);
            meshes.add_box_centered(MaterialId::Sidewalk, MaterialId::Roof, sx1 - 8.0, 0.18, sz, 11.5, 5.4, 5.5, 5.0, 5.0, concrete, metro_blue);
            push_collider_centered(colliders, sx1 - 8.0, 0.18, sz, 11.5, 5.4, 5.5);
        }
    }
}

#[allow(clippy::too_many_arguments)]
fn build_metro_side_block(
    meshes: &mut ChunkMeshSet,
    props: &mut ChunkProps,
    colliders: &mut Vec<f32>,
    rng: &mut Rng,
    px0: f32,
    pz0: f32,
    px1: f32,
    pz1: f32,
    _bi: usize,
) -> u32 {
    meshes.add_rect_xz(MaterialId::Sidewalk, px0, pz0, px1, pz1, PLOT_Y, 6.5, hex_rgb(0xDADCE0));
    let mx = (px0 + px1) * 0.5;
    let mz = (pz0 + pz1) * 0.5;
    meshes.add_rect_xz(MaterialId::Grass, mx - 6.0, mz - 6.0, mx + 6.0, mz + 6.0, PLOT_Y + 0.04, 12.0, hex_rgb(0xE8F2E0));
    push_tree(props, mx, PLOT_Y + 0.04, mz, 1.35, rng);

    let mut buildings = 0u32;
    let slots = [
        (px0 + 4.0, pz0 + 4.0, mx - 4.0, mz - 4.0),
        (mx + 4.0, pz0 + 4.0, px1 - 4.0, mz - 4.0),
        (px0 + 4.0, mz + 4.0, mx - 4.0, pz1 - 4.0),
        (mx + 4.0, mz + 4.0, px1 - 4.0, pz1 - 4.0),
    ];
    for &(sx0, sz0, sx1, sz1) in &slots {
        if rng.chance(0.22) {
            push_tree(props, (sx0 + sx1) * 0.5, PLOT_Y, (sz0 + sz1) * 0.5, 1.25, rng);
            continue;
        }
        let cx = (sx0 + sx1) * 0.5;
        let cz = (sz0 + sz1) * 0.5;
        let w = (sx1 - sx0) * rng.range_f32(0.72, 0.90);
        let d = (sz1 - sz0) * rng.range_f32(0.72, 0.90);
        let stories = rng.range_usize(4, 10);
        let floor_h = 3.6;
        let h = stories as f32 * floor_h;
        let wall_c = hex_rgb(*rng.pick(&[0xDDE3E8, 0xC8D2DC, 0xE6DFD6, 0xBAC4CE]));

        meshes.add_box_centered(MaterialId::FacadeStucco, MaterialId::Roof, cx, PLOT_Y, cz, w, h, d, 7.5, 6.0, wall_c, hex_rgb(0x8C95A0));
        push_collider_centered(colliders, cx, PLOT_Y, cz, w, h, d);
        meshes.add_window_facade_bands(cx - w * 0.5, cz - d * 0.5, cx + w * 0.5, cz + d * 0.5, PLOT_Y + 0.5, PLOT_Y + h, floor_h, rng.next_f32(), rng.next_f32());
        meshes.add_neon_sign(cx, PLOT_Y + 4.2, cz + d * 0.5 + 0.25, w * 0.55, 1.45, 0, rng.range_usize(0, 8) as u8);
        props.tanks.extend_from_slice(&[cx + w * 0.22, PLOT_Y + h, cz - d * 0.2, 1.15]);
        buildings += 1;
    }

    buildings
}

// =========================================================================
// DISTRICT 4: KAMLA NEHRU RIDGE & SABZI MANDI
// Rocky forest trails + ruins/Flagstaff Tower | bustling open-air market stalls
// =========================================================================
#[allow(clippy::too_many_arguments)]
fn build_kamla_nehru_ridge_block(
    meshes: &mut ChunkMeshSet,
    props: &mut ChunkProps,
    colliders: &mut Vec<f32>,
    rng: &mut Rng,
    px0: f32,
    pz0: f32,
    px1: f32,
    pz1: f32,
    include_flagstaff: bool,
) -> u32 {
    meshes.add_rect_xz(MaterialId::Grass, px0, pz0, px1, pz1, PLOT_Y, 13.0, hex_rgb(0xD5E2C3));
    let mx = (px0 + px1) * 0.5;
    let mz = (pz0 + pz1) * 0.5;

    meshes.add_rect_xz(MaterialId::Sidewalk, mx - 2.6, pz0, mx + 2.6, pz1, PLOT_Y + 0.025, 6.0, hex_rgb(0xC9B493));
    meshes.add_rect_xz(MaterialId::Sidewalk, px0, mz - 2.2, px1, mz + 2.2, PLOT_Y + 0.025, 6.0, hex_rgb(0xC9B493));

    meshes.add_prism(MaterialId::Grass, MaterialId::Grass, mx, PLOT_Y, mz, 28.0, 21.0, 4.2, 8, 10.0, hex_rgb(0xBFA886), hex_rgb(0xC9D9B5));

    let mut buildings = 0u32;
    if include_flagstaff {
        meshes.add_prism(MaterialId::FacadeStucco, MaterialId::Sidewalk, mx, PLOT_Y + 4.2, mz, 7.6, 7.1, 12.0, 10, 5.0, hex_rgb(0xE8D8BE), hex_rgb(0xCFC0A8));
        push_collider_centered(colliders, mx, PLOT_Y, mz, 14.2, 16.5, 14.2);
        meshes.add_prism(MaterialId::FacadeStucco, MaterialId::Roof, mx, PLOT_Y + 16.2, mz, 8.0, 8.0, 1.4, 10, 4.0, hex_rgb(0xF0E4CE), hex_rgb(0x9E917D));
        buildings += 1;
    } else {
        meshes.add_box_centered(MaterialId::FacadeBrick, MaterialId::Sidewalk, mx - 4.5, PLOT_Y + 4.2, mz, 2.2, 6.5, 2.2, 4.0, 4.0, hex_rgb(0xB67D62), hex_rgb(0xC8A58D));
        push_collider_centered(colliders, mx - 4.5, PLOT_Y, mz, 2.2, 10.7, 2.2);
        meshes.add_box_centered(MaterialId::FacadeBrick, MaterialId::Sidewalk, mx + 4.5, PLOT_Y + 4.2, mz, 2.2, 5.8, 2.2, 4.0, 4.0, hex_rgb(0xB67D62), hex_rgb(0xC8A58D));
        push_collider_centered(colliders, mx + 4.5, PLOT_Y, mz, 2.2, 10.0, 2.2);
        meshes.add_box_centered(MaterialId::FacadeBrick, MaterialId::Sidewalk, mx, PLOT_Y + 9.2, mz, 11.4, 1.5, 2.4, 4.0, 4.0, hex_rgb(0xA67056), hex_rgb(0xC8A58D));
        buildings += 1;
    }

    for _ in 0..16 {
        let rx = rng.range_f32(px0 + 5.0, px1 - 5.0);
        let rz = rng.range_f32(pz0 + 5.0, pz1 - 5.0);
        let dist = (rx - mx).hypot(rz - mz);
        let ry = if dist < 21.0 { PLOT_Y + 4.2 } else { PLOT_Y };
        props.rocks.extend_from_slice(&[rx, ry, rz, rng.range_f32(0.8, 2.1), rng.range_f32(0.0, std::f32::consts::TAU)]);
    }
    for _ in 0..22 {
        let tx = rng.range_f32(px0 + 4.0, px1 - 4.0);
        let tz = rng.range_f32(pz0 + 4.0, pz1 - 4.0);
        let dist = (tx - mx).hypot(tz - mz);
        if dist < 9.5 {
            continue;
        }
        let ty = if dist < 21.0 { PLOT_Y + 4.2 } else { PLOT_Y };
        push_tree(props, tx, ty, tz, rng.range_f32(1.05, 1.75), rng);
    }

    buildings
}

fn build_sabzi_mandi_block(
    meshes: &mut ChunkMeshSet,
    props: &mut ChunkProps,
    colliders: &mut Vec<f32>,
    rng: &mut Rng,
    px0: f32,
    pz0: f32,
    px1: f32,
    pz1: f32,
) -> u32 {
    meshes.add_rect_xz(MaterialId::Sidewalk, px0, pz0, px1, pz1, PLOT_Y, 5.5, hex_rgb(0xCFC4B4));

    let mx = (px0 + px1) * 0.5;
    let mz = (pz0 + pz1) * 0.5;

    for row in 0..4 {
        let sz = pz0 + 10.5 + row as f32 * 18.5;
        let rot = if row % 2 == 0 { 0.0 } else { std::f32::consts::PI };
        let mut sx = px0 + 8.0;
        while sx < px1 - 6.0 {
            props.stalls.extend_from_slice(&[sx, PLOT_Y, sz, rot, rng.next_f32()]);
            sx += 8.6;
        }
    }

    meshes.add_box_centered(MaterialId::FacadeStucco, MaterialId::Roof, mx, PLOT_Y, pz0 + 5.0, 26.0, 4.4, 7.5, 5.0, 5.0, hex_rgb(0xE8D8BE), hex_rgb(0xB35A43));
    push_collider_centered(colliders, mx, PLOT_Y, pz0 + 5.0, 26.0, 4.4, 7.5);
    meshes.add_neon_sign(mx, PLOT_Y + 4.9, pz0 + 9.0, 8.8, 1.65, 0, 5);

    props.carts.extend_from_slice(&[mx - 12.0, PLOT_Y, mz, std::f32::consts::FRAC_PI_2, rng.next_f32()]);
    props.carts.extend_from_slice(&[mx + 12.0, PLOT_Y, mz, -std::f32::consts::FRAC_PI_2, rng.next_f32()]);

    1
}
