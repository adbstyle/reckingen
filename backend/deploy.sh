#!/bin/sh
# Lädt Code.gs ins Apps-Script-Projekt «Reckingen 27 Anmeldungen» und
# aktualisiert die bestehende Web-App (die URL in config.js bleibt gleich).
# Einmalig vorher: npm install -g @google/clasp, dann `clasp login` mit
# adrian.bader@gmail.com und die Apps Script API einschalten unter
# https://script.google.com/home/usersettings
set -e
cd "$(dirname "$0")"
DEPLOYMENT=AKfycbyy4ko03CmOMvF4xXdOFvjEqF3csigpCAhMKhUzZpMZvysgmTYf-jkgsAbpgEoT3jvkOg
cp Code.gs /tmp/reckingen-code-check.js && node --check /tmp/reckingen-code-check.js
clasp push --force
clasp deploy --deploymentId "$DEPLOYMENT" --description "${1:-Anmeldung 2027}"
