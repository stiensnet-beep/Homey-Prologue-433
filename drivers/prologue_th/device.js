'use strict';

const Homey = require('homey');

const CHECK_INTERVAL_MS = 60 * 1000;
// A device only looks for a new sensor ID (new batteries) after it has been
// silent for 'Mark unavailable after', and never sooner than this.
const FOLLOW_MIN_SILENCE_MS = 10 * 60 * 1000;
// A single unconfirmed frame may not move the values further than this ...
const MAX_UNCONFIRMED_STEP = 3; // °C
const MAX_UNCONFIRMED_HUMIDITY_STEP = 10; // %
// ... unless a later burst (within this time) shows the same values.
const JUMP_CONFIRM_MS = 10 * 60 * 1000;
// Copies of one burst (radio + rtl_433, unconfirmed + confirmed) arrive within this time.
const SAME_BURST_MS = 5000;
// The humidity capability is removed after this many confirmed readings without humidity in a row.
const NO_HUMIDITY_READINGS = 3;

module.exports = class PrologueDevice extends Homey.Device {

  async onInit() {
    this.receiver = this.homey.app.receiver;
    this.lastReadingAt = Date.now(); // grace period after a restart
    this.heardSinceStart = false;
    const sensorId = this.getSetting('sensor_id');
    this.sensorId = Number.isInteger(sensorId) ? sensorId : -1;
    this.lowBatteryCount = 0;
    this.noHumidityCount = 0;
    this.lastFrame = null; // { key, at } of the last handled burst
    this.pendingJump = null; // values of a lone frame that did not look like the last values
    this.lastNote = null;

    this._onReading = (reading) => {
      if (this._matches(reading)) this._handleReading(reading).catch(this.error);
    };
    this.receiver.on('reading', this._onReading);
    this.availabilityTimer = this.homey.setInterval(
      () => this._checkAvailability().catch(this.error),
      CHECK_INTERVAL_MS,
    );
    await this.receiver.acquire();
    this.log(`Device ready, channel ${this.getSetting('channel')}`);
  }

  /** True when this device needs a sensor: never learned one, or its sensor went silent (new batteries?). */
  isWaitingForSensor() {
    if (this.sensorId === -1) return true;
    if (this.getSetting('follow_new_id') === false) return false;
    // After a restart we do not know when the sensor went silent, so a sensor
    // that is new to us may just as well be a neighbour's.
    if (!this.heardSinceStart) return false;
    return Date.now() - this.lastReadingAt >= Math.max(FOLLOW_MIN_SILENCE_MS, this._unavailableAfterMs());
  }

  /** A sensor this device takes over must have appeared after this moment. */
  followSince() {
    return this.sensorId === -1 ? 0 : this.lastReadingAt;
  }

  /** Logs a message once, until the next reading. */
  logOnce(message) {
    if (message === this.lastNote) return;
    this.lastNote = message;
    this.log(message);
  }

  _unavailableAfterMs() {
    return (this.getSetting('unavailable_after') || 15) * 60 * 1000;
  }

  _matches(reading) {
    if (reading.channel !== Number(this.getSetting('channel'))) return false;
    if (reading.id === this.sensorId) return reading.confirmed || this._plausible(reading);

    // Several sensors can share a channel; the ID keeps them apart. A device
    // without an ID, or one that went silent (new batteries = new ID), takes
    // over a new ID on its channel, but only when the driver sees no doubt.
    if (!reading.confirmed || !this.driver.mayFollow(this, reading)) return false;
    this.log(`Sensor ID ${this.sensorId} -> ${reading.id}`);
    this.sensorId = reading.id;
    this.setSettings({ sensor_id: reading.id }).catch(this.error);
    return true;
  }

  /** There is no checksum, so a lone frame must look like the last values. */
  _plausible(reading) {
    const lastTemperature = this.getCapabilityValue('measure_temperature');
    if (typeof lastTemperature !== 'number') return false; // wait for a confirmed burst

    const temperature = reading.temperature + (this.getSetting('temperature_offset') || 0);
    let fits = Math.abs(temperature - lastTemperature) <= MAX_UNCONFIRMED_STEP;
    const hasHumidity = this.hasCapability('measure_humidity');
    if ((reading.humidity !== null) !== hasHumidity) {
      fits = false; // a lone frame does not add or remove humidity
    } else if (hasHumidity) {
      const lastHumidity = this.getCapabilityValue('measure_humidity');
      const humidity = reading.humidity + (this.getSetting('humidity_offset') || 0);
      if (typeof lastHumidity === 'number' && Math.abs(humidity - lastHumidity) > MAX_UNCONFIRMED_HUMIDITY_STEP) fits = false;
    }
    if (fits) {
      this.pendingJump = null;
      return true;
    }

    // The values may really have moved during a gap in reception. Accept
    // them when a lone frame of a later burst shows the same.
    const now = Date.now();
    const pending = this.pendingJump;
    this.pendingJump = { temperature: reading.temperature, humidity: reading.humidity, at: now };
    return Boolean(pending)
      && now - pending.at > SAME_BURST_MS
      && now - pending.at < JUMP_CONFIRM_MS
      && Math.abs(pending.temperature - reading.temperature) <= 0.5
      && (pending.humidity === null) === (reading.humidity === null)
      && (reading.humidity === null || Math.abs(pending.humidity - reading.humidity) <= 3);
  }

  async _handleReading(reading) {
    const key = `${reading.temperature}/${reading.humidity}/${reading.batteryOk}`;
    const now = Date.now();
    if (this.lastFrame && this.lastFrame.key === key && now - this.lastFrame.at < SAME_BURST_MS) return;
    this.lastFrame = { key, at: now };

    this.lastReadingAt = now;
    this.heardSinceStart = true;
    this.pendingJump = null;
    this.lastNote = null;
    if (!this.getAvailable()) await this.setAvailable();

    const temperature = reading.temperature + (this.getSetting('temperature_offset') || 0);
    await this.setCapabilityValue('measure_temperature', Math.round(temperature * 10) / 10);
    await this._updateHumidity(reading);

    // The first burst after inserting batteries always reports "low", so only
    // raise the alarm after two low readings in a row.
    this.lowBatteryCount = reading.batteryOk ? 0 : this.lowBatteryCount + 1;
    await this.setCapabilityValue('alarm_battery', this.lowBatteryCount >= 2);
  }

  async _updateHumidity(reading) {
    if (reading.humidity === null) {
      // A temperature-only sensor: the humidity tile would stay empty forever.
      // A bit error can look the same, so wait for several confirmed readings.
      if (!reading.confirmed) return;
      this.noHumidityCount++;
      if (this.noHumidityCount >= NO_HUMIDITY_READINGS && this.hasCapability('measure_humidity')) {
        this.log('No humidity in the last readings: removing the humidity capability');
        await this.removeCapability('measure_humidity');
      }
      return;
    }
    this.noHumidityCount = 0;
    if (!this.hasCapability('measure_humidity')) {
      if (!reading.confirmed) return;
      this.log('Humidity received: adding the humidity capability');
      await this.addCapability('measure_humidity');
    }
    const humidity = reading.humidity + (this.getSetting('humidity_offset') || 0);
    await this.setCapabilityValue('measure_humidity', Math.min(100, Math.max(0, humidity)));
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
    const { receiver } = this;
    if (!receiver) return;
    // Cleared before the first await: onDeleted and onUninit can overlap.
    this.receiver = null;
    this.homey.clearInterval(this.availabilityTimer);
    receiver.removeListener('reading', this._onReading);
    await receiver.release();
  }

};
