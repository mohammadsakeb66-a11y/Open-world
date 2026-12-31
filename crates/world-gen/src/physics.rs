use std::collections::{HashMap, VecDeque};

use rapier3d::control::{CharacterLength, KinematicCharacterController};
use rapier3d::na::UnitQuaternion;
use rapier3d::prelude::*;

use crate::chunk_manager::ChunkManager;
use crate::city_gen::CHUNK_SIZE;

const GROUND_Y: f32 = 0.08;
const GRAVITY: f32 = -24.0;

/// Drivable vehicle archetypes.
#[repr(u8)]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum VehicleKind {
    AutoRickshaw = 0, // Delhi yellow-green CNG auto
    ERickshaw = 1,    // Blue/white campus e-rickshaw
    Hatchback = 2,    // Compact city hatchback/sedan
}

impl VehicleKind {
    fn specs(self) -> VehicleSpecs {
        match self {
            VehicleKind::AutoRickshaw => VehicleSpecs {
                hx: 0.72,
                hy: 0.85,
                hz: 1.28,
                max_speed: 23.0,
                accel: 16.5,
                brake: 24.0,
                turn_rate: 2.35,
                grip: 8.5,
                drift_grip: 2.6,
            },
            VehicleKind::ERickshaw => VehicleSpecs {
                hx: 0.72,
                hy: 0.90,
                hz: 1.38,
                max_speed: 16.5,
                accel: 13.0,
                brake: 20.0,
                turn_rate: 2.65,
                grip: 9.2,
                drift_grip: 3.1,
            },
            VehicleKind::Hatchback => VehicleSpecs {
                hx: 0.92,
                hy: 0.72,
                hz: 2.05,
                max_speed: 32.0,
                accel: 21.0,
                brake: 28.0,
                turn_rate: 1.95,
                grip: 8.8,
                drift_grip: 2.2,
            },
        }
    }
}

#[derive(Clone, Copy)]
struct VehicleSpecs {
    hx: f32,
    hy: f32,
    hz: f32,
    max_speed: f32,
    accel: f32,
    brake: f32,
    turn_rate: f32,
    grip: f32,
    drift_grip: f32,
}

pub struct DrivableVehicle {
    pub kind: VehicleKind,
    pub body: RigidBodyHandle,
    pub collider: ColliderHandle,
    pub x: f32,
    pub y: f32,
    pub z: f32,
    pub yaw: f32,
    pub speed: f32,
    pub steer_angle: f32,
    pub wheel_spin: f32,
    pub susp_pitch: f32,
    pub susp_roll: f32,
    pub braking: bool,
    pub drifting: bool,
}

struct AiCar {
    x: f32,
    z: f32,
    yaw: f32,
    speed: f32,
    target_speed: f32,
    axis_x: bool,
    dir: f32,        // +1.0 or -1.0
    lane_coord: f32, // fixed z (if axis_x) or fixed x (if !axis_x)
    color_id: f32,
    braking: bool,
}

struct Pedestrian {
    x: f32,
    z: f32,
    yaw: f32,
    speed: f32,
    axis_x: bool,
    dir: f32,
    phase: f32,
    seed_id: f32,
    knock_timer: f32,
    knock_vx: f32,
    knock_vz: f32,
}

struct PoliceCar {
    x: f32,
    z: f32,
    yaw: f32,
    speed: f32,
    patrol_axis_x: bool,
    patrol_dir: f32,
    lane_coord: f32,
    siren_on: bool,
    braking: bool,
}

struct PoliceOfficer {
    x: f32,
    z: f32,
    yaw: f32,
    phase: f32,
    officer_id: f32,
    chasing: bool,
    home_x: f32,
    home_z: f32,
}

#[derive(Clone, Copy)]
pub struct MissionPoint {
    pub name: &'static str,
    pub x: f32,
    pub z: f32,
    pub reward: i32,
    pub par_time: f32,
}

const MISSIONS: &[MissionPoint] = &[
    MissionPoint { name: "Vishwavidyalaya Metro", x: 100.0, z: -193.0, reward: 500, par_time: 26.0 },
    MissionPoint { name: "Kamla Nagar Chowk", x: 207.0, z: 100.0, reward: 400, par_time: 24.0 },
    MissionPoint { name: "Sabzi Mandi Plaza", x: -7.0, z: 148.0, reward: 450, par_time: 25.0 },
    MissionPoint { name: "Flagstaff Ridge", x: -100.0, z: 193.0, reward: 550, par_time: 28.0 },
    MissionPoint { name: "St. Stephen's Gate", x: 55.0, z: 193.0, reward: 350, par_time: 22.0 },
    MissionPoint { name: "Kamla Bazaar East", x: 300.0, z: 7.0, reward: 500, par_time: 26.0 },
    MissionPoint { name: "Metro Arterial West", x: -100.0, z: -193.0, reward: 600, par_time: 30.0 },
    MissionPoint { name: "Faculty of Arts", x: 100.0, z: 7.0, reward: 350, par_time: 20.0 },
];

pub struct GameSimulation {
    rigid_bodies: RigidBodySet,
    colliders: ColliderSet,
    chunk_colliders: HashMap<(i32, i32), Vec<ColliderHandle>>,
    pending_collider_queue: VecDeque<(i32, i32)>,
    pending_collider_boxes: HashMap<(i32, i32), Vec<f32>>,
    integration_params: IntegrationParameters,
    pipeline: PhysicsPipeline,
    islands: IslandManager,
    broad_phase: DefaultBroadPhase,
    narrow_phase: NarrowPhase,
    impulse_joints: ImpulseJointSet,
    multibody_joints: MultibodyJointSet,
    ccd_solver: CCDSolver,
    query_pipeline: QueryPipeline,
    controller: KinematicCharacterController,

    // Player state
    pub player_body: RigidBodyHandle,
    pub player_collider: ColliderHandle,
    pub px: f32,
    pub py: f32,
    pub pz: f32,
    pub p_yaw: f32,
    pub p_vy: f32,
    pub p_speed: f32,
    pub p_grounded: bool,
    pub p_anim_phase: f32,
    pub active_vehicle: Option<usize>,

    // Vehicles
    pub vehicles: Vec<DrivableVehicle>,

    // Living city AI & Delhi Police
    ai_cars: Vec<AiCar>,
    pedestrians: Vec<Pedestrian>,
    police_cars: Vec<PoliceCar>,
    police_officers: Vec<PoliceOfficer>,
    pub signal_timer: f32,

    // GTA Wanted Star system
    pub wanted_stars: u8,
    pub wanted_heat: f32,
    pub wanted_cooldown: f32,
    pub hit_cooldown: f32,
    pub arrest_timer: f32,
    pub busted_flash: f32,
    pub last_fine: i32,

    // Missions & economy
    pub cash: i32,
    pub mission_idx: usize,
    pub mission_timer: f32,
    pub missions_done: u32,
    pub last_payout: i32,
}

impl GameSimulation {
    pub fn new() -> Self {
        let mut rigid_bodies = RigidBodySet::new();
        let mut colliders = ColliderSet::new();

        // Infinite static ground plane (seamless across infinite chunks)
        let ground = ColliderBuilder::halfspace(Vector::y_axis())
            .translation(vector![0.0, GROUND_Y, 0.0])
            .friction(0.75)
            .build();
        colliders.insert(ground);

        // Player capsule near North Campus gate looking across parked Indian vehicles & St. Stephen's!
        let start_x = 96.0;
        let start_y = GROUND_Y + 0.96;
        let start_z = 185.0;
        let player_body = rigid_bodies.insert(
            RigidBodyBuilder::kinematic_position_based()
                .translation(vector![start_x, start_y, start_z])
                .build(),
        );
        let player_collider = colliders.insert_with_parent(
            ColliderBuilder::capsule_y(0.55, 0.36).friction(0.1).build(),
            player_body,
            &mut rigid_bodies,
        );

        let mut controller = KinematicCharacterController::default();
        controller.offset = CharacterLength::Absolute(0.06);
        controller.max_slope_climb_angle = 45.0_f32.to_radians();
        controller.snap_to_ground = Some(CharacterLength::Absolute(0.25));

        // Spawn iconic Indian drivable vehicles cleanly on roads near origin & districts
        let spawn_specs: &[(VehicleKind, f32, f32, f32)] = &[
            (VehicleKind::AutoRickshaw, 102.0, 193.5, std::f32::consts::FRAC_PI_2),  // Right in front of player!
            (VehicleKind::ERickshaw, 112.0, 193.5, std::f32::consts::FRAC_PI_2),     // Blue/white e-rickshaw nearby!
            (VehicleKind::Hatchback, 90.0, 196.2, -std::f32::consts::FRAC_PI_2),     // Hatchback across lane!
            (VehicleKind::AutoRickshaw, 203.0, 126.0, 0.0),                          // Kamla Nagar Market
            (VehicleKind::Hatchback, 134.0, -193.5, std::f32::consts::FRAC_PI_2),    // Vishwavidyalaya Metro
            (VehicleKind::ERickshaw, -82.0, 193.5, -std::f32::consts::FRAC_PI_2),    // Sabzi Mandi & Ridge
        ];

        let mut vehicles = Vec::with_capacity(spawn_specs.len());
        for &(kind, vx, vz, vyaw) in spawn_specs {
            let s = kind.specs();
            let q = UnitQuaternion::from_axis_angle(&Vector::y_axis(), vyaw);
            let rb = rigid_bodies.insert(
                RigidBodyBuilder::dynamic()
                    .translation(vector![vx, GROUND_Y + s.hy, vz])
                    .rotation(q.scaled_axis())
                    .lock_rotations() // Keep upright; suspension tilt is visual for buttery arcade feel
                    .linear_damping(0.8)
                    .build(),
            );
            let col = colliders.insert_with_parent(
                ColliderBuilder::cuboid(s.hx, s.hy - 0.04, s.hz)
                    .density(1.2)
                    .friction(0.15)
                    .restitution(0.12)
                    .build(),
                rb,
                &mut rigid_bodies,
            );
            vehicles.push(DrivableVehicle {
                kind,
                body: rb,
                collider: col,
                x: vx,
                y: GROUND_Y,
                z: vz,
                yaw: vyaw,
                speed: 0.0,
                steer_angle: 0.0,
                wheel_spin: 0.0,
                susp_pitch: 0.0,
                susp_roll: 0.0,
                braking: false,
                drifting: false,
            });
        }

        // Seed 24 AI traffic cars driving smoothly along Indian left-hand lanes
        let lanes_z: &[(f32, f32)] = &[
            (3.2, -1.0),
            (-3.2, 1.0),
            (203.2, -1.0),
            (196.8, 1.0),
            (-196.8, -1.0),
            (102.6, -1.0),
            (97.4, 1.0),
        ];
        let lanes_x: &[(f32, f32)] = &[
            (-3.2, -1.0),
            (3.2, 1.0),
            (196.8, -1.0),
            (203.2, 1.0),
            (97.4, -1.0),
            (102.6, 1.0),
        ];
        let mut ai_cars = Vec::with_capacity(24);
        for i in 0..24 {
            let axis_x = i % 2 == 0;
            let color_id = (i % 6) as f32;
            let target_speed = 9.5 + (i % 4) as f32 * 2.2;
            if axis_x {
                let (lane_z, dir) = lanes_z[i % lanes_z.len()];
                let start_pos = -180.0 + (i as f32 * 41.0) % 420.0;
                let yaw = if dir > 0.0 { -std::f32::consts::FRAC_PI_2 } else { std::f32::consts::FRAC_PI_2 };
                ai_cars.push(AiCar {
                    x: start_pos,
                    z: lane_z,
                    yaw,
                    speed: target_speed * 0.7,
                    target_speed,
                    axis_x: true,
                    dir,
                    lane_coord: lane_z,
                    color_id,
                    braking: false,
                });
            } else {
                let (lane_x, dir) = lanes_x[i % lanes_x.len()];
                let start_pos = -180.0 + (i as f32 * 37.0) % 420.0;
                let yaw = if dir > 0.0 { std::f32::consts::PI } else { 0.0 };
                ai_cars.push(AiCar {
                    x: lane_x,
                    z: start_pos,
                    yaw,
                    speed: target_speed * 0.7,
                    target_speed,
                    axis_x: false,
                    dir,
                    lane_coord: lane_x,
                    color_id,
                    braking: false,
                });
            }
        }

        // Seed 28 diverse campus students & Delhi locals (each gets a unique seed_id for SkeletonUtils cloning)
        let mut pedestrians = Vec::with_capacity(28);
        let walk_offsets = [8.6, 93.6, 106.4, 191.4];
        // Guarantee a cluster of varied pedestrians visible near the North Campus gate spawn!
        let near_peds: &[(f32, f32, bool, f32)] = &[
            (92.0, 191.4, true, 1.0),
            (102.5, 191.4, true, -1.0),
            (86.0, 191.4, true, 1.0),
            (107.0, 191.4, true, -1.0),
            (93.6, 178.0, false, 1.0),
            (106.4, 172.0, false, -1.0),
        ];
        for (i, &(nx, nz, axis_x, dir)) in near_peds.iter().enumerate() {
            let yaw = if axis_x {
                if dir > 0.0 { -std::f32::consts::FRAC_PI_2 } else { std::f32::consts::FRAC_PI_2 }
            } else if dir > 0.0 {
                std::f32::consts::PI
            } else {
                0.0
            };
            pedestrians.push(Pedestrian {
                x: nx,
                z: nz,
                yaw,
                speed: 1.35 + (i % 4) as f32 * 0.2,
                axis_x,
                dir,
                phase: i as f32 * 1.3,
                seed_id: i as f32,
                knock_timer: 0.0,
                knock_vx: 0.0,
                knock_vz: 0.0,
            });
        }
        for i in 6..28 {
            let axis_x = i % 2 == 0;
            let dir = if (i / 2) % 2 == 0 { 1.0 } else { -1.0 };
            let off = walk_offsets[i % walk_offsets.len()];
            let along = ((i as f32 * 33.0) % 360.0) - 80.0;
            let (x, z, yaw) = if axis_x {
                (along, off, if dir > 0.0 { -std::f32::consts::FRAC_PI_2 } else { std::f32::consts::FRAC_PI_2 })
            } else {
                (off, along, if dir > 0.0 { std::f32::consts::PI } else { 0.0 })
            };
            pedestrians.push(Pedestrian {
                x,
                z,
                yaw,
                speed: 1.45 + (i % 5) as f32 * 0.16,
                axis_x,
                dir,
                phase: i as f32 * 1.13,
                seed_id: i as f32,
                knock_timer: 0.0,
                knock_vx: 0.0,
                knock_vz: 0.0,
            });
        }

        // Seed 6 white-and-blue Delhi Police PCR patrol cars (first one visible right down the road!)
        let pcr_specs: &[(f32, f32, bool, f32, f32)] = &[
            (126.0, 196.8, true, -1.0, 196.8),   // Right near North Campus gate!
            (203.2, 65.0, false, -1.0, 203.2),   // Kamla Nagar patrol
            (38.0, 196.8, true, 1.0, 196.8),     // St. Stephen's West patrol
            (102.6, -110.0, false, 1.0, 102.6),  // Vishwavidyalaya Metro patrol
            (-115.0, 196.8, true, 1.0, 196.8),   // Ridge & Sabzi Mandi patrol
            (168.0, -3.2, true, -1.0, -3.2),     // Arterial North patrol
        ];
        let mut police_cars = Vec::with_capacity(pcr_specs.len());
        for &(px, pz, axis_x, dir, lane) in pcr_specs {
            let yaw = if axis_x {
                if dir > 0.0 { -std::f32::consts::FRAC_PI_2 } else { std::f32::consts::FRAC_PI_2 }
            } else if dir > 0.0 {
                std::f32::consts::PI
            } else {
                0.0
            };
            police_cars.push(PoliceCar {
                x: px,
                z: pz,
                yaw,
                speed: 8.5,
                patrol_axis_x: axis_x,
                patrol_dir: dir,
                lane_coord: lane,
                siren_on: false,
                braking: false,
            });
        }

        // Seed 8 uniformed Delhi Police officers (each with unique face texture & distinct position)
        let officer_spots: &[(f32, f32, f32)] = &[
            (104.0, 191.4, std::f32::consts::PI), // Visible right beside North Campus gate!
            (88.5, 189.0, 0.4),
            (196.0, 130.0, -std::f32::consts::FRAC_PI_2),
            (204.5, 108.0, std::f32::consts::FRAC_PI_2),
            (116.0, -189.0, 0.0),
            (92.0, -191.0, std::f32::consts::PI),
            (-92.0, 191.4, 0.0),
            (-16.0, 148.0, std::f32::consts::FRAC_PI_2),
        ];
        let mut police_officers = Vec::with_capacity(officer_spots.len());
        for (i, &(ox, oz, oyaw)) in officer_spots.iter().enumerate() {
            police_officers.push(PoliceOfficer {
                x: ox,
                z: oz,
                yaw: oyaw,
                phase: i as f32 * 0.9,
                officer_id: i as f32,
                chasing: false,
                home_x: ox,
                home_z: oz,
            });
        }

        Self {
            rigid_bodies,
            colliders,
            chunk_colliders: HashMap::new(),
            pending_collider_queue: VecDeque::new(),
            pending_collider_boxes: HashMap::new(),
            integration_params: IntegrationParameters::default(),
            pipeline: PhysicsPipeline::new(),
            islands: IslandManager::new(),
            broad_phase: DefaultBroadPhase::new(),
            narrow_phase: NarrowPhase::new(),
            impulse_joints: ImpulseJointSet::new(),
            multibody_joints: MultibodyJointSet::new(),
            ccd_solver: CCDSolver::new(),
            query_pipeline: QueryPipeline::new(),
            controller,
            player_body,
            player_collider,
            px: start_x,
            py: GROUND_Y,
            pz: start_z,
            p_yaw: std::f32::consts::PI,
            p_vy: 0.0,
            p_speed: 0.0,
            p_grounded: true,
            p_anim_phase: 0.0,
            active_vehicle: None,
            vehicles,
            ai_cars,
            pedestrians,
            police_cars,
            police_officers,
            signal_timer: 0.0,
            wanted_stars: 0,
            wanted_heat: 0.0,
            wanted_cooldown: 0.0,
            hit_cooldown: 0.0,
            arrest_timer: 0.0,
            busted_flash: 0.0,
            last_fine: 0,
            cash: 500,
            mission_idx: 0,
            mission_timer: 0.0,
            missions_done: 0,
            last_payout: 0,
        }
    }

    /// Synchronize static lightweight cuboid colliders when chunks stream in/out.
    /// Builds the player's current center chunk immediately and queues surrounding chunks
    /// incrementally so mobile startup finishes well under 2 seconds.
    pub fn sync_chunks(&mut self, mgr: &ChunkManager, added: &[(i32, i32)], removed: &[(i32, i32)]) {
        for key in removed {
            self.pending_collider_boxes.remove(key);
            if let Some(handles) = self.chunk_colliders.remove(key) {
                for h in handles {
                    self.colliders.remove(h, &mut self.islands, &mut self.rigid_bodies, true);
                }
            }
        }
        let center = mgr.current_center();
        for &(cx, cz) in added {
            let Some(chunk) = mgr.get_chunk(cx, cz) else { continue };
            let ox = cx as f32 * CHUNK_SIZE;
            let oz = cz as f32 * CHUNK_SIZE;
            if Some((cx, cz)) == center {
                self.insert_chunk_cuboids(cx, cz, ox, oz, &chunk.colliders);
            } else if !self.chunk_colliders.contains_key(&(cx, cz)) {
                let mut world_boxes = chunk.colliders.clone();
                for b in world_boxes.chunks_exact_mut(6) {
                    b[0] += ox;
                    b[2] += oz;
                }
                self.pending_collider_boxes.insert((cx, cz), world_boxes);
                self.pending_collider_queue.push_back((cx, cz));
            }
        }
        self.query_pipeline.update(&self.colliders);
    }

    fn insert_chunk_cuboids(&mut self, cx: i32, cz: i32, ox: f32, oz: f32, boxes: &[f32]) {
        if self.chunk_colliders.contains_key(&(cx, cz)) {
            return;
        }
        let mut handles = Vec::with_capacity(boxes.len() / 6);
        for b in boxes.chunks_exact(6) {
            let col = ColliderBuilder::cuboid(b[3], b[4], b[5])
                .translation(vector![ox + b[0], b[1], oz + b[2]])
                .friction(0.3)
                .build();
            handles.push(self.colliders.insert(col));
        }
        self.chunk_colliders.insert((cx, cz), handles);
    }

    fn flush_pending_colliders(&mut self, budget: usize) {
        let mut built = 0;
        while built < budget {
            let Some(key) = self.pending_collider_queue.pop_front() else {
                break;
            };
            if let Some(world_boxes) = self.pending_collider_boxes.remove(&key) {
                self.insert_chunk_cuboids(key.0, key.1, 0.0, 0.0, &world_boxes);
                built += 1;
            }
        }
    }

    /// Toggle entering the closest vehicle (within 6m) or exiting onto the clear door side.
    pub fn toggle_vehicle(&mut self) -> bool {
        if let Some(vi) = self.active_vehicle.take() {
            let v = &mut self.vehicles[vi];
            v.braking = true;
            // Exit 2.1m to the left side of the vehicle (fallback right if blocked)
            let left_x = -v.yaw.cos();
            let left_z = v.yaw.sin();
            self.px = v.x + left_x * 2.15;
            self.pz = v.z + left_z * 2.15;
            self.py = GROUND_Y;
            self.p_vy = 0.0;
            self.p_yaw = v.yaw;
            if let Some(pb) = self.rigid_bodies.get_mut(self.player_body) {
                pb.set_translation(vector![self.px, self.py + 0.96, self.pz], true);
            }
            return false;
        }

        let mut best: Option<(usize, f32)> = None;
        for (i, v) in self.vehicles.iter().enumerate() {
            let d = (v.x - self.px).hypot(v.z - self.pz);
            if d < 6.5 && best.map_or(true, |b| d < b.1) {
                best = Some((i, d));
            }
        }
        if let Some((idx, _)) = best {
            self.active_vehicle = Some(idx);
            true
        } else {
            false
        }
    }

    /// Distance to the nearest vehicle if on foot (used to display Enter Vehicle prompt).
    pub fn nearest_vehicle_dist(&self) -> f32 {
        if self.active_vehicle.is_some() {
            return -1.0;
        }
        let mut min_d = f32::MAX;
        for v in &self.vehicles {
            let d = (v.x - self.px).hypot(v.z - self.pz);
            if d < min_d {
                min_d = d;
            }
        }
        min_d
    }

    /// Fixed-timestep physics update driven every frame from Three.js (`dt` clamped to <= 0.05s).
    /// `input_x`: -1 left .. +1 right (relative to camera when on foot, steering when driving).
    /// `input_y`: -1 back/brake .. +1 forward/throttle.
    /// `cam_yaw`: camera yaw in radians.
    #[allow(clippy::too_many_arguments)]
    pub fn step(
        &mut self,
        dt: f32,
        input_x: f32,
        input_y: f32,
        cam_yaw: f32,
        sprint_or_drift: bool,
        jump: bool,
    ) {
        let dt = dt.clamp(0.001, 0.05);
        self.signal_timer += dt;
        self.mission_timer += dt;
        self.last_payout = 0;
        self.hit_cooldown = (self.hit_cooldown - dt).max(0.0);
        self.busted_flash = (self.busted_flash - dt).max(0.0);

        self.flush_pending_colliders(1);
        self.query_pipeline.update(&self.colliders);

        // 1. Update player or active vehicle
        if let Some(vi) = self.active_vehicle {
            self.step_driven_vehicle(vi, dt, input_x, input_y, sprint_or_drift);
        } else {
            self.step_player_on_foot(dt, input_x, input_y, cam_yaw, sprint_or_drift, jump);
        }

        // 2. Step rapier3d dynamic bodies (vehicles bounce cleanly off buildings, walls & Y-pillars!)
        self.integration_params.dt = dt;
        self.pipeline.step(
            &vector![0.0, GRAVITY, 0.0],
            &self.integration_params,
            &mut self.islands,
            &mut self.broad_phase,
            &mut self.narrow_phase,
            &mut self.rigid_bodies,
            &mut self.colliders,
            &mut self.impulse_joints,
            &mut self.multibody_joints,
            &mut self.ccd_solver,
            Some(&mut self.query_pipeline),
            &(),
            &(),
        );

        // Sync vehicle world transforms back from rapier3d
        for v in &mut self.vehicles {
            if let Some(rb) = self.rigid_bodies.get(v.body) {
                let t = rb.translation();
                let s = v.kind.specs();
                v.x = t.x;
                v.z = t.z;
                v.y = (t.y - s.hy).max(GROUND_Y);
                let vel = rb.linvel();
                let fwd_x = -v.yaw.sin();
                let fwd_z = -v.yaw.cos();
                v.speed = vel.x * fwd_x + vel.z * fwd_z;
                v.wheel_spin += v.speed * dt * 2.2;
            }
        }

        // When driving, lock player coordinates smoothly to active vehicle
        let (mut p_vx, mut p_vz) = (-self.p_yaw.sin() * self.p_speed, -self.p_yaw.cos() * self.p_speed);
        if let Some(vi) = self.active_vehicle {
            let v = &self.vehicles[vi];
            self.px = v.x;
            self.py = v.y;
            self.pz = v.z;
            self.p_yaw = v.yaw;
            self.p_speed = v.speed.abs();
            if let Some(rb) = self.rigid_bodies.get(v.body) {
                let vel = rb.linvel();
                p_vx = vel.x;
                p_vz = vel.z;
            }
            if let Some(pb) = self.rigid_bodies.get_mut(self.player_body) {
                pb.set_translation(vector![v.x, v.y + 40.0, v.z], false); // parked safely above while driving
            }
        }

        // 3. Detect GTA wanted-star collisions against AI cars, pedestrians, and Delhi Police
        self.check_wanted_collisions(p_vx, p_vz);

        // 4. Step living city AI traffic, pedestrians, and Delhi Police pursuit units
        self.step_ai_traffic(dt);
        self.step_pedestrians(dt);
        let closest_pcr = self.step_police_cars(dt);
        let closest_off = self.step_police_officers(dt);
        self.update_wanted_and_bust(dt, closest_pcr.min(closest_off));

        // 5. Check glowing checkpoint mission completion
        let m = MISSIONS[self.mission_idx];
        let dist = (self.px - m.x).hypot(self.pz - m.z);
        if dist < 9.0 {
            let time_bonus = if self.mission_timer < m.par_time {
                ((m.par_time - self.mission_timer) * 15.0) as i32
            } else {
                0
            };
            let payout = m.reward + time_bonus;
            self.cash += payout;
            self.last_payout = payout;
            self.missions_done += 1;
            self.mission_idx = (self.mission_idx + 1) % MISSIONS.len();
            self.mission_timer = 0.0;
        }
    }

    fn add_wanted_heat(&mut self, amount: f32) {
        self.wanted_heat = (self.wanted_heat + amount).clamp(0.0, 5.0);
        let next_stars = (self.wanted_heat.ceil() as u8).clamp(1, 5);
        if next_stars > self.wanted_stars {
            self.wanted_stars = next_stars;
        } else if self.wanted_stars == 0 {
            self.wanted_stars = 1;
        }
        self.wanted_cooldown = 18.0;
    }

    fn check_wanted_collisions(&mut self, p_vx: f32, p_vz: f32) {
        let px = self.px;
        let pz = self.pz;
        let p_speed = self.p_speed;
        let mut heat_to_add = 0.0_f32;
        let mut bumped_car = false;

        // Player / vehicle hitting AI traffic cars
        if self.hit_cooldown <= 0.0 && p_speed > 3.5 {
            for c in &mut self.ai_cars {
                let dx = c.x - px;
                let dz = c.z - pz;
                let d = dx.hypot(dz);
                if d < 3.25 && d > 0.001 {
                    c.speed = 0.0;
                    c.braking = true;
                    // Push AI car slightly forward along its lane so it separates cleanly
                    if c.axis_x {
                        c.x += (dx / d) * 1.4;
                    } else {
                        c.z += (dz / d) * 1.4;
                    }
                    heat_to_add = heat_to_add.max(1.05);
                    bumped_car = true;
                    break;
                }
            }
        }

        // Player / vehicle hitting PCR patrol cars
        if self.hit_cooldown <= 0.0 && p_speed > 3.0 {
            for pc in &mut self.police_cars {
                let dx = pc.x - px;
                let dz = pc.z - pz;
                let d = dx.hypot(dz);
                if d < 3.35 && d > 0.001 {
                    pc.siren_on = true;
                    pc.x += (dx / d) * 0.9;
                    pc.z += (dz / d) * 0.9;
                    heat_to_add = heat_to_add.max(1.45);
                    bumped_car = true;
                    break;
                }
            }
        }

        // Apply slight physical bounce when player rams a car
        if bumped_car {
            if let Some(vi) = self.active_vehicle {
                if let Some(rb) = self.rigid_bodies.get_mut(self.vehicles[vi].body) {
                    let cur = *rb.linvel();
                    rb.set_linvel(vector![cur.x * 0.45, cur.y, cur.z * 0.45], true);
                }
            }
        }

        // Player / vehicle hitting campus pedestrians
        if p_speed > 2.2 {
            for ped in &mut self.pedestrians {
                if ped.knock_timer > 0.0 {
                    continue;
                }
                let dx = ped.x - px;
                let dz = ped.z - pz;
                let d = dx.hypot(dz);
                if d < 1.85 && d > 0.001 {
                    let nx = dx / d;
                    let nz = dz / d;
                    ped.knock_timer = 1.65;
                    ped.knock_vx = nx * 6.5 + p_vx * 0.42;
                    ped.knock_vz = nz * 6.5 + p_vz * 0.42;
                    if self.hit_cooldown <= 0.0 {
                        heat_to_add = heat_to_add.max(1.15);
                    }
                }
            }
        }

        // Player / vehicle hitting Delhi Police officers
        if self.hit_cooldown <= 0.0 && p_speed > 2.0 {
            for off in &mut self.police_officers {
                let dx = off.x - px;
                let dz = off.z - pz;
                let d = dx.hypot(dz);
                if d < 1.9 && d > 0.001 {
                    off.x += (dx / d) * 1.4;
                    off.z += (dz / d) * 1.4;
                    off.chasing = true;
                    heat_to_add = heat_to_add.max(1.65);
                    break;
                }
            }
        }

        if heat_to_add > 0.0 {
            self.add_wanted_heat(heat_to_add);
            self.hit_cooldown = 0.85;
        }
    }

    fn update_wanted_and_bust(&mut self, dt: f32, closest_pursuer: f32) {
        if self.wanted_stars == 0 {
            self.arrest_timer = 0.0;
            return;
        }

        // Busted check: police pin a slow/stopped player for 2.2s
        if closest_pursuer < 3.8 && self.p_speed < 2.2 {
            self.arrest_timer += dt;
            if self.arrest_timer >= 2.2 {
                let fine = 150 * self.wanted_stars as i32;
                self.last_fine = fine;
                self.cash = (self.cash - fine).max(0);
                self.wanted_stars = 0;
                self.wanted_heat = 0.0;
                self.wanted_cooldown = 0.0;
                self.arrest_timer = 0.0;
                self.busted_flash = 3.2;

                // Push pursuing units back so the player can resume cleanly
                let px = self.px;
                let pz = self.pz;
                for pc in &mut self.police_cars {
                    pc.siren_on = false;
                    let dx = pc.x - px;
                    let dz = pc.z - pz;
                    let d = dx.hypot(dz);
                    if d < 14.0 {
                        let (nx, nz) = if d > 0.01 { (dx / d, dz / d) } else { (1.0, 0.0) };
                        pc.x = px + nx * 16.0;
                        pc.z = pz + nz * 16.0;
                    }
                }
                for off in &mut self.police_officers {
                    off.chasing = false;
                    let dx = off.x - px;
                    let dz = off.z - pz;
                    let d = dx.hypot(dz);
                    if d < 10.0 {
                        let (nx, nz) = if d > 0.01 { (dx / d, dz / d) } else { (0.0, 1.0) };
                        off.x = px + nx * 12.0;
                        off.z = pz + nz * 12.0;
                    }
                }
                return;
            }
        } else {
            self.arrest_timer = (self.arrest_timer - dt * 1.5).max(0.0);
        }

        // Cool down wanted stars once out of police sight range
        if closest_pursuer > 48.0 {
            self.wanted_cooldown -= dt;
            if self.wanted_cooldown <= 0.0 {
                self.wanted_stars = self.wanted_stars.saturating_sub(1);
                self.wanted_heat = self.wanted_stars as f32;
                self.wanted_cooldown = if self.wanted_stars > 0 { 14.0 } else { 0.0 };
            }
        } else if closest_pursuer < 28.0 {
            self.wanted_cooldown = self.wanted_cooldown.max(12.0);
        }
    }

    fn step_player_on_foot(
        &mut self,
        dt: f32,
        input_x: f32,
        input_y: f32,
        cam_yaw: f32,
        sprint: bool,
        jump: bool,
    ) {
        let sin_y = cam_yaw.sin();
        let cos_y = cam_yaw.cos();
        let mut dx = -sin_y * input_y + cos_y * input_x;
        let mut dz = -cos_y * input_y - sin_y * input_x;
        let len = dx.hypot(dz);
        let max_spd = if sprint { 11.0 } else { 5.4 };
        if len > 0.001 {
            let scale = len.min(1.0) * max_spd / len;
            dx *= scale;
            dz *= scale;
            let target_yaw = (-dx).atan2(-dz);
            let mut diff = target_yaw - self.p_yaw;
            while diff > std::f32::consts::PI {
                diff -= std::f32::consts::TAU;
            }
            while diff < -std::f32::consts::PI {
                diff += std::f32::consts::TAU;
            }
            self.p_yaw += diff * (1.0 - (-12.0 * dt).exp());
            self.p_speed = dx.hypot(dz);
            self.p_anim_phase += dt * self.p_speed * 2.1;
        } else {
            self.p_speed *= (1.0 - 10.0 * dt).max(0.0);
        }

        if self.p_grounded && jump {
            self.p_vy = 8.6;
            self.p_grounded = false;
        }
        self.p_vy += GRAVITY * dt;

        let desired = vector![dx * dt, self.p_vy * dt, dz * dt];
        let shape = self.colliders[self.player_collider].shape();
        let pos = Isometry::translation(self.px, self.py + 0.96, self.pz);
        let filter = QueryFilter::default().exclude_rigid_body(self.player_body);

        let result = self.controller.move_shape(
            dt,
            &self.rigid_bodies,
            &self.colliders,
            &self.query_pipeline,
            shape,
            &pos,
            desired,
            filter,
            |_| {},
        );

        self.px += result.translation.x;
        self.py = (self.py + result.translation.y).max(GROUND_Y);
        self.pz += result.translation.z;
        self.p_grounded = result.grounded || self.py <= GROUND_Y + 0.03;
        if self.p_grounded && self.p_vy < 0.0 {
            self.p_vy = 0.0;
        }

        if let Some(pb) = self.rigid_bodies.get_mut(self.player_body) {
            pb.set_translation(vector![self.px, self.py + 0.96, self.pz], false);
        }
    }

    fn step_driven_vehicle(&mut self, idx: usize, dt: f32, steer_in: f32, throttle_in: f32, handbrake: bool) {
        let v = &mut self.vehicles[idx];
        let s = v.kind.specs();
        let Some(rb) = self.rigid_bodies.get_mut(v.body) else { return };

        let cur = *rb.linvel();
        let fwd_x = -v.yaw.sin();
        let fwd_z = -v.yaw.cos();
        let right_x = v.yaw.cos();
        let right_z = -v.yaw.sin();

        let mut v_fwd = cur.x * fwd_x + cur.z * fwd_z;
        let mut v_lat = cur.x * right_x + cur.z * right_z;

        // Visual steering angle
        let target_steer = -steer_in * 0.55;
        v.steer_angle += (target_steer - v.steer_angle) * (1.0 - (-12.0 * dt).exp());

        // Turn smoothly scaled by forward speed (reverse flips steering naturally)
        let speed_factor = (v_fwd.abs() / 6.5).min(1.0);
        let dir_sign = if v_fwd >= -0.2 { 1.0 } else { -1.0 };
        let drift_bonus = if handbrake && v_fwd.abs() > 4.0 { 1.45 } else { 1.0 };
        v.yaw += -steer_in * s.turn_rate * speed_factor * dir_sign * drift_bonus * dt;

        // Throttle / brake / reverse
        let mut braking = false;
        if throttle_in > 0.05 {
            v_fwd = (v_fwd + s.accel * throttle_in * dt).min(s.max_speed);
        } else if throttle_in < -0.05 {
            if v_fwd > 1.2 {
                v_fwd = (v_fwd + s.brake * throttle_in * dt).max(0.0);
                braking = true;
            } else {
                v_fwd = (v_fwd + s.accel * 0.58 * throttle_in * dt).max(-s.max_speed * 0.42);
                braking = true;
            }
        } else {
            v_fwd *= (1.0 - 1.9 * dt).max(0.0);
        }

        if handbrake {
            v_fwd *= (1.0 - 2.6 * dt).max(0.0);
            braking = true;
        }

        // Lateral tire grip (looser while drifting with Space!)
        let grip = if handbrake { s.drift_grip } else { s.grip };
        v_lat *= (1.0 - grip * dt).max(0.0);

        v.braking = braking;
        v.drifting = handbrake && v_lat.abs() > 1.8 && v_fwd.abs() > 4.0;

        // Spring-damped suspension tilt for juicy GTA arcade feel
        let target_pitch = if braking { -0.065 } else { throttle_in * 0.045 };
        let target_roll = steer_in * (v_fwd.abs() / s.max_speed).min(1.0) * (if handbrake { 0.14 } else { 0.085 });
        v.susp_pitch += (target_pitch - v.susp_pitch) * (1.0 - (-10.0 * dt).exp());
        v.susp_roll += (target_roll - v.susp_roll) * (1.0 - (-10.0 * dt).exp());

        let nf_x = -v.yaw.sin();
        let nf_z = -v.yaw.cos();
        let nr_x = v.yaw.cos();
        let nr_z = -v.yaw.sin();

        let vx = nf_x * v_fwd + nr_x * v_lat;
        let vz = nf_z * v_fwd + nr_z * v_lat;
        let q = UnitQuaternion::from_axis_angle(&Vector::y_axis(), v.yaw);
        rb.set_rotation(q, true);
        rb.set_linvel(vector![vx, cur.y.min(0.0), vz], true);
    }

    fn step_ai_traffic(&mut self, dt: f32) {
        // Alternating traffic signal: EW green for 10s, NS green for 10s
        let ew_green = (self.signal_timer % 20.0) < 10.0;
        let px = self.px;
        let pz = self.pz;

        let snapshot: Vec<(f32, f32, bool, f32)> = self
            .ai_cars
            .iter()
            .map(|c| (c.x, c.z, c.axis_x, c.dir))
            .collect();

        for (i, c) in self.ai_cars.iter_mut().enumerate() {
            let mut blocked = false;

            // Stop at player or active vehicle ahead
            let (fx, fz) = if c.axis_x { (c.dir, 0.0) } else { (0.0, c.dir) };
            let dpx = px - c.x;
            let dpz = pz - c.z;
            let along_p = dpx * fx + dpz * fz;
            let lat_p = (dpx * -fz + dpz * fx).abs();
            if along_p > 1.0 && along_p < 13.5 && lat_p < 3.6 {
                blocked = true;
            }

            // Stop for another AI car ahead in same lane
            if !blocked {
                for (j, &(ox, oz, oax, odir)) in snapshot.iter().enumerate() {
                    if i == j || oax != c.axis_x || (odir - c.dir).abs() > 0.1 {
                        continue;
                    }
                    let along = (ox - c.x) * fx + (oz - c.z) * fz;
                    let lat = ((ox - c.x) * -fz + (oz - c.z) * fx).abs();
                    if along > 1.0 && along < 12.0 && lat < 2.2 {
                        blocked = true;
                        break;
                    }
                }
            }

            // Stop cleanly before major intersections on red light
            if !blocked && ((c.axis_x && !ew_green) || (!c.axis_x && ew_green)) {
                let coord = if c.axis_x { c.x } else { c.z };
                let mod_c = (coord - 100.0 * c.dir * 0.0).rem_euclid(200.0);
                let dist_to_int = if c.dir > 0.0 {
                    if mod_c > 176.0 && mod_c < 189.0 { 1.0 } else { 0.0 }
                } else if mod_c > 11.0 && mod_c < 24.0 {
                    1.0
                } else {
                    0.0
                };
                if dist_to_int > 0.5 {
                    blocked = true;
                }
            }

            let target = if blocked { 0.0 } else { c.target_speed };
            c.braking = blocked;
            c.speed += (target - c.speed) * (1.0 - (-5.5 * dt).exp());

            if c.axis_x {
                c.x += c.dir * c.speed * dt;
                c.z = c.lane_coord;
                // Wrap seamlessly around active 3x3 region near player
                if c.x - px > 290.0 { c.x -= 560.0; }
                if c.x - px < -290.0 { c.x += 560.0; }
            } else {
                c.z += c.dir * c.speed * dt;
                c.x = c.lane_coord;
                if c.z - pz > 290.0 { c.z -= 560.0; }
                if c.z - pz < -290.0 { c.z += 560.0; }
            }
        }
    }

    fn step_pedestrians(&mut self, dt: f32) {
        let px = self.px;
        let pz = self.pz;
        for ped in &mut self.pedestrians {
            if ped.knock_timer > 0.0 {
                ped.knock_timer = (ped.knock_timer - dt).max(0.0);
                ped.x += ped.knock_vx * dt;
                ped.z += ped.knock_vz * dt;
                let drag = (1.0 - 5.0 * dt).max(0.0);
                ped.knock_vx *= drag;
                ped.knock_vz *= drag;
                continue;
            }
            ped.phase += dt * ped.speed * 3.8;
            if ped.axis_x {
                ped.x += ped.dir * ped.speed * dt;
                if ped.x - px > 240.0 { ped.x -= 460.0; }
                if ped.x - px < -240.0 { ped.x += 460.0; }
            } else {
                ped.z += ped.dir * ped.speed * dt;
                if ped.z - pz > 240.0 { ped.z -= 460.0; }
                if ped.z - pz < -240.0 { ped.z += 460.0; }
            }
        }
    }

    fn step_police_cars(&mut self, dt: f32) -> f32 {
        let px = self.px;
        let pz = self.pz;
        let stars = self.wanted_stars;
        let mut closest = f32::MAX;

        // Sort indices by distance so the nearest `stars` PCRs actively flip sirens & pursue
        let mut dist_order: Vec<(usize, f32)> = self
            .police_cars
            .iter()
            .enumerate()
            .map(|(i, c)| (i, (c.x - px).hypot(c.z - pz)))
            .collect();
        dist_order.sort_by(|a, b| a.1.partial_cmp(&b.1).unwrap_or(std::cmp::Ordering::Equal));
        let chase_quota = (stars as usize + 1).min(self.police_cars.len());
        let mut chasing_mask = vec![false; self.police_cars.len()];
        if stars > 0 {
            for &(idx, _) in dist_order.iter().take(chase_quota) {
                chasing_mask[idx] = true;
            }
        }

        for (i, pc) in self.police_cars.iter_mut().enumerate() {
            let dx = px - pc.x;
            let dz = pz - pc.z;
            let dist = dx.hypot(dz);

            if chasing_mask[i] {
                pc.siren_on = true;
                closest = closest.min(dist);

                // Wrap very distant pursuing PCR onto road belt near player so chase stays intense
                if dist > 260.0 {
                    let angle = (i as f32) * 1.9 + self.signal_timer * 0.25;
                    pc.x = px + angle.cos() * 88.0;
                    pc.z = pz + angle.sin() * 88.0;
                }

                let desired_yaw = (-dx).atan2(-dz);
                let mut diff = desired_yaw - pc.yaw;
                while diff > std::f32::consts::PI {
                    diff -= std::f32::consts::TAU;
                }
                while diff < -std::f32::consts::PI {
                    diff += std::f32::consts::TAU;
                }
                pc.yaw += diff * (1.0 - (-3.8 * dt).exp());

                let chase_speed = 13.0 + stars as f32 * 2.5;
                let target_spd = if dist < 4.5 {
                    pc.braking = true;
                    0.0
                } else {
                    pc.braking = false;
                    chase_speed
                };
                pc.speed += (target_spd - pc.speed) * (1.0 - (-3.5 * dt).exp());
                pc.x += -pc.yaw.sin() * pc.speed * dt;
                pc.z += -pc.yaw.cos() * pc.speed * dt;
            } else {
                pc.siren_on = false;
                pc.braking = false;
                let patrol_spd = 8.5;
                pc.speed += (patrol_spd - pc.speed) * (1.0 - (-2.5 * dt).exp());
                if pc.patrol_axis_x {
                    pc.x += pc.patrol_dir * pc.speed * dt;
                    pc.z += (pc.lane_coord - pc.z) * (1.0 - (-2.0 * dt).exp());
                    pc.yaw = if pc.patrol_dir > 0.0 {
                        -std::f32::consts::FRAC_PI_2
                    } else {
                        std::f32::consts::FRAC_PI_2
                    };
                    if pc.x - px > 280.0 { pc.x -= 540.0; }
                    if pc.x - px < -280.0 { pc.x += 540.0; }
                } else {
                    pc.z += pc.patrol_dir * pc.speed * dt;
                    pc.x += (pc.lane_coord - pc.x) * (1.0 - (-2.0 * dt).exp());
                    pc.yaw = if pc.patrol_dir > 0.0 { std::f32::consts::PI } else { 0.0 };
                    if pc.z - pz > 280.0 { pc.z -= 540.0; }
                    if pc.z - pz < -280.0 { pc.z += 540.0; }
                }
            }
        }
        closest
    }

    fn step_police_officers(&mut self, dt: f32) -> f32 {
        let px = self.px;
        let pz = self.pz;
        let stars = self.wanted_stars;
        let mut closest = f32::MAX;

        for (i, off) in self.police_officers.iter_mut().enumerate() {
            let dx = px - off.x;
            let dz = pz - off.z;
            let dist = dx.hypot(dz);

            if stars > 0 && dist < 110.0 {
                off.chasing = true;
                closest = closest.min(dist);

                let desired_yaw = (-dx).atan2(-dz);
                let mut diff = desired_yaw - off.yaw;
                while diff > std::f32::consts::PI {
                    diff -= std::f32::consts::TAU;
                }
                while diff < -std::f32::consts::PI {
                    diff += std::f32::consts::TAU;
                }
                off.yaw += diff * (1.0 - (-7.5 * dt).exp());

                let spd = (3.8 + stars as f32 * 0.72).min(7.6);
                if dist > 2.4 {
                    off.x += -off.yaw.sin() * spd * dt;
                    off.z += -off.yaw.cos() * spd * dt;
                    off.phase += dt * spd * 2.3;
                }
            } else {
                off.chasing = false;
                // Gentle patrol pacing near their assigned post
                let patrol_offset = ((self.signal_timer * 0.35 + i as f32 * 1.4).sin()) * 3.2;
                let tx = off.home_x + patrol_offset;
                let tz = off.home_z;
                let hdx = tx - off.x;
                let hdz = tz - off.z;
                let hd = hdx.hypot(hdz);
                if hd > 0.35 {
                    let spd = 1.15;
                    off.x += (hdx / hd) * spd * dt;
                    off.z += (hdz / hd) * spd * dt;
                    off.yaw = (-hdx).atan2(-hdz);
                    off.phase += dt * spd * 3.2;
                }
            }
        }
        closest
    }

    /// Flat player snapshot: `[x, y, z, yaw, speed, anim_phase, grounded(0/1), in_vehicle_idx(-1 or i), nearest_veh_dist]`.
    pub fn player_state(&self) -> Vec<f32> {
        vec![
            self.px,
            self.py,
            self.pz,
            self.p_yaw,
            self.p_speed,
            self.p_anim_phase,
            if self.p_grounded { 1.0 } else { 0.0 },
            self.active_vehicle.map(|i| i as f32).unwrap_or(-1.0),
            self.nearest_vehicle_dist(),
        ]
    }

    /// Flat vehicle array (stride 11): `[kind, x, y, z, yaw, speed, steer, wheel_spin, susp_pitch, susp_roll, braking]`.
    pub fn vehicles_state(&self) -> Vec<f32> {
        let mut out = Vec::with_capacity(self.vehicles.len() * 11);
        for v in &self.vehicles {
            out.extend_from_slice(&[
                v.kind as u8 as f32,
                v.x,
                v.y,
                v.z,
                v.yaw,
                v.speed,
                v.steer_angle,
                v.wheel_spin,
                v.susp_pitch,
                v.susp_roll,
                if v.braking { 1.0 } else { 0.0 },
            ]);
        }
        out
    }

    /// Flat AI traffic array (stride 6): `[x, y, z, yaw, color_id, braking]`.
    pub fn ai_cars_state(&self) -> Vec<f32> {
        let mut out = Vec::with_capacity(self.ai_cars.len() * 6);
        for c in &self.ai_cars {
            out.extend_from_slice(&[c.x, 0.0, c.z, c.yaw, c.color_id, if c.braking { 1.0 } else { 0.0 }]);
        }
        out
    }

    /// Flat pedestrian array (stride 6): `[x, y, z, yaw, phase, seed_id]`.
    pub fn pedestrians_state(&self) -> Vec<f32> {
        let mut out = Vec::with_capacity(self.pedestrians.len() * 6);
        for p in &self.pedestrians {
            out.extend_from_slice(&[p.x, 0.08, p.z, p.yaw, p.phase, p.seed_id]);
        }
        out
    }

    /// Flat Delhi Police PCR patrol car array (stride 6): `[x, y, z, yaw, siren_on, braking]`.
    pub fn police_cars_state(&self) -> Vec<f32> {
        let mut out = Vec::with_capacity(self.police_cars.len() * 6);
        for c in &self.police_cars {
            out.extend_from_slice(&[
                c.x,
                0.0,
                c.z,
                c.yaw,
                if c.siren_on { 1.0 } else { 0.0 },
                if c.braking { 1.0 } else { 0.0 },
            ]);
        }
        out
    }

    /// Flat Delhi Police officer array (stride 7): `[x, y, z, yaw, phase, officer_id, chasing]`.
    pub fn police_officers_state(&self) -> Vec<f32> {
        let mut out = Vec::with_capacity(self.police_officers.len() * 7);
        for o in &self.police_officers {
            out.extend_from_slice(&[
                o.x,
                0.08,
                o.z,
                o.yaw,
                o.phase,
                o.officer_id,
                if o.chasing { 1.0 } else { 0.0 },
            ]);
        }
        out
    }

    /// Flat GTA Wanted state: `[stars, heat, cooldown, busted_flash, last_fine, active_pursuers]`.
    pub fn wanted_state(&self) -> Vec<f32> {
        let active_pursuers = self.police_cars.iter().filter(|c| c.siren_on).count()
            + self.police_officers.iter().filter(|o| o.chasing).count();
        vec![
            self.wanted_stars as f32,
            self.wanted_heat,
            self.wanted_cooldown,
            self.busted_flash,
            self.last_fine as f32,
            active_pursuers as f32,
        ]
    }

    /// Teleport player (or active vehicle) to a landmark zone.
    pub fn teleport(&mut self, x: f32, z: f32) {
        if let Some(vi) = self.active_vehicle {
            let v = &mut self.vehicles[vi];
            let s = v.kind.specs();
            v.x = x;
            v.z = z;
            v.y = GROUND_Y;
            v.speed = 0.0;
            if let Some(rb) = self.rigid_bodies.get_mut(v.body) {
                rb.set_translation(vector![x, GROUND_Y + s.hy, z], true);
                rb.set_linvel(vector![0.0, 0.0, 0.0], true);
            }
        }
        self.px = x;
        self.py = GROUND_Y;
        self.pz = z;
        self.p_vy = 0.0;
        self.p_speed = 0.0;
        if let Some(pb) = self.rigid_bodies.get_mut(self.player_body) {
            pb.set_translation(vector![x, GROUND_Y + 0.96, z], true);
        }
    }

    /// Active mission snapshot.
    pub fn current_mission(&self) -> MissionPoint {
        MISSIONS[self.mission_idx]
    }
}

impl Default for GameSimulation {
    fn default() -> Self {
        Self::new()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn unique_pedestrian_and_police_seeds_and_strides() {
        let sim = GameSimulation::new();
        let peds = sim.pedestrians_state();
        assert_eq!(peds.len(), 28 * 6);
        let mut seen = std::collections::HashSet::new();
        for chunk in peds.chunks_exact(6) {
            assert!(seen.insert(chunk[5] as i32));
        }

        let pcrs = sim.police_cars_state();
        assert_eq!(pcrs.len(), 6 * 6);
        let officers = sim.police_officers_state();
        assert_eq!(officers.len(), 8 * 7);
        assert_eq!(sim.wanted_state().len(), 6);
    }

    #[test]
    fn wanted_escalation_triggers_police_pursuit_and_bust() {
        let mut sim = GameSimulation::new();
        // Place a pedestrian directly in front of player and hit at speed
        sim.pedestrians[0].x = sim.px;
        sim.pedestrians[0].z = sim.pz - 1.0;
        sim.p_speed = 8.0;
        sim.check_wanted_collisions(0.0, -8.0);
        assert!(sim.wanted_stars >= 1);
        assert!(sim.pedestrians[0].knock_timer > 0.0);

        // Step physics and verify at least one PCR activates sirens
        sim.step(0.05, 0.0, 0.0, 0.0, false, false);
        assert!(sim.police_cars.iter().any(|c| c.siren_on));

        // Verify bust deducts fine and clears stars when pinned
        sim.p_speed = 0.0;
        let cash_before = sim.cash;
        for _ in 0..55 {
            sim.update_wanted_and_bust(0.05, 2.0);
        }
        assert_eq!(sim.wanted_stars, 0);
        assert!(sim.busted_flash > 0.0);
        assert!(sim.cash < cash_before);
    }
}
