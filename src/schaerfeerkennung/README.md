# Schaerfeerkennung

Dieses Modul uebernimmt die Schaerfe-Logik aus
`/Users/timodalhoff/Downloads/Human_Digital_twin-main.zip`.

Der Kern liegt in `sharpness.ts`: Der sichtbare Zielkasten der Kamera wird in
echte Videokoordinaten umgerechnet, auf ein Canvas kopiert, in Grauwerte
umgerechnet und mit einer Laplacian-Varianz bewertet. Zusaetzlich werden
Belichtung und Kontrast im gleichen Kasten geprueft.

Der Kamera-Hook wertet mehrere Frames in Folge aus, damit der Aufnahmebutton
erst bei stabiler Schaerfe und guter Bildqualitaet im Zielkasten freigegeben
wird.
