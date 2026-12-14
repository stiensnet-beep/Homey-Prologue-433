'use strict';

const { EventEmitter } = require('events');
const { BurstFilter } = require('./burst-filter');

const SIGNAL_ID = 'prologue';
// Copies of one burst (radio + rtl_433, several frames) arrive within this time.
const SAME_BURST_MS = 5000;
// Sensors that have not been heard for this long are forgotten.
const FORGET_AFTER_MS = 60 * 60 * 1000;
// Try again after the radio could not be switched on or off.
const RETRY_MS = 60 * 1000;

/**
 * Owns the 433 MHz signal. Receiving costs Homey CPU time, so the signal only
 * listens while someone needs it: a paired device or an open pairing session
 * (acquire/release). Emits 'reading' for every burst, from Homey's own radio
 * or from an rtl_433 bridge (see api.js), and remembers which sensors were
 * heard (confirmed bursts only), for pairing and for following a new sensor ID.
 */
class Receiver extends EventEmitter {

  constructor(homey, log) {
    super();
    this.homey = homey;
    this.log = log;
    this.users = 0;
    this.rxOn = false;
    this.signal = null;
    this.rawFrames = 0;
    this.retryTimer = null;
    this.syncing = Promise.resolve();
    // `${channel}:${id}` -> { channel, id, firstSeen, lastSeen, bursts, reading }
    this.sensors = new Map();
    this.filter = new BurstFilter({ onReading: (reading) => this._onReading(reading, 'radio') });
    this._onPayload = (payload) => {
      this.rawFrames++;
      // The first frames go to the log, to check reception when troubleshooting.
      if (this.rawFrames <= 20) this.log(`Raw frame ${this.rawFrames}: ${payload.length} bits ${payload.join('')}`);
      this.filter.push(payload);
    };
  }

  acquire() {
    this.users++;
    return this._sync();
  }

  release() {
    if (this.users > 0) this.users--;
    return this._sync();
  }

  /** A reading decoded elsewhere (rtl_433 already checked the repeats). */
  inject(reading) {
    this._onReading({ ...reading, confirmed: true }, 'rtl_433');
  }

  /** Sensors heard (in a confirmed burst) at or after `since`. */
  recentSensors(since) {
    return [...this.sensors.values()].filter((sensor) => sensor.lastSeen >= since);
  }

  // The radio is on while there are users. The calls are chained, so a quick
  // release + acquire cannot leave the radio in the wrong state, and an error
  // is retried later instead of leaving the devices deaf until a restart.
  _sync() {
    this.syncing = this.syncing
      .then(() => this._apply())
      .catch((err) => {
        this.log(`433 MHz radio: ${err.message}; trying again in ${RETRY_MS / 1000} s`);
        this._retryLater();
      });
    return this.syncing;
  }

  async _apply() {
    const wanted = this.users > 0;
    if (wanted === this.rxOn) return;
    if (wanted) {
      if (!this.signal) {
        this.signal = this.homey.rf.getSignal433(SIGNAL_ID);
        this.signal.on('payload', this._onPayload);
      }
      await this.signal.enableRX();
      this.rxOn = true;
      this.log('433 MHz receiving on');
    } else {
      await this.signal.disableRX();
      this.rxOn = false;
      this.log('433 MHz receiving off');
    }
  }

  _retryLater() {
    if (this.retryTimer) return;
    this.retryTimer = this.homey.setTimeout(() => {
      this.retryTimer = null;
      this._sync();
    }, RETRY_MS);
  }

  _onReading(reading, source) {
    const now = Date.now();
    reading.receivedAt = now;
    reading.source = source;
    if (reading.confirmed) {
      this._remember(reading, now);
      this.log(`Sensor id ${reading.id} channel ${reading.channel} via ${source}: ${reading.temperature} C`
        + `${reading.humidity === null ? '' : `, ${reading.humidity} %`}`
        + `${reading.batteryOk ? '' : ', battery low'}${reading.button ? ', test button' : ''}`);
    }
    this.emit('reading', reading);
  }

  _remember(reading, now) {
    for (const [key, sensor] of this.sensors) {
      if (now - sensor.lastSeen > FORGET_AFTER_MS) this.sensors.delete(key);
    }
    const key = `${reading.channel}:${reading.id}`;
    const sensor = this.sensors.get(key)
      || { channel: reading.channel, id: reading.id, firstSeen: now, lastSeen: 0, bursts: 0 };
    if (now - sensor.lastSeen > SAME_BURST_MS) sensor.bursts++;
    sensor.lastSeen = now;
    sensor.reading = reading;
    this.sensors.set(key, sensor);
  }

}

module.exports = { Receiver };
