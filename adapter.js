// Synthetic adapters — one per module — for the three products the manifest
// declares. Replace this file (and, for anything with a wire protocol, a
// driver/ beside it) to build a real plugin: main.js, the manifest shape and
// the shell stay exactly as they are. A plugin that only does one of the two
// things below simply does not export the other factory.

import { HttpError } from '@soundbase/plugin-shell';

// The products these adapters announce their devices as. Each MUST be one of
// the `deviceTypeId`s declared in soundbase-plugin.json — the shell warns and
// the host ignores a device naming a product the manifest never declared.
// `npm run rename` keeps them in step; a test asserts they agree.
export const PRODUCT = 'plugin:template/synthetic';
export const IEM_PRODUCT = 'plugin:template/synthetic-iem';
export const INTERCOM_PRODUCT = 'plugin:template/synthetic-intercom';

// ---------------------------------------------------------------------------
// SpectrumAnalyzer: a synthetic spectrum
// ---------------------------------------------------------------------------

const MIN_FREQUENCY_HZ = 100_000;
const MAX_FREQUENCY_HZ = 6_000_000_000;
const RBW_HZ = [1_000, 3_000, 10_000, 30_000, 100_000, 300_000, 1_000_000];
const DEFAULT_START_HZ = 470_000_000;
const DEFAULT_STOP_HZ = 616_000_000;
const DEFAULT_POINT_DIVISOR = 450;
const MAX_POINTS = 2000;
const SWEEP_INTERVAL_MS = 50;

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const round1 = (v) => Math.round(v * 10) / 10;
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
// a gaussian "signal" bump, height in dB above the noise floor
const bump = (f, center, width, height) =>
  height * Math.exp(-(((f - center) / width) ** 2));

const nearestRbw = (hz) =>
  RBW_HZ.reduce((best, candidate) =>
    Math.abs(candidate - hz) < Math.abs(best - hz) ? candidate : best
  );

class SyntheticAnalyzerAdapter {
  constructor(device, pluginConfig = {}) {
    this.device = device;
    this.sweepIntervalMs = isNum(pluginConfig.sweepIntervalMs)
      ? pluginConfig.sweepIntervalMs
      : SWEEP_INTERVAL_MS;
    this.config = {
      startHz: DEFAULT_START_HZ,
      stopHz: DEFAULT_STOP_HZ,
      pointCount: DEFAULT_POINT_DIVISOR + 1,
      rbwHz: undefined,
    };
    this.sweepCount = 0;
    this.timer = null;
    this.onFatal = null;
  }

  async open() {
    return {
      capabilities: {
        minFrequencyHz: MIN_FREQUENCY_HZ,
        maxFrequencyHz: MAX_FREQUENCY_HZ,
        rbwHz: [...RBW_HZ],
      },
      identity: { model: 'Synthetic', firmware: '0.1.0' },
    };
  }

  async applyConfig(cfg = {}) {
    const startHz = clamp(
      isNum(cfg.startHz) ? cfg.startHz : this.config.startHz,
      MIN_FREQUENCY_HZ,
      MAX_FREQUENCY_HZ
    );
    const stopHz = clamp(
      isNum(cfg.stopHz) ? cfg.stopHz : this.config.stopHz,
      startHz + 1,
      MAX_FREQUENCY_HZ
    );
    const span = Math.max(1, stopHz - startHz);
    let pointCount;
    if (isNum(cfg.pointCount)) {
      pointCount = Math.round(cfg.pointCount);
    } else {
      const step =
        isNum(cfg.stepHz) && cfg.stepHz > 0
          ? cfg.stepHz
          : span / DEFAULT_POINT_DIVISOR;
      pointCount = Math.round(span / step) + 1;
    }
    this.config = {
      startHz,
      stopHz,
      pointCount: clamp(pointCount, 2, MAX_POINTS),
      rbwHz: isNum(cfg.rbwHz) ? nearestRbw(cfg.rbwHz) : undefined,
    };
    return { ...this.config };
  }

  async startSweep(onTrace) {
    if (this.timer) return;
    this.timer = setInterval(
      () => onTrace(this.buildTrace()),
      this.sweepIntervalMs
    );
    this.timer.unref?.();
  }

  async stopSweep() {
    if (!this.timer) return;
    clearInterval(this.timer);
    this.timer = null;
  }

  async close() {
    await this.stopSweep();
  }

  buildTrace() {
    const { startHz, stopHz, pointCount } = this.config;
    const span = Math.max(1, stopHz - startHz);
    const amps = new Array(pointCount);
    const peakA = startHz + span * 0.33;
    const peakB = startHz + span * 0.66;
    const transient = startHz + span * 0.5;
    this.sweepCount += 1;
    // a transient on roughly one sweep in seven — this is why max-hold has to
    // accumulate every sweep, not just the ones a client happens to poll
    const withTransient = this.sweepCount % 7 === 0;
    for (let i = 0; i < pointCount; i += 1) {
      const f = startHz + (i * (stopHz - startHz)) / (pointCount - 1);
      let amp = -100 + (Math.random() * 4 - 2);
      amp += bump(f, peakA, span * 0.01, 45);
      amp += bump(f, peakB, span * 0.006, 30);
      if (withTransient) amp += bump(f, transient, span * 0.003, 50);
      amps[i] = round1(amp);
    }
    return amps;
  }
}

export function createSpectrumAnalyzerAdapter(device, pluginConfig) {
  return new SyntheticAnalyzerAdapter(device, pluginConfig);
}

// ---------------------------------------------------------------------------
// ChannelMonitoring + PropertyControl: a synthetic stereo IEM transmitter
// ---------------------------------------------------------------------------
//
// Two stereo channels, each with a bodypack receiver paired to it. Audio
// meters move on a slow sine so the bars visibly breathe; the packs drain
// their batteries and wobble their RF. Every property the layout shows is
// writable through `setProperty`, and the new value comes back as state —
// which is the whole PropertyControl idea: the device is the truth.

const IEM_CHANNEL_COUNT = 2;
const IEM_MIN_MHZ = 470;
const IEM_MAX_MHZ = 608;
const IEM_STEP_MHZ = 0.025;
const IEM_NAME_MAX = 8; // mirrors the manifest's channelName.maxLength
const TX_POWER_MW = [10, 50, 100];
// The shell coalesces `meters` to one patch per 50 ms tick, so reporting any
// faster than that is wasted work; a real device reports at whatever rate it
// has and lets the shell do the coalescing.
const METER_INTERVAL_MS = 50;
const PACK_INTERVAL_MS = 1_000;

const quantize = (v, step) => Math.round(v / step) * step;
const round3 = (v) => Math.round(v * 1000) / 1000;
const nearestTxPower = (mw) =>
  TX_POWER_MW.reduce((best, candidate) =>
    Math.abs(candidate - mw) < Math.abs(best - mw) ? candidate : best
  );

class SyntheticIemAdapter {
  constructor(device) {
    this.device = device;
    // core 1.6: which of the manifest's alertKinds the project has on, and
    // its battery percentages. setAlertSettings replaces it.
    this.alerts = device.alerts;
    this.channels = {
      1: {
        channelName: 'VOX L',
        frequency: 518.1,
        txPower: 50,
        mute: false,
        rfState: true,
      },
      2: {
        channelName: 'VOX R',
        frequency: 542.35,
        txPower: 50,
        mute: false,
        rfState: true,
      },
    };
    this.packs = {
      'pack:1': {
        id: 'pack:1',
        name: 'Pack 1',
        channel: 1,
        battery: { percent: 92, lifetimeInMinutes: 410 },
        meters: { rf1: -55, lqi: 96 },
      },
      'pack:2': {
        id: 'pack:2',
        name: 'Pack 2',
        channel: 2,
        battery: { percent: 61, lifetimeInMinutes: 230 },
        meters: { rf1: -63, lqi: 88 },
      },
    };
    this.phase = 0;
    this.meterTimer = null;
    this.packTimer = null;
    // assigned by the shell before open()
    this.onState = null;
    this.onWarnings = null;
    this.onFatal = null;
  }

  async open() {
    // the complete state first, so SoundBase renders a full card at once
    for (const key of [
      'channelName',
      'frequency',
      'txPower',
      'mute',
      'rfState',
    ])
      this.emitChannelKey(key);
    this.onState?.('receivers', {
      added: Object.values(this.packs).map((pack) => ({ ...pack })),
      updated: [],
      removed: [],
    });
    // an extension key: which pack each channel feeds, something SoundBase
    // has no core key for. Declared in the manifest's stateKeys.
    this.onState?.('x.template.packLink', {
      channels: { 1: 'pack:1', 2: 'pack:2' },
    });
    this.meterTimer = setInterval(() => this.tickMeters(), METER_INTERVAL_MS);
    this.meterTimer.unref?.();
    this.packTimer = setInterval(() => this.tickPacks(), PACK_INTERVAL_MS);
    this.packTimer.unref?.();
    return {
      channelCount: IEM_CHANNEL_COUNT,
      properties: this.properties(),
      identity: { model: 'Synthetic IEM', firmware: '0.1.0' },
    };
  }

  /** The project changed its alert settings; judge the packs again. */
  setAlertSettings(alerts) {
    this.alerts = alerts;
    this.reportWarnings();
  }

  /**
   * The complete current set of warnings. A warning tagged with a `kind` the
   * manifest declares can become an alert in SoundBase; `channel` puts it on
   * that channel. Each pack has its own id, so two low packs are two alerts.
   */
  reportWarnings() {
    const warnings = [];
    if (this.alerts?.enabledKinds.includes('pack-battery-low')) {
      const { batteryWarningPercent, batteryCriticalPercent } = this.alerts;
      for (const pack of Object.values(this.packs)) {
        const { percent } = pack.battery;
        if (percent > batteryWarningPercent) continue;
        warnings.push({
          id: `pack-battery-${pack.id.replace(/[^a-z0-9-]+/g, '-')}`,
          kind: 'pack-battery-low',
          channel: pack.channel,
          severity: percent <= batteryCriticalPercent ? 'critical' : 'warning',
          message: `${pack.name} is at ${percent}%. Change its batteries.`,
        });
      }
    }
    this.onWarnings?.(warnings);
  }

  async close() {
    clearInterval(this.meterTimer);
    clearInterval(this.packTimer);
    this.meterTimer = null;
    this.packTimer = null;
  }

  /** PropertyControl descriptors, in SoundBase's PropertyDescriptor shape. */
  properties() {
    const channel = (id, value) => ({
      id,
      scope: 'channel',
      access: 'readWrite',
      stateBinding: { key: id },
      value,
    });
    return [
      channel('txPower', { type: 'enum', options: TX_POWER_MW, unit: 'mW' }),
      channel('mute', { type: 'boolean' }),
      channel('frequency', {
        type: 'number',
        min: IEM_MIN_MHZ,
        max: IEM_MAX_MHZ,
        step: IEM_STEP_MHZ,
        unit: 'MHz',
      }),
      channel('channelName', { type: 'string', maxLength: IEM_NAME_MAX }),
    ];
  }

  /** `{ requestId, propertyId, channelIndex?, entityId?, value }` → applied, then reported. */
  async setProperty({ propertyId, channelIndex, value }) {
    const ch = this.channels[channelIndex];
    if (!ch) {
      throw new HttpError(
        400,
        'unknown_channel',
        `${propertyId} is per channel; channelIndex must be 1..${IEM_CHANNEL_COUNT}`
      );
    }
    switch (propertyId) {
      case 'txPower':
        if (!isNum(value)) throw badValue(propertyId, 'a number in mW');
        ch.txPower = nearestTxPower(value);
        break;
      case 'mute':
        ch.mute = Boolean(value);
        break;
      case 'frequency':
        if (!isNum(value)) throw badValue(propertyId, 'a number in MHz');
        // clamp and quantize, then echo: the card shows what the device did
        ch.frequency = round3(
          quantize(clamp(value, IEM_MIN_MHZ, IEM_MAX_MHZ), IEM_STEP_MHZ)
        );
        break;
      case 'channelName':
        if (typeof value !== 'string') throw badValue(propertyId, 'a string');
        ch.channelName = value.trim().toUpperCase().slice(0, IEM_NAME_MAX);
        break;
      default:
        throw new HttpError(
          400,
          'unknown_property',
          `No property ${propertyId} on ${IEM_PRODUCT}`
        );
    }
    this.emitChannelKey(propertyId, channelIndex);
  }

  emitChannelKey(key, only) {
    const channels = {};
    for (const [n, ch] of Object.entries(this.channels)) {
      if (only === undefined || Number(n) === only) channels[n] = ch[key];
    }
    this.onState?.(key, { channels });
  }

  tickMeters() {
    this.phase += 0.12;
    const channels = {};
    for (const [n, ch] of Object.entries(this.channels)) {
      const swing = 14 * Math.sin(this.phase + Number(n));
      const af = ch.mute ? -90 : round1(-24 + swing);
      channels[n] = { af, afR: round1(af - 2.5), txOn: ch.rfState };
    }
    this.onState?.('meters', { timestamp: Date.now(), channels });
  }

  tickPacks() {
    const updated = [];
    for (const pack of Object.values(this.packs)) {
      pack.battery.percent = Math.max(0, pack.battery.percent - 1);
      pack.battery.lifetimeInMinutes = Math.max(
        0,
        pack.battery.lifetimeInMinutes - 4
      );
      pack.meters.rf1 = round1(pack.meters.rf1 + (Math.random() * 4 - 2));
      pack.meters.lqi = clamp(
        Math.round(pack.meters.lqi + (Math.random() * 6 - 3)),
        0,
        100
      );
      updated.push({
        id: pack.id,
        changes: { battery: { ...pack.battery }, meters: { ...pack.meters } },
      });
    }
    this.onState?.('receivers', { added: [], updated, removed: [] });
    this.reportWarnings();
  }
}

const badValue = (propertyId, expected) =>
  new HttpError(400, 'bad_value', `${propertyId} expects ${expected}`);

export function createMonitoringAdapter(device, pluginConfig) {
  return new SyntheticIemAdapter(device, pluginConfig);
}

// ---------------------------------------------------------------------------
// IntercomMonitoring: a synthetic intercom system
// ---------------------------------------------------------------------------

// What this system can report and do, by capability-registry id. The shell
// serves the list, refuses any command missing from it, and asks for a
// two-step confirmation before System.Radio.Enabled.Set (the registry marks it
// show-impacting).
const INTERCOM_CAPABILITIES = [
  'System.Status',
  'Beltpack.Identity.Status',
  'Beltpack.Battery.Status',
  'Beltpack.Link.Status',
  'Beltpack.Audio.Level.Status',
  'Antenna.Status',
  'Channel.Status',
  'System.Events.Log',
  'Beltpack.Locate',
  'Beltpack.Name.Set',
  'Beltpack.Audio.Level.Set',
  'System.Radio.Enabled.Set',
];
const INTERCOM_TICK_MS = 1000;
const SIGNAL_LABELS = [null, 'Poor', 'Fair', 'Good', 'Excellent'];
const MAX_EVENTS = 20;

const syntheticBeltpack = (id, name, percent) => ({
  kind: 'beltpack',
  id,
  vendor: 'synthetic',
  number: Number(id),
  name,
  model: 'Synthetic Pack',
  serial: null,
  firmware: '1.0.0',
  registered: true,
  profileId: null,
  link: {
    online: true,
    antennaId: '10',
    quality: 75,
    signal: { step: 3, steps: 4, label: SIGNAL_LABELS[3] },
    lastSeen: null,
    connectedSince: null,
  },
  battery: { percent, state: 'discharging', temperatureC: 31 },
  audio: [
    {
      id: 'headset.output',
      label: 'Headset',
      value: -6,
      min: -24,
      max: 6,
      step: 1,
      unit: 'dB',
    },
  ],
});

// A vendor adapter's job is to turn whatever the hardware says into a whole
// vendor-neutral IntercomSnapshot and hand it to every listener when anything
// changes. The shell works out which sections changed and sends only those.
class SyntheticIntercomAdapter {
  constructor(device) {
    this.device = device;
    this.capabilities = new Set(INTERCOM_CAPABILITIES);
    this.listeners = new Set();
    this.state = 'connecting';
    this.tickCount = 0;
    this.eventCount = 0;
    this.timer = null;
    const now = new Date().toISOString();
    this.snapshot = {
      system: {
        vendor: 'synthetic',
        name: device.name || 'Synthetic Intercom',
        firmware: '1.0.0',
        radioEnabled: true,
      },
      beltpacks: {
        1: syntheticBeltpack('1', 'PACK 01', 82),
        2: syntheticBeltpack('2', 'PACK 02', 41),
      },
      antennas: {
        10: {
          kind: 'antenna',
          id: '10',
          vendor: 'synthetic',
          name: 'ANT 10',
          online: true,
          temperatureC: 44,
          radio: { enabled: true, powerLevel: 'normal', master: true },
          beltpackIds: ['1', '2'],
          capacity: 10,
          issues: [],
        },
      },
      channels: {
        1: {
          kind: 'channel',
          id: '1',
          vendor: 'synthetic',
          name: 'PROD',
          enabled: true,
          memberIds: [
            { kind: 'beltpack', id: '1' },
            { kind: 'beltpack', id: '2' },
          ],
        },
      },
      events: [],
      errors: [],
      updatedAt: now,
    };
  }

  async connect() {
    this.state = 'live';
    this.timer = setInterval(() => this.tick(), INTERCOM_TICK_MS);
    this.timer.unref?.();
    return this.snapshot;
  }

  subscribe(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  getSnapshot() {
    return this.snapshot;
  }

  getConnectionState() {
    return this.state;
  }

  // Reasons the "hardware" would refuse a command the schema allows. The shell
  // has already checked the shape, the capability list and the allow-list.
  validate(command) {
    const { type, params } = command;
    if (
      type.startsWith('Beltpack.') &&
      !this.snapshot.beltpacks[params.beltpackId]
    ) {
      return `no beltpack ${params.beltpackId}`;
    }
    if (type === 'Beltpack.Name.Set' && !params.name.trim()) {
      return 'a beltpack name cannot be blank';
    }
    if (
      type === 'Beltpack.Audio.Level.Set' &&
      params.level !== 'headset.output'
    ) {
      return `this pack has no ${params.level} level`;
    }
    return null;
  }

  // Apply the command and let the new state reach SoundBase through the next
  // snapshot. The result only says whether the system accepted it.
  async execute(command) {
    const { type, params } = command;
    if (type === 'Beltpack.Name.Set') {
      this.updateBeltpack(params.beltpackId, () => ({
        name: params.name.trim(),
      }));
    } else if (type === 'Beltpack.Audio.Level.Set') {
      this.updateBeltpack(params.beltpackId, (pack) => ({
        audio: pack.audio.map((level) =>
          level.id === params.level
            ? {
                ...level,
                value: clamp(Math.round(params.value), level.min, level.max),
              }
            : level
        ),
      }));
    } else if (type === 'System.Radio.Enabled.Set') {
      this.update({
        system: { ...this.snapshot.system, radioEnabled: params.enabled },
        antennas: Object.fromEntries(
          Object.entries(this.snapshot.antennas).map(([id, antenna]) => [
            id,
            {
              ...antenna,
              radio: { ...antenna.radio, enabled: params.enabled },
            },
          ])
        ),
      });
    }
    // Beltpack.Locate has no state to show; the event log records it
    this.logEvent('info', type, params.beltpackId, `${type} accepted`);
    return { ok: true };
  }

  disconnect() {
    clearInterval(this.timer);
    this.timer = null;
    this.state = 'closed';
    this.listeners.clear();
  }

  // once a second: batteries drain and the link signal drifts
  tick() {
    this.tickCount += 1;
    const radioOn = this.snapshot.system.radioEnabled;
    for (const id of Object.keys(this.snapshot.beltpacks)) {
      this.updateBeltpack(id, (pack, index) => {
        const step = radioOn ? 2 + ((this.tickCount + index) % 3) : 0;
        return {
          battery: {
            ...pack.battery,
            percent:
              this.tickCount % 10 === 0
                ? Math.max(0, pack.battery.percent - 1)
                : pack.battery.percent,
          },
          link: {
            ...pack.link,
            online: radioOn,
            // no link is no reading, not a zero one
            quality: radioOn ? step * 25 : null,
            signal: radioOn
              ? { step, steps: 4, label: SIGNAL_LABELS[step] }
              : null,
            lastSeen: new Date().toISOString(),
          },
        };
      });
    }
  }

  updateBeltpack(id, change) {
    const index = Object.keys(this.snapshot.beltpacks).indexOf(id);
    const pack = this.snapshot.beltpacks[id];
    this.update({
      beltpacks: {
        ...this.snapshot.beltpacks,
        [id]: { ...pack, ...change(pack, index) },
      },
    });
  }

  logEvent(severity, kind, beltpackId, message) {
    const event = {
      id: `e${++this.eventCount}`,
      time: new Date().toISOString(),
      severity,
      kind,
      subject: beltpackId ? { kind: 'beltpack', id: beltpackId } : null,
      message,
    };
    this.update({
      // the contract keeps events oldest first
      events: [...this.snapshot.events, event].slice(-MAX_EVENTS),
    });
  }

  // replace whole sections, never mutate the snapshot listeners already hold
  update(sections) {
    this.snapshot = {
      ...this.snapshot,
      ...sections,
      updatedAt: new Date().toISOString(),
    };
    for (const listener of this.listeners) listener(this.snapshot);
  }
}

export function createIntercomAdapter(device) {
  return new SyntheticIntercomAdapter(device);
}

// ---------------------------------------------------------------------------
// discovery
// ---------------------------------------------------------------------------

// one fixed device per product, so the discovery path is exercised end to end
export async function discoverDevices() {
  return [
    {
      id: 'synthetic:1',
      name: 'Synthetic Analyzer',
      product: PRODUCT,
      transport: { kind: 'synthetic' },
    },
    {
      id: 'synthetic-iem:1',
      name: 'Synthetic IEM',
      product: IEM_PRODUCT,
      transport: { kind: 'synthetic' },
    },
    {
      id: 'synthetic-intercom:1',
      name: 'Synthetic Intercom',
      product: INTERCOM_PRODUCT,
      transport: { kind: 'synthetic' },
    },
  ];
}
