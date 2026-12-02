# RMTECH Extrusion SCADA Demo — V4

Static, browser-only industrial SCADA demonstration for **RMTECH** (Ronak Makwana, Founder & Technology Director).
Complete 11-station extrusion line mimic, alarm management, production / energy monitoring and reports.

> **SIMULATION MODE · DEMO DATA ONLY · NO LIVE MACHINE CONNECTION.**
> Every value is generated in the browser. No PLC, MQTT, database, server or API is used, and nothing here can control machinery.

## Stations (fixed left → right order)
1 Main Extruder · 2 Co-Extruder · 3 Die Head · 4 Vacuum Tank · 5 Spray Tank · 6 Laser Printer · 7 Haul-Off · 8 Caterpillar Track · 9 Cutter · 10 Tilting Unit · 11 Coiler

## Pages
Overview · Line Mimic · Process · Production · Energy · Alarms · Reports · Machines (direct links: `#mimic`, `#alarms` …)

## Files
```
index.html      page shell
styles.css      all styling (no external fonts/images)
app.js          configuration, simulation, alarm engine, SVG mimic, pages
assets/         RMTECH logo (full + small), favicons, identity image
CNAME           demo.rmtech.in (keeps the custom domain when files are replaced)
.nojekyll       tells GitHub Pages to serve files as-is
```

## How the simulation works
One state object `S` drives everything. Line speed is the common reference: haul-off, caterpillar track, laser marking, cutter cycles, coil winding and production counts all derive from it. Pipe, belts, rollers, melt flow and coil rotate at speeds computed from `S`.
Demo setpoints (line speed, cut length, coil length, targets, temperatures, thresholds) are in `CFG` at the top of `app.js`.
Stations are defined in the `MACH` list; read-outs in `RD`. Adding machines/lines means extending those configuration objects.

**Alarms** are derived from thresholds on the simulated values. The *Demo fault generator* (Line Mimic and Alarms pages) injects physical disturbances (e.g. zone-4 over-temperature) so alarms appear naturally. Rules: warnings close when cleared **and** acknowledged; critical alarms are latched — acknowledge any time, **Reset** only once the condition has cleared.

## Deploy to GitHub Pages
See the upload instructions delivered with this package. Upload the **contents** of this ZIP (not the ZIP, not an extra folder) to the repository root.

## Known limitations
- Data is simulated and not stored; reloading the page restarts the session. Earlier shifts/hours are illustrative.
- Cut-to-length transfer (Cutter → Tilting Unit) and coil winding are shown as parallel take-off functions of one line; real lines usually use one or the other. Layout is illustrative, not to scale.
- Faults do not trip the simulated line.
- The mimic uses CSS `zoom` for scaling (Chrome, Edge, Safari, Firefox 126+).
