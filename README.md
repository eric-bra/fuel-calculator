# Fuel-Calculator Web

Statische Webversion der Fuel-Calculator-Desktop-App. Die Website wird über GitHub Pages ausgeliefert; Produktbestand und Berechnungseinstellungen liegen gemeinsam in Supabase/PostgreSQL. Alle angemeldeten Teammitglieder sehen und bearbeiten denselben Bestand. Bestandsabbuchungen laufen über eine atomare Datenbankfunktion, damit zwei parallele Buchungen nicht denselben Vorrat überziehen.

## Enthaltene Funktionen

- Workoutbedarf aus Dauer und Intensität berechnen
- Manuelles Kohlenhydratziel in Gramm eingeben
- Produktauswahl nach Pulver, Gels und Snacks; Teilbarkeit wird ausschließlich durch eine hinterlegte Portionsgröße bestimmt
- Auswahl bestätigen und Vorrat atomar abbuchen
- Produktanlage mit dynamischen Feldern für Pulver, Gel, Riegel, Gummibärchen und Zählbares; Kategorie, Vorrat und KH pro Einheit werden daraus in die bestehende Datenbankstruktur berechnet
- Vorhandenen Vorrat ausschließlich über Kennnummer/Barcode plus Änderungsmenge (auch Kommazahlen) erhöhen oder reduzieren
- Barcode-Scan über ZXing im Browser: in der Lagerkorrektur wird der Scan ins Kennnummernfeld übernommen; im Formular „Produkt hinzufügen“ wird ein bekannter Barcode weiterhin um 1 Portion aufgestockt
- Intensitätsfaktoren und Kohlenhydrate pro Stunde gemeinsam speichern
- Änderungen über Supabase Realtime zwischen angemeldeten Nutzern synchronisieren; angeklickte Tabellenzeilen werden markiert
- SQLite-Bestand aus der Desktop-App mit `supabase/seed_products.sql` übernehmen

## Code-Struktur

- `site/product-domain.js` enthält Produktarten, Eingabeprüfung und Berechnungen für Portionsgrößen, Produktauswahl und Bestandskorrekturen.
- `site/app.js` enthält Oberfläche, Anmeldung, Supabase-Zugriffe und nach Ansicht gruppierte Ereignisbehandlung.
- `site/index.html` und `site/styles.css` definieren Struktur und Darstellung.

## Voraussetzungen

- Ein Supabase-Projekt als gemeinsame Datenbank
- Ein GitHub-Repository für die Website
- Für jedes Teammitglied ein Supabase-Anmeldekonto

GitHub Pages stellt nur die statische Oberfläche bereit. Die Datenbank und Anmeldung werden von Supabase bereitgestellt. Die Website enthält daher niemals einen Datenbank- oder `service_role`-Schlüssel. Der Supabase Publishable Key ist für Browser-Apps vorgesehen und darf öffentlich sein, sofern Row Level Security wie im SQL-Schema eingerichtet ist.

## Supabase einrichten

1. Erstelle ein Supabase-Projekt.
2. Öffne **SQL Editor** und führe `supabase/schema.sql` vollständig aus. Bei einem bereits eingerichteten Supabase-Projekt genügt `supabase/migrations/20261201_adjust_product_stock.sql`, damit die Bestandskorrektur verfügbar wird.
3. Führe anschließend `supabase/seed_products.sql` aus. Diese Datei enthält den beim Anlegen des Webprojekts vorhandenen Bestand aus der persistierten Desktop-Datenbank. Das Skript einmal ausführen; bestehende Barcodes werden übersprungen.
4. Lege unter **Authentication → Users** die Teamkonten an. Die Website bietet keine öffentliche Selbstregistrierung. Gib jedem Nutzer ein eigenes Passwort.
5. Kopiere die Projekt-URL und den **Publishable Key** aus den Supabase API-Einstellungen. Niemals den Secret- oder `service_role`-Key in die Website eintragen.

Das Schema aktiviert RLS und erlaubt angemeldeten Nutzern den gemeinsamen Zugriff auf Produkte und Einstellungen. `consume_products` zieht die ausgewählten Portionen innerhalb einer Transaktion ab. Für den Live-Abgleich werden Produkte und Einstellungen zur Realtime-Publikation hinzugefügt.

## Website konfigurieren

Trage die Projektwerte in `site/config.js` ein:

```js
window.FUEL_CONFIG = {
  supabaseUrl: "https://DEINE-PROJEKT-ID.supabase.co",
  supabasePublishableKey: "sb_publishable_…",
  zeroStockAccessCode: "DEIN-ANZEIGECODE"
};
```

URL und Publishable Key sind öffentliche Browser-Konfiguration, keine Geheimnisse. Der Anzeigecode für Produkte mit Bestand 0 ist ebenfalls im ausgelieferten JavaScript sichtbar und ist nur eine Bedienungsschranke; er ist keine Sicherheitsgrenze. Der tatsächliche Datenbankzugriff wird durch Login und RLS geschützt. Lass den Code leer, wenn du den Bestand-0-Toggle nicht verwenden willst.

Die `config.js`-Datei liegt bewusst im Projekt. Alternativ fragt die Seite beim ersten Öffnen nach URL und Publishable Key und speichert sie lokal im jeweiligen Browser. Für Teamgeräte ist die feste Konfiguration in `site/config.js` einfacher.

## Auf GitHub Pages veröffentlichen

1. Erstelle ein neues GitHub-Repository und lade den Inhalt dieses Projektordners auf den Branch `main` hoch.
2. Öffne im Repository **Settings → Pages** und wähle unter Build and deployment **GitHub Actions** als Quelle.
3. Der Workflow `.github/workflows/pages.yml` veröffentlicht automatisch den Inhalt von `site/` bei jedem Push auf `main`.
4. Warte auf den erfolgreichen Lauf unter **Actions**. Die Pages-URL steht anschließend im Deployment.
5. In Supabase unter **Authentication → URL Configuration** trägst du die Pages-URL als Site URL ein. Wenn du später Magic Links oder Passwort-Reset aktivierst, ergänze dort auch die passende Redirect URL.
6. Melde dich auf der Pages-Website mit einem der unter Supabase angelegten Konten an.

Zum lokalen Vorschauen:

```bash
cd site
python3 -m http.server 8000
```

Dann `http://localhost:8000` öffnen. Kamera-Zugriff erfordert HTTPS oder `localhost` und eine erteilte Browserberechtigung.

## Daten aus der Desktop-App übernehmen

In der Lagerverwaltung wird die Kennnummer beziehungsweise der Barcode als Produkt-ID verwendet. Bestandserhöhungen und -reduzierungen erfolgen dort mit einer separaten positiven Menge; eine Reduzierung unter 0 weist die Datenbank atomar zurück. Der initiale SQL-Seed wurde aus `~/Library/Application Support/Workout-Verpflegung/produkte.db` erstellt. Falls du die Desktop-App nach dem Projektstart weiter benutzt oder der Datenbestand inzwischen geändert wurde, exportiere den aktuellen Bestand erneut und aktualisiere `supabase/seed_products.sql` vor dem ersten Import. Beim Einspielen werden Produktkennnummern, Vorrat, Kategorie, Kohlenhydrate und optionale Portionsgrößen übernommen.

Die persönlichen Berechnungseinstellungen der Desktop-App werden nicht automatisch importiert. Standardwerte sind 80 g KH/Stunde, Faktor 0,4 für Grundlage und 1,0 für Intensiv; nach dem ersten Login lassen sie sich im Web gemeinsam anpassen.

## Hinweise

- GitHub Pages hostet nur statische Inhalte; Supabase muss erreichbar sein, damit Login, Bestand und Einstellungen funktionieren.
- Browser-Barcodescan erfordert eine HTTPS-Seite und Kamerafreigabe. Die Implementierung lädt ZXing bei Bedarf von jsDelivr.
- Die Zielmengen-Formel ist eine konfigurierbare Planungsannahme: Dauer × KH/Stunde × Intensitätsfaktor.
- Der Bestand-0-Code in `config.js` ist sichtbar und daher nicht für vertrauliche Autorisierung geeignet. Supabase-Konten und RLS sind die eigentliche Zugriffskontrolle.
