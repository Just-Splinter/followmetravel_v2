module.exports = function (api) {
  api.cache(true);
  // No Reanimated / worklets plugin: motion uses React Native's Animated with the native driver
  // (src/lib/motion.ts), which keeps the Hermes bundle under the 4 MB budget (spec §7).
  return { presets: ['babel-preset-expo'] };
};
