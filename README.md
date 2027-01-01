# Vakaros Analyse

Web-App (PWA) zur Auswertung von **Vakaros-Atlas**-Daten für das Leistungssegeln. Läuft im Browser auf **Mac und iPad**
(Safari, Chrome), lässt sich auf dem iPad als App auf den Home-Bildschirm legen und funktioniert danach auch offline.
Es wird **kein Apple-Entwickler-Account** benötigt, und es gibt keinen Server: Alle Daten bleiben lokal auf dem Gerät.

## Funktionen

- **Import**: `.vkx` (Originaldatei vom Atlas, Format v1.4) und `.csv` (Export aus Vakaros Connect, auch mit Semikolon/Dezimalkomma aus Excel). Einzelne GPS-Sprünge, falsche Datumsangaben und Speed-Spitzen werden beim Auswerten ignoriert.
  Mac: per Drag & Drop oder Dateiauswahl. iPad: über die Dateien-App bzw. iCloud Drive.
- **Archiv**: Sessions werden lokal gespeichert (IndexedDB, mit Originaldatei) und lassen sich mit Name, Boot, Revier,
  Tags und Notizen versehen. Ein **Backup** sichert alles als JSON-Datei; auf iPad/Mac über das Teilen-Menü direkt in die Dateien-App (iCloud Drive) oder per AirDrop aufs andere Gerät.
- **Einfach / Experte**: Umschalter oben rechts. Einfach = Übersicht mit Kacheln (Karte, Manöver, Polar, Vergleich, Belastung, Video, Sessions, Anleitung) mit Vorschau-Werten, reduzierte Ansichten und Hinweisen „Was sehe ich hier?“. Experte = alle Funktionen mit Reiterleiste. Neue Nutzer starten einfach.
- **Zeitleisten per Touch (iPad)**: 1 Finger seitlich wischen = Cursor (senkrecht = Seite scrollen) · Doppeltipp + wischen oder 2 Finger = Bereich auswählen (hell markiert, Rest abgedunkelt, mit Uhrzeit und Dauer) · Doppeltipp = alles.
- **Wind**:
  - **Auto-Kalibrierung**: Eine Basisrichtung kommt aus der Kursverteilung beider Bugs und der Krängungsrichtung.
    Verfeinert wird sie über die Winkelhalbierende vor und nach jeder Wende bzw. Halse, so folgt sie Winddrehern über die Zeit.
  - **Manuell**: Windrichtung von Hand setzen. Der Wert dient als Startwert, Winddreher werden weiter über die
    Manöver-Winkelhalbierenden nachgeführt (abschaltbar: „Winddreher aus den Manövern nachführen“), damit Wenden/Halsen
    bei drehendem Wind nicht als Rundungen gezählt werden oder fehlen. Die Windstärke lässt sich ebenfalls manuell eintragen, für Archiv und Vergleich.
  - **Calypso**: Liegen Winddaten vor (VKX-Zeile `0x0A`), wird der wahre Wind (TWD/TWS) aus dem scheinbaren Wind und der Bootsbewegung berechnet.
- **Karte**:
  - Farbe = Speed, VMG, VMG in % vom Ziel, Krängung oder Windwinkel; Breite = Krängung oder Speed.
  - Ladder-Linien quer zum Wind, Manöver-Marker, Windanzeige.
  - Zeitstrahl mit Speed, VMG, Krängung und Windrichtung, Wiedergabe in 5–60-facher Geschwindigkeit.
  - Karte und Zeitstrahl sind verknüpft: Ein Tipp auf die Karte springt zum Zeitpunkt.
  - Button „🔗 Kartenausschnitt“: Der Zeitstrahl zeigt nur den Zeitraum des sichtbaren Kartenausschnitts
    (Zeiten außerhalb grau). Umgekehrt zoomt die Karte auf einen im Zeitstrahl aufgezogenen Bereich,
    der übrige Track wird blass. „Ganze Session“ schaltet zurück; Doppelklick im Zeitstrahl = alles.
- **Manöver**: Erkennung über den Wechsel der Bugseite (Wahrer Windwinkel), getrennt nach Wende, Halse und Rundung bzw. Raum-Manöver.
  - **Verlorene Meter** = Soll-VMG × Zeitfenster − tatsächlicher Raumgewinn in Windrichtung. Berechnet wird gegen drei Referenzen:
    die Ø-VMG der Session, die Ziel-VMG (Bestwerte) und die VMG direkt vorher/nachher.
  - Speed-Einbruch, Zeit bis 90 % Speed, Wendewinkel, Drehdauer.
  - Krängungsspitze und **überschießende Krängung** (Spitze minus stabile Krängung danach).
  - **Steckbrief**: alle Manöver ausgerichtet auf „Bug durch den Wind“, mit Median-Kurve.
- **Polar & Krängung**:
  - Aktueller Polar: Speed über Windwinkel, 90.-Perzentil-Kurve, Ziel-VMG und Ziel-Windwinkel.
  - Abschnitte (Kreuz 1, Vorwind 1, …) auf einer Karte oder in der Liste wählen und kombinieren; Polar, Krängung und Tabelle beziehen sich dann nur darauf.
  - Aufklappbare Zeitleiste unter der Karte: einen Bereich aufziehen = eigener Abschnitt (z. B. selbst definierte Kreuz oder Downwind), kombinierbar mit den automatischen.
  - Streudiagramm Krängung ↔ Speed je Bug, Tabelle nach Kurs und Bugseite.
  - Vorschlag für den Krängungs-Nullpunkt, falls der Sensor schief montiert ist.
  - Datenqualität: Hinweise (⚠️) auf Session-Karte, Karte und Übersicht bei unplausiblem Kompass, GPS-Lücken (> 5 s) und GPS-Sprüngen.
  - Kompass-Prüfung: folgt die Bootsrichtung bei Fahrt nicht dem GPS-Kurs, wird automatisch der GPS-Kurs verwendet (wählbar: Automatisch / Kompass / GPS-Kurs).
- **Garmin-Uhr / Brustgurt** (`.fit`, `.zip` aus Garmin Connect „Original exportieren“, `.tcx`, `.gpx`, Puls-CSV):
  - Wird beim Import **automatisch der zeitgleichen Session zugeordnet**; mehrere Personen pro Session möglich
    (z. B. Steuermann + Vorschoter). Name/Rolle, HFmax und Zeitversatz unter „Bearbeiten“.
  - Zuordnung über die Uhrzeit, egal in welcher Reihenfolge importiert wird: Eine zuerst importierte Uhr-Session
    wird beim späteren Vakaros-Import automatisch übernommen.
  - Hat die Uhr GPS, wird der Zeitversatz über die Positionen geprüft (beide Geräte liegen auf demselben Boot
    übereinander). Falsche Zeitzone oder verstellte Uhr werden so automatisch ausgeglichen.
  - Mehrere zeitgleiche Boote: Zuordnung über den GPS-Abstand Uhr ↔ Boot (Median, kleinster gewinnt, eindeutig wenn
    < 40 m und weniger als halb so weit wie das nächste Boot). Sonst – oder bei Uhren ohne GPS – Auswahldialog.
    In „Belastung“ lässt sich eine Person per „⇄ Anderes Boot“ in eine zeitgleiche Session verschieben.
  - Crew nur mit Garmin: Uhr-GPS > 100 m von allen Booten → automatisch eigenes Boot (Uhr-Session, ohne Krängung);
    weitere Uhren dieser Crew werden ihm zugeordnet. „✂ Abtrennen“ in „Belastung“ macht aus einer angehängten Uhr
    ein eigenes Boot. Doppelte Importe werden über Start, Ende und Puls-Signatur erkannt.
  - Manuell: Uhr-Session „Bearbeiten“ → „Mit anderer Session verbinden“ (Vakaros-Boot oder Garmin-Session derselben Crew).
  - Zwei Personen als eine Einheit: In „Belastung“ stehen zeitgleiche Garmin-Sessions mit „👥 In diese Session holen“;
    daraus wird eine Session mit beiden Personen. Gegenstück: „✂ Abtrennen“.
  - Ohne passende Vakaros-Session wird aus dem Uhr-GPS eine eigene Session (ohne Krängung).
    Die Uhrpunkte werden auf 1 Hz interpoliert. Bei „Intelligenter Aufzeichnung“ (Punkte nur alle 3–8 s)
    erscheint ein Hinweis – besser „Aufzeichnung: jede Sekunde“ einstellen.
    Ohne Krängung wird die Windachse aus dem Manöververhalten geschätzt (Wenden bremsen stärker als Halsen,
    vor dem Wind schneller als am Wind). Ist das nicht eindeutig, bietet das Wind-Panel Alternativen zum Anklicken an.
  - Bei Uhr + Brustgurt (z. B. HRM-Pro) kommt der Puls vom Gurt; RR-Intervalle → HRV (RMSSD), wenn aufgezeichnet.
  - **Belastung**: Ø/max. Puls, Pulszonen (% HFmax), TRIMP, Puls je Kurs und Bug, Puls-Anstieg je Wende/Halse,
    Puls im Manöver-Steckbrief, Puls ↔ Krängung/Speed/Windwinkel, Schläge mit Puls, Ermüdung (Drift) am Wind.
  - Karte: Farbe oder Breite = Puls; Zeitstrahl mit Puls; Vergleich mit Puls-Kennzahlen.
- **Vergleich**: Mehrere Boote derselben Session werden zeitlich synchronisiert, mit Ladder-Diagramm (Luv-Abstand).
  Sessions verschiedener Tage werden als Verlauf verglichen. Es gibt Kennzahlen-Tabellen, Verteilungen je Boot und Steckbrief-Mediane.

## Starten

Die App besteht nur aus statischen Dateien und braucht keinen Build-Schritt. Sie muss aber über `http(s)://` ausgeliefert werden,
nicht per `file://`.

Lokal auf dem Mac:

```bash
python3 -m http.server 8000
```

Danach `http://localhost:8000` im Browser öffnen.

**Für das iPad** wird die App einmal gehostet, z. B. kostenlos über **GitHub Pages**
(Repository → Settings → Pages → Branch wählen). Hinweis: Für private Repositories ist GitHub Pages nur mit einem kostenpflichtigen GitHub-Plan möglich.
Dann die Seite in Safari öffnen → Teilen → **„Zum Home-Bildschirm“**. Die Daten bleiben trotzdem nur auf dem Gerät.

> Safari kann lokalen Speicher von Websites löschen, die länger nicht genutzt wurden. Als App auf dem Home-Bildschirm
> ist das deutlich robuster. Trotzdem regelmäßig **„Backup sichern“** verwenden.

## Projektstruktur

| Datei | Inhalt |
|---|---|
| `js/parsers.js` | VKX- und CSV-Import (Quaternion → Krängung, Trimm, Kurs) |
| `js/analysis.js` | Analyse-Engine: Wind, Manöver, verlorene Meter, Schläge, Polar (ohne DOM, in Node testbar) |
| `js/app.js` | Oberfläche, Ansichten, Synchronisation |
| `js/map.js`, `js/charts.js` | Karte (Leaflet + eigene Canvas-Ebene) und Diagramme (uPlot, Canvas) |
| `js/fitness.js`, `js/bio.js` | Garmin/Brustgurt-Import (FIT, ZIP, TCX, GPX) und Belastungs-Analyse |
| `js/db.js` | Lokale Datenbank (IndexedDB) und Backup |
| `sw.js`, `manifest.webmanifest` | Offline-Fähigkeit / installierbare App |
| `ernaehrung/` | Eigene App „Kombüse“ für Ernährung und Training (siehe unten) |
| `vendor/` | Leaflet 1.9.4, uPlot 1.6.30 (lokal, damit offline nutzbar) |

Synthetische Garmin-FIT-Datei (Uhr + Brustgurt) zu einer Session erzeugen, z. B. zum Testen:

```bash
node test/make-fit.mjs pfad/zur/session.vkx uhr.fit --gps --hrbase=140
```

Schnelltest der Analyse mit einer eigenen Datei:

```bash
node test/run.mjs pfad/zur/datei.vkx
```

Eigene Messdaten unter `test/data/` werden per `.gitignore` nicht ins Repository übernommen.

## Kombüse – Ernährung & Training (`ernaehrung/`)

Eigenständige App auf derselben Adresse (`…/ernaehrung/`), ohne Build-Schritt und offline nutzbar. Verlinkt unter „Sessions“.

- **Heute:** Bedarf aus Grundumsatz, Alltag, Wachstum und Training, Makros als Zielbereich, Essen und Trinken rund ums Training.
- **Essen eintragen:** Foto oder Text (Claude-API oder OpenRouter mit eigenem Schlüssel), Barcode, Suche, eigene Lebensmittel, Rezepte.
- **Was kann ich essen?** Feste Rezepte (kostenlos, offline) passend zu Bedarf, Training, Allergien und Vorräten. Links zu Chefkoch und Google mit ausgefülltem Suchwort. Neue Ideen per KI nur auf Knopfdruck.
- **Training:** Woche/Monat, geplant und erledigt, Belastung, Termine. Übernahme aus Garmin-Dateien, Vakaros-Sessions
  (nur im selben Browser) und Intervals.icu.
- **Trainingsplan:** rückwärts vom Hauptwettkampf in Blöcken mit leichten Wochen, mit Trainingslager, Trainingswettkampf, Ferien und Krankheit.
- **Morgen-Check:** Schlaf, Müdigkeit, Muskelkater, Schmerzen, krank; schlägt bei Bedarf leichteres Training oder Pause vor (`readiness` in `calc.js`).
- **Belastung einstellen:** 50 bis 120 % für eine Woche oder alles ab einer Woche, jederzeit zurück (`setEase`, `EASE` in `plan.js`). Schwerer heißt nur mehr Umfang, mit Grenze gegen Sprünge.
- **Fitness und Form:** Kurve im Verlauf mit Bereichen und zwei Wochen Vorschau (`formCurve`, `ZONES` in `calc.js`, `formChart` in `charts.js`). Belastung von Intervals.icu, sonst aus Dauer und Anstrengung geschätzt.
- **Wetter:** Vorhersage im Wochenplan mit Wind und Böen von Open-Meteo, Ort je Trainingslager und Wettkampf (`weather.js`).
- **Nährwerte:** eigener Reiter mit Kreisdiagrammen für Energie, Makros, Vitamine und Mineralstoffe, je Tag oder als Schnitt (`nutrients` in `calc.js`).
- **Aufteilung:** am Handy fünf Bereiche unten (Heute, Essen, Training, Wettkampf, Verlauf) mit Umschalter oben, „Mehr“ oben rechts; ab 900 px alles in der Leiste links (`VIEWS`, `SUBS` in `app.js`).
- **Küche:** Essensplan je Woche aus den festen Rezepten passend zu Training, Allergien und Abwechslung, Einkaufsliste für mehrere Personen (`kitchen.js`; gespeichert in `kv` `menu`, `menuSet`, `shop`).
- **Wettkampf:** Countdown, Wetter am Ort, Essen und Trinken nach Startzeit, eine gemeinsame Packliste (`packList`) mit Haken und Abweichungen je Termin (`race`), im Kalender am Tag vor dem Reisetag (`race.js`).
- **Erholung:** Schlaf, Müdigkeit, Muskelkater, Ruhepuls und Morgen-Check im Vergleich zu den drei Wochen davor (`recovery` in `calc.js`).
- **Kraftprogramme:** `gym.js`; Programme in `kv` `gymP`, abgehakte Sätze an der Einheit (`workouts.gym`). Eine Aufzeichnung der Uhr vom selben Tag wird damit zusammengeführt (`assign` in `link.js`).
- **Reisetag:** Gerichte mit `go` (zum Mitnehmen) kommen mittags und bei Snacks zuerst.
- **Essensplan:** Tages- und Wochenansicht, Gerichte tauschen per Ziehen (`swap`/`dropAt` in `kitchen.js`), Gericht als eigenes Rezept speichern.
- **Wettkampf-Essen:** `racePhase` (`race.js`) erkennt Vortag, Wettkampftag und Tag danach, `dayNeed` hebt die Kohlenhydrate nach Priorität an (`RACE_C`).
- **Ziele mit Fortschritt:** eigene Einschätzung, Regelmäßigkeit oder Bestwert (`goalState` in `calc.js`).
- **Begrüßung:** Countdown zum nächsten Wettkampf und zum Hauptziel, einmal je Sitzung (`greet` in `app.js`).
- **Anleitung:** `js/help.js`, bei neuen Funktionen mitpflegen.
- **Abgleich:** Jedes Gerät schreibt nur seinen Zweig `geraet-…` im privaten Speicher des Nutzers (AES-GCM, PBKDF2) und liest die anderen. Je Datensatz gewinnt die neuere Änderung (`u`), bei Tageswerten und Einstellungen je Feld (`k`); Löschungen stehen in `kv` `tomb`. Nur auf dem Gerät: `NOSYNC` in `store.js`.
- **Pulszonen:** Zeit in Zonen von Intervals.icu, zusammengefasst zu locker, mittel, hart (`hrSplit` in `calc.js`), an der Einheit und unter Erholung.
- **Trinken:** eigene Schweißtests gehen vor, sonst die Schätzung der Uhr aus Garmin-Datei oder Vakaros Analyse (`sweatBasis`).
- **Allergene:** Barcode-Produkte werden gegen Allergien und Vorlieben geprüft (`allergyCheck` in `recipes.js`); fehlende Angaben werden gemeldet, nie „frei von“ behauptet.
- **Ziele:** eigene Ziele (keine Abnehmziele), Wassertage, Bestwerte, Wochenrückblick (`kv` `goals`, `best`).
- **Plan senden:** geplante Einheiten der nächsten 14 Tage gehen auf Knopfdruck an den Kalender von Intervals.icu (von dort an Garmin); Gestrichenes wird dort gelöscht, nur Eigenes (`icuDiff` in `link.js`).
- **Wassertage:** Tage mit erledigtem Segeln je Saison, dazu geplante. Kennzahlen aus der Vakaros Analyse stehen an der Einheit und im Verlauf; `../#s=<Kennung>` öffnet die Session.
- **Jahresplan laden:** Excel-Kalender (.xlsx) mit Datumszeile je Monat, farbigen Balken und Farblegende; Vorschau vor dem Übernehmen, nur lokal.
  Neu berechnet werden nur künftige, unveränderte Plan-Einheiten (`auto`); Eigenes, Geändertes und Erledigtes bleibt.
- **Verlauf:** Energie, Belastung, Form, Schlaf, Nährstoffe, Blutwerte, CSV-Export.

| Datei | Inhalt |
|---|---|
| `js/calc.js` | Alle Rechnungen (ohne DOM, in Node testbar) |
| `js/foods.js`, `js/barcode.js`, `js/ai.js` | Lebensmittel und Tabellen-Import, EAN-Leser und Open Food Facts, KI-Erkennung |
| `js/recipes.js`, `js/kitchen.js`, `js/race.js`, `js/plan.js`, `js/yearplan.js` | Rezeptsammlung mit Allergenen und Auswahl, Essensplan und Einkauf, Wettkampftag, Trainingsplan, Jahresplan aus Excel (alles ohne DOM) |
| `js/link.js` | Verknüpfung mit Vakaros, Garmin, Intervals.icu |
| `js/stats.js` | Statistik einer Aktivität: Messkurven verdichten, Kennzahlen, Diagramme, Strecke (ohne DB und Netz) |
| `js/store.js` | IndexedDB `ernaehrung-training`, Backup (ohne Schlüssel), Änderungszeiten |
| `js/merge.js`, `js/sync.js` | Abgleich zwischen Geräten: Zusammenführen (ohne DOM) und verschlüsselter GitHub-Speicher |

Grenzen: Die eingebauten Nährwerte sind gerundete Richtwerte; genauer wird es mit der BLS-Tabelle (ZIP von blsdb.de, Import unter „Mehr“).
Die App ersetzt keine Beratung. Beide Service Worker löschen nur Caches mit eigenem Präfix (`va-`, `et-`).

## Offene Punkte / Ideen

- Calypso: Vorzeichen und Bezug des scheinbaren Windwinkels mit einer echten Datei prüfen
  (angenommen wird: Grad im Uhrzeigersinn ab Bug). CSV-Spaltennamen für Wind (`awa`, `aws_kts`) ggf. anpassen.
- Startlinie und Race-Timer aus VKX (`0x04`/`0x05`) für die Startanalyse anzeigen.
- Polar nach Windstärke-Klassen, sobald Calypso-Daten vorliegen.
- Später optional: mit Capacitor als native iPad/Mac-App verpacken (dafür ist ein Apple-Entwickler-Account nötig).

## ✨ Neue Ansicht (abschaltbar)
- Knopf **✨ Neu** oben rechts: an = Übersicht mit Erkenntnissen in Worten, Rennen-Auswahl für alle Reiter, Manöver-Ampel; aus = alles wie vorher.
- Code: `js/insights.js` (Rechnungen) und der Block „Neue Ansicht“ in `js/app.js`, CSS-Block am Ende von `css/app.css`. Zum endgültigen Entfernen diese Teile löschen.

## Schneiden
- „✂ Schneiden“ auf der Session-Karte: Editor mit Zeitleiste und Karte; Abschnitte aus Startschüssen, an Pausen oder von Hand, je mit Name.
- Zeitgleiche Sessions (Boote, Garmin-only) werden mitgeschnitten; je Abschnitt und Session ein neuer Datensatz mit `range: [ms, ms]`
  (Originaldatei `raw` unverändert, `loadSession` beschneidet über `cropTrack` in `js/cut.js`). Videos als Verweis (`blobId`), Puls-Dateien und Starts im Zeitraum gehen mit.

## Kalorien & Co. (Garmin FIT)
- FIT „session“: Kalorien (11), Ruhekalorien (196), Schweißverlust ml (178), Trainingseffekt aerob/anaerob (24/137, ÷10), Trainingsbelastung (168, ÷65536), Hauptnutzen (188);
  Nachricht 140 Feld 9: Erholungszeit (min, inoffiziell); record Feld 143: Body Battery (inoffiziell). TCX: Summe `<Calories>`.
- Anteil für Session/Wettfahrt: Gesamtwert × Anteil der pulsgewichteten Zeit (Verlauf nach Keytel), kein eigenes Schätzen ohne Uhrwert.

## Start
- Reiter „🏁 Start“: Startschüsse aus der Atlas-Startuhr (VKX, Timer-Ereignis 3), sonst von Hand gesetzt (`rec.starts`).
- Je Start: Speed beim Schuss (% Ziel-Speed), Beschleunigung der letzten 10 s, Zeit bis 90 % Ziel-Speed, gutgemachte Höhe nach 30 s / 1 min / 3 min,
  Ø VMG der ersten Minute, erste Wende; Diagramm −60 … +180 s mit Karte; zeitgleiche Boote: Luv-/Querabstand beim Schuss, nach 1 und 3 min.
- Keine Startlinie nötig (wird nicht angepingt).
- Start von Hand: Uhrzeit mit Sekunden eintippen oder auf Zeitleiste / Track wählen, ±1 s / ±10 s.

## Video (Handy, GoPro, Insta360)

- Reiter „🎬 Video“: Videos zur geöffneten Session hinzufügen. Die Aufnahmezeit wird aus der MP4/MOV-Datei gelesen
  (`js/video.js`: Apple-Aufnahmezeit mit Zeitzone, sonst `mvhd`; GoPro-Ortszeit wird um die Gerätezeitzone korrigiert).
- Video, Karte und Zeitleiste laufen synchron; Einblendung mit Speed, VMG, Krängung, TWA, Puls; Zeitlupe.
- „Synchronisieren“: Video-Moment und Track-Moment (z. B. Wende) gleichsetzen; Feinabgleich ±1 s / ±1 h.
- Weitere Boote (zeitgleiche Sessions) per Haken einblenden: Track in Bootsfarbe (Helligkeit = Speed), Werte in der Einblendung, Zeitleisten gekoppelt darunter.
- Track auf der Karte: gefahrener Teil bunt, kommender grau; Schalter „◐ Zukunft grau“ blendet das aus.
- „🔗 Kartenausschnitt“: Zeitleiste ↔ Video-Karte gekoppelt (wie in Karte und Vergleich).
- „🎬 Videos dieses Tages“: alle zu Sessions dieses Tages hochgeladenen Videos auflisten und per Haken in die aktuelle Session übernehmen
  (verknüpft, nicht kopiert – die Datei wird erst gelöscht, wenn keine Session sie mehr nutzt).
  Darin „＋ Weitere Videos hochladen“: beliebig viele Clips auf einmal, jeder wird automatisch der Session zugeordnet, zu deren Zeit er aufgenommen wurde.
- Vergleich: „✂ Nur Zeitleisten-Bereich“ zeigt auf der Karte nur den auf den Zeitleisten sichtbaren Zeitraum; unter Ladder, Speedtest,
  Wendenvergleich und Wenden-Diagrammen je eine ausklappbare Karte mit genau dem dort gezeigten Abschnitt (Cursor folgt dem Diagramm);
  „🎬 Video dazu“ spielt vorhandene Videos dieses Abschnitts synchron daneben (Boote fahren auf der Karte mit).
- „🎬 Video-Speicher“ (Sessions): alle Videodateien mit Größe; nur Datei löschen (Zuordnung bleibt) oder ganz löschen; Warnung bei fast vollem bzw. nicht dauerhaft geschütztem Speicher.
- „⇉ Versatz übertragen“: Versatz eines synchronisierten Clips auf andere Clips desselben Tages übernehmen (vorausgewählt: gleiche Kamera-Marke, gleiches Boot); wird nach dem Synchronisieren automatisch angeboten.
- „🎞 Nur Video-Bereich“: Karte zeigt nur den Track-Abschnitt (aller Boote) und die Manöver, die das aktuelle Video abdeckt.
- Weitere Boote: Karte hält beim Abspielen alle Boote im Bild; Hover/Wischen auf den Zeitleisten zeigt alle Boote an dieser Stelle.
- Manöver im Video: Kennzahlen der laufenden Wende/Halse (−15 … +30 s) unter der Zeitleiste, mit passendem Manöver der weiteren Boote.
- „⚖ Manöver-Vergleich“: zwei Manöver mit Video untereinander (Video + Track je Zeile), Kennzahlen links/rechts;
  beide Videos synchron, ausgerichtet auf „Bug durch den Wind“ (Regler −15 … +30 s, 0,25×/0,5×/1×).
  Je Video eigener Versatz („Nur dieses Video“: ±0,1 s / ±1 s / Regler ±15 s), auf Wunsch dauerhaft als Video-Versatz speicherbar.
- Videos liegen in IndexedDB (Store `videos`), nicht im Backup. Dasselbe Video (Name, Größe, Aufnahmezeit) wird nicht doppelt gespeichert.
- Ist die Zeitzone im Video bekannt (iPhone), wird die Zeit nie verschoben; „Alle Videos“ nutzt nur plausible Korrekturen (`plausibleFixes`).

## Tests

Automatisch bei jedem Push auf GitHub (Reiter „Actions“, Workflow `Tests`). Lokal (Mac):

```bash
npm install
npx playwright install chromium
npm run test:all
```

- `npm test` – Rechen-Tests ohne Browser (Sekunden): Wind, Wenden/Halsen, Kompass- und GPS-Prüfung, Startschüsse und
  Start-Kennzahlen, Uhrzeit-Eingabe, Speedtest, Garmin-FIT (Puls, Kalorien, Body Battery, Zuordnung, Anteile je Wettfahrt).
- `npm run test:browser` – bedient die App in Chromium (ca. 1–2 min): alle Reiter in beiden Modi, Datenqualität, Vergleich mit
  Abschnittskarten, Start von Hand setzen, Garmin-Uhr, Video (Manöververgleich, Videos unter den Karten, Speicher-Übersicht).
  Jeder JavaScript-Fehler der App lässt den Test fehlschlagen. Videotests nur mit installiertem `ffmpeg` (`brew install ffmpeg`).
- `test/ernaehrung.test.mjs` und `test/browser/ernaehrung.test.mjs` prüfen die Kombüse; KI, Open Food Facts und Intervals.icu sind nachgestellt.
- Testdaten werden künstlich erzeugt (`test/gen-data.mjs` → `test/data/synth/`, nicht eingecheckt): zwei Boote, kaputter Kompass,
  GPS-Lücken, Garmin-Uhr mit Brustgurt, zwei Videos. Eigene Messdaten gehören nicht ins Repository.
- `node test/run.mjs <datei>` gibt die Analyse einer echten Datei als Text aus; `node test/make-fit.mjs` baut FIT-Dateien.

## Release

- `VERSION` in `sw.js` **bei jeder Veröffentlichung** hochzählen: Der Service Worker liefert die App immer komplett aus dem Cache
  dieser Version. Ohne neue Nummer bekommen Nutzer die Änderungen nicht.

## Manöver: Beste / Schwächste

- Je drei beste und schwächste Manöver (verlorene Meter) mit Begründung gegenüber dem Median, Karte, Wiedergabe (2×) und Video.

## Vergleich: Zeitleisten, Helligkeit, Wendenvergleich

- Tracks in Bootsfarbe, Helligkeit = Speed (gemeinsame Skala).
- Bis zu 8 Boote gleichzeitig; ab 3 Booten stehen die Kennzahlen in voller Breite unter der Karte.
- Zeitgleiche Boote: Zeitleisten übereinander, Cursor und Zoom gekoppelt, Cursor zeigt alle Boote auf der Karte.
- Wendenvergleich: je Boot ein Manöver wählen (automatische Paarung bei zeitgleichen Booten), Tabelle mit Differenz und Verläufe übereinander.

## Speedtest (Vergleich)

- `js/start.js`: Startschüsse (Atlas-Startuhr / von Hand) und Kennzahlen rund um den Start, Positionen zeitgleicher Boote.
- `js/player.js`: gemeinsamer Video-Baustein (Laden/Freigeben, Springen, „kein Video“-Hinweis, synchrone Uhr) für Video-Reiter, Video-Manöververgleich und die Videos unter den Karten.
- `js/speedtest.js`: Abschnitte, in denen zwei zeitgleiche Boote < 400 m auseinander auf gleichem Kurs/Bug ohne Manöver segeln (≥ 20 s).
  Gewinn in m/min über lineare Regression der relativen Position – in Windrichtung (VMG), entlang des Kurses (vorne) und quer dazu (Höhe).
