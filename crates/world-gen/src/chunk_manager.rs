use std::collections::{HashMap, HashSet};

use crate::city_gen::{generate_chunk, ChunkData, CHUNK_SIZE};

/// Streaming radius in chunks. `1` streams a seamless 3x3 grid (9 chunks = 600m x 600m).
pub const STREAM_RADIUS: i32 = 1;

/// Delta returned whenever `ChunkManager::update(x, z)` executes.
#[derive(Clone, Debug, Default)]
pub struct StreamDelta {
    pub center_x: i32,
    pub center_z: i32,
    pub changed: bool,
    pub added: Vec<(i32, i32)>,
    pub removed: Vec<(i32, i32)>,
}

/// Pure Rust ChunkManager that keeps exactly the active 3x3 neighborhood of 200m x 200m chunks
/// around the player's (x, z) coordinates, unloading distant chunks automatically.
pub struct ChunkManager {
    world_seed: u64,
    stream_radius: i32,
    current_center: Option<(i32, i32)>,
    loaded: HashMap<(i32, i32), ChunkData>,
}

impl ChunkManager {
    pub fn new(world_seed: u64) -> Self {
        Self {
            world_seed,
            stream_radius: STREAM_RADIUS,
            current_center: None,
            loaded: HashMap::new(),
        }
    }

    #[inline]
    pub fn chunk_size(&self) -> f32 {
        CHUNK_SIZE
    }

    #[inline]
    pub fn stream_radius(&self) -> i32 {
        self.stream_radius
    }

    #[inline]
    pub fn world_to_chunk(coord: f32) -> i32 {
        (coord / CHUNK_SIZE).floor() as i32
    }

    /// Update the active 3x3 streaming window for player world coordinates `(player_x, player_z)`.
    /// Generates newly entered chunks and immediately unloads any chunks outside the 3x3 window.
    pub fn update(&mut self, player_x: f32, player_z: f32) -> StreamDelta {
        let cx = Self::world_to_chunk(player_x);
        let cz = Self::world_to_chunk(player_z);

        if self.current_center == Some((cx, cz)) {
            return StreamDelta {
                center_x: cx,
                center_z: cz,
                changed: false,
                added: Vec::new(),
                removed: Vec::new(),
            };
        }

        let r = self.stream_radius;
        let mut desired: HashSet<(i32, i32)> =
            HashSet::with_capacity(((2 * r + 1) * (2 * r + 1)) as usize);
        let mut added = Vec::new();

        for dz in -r..=r {
            for dx in -r..=r {
                let key = (cx + dx, cz + dz);
                desired.insert(key);
                if !self.loaded.contains_key(&key) {
                    let chunk = generate_chunk(self.world_seed, key.0, key.1);
                    self.loaded.insert(key, chunk);
                    added.push(key);
                }
            }
        }

        let removed: Vec<(i32, i32)> = self
            .loaded
            .keys()
            .copied()
            .filter(|key| !desired.contains(key))
            .collect();

        for key in &removed {
            self.loaded.remove(key);
        }

        self.current_center = Some((cx, cz));

        StreamDelta {
            center_x: cx,
            center_z: cz,
            changed: true,
            added,
            removed,
        }
    }

    pub fn get_chunk(&self, cx: i32, cz: i32) -> Option<&ChunkData> {
        self.loaded.get(&(cx, cz))
    }

    pub fn loaded_count(&self) -> usize {
        self.loaded.len()
    }

    pub fn loaded_coords(&self) -> Vec<(i32, i32)> {
        let mut coords: Vec<(i32, i32)> = self.loaded.keys().copied().collect();
        coords.sort();
        coords
    }

    pub fn current_center(&self) -> Option<(i32, i32)> {
        self.current_center
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::city_gen::{STREETLIGHT_INSTANCE_STRIDE, TREE_INSTANCE_STRIDE};
    use crate::mesh_builder::MaterialId;

    #[test]
    fn world_to_chunk_handles_negative_coordinates() {
        assert_eq!(ChunkManager::world_to_chunk(0.0), 0);
        assert_eq!(ChunkManager::world_to_chunk(199.9), 0);
        assert_eq!(ChunkManager::world_to_chunk(200.0), 1);
        assert_eq!(ChunkManager::world_to_chunk(-0.1), -1);
        assert_eq!(ChunkManager::world_to_chunk(-200.0), -1);
        assert_eq!(ChunkManager::world_to_chunk(-200.1), -2);
    }

    #[test]
    fn streams_3x3_grid_and_unloads_distant_chunks() {
        let mut mgr = ChunkManager::new(42);

        let d0 = mgr.update(100.0, 100.0);
        assert!(d0.changed);
        assert_eq!(d0.added.len(), 9);
        assert_eq!(d0.removed.len(), 0);
        assert_eq!(mgr.loaded_count(), 9);

        let d1 = mgr.update(150.0, 20.0);
        assert!(!d1.changed);
        assert_eq!(mgr.loaded_count(), 9);

        let d2 = mgr.update(205.0, 50.0);
        assert!(d2.changed);
        assert_eq!(d2.added.len(), 3);
        assert_eq!(d2.removed.len(), 3);
        assert_eq!(mgr.loaded_count(), 9);
        assert!(mgr.get_chunk(-1, 0).is_none());
        assert!(mgr.get_chunk(2, 0).is_some());

        let d3 = mgr.update(420.0, 220.0);
        assert!(d3.changed);
        assert_eq!(d3.added.len(), 5);
        assert_eq!(d3.removed.len(), 5);
        assert_eq!(mgr.loaded_count(), 9);

        let d4 = mgr.update(-10.0, -10.0);
        assert!(d4.changed);
        assert_eq!(d4.added.len(), 9);
        assert_eq!(d4.removed.len(), 9);
        assert_eq!(mgr.loaded_count(), 9);
    }

    #[test]
    fn generated_material_groups_uvs_and_instances_are_valid() {
        let mut mgr = ChunkManager::new(1337);
        mgr.update(100.0, 100.0);

        for (cx, cz) in mgr.loaded_coords() {
            let chunk = mgr.get_chunk(cx, cz).unwrap();
            assert_eq!(chunk.meshes.groups.len(), MaterialId::COUNT);
            assert!(chunk.meshes.total_triangles() > 100);

            assert_eq!(chunk.tree_instances.len(), chunk.tree_count as usize * TREE_INSTANCE_STRIDE);
            assert_eq!(
                chunk.streetlight_instances.len(),
                chunk.streetlight_count as usize * STREETLIGHT_INSTANCE_STRIDE
            );
            assert!(chunk.streetlight_count > 0);
            assert!(chunk.tree_count > 0);

            for g in &chunk.meshes.groups {
                let vcount = g.vertex_count();
                assert_eq!(g.normals.len(), vcount * 3);
                assert_eq!(g.colors.len(), vcount * 3);
                assert_eq!(g.uvs.len(), vcount * 2);
                assert_eq!(g.indices.len() % 3, 0);
                for &idx in &g.indices {
                    assert!((idx as usize) < vcount);
                }
                for n in g.normals.chunks_exact(3) {
                    let len = (n[0] * n[0] + n[1] * n[1] + n[2] * n[2]).sqrt();
                    assert!((len - 1.0).abs() < 1e-3);
                }
                for &uv in &g.uvs {
                    assert!(uv.is_finite());
                }
            }
        }
    }
}
