import * as THREE from "three";

export type TimeMode = "golden" | "noon" | "night" | "cycle";

export interface AtmosphereState {
  sunDir: THREE.Vector3;
  zenithColor: THREE.Color;
  midSkyColor: THREE.Color;
  horizonColor: THREE.Color;
  sunTint: THREE.Color;
  groundColor: THREE.Color;
  fogColor: THREE.Color;
  fogDensity: number;
  sunColor: THREE.Color;
  sunIntensity: number;
  hemiSky: THREE.Color;
  hemiGround: THREE.Color;
  hemiIntensity: number;
  fillColor: THREE.Color;
  fillIntensity: number;
  coneIntensity: number;
  shaftIntensity: number;
  windowEmissive: number;
  neonEmissive: number;
  lampEmissive: number;
  exposure: number;
  gradeContrast: number;
  gradeSaturation: number;
  warmHighlights: THREE.Vector3;
  coolShadows: THREE.Vector3;
  vignette: number;
  nightFactor: number;
}

export const GOLDEN_HOUR_SUN_DIR = new THREE.Vector3(-0.78, 0.22, -0.58).normalize();
export const HORIZON_HAZE_HEX = 0xff9e5e;

const PRESETS = {
  noon: {
    elevation: 1.05,
    azimuth: -0.95,
    zenith: 0x3a73b8,
    mid: 0x80afd8,
    horizon: 0xdccbb8, // hazy Delhi midday sky
    sunTint: 0xfff5dc,
    ground: 0x736c62,
    fog: 0xd8c9b8,
    fogDensity: 0.0022,
    sunCol: 0xfff2d6,
    sunInt: 2.85,
    hemiSky: 0x9ac3eb,
    hemiGround: 0x8c7b67,
    hemiInt: 0.92,
    fillCol: 0x9ab8d8,
    fillInt: 0.45,
    coneInt: 0.04,
    shaftInt: 0.02,
    winEm: 0.45,
    neonEm: 1.15,
    lampEm: 1.1,
    exposure: 0.96,
    contrast: 1.07,
    saturation: 1.06,
    warm: [1.04, 1.01, 0.95] as [number, number, number],
    cool: [0.95, 0.98, 1.03] as [number, number, number],
    vignette: 0.20,
  },
  golden: {
    elevation: 0.22,
    azimuth: -2.51,
    zenith: 0x1b335c,
    mid: 0x6b5670,
    horizon: 0xff9e5e, // iconic GTA: SA warm smoggy sunset haze!
    sunTint: 0xffbe6b,
    ground: 0x45352c,
    fog: 0xff9e5e,
    fogDensity: 0.0034,
    sunCol: 0xffa652,
    sunInt: 2.95,
    hemiSky: 0x8a7fa6,
    hemiGround: 0x7c4f31,
    hemiInt: 0.72,
    fillCol: 0x6f84c2,
    fillInt: 0.56,
    coneInt: 0.44,
    shaftInt: 0.085,
    winEm: 2.55,
    neonEm: 2.65,
    lampEm: 3.8,
    exposure: 1.02,
    contrast: 1.14,
    saturation: 1.22,
    warm: [1.14, 1.0, 0.82] as [number, number, number],
    cool: [0.89, 0.92, 1.08] as [number, number, number],
    vignette: 0.30,
  },
  night: {
    elevation: 0.38,
    azimuth: 2.2,
    zenith: 0x070d1b,
    mid: 0x0f1a33,
    horizon: 0x2a1f36, // subtle smoggy Delhi urban skyglow
    sunTint: 0x99b8ff,
    ground: 0x0c0b0e,
    fog: 0x191626,
    fogDensity: 0.0039,
    sunCol: 0x7ea2e8, // crisp moonlight key
    sunInt: 0.58,
    hemiSky: 0x2a3b68,
    hemiGround: 0x3b2316,
    hemiInt: 0.38,
    fillCol: 0x4c3b68,
    fillInt: 0.28,
    coneInt: 0.82, // bold sodium-vapor orange cones!
    shaftInt: 0.0,
    winEm: 3.2,
    neonEm: 3.6,
    lampEm: 4.5,
    exposure: 1.12,
    contrast: 1.16,
    saturation: 1.24,
    warm: [1.16, 0.98, 0.84] as [number, number, number],
    cool: [0.82, 0.92, 1.18] as [number, number, number],
    vignette: 0.38,
  },
};

const _cA = new THREE.Color();
const _cB = new THREE.Color();

function lerpPreset(
  a: typeof PRESETS.noon,
  b: typeof PRESETS.golden,
  t: number,
  out: AtmosphereState,
  nightFactor: number
) {
  const s = Math.max(0, Math.min(1, t));
  const lerpNum = (x: number, y: number) => x + (y - x) * s;
  const lerpCol = (ha: number, hb: number, target: THREE.Color) => {
    _cA.setHex(ha);
    _cB.setHex(hb);
    target.copy(_cA).lerp(_cB, s);
  };

  const elev = lerpNum(a.elevation, b.elevation);
  const az = lerpNum(a.azimuth, b.azimuth);
  out.sunDir.set(Math.cos(elev) * Math.cos(az), Math.sin(elev), Math.cos(elev) * Math.sin(az)).normalize();

  lerpCol(a.zenith, b.zenith, out.zenithColor);
  lerpCol(a.mid, b.mid, out.midSkyColor);
  lerpCol(a.horizon, b.horizon, out.horizonColor);
  lerpCol(a.sunTint, b.sunTint, out.sunTint);
  lerpCol(a.ground, b.ground, out.groundColor);
  lerpCol(a.fog, b.fog, out.fogColor);
  lerpCol(a.sunCol, b.sunCol, out.sunColor);
  lerpCol(a.hemiSky, b.hemiSky, out.hemiSky);
  lerpCol(a.hemiGround, b.hemiGround, out.hemiGround);
  lerpCol(a.fillCol, b.fillCol, out.fillColor);

  out.fogDensity = lerpNum(a.fogDensity, b.fogDensity);
  out.sunIntensity = lerpNum(a.sunInt, b.sunInt);
  out.hemiIntensity = lerpNum(a.hemiInt, b.hemiInt);
  out.fillIntensity = lerpNum(a.fillInt, b.fillInt);
  out.coneIntensity = lerpNum(a.coneInt, b.coneInt);
  out.shaftIntensity = lerpNum(a.shaftInt, b.shaftInt);
  out.windowEmissive = lerpNum(a.winEm, b.winEm);
  out.neonEmissive = lerpNum(a.neonEm, b.neonEm);
  out.lampEmissive = lerpNum(a.lampEm, b.lampEm);
  out.exposure = lerpNum(a.exposure, b.exposure);
  out.gradeContrast = lerpNum(a.contrast, b.contrast);
  out.gradeSaturation = lerpNum(a.saturation, b.saturation);
  out.vignette = lerpNum(a.vignette, b.vignette);
  out.warmHighlights.set(lerpNum(a.warm[0], b.warm[0]), lerpNum(a.warm[1], b.warm[1]), lerpNum(a.warm[2], b.warm[2]));
  out.coolShadows.set(lerpNum(a.cool[0], b.cool[0]), lerpNum(a.cool[1], b.cool[1]), lerpNum(a.cool[2], b.cool[2]));
  out.nightFactor = nightFactor;
}

export function createAtmosphereState(): AtmosphereState {
  return {
    sunDir: GOLDEN_HOUR_SUN_DIR.clone(),
    zenithColor: new THREE.Color(),
    midSkyColor: new THREE.Color(),
    horizonColor: new THREE.Color(),
    sunTint: new THREE.Color(),
    groundColor: new THREE.Color(),
    fogColor: new THREE.Color(),
    fogDensity: 0.0034,
    sunColor: new THREE.Color(),
    sunIntensity: 2.95,
    hemiSky: new THREE.Color(),
    hemiGround: new THREE.Color(),
    hemiIntensity: 0.72,
    fillColor: new THREE.Color(),
    fillIntensity: 0.56,
    coneIntensity: 0.44,
    shaftIntensity: 0.085,
    windowEmissive: 2.55,
    neonEmissive: 2.65,
    lampEmissive: 3.8,
    exposure: 1.02,
    gradeContrast: 1.14,
    gradeSaturation: 1.22,
    warmHighlights: new THREE.Vector3(1.14, 1.0, 0.82),
    coolShadows: new THREE.Vector3(0.89, 0.92, 1.08),
    vignette: 0.3,
    nightFactor: 0.3,
  };
}

/**
 * Evaluate continuous day -> sunset -> night -> dawn cycle (`phase` in [0, 1]).
 */
export function evaluateAtmosphere(phase: number, out: AtmosphereState): void {
  const p = ((phase % 1) + 1) % 1;
  if (p < 0.33) {
    // Noon -> Golden Hour
    const t = p / 0.33;
    lerpPreset(PRESETS.noon, PRESETS.golden, t, out, t * 0.35);
  } else if (p < 0.66) {
    // Golden Hour -> Neon Night
    const t = (p - 0.33) / 0.33;
    lerpPreset(PRESETS.golden, PRESETS.night, t, out, 0.35 + t * 0.65);
  } else {
    // Neon Night -> Noon
    const t = (p - 0.66) / 0.34;
    lerpPreset(PRESETS.night, PRESETS.noon, t, out, 1.0 - t);
  }
}

export function targetPhaseForMode(mode: TimeMode): number {
  switch (mode) {
    case "noon":
      return 0.0;
    case "golden":
      return 0.33;
    case "night":
      return 0.66;
    case "cycle":
      return 0.33;
  }
}

export function createGoldenHourSkyMaterial(sunDirection: THREE.Vector3): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {
      uSunDir: { value: sunDirection.clone().normalize() },
      uZenithColor: { value: new THREE.Color(0x1b335c) },
      uMidSkyColor: { value: new THREE.Color(0x6b5670) },
      uHorizonColor: { value: new THREE.Color(0xff9e5e) },
      uSunTint: { value: new THREE.Color(0xffbe6b) },
      uGroundColor: { value: new THREE.Color(0x45352c) },
      uNightFactor: { value: 0.3 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vWorldDir;
      void main() {
        vec4 worldPos = modelMatrix * vec4(position, 1.0);
        vWorldDir = normalize(position);
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uSunDir;
      uniform vec3 uZenithColor;
      uniform vec3 uMidSkyColor;
      uniform vec3 uHorizonColor;
      uniform vec3 uSunTint;
      uniform vec3 uGroundColor;
      uniform float uNightFactor;
      varying vec3 vWorldDir;

      void main() {
        vec3 dir = normalize(vWorldDir);
        float h = dir.y;
        float sunDot = max(dot(dir, normalize(uSunDir)), 0.0);

        vec3 sky;
        if (h >= 0.0) {
          float bandLow = smoothstep(0.0, 0.16, h);
          float bandHigh = smoothstep(0.14, 0.78, h);
          sky = mix(uHorizonColor, uMidSkyColor, bandLow);
          sky = mix(sky, uZenithColor, bandHigh);

          float antiSunWarm = pow(sunDot, 2.2) * exp(-h * 5.0);
          sky += uSunTint * antiSunWarm * (0.42 * (1.0 - uNightFactor * 0.8));
        } else {
          sky = mix(uHorizonColor, uGroundColor, smoothstep(0.0, -0.35, h));
        }

        float mieHalo = pow(sunDot, 14.0) * 0.24 + pow(sunDot, 72.0) * 0.42;
        float sunDisc = smoothstep(0.9989, 0.9996, sunDot) * 1.9;
        float aboveHorizon = smoothstep(-0.04, 0.05, h);
        sky += uSunTint * (mieHalo + sunDisc) * aboveHorizon * (1.0 - uNightFactor * 0.55);

        // Subtle urban smog glow band at horizon
        float airglow = exp(-abs(h) * 14.0) * (0.14 + 0.08 * (1.0 - uNightFactor));
        sky += uHorizonColor * airglow * 0.5;

        gl_FragColor = vec4(sky, 1.0);
      }
    `,
  });
}

export function createLightConeMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    uniforms: {
      uColor: { value: new THREE.Color(0xff9429) }, // deep sodium-vapor orange
      uIntensity: { value: 0.44 },
      uFadeDistance: { value: 240.0 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vNormalView;
      varying vec3 vViewDir;
      varying float vCamDist;

      void main() {
        vUv = uv;
        vec4 worldPos = vec4(position, 1.0);
        #ifdef USE_INSTANCING
          worldPos = instanceMatrix * worldPos;
        #endif
        worldPos = modelMatrix * worldPos;
        vec4 mvPos = viewMatrix * worldPos;
        vCamDist = -mvPos.z;

        mat3 nMat = mat3(modelMatrix);
        #ifdef USE_INSTANCING
          nMat = nMat * mat3(instanceMatrix);
        #endif
        vec3 worldN = normalize(nMat * normal);
        vNormalView = normalize(mat3(viewMatrix) * worldN);
        vViewDir = normalize(-mvPos.xyz);

        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform float uIntensity;
      uniform float uFadeDistance;

      varying vec2 vUv;
      varying vec3 vNormalView;
      varying vec3 vViewDir;
      varying float vCamDist;

      void main() {
        float verticalFade = smoothstep(0.0, 0.85, vUv.y) * smoothstep(1.0, 0.90, vUv.y);
        float rim = abs(dot(normalize(vNormalView), normalize(vViewDir)));
        float edgeFade = pow(rim, 1.65);
        float distFade = (1.0 - smoothstep(uFadeDistance * 0.45, uFadeDistance, vCamDist))
                       * smoothstep(1.5, 6.0, vCamDist);

        float alpha = verticalFade * edgeFade * distFade * uIntensity;
        gl_FragColor = vec4(uColor * alpha, alpha);
      }
    `,
  });
}

export function createSunShaftMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    uniforms: {
      uColor: { value: new THREE.Color(0xffb566) },
      uTime: { value: 0.0 },
      uIntensity: { value: 0.085 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform float uTime;
      uniform float uIntensity;
      varying vec2 vUv;

      void main() {
        float across = sin(vUv.x * 3.14159265);
        across = pow(max(across, 0.0), 2.2);
        float along = smoothstep(0.0, 0.25, vUv.y) * smoothstep(1.0, 0.45, vUv.y);
        float shimmer = 0.86 + 0.14 * sin(vUv.x * 12.0 + uTime * 0.22);
        float alpha = across * along * shimmer * uIntensity;
        gl_FragColor = vec4(uColor * alpha, alpha);
      }
    `,
  });
}

/**
 * GTA: San Andreas style high-contrast warm-amber cinematic color grading pass.
 */
export const CinematicColorGradeShader = {
  uniforms: {
    tDiffuse: { value: null },
    uContrast: { value: 1.14 },
    uSaturation: { value: 1.22 },
    uWarmHighlights: { value: new THREE.Vector3(1.14, 1.0, 0.82) },
    uCoolShadows: { value: new THREE.Vector3(0.89, 0.92, 1.08) },
    uVignetteStrength: { value: 0.30 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uContrast;
    uniform float uSaturation;
    uniform vec3 uWarmHighlights;
    uniform vec3 uCoolShadows;
    uniform float uVignetteStrength;
    varying vec2 vUv;

    void main() {
      vec4 texel = texture2D(tDiffuse, vUv);
      vec3 col = max(texel.rgb, vec3(0.0));

      float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
      float shadowMask = 1.0 - smoothstep(0.04, 0.45, luma);
      float highlightMask = smoothstep(0.30, 1.10, luma);

      col *= mix(vec3(1.0), uCoolShadows, shadowMask * 0.60);
      col *= mix(vec3(1.0), uWarmHighlights, highlightMask * 0.56);

      col = mix(vec3(luma), col, uSaturation);
      col = max(col, vec3(0.0));
      col = pow(col / 0.18, vec3(uContrast)) * 0.18;

      vec2 centered = (vUv - 0.5) * vec2(1.18, 1.0);
      float vig = 1.0 - smoothstep(0.46, 0.96, length(centered)) * uVignetteStrength;
      col *= vig;

      gl_FragColor = vec4(col, texel.a);
    }
  `,
};
