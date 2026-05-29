# Skin Twin Prototype

React-Prototyp fuer einen Human-Digital-Twin-Testablauf rund um Hautveraenderungen. Die App nutzt die Kamera, erkennt in einem Demo-Modus blaue Marker oder Klebepunkte, gibt ein akustisches Signal aus und speichert automatisch ein Foto.

## Was der Prototyp schon kann

- Live-Kamerabild mit Rueckkamera-Praferenz auf Android.
- Analyse des Kamerabilds direkt im Browser/WebView per Canvas.
- Leichte Canvas-basierte HSV-Erkennung fuer blaue Marker und Klebepunkte.
- Tonsignal ueber die Web-Audio-API.
- Haptisches Suchfeedback per Vibration: schwache Treffer pulsieren langsam, bessere Treffer schneller.
- Automatische Burst-Aufnahme bei stabilem, scharfem Treffer: Die App nimmt 5 Bilder in ca. 1 Sekunde auf und speichert das schaerfste.
- Positionshilfe: Der Marker darf fuer die Ausloesung nicht am Bildrand abgeschnitten sein und soll grob mittig liegen; er muss nicht exakt im Zielkreis sitzen.
- Vorbereitung fuer Android Studio ueber Capacitor.

## Schnellstart lokal

```bash
npm install
npm run dev
```

Danach die Vite-URL im Browser aufrufen und den Kamerazugriff erlauben.

## Android Studio / reales Android-Geraet

1. Abhaengigkeiten installieren:

```bash
npm install
```

2. Web-Build erzeugen:

```bash
npm run build
```

3. Android-Projekt erzeugen und synchronisieren:

```bash
npx cap add android
npm run android:sync
```

4. Das Verzeichnis `android/` in Android Studio oeffnen.
5. App auf einem angeschlossenen Android-Geraet starten.

`npm run android:sync` baut die Web-App jetzt automatisch neu und kopiert danach alles ins Android-Projekt.

## Marker-Test auf dem Geraet

- Nutze am besten kleine Marker in kraeftigem Blau oder Koenigsblau.
- Starte die Kamera und halte den Marker kurz ins Suchfenster.
- Der Detektor sucht bewusst nur noch nach Blau im HSV-Farbraum, damit Haut/Arm deutlich seltener ausloest.
- Das haptische Feedback arbeitet wie ein Suchmodus: langsamer Puls ohne Treffer, dichtere kurze Pulse bei erkanntem Marker.
- Wenn der Marker zu weit am Rand ist, zeigt die App eine Richtung wie `Kamera nach oben links`; haptisch werden die Beeps dichter, je besser die Position ist.
- Der Live-Scan vermeidet bewusst schwere OpenCV/WASM-Arbeit im Android-WebView-Hauptthread, damit Touches und Buttons nicht einfrieren.

## Hinweis zu Android-Berechtigungen

Falls Android Studio nach dem ersten `cap add android` kein Kamera-Popup zeigt, pruefe in `android/app/src/main/AndroidManifest.xml`, ob die Kamera-Berechtigung gesetzt ist:

```xml
<uses-permission android:name="android.permission.CAMERA" />
<uses-permission android:name="android.permission.VIBRATE" />
<uses-feature android:name="android.hardware.camera.any" android:required="false" />
```

## Demo statt Medizinprodukt

Der aktuelle Detektor ist bewusst ein technischer Demo-Modus. Fuer echte Hautveraenderungen sollte spaeter ein validierter Bilddetektor, ein On-Device-Modell oder eine medizinisch gepruefte Pipeline angeschlossen werden.

## Java-Hinweis fuer Android Studio

Das Projekt patcht die von Capacitor generierten Gradle-Dateien automatisch auf Java-17-kompatible Werte. Das ist hilfreich, wenn lokal nur Java 17 oder 20 installiert ist.

## Android-Studio-Kompatibilitaet

Das Android-Projekt ist auf Android Gradle Plugin 8.6.0 und Gradle 8.7 ausgerichtet. Das passt zu Android-Studio-Versionen, die AGP 8.7.x noch nicht unterstuetzen.
