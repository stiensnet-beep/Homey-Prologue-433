# rtl_433 bridge

For sensors that Homey's own radio cannot hear. An RTL-SDR USB stick receives
the sensors with [rtl_433](https://github.com/merbanan/rtl_433), and a small
shell loop posts every reading to the Homey app.

```
sensor ))) RTL-SDR stick -> rtl_433 -R 3 -F json -> bridge.sh -> POST http://<homey>/api/app/com.stiensnet.prologue433/reading
```

Tested on a UGREEN NAS (Docker) with a generic RTL2832U/R820T stick.

## What you need

- An RTL-SDR stick (RTL2832U) on a Linux machine with Docker.
- The Homey app installed, with at least one device paired (or added as
  *"Channel N (not received yet)"*).
- A Homey **API key** with the permission **Apps: control**
  (`homey.app.control`). Create it in the Homey web app
  (<https://my.homey.app>): *Settings → API Keys → New API Key*.

## Set up

```bash
cd bridge
cp .env.example .env        # fill in HOMEY_HOST and HOMEY_TOKEN
docker compose up -d
docker logs -f rtl433-bridge
```

The stick is used by this container only; stop the container before using the
stick for something else.

The bridge talks to Homey over plain HTTP on your own network, so the API key
travels unencrypted. Give it only the permission *Apps: control* and keep the
bridge on your home network.

## Test the endpoint

```bash
curl -H "Authorization: Bearer <api key>" -H "Content-Type: application/json" \
     -d '{"model":"test"}' http://<homey>/api/app/com.stiensnet.prologue433/reading
# {"accepted":0,"ignored":1}
```

## The endpoint

`POST /api/app/com.stiensnet.prologue433/reading` takes one rtl_433 JSON event
or an array of them. Only events whose `model` starts with `Prologue` are used;
the fields read are `id`, `channel`, `battery_ok`, `button`, `temperature_C`
and `humidity`. Anything else is ignored and counted in the answer:

```json
{ "accepted": 1, "ignored": 0 }
```

So it also works without Docker, for example from an MQTT flow or from
rtl_433 on a Raspberry Pi with a script of your own.

## Why `-R 3`

With all decoders on, rtl_433 sometimes reports these sensors as
`TFA-TwinPlus` with nonsense values (see [PROTOCOL.md](PROTOCOL.md)).
`-R 3` enables the Prologue decoder only.
