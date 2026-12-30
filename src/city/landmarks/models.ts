import { GORDON_COLLEGE } from './campus';
import { CITY_HALL } from './city-hall';
import { CONVENTION_CENTER } from './convention-center';
import { HARBOR_POINT, HARBOR_POINT_EAST } from './harbor-point';
import { KALAKLAN } from './kalaklan';
import { KALAKLAN_HEADLAND } from './kalaklan-headland';
import { MARINA } from './marina';
import { MARIKIT_PARK } from './marikit';
import type { LandmarkModel } from './model';
import { HELLSHIPS, INANG, JET } from './monuments';
import { PUBLIC_MARKET } from './markets';
import { MARINA_HOTEL } from './marina-hotel';
import { MARINA_PORT } from './port';
import { SM_CENTRAL } from './sm-central';
import { SM_DOWNTOWN } from './sm-downtown';
import { SPANISH_GATE } from './spanish-gate';
import { ST_COLUMBAN } from './st-columban';
import { ST_JOSEPH } from './st-joseph';
import { RIZAL_TRIANGLE } from './triangle';
import { ULO } from './ulo';

export type LandmarkId =
  | 'ulo-ng-apo' | 'kalaklan-lighthouse' | 'kalaklan-headland' | 'marina-lighthouse' | 'marina-hotel' | 'marina-port' | 'spanish-gate' | 'st-joseph-church' | 'st-columban-church'
  | 'city-hall' | 'sm-central' | 'sm-downtown' | 'harbor-point-west' | 'harbor-point-east' | 'convention-center'
  | 'hellships-memorial' | 'inang-laya' | 'marikit-park-jet' | 'gordon-college' | 'marikit-park' | 'public-market' | 'rizal-triangle';

export const MODELS: Record<LandmarkId, LandmarkModel> = {
  'ulo-ng-apo': ULO,
  'kalaklan-lighthouse': KALAKLAN,
  'kalaklan-headland': KALAKLAN_HEADLAND,
  'marina-lighthouse': MARINA,
  'marina-hotel': MARINA_HOTEL,
  'marina-port': MARINA_PORT,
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
  'gordon-college': GORDON_COLLEGE,
  'marikit-park': MARIKIT_PARK,
  'public-market': PUBLIC_MARKET,
  'rizal-triangle': RIZAL_TRIANGLE,
};
