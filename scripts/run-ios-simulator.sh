#!/usr/bin/env bash
# `pnpm ios` always targets a simulator, never a paired iPhone.
# Override the model with: IOS_SIMULATOR="iPhone 17" pnpm ios
set -euo pipefail

SIMULATOR="${IOS_SIMULATOR:-iPhone 17 Pro}"

UDID="$(xcrun simctl list devices available | grep -F "    $SIMULATOR (" | head -1 | sed -E 's/.*\(([0-9A-F-]{36})\).*/\1/')"
if [[ -z "$UDID" ]]; then
  echo "error: simulator \"$SIMULATOR\" not found. Available:" >&2
  xcrun simctl list devices available | grep -E "iPhone|iPad" >&2
  exit 1
fi

xcrun simctl boot "$UDID" 2>/dev/null || true   # already booted is fine

SIMULATOR_APP="$(xcode-select -p)/Applications/Simulator.app"
if [[ -d "$SIMULATOR_APP" ]]; then
  open "$SIMULATOR_APP" --args -CurrentDeviceUDID "$UDID"
  exec npx react-native run-ios --udid "$UDID" "$@"
fi

# Xcode 27 replaced Simulator.app with DeviceHub.app, and `react-native run-ios`
# still opens Simulator.app, so build, install and launch directly.
# Metro is not started here: run `pnpm start` in another terminal.
# Extra arguments go to xcodebuild on this path.
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DERIVED="$ROOT/ios/build/DerivedData"
APP="$DERIVED/Build/Products/Debug-iphonesimulator/vnvsiteapp.app"

open "$(xcode-select -p)/../Applications/DeviceHub.app"

xcodebuild -workspace "$ROOT/ios/vnvsiteapp.xcworkspace" -scheme vnvsiteapp \
  -configuration Debug -destination "id=$UDID" -derivedDataPath "$DERIVED" \
  -quiet "$@" build

xcrun simctl install "$UDID" "$APP"
xcrun simctl launch "$UDID" "$(/usr/libexec/PlistBuddy -c 'Print CFBundleIdentifier' "$APP/Info.plist")"
