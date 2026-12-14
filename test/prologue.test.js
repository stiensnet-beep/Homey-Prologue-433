'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { decode, hexToBits } = require('../lib/prologue');
const { BurstFilter } = require('../lib/burst-filter');

// A frame built in the layout of the Daniu sensor that rtl_433 25.12 decoded
// on 2 Nov 2026 (id 112, channel 3).
const DANIU_CH3 = '570a0dc3e'; // id 112, channel 3, battery ok, 22.0 C, 62 %
const DANIU_CH3_LEADING_ZERO = '2b8506e1f0'; // same frame, 37 bits, first of the burst

test('decodes a Daniu frame', () => {
  assert.deepEqual(decode(hexToBits(DANIU_CH3)), {
    type: 5,
    id: 112,
    batteryOk: true,
    button: false,
    channel: 3,
    temperature: 22,
    humidity: 62,
  });
});

test('ignores the extra leading bit of the first frame', () => {
  assert.deepEqual(decode(hexToBits(DANIU_CH3_LEADING_ZERO, 37)), decode(hexToBits(DANIU_CH3)));
});

test('decodes negative temperatures', () => {
  // type 9, id 0x2a, battery ok + channel 1, -5.3 C (0xfcb), humidity 80
  assert.equal(decode(hexToBits('92a8fcb50')).temperature, -5.3);
});

test('reports no humidity for temperature-only sensors (0xCC)', () => {
  const reading = decode(hexToBits('92a800fcc'));
  assert.equal(reading.humidity, null);
  assert.equal(reading.temperature, 1.5);
});

test('rejects implausible frames', () => {
  assert.equal(decode(hexToBits('170a0dc3e')), null, 'unknown type nibble');
  assert.equal(decode(hexToBits('570a0dcff')), null, 'humidity above 100');
  assert.equal(decode(hexToBits('570a2c03e')), null, 'temperature above 70 C');
  assert.equal(decode(hexToBits('570a0dc', 28)), null, 'too short');
  assert.equal(decode(null), null);
});

test('burst filter reports a burst once unconfirmed and once confirmed', () => {
  const readings = [];
  let now = 1000;
  const filter = new BurstFilter({ onReading: (r) => readings.push(r), now: () => now });
  const frame = hexToBits(DANIU_CH3);

  filter.push(frame);
  assert.deepEqual(readings.map((r) => r.confirmed), [false], 'first frame is reported unconfirmed');
  now += 120;
  filter.push(hexToBits(DANIU_CH3_LEADING_ZERO, 37));
  assert.deepEqual(readings.map((r) => r.confirmed), [false, true], 'second identical frame confirms');
  for (let i = 0; i < 5; i++) {
    now += 120;
    filter.push(frame);
  }
  assert.equal(readings.length, 2, 'rest of the burst is ignored');

  now += 35000;
  filter.push(frame);
  filter.push(frame);
  assert.equal(readings.length, 4, 'next burst is reported again');
});

test('burst filter does not confirm frames that disagree', () => {
  const readings = [];
  const filter = new BurstFilter({ onReading: (r) => readings.push(r), now: () => 0 });
  filter.push(hexToBits('570a0dc3e'));
  filter.push(hexToBits('570a0dc3f'));
  assert.equal(readings.filter((r) => r.confirmed).length, 0);
});
