'use strict';

const { decode } = require('./prologue');

// A burst of 7 frames takes about 1 s; sensors repeat every 30-60 s.
const BURST_WINDOW_MS = 3000;
const REQUIRED_COPIES = 2;

/**
 * The protocol has no checksum. Every burst is reported at most twice:
 * once on the first frame (confirmed: false) and once when the same 36 bits
 * arrive a second time (confirmed: true). Unknown sensors should only be
 * trusted when confirmed; for a sensor that is already paired a single frame
 * with the right channel and ID is good enough, because Homey's receiver
 * often catches only one or two of the seven frames.
 */
class BurstFilter {

  constructor({ onReading, now = Date.now }) {
    this.onReading = onReading;
    this.now = now;
    this.frames = new Map(); // frame bits -> { count, firstSeen }
  }

  push(payload) {
    const reading = decode(payload);
    if (!reading) return;

    const now = this.now();
    for (const [key, entry] of this.frames) {
      if (now - entry.firstSeen > BURST_WINDOW_MS) this.frames.delete(key);
    }

    const key = payload.slice(payload.length - 36).join('');
    const entry = this.frames.get(key) || { count: 0, firstSeen: now };
    entry.count++;
    this.frames.set(key, entry);

    if (entry.count === 1) this.onReading({ ...reading, confirmed: false });
    if (entry.count === REQUIRED_COPIES) this.onReading({ ...reading, confirmed: true });
  }

}

module.exports = { BurstFilter };
