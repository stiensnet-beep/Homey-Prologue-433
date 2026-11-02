'use strict';

const Homey = require('homey');

const CHECK_INTERVAL_MS = 60 * 1000;
// Silence after which a device may take over a new sensor ID (battery swap).
const FOLLOW_AFTER_MS = 3 * 60 * 1000;
// A single unconfirmed frame may not move the temperature further than this.
const MAX_UNCONFIRMED_STEP = 3;
// Copies of one burst (radio + rtl_433, unconfirmed + confirmed) arrive within this time.
const SAME_BURST_MS = 5000;

module.exports = class PrologueDevice extends Homey.Device {

  async onInit() {
    this.receiver = this.homey.app.receiver;
    this.lastReadingAt = Date.now(); // grace period after a restart
    const sensorId = this.getSetting('sensor_id');
    this.sensorId = Number.isInteger(sensorId) ? sensorId : -1;
    this.lowBatteryCount = 0;
    this.lastFrame = null; // { key, at } of the last handled burst

    this._onReading = (reading) => {
      if (this._matches(reading)) this._handleReading(reading).catch(this.error);
    };
    this.receiver.on('reading', this._onReading);
    await this.receiver.acquire();

    this.availabilityTimer = this.homey.setInterval(
      () => this._checkAvailability().catch(this.error),
      CHECK_INTERVAL_MS,
    );
    this.log(`Device ready, channel ${this.getSetting('channel')}`);
  }

  _matches(reading) {
    if (reading.channel !== Number(this.getSetting('channel'))) return false;
    if (reading.id === this.sensorId) {
      if (reading.confirmed) return true;
      // There is no checksum, so a lone frame must also look like the last value.
      const last = this.getCapabilityValue('measure_temperature');
      if (typeof last !== 'number') return true;
      const offset = this.getSetting('temperature_offset') || 0;
      return Math.abs(reading.temperature + offset - last) <= MAX_UNCONFIRMED_STEP;
    }
    if (!reading.confirmed) return false;

    // Several sensors can share a channel; the ID keeps them apart. A device
    // without an ID, or one that went silent (new batteries = new ID), takes
    // over an ID on its channel that no other device uses.
    const learned = this.sensorId !== -1;
    if (learned && this.getSetting('follow_new_id') === false) return false;
    if (learned && Date.now() - this.lastReadingAt < FOLLOW_AFTER_MS) return false;
    if (this.driver.isIdClaimed(reading.channel, reading.id, this)) return false;

    this.log(`Sensor ID ${this.sensorId} -> ${reading.id}`);
    this.sensorId = reading.id;
    this.setSettings({ sensor_id: reading.id }).catch(this.error);
    return true;
  }

  async _handleReading(reading) {
    const key = `${reading.temperature}/${reading.humidity}/${reading.batteryOk}`;
    const now = Date.now();
    if (this.lastFrame && this.lastFrame.key === key && now - this.lastFrame.at < SAME_BURST_MS) return;
    this.lastFrame = { key, at: now };

    this.lastReadingAt = now;
    if (!this.getAvailable()) await this.setAvailable();

    const temperature = reading.temperature + (this.getSetting('temperature_offset') || 0);
    await this.setCapabilityValue('measure_temperature', Math.round(temperature * 10) / 10);

    if (reading.humidity === null) {
      // Temperature-only sensor: the humidity tile would stay empty forever.
      if (this.hasCapability('measure_humidity')) await this.removeCapability('measure_humidity');
    } else if (this.hasCapability('measure_humidity')) {
      const humidity = reading.humidity + (this.getSetting('humidity_offset') || 0);
      await this.setCapabilityValue('measure_humidity', Math.min(100, Math.max(0, humidity)));
    }

    // The first burst after inserting batteries always reports "low", so only
    // raise the alarm after two low readings in a row.
    this.lowBatteryCount = reading.batteryOk ? 0 : this.lowBatteryCount + 1;
    await this.setCapabilityValue('alarm_battery', this.lowBatteryCount >= 2);
  }

  async _checkAvailability() {
    const minutes = this.getSetting('unavailable_after') || 15;
    if (this.getAvailable() && Date.now() - this.lastReadingAt > minutes * 60 * 1000) {
      await this.setUnavailable(this.homey.__('device.no_signal', { minutes }));
    }
  }

  async onSettings({ newSettings, changedKeys }) {
    if (changedKeys.includes('sensor_id')) this.sensorId = newSettings.sensor_id;
  }

  async onDeleted() {
    await this._cleanup();
  }

  async onUninit() {
    await this._cleanup();
  }

  async _cleanup() {
    if (!this.receiver) return;
    this.homey.clearInterval(this.availabilityTimer);
    this.receiver.removeListener('reading', this._onReading);
    await this.receiver.release();
    this.receiver = null;
  }

};
