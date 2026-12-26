module.exports = {
  assets: ['./src/assets/fonts'],
  dependencies: {
    // Live tracking is Android only.
    'react-native-background-geolocation': { platforms: { ios: null } },
  },
};
