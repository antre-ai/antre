// Import this first in a test whose sources read the chosen language when they load.
globalThis.localStorage = { getItem: () => "en", setItem: () => {} } as unknown as Storage;
