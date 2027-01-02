// The car's player on this phone (car-player.js): Android only for now, and only in a build that has the library
// (1.5.0 on); null elsewhere, CarPlay is put off (docs/reader/car.md).
import { Platform } from 'react-native';
import { makeCar } from './car-player';

const SERVER = 'https://chytai.fly.dev';
const NAME = 'chytai-car';

export const Car = Platform.OS === 'android' ? (() => {
  try {
    const lib = require('react-native-audio-browser');
    const Store = require('expo-secure-store');
    const car = makeCar({
      lib, server: SERVER, Xhr: XMLHttpRequest,
      store: { get: async () => JSON.parse((await Store.getItemAsync(NAME)) || '{}'), set: (v) => Store.setItemAsync(NAME, JSON.stringify(v)) },
    });
    car.setup();
    return car;
  } catch {
    return null; // an older build
  }
})() : null;
