import * as THREE from "three";

/**
 * Shared low-angle golden-hour sun direction (normalized).
 */
export const GOLDEN_HOUR_SUN_DIR = new THREE.Vector3(-0.78, 0.24, -0.58).normalize();

/**
 * Golden-hour horizon haze color used consistently by Sky Dome and FogExp2.
 */
export const HORIZON_HAZE_HEX = 0xdca97e;

/**
 * Atmospheric Rayleigh + Mie scattering golden-hour sky dome shader.
 */
export function createGoldenHourSkyMaterial(
  sunDirection: THREE.Vector3
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {
      uSunDir: { value: sunDirection.clone().normalize() },
      uZenithColor: { value: new THREE.Color(0x1f3c68) },
      uMidSkyColor: { value: new THREE.Color(0x557da8) },
      uHorizonColor: { value: new THREE.Color(0xe6ad7c) },
      uSunTint: { value: new THREE.Color(0xffd7a1) },
      uGroundColor: { value: new THREE.Color(0x4b423b) },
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
      varying vec3 vWorldDir;

      void main() {
        vec3 dir = normalize(vWorldDir);
        float h = dir.y;
        float sunDot = max(dot(dir, normalize(uSunDir)), 0.0);

        // Rayleigh atmospheric sky gradient
        vec3 sky;
        if (h >= 0.0) {
          float bandLow = smoothstep(0.0, 0.16, h);
          float bandHigh = smoothstep(0.14, 0.78, h);
          sky = mix(uHorizonColor, uMidSkyColor, bandLow);
          sky = mix(sky, uZenithColor, bandHigh);

          // Warm golden-hour horizon band facing the sun
          float antiSunWarm = pow(sunDot, 2.2) * exp(-h * 5.2);
          sky += uSunTint * antiSunWarm * 0.42;
        } else {
          sky = mix(uHorizonColor, uGroundColor, smoothstep(0.0, -0.35, h));
        }

        // Mie forward scattering halo + crisp solar disc
        float mieHalo = pow(sunDot, 14.0) * 0.24 + pow(sunDot, 72.0) * 0.42;
        float sunDisc = smoothstep(0.9989, 0.9996, sunDot) * 1.9;
        float aboveHorizon = smoothstep(-0.04, 0.05, h);
        sky += uSunTint * (mieHalo + sunDisc) * aboveHorizon;

        // Subtle horizon airglow softness
        float airglow = exp(-abs(h) * 14.0) * 0.14;
        sky += vec3(0.98, 0.72, 0.48) * airglow;

        gl_FragColor = vec4(sky, 1.0);
      }
    `,
  });
}

/**
 * Lightweight additive depth-faded volumetric light cone shader for instanced streetlights.
 */
export function createLightConeMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    uniforms: {
      uColor: { value: new THREE.Color(0xffbd6b) },
      uIntensity: { value: 0.36 },
      uFadeDistance: { value: 230.0 },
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
        // vUv.y == 1 at lamp bulb, 0 at ground base
        float verticalFade = smoothstep(0.0, 0.85, vUv.y) * smoothstep(1.0, 0.90, vUv.y);
        // Fresnel edge softening so cone silhouette never looks polygonal
        float rim = abs(dot(normalize(vNormalView), normalize(vViewDir)));
        float edgeFade = pow(rim, 1.65);
        // Smooth distance attenuation for distant chunks & near-camera comfort
        float distFade = (1.0 - smoothstep(uFadeDistance * 0.45, uFadeDistance, vCamDist))
                       * smoothstep(1.5, 6.0, vCamDist);

        float alpha = verticalFade * edgeFade * distFade * uIntensity;
        gl_FragColor = vec4(uColor * alpha, alpha);
      }
    `,
  });
}

/**
 * Lightweight additive atmospheric sun-shaft shader oriented along the golden-hour sun direction.
 */
export function createSunShaftMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    uniforms: {
      uColor: { value: new THREE.Color(0xffd295) },
      uTime: { value: 0.0 },
      uIntensity: { value: 0.068 },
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
 * Custom cinematic color grading ShaderPass executed in linear HDR space right before OutputPass.
 * Applies filmic contrast, warm golden highlights, cool slate shadows, saturation balance, and vignette.
 */
export const CinematicColorGradeShader = {
  uniforms: {
    tDiffuse: { value: null },
    uContrast: { value: 1.09 },
    uSaturation: { value: 1.12 },
    uWarmHighlights: { value: new THREE.Vector3(1.06, 1.01, 0.92) },
    uCoolShadows: { value: new THREE.Vector3(0.92, 0.96, 1.07) },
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

      // Luminance for split-toning & saturation
      float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
      float shadowMask = 1.0 - smoothstep(0.04, 0.45, luma);
      float highlightMask = smoothstep(0.32, 1.15, luma);

      // Split-tone: cool shadows, golden-hour warm highlights
      col *= mix(vec3(1.0), uCoolShadows, shadowMask * 0.55);
      col *= mix(vec3(1.0), uWarmHighlights, highlightMask * 0.48);

      // Subtle saturation boost preserving bright HDR emissives
      col = mix(vec3(luma), col, uSaturation);
      col = max(col, vec3(0.0));

      // Gentle filmic contrast pivot around mid-grey (0.18 linear)
      col = pow(col / 0.18, vec3(uContrast)) * 0.18;

      // Subtle optical lens vignette
      vec2 centered = (vUv - 0.5) * vec2(1.18, 1.0);
      float vig = 1.0 - smoothstep(0.46, 0.96, length(centered)) * uVignetteStrength;
      col *= vig;

      gl_FragColor = vec4(col, texel.a);
    }
  `,
};
