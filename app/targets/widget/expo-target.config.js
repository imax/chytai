// The Home Screen and Lock Screen widget «Читаю зараз» (Max 2026-12-15, variant Б of canvas 1V4Vpo5z6panz1YYtiRoNZ).
// @bacons/apple-targets links this folder into the Xcode project at prebuild; the app's App Group (app.json
// ios.entitlements) is mirrored here, so the shell (App.js) can write the book the widget shows.
/** @type {import('@bacons/apple-targets/app.plugin').ConfigFunction} */
module.exports = (config) => ({
  type: "widget",
  name: "ChytaiWidget",
  displayName: "Chytai",
  bundleIdentifier: ".widget",
  deploymentTarget: "17.0",
  frameworks: ["SwiftUI", "WidgetKit"],
  colors: {
    $accent: { color: "#9a6418", darkColor: "#d9a35a" },
    $widgetBackground: { color: "#f7f4ee", darkColor: "#1a1916" },
  },
  entitlements: {
    "com.apple.security.application-groups": config.ios.entitlements["com.apple.security.application-groups"],
  },
});
