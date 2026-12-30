import * as THREE from 'three';
import {
  BrightnessContrastEffect,
  EffectComposer,
  EffectPass,
  HueSaturationEffect,
  RenderPass,
  SMAAEffect,
  ToneMappingEffect,
  ToneMappingMode,
  VignetteEffect,
} from 'postprocessing';
// n8ao@2.0.1 does not publish TypeScript declarations; its runtime API is documented in node_modules/n8ao/README.md.
// @ts-expect-error n8ao has no declaration file.
import { N8AOPostPass } from 'n8ao';
import { aoRadiusForDistance } from './tuning';
import type { CloudShadows } from './clouds/shadows';

interface AoPassHandle {
  enabled: boolean;
  configuration: {
    aoRadius: number;
    distanceFalloff: number;
    intensity: number;
  };
  setQualityMode: (mode: string) => void;
}

interface TunableComposer extends EffectComposer {
  __floodtraceContrast?: BrightnessContrastEffect;
  __floodtraceAoPass?: AoPassHandle;
  __floodtraceCreateAoPass?: () => AoPassHandle;
}

// The AO pass runs directly after the RenderPass and before the EffectPass.
const AO_PASS_INDEX = 1;
const DAY_CONTRAST = 0.16;

export function createPost(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  camera: THREE.Camera,
  enableAoByDefault = false,
  /** Smooth edges with multisampling in the scene pass instead of SMAA's extra passes. */
  multisample = false,
  cloudShadows?: CloudShadows,
): EffectComposer {
  const gl = renderer.getContext();
  if (!gl.getExtension('EXT_color_buffer_float') && !gl.getExtension('EXT_color_buffer_half_float')) {
    throw new Error('this device cannot draw into half-float buffers');
  }
  const composer = new EffectComposer(renderer, {
    frameBufferType: THREE.HalfFloatType,
    multisampling: multisample ? 4 : 0,
  }) as TunableComposer;
  composer.addPass(new RenderPass(scene, camera));

  // The AO pass allocates several screen-sized buffers, so build it only when AO is first switched on.
  composer.__floodtraceCreateAoPass = () => {
    const size = renderer.getDrawingBufferSize(new THREE.Vector2());
    const aoPass = new N8AOPostPass(scene, camera, size.x, size.y) as AoPassHandle;
    aoPass.configuration.aoRadius = aoRadiusForDistance(camera.position.length());
    aoPass.configuration.distanceFalloff = 1.0;
    aoPass.configuration.intensity = 2.2;
    // Use Low quality mode to keep GPU load light.
    aoPass.setQualityMode('Low');
    composer.addPass(aoPass as never, AO_PASS_INDEX);
    return aoPass;
  };

  const contrast = new BrightnessContrastEffect({ contrast: DAY_CONTRAST, brightness: 0.03 });
  composer.__floodtraceContrast = contrast;
  composer.addPass(
    new EffectPass(
      camera,
      // Shade belongs to the light in the scene, so it comes before anything that grades the picture.
      ...(cloudShadows ? [cloudShadows] : []),
      new ToneMappingEffect({ mode: ToneMappingMode.AGX }),
      contrast,
      new HueSaturationEffect({ saturation: 0.18 }),
      new VignetteEffect({ darkness: 0.22, offset: 0.35 }),
      ...(multisample ? [] : [new SMAAEffect()]),
    ),
  );
  if (enableAoByDefault) setPostAoEnabled(composer, true);
  return composer;
}

/** Strong contrast looks lively by day, but at night it would turn every shaded wall black. */
export function setPostNight(composer: EffectComposer, nightFactor: number): void {
  const effect = (composer as TunableComposer).__floodtraceContrast;
  if (effect) effect.contrast = DAY_CONTRAST * (1 - nightFactor);
}

/** Keep the AO footprint tied to the active hero distance as MapControls moves. */
export function setPostDistance(composer: EffectComposer, distanceM: number): void {
  const aoPass = (composer as TunableComposer).__floodtraceAoPass;
  if (aoPass && aoPass.enabled) aoPass.configuration.aoRadius = aoRadiusForDistance(distanceM);
}

/** Toggle screen-space AO dynamically so the user can trade fidelity vs. GPU load. */
export function setPostAoEnabled(composer: EffectComposer, enabled: boolean): void {
  const tunable = composer as TunableComposer;
  if (enabled && !tunable.__floodtraceAoPass) {
    tunable.__floodtraceAoPass = tunable.__floodtraceCreateAoPass?.();
  }
  if (tunable.__floodtraceAoPass) tunable.__floodtraceAoPass.enabled = enabled;
}
