'use strict';

/*
 * Prologue temperature/humidity protocol (433.92 MHz, OOK, pulse-position).
 *
 * Used by Prologue (Clas Ohlson), Daniu, FreeTec NC-7104, Pearl NC-7159-675,
 * TFA 30.3240.10 and many other unbranded sensors. Same layout as the
 * Prologue-TH decoder in rtl_433 (src/devices/prologue.c).
 *
 * A transmission is 7 identical frames of 36 bits. Every bit is a ~500 us
 * pulse followed by a ~2000 us gap (0) or a ~4000 us gap (1); frames are
 * separated by a ~9000 us gap. There is no checksum, so callers should only
 * trust a frame that was received at least twice in the same burst.
 *
 *   nibble  0      1-2    3       4-6          7-8
 *           type   id     flags   temperature  humidity
 *
 *   type      0101 (5) or 1001 (9)
 *   id        random 8 bit id, chosen when the batteries are inserted
 *   flags     bit 3 battery ok, bit 2 test button pressed, bits 1-0 channel - 1
 *   temp      12 bit signed, tenths of a degree Celsius
 *   humidity  percent, 0xCC when the sensor has no humidity element
 */

const FRAME_BITS = 36;
const NO_HUMIDITY = 0xcc;
const VALID_TYPES = [5, 9];

function bitsToInt(bits, start, length) {
  let value = 0;
  for (let i = start; i < start + length; i++) {
    value = (value << 1) | (bits[i] ? 1 : 0);
  }
  return value;
}

/**
 * Decodes one frame. Homey sometimes delivers the first frame of a burst
 * with an extra leading bit (37 bits); only the last 36 bits are used.
 *
 * @param {number[]} payload array of 0/1 values
 * @returns {object|null} reading, or null when the frame is not plausible
 */
function decode(payload) {
  if (!Array.isArray(payload) || payload.length < FRAME_BITS) return null;
  const bits = payload.slice(payload.length - FRAME_BITS);

  const type = bitsToInt(bits, 0, 4);
  if (!VALID_TYPES.includes(type)) return null;

  let temperatureRaw = bitsToInt(bits, 16, 12);
  if (temperatureRaw & 0x800) temperatureRaw -= 0x1000;
  const temperature = temperatureRaw / 10;
  if (temperature < -50 || temperature > 70) return null;

  const humidityRaw = bitsToInt(bits, 28, 8);
  let humidity = null;
  if (humidityRaw !== NO_HUMIDITY) {
    if (humidityRaw > 100) return null;
    humidity = humidityRaw;
  }

  return {
    type,
    id: bitsToInt(bits, 4, 8),
    batteryOk: bits[12] === 1,
    button: bits[13] === 1,
    channel: bitsToInt(bits, 14, 2) + 1,
    temperature,
    humidity,
  };
}

/** Converts a hex string such as rtl_433 prints ("570a0dc3e") to a bit array. */
function hexToBits(hex, length = hex.length * 4) {
  const bits = [];
  for (const char of hex) {
    const nibble = parseInt(char, 16);
    for (let i = 3; i >= 0; i--) bits.push((nibble >> i) & 1);
  }
  return bits.slice(0, length);
}

module.exports = {
  FRAME_BITS,
  decode,
  hexToBits,
};
