#!/bin/sh
# Builds the browser version of XBill into web/dist.
# Requires Emscripten (brew install emscripten).
set -e
cd "$(dirname "$0")/.."

if [ -f config.h ]; then
	echo "config.h from a desktop build is in the way; run 'make distclean' first." >&2
	exit 1
fi

out=web/dist
gen=$(mktemp -d)
trap 'rm -rf "$gen"' EXIT
mkdir -p "$out"
: > "$gen/config.h"	# autoconf's settings only matter to the desktop builds

# -idirafter rather than -I: our strings.h must not hide the system <strings.h>.
emcc -O2 -Wall \
	-DUSE_WEB -DSCOREFILE='"/scores"' \
	-idirafter . -idirafter "$gen" \
	Bill.c Bucket.c Cable.c Computer.c Game.c Horde.c Network.c OS.c \
	Scorelist.c Spark.c UI.c util.c web.c \
	-sASYNCIFY -sFORCE_FILESYSTEM -sENVIRONMENT=web \
	--embed-file scores@/scores \
	-o "$out/xbill.js"

cp web/index.html web/style.css web/page.js \
	spritesheet/xbill-sheet.png spritesheet/xbill-sheet.json \
	spritesheet/AI.png "$out/"
cp -R spritesheet/wd "$out/"
echo "Built $out"
