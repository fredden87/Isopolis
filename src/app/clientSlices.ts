/** Client composition root: every slice's client part. */
import type { ClientCore } from '@core/client';
import { registerClient as terrain } from '@features/terrain/client';
import { registerClient as bulldozer } from '@features/bulldozer/client';
import { registerClient as transport } from '@features/transport/client';
import { registerClient as power } from '@features/power/client';
import { registerClient as water } from '@features/water/client';
import { registerClient as zoning } from '@features/zoning/client';
import { registerClient as demand } from '@features/demand/client';
import { registerClient as landValue } from '@features/land-value/client';
import { registerClient as pollution } from '@features/pollution/client';
import { registerClient as crime } from '@features/crime/client';
import { registerClient as services } from '@features/services/client';
import { registerClient as recreation } from '@features/recreation/client';
import { registerClient as population } from '@features/population/client';
import { registerClient as industry } from '@features/industry/client';
import { registerClient as budget } from '@features/budget/client';
import { registerClient as neighbors } from '@features/neighbors/client';
import { registerClient as ports } from '@features/ports/client';
import { registerClient as disasters } from '@features/disasters/client';
import { registerClient as arcologies } from '@features/arcologies/client';
import { registerClient as rewards } from '@features/rewards/client';
import { registerClient as newspaper } from '@features/newspaper/client';
import { registerClient as graphs } from '@features/graphs/client';
import { registerClient as query } from '@features/query/client';
import { registerClient as timeControls } from '@features/time-controls/client';
import { registerClient as demoCity } from '@features/demo-city/client';

export const CLIENT_SLICES: ReadonlyArray<(client: ClientCore) => void> = [
  terrain,
  bulldozer,
  transport,
  power,
  water,
  zoning,
  demand,
  landValue,
  pollution,
  crime,
  services,
  recreation,
  population,
  industry,
  budget,
  neighbors,
  ports,
  disasters,
  arcologies,
  rewards,
  newspaper,
  graphs,
  query,
  timeControls,
  demoCity,
];
