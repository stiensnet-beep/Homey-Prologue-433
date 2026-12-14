'use strict';

const Homey = require('homey');

const CHECK_INTERVAL_MS = 60 * 1000;
// A device only looks for a new sensor ID (new batteries) after it has been
// silent for 'Mark unavailable after', and never sooner than this.
const FOLLOW_MIN_SILENCE_MS = 10 * 60 * 1000;
// After taking over a new ID, switch back when the old sensor is heard again within this time.
const SWITCH_BACK_MS = 24 * 60 * 60 * 1000;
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
    this.lastReadingAt = Date.now(); // last used reading; grace period after a restart
    this.lastHeardAt = 0; // last frame with our channel and ID, also one that was not used
    this.heardSinceStart = false;
    const sensorId = this.getSetting('sensor_id');
    this.sensorId = Number.isInteger(sensorId) ? sensorId : -1;
    this.previousSensor = this.getStoreValue('previous_sensor') || null; // { id, at } before the last take-over
    this.lowBatteryCount = 0;
    this.noHumidityCount = 0;
    this.lastFrame = null; // { key, at } of the last handled burst
    this.pendingJump = null; // values of a lone frame that did not look like the last values
    this.lastNote = null;
    this.newSensorIds = []; // new sensors on our channel while we wait; shown when unavailable
    this.shownMessage = null;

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
    return Date.now() - this.lastHeardAt >= Math.max(FOLLOW_MIN_SILENCE_MS, this._unavailableAfterMs());
  }

  /** A sensor this device takes over must have appeared after this moment. */
  followSince() {
    return this.sensorId === -1 ? 0 : this.lastHeardAt;
  }

  /** True when this device heard its own sensor after `time`: a sensor that appeared then is not ours. */
  heardSince(time) {
    return this.sensorId !== -1 && this.heardSinceStart && this.lastHeardAt > time;
  }

  /** The new sensors on our channel while we wait for ours. */
  noteNewSensors(ids) {
    this.newSensorIds = ids;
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
    if (reading.id === this.sensorId) {
      // Our sensor is alive, also when this frame is not used.
      this.lastHeardAt = Date.now();
      this.heardSinceStart = true;
      return reading.confirmed || this._plausible(reading);
    }
    if (!reading.confirmed) return false;

    // We took over a new ID, but the old sensor is back: that was a mistake.
    const previous = this.previousSensor;
    if (previous && reading.id === previous.id && Date.now() - previous.at < SWITCH_BACK_MS
      && !this.driver.isIdClaimed(reading.channel, reading.id, this)) {
      this._rememberPrevious(null);
      this._takeOver(reading.id, 'the old sensor is back');
      return true;
    }

    // Several sensors can share a channel; the ID keeps them apart. A device
    // without an ID, or one that went silent (new batteries = new ID), takes
    // over a new ID on its channel, but only when the driver sees no doubt.
    if (!this.driver.mayFollow(this, reading)) return false;
    if (this.sensorId !== -1) this._rememberPrevious({ id: this.sensorId, at: Date.now() });
    this._takeOver(reading.id, 'new sensor ID');
    return true;
  }

  _takeOver(id, why) {
    this.log(`Sensor ID ${this.sensorId} -> ${id} (${why})`);
    this.sensorId = id;
    this.lastHeardAt = Date.now();
    this.heardSinceStart = true;
    this.setSettings({ sensor_id: id }).catch(this.error);
  }

  _rememberPrevious(previous) {
    this.previousSensor = previous;
    this.setStoreValue('previous_sensor', previous).catch(this.error);
  }

  /** There is no checksum, so a lone frame must look like the last values. */
  _plausible(reading) {
    const lastTemperature = this.getCapabilityValue('measure_temperature');
    const temperature = reading.temperature + (this.getSetting('temperature_offset') || 0);
    // Without a last value, two lone frames of different bursts have to agree (below).
    let fits = typeof lastTemperature === 'number' && Math.abs(temperature - lastTemperature) <= MAX_UNCONFIRMED_STEP;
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
    this.pendingJump = null;
    this.lastNote = null;
    this.newSensorIds = [];
    this.shownMessage = null;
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
    if (Date.now() - this.lastReadingAt <= minutes * 60 * 1000) return;
    // While we wait for our sensor, name the new sensors Homey hears on our
    // channel, so the user can enter the right ID when it is not taken over.
    const message = this.newSensorIds.length
      ? this.homey.__(this.newSensorIds.length === 1 ? 'device.new_sensor' : 'device.new_sensors', {
        minutes, channel: this.getSetting('channel'), ids: this.newSensorIds.join(', '),
      })
      : this.homey.__('device.no_signal', { minutes });
    if (this.getAvailable() || message !== this.shownMessage) {
      this.shownMessage = message;
      await this.setUnavailable(message);
    }
  }

  async onSettings({ newSettings, changedKeys }) {
    if (changedKeys.includes('sensor_id')) {
      this.sensorId = newSettings.sensor_id;
      this._rememberPrevious(null);
    }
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
