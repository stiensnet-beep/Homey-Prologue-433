# Prologue 433 MHz-sensoren — Homey-app

**Gemaakt door JPD** · versie `0.2.0` · Homey SDK 3 (Homey Pro, lokaal)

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

Geen Git? Download de ZIP van de nieuwste versie bij
[**Releases**](https://github.com/stiensnet-beep/Homey-Prologue-433/releases),
pak hem uit en voer `homey app install` uit in die map.

Updates komen niet vanzelf: de app staat (nog) niet in de Homey App Store.
Download en installeer een nieuwe versie dus opnieuw; je apparaten,
instellingen en Insights blijven bewaard.

## Sensoren toevoegen

In de Homey-app: **Apparaten → + → Prologue 433 MHz-sensoren**. De app luistert
70 seconden en toont elke sensor die hij hoort als *"Sensor kanaal 3 (ID 112)"*.
Al gekoppelde sensoren staan er niet bij. Na het luisteren staat onderaan
*"Kanaal 1-4 (nog niet ontvangen)"*, voor een sensor die (nog) niet gehoord
wordt: dat apparaat leert de ID van de nieuwe sensor op dat kanaal, zodra die
daar de enige ongekoppelde sensor is en twee keer gehoord is.

## Nieuwe batterijen

Een sensor kiest bij elke batterijwissel een nieuwe willekeurige ID. In
bijvoorbeeld Domoticz moest je de sensor dan opnieuw toevoegen. Deze app neemt
de nieuwe ID vanzelf over, zodat flows en Insights blijven werken, maar alleen
als er geen twijfel is:

- het apparaat heeft *"Onbereikbaar na"* lang niets van zijn sensor gehoord
  (standaard 15 minuten, minstens 10) en staat dus eerst op onbereikbaar;
- er is precies **één** ongekoppelde sensor op dat kanaal bijgekomen sinds het
  apparaat stil werd, en die is minstens twee keer gehoord;
- alle andere apparaten op dat kanaal hebben hun eigen sensor gehoord nadat de
  nieuwe verscheen, dus de nieuwe sensor kan niet van hen zijn;
- er wordt op dat moment niet gekoppeld.

Neemt het apparaat niets over, dan staan in de melding "onbereikbaar" de
nieuwe sensor-ID's die Homey op dat kanaal hoort. Vul de juiste in bij
*"Sensor-ID"* in de apparaatinstellingen. Dat gebeurt als:

- er tegelijk twee nieuwe sensoren op één kanaal verschijnen (koppel de nieuwe
  als eigen apparaat, daarna wordt de andere gevolgd);
- een ander apparaat op dat kanaal ook niets hoort: een dode sensor, of een
  apparaat *"Kanaal N (nog niet ontvangen)"* dat nooit een sensor heeft geleerd;
- Homey of de app opnieuw is gestart na de batterijwissel (ook een update van
  de app): een apparaat moet eerst zijn eigen sensor weer horen voordat het
  een nieuwe ID volgt.

Een sensor die Homey al hoorde voordat het apparaat stil werd (van de buren,
bijvoorbeeld), wordt niet overgenomen. Neemt een apparaat toch de verkeerde
sensor over, dan schakelt het terug zodra de oude sensor binnen 24 uur weer
gehoord wordt.

Delen sensoren een kanaal, vervang de batterijen dan van één sensor tegelijk,
en geef een nieuwe sensor als het kan een eigen kanaal.

## Ontvangst en de RTL-SDR-brug

De 433 MHz-ontvanger van Homey is niet erg gevoelig. Een sensor in de garage,
de schuur of buiten is vaak te ver weg. Een RTL-SDR-stick (ongeveer € 25) aan
een NAS of Raspberry Pi hoort ze veel beter; de map [`bridge/`](bridge/) draait
rtl_433 in Docker en stuurt elke meting naar deze app. Zie
[docs/RTL_433_BRIDGE.md](docs/RTL_433_BRIDGE.md).

## Licentie

MIT — zie [LICENSE](LICENSE).
