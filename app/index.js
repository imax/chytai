import { registerRootComponent } from 'expo';

import './car'; // before the page and without it: the car starts the app with no screen
import App from './App';

// registerRootComponent calls AppRegistry.registerComponent('main', () => App);
// It also ensures that whether you load the app in Expo Go or in a native build,
// the environment is set up appropriately
registerRootComponent(App);
