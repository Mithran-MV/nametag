#!/bin/bash
# Fetches the city data for the private visit count's map (ADR-0011) into server/.state/geo, or the directory given:
#   - DB-IP City Lite: this month's IP-to-city database (last month's if this month's is not out yet).
#     About 60 MB to download, 125 MB unpacked. CC BY 4.0, https://db-ip.com
#   - GeoNames cities15000: the world's cities of 15,000 people or more, about 3.4 MB. CC BY 4.0, https://www.geonames.org
# Both are checked (server/src/geo-install.ts) before they replace what is there. The server opens them when it starts,
# so restart it afterwards. Downloads go to a fresh temporary directory, removed at the end.
# Usage: scripts/geo-update.sh [dir]
set -euo pipefail
ROOT=$(cd "$(dirname "$0")/.." && pwd)
DIR=${1:-$ROOT/server/.state/geo}
mkdir -p "$DIR"
chmod 700 "$DIR"
# One run at a time: a second would write over the first's files mid-install.
LOCK="$DIR/.update-lock"
mkdir "$LOCK" 2>/dev/null || { echo "another update is running ($LOCK exists; remove it if none is)"; exit 1; }
TMP=$(mktemp -d)
trap 'rm -rf "$TMP" "$LOCK"' EXIT

fetch() { curl -sSf --max-time 900 --retry 2 -o "$2" "$1"; }

THIS=$(date -u +%Y-%m)
LAST=$(date -u -d "$(date -u +%Y-%m-01) -1 month" +%Y-%m 2>/dev/null || date -u -v1d -v-1m +%Y-%m)
GOT=""
for M in "$THIS" "$LAST"; do
  if fetch "https://download.db-ip.com/free/dbip-city-lite-$M.mmdb.gz" "$TMP/city.mmdb.gz"; then GOT=$M; break; fi
done
test -n "$GOT" || { echo "could not download DB-IP City Lite for $THIS or $LAST"; exit 1; }
gunzip -t "$TMP/city.mmdb.gz"
gunzip "$TMP/city.mmdb.gz"

fetch https://download.geonames.org/export/dump/cities15000.zip "$TMP/cities15000.zip"
unzip -p "$TMP/cities15000.zip" cities15000.txt > "$TMP/cities15000.txt"

cd "$ROOT"
node --import tsx server/src/geo-install.ts "$TMP/city.mmdb" "$TMP/cities15000.txt" "$DIR"
echo "$(date -u +%FT%TZ) DB-IP City Lite $GOT" >> "$DIR/update.log"
