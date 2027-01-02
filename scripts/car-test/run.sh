#!/bin/bash
# On the emulator: installs both APKs, turns the screen off, runs CarTest and shows its lines.
cd "$(dirname "$0")/../../app/android/app/build/outputs/apk" || exit 1
adb install -r release/app-release.apk && adb install -r androidTest/release/app-release-androidTest.apk || exit 1
adb logcat -c
adb shell input keyevent 223
adb shell am instrument -w com.maxua.chytai.test/androidx.test.runner.AndroidJUnitRunner | tee /tmp/instrument.txt
adb logcat -d | grep -E "CARTEST|ReactNativeJS|AndroidRuntime|FATAL|audiobrowser|AudioBrowser" | tail -150
grep -q "^OK" /tmp/instrument.txt
