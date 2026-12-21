// The app drawn at 2x, as on the Retina Macs the checks that measure to the pixel were written on, whatever the screen: on
// GitHub's macOS runners' (.github/workflows/e2e.yml), 1x, boxes and baselines round to whole pixels instead of halves, so
// icons land half a pixel off their words, a name a pixel lower as it's renamed, a point half a pixel past a tab in the +
// beside it. On the app's command line: Electron reads the switch before the app's code runs (appendSwitch there is too late).
const RETINA = "--force-device-scale-factor=2";

module.exports = { RETINA };
