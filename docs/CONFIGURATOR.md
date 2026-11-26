---
slug: /configurator
sidebar_label: Configurator
---

# Configurator guide

Use **Connect keyboard** on the configurator home screen and select the keyboard in the browser USB picker. Most settings apply as you edit and save automatically after a short delay. Wait for **Saved** before unplugging. Scripts have a separate save button.

## Performance

Click a key, drag across several, or hold Shift, Ctrl or Command while clicking to change the selection. With no keys selected, changes apply to all keys. The board shows live travel from the connected device. Right-drag to rotate the 3D view temporarily.

| Control | What it changes |
| --- | --- |
| Actuation point | The travel at which a press is registered. A smaller value triggers with less movement. |
| Release | The travel at which a normal press is released. |
| Presets | Starting settings you can adjust for the selected keys. |
| Top and bottom dead zones | Ignore movement near the released and bottomed-out ends of travel. |
| Rapid trigger | Press and release based on how far the switch moves in each direction. |
| Continuous | Keep rapid trigger armed through shallow movements until the key is fully released. |

For a first adjustment, change one key and watch its live travel while pressing and releasing it. If a key stays held or chatters, review sensitivity and dead zones, then [check calibration](TROUBLESHOOTING.md).

## Keymap

Switch between **Base** and **Fn**, select the physical key, and choose its action. Base applies normally. The Fn layer applies while Fn is held. Use a transparent Fn-layer mapping when that position should inherit Base.

The picker includes basic keys, modifiers, media controls, device actions and saved scripts. Verify your remap in a text editor before relying on it. To bind a press or release script, save it on the Scripts tab first.

## Lighting

Choose a lighting preset to apply its effect and brightness. Per-key layouts also replace the custom color palette. You can adjust the preset afterward, and your sleep timer stays as configured. For example, **Movement Keys** highlights WASD and the arrow cluster, while **Shockwave** sends a violet ripple from pressed keys.

Choose an effect, then adjust brightness and speed where supported. The selected effect determines which color controls are available. Some effects offer a secondary highlight or **Flash on keypress** overlay. Set **Sleep** to dim lighting after inactivity.

For custom per-key colors, select the custom effect and choose a brush color. Select the keys to paint, use **Fill all** for the board, or use **New stroke** to clear the selection before painting another group.

## Scripts

Create a script or choose an example. The editor highlights errors and the preview shows output without sending system keystrokes. Use **Save to keyboard** to install scripts, and **Export** or **Import** for a portable JSON backup of their source. Use **Stop all** to stop active tasks. See the [language reference](SCRIPTING.md) for triggers, timing, commands and limits.

## Device

- **N-key rollover** controls reporting of simultaneous keypresses.
- **Switch travel** sets the millimeter scale used by the configurator.
- **SOCD** resolves simultaneous presses between two selected keys. Choose Off, Last wins, Neutral or First wins.
- **Re-zero keys** remeasures resting positions. Release all keys before using it.
- **Forget bottom-out** clears learned bottom positions so firmware can learn them again.
- **Reset to defaults** restores the custom firmware settings.
- **USB device name** sets a persistent product name on firmware 0.6.0 or later. Save up to 30 printable ASCII characters, then unplug and reconnect. Save a blank name to restore the default.

## Profiles

Select **Export settings** to download a JSON backup from a connected keyboard. Profiles include both keymap layers, actuation, rapid trigger, RGB, SOCD, rollover, switch travel and saved scripts. USB names and sensor calibration stay on each keyboard.

Open **Profiles → Import settings** and select a Mirage profile to stage it. Review any scripts in the profile, then select **Apply to keyboard** and confirm to replace the connected keyboard’s settings. Keep an export of your current setup if you want to restore it later.

## Community

The Community tab lists recent open presets and script packs from GitHub issues. Filter with **Show**. Select **Review preset** to stage a profile for review in Profiles, or **Download scripts** to save a script pack. Open the file from **Scripts → Import**, inspect the scripts and save them when ready.

To share, enter a title and choose a JSON export from Profiles or Scripts (up to 64 KB). Use **Review post on GitHub** to check the public draft and submit it with your GitHub account. For long attachments, copy the generated title and body into the issue draft and keep the attachment line intact. Use **Discuss** to comment on a share in GitHub.

## Flash

Flash can install the built-in custom release, a compatible application binary or the supported AULA stock updater image. Enter the hardware bootloader, connect it separately, and confirm the write. See [Install and restore](FIRMWARE.md) for the exact sequence and the stock restore procedure.
