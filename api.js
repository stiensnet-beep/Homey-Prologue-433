'use strict';

/*
 * Optional input from rtl_433 (an RTL-SDR stick on a NAS, Raspberry Pi, ...),
 * for sensors that Homey's own radio cannot hear. POST one rtl_433 JSON event,
 * or an array of them, to /api/app/com.stiensnet.prologue433/reading.
 * See docs/RTL_433_BRIDGE.md.
 */

const MAX_EVENTS = 100;

/** Number(value) for numbers and numeric strings; NaN for anything else (missing, null, '', true). */
function toNumber(value) {
  if (typeof value === 'number') return value;
  if (typeof value === 'string' && value.trim() !== '') return Number(value);
  return NaN;
}

function toReading(event) {
  if (!event || typeof event !== 'object' || typeof event.model !== 'string' || !event.model.startsWith('Prologue')) return null;
  const id = toNumber(event.id);
  const channel = toNumber(event.channel);
  const temperature = toNumber(event.temperature_C);
  // rtl_433 leaves humidity out for temperature-only sensors.
  const humidity = event.humidity === undefined ? null : toNumber(event.humidity);
  if (!Number.isInteger(id) || id < 0 || id > 255) return null;
  if (![1, 2, 3, 4].includes(channel)) return null;
  if (!Number.isFinite(temperature) || temperature < -50 || temperature > 70) return null;
  if (humidity !== null && !(humidity >= 0 && humidity <= 100)) return null;
  return {
    id,
    channel,
    temperature,
    humidity,
    // A missing battery_ok counts as "ok", a missing button as "not pressed".
    batteryOk: event.battery_ok === undefined || toNumber(event.battery_ok) === 1,
    button: toNumber(event.button) === 1,
  };
}

module.exports = {
  async postReading({ homey, body }) {
    const events = Array.isArray(body) ? body : [body];
    let accepted = 0;
    for (const event of events.slice(0, MAX_EVENTS)) {
      const reading = toReading(event);
      if (!reading) continue;
      homey.app.receiver.inject(reading);
      accepted++;
    }
    return { accepted, ignored: events.length - accepted };
  },
};
