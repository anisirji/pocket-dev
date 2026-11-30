// The config.json keys a person may set from the terminal. Everything else in the file (devices' access flag, recent
// folders, chat defaults, the password hash) is written by the app and stays out of `pocket-dev config set`.
const integer = (min, max) => (text) => {
  const n = Number(text);
  if (!Number.isInteger(n) || n < min || n > max) throw new Error(`must be a whole number from ${min} to ${max}`);
  return n;
};
const oneOf = (...values) => (text) => {
  if (!values.includes(text)) throw new Error(`must be one of: ${values.join(', ')}`);
  return text;
};
const boolean = (text) => {
  if (text !== 'true' && text !== 'false') throw new Error('must be true or false');
  return text === 'true';
};
const hostList = (text) => {
  const hosts = text.split(',').map((h) => h.trim()).filter(Boolean);
  if (!hosts.length) throw new Error('must list at least one host; use `config unset` to clear it');
  return hosts;
};

const displayName = (text) => {
  const name = text.replace(/\s+/g, ' ').trim();
  if (!name || name.length > 40) throw new Error('must be 1 to 40 characters');
  return name;
};

export const KEYS = {
  displayName: { parse: displayName, restart: false, help: 'Your name, shown on computers you connect to (1 to 40 characters)' },
  port: { parse: integer(1024, 65535), restart: true, help: 'Phone port (default 7777)' },
  discoverable: { parse: boolean, restart: false, help: 'Let Pocket Dev on other computers on this network see this computer\u2019s name and type: true or false (default true). Being seen grants nothing' },
  adminPort: { parse: integer(1024, 65535), restart: true, help: 'Admin page port on this computer (default: port + 1)' },
  awake: { parse: oneOf('off', 'plugged', 'always'), restart: false, help: 'Keep this computer awake: off, plugged, always' },
  requireApproval: { parse: boolean, restart: false, help: 'New devices wait for approval on the host computer: true or false' },
  approveFromDevices: { parse: boolean, restart: false, help: 'Let a logged-in phone approve waiting logins: true or false (default false)' },
  maxDevices: { parse: integer(1, 20), restart: false, help: 'Most devices that can be logged in (1 to 20)' },
  chatIdleMinutes: { parse: integer(1, 1440), restart: false, help: 'Minutes before an idle chat engine stops (default 10)' },
  batteryAlertPercent: { parse: integer(5, 90), restart: false, help: 'Alert the phone when the battery is at or below this percent and not charging (default 20)' },
  temperatureAlertC: { parse: integer(30, 70), restart: false, help: 'Alert the phone when the battery temperature reaches this many \u00b0C (default 40)' },
  screenView: { parse: boolean, restart: false, help: 'Let a logged-in phone see this computer\u2019s screen: true or false (default true)' },
  screenControl: { parse: boolean, restart: false, help: 'Allow approved devices to control the screen: true or false (default true; local approval still required)' },
  cameraView: { parse: boolean, restart: false, help: 'Let a logged-in phone start this computer\u2019s camera: true or false (default true)' },
  microphoneView: { parse: boolean, restart: false, help: 'Allow remote microphone and talk audio: true or false (default true; browser permission still required)' },
  cameraBackend: { parse: oneOf('browser', 'ffmpeg'), restart: true, help: 'Camera capture: browser (default, no extra install) or legacy ffmpeg' },
  allowedHosts: { parse: hostList, restart: false, help: 'Extra Host names to accept, comma separated (a tunnel domain)' },
  greeting: { parse: oneOf('personal', 'plain'), restart: false, help: 'The note at the end of setup: personal (default) or plain (no name, system or time of day)' },
  updateCheck: { parse: boolean, restart: false, help: 'Look up new Pocket Dev versions on the npm registry every few hours and say so when one exists: true or false (default true)' },
  updateNotify: { parse: boolean, restart: false, help: 'Show a desktop notification on this computer while a newer Pocket Dev is waiting: true or false (default true). updateCheck false turns it off too' },
  messagesReserveGB: { parse: integer(0, 1000), restart: false, help: 'Refuse Messages uploads that would leave less than this many GB free on this computer (default 5)' },
};
