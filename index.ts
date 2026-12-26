import { registerRootComponent } from 'expo';

import App from './App';
import { installGlobalErrorHandlers } from './src/lib/errorLog';

// Before the first render, so nothing that goes wrong goes unrecorded.
installGlobalErrorHandlers();

// registerRootComponent calls AppRegistry.registerComponent('main', () => App);
// It also ensures that whether you load the app in Expo Go or in a native build,
// the environment is set up appropriately
registerRootComponent(App);
