'use strict';

const { EventEmitter } = require('events');
const { BurstFilter } = require('./burst-filter');

const SIGNAL_ID = 'prologue';

/**
 * Owns the 433 MHz signal. Receiving costs Homey CPU time, so the signal only
 * listens while someone needs it: a paired device or an open pairing session
 * (acquire/release). Emits 'reading' for every burst, from Homey's own radio
 * or from an rtl_433 bridge (see api.js).
 */
class Receiver extends EventEmitter {

  constructor(homey, log) {
    super();
    this.homey = homey;
    this.log = log;
    this.users = 0;
    this.signal = null;
    this.rawFrames = 0;
    this.lastReadings = new Map(); // `${channel}:${id}` -> confirmed reading, for pairing
    this.filter = new BurstFilter({ onReading: (reading) => this._onReading(reading, 'radio') });
    this._onPayload = (payload) => {
      this.rawFrames++;
      // The first frames go to the log, to check reception when troubleshooting.
      if (this.rawFrames <= 20) this.log(`Raw frame ${this.rawFrames}: ${payload.length} bits ${payload.join('')}`);
      this.filter.push(payload);
    };
  }

  async acquire() {
    this.users++;
    if (this.users === 1) await this._start();
  }

  async release() {
    if (this.users === 0) return;
    this.users--;
    if (this.users === 0) await this._stop();
  }

  /** A reading decoded elsewhere (rtl_433 already checked the repeats). */
  inject(reading) {
    this._onReading({ ...reading, confirmed: true }, 'rtl_433');
  }

  async _start() {
    if (!this.signal) {
      this.signal = this.homey.rf.getSignal433(SIGNAL_ID);
      this.signal.on('payload', this._onPayload);
    }
    await this.signal.enableRX();
    this.log('433 MHz receiving on');
  }

  async _stop() {
    if (!this.signal) return;
    await this.signal.disableRX();
    this.log('433 MHz receiving off');
  }

  _onReading(reading, source) {
    reading.receivedAt = Date.now();
    reading.source = source;
    if (reading.confirmed) {
      this.lastReadings.set(`${reading.channel}:${reading.id}`, reading);
      this.log(`Sensor id ${reading.id} channel ${reading.channel} via ${source}: ${reading.temperature} C`
        + `${reading.humidity === null ? '' : `, ${reading.humidity} %`}`
        + `${reading.batteryOk ? '' : ', battery low'}${reading.button ? ', test button' : ''}`);
    }
    this.emit('reading', reading);
  }

}

module.exports = { Receiver };
