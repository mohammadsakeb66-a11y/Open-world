pub mod chunk_manager;
pub mod city_gen;
pub mod mesh_builder;
pub mod physics;
pub mod rng;

use wasm_bindgen::prelude::*;

use crate::chunk_manager::ChunkManager;
use crate::city_gen::{
    AC_STRIDE, AUTO_STRIDE, BARRIER_STRIDE, BIKE_STRIDE, BUSSTOP_STRIDE, CART_STRIDE,
    METRO_LIGHT_STRIDE, POLE_STRIDE, POSTER_STRIDE, ROCK_STRIDE, STALL_STRIDE,
    STREETLIGHT_STRIDE, TANK_STRIDE, TREE_STRIDE,
};
use crate::mesh_builder::MaterialId;
use crate::physics::GameSimulation;

#[wasm_bindgen]
pub struct StreamUpdate {
    center_x: i32,
    center_z: i32,
    changed: bool,
    added_coords: Vec<i32>,
    removed_coords: Vec<i32>,
}

#[wasm_bindgen]
impl StreamUpdate {
    #[wasm_bindgen(getter)]
    pub fn center_x(&self) -> i32 {
        self.center_x
    }
    #[wasm_bindgen(getter)]
    pub fn center_z(&self) -> i32 {
        self.center_z
    }
    #[wasm_bindgen(getter)]
    pub fn changed(&self) -> bool {
        self.changed
    }
    #[wasm_bindgen(getter)]
    pub fn added_coords(&self) -> Vec<i32> {
        self.added_coords.clone()
    }
    #[wasm_bindgen(getter)]
    pub fn removed_coords(&self) -> Vec<i32> {
        self.removed_coords.clone()
    }
}

#[wasm_bindgen]
pub struct ChunkStats {
    district: String,
    building_count: u32,
    tree_count: u32,
    streetlight_count: u32,
    triangle_count: u32,
}

#[wasm_bindgen]
impl ChunkStats {
    #[wasm_bindgen(getter)]
    pub fn district(&self) -> String {
        self.district.clone()
    }
    #[wasm_bindgen(getter)]
    pub fn building_count(&self) -> u32 {
        self.building_count
    }
    #[wasm_bindgen(getter)]
    pub fn tree_count(&self) -> u32 {
        self.tree_count
    }
    #[wasm_bindgen(getter)]
    pub fn streetlight_count(&self) -> u32 {
        self.streetlight_count
    }
    #[wasm_bindgen(getter)]
    pub fn triangle_count(&self) -> u32 {
        self.triangle_count
    }
}

#[wasm_bindgen]
pub struct MissionSnapshot {
    name: String,
    x: f32,
    z: f32,
    reward: i32,
    par_time: f32,
    elapsed: f32,
    cash: i32,
    completed: u32,
    last_payout: i32,
}

#[wasm_bindgen]
impl MissionSnapshot {
    #[wasm_bindgen(getter)]
    pub fn name(&self) -> String {
        self.name.clone()
    }
    #[wasm_bindgen(getter)]
    pub fn x(&self) -> f32 {
        self.x
    }
    #[wasm_bindgen(getter)]
    pub fn z(&self) -> f32 {
        self.z
    }
    #[wasm_bindgen(getter)]
    pub fn reward(&self) -> i32 {
        self.reward
    }
    #[wasm_bindgen(getter)]
    pub fn par_time(&self) -> f32 {
        self.par_time
    }
    #[wasm_bindgen(getter)]
    pub fn elapsed(&self) -> f32 {
        self.elapsed
    }
    #[wasm_bindgen(getter)]
    pub fn cash(&self) -> i32 {
        self.cash
    }
    #[wasm_bindgen(getter)]
    pub fn completed(&self) -> u32 {
        self.completed
    }
    #[wasm_bindgen(getter)]
    pub fn last_payout(&self) -> i32 {
        self.last_payout
    }
}

#[wasm_bindgen]
pub struct WasmChunkManager {
    inner: ChunkManager,
    sim: GameSimulation,
}

#[wasm_bindgen]
impl WasmChunkManager {
    #[wasm_bindgen(constructor)]
    pub fn new(seed: u32) -> Self {
        Self {
            inner: ChunkManager::new(seed as u64),
            sim: GameSimulation::new(),
        }
    }

    #[wasm_bindgen(getter)]
    pub fn chunk_size(&self) -> f32 {
        self.inner.chunk_size()
    }

    #[wasm_bindgen(getter)]
    pub fn stream_radius(&self) -> i32 {
        self.inner.stream_radius()
    }

    #[wasm_bindgen(getter)]
    pub fn material_count(&self) -> usize {
        MaterialId::COUNT
    }

    #[wasm_bindgen(getter)]
    pub fn loaded_count(&self) -> usize {
        self.inner.loaded_count()
    }

    pub fn update(&mut self, player_x: f32, player_z: f32) -> StreamUpdate {
        let delta = self.inner.update(player_x, player_z);
        if delta.changed {
            self.sim.sync_chunks(&self.inner, &delta.added, &delta.removed);
        }
        let mut added_coords = Vec::with_capacity(delta.added.len() * 2);
        for (cx, cz) in delta.added {
            added_coords.push(cx);
            added_coords.push(cz);
        }
        let mut removed_coords = Vec::with_capacity(delta.removed.len() * 2);
        for (cx, cz) in delta.removed {
            removed_coords.push(cx);
            removed_coords.push(cz);
        }
        StreamUpdate {
            center_x: delta.center_x,
            center_z: delta.center_z,
            changed: delta.changed,
            added_coords,
            removed_coords,
        }
    }

    /// Advance rapier3d character/vehicle physics, AI traffic, pedestrians & missions.
    pub fn step_physics(
        &mut self,
        dt: f32,
        input_x: f32,
        input_y: f32,
        cam_yaw: f32,
        sprint_or_drift: bool,
        jump: bool,
    ) {
        self.sim.step(dt, input_x, input_y, cam_yaw, sprint_or_drift, jump);
    }

    pub fn toggle_vehicle(&mut self) -> bool {
        self.sim.toggle_vehicle()
    }

    pub fn teleport_player(&mut self, x: f32, z: f32) {
        self.sim.teleport(x, z);
    }

    pub fn get_player_state(&self) -> Vec<f32> {
        self.sim.player_state()
    }

    pub fn get_vehicles_state(&self) -> Vec<f32> {
        self.sim.vehicles_state()
    }

    pub fn get_ai_cars_state(&self) -> Vec<f32> {
        self.sim.ai_cars_state()
    }

    pub fn get_pedestrians_state(&self) -> Vec<f32> {
        self.sim.pedestrians_state()
    }

    pub fn get_police_cars_state(&self) -> Vec<f32> {
        self.sim.police_cars_state()
    }

    pub fn get_police_officers_state(&self) -> Vec<f32> {
        self.sim.police_officers_state()
    }

    pub fn get_wanted_state(&self) -> Vec<f32> {
        self.sim.wanted_state()
    }

    pub fn get_mission_state(&self) -> MissionSnapshot {
        let m = self.sim.current_mission();
        MissionSnapshot {
            name: m.name.to_string(),
            x: m.x,
            z: m.z,
            reward: m.reward,
            par_time: m.par_time,
            elapsed: self.sim.mission_timer,
            cash: self.sim.cash,
            completed: self.sim.missions_done,
            last_payout: self.sim.last_payout,
        }
    }

    pub fn loaded_coords(&self) -> Vec<i32> {
        let coords = self.inner.loaded_coords();
        let mut out = Vec::with_capacity(coords.len() * 2);
        for (cx, cz) in coords {
            out.push(cx);
            out.push(cz);
        }
        out
    }

    pub fn get_chunk_positions(&self, cx: i32, cz: i32, mat_id: u32) -> Vec<f32> {
        self.inner
            .get_chunk(cx, cz)
            .and_then(|c| c.meshes.groups.get(mat_id as usize))
            .map(|g| g.positions.clone())
            .unwrap_or_default()
    }

    pub fn get_chunk_normals(&self, cx: i32, cz: i32, mat_id: u32) -> Vec<f32> {
        self.inner
            .get_chunk(cx, cz)
            .and_then(|c| c.meshes.groups.get(mat_id as usize))
            .map(|g| g.normals.clone())
            .unwrap_or_default()
    }

    pub fn get_chunk_uvs(&self, cx: i32, cz: i32, mat_id: u32) -> Vec<f32> {
        self.inner
            .get_chunk(cx, cz)
            .and_then(|c| c.meshes.groups.get(mat_id as usize))
            .map(|g| g.uvs.clone())
            .unwrap_or_default()
    }

    pub fn get_chunk_colors(&self, cx: i32, cz: i32, mat_id: u32) -> Vec<f32> {
        self.inner
            .get_chunk(cx, cz)
            .and_then(|c| c.meshes.groups.get(mat_id as usize))
            .map(|g| g.colors.clone())
            .unwrap_or_default()
    }

    pub fn get_chunk_indices(&self, cx: i32, cz: i32, mat_id: u32) -> Vec<u32> {
        self.inner
            .get_chunk(cx, cz)
            .and_then(|c| c.meshes.groups.get(mat_id as usize))
            .map(|g| g.indices.clone())
            .unwrap_or_default()
    }

    pub fn get_chunk_props(&self, cx: i32, cz: i32, prop_id: u32) -> Vec<f32> {
        let Some(c) = self.inner.get_chunk(cx, cz) else {
            return Vec::new();
        };
        let p = &c.props;
        match prop_id {
            0 => p.trees.clone(),
            1 => p.streetlights.clone(),
            2 => p.autos.clone(),
            3 => p.bikes.clone(),
            4 => p.carts.clone(),
            5 => p.poles.clone(),
            6 => p.tanks.clone(),
            7 => p.barriers.clone(),
            8 => p.stalls.clone(),
            9 => p.bus_stops.clone(),
            10 => p.rocks.clone(),
            11 => p.ac_units.clone(),
            12 => p.posters.clone(),
            13 => p.metro_lights.clone(),
            _ => Vec::new(),
        }
    }

    pub fn prop_stride(prop_id: u32) -> usize {
        match prop_id {
            0 => TREE_STRIDE,
            1 => STREETLIGHT_STRIDE,
            2 => AUTO_STRIDE,
            3 => BIKE_STRIDE,
            4 => CART_STRIDE,
            5 => POLE_STRIDE,
            6 => TANK_STRIDE,
            7 => BARRIER_STRIDE,
            8 => STALL_STRIDE,
            9 => BUSSTOP_STRIDE,
            10 => ROCK_STRIDE,
            11 => AC_STRIDE,
            12 => POSTER_STRIDE,
            13 => METRO_LIGHT_STRIDE,
            _ => 0,
        }
    }

    pub fn get_chunk_stats(&self, cx: i32, cz: i32) -> Option<ChunkStats> {
        self.inner.get_chunk(cx, cz).map(|c| ChunkStats {
            district: c.district.as_str().to_string(),
            building_count: c.building_count,
            tree_count: c.tree_count,
            streetlight_count: c.streetlight_count,
            triangle_count: c.meshes.total_triangles() as u32,
        })
    }

    pub fn world_to_chunk(coord: f32) -> i32 {
        ChunkManager::world_to_chunk(coord)
    }
}
