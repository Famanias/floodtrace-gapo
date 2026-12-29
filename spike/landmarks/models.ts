import { CITY_HALL } from './city-hall';
import { CONVENTION_CENTER } from './convention-center';
import { HARBOR_POINT, HARBOR_POINT_EAST } from './harbor-point';
import { KALAKLAN } from './kalaklan';
import { MARINA } from './marina';
import type { LandmarkModel } from './model';
import { HELLSHIPS, INANG, JET } from './monuments';
import { SM_CENTRAL } from './sm-central';
import { SM_DOWNTOWN } from './sm-downtown';
import { SPANISH_GATE } from './spanish-gate';
import { ST_COLUMBAN } from './st-columban';
import { ST_JOSEPH } from './st-joseph';
import { ULO } from './ulo';

export type LandmarkId =
  | 'ulo-ng-apo' | 'kalaklan-lighthouse' | 'marina-lighthouse' | 'spanish-gate' | 'st-joseph-church' | 'st-columban-church'
  | 'city-hall' | 'sm-central' | 'sm-downtown' | 'harbor-point-west' | 'harbor-point-east' | 'convention-center'
  | 'hellships-memorial' | 'inang-laya' | 'marikit-park-jet';

export const MODELS: Record<LandmarkId, LandmarkModel> = {
  'ulo-ng-apo': ULO,
  'kalaklan-lighthouse': KALAKLAN,
  'marina-lighthouse': MARINA,
  'spanish-gate': SPANISH_GATE,
  'st-joseph-church': ST_JOSEPH,
  'st-columban-church': ST_COLUMBAN,
  'city-hall': CITY_HALL,
  'sm-central': SM_CENTRAL,
  'sm-downtown': SM_DOWNTOWN,
  'harbor-point-west': HARBOR_POINT,
  'harbor-point-east': HARBOR_POINT_EAST,
  'convention-center': CONVENTION_CENTER,
  'hellships-memorial': HELLSHIPS,
  'inang-laya': INANG,
  'marikit-park-jet': JET,
};
