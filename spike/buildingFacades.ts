/** Exterior parts on the walls: window casings, doors, porches, balconies, awnings and shop signs. */
import type { MeshWriter } from './buildingMesh';
import type { BuildingPlan } from './buildingPlan';

/** Large parts are drawn to about 450 m from the camera and cast shadows. Small ones are added within about 180 m. */
export type DetailTier = 'mid' | 'near';

export function addFacade(_out: MeshWriter, _plan: BuildingPlan, _tier: DetailTier): void {}
