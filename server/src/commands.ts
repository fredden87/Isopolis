/**
 * The game's command definitions, for their network modes (`commandNet` in
 * src/core/bus/commands.ts). The relay refuses every intent that is not `replicated`, as
 * HostSession does; a mode is known once its `defineCommand` has run, so every slice's
 * contracts file is loaded here (they hold only definitions). `test/commands.test.ts` checks that
 * this list matches the slices in src/features.
 */
import '../../src/core/sim/contracts';
import '../../src/features/arcologies/contracts';
import '../../src/features/budget/contracts';
import '../../src/features/bulldozer/contracts';
import '../../src/features/crime/contracts';
import '../../src/features/demand/contracts';
import '../../src/features/demo-city/contracts';
import '../../src/features/disasters/contracts';
import '../../src/features/graphs/contracts';
import '../../src/features/industry/contracts';
import '../../src/features/land-value/contracts';
import '../../src/features/multiplayer/contracts';
import '../../src/features/neighbors/contracts';
import '../../src/features/newspaper/contracts';
import '../../src/features/pollution/contracts';
import '../../src/features/population/contracts';
import '../../src/features/ports/contracts';
import '../../src/features/power/contracts';
import '../../src/features/query/contracts';
import '../../src/features/recreation/contracts';
import '../../src/features/rewards/contracts';
import '../../src/features/services/contracts';
import '../../src/features/terrain/contracts';
import '../../src/features/time-controls/contracts';
import '../../src/features/transport/contracts';
import '../../src/features/water/contracts';
import '../../src/features/zoning/contracts';

export { commandNet } from '../../src/core/bus/commands';
