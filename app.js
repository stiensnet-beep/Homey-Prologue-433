'use strict';

const Homey = require('homey');
const { Receiver } = require('./lib/receiver');

module.exports = class Prologue433App extends Homey.App {

  async onInit() {
    this.receiver = new Receiver(this.homey, (...args) => this.log(...args));
    this.log('Prologue 433 MHz app started');

    // Troubleshooting: env.json {"LISTEN_ON_START": "1"} listens without any paired device.
    if (Homey.env.LISTEN_ON_START === '1') await this.receiver.acquire();
  }

};
