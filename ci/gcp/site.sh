#!/usr/bin/env bash
# Cloud Build step that publishes site/ to https://openskydive.bot (see site.cloudbuild.yaml): the files live
# in bucket mars-crm-public-media under openskydive-site/, which the openskydive.bot edge serves. It runs from
# a checkout of the pushed commit when the push changed site/, and publishes main's newest site/, so a slow
# build of an older push never puts older pages back.
#
# Text files (pages, scripts, styles, SVG, JSON, XML, text) are stored gzip-compressed with Content-Encoding: gzip.
# Cloud Storage then sends the gzip bytes, with Vary: Accept-Encoding, to a client that accepts gzip, and
# decompresses them for one that does not. The Cache-Control below must not carry no-transform, which would send
# gzip to every client. Video, images and other binary files are stored as they are, so their sizes and ranges stay.
set -euo pipefail
changed=$(git cat-file -e "${BEFORE}^{commit}" 2>/dev/null && git diff --name-only "$BEFORE" "$SHA" || echo site/)
if ! grep -q '^site/' <<<"$changed"; then
  echo "site/ unchanged in ${BEFORE:0:7}..${SHA:0:7}: nothing to publish"
  exit 0
fi
git checkout -q origin/main
echo "publishing site/ of $(git rev-parse --short HEAD)"
dest=gs://mars-crm-public-media/openskydive-site
cache="public, max-age=300"
text_ext='html|js|mjs|css|svg|json|xml|txt|md|map|webmanifest'
text="^.*\.($text_ext)$"
binary="^(?!.*\.($text_ext)$).*$" # everything else (Python regex, as gcloud's --exclude takes)
gz=$(mktemp -d)
(cd site && find . -type f | grep -E "\.($text_ext)$" | while read -r f; do
  mkdir -p "$gz/${f%/*}"
  gzip -9 -n -c "$f" >"$gz/$f"
  touch -r "$f" "$gz/$f" # the source's mtime, so a later run skips a file that did not change
done)
# Each pass skips the other's files on both sides, so neither deletes what the other publishes.
gcloud storage rsync --recursive site "$dest" --exclude="$text" \
  --delete-unmatched-destination-objects --cache-control="$cache"
gcloud storage rsync --recursive "$gz" "$dest" --exclude="$binary" \
  --delete-unmatched-destination-objects --cache-control="$cache" --content-encoding=gzip
curl -fsS -o /dev/null https://storage.googleapis.com/mars-crm-public-media/openskydive-site/index.html
echo "published"
