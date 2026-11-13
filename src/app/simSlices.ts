/**
 * Simulation composition root: every slice's sim part, in dependency order.
 * Adding a feature = adding a folder plus one line here and one in clientSlices.ts.
 */
import type { SimRegistrar } from '@core/worker';
import { registerSim as terrain } from '@features/terrain/sim/register';
import { registerSim as bulldozer } from '@features/bulldozer/sim/register';
import { registerSim as transport } from '@features/transport/sim/register';
import { registerSim as power } from '@features/power/sim/register';
import { registerSim as water } from '@features/water/sim/register';
import { registerSim as zoning } from '@features/zoning/sim/register';
import { registerSim as demand } from '@features/demand/sim/register';
import { registerSim as landValue } from '@features/land-value/sim/register';
import { registerSim as pollution } from '@features/pollution/sim/register';
import { registerSim as crime } from '@features/crime/sim/register';
import { registerSim as services } from '@features/services/sim/register';
import { registerSim as recreation } from '@features/recreation/sim/register';
import { registerSim as population } from '@features/population/sim/register';
import { registerSim as industry } from '@features/industry/sim/register';
import { registerSim as budget } from '@features/budget/sim/register';
import { registerSim as neighbors } from '@features/neighbors/sim/register';
import { registerSim as ports } from '@features/ports/sim/register';
import { registerSim as disasters } from '@features/disasters/sim/register';
import { registerSim as arcologies } from '@features/arcologies/sim/register';
import { registerSim as rewards } from '@features/rewards/sim/register';
import { registerSim as newspaper } from '@features/newspaper/sim/register';
import { registerSim as graphs } from '@features/graphs/sim/register';
import { registerSim as query } from '@features/query/sim/register';
import { registerSim as timeControls } from '@features/time-controls/sim/register';
import { registerSim as demoCity } from '@features/demo-city/sim/register';

export const SIM_SLICES: readonly SimRegistrar[] = [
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
