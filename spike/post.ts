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
  __floodtraceAoPass?: AoPassHandle;
}

export function createPost(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  camera: THREE.Camera,
  enableAoByDefault = false,
): EffectComposer {
  const size = renderer.getDrawingBufferSize(new THREE.Vector2());
  const composer = new EffectComposer(renderer, { frameBufferType: THREE.HalfFloatType }) as TunableComposer;
  composer.addPass(new RenderPass(scene, camera));

  const aoPass = new N8AOPostPass(scene, camera, size.x, size.y) as AoPassHandle;
  aoPass.configuration.aoRadius = aoRadiusForDistance(camera.position.length());
  aoPass.configuration.distanceFalloff = 1.0;
  aoPass.configuration.intensity = 2.2;
  // Use Low quality mode to keep GPU load light; disabled by default unless toggled on in HUD.
  aoPass.setQualityMode('Low');
  aoPass.enabled = enableAoByDefault;
  composer.addPass(aoPass as never);
  composer.__floodtraceAoPass = aoPass;

  composer.addPass(
    new EffectPass(
      camera,
      new ToneMappingEffect({ mode: ToneMappingMode.AGX }),
      new BrightnessContrastEffect({ contrast: 0.04 }),
      new HueSaturationEffect({ saturation: 0.06 }),
      new VignetteEffect({ darkness: 0.22, offset: 0.35 }),
      new SMAAEffect(),
    ),
  );
  return composer;
}

/** Keep the AO footprint tied to the active hero distance as MapControls moves. */
export function setPostDistance(composer: EffectComposer, distanceM: number): void {
  const aoPass = (composer as TunableComposer).__floodtraceAoPass;
  if (aoPass && aoPass.enabled) aoPass.configuration.aoRadius = aoRadiusForDistance(distanceM);
}

/** Toggle screen-space AO dynamically so the user can trade fidelity vs. GPU load. */
export function setPostAoEnabled(composer: EffectComposer, enabled: boolean): void {
  const aoPass = (composer as TunableComposer).__floodtraceAoPass;
  if (aoPass) aoPass.enabled = enabled;
}
