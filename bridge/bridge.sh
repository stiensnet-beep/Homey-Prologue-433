#!/bin/sh
# Reads rtl_433 JSON events (one per line) from stdin and posts the Prologue
# ones to the Homey app. Needs HOMEY_HOST and HOMEY_TOKEN (see .env.example).
if [ -z "$HOMEY_HOST" ] || [ -z "$HOMEY_TOKEN" ]; then
  echo "HOMEY_HOST and HOMEY_TOKEN must be set (see .env.example)" >&2
  exit 1
fi
url="http://${HOMEY_HOST}/api/app/com.stiensnet.prologue433/reading"
while IFS= read -r line; do
  case "$line" in
    *'"Prologue'*) ;;
    *) continue ;;
  esac
  wget -q -O /dev/null -T 10 \
    --header "Authorization: Bearer ${HOMEY_TOKEN}" \
    --header "Content-Type: application/json" \
    --post-data "$line" "$url" || echo "POST to Homey failed: $line" >&2
done
