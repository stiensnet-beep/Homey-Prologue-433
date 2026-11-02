'use strict';

const Homey = require('homey');

// Sensors send every 30-60 s, so listening for 70 s catches every sensor once.
const PAIR_LISTEN_MS = 70 * 1000;
// Readings from before the pairing session still count, if they are recent.
const PAIR_RECENT_MS = 10 * 60 * 1000;
const CHANNELS = [1, 2, 3, 4];

module.exports = class PrologueDriver extends Homey.Driver {

  async onInit() {
    this.log('Prologue driver started');
  }

  /** True when another paired device already listens to this sensor. */
  isIdClaimed(channel, id, except = null) {
    return this.getDevices().some((device) => device !== except
      && device.sensorId === id
      && Number(device.getSetting('channel')) === channel);
  }

  async onPair(session) {
    const { receiver } = this.homey.app;
    await receiver.acquire();

    let listener = null;
    session.setHandler('disconnect', async () => {
      if (listener) receiver.removeListener('reading', listener);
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

      const since = Date.now() - PAIR_RECENT_MS;
      for (const reading of receiver.lastReadings.values()) {
        if (reading.receivedAt >= since) add(reading);
      }
      if (found.size) session.emit('list_devices', [...found.values()]).catch(this.error);

      listener = (reading) => {
        if (add(reading)) session.emit('list_devices', [...found.values()]).catch(this.error);
      };
      receiver.on('reading', listener);
      await new Promise((resolve) => this.homey.setTimeout(resolve, PAIR_LISTEN_MS));
      receiver.removeListener('reading', listener);
      listener = null;

      // A sensor that is not sending yet (no batteries, out of range) can be
      // added by channel; it learns the first unused ID heard on that channel.
      const manual = CHANNELS.map((channel) => this._manualDevice(channel));
      return [...found.values(), ...manual];
    });
  }

  _deviceFromReading(reading) {
    return {
      name: this.homey.__('pair.name', { channel: reading.channel, id: reading.id }),
      data: { id: `ch${reading.channel}-id${reading.id}-${Date.now()}` },
      store: { channel: reading.channel },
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
      store: { channel },
      settings: { channel: String(channel), sensor_id: -1 },
    };
  }

};
