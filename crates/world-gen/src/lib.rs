pub mod chunk_manager;
pub mod city_gen;
pub mod mesh_builder;
pub mod rng;

use wasm_bindgen::prelude::*;

use crate::chunk_manager::ChunkManager;
use crate::city_gen::{STREETLIGHT_INSTANCE_STRIDE, TREE_INSTANCE_STRIDE};
use crate::mesh_builder::MaterialId;

/// Summary of a chunk streaming update returned to JavaScript / Three.js.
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

/// Lightweight metadata describing a generated chunk for HUD inspection.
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

/// WebAssembly facade exposing the Rust `ChunkManager`, multi-material UV meshes,
/// and compact instance buffers for global `THREE.InstancedMesh` rendering.
#[wasm_bindgen]
pub struct WasmChunkManager {
    inner: ChunkManager,
}

#[wasm_bindgen]
impl WasmChunkManager {
    #[wasm_bindgen(constructor)]
    pub fn new(seed: u32) -> Self {
        Self {
            inner: ChunkManager::new(seed as u64),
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
    pub fn tree_instance_stride(&self) -> usize {
        TREE_INSTANCE_STRIDE
    }

    #[wasm_bindgen(getter)]
    pub fn streetlight_instance_stride(&self) -> usize {
        STREETLIGHT_INSTANCE_STRIDE
    }

    #[wasm_bindgen(getter)]
    pub fn loaded_count(&self) -> usize {
        self.inner.loaded_count()
    }

    pub fn update(&mut self, player_x: f32, player_z: f32) -> StreamUpdate {
        let delta = self.inner.update(player_x, player_z);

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

    pub fn loaded_coords(&self) -> Vec<i32> {
        let coords = self.inner.loaded_coords();
        let mut out = Vec::with_capacity(coords.len() * 2);
        for (cx, cz) in coords {
            out.push(cx);
            out.push(cz);
        }
        out
    }

    /// Chunk-local vertex positions for material slot `mat_id`.
    pub fn get_chunk_positions(&self, cx: i32, cz: i32, mat_id: u32) -> Vec<f32> {
        self.inner
            .get_chunk(cx, cz)
            .and_then(|c| c.meshes.groups.get(mat_id as usize))
            .map(|g| g.positions.clone())
            .unwrap_or_default()
    }

    /// Chunk-local vertex normals for material slot `mat_id`.
    pub fn get_chunk_normals(&self, cx: i32, cz: i32, mat_id: u32) -> Vec<f32> {
        self.inner
            .get_chunk(cx, cz)
            .and_then(|c| c.meshes.groups.get(mat_id as usize))
            .map(|g| g.normals.clone())
            .unwrap_or_default()
    }

    /// Chunk-local meter-scaled UV coordinates for material slot `mat_id`.
    pub fn get_chunk_uvs(&self, cx: i32, cz: i32, mat_id: u32) -> Vec<f32> {
        self.inner
            .get_chunk(cx, cz)
            .and_then(|c| c.meshes.groups.get(mat_id as usize))
            .map(|g| g.uvs.clone())
            .unwrap_or_default()
    }

    /// Chunk-local linear RGB vertex colors for material slot `mat_id`.
    pub fn get_chunk_colors(&self, cx: i32, cz: i32, mat_id: u32) -> Vec<f32> {
        self.inner
            .get_chunk(cx, cz)
            .and_then(|c| c.meshes.groups.get(mat_id as usize))
            .map(|g| g.colors.clone())
            .unwrap_or_default()
    }

    /// Chunk triangle indices for material slot `mat_id`.
    pub fn get_chunk_indices(&self, cx: i32, cz: i32, mat_id: u32) -> Vec<u32> {
        self.inner
            .get_chunk(cx, cz)
            .and_then(|c| c.meshes.groups.get(mat_id as usize))
            .map(|g| g.indices.clone())
            .unwrap_or_default()
    }

    /// Flat array `[lx, y, lz, scale, rot_y, tint_seed, ...]` for instanced trees.
    pub fn get_chunk_trees(&self, cx: i32, cz: i32) -> Vec<f32> {
        self.inner
            .get_chunk(cx, cz)
            .map(|c| c.tree_instances.clone())
            .unwrap_or_default()
    }

    /// Flat array `[lx, y, lz, dir_x, dir_z, ...]` for instanced streetlights & light cones.
    pub fn get_chunk_streetlights(&self, cx: i32, cz: i32) -> Vec<f32> {
        self.inner
            .get_chunk(cx, cz)
            .map(|c| c.streetlight_instances.clone())
            .unwrap_or_default()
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
