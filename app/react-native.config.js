// The car's player is Android's only for now: CarPlay is put off, so the iPhone build stays without it
// (docs/reader/car.md).
module.exports = {
  dependencies: {
    'react-native-audio-browser': { platforms: { ios: null } },
    'react-native-nitro-modules': { platforms: { ios: null } },
  },
};
