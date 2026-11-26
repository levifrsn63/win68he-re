# Firmware and updater

This firmware targets the AULA WIN68 HE **SI2828HEARGB** with the stock HID bootloader `2E3C:2F00`. Related keyboards share identifiers, so check the model before selecting a device. Flashing erases application settings, calibration and script storage. Export your scripts and record any settings you want to restore.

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

To install, run `python -m pip install hidapi`. Unplug the keyboard, hold **S + G + C**, then plug it in and release the keys. The configurator also offers **Device → Firmware → Update mode** on custom firmware. That option invalidates the current boot header, so prepare the image before using it.

```sh
python tools/iap.py update build/fw/win68he_0x08004000.bin --yes
```

The updater displays packet progress and reports when it has requested reset. Reconnect in the configurator and check the displayed firmware version. Use **Scripts → Import** to load your backup, save it to the keyboard, then restore your bindings.

If an update is interrupted, repeat the bootloader entry and install a complete image. To restore stock firmware, use the vendor updater or your own matching stock application image. Keep other matching HID bootloaders disconnected during an update.

On Linux, access may require a udev rule or a user allowed to open the bootloader's hidraw device.
