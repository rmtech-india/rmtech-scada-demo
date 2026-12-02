# RMTECH Extrusion SCADA Demo — Branded V3

A static, browser-based industrial SCADA demonstration portal for RMTECH.

## Features
- Five simulated assets: Extruder, Vacuum Tank, Haul-off, Cutter and Winder
- Plant overview, animated line mimic, process values, production, energy, alarms and reports
- Automatically changing demo values in the browser
- Official RMTECH chrome-and-electric-blue logo and founder identity
- Responsive layout for desktop, tablet and mobile
- Alarm CSV export
- No backend, PLC, MQTT broker, database or credentials required

## Important
All displayed values and alarms are **simulated demonstration data only**. This website does not connect to or control real machinery. Do not present the sample values as actual plant/customer data.

## Publish with GitHub Pages
1. Create a separate public repository named `rmtech-scada-demo` under `rmtech-india`.
2. Upload `index.html`, `styles.css`, `app.js`, and `README.md` to the repository root.
3. Upload the complete folder contents, including the `assets/` folder and `assets/rmtech-logo.png` brand asset.
4. In repository Settings → Pages, choose **Deploy from a branch**, branch `main`, folder `/ (root)`, then Save.
5. After GitHub Pages publishes the site, add the custom domain `demo.rmtech.in` in the Pages settings.
6. In Cloudflare DNS, create a CNAME record:
   - Type: `CNAME`
   - Name: `demo`
   - Target: `rmtech-india.github.io`
   - Proxy status: DNS only during initial GitHub Pages domain verification; enable proxy later only if the configuration is verified.
7. Wait for DNS and HTTPS certificate provisioning, then test `https://demo.rmtech.in`.

Do not edit or delete the DNS records or repository used by the existing `rmtech.in` website.


## V3 Machine Mimic upgrade
- Enhanced process-flow screen with line KPIs, five-asset flow layout and process detail cards.
- All mimic values are tied to the browser simulation and refresh automatically.
- Explicit demo-only disclaimer; no physical machine controls or live connections.
