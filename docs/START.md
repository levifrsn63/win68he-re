---
slug: /
sidebar_label: Start here
description: Connect, configure, script, or restore the wired AULA WIN68 HE.
---

# Mirage 68 documentation

Mirage 68 is custom firmware and a browser configurator for the wired **AULA WIN68 HE SI2828HEARGB**. The keyboard runs actuation, lighting and scripts on-device after settings are saved. The configurator uses USB from desktop Chrome or Edge.

## Start with your keyboard

1. Check the model on the keyboard or its packaging. Firmware here targets **SI2828HEARGB**.
2. Open **Configurator** in the top bar. If your board already runs the custom firmware, plug it in and select **Connect keyboard**.
3. For a stock board, open **Flash** and follow [Install and restore](FIRMWARE.md). The Flash tab is available before connecting.
4. After connecting, use [the configurator guide](CONFIGURATOR.md) to set up your keys.

:::caution Before flashing
Export any scripts and record settings you want to keep. Flashing erases settings, calibration, scripts and custom USB names.
:::

## Where to go next

| I want to… | Read |
| --- | --- |
| Change actuation, remap keys or tune lighting | [Configurator](CONFIGURATOR.md) |
| Back up settings or share a preset | [Profiles and Community](CONFIGURATOR.md#profiles) |
| Run actions after a key sequence or wait for another press | [Scripting](SCRIPTING.md) |
| Install an update or restore AULA stock firmware | [Install and restore](FIRMWARE.md) |
| Solve a USB, flashing or calibration problem | [Troubleshooting](TROUBLESHOOTING.md) |
| Fork, build, preview or deploy my own copy | [Development](DEVELOPMENT.md) |

The configurator uses real USB by default. To explore without hardware, add `?demo` to its URL. Demo mode simulates settings and scripts and disables USB flashing.
