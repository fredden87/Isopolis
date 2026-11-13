/** Web Worker entry: the deterministic simulation runs here, off the main thread. */
import { bootWorker } from '@core/worker';
import { SIM_SLICES } from './simSlices';

bootWorker(SIM_SLICES);
