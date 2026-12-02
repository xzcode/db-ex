#!/usr/bin/env bash
set -euo pipefail

# A normal Electron smoke test does not prove macOS code signing.
app="$(pwd -P)/release/mac-arm64/DB EX.app"
if [[ ! -d "$app" ]]; then
  echo "::error::Expected macOS ARM64 application bundle not found: $app"
  exit 1
fi
/usr/bin/codesign --verify --deep --strict --verbose=2 "$app"
/usr/bin/codesign -dv --verbose=4 "$app" 2>&1 | tee /tmp/db-ex-codesign.txt
if ! grep -Fq 'Signature=adhoc' /tmp/db-ex-codesign.txt; then
  echo "::error::DB EX bundle does not carry the required ad-hoc signature"
  exit 1
fi
plist="$app/Contents/Info.plist"
legacy_icon=$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIconFile' "$plist")
if [[ "$legacy_icon" != *.icns ]]; then legacy_icon+=".icns"; fi
if [[ ! -s "$app/Contents/Resources/$legacy_icon" ]]; then
  echo "::error::Custom ICNS application icon is missing from the app bundle"
  exit 1
fi
# The legacy ICNS fallback alone is insufficient on Tahoe.
icon_name=$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIconName' "$plist")
if [[ "$icon_name" != "Icon" || ! -s "$app/Contents/Resources/Assets.car" ]]; then
  echo "::error::Compiled Icon Composer asset catalog is missing"
  exit 1
fi
echo "Validated ad-hoc signature, native icon catalog and legacy fallback."
sw_vers
# Export the icon resolved by AppKit for the actual installed bundle.
mkdir -p release/icon-evidence
swift scripts/render-macos-icon.swift "$app" release/icon-evidence/dbex-system-icon.png
test -s release/icon-evidence/dbex-system-icon.png
