# Adapter reference

`adapter.js` is the file you write. Everything on this page is what the shell
calls, what it passes, and what it does with what you return.

The normative sources are
`node_modules/@soundbase/plugin-contract/spec/spectrum-analyzer.openapi.yaml`
and, for monitored devices, `channel-monitoring.openapi.yaml` and
`property-control.openapi.yaml` beside it. Where this page and those
documents disagree, the documents are right.

## The exports

```js
export async function discoverDevices(pluginConfig) → Device[]

// one factory per module; export the ones your products need
export function createSpectrumAnalyzerAdapter(device, pluginConfig) → Adapter
export function createMonitoringAdapter(device, pluginConfig) → MonitoringAdapter
export function createIntercomAdapter(device, pluginConfig) → IntercomAdapter
```

`main.js` wires whichever factories exist and does nothing else. Which one a
device gets is decided by its product's manifest `capabilities`:
`spectrumAnalyzer` opens the spectrum-analyzer adapter, anything else
(`meters`, `frequency`, `receivers`, …) opens the monitoring adapter, and a
product with both gets both. A product with the trait `isIntercomSystem` opens
only the intercom adapter. A plugin that serves only one kind of device
exports only that factory. Do not add other exports expecting the shell to
call them.

---

## `discoverDevices(pluginConfig)`

Hardware this plugin can see right now.

```js
export async function discoverDevices(pluginConfig) {
  return [
    {
      id: 'usb:/dev/tty.usbmodem401',       // required, stable across restarts
      name: 'tinySA Ultra',                 // shown in the picker
      product: 'plugin:my-id/tinysa-ultra', // must be declared in the manifest
      transport: { kind: 'usb', path: '/dev/tty.usbmodem401' },
    },
  ];
}
```

| Field | | |
|---|---|---|
| `id` | required | Unique within your plugin and **stable across restarts**. It goes into URLs and into the user's saved project. `usb:<path>` and `net:<host>` are the conventions the first-party plugins use. |
| `name` | optional | Display name. Falls back to the product's `displayName`. |
| `product` | required in practice | A `deviceTypeId` from your manifest. A device naming an undeclared product is logged as a warning and ignored. |
| `transport` | optional | Free-form addressing detail, shown to the user. `{ kind, path }`, `{ kind, host, port }`. A `host` is also the address SoundBase checks for duplicates and remembers for the device while it is offline; see [The `host` field](manifest-reference.md#config-fields). |

**When it is called.** Once per second, but only while an *enumeration window*
is open — SoundBase opens one for 60 seconds each time it lists devices, and
the window is held open while any device has a transport open. Outside a
window it is never called at all, so an idle plugin does no discovery I/O.

**Rules.**

- Return quickly. You are on a one-second cadence, and blocking here stalls
  the device picker.
- **An address with nothing on it is a normal, empty result.** Do not throw;
  do not log an error per poll. Users type addresses that are wrong.
- Do not open devices here. Probe if you must (open, ask for identity, close),
  but leave them closed.
- Returning nothing is fine and common: a plugin whose devices are always
  configured by hand can `return []` and let `POST /devices` do the work.

`pluginConfig` holds the values of your manifest's `pluginConfigFields`. For a
network plugin this is usually where the addresses to probe come from — there
is no broadcast discovery for an instrument on an arbitrary subnet.

---

## `createSpectrumAnalyzerAdapter(device, pluginConfig)`

Called once per device, the first time that device has to do anything. Returns
an object with five methods. It is not async and should not do I/O — just
construct.

```js
device = {
  id: 'net:192.168.1.50',
  product: 'plugin:my-id/sa-3000',
  config: { host: '192.168.1.50', port: 5025 },  // your deviceConfigFields
}
```

**`device.config` is where addressing comes from.** It arrives from the
SoundBase project, filled in by the user through the fields your manifest
declares. Never read a device address from a file beside your plugin: the same
project will be opened on a different machine, and that machine has never seen
your configuration.

### `open()` → `{ capabilities, identity }`

Connect and identify. Everything SoundBase will let the user ask for is
constrained by what you return here, so report what *this unit* can do, not
what the product line can do.

```js
async open() {
  await this.client.connect();
  const { model, firmware } = await this.client.identify();
  return {
    capabilities: {
      minFrequencyHz: 9_000,
      maxFrequencyHz: 3_000_000_000,
      rbwHz: [1_000, 10_000, 100_000, 1_000_000],
      controls: [ /* see below */ ],
    },
    identity: { model, firmware },
  };
}
```

**Capabilities**

| | |
|---|---|
| `minFrequencyHz`, `maxFrequencyHz` | the tuning range |
| `rbwHz` | discrete resolution bandwidths, in Hz. Omit if RBW is continuous. |
| `vbwHz` | discrete video bandwidths. Omit if continuous or unsupported. |
| `minRefLevelDbm`, `maxRefLevelDbm` | reference level range |
| `minStepHz`, `maxStepHz` | point-spacing limits |
| `traceModes` | **do not set this.** The shell overwrites it with all four modes, because it accumulates them in software. |
| `controls` | extra knobs — see [Device controls](#device-controls) |

Throwing marks the device `failed` with your message and reports `503` to the
host. That is the correct outcome for "the cable is not plugged in". Make the
message specific enough to act on.

### `applyConfig(cfg)` → effective configuration

The most subtle method, and the one worth reading twice.

**What you receive.** Only fields the host actually wants changed, already
normalised by the shell:

```js
cfg = {
  startHz?, stopHz?,       // center/span has already been converted to these
  pointCount?, stepHz?,    // pointCount wins when both were supplied
  rbwHz?, vbwHz?, refLevelDbm?,
  controls?: { … },        // merged by id, not replaced
}
```

`traceMode` never reaches you — the shell owns it.

**What you return.** The configuration that is *actually in force*, after
clamping to what the hardware accepted:

```js
return {
  startHz, stopHz, pointCount,   // required — a missing one is a 502
  rbwHz?,                        // what you settled on
  controls?: { … },              // what each knob settled on
  resolved?: { rbwHz: 10_000 },  // what an *automatic* request resolved to
};
```

The shell fills in `centerHz`, `spanHz`, `stepHz` and `traceMode` from those,
and the whole object becomes what `GET /devices/{id}/configuration` reports.

**The three rules**

1. **Clamp, do not reject.** Out-of-range values snap to what the hardware can
   do. A `400` makes a working plugin look broken; the SoundBase form keeps
   showing the user's saved value either way, so a rejection communicates
   nothing and a clamp communicates everything.
2. **Echo what happened, not what was asked.** The return value is the only
   channel by which the host can learn what is really in force.
3. **Absent means unchanged.** `cfg` is a patch. If `rbwHz` is absent, leave
   the bandwidth alone; if `controls` carries one key, the others stay as they
   were.

**Automatic values.** Omitting `rbwHz` entirely means "the analyzer's choice".
Report what it chose under `resolved` rather than inventing a value for
`rbwHz` — that keeps the user's field showing *auto* while still telling them
what auto meant.

```js
const [rbw] = await this.client.setting('RBW AUTO');
return { startHz, stopHz, pointCount, resolved: { rbwHz: Number(rbw) } };
```

**Sweep time (SpectrumAnalyzer 1.2).** If a sweep can take more than a couple of seconds — many
points, a narrow RBW — report how long one takes at the settings you just
applied as `resolved.sweepTimeMs`. SoundBase waits a few of those before it
calls a quiet device stalled. Without it SoundBase has to learn the device's
speed from its sweeps, and the first sweep slower than 20 seconds reads as a
stall. An estimate is fine; the tinySA plugins use their command-deadline
formula.

```js
return { startHz, stopHz, pointCount, resolved: { sweepTimeMs: 12_500 } };
```

**Overlapping calls coalesce.** While one configuration is being applied, a
newer request supersedes any still-pending one; intermediate configurations are
dropped rather than queued, and traces produced mid-reconfigure are discarded.
You do not have to serialise anything yourself, but you should expect
`applyConfig` to be abandoned in favour of a newer one — someone dragging a
zoom on the plot generates a burst of them.

### `startSweep(onTrace)`

Sweep continuously, calling `onTrace(amplitudesDbm)` once per **completed**
sweep.

```js
async startSweep(onTrace) {
  if (this.sweeping) return;      // starting twice is a no-op, not an error
  this.sweeping = true;
  (async () => {
    while (this.sweeping) {
      try {
        onTrace(await this.client.sweep());
      } catch (err) {
        if (this.sweeping) this.onFatal?.(err);
        return;
      }
    }
  })();
}
```

`onTrace` takes an array of numbers in **dBm**, `pointCount` long, ordered
from `startHz` to `stopHz`. The shell builds the frequency axis, the sweep id,
the timestamp and the trace-mode accumulation from the effective configuration.

**More than one curve.** A device that measures several things over the same
span — one trace per antenna, a peak detector beside an average one — passes
them as a second argument, and SoundBase overlays one curve per entry on the
primary trace:

```js
onTrace(average, [{ name: 'Peak', amplitudesDbm: peak }]);
```

Each entry needs a name of its own and exactly as many amplitudes as the
primary trace, every one a number. An entry missing any of that is dropped and
the rest of the sweep is served; the log names the first one dropped, once per
configuration rather than once per sweep, so fix it and look again. The shell
holds every series under the trace mode on its own, so max-hold on a peak
curve is the peak's maximum. Send every curve on every sweep: one left out
loses its hold and starts again when it returns. A shell older than this
argument ignores it and serves the primary trace alone, so passing it costs
nothing.

- **Length must equal `pointCount`.** The host draws `pointCount` of them; a
  mismatch is the classic cause of a trace that looks right but is shifted in
  frequency.
- **Never emit a partial sweep.** A half-finished sweep padded to length draws
  a cliff on the plot.
- Prefer a loop over `setInterval`: an instrument slower than the interval will
  otherwise pile up overlapping reads on one transport.
- Do not accumulate max-hold or averaging yourself. The shell does it, at your
  full sweep rate, which is the only place it can be done without losing a
  transient nobody happened to poll for.

### `stopSweep()`

Stop sweeping. Called on user request and before teardown. Must be safe to
call when not sweeping. The most recent trace stays available.

### `close()`

Release the transport. Called when the device is removed, when the plugin
shuts down, and after a fatal error. Must be idempotent and must not throw.

### `onFatal` (assigned to you)

The shell assigns this property; you call it. It is how a device that has died
stops claiming to be healthy.

```js
this.client.on('close', () => this.onFatal?.(new Error('serial port closed')));
```

Calling it marks the device `failed` with your message, stops the sweep and
closes the adapter — without taking the process down. The device reopens on the
next operation.

Use it for the transport dying **unprompted**: unplugged, powered off,
connection reset. Not for a bad parameter, and not for a `close()` you asked
for yourself.

### `onWarnings` (assigned to you) — core 1.1

Conditions worth a person's attention that are not failures. The shell
assigns this property; you call it with the **complete current set** whenever
it changes:

```js
this.onWarnings?.([
  { id: 'overload', severity: 'warning',
    message: 'Input overload: the front end is clipping. Reduce gain or add attenuation.' },
  { id: 'uncalibrated', severity: 'info',
    message: 'Levels are estimated, not calibrated; relative readings are fine.' },
]);
```

| | |
|---|---|
| `id` | stable per condition (`overload`, `usb-overflow`), lowercase, so the host can tell a condition that persists from one that recurs |
| `severity` | `info` — worth knowing, the trace is fine · `warning` — the trace is degraded, act if it persists · `critical` — do not trust the trace right now, or the hardware is at risk |
| `message` | one or two sentences the *user* can act on: what is wrong and what to do. The reader is an RF coordinator an hour before doors, not you |

Three rules:

- **Replace, don't append.** Each call is the whole set; a condition that has
  cleared simply stops being listed. There is nothing to reset, which is what
  makes reporting from a timer safe.
- **Pick the severity from the reader's seat.** The question is "can I trust
  what the plot shows?", not how alarming the cause sounds. Sample overflows
  are a `warning`; a stalled radio whose trace has silently frozen is
  `critical`; a USB 2 link is `info`.
- **Warnings are not status.** A device stays `ok` while overloaded. Something
  the device cannot recover from is `onFatal`, not a critical warning.

Call it as often as you like — the shell drops identical reports before they
reach the host. The `?.` matters: a shell built for core 1.0 never assigns it,
and your plugin should still run there. For conditions about the plugin as a
whole rather than one device, `this.updateWarnings(list)` on the plugin class
does the same thing at plugin level.

#### Warnings that become alerts — core 1.6

A warning is a badge: it shows what is true now and nothing more. A
condition an operator should *hear about* — a pack going flat, a
transmitter muting itself — can also be recorded as an **alert** in the
project's alert log, with a banner, acknowledge, mute and history. To make
one:

1. Declare the kind in the manifest's
   [`alertKinds`](manifest-reference.md#alertkinds).
2. Tag each warning of that kind with `kind`, and with `channel` when the
   condition is on one channel:

```js
this.onWarnings?.([
  { id: 'pack-battery-1-2', kind: 'pack-battery-low', channel: 1,
    severity: 'warning', message: 'Pack 2 on channel 1 is at 15%.' },
]);
```

| | |
|---|---|
| `kind` | an `alertKinds` id. A warning without one, or naming a kind you did not declare, stays a badge |
| `channel` | the 1-based channel the condition is on, as your state keys channels. Absent, the alert is about the whole device |
| `label` | optional short title; absent, the kind's `label` is used |

Several warnings may share a kind — one per linked pack — as long as each
has its own `id`; each becomes its own alert. A warning that stops being
listed resolves its alert after a quiet period, so a condition that flickers
with every refresh is one alert, not dozens.

Which kinds are on is the **project's** choice, not yours: SoundBase sends
it, with the project's battery percentages, as `device.alerts`:

```js
{ enabledKinds: ['pack-battery-low'], batteryWarningPercent: 20, batteryCriticalPercent: 10 }
```

and, when the project changes them, calls `setAlertSettings(alerts)` on your
adapter if it has one. Read only what the enabled kinds need — polling a pack
nobody wants alerts for costs the device a session for nothing — and judge a
pack battery against the percentages you are sent rather than a threshold of
your own. Under a host older than 1.6 nothing is sent, and `device.alerts`
holds each kind's manifest `default` and the default percentages (20 and 10).

### Shared control — SpectrumAnalyzer 1.1

For an analyzer several clients reach at once — a network box two SoundBase
computers share — where only one may change what it sweeps. Return
`capabilities.sharedControl: true` from `open()` and implement what applies:

| | |
|---|---|
| `onControl(control)` (assigned to you) | Call it whenever who controls the device changes: `{ state, holderName? }`, where `state` is `you`, `other`, `free` or `released` from this client's side, and `holderName` names the holder when it is someone else. It reaches the host as the device's `control` (core 1.4). |
| `onEffectiveConfig(applied)` (assigned to you) | Call it when the device sweeps a configuration this client did not apply — the holder retuned it — with the shape `applyConfig` resolves. The shell labels traces with it from then on, so a client that follows still draws the right frequencies. |
| `takeControl()` → `control` | Make this client the holder, from whoever held it. The host then applies its own configuration. |
| `releaseControl()` → `control` | Give control up, if this client holds it. |

`POST /devices/{id}/control` answers `501 module_not_supported` for an adapter
without them. Use `?.` on the two callbacks, as with `onWarnings`: a 1.0 shell
never assigns them.

---

## Device controls

Knobs SoundBase has never heard of. Declare them from `open()`, receive them in
`applyConfig`, echo what the hardware settled on.

```js
controls: [
  { id: 'refLevelDbm', type: 'number', label: 'Reference level',
    unit: 'dBm', default: -20, min: -56, max: 20, step: 1 },
  { id: 'detector', type: 'dropdown', label: 'Detector', default: 'peak',
    choices: [{ id: 'peak', label: 'Peak' }, { id: 'average', label: 'Average' }] },
]
```

Each entry is a field descriptor in the same vocabulary as the manifest's
config fields — see [manifest-reference.md](manifest-reference.md#config-fields)
for every property and type.

- **Built at `open()`, not declared in the manifest**, so ranges and choices can
  come from the hardware you have just identified. A model with a 30 dB
  attenuator and one with 50 dB can share a plugin and still each offer the
  truth.
- SoundBase renders them beside RBW and point count, saves the values in the
  project, and hands them back in `cfg.controls` keyed by the same ids.
- **Nothing between the form and your adapter interprets them.** SoundBase
  never learns what a detector is, which is exactly why adding a control to a
  shipped plugin needs no SoundBase release.
- `null` is a value ("auto"), not an erasure.
- Clamp and echo, as with everything else.

---

## `createMonitoringAdapter(device, pluginConfig)`

For RF receivers, IEM transmitters and anything else that lands in
SoundBase's **device monitoring** views rather than the spectrum plot. Called
once per device, when SoundBase adds it. Returns an object with two required
methods and one optional one; the shell assigns three callbacks. Not async,
no I/O — just construct.

```js
export function createMonitoringAdapter(device, pluginConfig) {
  return {
    async open() {                      // connect, report the full state, start reporting
      return { channelCount: 2, properties: [...], identity: { model, firmware } };
    },
    async close() {},
    async setProperty(command) {},      // PropertyControl; optional
    // assigned by the shell before open(): onState, onWarnings, onFatal
  };
}
```

The module is **push, not pull**. Nothing polls you: every fact SoundBase
shows comes from you calling `this.onState(key, value)` — on connect, on every
change, and for meters on a timer. The shell turns each call into a state
patch on the `device-state` event and SoundBase's monitoring cards render
from those patches, the same way they render its built-in devices.

### `open()` → `{ channelCount?, layout?, properties?, propertyGroups?, identity? }`

Connect, then report. `onState` is already assigned when `open()` runs, so
report the complete state *before* returning — channel names, frequencies,
power, mute, the paired receivers — and SoundBase draws a full card the
moment the device appears rather than filling it in field by field.

| | |
|---|---|
| `channelCount` | how many channels *this unit* has, when it differs from the product's `traits.channelCount`. |
| `layout` | a replacement for the product's manifest layout, for a unit whose front panel differs from the product's. Rare. |
| `properties` | `PropertyControl` descriptors — see [`setProperty`](#setpropertycommand). |
| `propertyGroups` | the settings dialog's sections, in order — see [Laying out the settings dialog](#laying-out-the-settings-dialog). PropertyControl 1.1. |
| `identity` | `{ model, firmware }`, for the plugin manager. |

Throwing marks the device `failed` with your message, exactly as for the
spectrum-analyzer adapter.

### `onState(key, value, operation?)` (assigned to you)

The one call that matters. `key` is either a **core state key** —
`frequency`, `channelName`, `mute`, `txPower`, `meters`, `battery`,
`receivers` and the rest of `spec/state-keys.json` — or an **extension key**
you declared in the manifest's `stateKeys`, named `x.<your-id>.<key>`. The
shell derives the patch's scope and operation from that table and from your
declaration; you never write them.

Value shapes, from `channel-monitoring.openapi.yaml`:

```js
// channel-scoped keys: a map of channel number → value, wrapped in `channels`
this.onState('frequency',   { channels: { 1: 518.100, 2: 542.350 } });   // MHz
this.onState('channelName', { channels: { 1: 'VOX L' } });
this.onState('mute',        { channels: { 1: false } });
this.onState('txPower',     { channels: { 1: 50 } });                    // mW

// meters: device-scoped, one reading per channel
this.onState('meters', { timestamp: Date.now(), channels: {
  1: { af: -18.5, afR: -20.1, txOn: true },     // dBFS; rf1..rf6 in dBm; lqi 0–100
} });

// battery: device-scoped, one value per channel (see "Battery" below)
this.onState('battery', { timestamp: Date.now(), channels: {
  1: { percent: 82, lifetimeInMinutes: 310 },   // a measured percentage
  2: { bars: 1, barCount: 4, low: true },       // a bar gauge
  3: null,                                      // no reading
} });

// receivers: the bodypacks paired to an IEM transmitter, as a delta
this.onState('receivers', {
  added:   [{ id: 'pack:1', name: 'Pack 1', channel: 1, battery: { percent: 92 } }],
  updated: [{ id: 'pack:2', changes: { battery: { percent: 41 } } }],
  removed: [],
});

// an extension key, declared as { key: 'x.acme.packLink', scope: 'channel', op: 'merge' }
this.onState('x.acme.packLink', { channels: { 1: 'pack:1' } });
```

**Battery.** Report a channel's battery in one of two forms:

- **A percentage**, `{ percent, lifetimeInMinutes?, charging? }`. The project's
  battery thresholds decide both the low-battery alert and the red pulse.
- **A bar gauge**, `{ bars, barCount, low }`, for a device that reports bars
  rather than a measured charge. `barCount` is an integer of at least 1, and
  `bars` an integer from 0 to `barCount`; anything else is not a gauge. Always
  send `barCount`: `bars` without it is read as the older five-bar scale. The
  gauge fills `bars / barCount` of the bar, coloured and labelled as that
  percentage. A gauge takes precedence over `percent`, so leave `percent` out.

For a gauge, the LOW state comes only from `low`. The fill and the project's
threshold play no part:

| `low` | Device Alerts | Battery pulse |
|---|---|---|
| `true` | raises a low-battery alert (warning, never critical) | pulses red while Device Alerts is enabled for the project |
| `false` | clears the alert | none |
| absent | leaves the alert as it was | none |

The alert and the pulse are separate. The pulse is the battery's own state: it
keeps going after the alert is acknowledged or muted, and stops when `low`
turns `false`. While a channel reports `lqi: 0`, its battery is not evaluated
for alerts, and an open alert stays open. In the cards view, a channel whose
transmitter is reported off (`txOn: false`, or else `lqi: 0`) does not pulse.

**Unknown is `null`, not zero.** `{ bars: 0, barCount: 4 }` is a real, empty
reading. When there is no reading, send `null` for that channel. It draws an
empty gauge and leaves the alert as it was. Do not send `{ bars: null }` or
`{}`: neither is a gauge, and both draw as an empty 0% bar.

Each channel's value is merged into the one you sent before, so a field you
leave out keeps its old value. Send the whole object each time. To switch
forms, set the old form's fields to `null`, or send `null` for the channel
first.

**Report meters as fast as your hardware does.** The shell coalesces
`meters` to one patch per 50 ms per device, keeping the latest reading per
channel, so the rate on the wire is bounded whatever you send. Every other
key is sent as it arrives, except that a value identical to the last one you
reported for that key is dropped — so reporting from a timer is free.

**A call the contract refuses is dropped and reported, never lost quietly.**
An unknown key, an extension key you did not declare, a `delta` on a key that
only takes `merge`: the patch is dropped, a warning naming the key appears on
the plugin in SoundBase's plugin manager, and the plugin log says why. If
your state is not showing up, that warning is the first place to look.

### `setProperty(command)`

The `PropertyControl` module — optional, and the reason `open()` returns
`properties`. Each descriptor names a property, its scope, whether it is
writable, and its value type, in SoundBase's own `PropertyDescriptor` shape
(`property-control.openapi.yaml`):

```js
properties: [
  { id: 'txPower', scope: 'channel', access: 'readWrite',
    stateBinding: { key: 'txPower' },
    value: { type: 'enum', options: [10, 50, 100], unit: 'mW' } },
  { id: 'frequency', scope: 'channel', access: 'readWrite',
    stateBinding: { key: 'frequency' },
    value: { type: 'number', min: 470, max: 608, step: 0.025, unit: 'MHz' } },
]
```

SoundBase renders them in the device settings modal, and inline wherever the
product layout has a `control` node naming the descriptor. When the user
changes one, `setProperty` receives

```js
{ requestId, propertyId: 'txPower', channelIndex: 1, value: 100 }   // entityId for a receiver's property
```

**Apply it, then report the result through `onState`.** Do not return the new
value: the shell answers `202 Accepted` as soon as `setProperty` resolves,
and SoundBase updates the card only when the new value arrives as state.
That is deliberate — the device is the truth, and a value it clamped or
refused shows up exactly as the device has it. Throw `HttpError(400, …)` for
a request that is wrong on its face (an unknown property, a value of the
wrong type); throw anything else and the host sees `503`.

`channelName` and `frequency` are ordinary properties here. SoundBase checks
a new name against the product's manifest `channelName` rules before sending
it, so what you receive already fits the device.

#### Laying out the settings dialog

SoundBase puts channel-scoped properties on one tab per channel and
device-scoped ones on a single **Device** tab, in the order `properties`
lists them, so list the ones people change most first. PropertyControl 1.1
adds optional fields that shape the dialog; a 1.0 host ignores them all.

```js
return {
  properties: [
    { id: 'channelName', label: 'Name', group: 'basics', scope: 'channel', /* … */ },
    { id: 'identifyChannel', role: 'identify', scope: 'channel',
      value: { type: 'boolean' }, /* … */ },
    { id: 'operationalPreset', label: 'Operational preset', group: 'rf', scope: 'device',
      effects: ['deviceRestart'], /* … */ },
    { id: 'ipMode', label: 'IP mode', group: 'network', scope: 'device',
      value: { type: 'enum', options: ['DHCP', 'Static'] }, /* … */ },
    { id: 'staticIpAddress', label: 'IP address', group: 'network', scope: 'device',
      visibleWhen: { property: 'ipMode', in: ['Static'] },
      value: { type: 'string', format: 'ipv4' }, /* … */ },
  ],
  propertyGroups: [
    { id: 'basics', label: 'Channel' },
    { id: 'rf', label: 'RF' },
    { id: 'network', label: 'Network', collapsed: true, advanced: true },
  ],
};
```

| Field | What SoundBase does with it |
|---|---|
| `label` | the row's name. Without it, one derived from `id` (`dantePrimaryIpMode` reads "Dante Primary Ip Mode"). |
| `order` | a number that places the row: lower first, rows without one after those with one. Rows with the same `order`, and rows without one, keep the order `properties` lists them in. PropertyControl 1.2. |
| `value.labels` | on a boolean or enum: `{ [value]: 'Name' }`, the names the select and a read-only row show instead of the raw values. PropertyControl 1.2. |
| `group` | files the row under the `propertyGroups` entry with that `id`. Rows with no group, or an undeclared one, sit above the groups. |
| `propertyGroups[].collapsed` | the group starts closed; a closed group shows its first few values in its title. |
| `propertyGroups[].advanced` | the group stays hidden until the user turns on **Show advanced**. Network addressing usually belongs here. |
| `visibleWhen` | shows the row only while the named property (same scope, or device scope) holds one of the `in` values. Hidden while that value is unknown. |
| `role: 'identify'` | a boolean shown as an **Identify** button in the dialog header instead of a row: the channel's on its tab, the unit's on the Device tab. |
| `value.format` | on a string: `ipv4` or `subnetMask`. SoundBase will not send a value that does not match. |
| `effects` | `deviceRestart` or `communicationRestart`: SoundBase asks the user to confirm before sending the change. Declare it on anything that reboots the unit or drops the connection. |

### Channel scan — the reserved `scan` command

A product that declares the catalog capability `scan` gets SoundBase's
channel sweep: the Scan button on its channel rows. SoundBase starts and
stops the sweep through `setProperty` with the reserved `propertyId` `scan`
— no descriptor needed — and reads the sweep back from the core state key
`scan`. (Normative: `property-control.openapi.yaml` "The reserved `scan`
command" and `ScanCommand`; `channel-monitoring.openapi.yaml` "Channel scan"
and `ScanValue`. PropertyControl 1.2 and ChannelMonitoring 1.3.)

```js
{ requestId, propertyId: 'scan', channelIndex: 1,
  value: { action: 'start', startMHz: 470, endMHz: 558, stepKHz: 25 } }
{ requestId, propertyId: 'scan', channelIndex: 1, value: { action: 'stop' } }
```

SoundBase asks for the range the device reports (its `frequencyRange`) at the
step it reports. **Clamp, do not reject:** snap the range into what the
receiver tunes and the step onto one it supports, start the sweep, and echo
what you settled on. Then report the sweep as `scan` state, every value
carrying the channel and an increasing `seq`:

```js
this.onState('scan', { state: 'started', channel: 1, seq: 0,
                       startMHz: 470.2, endMHz: 557.8, stepKHz: 25 });
this.onState('scan', { state: 'result', channel: 1, seq: 1,
                       data: [{ freq: 470.2, amp: -102.5 }, /* MHz, dBm */] });
this.onState('scan', { state: 'completed', channel: 1, seq: 412 });
// or: { state: 'failed', channel: 1, seq, reason: 'Receiver is locked' }
// after a stop: { state: 'stopped', channel: 1, seq }
```

- `started` sets the range and step SoundBase measures progress and the end
  of the sweep against, so send the clamped values, not the request.
- `result` batches go in ascending frequency, the first near `startMHz`.
  SoundBase abandons a sweep that delivers no points within 15 seconds.
- `seq` is there because the shell drops a value identical to the previous
  one for the same key; two flat-noise batches would otherwise vanish.
- `completed` ends the sweep; a device that cannot tell when it is done may
  simply stop at its last batch — points within two steps of `endMHz` end it.
- If the sweep cannot start at all, throw from `setProperty` (`HttpError(400,
  …)` for a channel the device does not have, anything else for `503`):
  SoundBase abandons the sweep at once. A failure later in the sweep is
  `failed` with a `reason` a person can act on.
- `stop` for a sweep that is not running does nothing. One sweep runs at a
  time across SoundBase; a value for another channel, or after SoundBase
  ended the sweep (stopped, failed, the device removed), is ignored.

### `close()`, `onWarnings`, `onFatal`, `setAlertSettings`

As for the spectrum-analyzer adapter. `close()` stops your timers and
releases the transport; `onWarnings` reports the complete current set of
conditions worth a person's attention, and a warning tagged with a declared
`kind` can become an alert
([core 1.6](#warnings-that-become-alerts--core-16)); `setAlertSettings` is
how the project's alert settings reach you after `open()`; `onFatal(err)`
says the transport is gone. After `onFatal` the shell ignores anything the dead adapter still
reports, so a late timer tick cannot resurrect a stale reading.

---

## `createIntercomAdapter(device, pluginConfig)`

IntercomMonitoring 1.0 (`spec/intercom-monitoring.openapi.yaml`). One device
is one whole intercom system: an antenna net, a matrix, a party-line base
station. Its beltpacks, antennas, stations, channels and the rest are entities
*inside* its snapshot, never devices of their own, and it never lands in a
zone next to RF devices.

```js
export function createIntercomAdapter(device, pluginConfig) {
  return {
    capabilities,            // a Set of registry ids: spec/intercom/capabilities.json
    async connect() {},      // → the first whole IntercomSnapshot
    subscribe(listener) {},  // listener(snapshot) on every change; → unsubscribe
    getSnapshot() {},
    getConnectionState() {}, // 'connecting' | 'live' | 'degraded' | 'closed'
    validate(command) {},    // optional: why the system would refuse it, or null
    async execute(command) {}, // → { ok, error? }
    disconnect() {},
  };
}
```

**Hand over the whole snapshot every time.** Build it to
`spec/intercom/snapshot.schema.json`, with every section a fresh object rather
than one you mutate in place. The shell works out which sections changed,
coalesces them over 250 ms and sends only those, so a battery dropping by one
percent costs one section.

**Report what the system said, at its resolution.** A four-step signal is
`{ step, steps: 4 }`, never an invented percentage. No reading is `null`,
not zero.

**Commands arrive already checked.** Before `execute` sees a command, the
shell has validated it against `spec/intercom/commands.schema.json`, refused
anything missing from `capabilities` or outside the user's `intercomAllow`
list, asked for a two-step confirmation of every command the registry marks
show-impacting, and applied the write rate limit. With `intercomDryRun` on it
never calls `execute` at all. `validate` is for refusals only the system
knows about: a pack that is not registered, or a blank name. Add the
`intercomAllow` and `intercomDryRun` config fields to your manifest so users
can set them.

**The snapshot is the result, not the return value.** `{ ok: true }` means the
system took the command. SoundBase shows the change when it arrives in the
next snapshot.

The template's synthetic intercom (`SyntheticIntercomAdapter` in `adapter.js`)
is a complete example.

---

## Errors and what the host sees

| You do | The host sees |
|---|---|
| throw from `open()` | device `failed`, your message, `503 device_unavailable` |
| throw `HttpError(400, …)` from `setProperty` | that status and code; anything else is `503 device_unavailable` |
| call `onState` with a key the contract refuses | patch dropped, a `dropped-state-…` warning on the plugin, a line in the log |
| throw from `applyConfig` / `startSweep` / `stopSweep` | `503 device_unavailable` with your message |
| `throw new HttpError(409, 'busy', '…')` | that exact status and code — import `HttpError` from `@soundbase/plugin-shell` when you need a specific one |
| call `onFatal(err)` | device `failed`, sweep stopped, adapter closed, process alive |
| return a config missing `startHz`/`stopHz`/`pointCount` | `502 bad_adapter_config` |
| let the process crash | plugin restarted with backoff, up to 5 times |

Messages reach a plugin log the user can open, and an RF coordinator an hour
before doors is the person reading it. `Serial port /dev/tty.usbmodem401 is no
longer present` is worth ten of `Error: read ECONNRESET`.

---

## Plugin-level hooks

`main.js` subclasses `SoundBasePlugin`, overrides `discoverDevices`, and
attaches whichever adapter factories `adapter.js` exports:

```js
import * as adapter from './adapter.js';

class Plugin extends SoundBasePlugin {
  async discoverDevices() {
    return adapter.discoverDevices?.(this.config) ?? [];
  }
}
if (typeof adapter.createSpectrumAnalyzerAdapter === 'function') { /* wired */ }
if (typeof adapter.createMonitoringAdapter === 'function') { /* wired */ }
if (typeof adapter.createIntercomAdapter === 'function') { /* wired */ }
```

**You almost certainly need nothing else.** `this.config` — the current values
of your `pluginConfigFields` — is already threaded into every one of your
exports, which is why no first-party plugin overrides anything further and
why every `main.js` in existence is byte-identical.

The base class does offer more, for the rare case where the plugin *as a
whole*, not one device, has work to do:

| | |
|---|---|
| `async init(pluginConfig)` | the first configuration push after the process starts. This is what brings the plugin up. |
| `async configUpdated(pluginConfig)` | every later push |
| `async destroy()` | shutdown; the shell has already closed every device |
| `get config()` | latest `pluginConfigFields` values |
| `get manifest()` | the parsed manifest |
| `log(level, message)` | into the host's per-plugin log, which the user can open |
| `updateStatus(status, message)` | `'ok'`, `'failed'`, `'bad-config'` or `'needs-setup'` for the plugin itself |

Throwing from `init` or `configUpdated` marks the plugin `bad-config` with your
message — the right response to "the address field is empty", which is a
configuration problem the user can fix, as distinct from a runtime failure
worth retrying. `needs-setup` (core 1.3) is for the third case: nothing in the
configuration is wrong, but this machine is missing something the plugin
cannot install for itself — a compiler, a driver, firmware images. Report it
with a message that names the exact commands, keep looking on a timer, and
report `ok` yourself when they have been run; the badge reads "Needs setup"
rather than "Bad config", and no setting has to be touched to clear it.

### Text the user reads

A status message and a config field's `help` are shown in SoundBase as a small
subset of Markdown: paragraphs, numbered and bulleted lists, **bold**,
*emphasis*, `inline code`, fenced code blocks and `http://` or `https://`
links. Nothing else — headings, images, tables and raw HTML come out as plain
text.

A fenced block gets a **Copy** button, so when the user has commands to run,
give each one its own block inside a numbered step instead of writing them
into a sentence:

````js
this.updateStatus(
  'needs-setup',
  [
    'The sweep engine cannot be built yet. In a terminal, run these in order:',
    '',
    '1. Install the build tools:',
    '   ```sh',
    '   brew install cmake ninja uhd',
    '   ```',
    '2. Fetch the firmware images:',
    '   ```sh',
    '   node scripts/fetch-images.mjs',
    '   ```',
    '',
    'Leave SoundBase open; this clears by itself once they are installed.',
  ].join('\n')
);
````

Keep it short. Most plugins need one sentence here, and plain text with no
Markdown in it is shown exactly as written. A host older than this rendering
shows the characters as typed, which for a numbered list is still readable.

Adding one of these is the only legitimate reason to touch `main.js`. Keep the
change inside the class body; leave the imports and the `runPlugin` call
exactly as they are. (`npm run doctor` will start warning that `main.js` has
been edited. That warning is doing its job — it is aimed at the much more
common case where something that belonged in `adapter.js` ended up here.)
