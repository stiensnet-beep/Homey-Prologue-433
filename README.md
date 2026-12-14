# Prologue 433 MHz Sensors — Homey app

**Made by JPD** · version `0.2.0` · Homey SDK 3 (Homey Pro, local)

Read cheap 433 MHz temperature/humidity sensors — such as the **DANIU sensors from
AliExpress** — in Homey and use them in flows,
Insights and dashboards. No bridge, no Domoticz, no cloud: Homey's own 433 MHz
radio does the receiving. For sensors out of Homey's range there is an optional
bridge for an RTL-SDR stick.

*Nederlandstalige uitleg: [LEESMIJ.md](LEESMIJ.md).*

## Which sensors?

Everything that speaks the **Prologue** protocol (rtl_433 calls it
`Prologue-TH`, decoder 3). Known brands:

![DANIU 433 MHz temperature/humidity sensor from AliExpress: wall bracket with CE label, back with the screwed battery cover, and the front with the LCD and the DANIU logo](docs/images/daniu-sensor.jpg)

*The DANIU sensor from AliExpress: wall bracket (left), back with the
battery compartment (middle), front with LCD and DANIU logo (right).*

- **DANIU** wireless temperature/humidity sensors, sold on **AliExpress** (silver case, small LCD,
  DANIU logo, slide-on wall bracket, channel switch) — tested
- Prologue (Clas Ohlson)
- FreeTec NC-7104 (outdoor sensor of the NC-7102 weather station)
- Pearl NC-7159-675
- TFA 30.3240.10 pool thermometer
- many unbranded "wireless outdoor sensors" with a 1-2-3 channel switch

Not sure? If rtl_433 shows your sensor as `Prologue-TH`, this app reads it.
How the protocol works: [docs/PROTOCOL.md](docs/PROTOCOL.md).

## What you get in Homey

One device per sensor, class *sensor*, with:

- **Temperature** (`measure_temperature`, 0.1 °C)
- **Humidity** (`measure_humidity`; removed automatically for temperature-only sensors)
- **Battery low** (`alarm_battery`)

All standard flow cards come with them, for example *"The temperature has
changed"*, *"The temperature is above ..."* and *"Battery alarm turned on"*.
Values go to Insights automatically.

A device that has not received anything for 15 minutes (adjustable) is shown
as unavailable.

## Install

```bash
npm install -g homey                  # once: Homey CLI
homey login                           # once: log in with your Athom account
git clone https://github.com/stiensnet-beep/Homey-Prologue-433.git
cd Homey-Prologue-433
homey app install
```

No Git? Download the ZIP of the latest version from
[**Releases**](https://github.com/stiensnet-beep/Homey-Prologue-433/releases),
unzip it, and run `homey app install` in that folder.

Updates do not arrive by themselves: the app is not in the Homey App Store
(yet). For a new version, download and install it again; your devices,
settings and Insights stay.

## Add sensors

1. Put batteries in the sensor and set its channel switch.
2. In the Homey app: **Devices → + → Prologue 433 MHz Sensors**.
3. The app listens for 70 seconds and shows every sensor it hears as
   *"Sensor channel 3 (ID 112)"*. Sensors that are already paired are left out.
4. Pick the ones you want and give them a name and a room.

After listening, the list also shows *"Channel 1-4 (not received yet)"*. Use
that for a sensor that is not sending yet or that Homey cannot hear (see the
bridge below): the device learns the ID of the new sensor on that channel, as
soon as it is the only unpaired sensor there and has been heard twice.

## Several sensors on one channel, and new batteries

The sensors only have channels 1, 2, 3 and X (4), so with more than four
sensors, or by accident, two sensors share a channel. The app tells them
apart by the sensor **ID**.

That ID is random and changes every time the batteries are replaced. Other
systems (Domoticz, for example) then show a new sensor and you have to pair
again. This app takes the new ID over by itself, so flows and Insights keep
working, but only when there is no doubt:

- the device has heard nothing from its sensor for *"Mark unavailable after"*
  (15 minutes by default, at least 10), so it is shown as unavailable first;
- exactly **one** unpaired sensor on that channel appeared after the device
  went silent, and it was heard at least twice;
- every other device on that channel has heard its own sensor since the new
  one appeared, so the new sensor cannot be theirs;
- no pairing session is open.

When nothing is taken over, the device's "unavailable" message names the new
sensor IDs Homey hears on its channel: enter the right one under
*"Sensor ID"* in the device settings. That happens when:

- two new sensors appear on one channel at the same time (pair the new one as
  its own device, then the other one is followed);
- another device on that channel hears nothing either: a dead sensor, or a
  *"Channel N (not received yet)"* device that never learned a sensor;
- Homey or the app restarted after the batteries were replaced (an app update
  counts too): a device first has to hear its own sensor again before it
  follows a new ID.

A sensor that Homey already heard before the device went silent (a
neighbour's, for example) is not taken over. If a device does take over the
wrong sensor, it switches back as soon as its old sensor is heard again
within 24 hours.

Switch this off per device with the setting *"Follow a new sensor ID"*.

Tips: replace the batteries of one sensor at a time when sensors share a
channel, and give a new sensor its own channel when you can.

## Device settings

| Setting | Default | |
|---|---|---|
| Channel | from pairing | 1, 2, 3 or 4 (X) |
| Follow a new sensor ID | on | see above |
| Sensor ID | learned | -1 = not learned yet |
| Temperature offset | 0 °C | -10 to +10 |
| Humidity offset | 0 % | -20 to +20 |
| Mark unavailable after | 15 min | |

## Reception

Homey's 433 MHz receiver is not very sensitive. Each transmission contains the
same frame 7 times; Homey often catches only one or two of them. The protocol
has no checksum, so the app is careful:

- an **unknown** sensor counts only when the same frame arrives twice in one
  transmission;
- for a **paired** sensor one frame is enough when channel and ID match, the
  temperature is within 3 °C and the humidity within 10 % of the last value.
  A bigger jump (after a gap in reception) counts when the next transmission
  shows the same;
- the humidity is removed from a device (temperature-only sensors) only after
  three confirmed readings without humidity, and comes back when the sensor
  sends humidity again.

Sensors in a garage, shed or outside are often too far away. Then use the
bridge.

## Optional: rtl_433 bridge (RTL-SDR stick)

An RTL-SDR USB stick (about €25) on a NAS, Raspberry Pi or other Linux box
hears these sensors much better than Homey. The [`bridge/`](bridge/) folder
runs rtl_433 in Docker and posts every reading to this app. Readings from both
sources are combined; it does not matter which one hears a sensor.

See [docs/RTL_433_BRIDGE.md](docs/RTL_433_BRIDGE.md).

## Troubleshooting

- **Nothing found while pairing.** Press the test button on the sensor (if it
  has one), or take it closer to Homey. Run `homey app run` from the app folder
  to see the log: the first 20 raw frames Homey receives are written there.
- **A device stays unavailable after new batteries.** Its "unavailable"
  message names the new sensor IDs on its channel: enter the right one under
  *"Sensor ID"*. Why it was not taken over by itself: see
  [Several sensors on one channel](#several-sensors-on-one-channel-and-new-batteries).
- **Wrong values.** Check with rtl_433 (`rtl_433 -R 3`) what the sensor really
  sends. Open an issue with the output.
- **Listen without paired devices** (for development): create `env.json` with
  `{ "LISTEN_ON_START": "1" }` and run `homey app run`.

## Development

```bash
npm test                 # decoder, burst filter, device and bridge tests (node:test)
npm run validate         # homey app validate --level publish
npm run images           # regenerate the PNG images
```

Code layout:

- `lib/prologue.js` — decodes one 36-bit frame
- `lib/burst-filter.js` — confirms frames (no checksum) and removes duplicates
- `lib/receiver.js` — owns the 433 MHz signal, only listens while needed
- `api.js` — endpoint for the rtl_433 bridge
- `drivers/prologue_th/` — pairing and the device
- `.homeycompose/signals/433/prologue.json` — the Homey signal definition

Version history: [.homeychangelog.json](.homeychangelog.json).
Issues and pull requests are welcome.

## License

MIT — see [LICENSE](LICENSE).
