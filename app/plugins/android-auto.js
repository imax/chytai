// Android Auto: the app is a media app for the car (docs/reader/car.md). The player's library brings its service and
// permissions in its own manifest; the app only has to say so.
const fs = require('fs');
const path = require('path');
const { withAndroidManifest, withDangerousMod, AndroidConfig } = require('expo/config-plugins');

module.exports = (config) => withDangerousMod(
  withAndroidManifest(config, (c) => {
    const app = AndroidConfig.Manifest.getMainApplicationOrThrow(c.modResults);
    AndroidConfig.Manifest.addMetaDataItemToMainApplication(app, 'com.google.android.gms.car.application', '@xml/automotive_app_desc', 'resource');
    return c;
  }),
  ['android', async (c) => {
    const dir = path.join(c.modRequest.platformProjectRoot, 'app/src/main/res/xml');
    await fs.promises.mkdir(dir, { recursive: true });
    await fs.promises.writeFile(path.join(dir, 'automotive_app_desc.xml'), '<?xml version="1.0" encoding="utf-8"?>\n<automotiveApp>\n  <uses name="media" />\n</automotiveApp>\n');
    return c;
  }],
);
