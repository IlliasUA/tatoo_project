// Public configuration only. Project IDs are not API keys.
// Keep disabled until the privacy settings and masking are checked in a separate test project.
window.AlinaAnalyticsConfig = Object.freeze({
  enabled: false,
  projects: Object.freeze({
    'alina-storonina.fr': '',
    'www.alina-storonina.fr': '',
    // Add an exact HTTPS staging hostname with its own TEST project ID here.
  }),
});
