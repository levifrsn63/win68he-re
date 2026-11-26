# Mirage 68

Custom firmware and a browser configurator for the AULA WIN68 HE **SI2828HEARGB**. Tune actuation, rapid trigger and lighting, remap layers, and run scripts directly on the keyboard.

| Start here | What you'll find |
| --- | --- |
| [Documentation site](https://mirage68.vercel.app/documentation/) | Setup, all configurator tabs, recovery and development |
| [Web configurator](webui/README.md) | Local setup, demo mode and Vercel deployment |
| [Scripting guide](docs/SCRIPTING.md) | Key sequences, timed input, branching and limits |
| [Firmware and updater](docs/FIRMWARE.md) | Build, verify, install and recover the firmware |
| [Hardware notes](docs/NOTES.md) | Sensor map, flash layout and stock bootloader research |

## Connect or flash

Open [Mirage 68](https://mirage68.vercel.app/home) and choose [Flash](https://mirage68.vercel.app/flash) or [Docs](https://mirage68.vercel.app/documentation/). Use desktop Chrome or Edge for keyboard access. Connect a keyboard running the custom firmware, or open **Flash** to install firmware 0.6.0 or restore AULA stock firmware 3.14.30 on the wired SI2828HEARGB.

In firmware 0.6.0 and later, **Device → USB device name** sets the product name advertised over USB. Save the name and reconnect the keyboard to apply it.

## Profiles and community

Use **Profiles** to export or restore both keymaps, actuation, rapid trigger, lighting, SOCD, rollover, switch travel and saved scripts. USB names and sensor calibration stay on the keyboard.

Use [Community](https://mirage68.vercel.app/community) to exchange exported profiles and script packs. The page reads the latest open share posts from GitHub. Open a preset to review it before applying it. Download shared scripts and import them from the Scripts tab. Posting and comments use a GitHub account.

The landing page uses [React Bits](https://reactbits.dev/) for Glare Hover, Animated Content, and Spotlight Card. [License](webui/REACT-BITS-LICENSE.md)

## A sequence with a second step

Press **Q → W → E** within 800 ms to light the board. Enter confirms the action within three seconds. A timeout flashes red.

```text
on sequence q, w, e within 800ms {
  led all #ffb020
  if await(enter, 3s) {
    tap f2
  } else {
    led all #f33
    wait 250ms
  }
  led all off
}
```

Open **Scripts → Examples → Sequence with confirmation** and focus the preview input to try both outcomes. On the keyboard, sequence handlers require firmware **0.5.0** or later and start working after **Save to keyboard**.

## Run locally

Requires Node.js 24 and npm.

```sh
npm --prefix webui ci
npm --prefix webui run dev
```

Open [the local demo](http://localhost:5168/?demo) without hardware. To configure your keyboard, open [the configurator](http://localhost:5168/) in Chrome or Edge and select **Connect keyboard**.

The USB updater erases saved settings and scripts. Check the keyboard model and export your scripts before flashing.
