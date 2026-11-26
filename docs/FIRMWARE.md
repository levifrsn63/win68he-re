---
slug: /firmware
sidebar_label: Install and restore
---

# Firmware and updater

This firmware targets the AULA WIN68 HE **SI2828HEARGB** with the stock HID bootloader `2E3C:2F00`. Related keyboards share identifiers, so check the model before selecting a device. Flashing erases application settings, calibration and script storage. Export your scripts and record any settings you want to restore.

## Flash from the browser

1. Open the [live configurator](https://mirage68.vercel.app/) in desktop Chrome or Edge and select **Flash**.
2. Select **Use custom firmware 0.6.0**, choose your own compatible application binary, or download AULA stock 3.14.30, unzip it and select the updater EXE. The page reads the stock firmware from the EXE locally and checks its SHA-256 before enabling restore.
3. Unplug the keyboard. Hold **S + G + C** while plugging it in, then release. If already connected to custom firmware, the Flash tab also offers **Reboot into bootloader** after validating an image.
4. Select **Connect bootloader**, choose the keyboard in the USB picker, and select **Flash custom firmware** or **Restore stock firmware**.
5. Leave the cable connected until writing completes. To verify custom firmware, return to **Connect** and check the reported version. After stock restore, use AULA's configurator.

The bootloader erases configuration, including the USB name. To rename the keyboard after installing custom firmware, use **Device → USB device name**. Leave the field empty and save to restore the default name. Unplug and reconnect to apply the change. Your operating system may cache how it labels a USB device.

If the browser cannot access the bootloader, use the command-line updater below.

## Build

Install CMake, Ninja, Python 3 and Arm GNU Toolchain with newlib Nano. The build uses tools on PATH or the existing Windows tools under `.toolchain`.

```sh
git submodule update --init
cmake -S firmware -B build/fw -G Ninja
cmake --build build/fw
```

The image is `build/fw/win68he_0x08004000.bin`. The board map is generated from the checked-in layout and sensor data.

## Check and install

Run a preflight with the local image or a GitHub repository that publishes compatible firmware releases.

```sh
python tools/iap.py update build/fw/win68he_0x08004000.bin
python tools/iap.py update OWNER/REPO --tag v0.5.0
```

Omit `--tag` to check the latest public release. The updater checks the GitHub asset digest, vector table, bootloader header, model ID and simulated packet write. For a local image, pass `--sha256 DIGEST` to require a known checksum.

To install, run `python -m pip install hidapi`. Unplug the keyboard, hold **S + G + C**, then plug it in and release the keys. The configurator also offers **Flash → Reboot into bootloader** on custom firmware. That option invalidates the current boot header, so prepare the image before using it.

```sh
python tools/iap.py update build/fw/win68he_0x08004000.bin --yes
```

The updater displays packet progress and reports when it has requested reset. Reconnect in the configurator and check the displayed firmware version. Use **Scripts → Import** to load your backup, save it to the keyboard, then restore your bindings.

If an update is interrupted, repeat the bootloader entry and install a complete image. To restore stock firmware, use the vendor updater or your own matching stock application image. Keep other matching HID bootloaders disconnected during an update.

On Linux, access may require a udev rule or a user allowed to open the bootloader's hidraw device.
