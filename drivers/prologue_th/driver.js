'use strict';

const Homey = require('homey');

// Sensors send every 30-60 s, so listening for 70 s catches every sensor once.
const PAIR_LISTEN_MS = 70 * 1000;
// Readings from before the pairing session still count, if they are recent.
const PAIR_RECENT_MS = 10 * 60 * 1000;
const CHANNELS = [1, 2, 3, 4];
// A new sensor ID is only taken over when it was heard in this many bursts ...
const FOLLOW_MIN_BURSTS = 2;
// ... and recently.
const FOLLOW_RECENT_MS = 10 * 60 * 1000;

module.exports = class PrologueDriver extends Homey.Driver {

  async onInit() {
    this.pairSessions = 0;
    this.log('Prologue driver started');
  }

  /** True when another paired device already listens to this sensor. */
  isIdClaimed(channel, id, except = null) {
    return this.getDevices().some((device) => device !== except
      && device.sensorId === id
      && Number(device.getSetting('channel')) === channel);
  }

  /**
   * May `device` take over the sensor of this (confirmed) reading? Only when
   * there is no doubt:
   * - `device` is waiting for a sensor (see PrologueDevice.isWaitingForSensor);
   * - no pairing session is open (the user may be pairing this very sensor);
   * - exactly one unpaired sensor on the channel appeared after the device's
   *   own sensor went silent, was heard recently and in at least two bursts,
   *   and it is the sensor of this reading;
   * - every other device on the channel heard its own sensor after the new
   *   one appeared, so the new sensor cannot be theirs. A device that hears
   *   nothing (dead sensor, or one added by channel that never learned a
   *   sensor) therefore blocks following on its channel.
   * In every other case nothing is taken over; the device's "unavailable"
   * message names the new sensors, so the user can enter the right ID.
   */
  mayFollow(device, reading) {
    if (this.pairSessions > 0 || !device.isWaitingForSensor()) return false;
    const { channel } = reading;
    const onChannel = this.getDevices().filter((d) => Number(d.getSetting('channel')) === channel);
    const since = device.followSince();
    const candidates = this.homey.app.receiver.recentSensors(Date.now() - FOLLOW_RECENT_MS)
      .filter((sensor) => sensor.channel === channel
        && sensor.firstSeen > since
        && !onChannel.some((d) => d.sensorId === sensor.id));
    device.noteNewSensors(candidates.map((sensor) => sensor.id));

    if (candidates.length !== 1) {
      if (candidates.length > 1) {
        device.logOnce(`Several new sensors on channel ${channel} (IDs ${candidates.map((s) => s.id).join(', ')}): `
          + 'not following any of them');
      }
      return false;
    }
    const [candidate] = candidates;
    if (candidate.id !== reading.id || candidate.bursts < FOLLOW_MIN_BURSTS) return false;
    const silent = onChannel.filter((d) => d !== device && !d.heardSince(candidate.firstSeen));
    if (silent.length) {
      device.logOnce(`New sensor ${candidate.id} on channel ${channel} could also belong to `
        + `${silent.map((d) => d.getName()).join(', ')}: not following it`);
      return false;
    }
    return true;
  }

  async onPair(session) {
    const { receiver } = this.homey.app;
    await receiver.acquire();
    this.pairSessions++;

    const listeners = new Set();
    let released = false;
    session.setHandler('disconnect', async () => {
      for (const listener of listeners) receiver.removeListener('reading', listener);
      listeners.clear();
      if (released) return;
      released = true;
      this.pairSessions--;
      await receiver.release();
    });

    session.setHandler('list_devices', async () => {
      const found = new Map();
      const add = (reading) => {
        if (!reading.confirmed) return false;
        const key = `${reading.channel}:${reading.id}`;
        if (found.has(key) || this.isIdClaimed(reading.channel, reading.id)) return false;
        found.set(key, this._deviceFromReading(reading));
        return true;
      };

      for (const sensor of receiver.recentSensors(Date.now() - PAIR_RECENT_MS)) add(sensor.reading);
      if (found.size) session.emit('list_devices', [...found.values()]).catch(this.error);

      const listener = (reading) => {
        if (add(reading)) session.emit('list_devices', [...found.values()]).catch(this.error);
      };
      listeners.add(listener);
      receiver.on('reading', listener);
      try {
        await new Promise((resolve) => this.homey.setTimeout(resolve, PAIR_LISTEN_MS));
      } finally {
        receiver.removeListener('reading', listener);
        listeners.delete(listener);
      }

      // A sensor that is not sending yet (no batteries, out of range) can be
      // added by channel; it learns the ID of the new sensor on that channel.
      const manual = CHANNELS.map((channel) => this._manualDevice(channel));
      return [...found.values(), ...manual];
    });
  }

  _deviceFromReading(reading) {
    return {
      name: this.homey.__('pair.name', { channel: reading.channel, id: reading.id }),
      data: { id: `ch${reading.channel}-id${reading.id}-${Date.now()}` },
      settings: {
        channel: String(reading.channel),
        sensor_id: reading.id,
      },
    };
  }

  _manualDevice(channel) {
    return {
      name: this.homey.__('pair.manual', { channel }),
      data: { id: `ch${channel}-manual-${Date.now()}` },
      settings: { channel: String(channel), sensor_id: -1 },
    };
  }

};
