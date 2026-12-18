# Manifest reference

`soundbase-plugin.json` is your plugin's identity card. SoundBase validates it
**before it will spawn your process**, so an invalid manifest means a plugin
that never starts and never explains why.

```bash
npm run manifest    # validate against the contract's own schema
```

The normative schema is
`node_modules/@soundbase/plugin-contract/spec/soundbase-plugin.schema.json`.
The same validator runs in three places — this script, the shell at boot, and
SoundBase before spawning — so if it passes here it passes there.

**Unknown properties are tolerated everywhere.** A manifest written for a newer
host still loads on an older one; that is deliberate and load-bearing.

## Top level

| Field                | Required |                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| -------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `manifestVersion`    | ✓        | Always `1`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `id`                 | ✓        | Lowercase letters, digits and hyphens, starting with a letter or digit. Namespaces every `deviceTypeId` you ship and is **stored in users' projects** — see the warning below.                                                                                                                                                                                                                                                                                                                               |
| `name`               | ✓        | Human-readable plugin name, shown in the plugin manager.                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `version`            | ✓        | Yours to choose. Semver is expected but not enforced.                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `contract`           | ✓        | Which contract you implement. See below.                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `runtime`            | ✓        | `{ "type": "node", "entrypoint": "main.js" }`. `node` is the only runtime type today, and the entrypoint must resolve inside your plugin folder.                                                                                                                                                                                                                                                                                                                                                             |
| `products`           | ✓        | At least one. The models you provide.                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `license`            |          | SPDX id or license name. **Required by the Lab** before it will accept a release.                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `platforms`          |          | Which SoundBase Desktop builds this plugin runs on, as `<process.platform>-<process.arch>`: any of `darwin-arm64` (macOS ARM), `darwin-x64` (macOS Intel), `win32-x64` (Windows 64-bit). **Required by the Lab** before it will accept a release. Shown as icons on your listing; Desktop refuses to install or run the plugin on a machine you did not list. Declare only what you have actually run — see [native-runtimes.md](native-runtimes.md). A manifest without it loads on every machine, ungated. |
| `repository`         |          | URL. Shown to users deciding whether to trust you.                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `maintainers`        |          | `[{ name, email?, url? }]`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `deployment`         |          | `["managed"]` — spawned and supervised by SoundBase. `"attached"` (a plugin running elsewhere on the network) is reserved and not yet supported.                                                                                                                                                                                                                                                                                                                                                             |
| `deviceConfigFields` |          | The form SoundBase shows when a user adds one of your devices.                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `pluginConfigFields` |          | The form for settings belonging to the plugin as a whole.                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `template`           |          | Lineage. Leave it alone — see below.                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `stateKeys`          |          | Every state key a `ChannelMonitoring` adapter may report: core keys by name, extension keys with their definition. `[]` for a spectrum analyzer. See below.                                                                                                                                                                                                                                                                                                                                                  |
| `limits`             |          | `maxCommandsPerSecond`, `burst`, `maxInFlight`. Advisory.                                                                                                                                                                                                                                                                                                                                                                                                                                                    |

> **Choose `id` before you publish anything.** It namespaces every
> `deviceTypeId` you ship, and those ids are saved inside users' projects.
> Changing it later strands every device they configured. `npm run rename
<id>` updates the five places it appears.

## `contract`

```json
"contract": {
  "core": "1.6",
  "modules": { "SpectrumAnalyzer": "1.3", "ChannelMonitoring": "1.3", "PropertyControl": "1.2" }
}
```

`core` is mandatory; `modules` names the capability modules you implement —
`SpectrumAnalyzer` for spectrum sources, `ChannelMonitoring` for receivers
and IEM transmitters that appear in device monitoring, `PropertyControl` for
writable settings on those. Declare the ones your adapter implements. A
matching **major** version is treated as compatible.

This is the **only** field that governs compatibility. Not `version`, and
definitely not `template`.

## `products`

One entry per model. A product is a _type_ of device; a device is an instance
of one.

```json
{
  "deviceTypeId": "plugin:acme-network/sa-3000",
  "manufacturer": { "id": "acme", "name": "Acme Instruments" },
  "model": {
    "id": "sa-3000",
    "name": "SA-3000",
    "displayName": "Acme SA-3000"
  },
  "family": { "id": "acme-sa", "name": "Acme SA" },
  "capabilities": { "spectrumAnalyzer": true },
  "traits": { "isSpectrumAnalyzer": true }
}
```

|                |                                                                                                                                                                                                                                                                                                                              |
| -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `deviceTypeId` | **Required.** Must match `plugin:<your-id>/<model>` exactly. This is what your adapter returns as a device's `product`, and what a saved project records.                                                                                                                                                                    |
| `manufacturer` | **Required.** `{ id, name }`.                                                                                                                                                                                                                                                                                                |
| `model`        | **Required.** `{ id, name, displayName? }`. `displayName` is what the picker shows; `name` is the fallback.                                                                                                                                                                                                                  |
| `family`       | Optional. Groups related models.                                                                                                                                                                                                                                                                                             |
| `capabilities` | What this product can do, keyed by SoundBase catalog capability id, each `true` or `"conditional"`. `{ "spectrumAnalyzer": true }` for an analyzer. **This is also what decides which adapter a device gets**: `spectrumAnalyzer` → `createSpectrumAnalyzerAdapter`; anything else → `createMonitoringAdapter`; both → both. |
| `traits`       | Static facts about the model. `{ "isSpectrumAnalyzer": true }`. For monitored devices, see below.                                                                                                                                                                                                                            |
| `channelName`  | Rules for channel names, for monitored devices. See below.                                                                                                                                                                                                                                                                   |
| `layout`       | How SoundBase draws the product, for monitored devices. See below.                                                                                                                                                                                                                                                           |

Support several models by listing several products and returning the right
`product` per device from `discoverDevices`. One plugin, one manufacturer's
range, is the usual shape.

### Monitored devices

A receiver or IEM transmitter is a product whose `capabilities` name what it
reports and whose `traits` say what class of thing it is:

```json
{
  "deviceTypeId": "plugin:acme-iem/tx2",
  "manufacturer": {
    "id": "acme", "name": "Acme",
    "logo": { "light": "logos/acme-light.svg", "dark": "logos/acme-dark.svg" }
  },
  "model": { "id": "tx2", "name": "TX-2", "displayName": "Acme TX-2 Stereo IEM" },
  "capabilities": { "meters": true, "frequency": true, "name": true, "mute": true, "receivers": true },
  "traits": { "isTransmitter": true, "isIem": true, "isRackDevice": true, "channelCount": 2 },
  "channelName": { "maxLength": 8, "uppercase": true, "allowsSpaces": true, "allowedChars": "^[A-Z0-9 _-]*$" },
  "layout": { "channel": [ … ], "device": [ … ], "entities": { "receiver": [ … ] } }
}
```

|                     |                                                                                                                                                                                                                                                                                                                                                                    |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `capabilities`      | SoundBase catalog ids: `meters`, `frequency`, `name`, `mute`, `battery`, `receivers`, `gain`, `power`, … (the schema lists them). `"conditional"` means the device reports it per unit once opened. Unknown ids are tolerated.                                                                                                                                     |
| `traits`            | `isReceiver`, `isTransmitter`, `isIem`, `isRackDevice`, `isPortable`, `isCharger`, `isBaseStation`, `channelCount`, `slotCount`. The device class is the combination — an IEM transmitter is `isTransmitter` + `isIem`; there is no `isMic`. For a combo unit, `channelRoles: ["rx", "rx", "iem"]` gives each channel its role and must agree with `channelCount`. |
| `manufacturer.logo` | `{ light, dark }` — SVG or PNG files inside your plugin folder, at most 64 KB each, one per colour scheme. Shown on the device's cards. A bad file is a warning in the plugin manager, not a load failure.                                                                                                                                                         |
| `channelName`       | What SoundBase enforces before it sends a rename: `maxLength` (required), `uppercase`, `allowsSpaces`, `allowedChars` (an ECMAScript regular expression the whole name must match).                                                                                                                                                                                |
| `layout`            | See next section. Omit it and SoundBase draws the standard receiver or IEM tile from the traits.                                                                                                                                                                                                                                                                   |

### `layout`

What the device's cards show: a list of primitives in three **slots**, each
bound by a dotted path to the state your adapter reports. A layout says
_what_ a channel reports; SoundBase decides _where_ each node goes, so your
device has the shape of the cards beside it.

| Slot                | Drawn                                   | Bind paths relative to                                             |
| ------------------- | --------------------------------------- | ------------------------------------------------------------------ |
| `channel`           | once per channel                        | that channel's state — `frequency`, `meters.af`, `x.acme.packLink` |
| `device`            | once                                    | the device — `deviceName`, `connection.connected`                  |
| `entities.receiver` | once per receiver paired to the channel | the receiver — `name`, `battery`, `meters.rf1`                     |

Seven node types:

| Node        | Fields                                             | Draws                                                                                                                                                        |
| ----------- | -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `meter`     | `bind`, `metric`, `label?`                         | a meter with the scale and colours of that metric: `AUDIO_LEVEL`, `AUDIO_LEVEL_RIGHT`, `RF_LEVEL`, `QUALITY`, `BATTERY`, `MUTE`, `INTERFERENCE`, `DIVERSITY` |
| `indicator` | `bind`, `label?`, `tone?`, `on?`                   | a lamp, lit when the bound value equals `on` (default `true`)                                                                                                |
| `value`     | `bind`, `label?`, `unit?`, `format?`, `precision?` | text; `format` is `text`, `number`, `integer`, `frequency`, `dbm` or `percent`                                                                               |
| `battery`   | `bind`, `label?`                                   | a battery gauge from `{ percent, lifetimeInMinutes? }`, a bar gauge `{ bars, barCount, low }`, or a bare percentage                                          |
| `text`      | `text`, `tone?`                                    | static text                                                                                                                                                  |
| `group`     | `children`, `label?`, `direction?`                 | a row or column of nodes in an entity row; in the `channel` slot it only gathers nodes (see below)                                                           |
| `control`   | `propertyId`, `label?`                             | a `PropertyControl` descriptor, offered in the device's settings                                                                                             |

`tone` is one of the theme's semantic tones — `neutral`, `info`, `success`,
`warning`, `destructive` — and is the only colour a layout may ask for.
A node of a type this version does not define is dropped by the renderer, so
a layout written for a newer SoundBase still draws what an older one knows.
A node bound to a path that never arrives draws its empty state. The template
plugin's second product carries a complete worked layout.

#### Where channel nodes go

On the grid card the `channel` slot's nodes are placed by type, in the order
you list them:

| Node                                           | Goes to                                                                                                                                                                                     |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `meter`                                        | the meter strip. `AUDIO_LEVEL` followed by `AUDIO_LEVEL_RIGHT` draws as one stereo meter with the dB scale between.                                                                         |
| `value`, `text`, `indicator`                   | the status cells. A `value` shows its bare reading, with its `label` on hover. The card shows the first **four** cells (eight when there is no mute cell); the list view shows all of them. |
| the `indicator` bound to `mute`                | the large mute cell, red when muted                                                                                                                                                         |
| `battery`                                      | the row under the meters                                                                                                                                                                    |
| anything bound to `channelName` or `frequency` | nowhere — the card shows both in its own bands                                                                                                                                              |
| `control`                                      | the device's settings, not the card                                                                                                                                                         |

So list the three or four readings that matter most first. `group` and
`direction` do not move a channel node. The list view files the same nodes
into its columns.

#### Layout properties added in ChannelMonitoring 1.1

All four are optional, and an older SoundBase ignores them and draws the
layout as before. Your plugin needs an SDK that implements ChannelMonitoring
1.1 as well: the shell reports your layout to SoundBase through the contract
package it was installed with, and an older one leaves these properties off.
Declare `"ChannelMonitoring": "1.1"` when you move to that SDK.

| Property      | On                                       | Does                                                                                                                                                                                                                                                                                                                |
| ------------- | ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `meterStyle`  | the layout                               | `"led"` (the default) draws every meter as a column of LEDs, `"bar"` as a filled bar. One choice per layout.                                                                                                                                                                                                        |
| `region`      | a node with a `bind`, or `text`          | overrides the placement above: `"cells"` (a status cell — also how a `frequency` value or the `mute` indicator gets there), `"primary"` (an `indicator` as the large cell in place of mute, lit in its `tone`), `"footer"` (the row under the meters), `"detail"` (off the grid card; the list view still shows it) |
| `visibleWhen` | any node                                 | draws the node only while a condition on the slot's state holds; on a `group` it hides everything inside                                                                                                                                                                                                            |
| `labelFrom`   | `meter`, `indicator`, `value`, `battery` | reads the label from state, with `label` as the fallback                                                                                                                                                                                                                                                            |

A condition is `{ "bind", "equals"?, "notEquals"?, "in"? }`. Every operator
you name must hold; with none, the bound value must be truthy. A hidden cell
gives its place to the next one.

`labelFrom` is `{ "bind", "map"? }`. With a `map` the bound value picks the
text and `label` is shown when it picks none; without one the bound value is
the text.

```json
"layout": {
  "meterStyle": "bar",
  "channel": [
    { "type": "meter", "bind": "meters.af", "metric": "AUDIO_LEVEL", "label": "L",
      "labelFrom": { "bind": "audioModes.txMode", "map": { "mono": "M" } } },
    { "type": "meter", "bind": "meters.afR", "metric": "AUDIO_LEVEL_RIGHT", "label": "R",
      "labelFrom": { "bind": "audioModes.txMode", "map": { "mono": "M" } } },
    { "type": "value", "bind": "audioModes.txMode", "label": "Audio" },
    { "type": "value", "bind": "x.acme.diagnostics", "region": "detail" },
    { "type": "indicator", "bind": "x.acme.limiter", "label": "Limiter",
      "visibleWhen": { "bind": "audioModes.txMode", "notEquals": "mono" } },
    { "type": "indicator", "bind": "mute", "label": "RF mute" }
  ]
}
```

Conditions and bound labels read the state that redraws the card. In the
`channel` slot that is everything except `meters`, which is polled
separately and cannot drive a label or hide a node.

#### A meter's own scale (ChannelMonitoring 1.3)

A `meter` is drawn on its metric's scale — RF in dBm, audio in dBFS. When
your device's reading is not in that unit, give the meter a `scale` instead
of converting the reading into one it does not have:

| Key | Does |
|---|---|
| `min`, `max` | the values at which the meter is empty and full; `max` must be greater than `min` |
| `unit?` | what the value is measured in, shown with the range on hover — name only a unit the reading really has (`"%"` for a relative bar) |
| `warnAt?`, `alarmAt?` | from these values up the meter is drawn in the warning and alarm colours |
| `steps?` | how many LEDs the meter has (default 8). `1` makes it a single on/off lamp, in either meter style |
| `ticks?` | up to 12 labelled points drawn beside the meter on the grid card: a bare number, or `{ value, label? }` (label up to 8 characters, the value when absent). Values are in the scale's units, so a reading you map nonlinearly onto the meter gets its ticks where that reading falls |
| `tickUnit?` | the unit the tick labels are in, when it is not `unit` — e.g. `"µV"` over a relative RF bar; shown on hover |

The metric still decides the meter's list-view column and colour family. A
scaled meter is display only: it is not recorded as its metric's telemetry
and adds no chart to the device's timeline, since its value is in other
units. `MUTE` and `DIVERSITY` meters, and one-step scales, are lamps in
both meter styles; a diversity lamp lights in the accent colour, a mute lamp in
red.

```json
{ "type": "meter", "bind": "meters.afPercent", "metric": "AUDIO_LEVEL", "label": "AF",
  "scale": { "min": 0, "max": 100, "unit": "%", "warnAt": 82.5, "alarmAt": 97.5 } },
{ "type": "meter", "bind": "meters.afPeak", "metric": "AUDIO_PEAK", "label": "PK",
  "scale": { "min": 0, "max": 1, "steps": 1, "alarmAt": 1 } }
```

Two adjacent meters whose scales label alike — an A/B pair of RF bars —
share one column of tick labels between them. The bar itself stays linear in
the bound value; ticks only letter it. A tick outside `min..max`, or a
repeated value, is ignored.

```json
{ "type": "meter", "bind": "meters.rfAPercent", "metric": "RF_LEVEL", "label": "RF A",
  "scale": { "min": 0, "max": 100, "tickUnit": "µV",
             "ticks": [ { "value": 11, "label": "3" }, { "value": 34, "label": "10" },
                        { "value": 56, "label": "30" }, { "value": 79, "label": "100" },
                        { "value": 100, "label": "300" } ] } }
```

Presentation options (ChannelMonitoring 1.3, ignored by a host that predates them):

| Key | On | Does |
|---|---|---|
| `caption` | `meter` | the grid card's caption under the meter instead of its `label` (`""` for none); a pair sharing a tick column and a caption is captioned once, under it |
| `shape` | lamp `meter` | `"square"` draws a diversity / peak lamp as a block; `"strip"` draws it as a flat strip as wide as a bar, e.g. an AF peak; round by default |
| `tone` | `meter` | the colour the meter fills in where nothing is wrong (`info`, `success`, … as on an indicator), in place of its metric's; warning and alarm colours are unchanged |

When a meter strip falls into two or more captioned groups — a pair
sharing a tick column and a caption, or a captioned meter with its own tick
column — the grid card draws each group as one half of the strip with a
divider between them, and writes the captions on one line beneath (e.g. RF
beside AF). Each group's lamps head its bars at their
own height in bar style, so an AF peak `strip` sits higher than the RF diversity squares.

Besides PropertyControl 1.1's `label` (the settings row's name), PropertyControl 1.2 descriptors
may carry `order` (lower first; ties and rows without one keep the order
`open()` lists them in) and, on a boolean or enum value, `labels` (how each
value is shown, keyed by the value as a string). Commands still carry the
value itself.

`scale` is ChannelMonitoring 1.3. A SoundBase or shell that predates it
drops the key and draws the meter on its metric's scale, where a percentage
would read as an overloaded dBm or dBFS meter — so depend on the SDK version
that has it before you use it.

### `stateKeys`

The keys a `ChannelMonitoring` adapter may pass to `onState`:

```json
"stateKeys": [
  "meters", "frequency", "channelName", "mute", "txPower", "receivers",
  { "key": "x.acme-iem.packLink", "scope": "channel", "op": "merge" }
]
```

A bare string must be a **core key** from
`node_modules/@soundbase/plugin-contract/spec/state-keys.json` — SoundBase's
own state vocabulary, whose scope and patch operation are fixed there. An
**extension key** is anything SoundBase has no word for: it is named
`x.<your-id>.<key>` so it can never collide with a core key, and it carries
its own `scope` (`device` or `channel`) and `op` (`replace` or `merge`).
Reporting a key that is not in this list is dropped and flagged as a warning
on your plugin.

### `alertKinds`

Core 1.6. The conditions your plugin reports that SoundBase may record as
alerts, in the order the project's alert settings list them:

```json
"alertKinds": [
  { "id": "pack-battery-low", "label": "Pack battery low",
    "help": "A linked bodypack is at or below the project's battery threshold.",
    "default": true, "severity": "warning" },
  { "id": "rf-mute", "label": "RF muted",
    "help": "The transmitter's RF output is off.", "default": false }
]
```

|                |                                                                                                                                   |
| -------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `id`           | what a warning's `kind` names. Part of the alert key SoundBase stores, so never rename it                                         |
| `label`        | up to 80 characters: the setting's name, the alert log's filter, and the alert's title                                            |
| `help`         | one or two sentences under the setting                                                                                            |
| `default`      | whether the kind is on in a project that has never set it                                                                         |
| `severity`     | optional; what the kind is usually reported at, shown beside it. Each warning still carries its own                               |
| `clearAfterMs` | optional; how long a warning must stay gone before its alert resolves. Absent, 10 s. Raise it for a condition that comes and goes |

The switches belong to the project, so every Desktop on a project records
the same alerts. Your adapter learns them from `device.alerts`; see
[warnings that become alerts](adapter-reference.md#warnings-that-become-alerts--core-16).
Ids must not repeat.

## Config fields

Both `deviceConfigFields` and `pluginConfigFields` use one vocabulary, and so
do the [device controls](adapter-reference.md#device-controls) your adapter
declares at `open()`. Learn it once.

```json
{
  "id": "host",
  "type": "textinput",
  "label": "IP address",
  "required": true,
  "manualOnly": true,
  "help": "The analyzer's address on the show network."
}
```

| Property             |     |                                                                                                                                                                                                                                                                                |
| -------------------- | --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `id`                 | ✓   | The key this field's value appears under.                                                                                                                                                                                                                                      |
| `type`               | ✓   | `textinput`, `number`, `dropdown`, `checkbox`, `static-text`.                                                                                                                                                                                                                  |
| `label`              | ✓   | Shown beside the input.                                                                                                                                                                                                                                                        |
| `default`            |     | Value the form starts from when the project has none saved.                                                                                                                                                                                                                    |
| `required`           |     | Marks the field mandatory.                                                                                                                                                                                                                                                     |
| `secret`             |     | Masks the input. Note that project data is not encrypted — see the caveat below.                                                                                                                                                                                               |
| `manualOnly`         |     | `deviceConfigFields` only. Asked for only when the user adds a device by address. A device your `discoverDevices` returned is listed without the field, so set it on anything discovery already knows: an address, a port, a pinned fingerprint. See below.                    |
| `ephemeral`          |     | `deviceConfigFields` only. Handed to your adapter once, on the add that collected it, and never stored in the project: a pairing or setup code. The field starts empty every time. Plugin settings and device controls ignore it and store every value.                        |
| `choices`            |     | `[{ id, label }]`. Required for `dropdown`, ignored otherwise.                                                                                                                                                                                                                 |
| `unit`               |     | Suffix shown beside the input, e.g. `dBm`, `Hz`.                                                                                                                                                                                                                               |
| `min`, `max`, `step` |     | For `number`. **Advisory — clamp in the adapter too.**                                                                                                                                                                                                                         |
| `help`               |     | Explanation of the field, opened from a **?** beside its label rather than printed on the form. A small subset of Markdown is rendered — see [Text the user reads](adapter-reference.md#text-the-user-reads). For a `static-text` field, this or `default` is the note itself. |

**Which list does a field belong in?**

- **`deviceConfigFields`** — anything that identifies or addresses _one_
  device: an IP address, a port, a serial path, a channel. The values arrive in
  `device.config` and are stored per device in the project, so they travel to
  whoever opens it next.
- **`pluginConfigFields`** — anything that belongs to the plugin as a whole: a
  list of addresses to probe during discovery, a network interface, a
  simulation toggle. The values arrive as the second argument to both your
  exports, and as `this.config`.

**The `host` field.** A `deviceConfigFields` entry whose `id` is exactly
`host` tells SoundBase that the field holds the device's network address. It
is optional: `required` only makes the form insist on a value. With it,
SoundBase:

- refuses a manual add, Single or Bulk, at an address already used by a
  monitored device in the zone (built-in or plugin, online or offline) or by a
  device it has discovered, and in Bulk an address entered twice;
- offers the product in **Bulk Add** when every other required field has a
  `default`. The row's address fills `host`; the other fields take their
  defaults. Bulk Add accepts IPv4 addresses only;
- shows the saved `host` as the address of a device that is offline;
- lists a spectrum analyzer "by address" in the live-scan picker.

The address check compares IP addresses, not endpoints. Spaces, letter case,
IPv4 leading zeros and any `:port` are ignored, so a second device at the same
IP is refused even on another port. Keep a port in a field of its own (for
example `port`, with a `default`): Bulk Add rejects an address with a port,
and Single Add passes `host` to your adapter exactly as typed.

The address SoundBase shows and checks is the device's live `transport.host`
from `listDevices`, else its saved `host`, else the last `transport.host` it
remembered for the device.

A field with any other id (`ip`, `address`) still reaches your adapter in
`device.config`, and adding and opening work the same. The address check,
Bulk Add and the by-address picker do not, and an offline device shows an
address only if your plugin reported a `transport.host`.

**Discovered devices and `manualOnly`.** SoundBase shows a device's
`deviceConfigFields` under the picker when the user adds it, including a
device your `discoverDevices` found. A field without `manualOnly` is asked for
there too. For an address field that means asking for an address you already
know, and the user types it in, because an empty field looks like it needs
filling. Mark every addressing field `manualOnly: true`. The picker then lists
a discovered device with only the fields that really belong to that unit (a
connection mode, a setup code), and still asks for all of them on the
"(by address)" entry it offers for a product with a `host` field. A device a
user added by hand keeps its address form, because the project has an address
saved for it.

Your adapter has to work when those fields are absent: take the address from
the device id you chose (`net:<host>`) or from what discovery last saw, never
from `device.config` alone.

**Secrets.** `secret: true` masks the input, but device configuration is stored
in project data that syncs, unencrypted. Do not design a plugin that needs a
password to be safe.

## `template`

```json
"template": { "name": "soundbase-plugin-template", "version": "1.0.0" }
```

Lineage: what this plugin was generated from. It is **never** read to decide
whether a plugin works, and you should copy it in and then leave it alone.

It stays useful precisely by going stale. When a template release notes a fix
to, say, the example error handling, this block is what tells you whether that
fix applies to you. Bumping it to match a template you have not actually merged
destroys the only information it carries.

Two plugins built from different template versions can speak exactly the same
contract, and an old lineage does not make an incompatible plugin compatible.

## A complete example

```json
{
  "manifestVersion": 1,
  "id": "acme-network",
  "name": "Acme Networked Analyzer",
  "version": "0.1.0",
  "license": "MIT",
  "repository": "https://github.com/acme/soundbase-plugin-acme",
  "maintainers": [
    { "name": "Acme Instruments", "email": "support@acme.example" }
  ],
  "contract": { "core": "1.5", "modules": { "SpectrumAnalyzer": "1.3" } },
  "runtime": { "type": "node", "entrypoint": "main.js" },
  "deployment": ["managed"],
  "template": { "name": "soundbase-plugin-template", "version": "1.0.0" },
  "products": [
    {
      "deviceTypeId": "plugin:acme-network/sa-3000",
      "manufacturer": { "id": "acme", "name": "Acme Instruments" },
      "model": {
        "id": "sa-3000",
        "name": "SA-3000",
        "displayName": "Acme SA-3000"
      },
      "family": { "id": "acme-sa", "name": "Acme SA" },
      "capabilities": { "spectrumAnalyzer": true },
      "traits": { "isSpectrumAnalyzer": true }
    }
  ],
  "pluginConfigFields": [
    {
      "id": "addresses",
      "type": "textinput",
      "label": "Analyzer addresses",
      "help": "Comma-separated host or host:port"
    }
  ],
  "deviceConfigFields": [
    {
      "id": "host",
      "type": "textinput",
      "label": "IP address",
      "required": true,
      "manualOnly": true
    },
    {
      "id": "port",
      "type": "number",
      "label": "Port",
      "default": 5025,
      "manualOnly": true
    }
  ],
  "stateKeys": []
}
```

This is `examples/network-analyzer/soundbase-plugin.json`, and the adapter that
consumes it is beside it.
