'use strict';

/*
 * A small stand-in for the Homey SDK, with a clock the tests move by hand, so
 * the real driver, device, receiver and api code can run under node:test.
 */

const Module = require('module');

const clock = { now: 1_800_000_000_000 };
Date.now = () => clock.now;

class Base {

  constructor() {
    this.logs = [];
    this.errors = [];
    this.log = (...args) => this.logs.push(args.join(' '));
    this.error = (err) => this.errors.push(err);
  }

}

class Device extends Base {

  constructor(homey, driver, name, settings) {
    super();
    this.homey = homey;
    this.driver = driver;
    this.name = name;
    this.settings = {
      follow_new_id: true, temperature_offset: 0, humidity_offset: 0, unavailable_after: 15, ...settings,
    };
    this.capabilities = new Map([['measure_temperature', null], ['measure_humidity', null], ['alarm_battery', null]]);
    this.available = true;
    this.store = {};
  }

  getName() { return this.name; }

  getSetting(key) { return this.settings[key]; }

  getStoreValue(key) { return key in this.store ? this.store[key] : null; }

  async setStoreValue(key, value) { this.store[key] = value; }

  async setSettings(settings) { Object.assign(this.settings, settings); }

  hasCapability(id) { return this.capabilities.has(id); }

  getCapabilityValue(id) { return this.capabilities.has(id) ? this.capabilities.get(id) : null; }

  async setCapabilityValue(id, value) {
    if (!this.capabilities.has(id)) throw new Error(`Invalid capability: ${id}`);
    this.capabilities.set(id, value);
  }

  async addCapability(id) { this.capabilities.set(id, null); }

  async removeCapability(id) { this.capabilities.delete(id); }

  getAvailable() { return this.available; }

  async setAvailable() { this.available = true; }

  async setUnavailable(message) {
    this.available = false;
    this.unavailableMessage = message;
  }

}

class Driver extends Base {

  constructor(homey) {
    super();
    this.homey = homey;
    this.devices = [];
  }

  getDevices() { return this.devices; }

}

class App extends Base {}

const fakeSdk = { Device, Driver, App, env: {} };
const load = Module._load;
Module._load = function loadHomey(request, ...rest) {
  return request === 'homey' ? fakeSdk : load.call(this, request, ...rest);
};

const { Receiver } = require('../lib/receiver');
const PrologueDriver = require('../drivers/prologue_th/driver');
const PrologueDevice = require('../drivers/prologue_th/device');
const api = require('../api');

/** Every world made by a test, so the test file can check for errors afterwards. */
const worlds = [];

/** One 36-bit Prologue frame. */
function frame({ id, channel = 3, temperature, humidity = 50, batteryOk = true, type = 5 }) {
  const bits = (value, length) => Array.from({ length }, (_, i) => (value >> (length - 1 - i)) & 1);
  return [
    ...bits(type, 4), ...bits(id, 8), batteryOk ? 1 : 0, 0, ...bits(channel - 1, 2),
    ...bits(Math.round(temperature * 10) & 0xfff, 12), ...bits(humidity === null ? 0xcc : humidity, 8),
  ];
}

const flush = async () => {
  for (let i = 0; i < 10; i++) await new Promise((resolve) => setImmediate(resolve));
};

/** One Homey with the app, its driver and a radio that the test controls. */
function createWorld({ radioFailures = 0 } = {}) {
  const timers = [];
  const signal = {
    rx: false,
    failures: radioFailures,
    on() {},
    async enableRX() {
      if (this.failures > 0) {
        this.failures--;
        throw new Error('radio busy');
      }
      this.rx = true;
    },
    async disableRX() { this.rx = false; },
  };
  const homey = {
    rf: { getSignal433: () => signal },
    setInterval: (fn, ms) => {
      const timer = { fn, ms, repeat: true, at: clock.now + ms };
      timers.push(timer);
      return timer;
    },
    clearInterval: (timer) => {
      const index = timers.indexOf(timer);
      if (index >= 0) timers.splice(index, 1);
    },
    setTimeout: (fn, ms) => {
      const timer = { fn, ms, repeat: false, at: clock.now + ms };
      timers.push(timer);
      return timer;
    },
    __: (key, values) => `${key} ${JSON.stringify(values)}`,
  };
  const receiver = new Receiver(homey, () => {});
  homey.app = { receiver };
  const driver = new PrologueDriver(homey);
  driver.onInit();

  const world = {
    homey,
    signal,
    receiver,
    driver,

    async addDevice(name, channel, sensorId) {
      const device = new PrologueDevice(homey, driver, name, { channel: String(channel), sensor_id: sensorId });
      driver.devices.push(device);
      await device.onInit();
      return device;
    },

    async deleteDevice(device) {
      await Promise.all([device.onDeleted(), device.onUninit()]);
      driver.devices.splice(driver.devices.indexOf(device), 1);
    },

    /** One burst from a sensor, as the burst filter reports it. */
    async receive({ id, channel = 3, temperature = 20, humidity = 50, batteryOk = true, confirmed = true }) {
      receiver._onReading({ type: 5, id, channel, temperature, humidity, batteryOk, button: false, confirmed }, 'radio');
      await flush();
    },

    /** Moves the clock forward and runs the timers that are due. */
    async advance(ms) {
      const end = clock.now + ms;
      while (clock.now < end) {
        clock.now = Math.min(end, clock.now + 1000);
        for (const timer of [...timers]) {
          if (timer.at > clock.now) continue;
          if (timer.repeat) timer.at += timer.ms;
          else timers.splice(timers.indexOf(timer), 1);
          await timer.fn();
        }
      }
      await flush();
    },

    async post(body) {
      const answer = await api.postReading({ homey, body });
      await flush();
      return answer;
    },

    /** Frames as Homey's radio delivers them, through the real burst filter. */
    async radio(...frames) {
      for (const bits of frames) {
        receiver._onPayload(bits);
        clock.now += 120;
      }
      await flush();
    },
  };
  worlds.push(world);
  return world;
}

module.exports = { clock, createWorld, frame, worlds };
