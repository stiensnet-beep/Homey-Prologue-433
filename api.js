'use strict';

/*
 * Optional input from rtl_433 (an RTL-SDR stick on a NAS, Raspberry Pi, ...),
 * for sensors that Homey's own radio cannot hear. POST one rtl_433 JSON event,
 * or an array of them, to /api/app/com.stiensnet.prologue433/reading.
 * See docs/RTL_433_BRIDGE.md.
 */

function toReading(event) {
  if (!event || typeof event.model !== 'string' || !event.model.startsWith('Prologue')) return null;
  const reading = {
    id: Number(event.id),
    channel: Number(event.channel),
    batteryOk: Number(event.battery_ok) === 1,
    button: Number(event.button) === 1,
    temperature: Number(event.temperature_C),
    humidity: event.humidity === undefined ? null : Number(event.humidity),
  };
  if (!Number.isInteger(reading.id) || ![1, 2, 3, 4].includes(reading.channel)) return null;
  if (!Number.isFinite(reading.temperature) || reading.temperature < -50 || reading.temperature > 70) return null;
  if (reading.humidity !== null && !(reading.humidity >= 0 && reading.humidity <= 100)) return null;
  return reading;
}

module.exports = {
  async postReading({ homey, body }) {
    const events = Array.isArray(body) ? body : [body];
    let accepted = 0;
    for (const event of events) {
      const reading = toReading(event);
      if (!reading) continue;
      homey.app.receiver.inject(reading);
      accepted++;
    }
    return { accepted, ignored: events.length - accepted };
  },
};
