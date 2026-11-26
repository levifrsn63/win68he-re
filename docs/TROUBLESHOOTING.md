---
slug: /troubleshooting
sidebar_label: Troubleshooting
---

# Troubleshooting

## The keyboard is missing from the picker

Use desktop Chrome or Edge and open the configurator over HTTPS or localhost. Check that USB access is allowed, the cable carries data, and the keyboard is plugged directly into a working port. If the keyboard is on AULA stock firmware, use the Flash tab for the first install. The configuration picker is for the custom firmware.

## The bootloader is missing

Unplug the board, hold **S + G + C**, and plug it back in while holding the keys. Release them, then choose **Connect bootloader** from Flash. A board already in bootloader mode won't appear in the normal connection picker. If your browser cannot open it, use the [command-line updater](FIRMWARE.md#check-and-install).

## The write stopped

Keep the board connected until the tool reports completion or an error. If it reports an error, re-enter the bootloader and retry a complete verified image. The configurator should report version 0.6.0 after custom firmware reconnects. For a return to factory firmware, follow [Install and restore](FIRMWARE.md#flash-from-the-browser).

## Key travel looks wrong

Release all keys before using **Device → Re-zero keys**. If bottom-out is inaccurate, choose **Forget bottom-out**, then press the affected keys through their full travel. Inspect the readings in Performance. Check the switch travel scale, dead zones and rapid-trigger sensitivity.

## A script or device name did not apply

Save scripts explicitly, then test the binding. Sequence handlers need no binding on firmware 0.5.0 or newer. The USB product name requires firmware 0.6.0 or newer and applies after reconnecting. Windows can display a cached friendly name.

## Report an issue

Include your wired keyboard model, firmware and protocol version, browser and operating system, and numbered steps to reproduce. For a flash issue, include whether the bootloader appeared and the exact status shown. For a script issue, include a minimal example. [Open a GitHub issue](https://github.com/levifrsn63/win68he-re/issues)
