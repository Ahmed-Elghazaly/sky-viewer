/**
 * The parts of satellite.js this app uses, imported from their own modules.
 *
 * satellite.js's package entry also re-exports an optional multi-threaded
 * WebAssembly propagator. Importing the entry makes the bundler build its
 * Web Workers even though we never call them, so we import the pure
 * JavaScript SGP4 modules directly instead. The package's `exports` map only
 * exposes the entry, hence the explicit paths.
 */
export { twoline2satrec } from '../../node_modules/satellite.js/dist/io.js';
export { propagate } from '../../node_modules/satellite.js/dist/propagation/propagate.js';
export { gstime } from '../../node_modules/satellite.js/dist/propagation/gstime.js';
export { jday } from '../../node_modules/satellite.js/dist/ext.js';
export {
  degreesToRadians,
  eciToEcf,
  ecfToLookAngles,
  eciToGeodetic,
} from '../../node_modules/satellite.js/dist/transforms.js';
export { sunPos } from '../../node_modules/satellite.js/dist/sun.js';
export { shadowFraction } from '../../node_modules/satellite.js/dist/shadow.js';
export { SatRecError } from '../../node_modules/satellite.js/dist/propagation/SatRec.js';
export type { SatRec } from '../../node_modules/satellite.js/dist/propagation/SatRec.js';
export type { EciVec3, GeodeticLocation } from '../../node_modules/satellite.js/dist/common-types.js';
