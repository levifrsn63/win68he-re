---
slug: /scripting
sidebar_label: Scripting
---

# Scripting

Scripts run on the keyboard after upload. The **Installed scripts** manager lists saved slots and their base or Fn bindings. Use **Read keyboard** to reload installed scripts, or run, stop, remove, and clear scripts from the manager. Removing a saved script also updates its key bindings. Open **Scripts** to edit, compile, preview, export or import a backup. Save, then click a key on the board to bind a press/release script to the base layer. The Keymap tab can assign scripts to either layer. **Run on keyboard** starts the saved press handler. **Stop all** ends active scripts, releases their output and clears their lighting.

## Triggers and waits

```text
on sequence a, b, a within 750ms {
  led all #09f
  repeat 2 {
    tap f2
    wait 60ms
  }
  if await(space, 2s) {
    tap enter
  } else {
    tap escape
  }
  led all off
}
```

- **Sequence** matches 2–8 consecutive physical presses in order. The window, measured from first press to last, is 1–65,535 ms. Repeated keys need separate presses. A different press interrupts the match, although a suffix can start another match. Events in the same firmware scan follow physical key index order.
- **Await** suspends one task and evaluates to `1` for a fresh press by the deadline or `0` on timeout. A key already down must be pressed again. A zero or negative timeout returns immediately. The clock starts when execution reaches `await`.
- Both features follow the physical layout before remapping and SOCD. Ordinary key output still follows your keymap. Script-generated keys do not feed back into either feature.
- A script can define one handler each for `on sequence`, `on press` and `on release`. Loose statements run as the press handler when there is no explicit `on press`. Sequence handlers need no binding. They have no trigger key, so `held` and `travel` return zero and `led self` has no effect.

## Language reference

| Syntax | Behavior |
| --- | --- |
| `tap ctrl+c, v` | Tap a shortcut and then V. Use `+` for a chord and commas for successive outputs. |
| `press shift`, `release shift`, `release all` | Change this task's held outputs. The task releases its outputs when it ends. |
| `type "hello\n"` | Type using US-layout HID codes. Supports ASCII letters, digits, common punctuation, newline and tab. |
| `wait 30ms`, `wait 2s` | Pause before continuing. A bare number is milliseconds. |
| `if count > 2 { } else { }` | Branch on an expression. Zero is false. |
| `repeat 3 { }`, `while held { }`, `loop { }` | Repeat a block. Use `break` or `continue` inside the block and `stop` to end the task. |
| `count += 1`, `count = 0` | Assign a signed 32-bit integer. Variables start at zero and are shared by handlers of this script until reboot or upload. |
| `held`, `travel`, `key(shift)` | Read the trigger's state or depth, or query a key by its factory name. A literal such as `1.5mm` converts to a percentage based on configured switch travel. |
| `time`, `random(10)` | Read milliseconds since boot or a random integer from 0 through 9. |
| `led self #f00`, `led w #ff0000`, `led all off` | Override the trigger light, override a named key or clear all overrides. |
| `// comment`, `# comment` | Comment through the end of the line. A hex color belongs in an LED command. |

Expressions support parentheses, arithmetic, comparisons, and `not`, `and` and `or`. Boolean operators evaluate both operands. Put an `await` inside a nested `if` when it should run only after another condition succeeds.

## Preview and limits

Focus **Preview keyboard input** to type a sequence, or select a key and use **Tap preview key**. **Hold to test** runs the press and release handlers at the simulated press depth. Output and lighting appear in the preview.

Firmware stores up to 16 scripts in a combined 4,096-byte source and bytecode area. Each script has 16 variable slots, including counters generated for repeat loops. Up to four tasks can run at once. If all four slots are busy, a new trigger is dropped. A sequence does not start another copy of its handler while one is active. Use `wait` in polling loops to yield between checks.

Sequence and await syntax require firmware 0.5.0. Ordinary press/release scripts remain compatible with the older script firmware.
