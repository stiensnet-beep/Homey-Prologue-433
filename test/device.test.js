'use strict';

const { test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const {
  clock, createWorld, frame, worlds,
} = require('./fake-homey');

const MIN = 60 * 1000;
const SEND_EVERY_MS = 35 * 1000;
const MANCAVE = { id: 112, temperature: 21, humidity: 56 };
const GARAGE = { id: 125, temperature: 8.5, humidity: 83 };

/** Lets time pass while the given sensors send a confirmed burst every 35 s. */
async function sendFor(world, ms, sensors) {
  const end = clock.now + ms;
  while (clock.now < end) {
    for (const sensor of sensors) await world.receive(sensor);
    await world.advance(Math.min(SEND_EVERY_MS, end - clock.now));
  }
}

// No test may leave an error behind in a device or the driver.
afterEach(() => {
  for (const world of worlds.splice(0)) {
    for (const owner of [world.driver, ...world.driver.getDevices()]) {
      assert.deepEqual(owner.errors.map((err) => (err && err.message) || err), [], `errors in ${owner.name || 'driver'}`);
    }
  }
});

async function homeWithTwoSensors() {
  const world = createWorld();
  const mancave = await world.addDevice('Mancave', 3, 112);
  const garage = await world.addDevice('Garage', 3, 125);
  await sendFor(world, 2 * MIN, [MANCAVE, GARAGE]);
  return { world, mancave, garage };
}

// --- New batteries: following a new sensor ID ---

test('follows the new ID after new batteries, once the device has been silent long enough', async () => {
  const { world, mancave, garage } = await homeWithTwoSensors();
  const NEW = { id: 200, temperature: 21.4, humidity: 57 };
  await sendFor(world, 2 * MIN, [GARAGE]); // batteries out
  await sendFor(world, 10 * MIN, [GARAGE, NEW]); // batteries in: new ID
  assert.equal(mancave.sensorId, 112, 'not before 15 minutes of silence');

  await sendFor(world, 5 * MIN, [GARAGE, NEW]);
  assert.equal(mancave.sensorId, 200);
  assert.equal(mancave.getSetting('sensor_id'), 200);
  assert.equal(mancave.getCapabilityValue('measure_temperature'), 21.4);
  assert.equal(mancave.getAvailable(), true);
  assert.equal(garage.sensorId, 125);
});

test('a device that is silent for a few minutes does not take another sensor\'s new ID', async () => {
  const { world, mancave, garage } = await homeWithTwoSensors();
  const NEW = { id: 200, temperature: 21.1, humidity: 56 };
  await sendFor(world, 3.5 * MIN, [MANCAVE]); // the garage is not received for a while
  await sendFor(world, 4 * MIN, [NEW]); // and now the mancave gets new batteries
  await sendFor(world, 12 * MIN, [NEW, GARAGE]);
  assert.equal(garage.sensorId, 125);
  assert.equal(garage.getCapabilityValue('measure_temperature'), 8.5);
  assert.equal(mancave.sensorId, 200);
});

test('a sensor that was already there before the silence is never taken over', async () => {
  const world = createWorld();
  const garage = await world.addDevice('Garage', 3, 125);
  const NEIGHBOUR = { id: 77, temperature: 12, humidity: 70 };
  await sendFor(world, 5 * MIN, [GARAGE, NEIGHBOUR]);
  await sendFor(world, 40 * MIN, [NEIGHBOUR]); // the garage sensor is out of range
  assert.equal(garage.sensorId, 125);
  assert.equal(garage.getAvailable(), false);
});

test('a neighbour\'s sensor that is heard only now and then is not taken over', async () => {
  const world = createWorld();
  const garage = await world.addDevice('Garage', 3, 125);
  const NEIGHBOUR = { id: 77, temperature: 12, humidity: 70 };
  await world.receive(NEIGHBOUR);
  await sendFor(world, 120 * MIN, [GARAGE]);
  await sendFor(world, 30 * MIN, []); // the garage sensor dies
  await world.receive(NEIGHBOUR);
  await world.advance(5 * MIN);
  await world.receive(NEIGHBOUR);
  assert.equal(garage.sensorId, 125);
});

test('two new sensors on one channel: nothing is taken over until one of them is paired', async () => {
  const { world, mancave, garage } = await homeWithTwoSensors();
  const THIRD = { id: 77, temperature: 19, humidity: 60 };
  const NEW = { id: 200, temperature: 21, humidity: 56 };
  await sendFor(world, 1 * MIN, [GARAGE]); // mancave: batteries out
  await sendFor(world, 2 * MIN, [GARAGE, THIRD]); // a third sensor is switched on
  await sendFor(world, 20 * MIN, [GARAGE, THIRD, NEW]); // mancave: batteries back in
  assert.equal(mancave.sensorId, 112);
  assert.equal(mancave.getAvailable(), false);
  assert.ok(mancave.logs.some((line) => line.includes('Several new sensors on channel 3 (IDs 77, 200)')));
  assert.match(mancave.unavailableMessage, /device\.new_sensors .*"ids":"77, 200"/, 'the message names both');

  await world.addDevice('Third', 3, 77); // the user pairs the third sensor
  await sendFor(world, 2 * MIN, [GARAGE, THIRD, NEW]);
  assert.equal(mancave.sensorId, 200);
  assert.equal(garage.sensorId, 125);
});

test('two silent devices on one channel: nothing is taken over', async () => {
  const { world, mancave, garage } = await homeWithTwoSensors();
  await sendFor(world, 20 * MIN, [{ id: 200, temperature: 15, humidity: 60 }]);
  assert.equal(mancave.sensorId, 112);
  assert.equal(garage.sensorId, 125);
});

test('after a restart a device does not follow before its own sensor was heard', async () => {
  const world = createWorld();
  const mancave = await world.addDevice('Mancave', 3, 112);
  await sendFor(world, 30 * MIN, [{ id: 200, temperature: 21, humidity: 56 }]);
  assert.equal(mancave.sensorId, 112);
});

test('following can be switched off', async () => {
  const { world, mancave } = await homeWithTwoSensors();
  mancave.settings.follow_new_id = false;
  await sendFor(world, 20 * MIN, [GARAGE, { id: 200, temperature: 21, humidity: 56 }]);
  assert.equal(mancave.sensorId, 112);
});

test('a silent device does not take the new ID of another device that went silent later', async () => {
  const { world, mancave, garage } = await homeWithTwoSensors();
  await sendFor(world, 60 * MIN, [GARAGE]); // the mancave sensor is dead
  await world.advance(40 * 1000); // the garage sensor gets new batteries
  const NEW_GARAGE = { id: 201, temperature: 8.6, humidity: 82 };
  await sendFor(world, 30 * MIN, [NEW_GARAGE]);
  assert.equal(mancave.sensorId, 112);
  assert.equal(garage.sensorId, 125);
  assert.equal(garage.getAvailable(), false);
  assert.match(garage.unavailableMessage, /device\.new_sensor .*"ids":"201"/, 'the message names the new sensor');
  assert.match(mancave.unavailableMessage, /"ids":"201"/);
});

test('a device added by channel does not take the new ID of a paired device', async () => {
  const { world, mancave, garage } = await homeWithTwoSensors();
  const shed = await world.addDevice('Shed', 3, -1); // "Channel 3 (not received yet)"
  await world.advance(40 * 1000); // the mancave sensor gets new batteries
  const NEW = { id: 200, temperature: 21.2, humidity: 56 };
  await sendFor(world, 30 * MIN, [GARAGE, NEW]);
  assert.equal(shed.sensorId, -1);
  assert.equal(mancave.sensorId, 112);
  assert.match(mancave.unavailableMessage, /"ids":"200"/);
  assert.equal(garage.sensorId, 125);
});

test('switches back when the old sensor is heard again after a wrong take-over', async () => {
  const { world, mancave, garage } = await homeWithTwoSensors();
  await sendFor(world, 16 * MIN, [MANCAVE]); // the garage sensor is out of range
  const NEW = { id: 90, temperature: 19, humidity: 45 }; // a new sensor is switched on
  await sendFor(world, 2 * MIN, [MANCAVE, NEW]);
  assert.equal(garage.sensorId, 90, 'nothing showed it was not the garage sensor');
  await sendFor(world, 2 * MIN, [MANCAVE, NEW, GARAGE]); // the garage sensor is back
  assert.equal(garage.sensorId, 125);
  assert.equal(garage.getCapabilityValue('measure_temperature'), 8.5);
  assert.equal(mancave.sensorId, 112);
});

test('nothing is taken over while a pairing session is open', async () => {
  const { world, mancave } = await homeWithTwoSensors();
  const handlers = {};
  await world.driver.onPair({ setHandler: (name, fn) => { handlers[name] = fn; }, emit: async () => {} });
  const NEW = { id: 200, temperature: 21.4, humidity: 57 };
  await sendFor(world, 20 * MIN, [GARAGE, NEW]);
  assert.equal(mancave.sensorId, 112);
  await handlers.disconnect();
  await sendFor(world, 2 * MIN, [GARAGE, NEW]);
  assert.equal(mancave.sensorId, 200);
});

test('lone frames of its own sensor keep a device from looking for a new one', async () => {
  const { world, mancave } = await homeWithTwoSensors();
  const NEW = { id: 200, temperature: 15, humidity: 60 };
  for (let i = 0; i < 40; i++) { // 23 minutes of lone frames that never agree
    await world.receive({ id: 112, temperature: i % 2 ? 10 : 30, humidity: 56, confirmed: false });
    await world.receive(GARAGE);
    await world.receive(NEW);
    await world.advance(SEND_EVERY_MS);
  }
  assert.equal(mancave.sensorId, 112);
});

test('a device added by channel learns the only new sensor on that channel', async () => {
  const world = createWorld();
  const shed = await world.addDevice('Shed', 2, -1);
  await world.receive({ id: 40, channel: 2, temperature: 9 });
  assert.equal(shed.sensorId, -1, 'one burst is not enough');
  await world.advance(SEND_EVERY_MS);
  await world.receive({ id: 40, channel: 2, temperature: 9 });
  assert.equal(shed.sensorId, 40);
  assert.equal(shed.getCapabilityValue('measure_temperature'), 9);
});

test('a device added by channel learns nothing while two unknown sensors send on it', async () => {
  const world = createWorld();
  const shed = await world.addDevice('Shed', 1, -1);
  await sendFor(world, 5 * MIN, [{ id: 40, channel: 1, temperature: 9 }, { id: 41, channel: 1, temperature: 19 }]);
  assert.equal(shed.sensorId, -1);
});

// --- Lone (unconfirmed) frames and humidity ---

test('one frame without humidity does not remove the humidity', async () => {
  const world = createWorld();
  const device = await world.addDevice('Mancave', 3, 112);
  await world.receive({ id: 112, temperature: 21, humidity: 76 });
  await world.advance(SEND_EVERY_MS);
  await world.receive({ id: 112, temperature: 21, humidity: null, confirmed: false });
  assert.equal(device.hasCapability('measure_humidity'), true);
  assert.equal(device.getCapabilityValue('measure_humidity'), 76);
});

test('a temperature-only sensor loses the humidity after three readings, and gets it back', async () => {
  const world = createWorld();
  const device = await world.addDevice('Pool', 3, 112);
  for (let i = 1; i <= 3; i++) {
    await world.receive({ id: 112, temperature: 24 + i / 10, humidity: null });
    await world.advance(SEND_EVERY_MS);
    assert.equal(device.hasCapability('measure_humidity'), i < 3, `after ${i} reading(s)`);
  }
  await world.receive({ id: 112, temperature: 24.5, humidity: 50, confirmed: false });
  assert.equal(device.hasCapability('measure_humidity'), false, 'a lone frame does not add it');
  await world.advance(SEND_EVERY_MS);
  await world.receive({ id: 112, temperature: 24.5, humidity: 50 });
  assert.equal(device.getCapabilityValue('measure_humidity'), 50);
});

test('a lone frame with a humidity jump is ignored', async () => {
  const world = createWorld();
  const device = await world.addDevice('Mancave', 3, 112);
  await world.receive({ id: 112, temperature: 21, humidity: 76 });
  await world.advance(SEND_EVERY_MS);
  await world.receive({ id: 112, temperature: 21, humidity: 12, confirmed: false });
  assert.equal(device.getCapabilityValue('measure_humidity'), 76);
});

test('a lone frame with a big temperature jump counts when the next burst agrees', async () => {
  const world = createWorld();
  const device = await world.addDevice('Outdoor', 3, 112);
  await world.receive({ id: 112, temperature: 5, humidity: 80 });
  await world.advance(40 * MIN); // no reception for a while
  await world.receive({ id: 112, temperature: 8.5, humidity: 80, confirmed: false });
  assert.equal(device.getCapabilityValue('measure_temperature'), 5);
  await world.advance(SEND_EVERY_MS);
  await world.receive({ id: 112, temperature: 8.6, humidity: 80, confirmed: false });
  assert.equal(device.getCapabilityValue('measure_temperature'), 8.6);
  assert.equal(device.getAvailable(), true);
});

test('a new device gets its first value from two lone frames that agree', async () => {
  const world = createWorld();
  const device = await world.addDevice('Mancave', 3, 112);
  await world.receive({ ...MANCAVE, confirmed: false });
  assert.equal(device.getCapabilityValue('measure_temperature'), null);
  await world.advance(SEND_EVERY_MS);
  await world.receive({ ...MANCAVE, confirmed: false });
  assert.equal(device.getCapabilityValue('measure_temperature'), 21);
});

test('frames from the radio: a lone frame, then the confirming one', async () => {
  const world = createWorld();
  const device = await world.addDevice('Pool', 3, 112);
  await world.radio(frame({ id: 112, temperature: 24.2, humidity: 61 }), frame({ id: 112, temperature: 24.2, humidity: 61 }));
  assert.equal(device.getCapabilityValue('measure_temperature'), 24.2);
  assert.equal(device.getCapabilityValue('measure_humidity'), 61);
  for (let i = 1; i <= 3; i++) { // a temperature-only sensor
    await world.advance(SEND_EVERY_MS);
    const bits = frame({ id: 112, temperature: 24.2 + i / 10, humidity: null });
    await world.radio(bits, bits, bits);
  }
  assert.equal(device.hasCapability('measure_humidity'), false);
  assert.equal(device.getCapabilityValue('measure_temperature'), 24.5);
  await world.advance(SEND_EVERY_MS);
  await world.radio(frame({ id: 112, temperature: 24.5, humidity: 59 }));
  assert.equal(device.hasCapability('measure_humidity'), false, 'one lone frame does not bring it back');
  await world.radio(frame({ id: 112, temperature: 24.5, humidity: 59 }));
  assert.equal(device.getCapabilityValue('measure_humidity'), 59);
});

test('the battery alarm needs two low readings in a row', async () => {
  const world = createWorld();
  const device = await world.addDevice('Mancave', 3, 112);
  await world.receive({ ...MANCAVE, batteryOk: false });
  assert.equal(device.getCapabilityValue('alarm_battery'), false);
  await world.advance(SEND_EVERY_MS);
  await world.receive({ ...MANCAVE, temperature: 21.1, batteryOk: false });
  assert.equal(device.getCapabilityValue('alarm_battery'), true);
});

// --- Radio, pairing and clean-up ---

test('deleting a device does not switch the radio off for the other devices', async () => {
  const world = createWorld();
  await world.addDevice('Mancave', 3, 112);
  const garage = await world.addDevice('Garage', 3, 125);
  await world.deleteDevice(garage); // onDeleted and onUninit at the same time
  assert.equal(world.receiver.users, 1);
  assert.equal(world.signal.rx, true);
  assert.equal(world.receiver.listenerCount('reading'), 1);
});

test('the radio is switched on again after an error', async () => {
  const world = createWorld({ radioFailures: 1 });
  await world.addDevice('Mancave', 3, 112);
  assert.equal(world.signal.rx, false);
  await world.advance(61 * 1000);
  assert.equal(world.signal.rx, true);
});

test('pairing lists new sensors only, and leaves nothing behind', async () => {
  const world = createWorld();
  await world.addDevice('Mancave', 3, 112);
  await world.receive(MANCAVE);
  await world.receive(GARAGE);

  const handlers = {};
  const session = { setHandler: (name, fn) => { handlers[name] = fn; }, emit: async () => {} };
  await world.driver.onPair(session);
  const first = handlers.list_devices();
  const second = handlers.list_devices(); // the Homey app may ask twice
  await world.advance(71 * 1000);
  const [list, again] = await Promise.all([first, second]);

  const names = list.map((device) => device.name);
  assert.ok(names.some((name) => name.includes('"id":125')), 'the garage sensor is listed');
  assert.ok(!names.some((name) => name.includes('"id":112')), 'the paired sensor is left out');
  assert.equal(list.length, 1 + 4, 'one sensor plus channels 1-4');
  assert.equal(again.length, 1 + 4);

  await handlers.disconnect();
  await handlers.disconnect();
  assert.equal(world.receiver.listenerCount('reading'), 1, 'only the device listens');
  assert.equal(world.receiver.users, 1);
  assert.equal(world.signal.rx, true);
});

// --- rtl_433 bridge (api.js) ---

test('bridge: only sensible readings are accepted', async () => {
  const world = createWorld();
  const shed = await world.addDevice('Shed', 2, -1);
  const event = (fields) => ({
    model: 'Prologue-TH', id: 40, channel: 2, battery_ok: 1, temperature_C: 9.5, humidity: 70, ...fields,
  });
  assert.deepEqual(await world.post(undefined), { accepted: 0, ignored: 1 });
  assert.deepEqual(await world.post('hello'), { accepted: 0, ignored: 1 });
  assert.deepEqual(await world.post({ model: 'test' }), { accepted: 0, ignored: 1 });
  const bad = [
    { id: 99999 }, { id: -1 }, { id: null }, { id: 1.5 }, { channel: 5 }, { channel: null },
    { temperature_C: null }, { temperature_C: 80 }, { humidity: null }, { humidity: 101 },
  ];
  for (const fields of bad) {
    assert.deepEqual(await world.post(event(fields)), { accepted: 0, ignored: 1 }, JSON.stringify(fields));
  }
  assert.equal(shed.sensorId, -1);
  assert.equal(world.receiver.sensors.size, 0);

  assert.deepEqual(await world.post([event({}), event({ id: '41', channel: '2', temperature_C: '9.4' })]),
    { accepted: 2, ignored: 0 });
  assert.deepEqual(await world.post(new Array(150).fill(event({}))), { accepted: 100, ignored: 50 });
});

test('bridge: a missing battery_ok means "ok", a missing humidity a temperature-only sensor', async () => {
  const world = createWorld();
  const device = await world.addDevice('Shed', 2, 40);
  for (let i = 0; i < 3; i++) {
    await world.post({ model: 'Prologue-TH', id: 40, channel: 2, temperature_C: 9.5 + i / 10 });
    await world.advance(SEND_EVERY_MS);
  }
  assert.equal(device.getCapabilityValue('alarm_battery'), false);
  assert.equal(device.hasCapability('measure_humidity'), false);
  assert.equal(device.getCapabilityValue('measure_temperature'), 9.7);
});
