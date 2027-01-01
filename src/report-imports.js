// Vite development server and tests. The production plugin in vite.config.js
// supplies the matching fingerprinted URLs, including on an explicit retry.
export const loadWorkForecast = () => import('./WorkForecast.jsx');
export const loadMenuPeriods = () => import('./MenuPeriods.jsx');
export const loadVenueReport = () => import('./VenueReport.jsx');
