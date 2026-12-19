# Gabel’s Geflügelhof – Website

Einfache statische Website (reines HTML + eine CSS-Datei, kein Build-Schritt, keine Frameworks, keine externen Schriften/CDNs/Tracker) für Gabel’s Geflügelhof in Möckmühl-Bittelbronn.

## Dateien

Die Website liegt im Ordner `page/`:

- `index.html` – Startseite (Produkte, Hühner, Hofladen, Verkaufswagen, Verkaufsautomaten, Anfahrt, Kontakt)
- `impressum.html`, `datenschutz.html` – Rechtstexte
- `404.html` – Fehlerseite (nutzt absolute Pfade `/assets/...`; bei Betrieb unter einem Projekt-Unterpfad `user.github.io/repo/` diese Pfade um `/repo` ergänzen)
- `assets/css/style.css`, `assets/img/*.svg` – Gestaltung und eigene SVG-Grafiken
- `robots.txt`, `sitemap.xml` – Basis-URL ist `https://gabels-gefluegelhof.de/`; bei anderer Domain/Unterpfad anpassen
- `.nojekyll` – deaktiviert Jekyll auf GitHub Pages
- `tools/google-maps/` – Bun/TS-Skript, das die Verkaufsautomaten aus `locations.toml` mit Google Maps (Google Business Profile) abgleicht; siehe [`tools/google-maps/README.md`](tools/google-maps/README.md)

Alle Links auf den Seiten sind relativ, die Seite funktioniert also unter einem Projekt-Unterpfad wie auch unter der eigenen Domain.

## Veröffentlichen mit GitHub Pages

1. Repository auf GitHub anlegen und die Dateien in den Branch `main` pushen.
2. Im Repository: **Settings → Pages → Build and deployment → Source: „GitHub Actions“**.
3. Der Workflow `.github/workflows/publish.yml` veröffentlicht den Ordner `page/` bei jedem Push auf `main` (und manuell über „Run workflow“). Nach kurzer Zeit ist die Seite unter `https://<benutzer>.github.io/<repo>/` erreichbar.

### Eigene Domain gabels-gefluegelhof.de

Die Domain löst aktuell **nicht auf**. Deshalb wurde die Datei `CNAME` bewusst **nicht** angelegt. Sobald die Domain registriert und erreichbar ist:

1. DNS-Einträge setzen:
   - A-Records für die Apex-Domain: `185.199.108.153`, `185.199.109.153`, `185.199.110.153`, `185.199.111.153`
   - optional AAAA-Records laut [GitHub-Dokumentation](https://docs.github.com/de/pages/configuring-a-custom-domain-for-your-github-pages-site) (IPv6-Adressen dort nachschlagen)
   - für `www`: ein CNAME-Eintrag auf `<benutzer>.github.io`
2. Im Repository eine Datei `page/CNAME` mit dem Inhalt `gabels-gefluegelhof.de` anlegen (oder die Domain unter Settings → Pages eintragen).
3. Unter Settings → Pages „Enforce HTTPS“ aktivieren.

## Offene Platzhalter (TODO)

Alle fehlenden Angaben sind im Quelltext mit `<!-- TODO: ... -->` markiert. Finden mit:

```
grep -rn TODO page
```

Zu ergänzen sind:

- Öffnungszeiten des Hofladens (`index.html`)
- Genaue Standorte der drei Verkaufsautomaten (Bittelbronn, Roigheim, Allfeld) sowie Zugangszeiten / Zahlungsmöglichkeiten (auch in `tools/google-maps/locations.toml` eintragen)
- Haltestellen und Zeiten des Verkaufswagens (vorbereitete, auskommentierte Tabelle Tag / Ort / Uhrzeit in `index.html`)
- Preise / weitere Produkte (`index.html`)
- E-Mail-Adresse (`index.html`, `impressum.html`, `datenschutz.html`)
- USt-IdNr., falls vorhanden (`impressum.html`)
- Hofgeschichte / Gründungsjahr, optional (`index.html`)
- Vorschaubild `og:image`, optional (`index.html`)
- Impressum und Datenschutzerklärung vor Veröffentlichung auf Richtigkeit prüfen (Hinweis als Kommentar am Anfang von `impressum.html`)

## Recherchequellen

- https://mein-bauernhof.de/verkaufstelle/gabels-gefluegelhof-hofladen-771470
- http://www.staedteundgemeinden.tv/firma/items/gefluegelhof-gabel.html
- https://www.hofladenfinder.org/farmshop/details/gabels-gefluegelhof-hofladen-in-moeckmuehl-bittelbronn__50041
- https://www.moeckmuehl.de/unsere-stadt/teilorte/bittelbronn

## Gestaltung

Farben und Schrift orientieren sich am Schild „Gabel’s Eier-Automat“ (Rot mit gelber Schrift). Die Überschriften-Schrift **Fredoka** liegt lokal unter `assets/fonts/` (SIL Open Font License, siehe `assets/fonts/OFL.txt`) – es werden keine Schriften von externen Servern geladen. Das Huhn (`assets/img/hen.svg`) ist eine eigene, vereinfachte Strichzeichnung.
