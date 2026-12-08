#!/usr/bin/env bash
# Installs Khronos KTX-Software (toktx) from its official GitHub release, pinned by tag.
# Records the exact asset and its SHA-256 in .lab-cache/toktx.json. CI only.
set -euo pipefail
TAG="${KTX_TAG:-v4.3.2}"
mkdir -p .lab-cache
json=$(gh api "repos/KhronosGroup/KTX-Software/releases/tags/${TAG}")
name=$(echo "$json" | python3 -c "import sys,json; a=[x['name'] for x in json.load(sys.stdin)['assets'] if x['name'].endswith('.deb') and 'Linux' in x['name'] and ('x86_64' in x['name'] or 'amd64' in x['name'])]; print(a[0] if a else '')")
if [ -z "$name" ]; then
  echo "no Linux x86_64 .deb in ${TAG}; assets:"; echo "$json" | python3 -c "import sys,json; [print(' ',x['name']) for x in json.load(sys.stdin)['assets']]"; exit 1
fi
url=$(echo "$json" | python3 -c "import sys,json; print([x['browser_download_url'] for x in json.load(sys.stdin)['assets'] if x['name']=='$name'][0])")
curl -sSL -o ".lab-cache/$name" "$url"
sha=$(sha256sum ".lab-cache/$name" | cut -d' ' -f1)
sudo apt-get install -y -q "./.lab-cache/$name" >/dev/null
ver=$(toktx --version 2>&1 | head -1)
echo "installed $name ($sha): $ver"
python3 - "$TAG" "$name" "$sha" "$ver" <<'PY'
import json,sys
tag,name,sha,ver=sys.argv[1:5]
json.dump({"tool":"toktx (Khronos KTX-Software)","version":ver,"tag":tag,"releaseAsset":name,"sha256":sha},open(".lab-cache/toktx.json","w"),indent=2)
PY
