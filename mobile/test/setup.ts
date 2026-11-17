// What Hermes, the app's JavaScript engine, may lack: the app must not rely on it.
const intl = Intl as unknown as Record<string, unknown>;
for (const name of ['RelativeTimeFormat', 'ListFormat', 'PluralRules', 'Segmenter', 'DisplayNames']) delete intl[name];
(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
(globalThis as Record<string, unknown>).__DEV__ = false;

// react-test-renderer prints a deprecation notice on every render (React 19): known, not a fault.
const error = console.error;
console.error = (...args: unknown[]) => {
  if (typeof args[0] === 'string' && args[0].includes('react-test-renderer is deprecated')) return;
  error(...args);
};
