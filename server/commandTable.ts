/**
 * Every command definition the server knows: importing each slice's contracts.ts fills the command
 * registry (network modes and payload validators of core/bus/commands.ts). A test checks that every
 * slice is listed (tests/integration/server-validators.test.ts).
 */
import '../src/core/sim/contracts';
import '../src/features/arcologies/contracts';
import '../src/features/budget/contracts';
import '../src/features/bulldozer/contracts';
import '../src/features/crime/contracts';
import '../src/features/demand/contracts';
import '../src/features/demo-city/contracts';
import '../src/features/disasters/contracts';
import '../src/features/graphs/contracts';
import '../src/features/industry/contracts';
import '../src/features/land-value/contracts';
import '../src/features/multiplayer/contracts';
import '../src/features/neighbors/contracts';
import '../src/features/newspaper/contracts';
import '../src/features/pollution/contracts';
import '../src/features/population/contracts';
import '../src/features/ports/contracts';
import '../src/features/power/contracts';
import '../src/features/query/contracts';
import '../src/features/recreation/contracts';
import '../src/features/rewards/contracts';
import '../src/features/services/contracts';
import '../src/features/terrain/contracts';
import '../src/features/time-controls/contracts';
import '../src/features/transport/contracts';
import '../src/features/water/contracts';
import '../src/features/zoning/contracts';

/** Slices whose contracts this table imports (for the completeness test). */
export const COMMAND_TABLE_SLICES: readonly string[] = [
  'arcologies',
  'budget',
  'bulldozer',
  'crime',
  'demand',
  'demo-city',
  'disasters',
  'graphs',
  'industry',
  'land-value',
  'multiplayer',
  'neighbors',
  'newspaper',
  'pollution',
  'population',
  'ports',
  'power',
  'query',
  'recreation',
  'rewards',
  'services',
  'terrain',
  'time-controls',
  'transport',
  'water',
  'zoning',
];
