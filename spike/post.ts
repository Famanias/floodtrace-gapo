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

interface TunableComposer extends EffectComposer {
  __floodtraceAoPass?: {
    configuration: { aoRadius: number };
  };
}

export function createPost(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  camera: THREE.Camera,
): EffectComposer {
  const size = renderer.getDrawingBufferSize(new THREE.Vector2());
  const composer = new EffectComposer(renderer, { frameBufferType: THREE.HalfFloatType }) as TunableComposer;
  composer.addPass(new RenderPass(scene, camera));

  const aoPass = new N8AOPostPass(scene, camera, size.x, size.y) as {
    configuration: {
      aoRadius: number;
      distanceFalloff: number;
      intensity: number;
    };
    setQualityMode: (mode: string) => void;
  };
  aoPass.configuration.aoRadius = aoRadiusForDistance(camera.position.length());
  aoPass.configuration.distanceFalloff = 1;
  aoPass.configuration.intensity = 3;
  aoPass.setQualityMode('Medium');
  composer.addPass(aoPass as never);
  composer.__floodtraceAoPass = aoPass;

  composer.addPass(new EffectPass(
    camera,
    new ToneMappingEffect({ mode: ToneMappingMode.AGX }),
    new BrightnessContrastEffect({ contrast: 0.05 }),
    new HueSaturationEffect({ saturation: -0.12 }),
    new VignetteEffect({ darkness: 0.35, offset: 0.3 }),
    new SMAAEffect(),
  ));
  return composer;
}

/** Keep the AO footprint tied to the active hero distance as MapControls moves. */
export function setPostDistance(composer: EffectComposer, distanceM: number): void {
  const aoPass = (composer as TunableComposer).__floodtraceAoPass;
  if (aoPass) aoPass.configuration.aoRadius = aoRadiusForDistance(distanceM);
}
