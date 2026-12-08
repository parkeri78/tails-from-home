#!/bin/bash
# Sends apps-script/*.gs to Google Apps Script and makes a new version on the live web app (same URL).
# Usage: ./deploy-apps-script.sh "what changed"
cd "$(dirname "$0")" && clasp push -f && clasp deploy -i AKfycbxJBUJ-8a0ofYSo9jhqiLMnj_oE1RIK9wWEuoke_GNIo5TAZwLXFtSX9T273qJxyWrD -d "${1:-update}"
