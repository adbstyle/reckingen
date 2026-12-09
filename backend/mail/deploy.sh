#!/bin/sh
# Lädt Code.gs ins Apps-Script-Projekt «Reckingen 27 Mailversand» und
# aktualisiert die bestehende Web-App (mail_url in Supabase bleibt gleich).
set -e
cd "$(dirname "$0")"
DEPLOYMENT=AKfycbwrr9iJeFyQSlgO4IMnfx7boNaAkkZXsyr2phj5et2pOyl80uW7qP1Lo9XEt19LQIaE
cp Code.gs /tmp/reckingen-mail-check.js && node --check /tmp/reckingen-mail-check.js
clasp push --force
clasp deploy --deploymentId "$DEPLOYMENT" --description "${1:-Mailversand}"
