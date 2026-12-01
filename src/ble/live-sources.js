//
// Where power, cadence and speed come from when the device picked for them
// isn't there (rider, Dec 1, 2026: the pedals didn't connect, so the ride
// had no power and no cadence and wouldn't start, though the trainer was
// sending both). Settings picks a source per reading (models.js sources);
// while that device isn't connected, the trainer's reading stands in, and
// the moment it connects it takes over again. Heart rate and the rest have
// no stand-in: only their own device measures them.
//

import { xf } from '../functions.js';

const STAND_IN = 'ble:controllable';
const COVERED = new Set(['power', 'cadence', 'speed']);
const DEVICES = ['ble:controllable', 'ble:powerMeter', 'ble:speedCadenceSensor', 'ble:heartRateMonitor'];

export function LiveSources() {
    const connected = new Set();
    for(const id of DEVICES) {
        xf.sub(`${id}:connected`, () => connected.add(id));
        xf.sub(`${id}:disconnected`, () => connected.delete(id));
    }
    return {
        connected,
        // whether a reading of `path` from `identifier` is the one to use,
        // given the source `chosen` for it in Settings
        takes(path, identifier, chosen) {
            if(chosen === identifier) return true;
            if(!COVERED.has(path) || identifier !== STAND_IN) return false;
            return !chosen || !connected.has(chosen);
        },
    };
}

export const liveSources = LiveSources();
