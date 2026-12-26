/**
 * @format
 */

import { AppRegistry, Platform } from 'react-native';
import App from './App';
import { name as appName } from './app.json';

// Location events must be handled even when Android starts the app unseen.
if (Platform.OS === 'android') {
  require('./src/tracking/register');
}

AppRegistry.registerComponent(appName, () => App);
