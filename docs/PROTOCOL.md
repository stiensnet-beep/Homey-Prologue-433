# The Prologue protocol

Notes from capturing a Daniu sensor with an RTL-SDR stick and rtl_433 25.12
(November 2026). The same protocol is used by Prologue (Clas Ohlson), FreeTec
NC-7104, Pearl NC-7159-675, TFA 30.3240.10 and many unbranded sensors; rtl_433
calls it `Prologue-TH` (decoder 3).

## Radio

- 433.92 MHz, OOK (on-off keying), pulse-position modulation.
- Every bit is a pulse of about 500 µs followed by a gap:
  about 1940 µs for a 0, about 3890 µs for a 1.
- A frame is 36 bits. A transmission is the same frame 7 times, every frame
  followed by one more pulse and a gap of about 9180 µs.
- The first frame of a transmission is sometimes received with one extra
  leading 0 bit (37 bits).
- A sensor transmits every 30 to 60 seconds (the Daniu sensors: every 35 s).

Measured with `rtl_433 -A` (pulse analyser):

| | width |
|---|---|
| pulse | 504 µs (444-588) |
| gap, bit 0 | 1936 µs (1920-1952) |
| gap, bit 1 | 3888 µs (3872-3908) |
| gap between frames | 9180 µs (9076-9208) |

The Homey signal definition in `.homeycompose/signals/433/prologue.json` uses
these values, rounded (500, 1940, 3890 and 9180 µs).

## Frame layout

Nine nibbles, most significant bit first:

```
type   id     flags  temperature   humidity
0101   01110000  1010   000011011100  00111110
5      112       ch3    220 = 22.0 C  62 %
```

| bits | field | notes |
|---|---|---|
| 0-3 | type | 0101 (5) or 1001 (9) |
| 4-11 | id | random, chosen again when the batteries are inserted |
| 12 | battery | 1 = ok, 0 = low (the first transmission after inserting batteries always says low) |
| 13 | button | 1 when the transmission was started with the test button |
| 14-15 | channel | channel - 1 (switch positions 1, 2, 3 and X = 4) |
| 16-27 | temperature | 12 bit signed, tenths of a degree Celsius |
| 28-35 | humidity | percent; 0xCC (204) for sensors without humidity element |

## No checksum

The frame has no checksum or CRC. The app therefore trusts a frame from an
unknown sensor only when it is received twice in the same transmission. For a
sensor that is already paired, one frame is enough when channel and ID match
and the temperature is within 3 °C of the last value, because Homey's receiver
often picks up only one or two of the seven frames.

## Known rtl_433 pitfall

With all decoders enabled, rtl_433 sometimes reports these frames as
`TFA-TwinPlus` (decoder 31), because that decoder's checksum happens to pass,
for example `-25.1 °C, 39 %` for a sensor at 22 °C. Run rtl_433 with
`-R 3` (Prologue only) to avoid this.
