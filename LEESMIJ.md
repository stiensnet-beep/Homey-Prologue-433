# Prologue 433 MHz-sensoren — Homey-app

**Gemaakt door JPD** · versie `0.1.0` · Homey SDK 3 (Homey Pro, lokaal)

Lees goedkope 433 MHz temperatuur-/vochtsensoren uit in Homey en gebruik ze in
flows, Insights en dashboards. Homey ontvangt ze met zijn eigen 433 MHz-radio.
Voor sensoren buiten het bereik van Homey is er een optionele brug voor een
RTL-SDR-stick.

*English: [README.md](README.md) — daar staat ook de technische uitleg.*

## Welke sensoren?

![DANIU 433 MHz temperatuur-/vochtsensor van AliExpress: ophangbeugel met CE-sticker, achterkant met het geschroefde batterijklepje, en de voorkant met het LCD-scherm en het DANIU-logo](docs/images/daniu-sensor.jpg)

*De DANIU-sensor van AliExpress: ophangbeugel (links), achterkant met het
batterijvak (midden), voorkant met LCD-scherm en DANIU-logo (rechts).*

Alles met het **Prologue**-protocol: onder meer de **DANIU-sensoren van AliExpress** (getest; zilverkleurig,
klein LCD-scherm, DANIU-logo, losse ophangbeugel), Prologue
(Clas Ohlson), FreeTec NC-7104, Pearl NC-7159-675, TFA 30.3240.10 en veel
merkloze buitensensoren met een kanaalschakelaar 1-2-3.

## Wat krijg je in Homey?

Per sensor een apparaat met **temperatuur**, **luchtvochtigheid** en
**batterij bijna leeg**, met alle standaard flowkaarten en Insights. Hoort de
app een sensor 15 minuten niet (instelbaar), dan wordt het apparaat
onbereikbaar.

## Installeren

```bash
npm install -g homey
homey login
git clone https://github.com/stiensnet-beep/Homey-Prologue-433.git
cd Homey-Prologue-433
homey app install
```

## Sensoren toevoegen

In de Homey-app: **Apparaten → + → Prologue 433 MHz-sensoren**. De app luistert
70 seconden en toont elke sensor die hij hoort als *"Sensor kanaal 3 (ID 112)"*.
Al gekoppelde sensoren staan er niet bij. Onderaan staat altijd
*"Kanaal 1-4 (nog niet ontvangen)"*, voor een sensor die (nog) niet gehoord
wordt: dat apparaat leert de ID van de eerste ongebruikte sensor op dat kanaal.

## Nieuwe batterijen

Een sensor kiest bij elke batterijwissel een nieuwe willekeurige ID. In
bijvoorbeeld Domoticz moest je de sensor dan opnieuw toevoegen. Deze app neemt
de nieuwe ID vanzelf over als het apparaat 3 minuten niets heeft gehoord en
niemand anders die ID gebruikt. Flows en Insights blijven werken.

Delen sensoren een kanaal, vervang de batterijen dan van één sensor tegelijk.

## Ontvangst en de RTL-SDR-brug

De 433 MHz-ontvanger van Homey is niet erg gevoelig. Een sensor in de garage,
de schuur of buiten is vaak te ver weg. Een RTL-SDR-stick (ongeveer € 25) aan
een NAS of Raspberry Pi hoort ze veel beter; de map [`bridge/`](bridge/) draait
rtl_433 in Docker en stuurt elke meting naar deze app. Zie
[docs/RTL_433_BRIDGE.md](docs/RTL_433_BRIDGE.md).

## Licentie

MIT — zie [LICENSE](LICENSE).
