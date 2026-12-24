// Stands in for expo-secure-store in the browser preview. Only test people of the local test server sign in here.
const store = globalThis.sessionStorage;
const name = (key) => "preview." + key;
export const WHEN_UNLOCKED = 5;
export const WHEN_UNLOCKED_THIS_DEVICE_ONLY = 6;
export const AFTER_FIRST_UNLOCK = 0;
export const AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY = 1;
export const isAvailableAsync = async () => true;
export const getItemAsync = async (key) => store.getItem(name(key));
export const getItem = (key) => store.getItem(name(key));
export const setItemAsync = async (key, value) => store.setItem(name(key), value);
export const setItem = (key, value) => store.setItem(name(key), value);
export const deleteItemAsync = async (key) => store.removeItem(name(key));

// The browser knows no text size of a phone. A picture script sets __FONT_SCALE = 2 before the app starts.
const scale = globalThis.__FONT_SCALE;
if (scale) {
  const { Dimensions } = require("react-native");
  const get = Dimensions.get.bind(Dimensions);
  const listen = Dimensions.addEventListener.bind(Dimensions);
  const larger = (one) => ({ ...one, fontScale: scale });
  Dimensions.get = (which) => larger(get(which));
  Dimensions.addEventListener = (name, tell) =>
    listen(name, (all) => tell({ window: larger(all.window), screen: larger(all.screen) }));
}
