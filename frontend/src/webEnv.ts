// Vite reads these three build settings directly. Next substitutes its public module.
export const webEnv = {
  get VITE_API_URL() { return import.meta.env.VITE_API_URL; },
  get VITE_ACCESS_LINKS() { return import.meta.env.VITE_ACCESS_LINKS; },
  get VITE_DATA_MODE() { return import.meta.env.VITE_DATA_MODE; },
};
