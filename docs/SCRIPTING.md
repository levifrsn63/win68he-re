# Scripting reference

WIN68 HE scripts are small programs stored on the keyboard. They run without the computer, so macros,
modes, LED logic and analog tricks keep working when you unplug it. The language is closer to Cronus
Zen GPC than to DuckyScript: scripts can read every key's travel, react to press and release edges,
run a 1 ms `main` loop, call functions, drive the gamepad, and change settings.

DuckyScript payloads also work: lines like `STRING`, `DELAY` and `GUI r` are translated (see the end).

This page is the complete specification. Everything in a ` ```script ` block is compiled by the test
suite (`webui/tests`), so the examples are known to build.

Contents

1. [Quick start](#quick-start)
2. [Program structure](#program-structure)
3. [Statements](#statements)
4. [Values and operators](#values-and-operators)
5. [Input](#input)
6. [Output: keys, mouse, gamepad, LEDs, settings](#output)
7. [Variables, globals, arrays, tables, functions](#variables-globals-arrays-tables-functions)
8. [Combos](#combos)
9. [Timing and scheduling](#timing-and-scheduling)
10. [Limits](#limits)
11. [Errors](#errors)
12. [Cronus Zen GPC mapping](#cronus-zen-gpc-mapping)
13. [Recipes](#recipes)
14. [Instructions for AI assistants](#instructions-for-ai-assistants)
15. [DuckyScript compatibility](#duckyscript-compatibility)

## Quick start

Open **Configure → Scripts**, pick **+ New → Blank script**, type the code and press **Save to keyboard**.
Then bind the script to a key on the board: **Keymap**, choose the **Scripts** group, and click the key.

```script
on press {
  tap ctrl+c, v
}
```

Top-level statements that are not inside an `on` block behave like `on press`:

```script
tap a
```

## Program structure

A script file is a list of top-level items. Each script may contain these, in any order:

```ebnf
script      = item { item } ;
item        = "on press" block
            | "on release" block
            | "on boot" block
            | "on sequence" key { "," key } "within" time block
            | "main" block
            | "combo" name block
            | "function" name "(" [ name { "," name } ] ")" block
            | "array" name "[" integer "]"
            | "const" name "=" "[" [ ["-"] integer { "," ["-"] integer } ] "]"
            | "global" name { "," name }
            | statement                       (* loose statements act as "on press" *)
            ;
block       = "{" { statement } "}" ;
```

| Item | When it runs |
|---|---|
| `on press { }` | when the bound key goes down |
| `on release { }` | when the bound key goes up |
| `on boot { }` | at power-up and after the script is saved to the keyboard |
| `on sequence a, s, d within 800ms { }` | when those physical keys are pressed in that order within the window (2–8 keys, 1 ms–65 s) |
| `main { }` | once every millisecond, forever (see [Timing](#timing-and-scheduling)) |
| `combo name { }` | only when started with `run name` |
| `function name(a, b) { }` | when called from an expression or a statement |
| `array name[8]` | reserves 8 numbers for this script (declare it above the code that uses it) |
| `const name = [1, -2, 30]` | a read-only table of whole numbers, read with `name[i]` |
| `global a, b` | variables shared by every script on the keyboard (kept by `save`) |

At most one `on press`, `on release`, `on boot`, `on sequence` and `main` per script. Put loose statements
inside `on press` if you also have one.

```script
// Runs once at power-up and again after every save, so the indicator is always right
on boot {
  led esc green
}

on press {
  tap a
}

on release {
  release all
}
```

A `main` block replaces polling loops:

```script
// While the G key is held, the A key is held too. Release is handled by the same block.
main {
  if held { press a } else { release a }
}
```

## Statements

| Statement | Meaning |
|---|---|
| `tap a`, `tap ctrl+c, v` | press and release one or more combos (`,` separates them; `+` joins keys in one combo) |
| `press shift` / `release shift` | hold or let go |
| `release all` | let go of every key, button and gamepad button this script holds |
| `type "hello\n"` | types text with the US layout (`\n` is Enter, `\t` is Tab) |
| `wait 30ms` / `wait 2s` | pause this task |
| `name = expr`, `name += expr` | assign; `+=  -=  *=  /=  %=` are supported |
| `let name = expr` | create a variable (inside a function: a local) |
| `name[i] = expr` | set an array element (`=` only) |
| `if cond { } else if cond { } else { }` | conditional |
| `while cond { }` | loop while true |
| `repeat n { }` | loop n times |
| `loop { }` | loop forever (break out with `break`, or let a `wait` pace it) |
| `break`, `continue` | leave / restart the innermost loop |
| `stop` | end this task and release its keys |
| `led <key> <colour>` | set a key's LED while this task runs: `led esc red`, `led self #ff3b30`, `led all off` |
| `led <key> off` | clear a LED set by a script |
| `set actuation <key> <mm>` | change the actuation point (`self`, `all`, or a key name) |
| `set rapid <key> <mm>` / `set rapid <key> off` | rapid-trigger sensitivity |
| `set lighting <mode>` | effect: off, solid, wave, cycle, breathe, reactive, ripple, custom, heatmap, audio |
| `set brightness 60%` / `set speed 7` | lighting brightness (percent) and speed (1–10) |
| `profile 2` | switch to profile 1–4 (the same as Fn + Q/W/E/R) |
| `save` | store settings and globals in flash so they survive unplugging |
| `click left`, `mouse press right`, `mouse release right` | mouse buttons: left, right, middle, back, forward |
| `move 10, -4`, `scroll -1` | pointer movement and wheel |
| `pad lx 50`, `pad ry off`, `pad press b3`, `pad release b3` | gamepad sticks, triggers and buttons (see [Output](#output)) |
| `block k`, `unblock k` | stop / restore a physical key's normal output (`k` is a key name, `self` or `all`) |
| `run name`, `kill name` | start / stop a combo |
| `return value` | leave a function with a value (`return` alone returns 0) |
| `name(args)` | call a function for its effect |

## Values and operators

| Form | Type and range | Notes |
|---|---|---|
| `12`, `-3` | 32-bit signed integer | arithmetic wraps around like the hardware |
| `200ms`, `2s` | integer milliseconds | `2s` is 2000 |
| `1.5mm` | integer, 0–100 | the same percentage of full travel that `depth()` uses (3.4 mm switches) |
| `60%` | integer | `60` in lighting settings; a plain number elsewhere |
| `"text"` | string | only in `type "..."` |
| `#ff3b30`, `red`, `green`, `orange` … | colour | only after `led` (names: red orange amber yellow lime green teal cyan blue indigo purple pink magenta white warm dim) |
| `true`, `false` | 1, 0 | |
| `a + b  a - b  a * b  a / b  a % b` | integers | `/` and `%` truncate toward zero; dividing by zero gives 0 |
| `-a`, `~a` | integers | negate, bitwise not |
| `a == b  a != b  a < b  a <= b  a > b  a >= b` | 1 or 0 | |
| `a and b`, `a or b`, `not a` (also `&& \|\| !`) | 1 or 0 | |
| `a & b  a \| b  a ^ b` | integers | bitwise and, or, xor (bind tighter than comparisons) |
| `a << n  a >> n` | integers | shifts; `n` outside 0–31 gives 0 (negative values shift in sign bits) |
| `abs(x)  min(a, b)  max(a, b)  clamp(x, lo, hi)` | integers | |
| `sqrt(x)  pow(a, b)  sign(x)` | integers | `sqrt` rounds down; `pow` with a negative exponent is 0 unless the base is ±1 |
| `random(n)` | 0 to n-1 | |
| `(expr)` | | parentheses |

Precedence, from loosest to tightest: `or`, `and`, `not`, comparisons, `|`, `^`, `&`, `<< >>`, `+ -`, `* / %`, unary `- ~`.

```script
// Bit flags packed into one global, and the usual math helpers
global flags
on press {
  flags = flags | 4
  if flags & 4 and abs(-3) == 3 and clamp(120, 0, 100) == 100 {
    tap a
  }
}
```

## Input

Read the physical keys from any handler or from `main`.

| Expression | Value |
|---|---|
| `held` | 1 while the key that started this task is held down (in `main`: always 0) |
| `travel` | the trigger key's depth, 0–100 |
| `depth(key)` | any key's depth, 0 (rest) to 100 (bottomed out) |
| `key(key)` | 1 while that physical key is held |
| `pressed(key)` | 1 only in the millisecond after that key went down |
| `released(key)` | 1 only in the millisecond after that key went up |
| `ptime(key)` | milliseconds since that key last went down or up |
| `await(key, 300ms)` | waits up to the time for that key to be pressed; 1 if it was, 0 if not |
| `time` | milliseconds since the keyboard started |
| `random(n)` | see above |

`key` names are the ones on the board: letters, digits, `f1`–`f24`, `esc`, `tab`, `caps`, `shift`, `ctrl`, `alt`,
`win`, `space`, `enter`, `bksp`, `up`, `down`, `left`, `right`, `lbracket`, `rbracket`, `backslash`, `semicolon`, `quote`,
`comma`, `period`, `slash`, `minus`, `equal`, `grave`, `ins`, `del`, `home`, `end`, `pgup`, `pgdn`, `menu`, and so on.
Keys that are not on the WIN68 HE give a compile error.

```script
// Light the Esc key while the G key is pressed harder than halfway
main {
  if depth(g) > 50 {
    led esc red
  } else {
    led esc off
  }
}
```

```script
// Tap A twice quickly to type "aa"
on sequence a, a within 300ms {
  type "aa"
}
```

## Output

### Keys and text

`tap`, `press`, `release` and `type` send keyboard reports in order. A `tap` finishes its report before the next
line runs, so long macros are paced by the USB polling rate.

Everything a handler or combo presses is released when it ends. Everything a `main` block presses stays down until
`main` releases it or the script stops (see [Timing](#timing-and-scheduling)).

### Mouse

`click left` presses and releases a button. `mouse press right` and `mouse release right` hold one. `move dx, dy`
moves the pointer; `scroll n` turns the wheel. Movement is queued and delivered at most 127 units per report.

```script
on press {
  click left
  move 0, -20
}
```

### Gamepad

Scripts can drive the sticks, triggers and buttons directly; the keyboard always has a gamepad interface. Axes are
`lx ly rx ry` (sticks, −100 to 100 percent) and `lt rt` (triggers, 0 to 100). A value in a script can be an
expression. `pad ry off` gives an axis back to the keymap.

```script
// Anti-recoil: pull the right stick down in proportion to how far G is pressed
main {
  if depth(g) > 0 {
    pad ry 0 - depth(g)
  } else {
    pad ry off
  }
}
```

Buttons are `b1` to `b16`:

```script
// Button 3 while the F key is pressed past half travel
main {
  if depth(f) > 50 {
    pad press b3
  } else {
    pad release b3
  }
}
```

### Suppressing a key

`block k` makes the key do nothing on the computer (no keyboard, mouse, media or gamepad output). Its LED and
scripts still see it. `unblock k` gives it back. A block lasts until `unblock`, or until the scripts stop.

```script
// Turn the Caps Lock key into Escape, and let the real Escape key work again when pressed with Shift
on boot {
  block caps
}

on press {
  tap esc
}
```

Blocking a key you then want to use as a modifier needs a `main` block or an `unblock`; plan it before you ship.

### LEDs

`led <key> <colour>` lights a key while the script (or the `main` block) runs. `led self` means the key that
triggered the script; `led all` means every key. `led <key> off` clears the colour. Script LEDs replace the normal
lighting for that key.

### Settings

`set` changes a setting straight away. It is lost when the keyboard restarts unless you `save`, which stores the
settings and every `global` in flash.

```script
// Competitive typing: shorter actuation on every key, saved for next time
on press {
  set actuation all 0.6mm
  set rapid all 0.1mm
  save
}
```

`profile n` switches profile at once. Scripts keep running and `on boot` does not run again.

## Variables, globals, arrays, tables, functions

**Variables.** A bare name creates a variable on first use. Each script has its own 32 slots (arrays use some of
them). Variables keep their value between presses, but not after unplugging unless they are `global` and saved.

**Globals.** `global name` is shared by all scripts. Up to 16 globals exist on the keyboard. `save` writes them.

```script
global presses
on press {
  presses += 1
  if presses % 10 == 0 {
    led esc orange
  }
}
```

**Arrays.** `array buf[8]` reserves eight numbers in this script. Index with `buf[i]`, `i` from 0 to 7. An index
outside the array reads 0 and writes nothing. Arrays are not shared between scripts.

```script
array history[4]
on press {
  history[3] = history[2]
  history[2] = history[1]
  history[1] = history[0]
  history[0] = time
}
```

**Tables.** `const` tables are fixed, stored with the script, and read with `name[i]`. Values must be whole numbers.

```script
const curve = [0, 4, 16, 36, 64, 100]
// Map the depth of the G key through the curve, with 6 steps from 0 to 100
main {
  pad rx curve[depth(g) / 20]
}
```

**Functions.** `function name(a, b) { }` takes up to 8 numbers and returns one with `return`. Inside a function,
`let` creates a local that disappears when the function returns. Functions may call each other and themselves.

```script
function scale(x, lo, hi) {
  let span = hi - lo
  return lo + x * span / 100
}

function fact(n) {
  if n <= 1 {
    return 1
  }
  return n * fact(n - 1)
}

on press {
  if fact(5) == 120 and scale(50, 0, 200) == 100 {
    tap a
  }
}
```

Declare arrays and const tables above the code that uses them. Functions can be defined anywhere in the file.

## Combos

A combo is a named block that runs alongside the handler that started it. It is useful for anything that takes time
and must be stoppable: repeated clicks, strafing patterns, timed sequences.

```script
combo strafe {
  loop {
    press a
    wait 100ms
    release a
    press d
    wait 100ms
    release d
  }
}

on press { run strafe }
on release { kill strafe }
```

- `run name` starts the combo unless it is already running, and it uses the same trigger key.
- `kill name` stops every running copy and releases its keys.
- `running(name)` is 1 while a copy runs.
- A combo ends by reaching its end or by `stop`, and then releases its keys.

```script
combo blink {
  loop {
    led self red
    wait 200ms
    led self off
    wait 200ms
  }
}

on press {
  if running(blink) {
    kill blink
    led self off
  } else {
    run blink
  }
}
```

## Timing and scheduling

- Scripts run continuously between USB reports, so a handler starts within a millisecond or so of its event.
- `main` starts once per millisecond, provided the previous run has finished. A `main` that never ends (a `loop`
  with no `wait`) runs once and keeps going, so put a `wait` or a `pressed` test in it.
- `pressed(k)` and `released(k)` are true during the millisecond after the edge, so check them in `main` and do the
  work in that millisecond.
- `wait n` pauses the task for n milliseconds. A `tap`, `press`, `release` or `type` also waits until the keyboard
  has sent its report, so the computer always sees the change.
- Up to 8 tasks run at once across all scripts, including `main` blocks and combos. A press that finds no free task
  is dropped. Keep `main` light, and give long-running combos a `wait`.
- A task runs at most 256 steps before it yields, so an endless loop without a `wait` cannot freeze the keyboard.
- Outputs: a handler or combo releases its keys when it ends. `main` keeps them held until `release` or
  `release all`, or until the script stops (switching profiles, saving, or unplugging).

```script
// Repeat a macro for as long as the key is held, once every 50 ms
on press {
  while held {
    tap e
    wait 50ms
  }
}
```

## Limits

| Thing | Limit |
|---|---|
| Scripts | 16 |
| Storage for all scripts (bytecode plus source) | 4 KB |
| Globals | 16, across all scripts |
| Variables and arrays per script | 32 slots |
| Array length | 1–32 |
| Function parameters | 8 |
| Function call depth and locals | limited by a 48-value stack per task |
| Concurrent tasks | 8 |
| Sequence keys | 2–8, window 1 ms to 65 s |
| Const table values | whole numbers, within the 4 KB |
| Gamepad buttons | b1–b16 |

## Errors

The configurator shows the error and the line when a script does not compile. Keyboard-side, a script that fails to
upload leaves the previous version in place.

| Message (contains) | Fix |
|---|---|
| `unexpected "x"` | a character the language doesn't use |
| `expected a command, found …` | a statement must start with a command or a variable name |
| `"x" can't start a line here` | a reserved word used as a variable name (see the reserved list below) |
| `"x" is a reserved word` | rename the variable |
| `unknown key "x"` | use a key name from [Input](#input) |
| `unknown command "x"` | write `x = …` or use a command from the table |
| `lighting mode must be one of …` | use one of the listed modes |
| `give a depth in mm` | write `set actuation a 1.2mm` |
| `brightness takes a percentage` | write `set brightness 60%` |
| `profile needs a number from 1 to 4` | the number must be a literal |
| `pad needs an axis …` | axes are lx, ly, rx, ry, lt, rt; buttons are press/release b1–b16 |
| `mouse button must be …` | left, right, middle, back or forward |
| `"return" only works inside a function` | move the `return` into a function |
| `there is no function / combo / table named …` | define it, or check the spelling |
| `x takes 2 arguments, but 3 given` | match the parameter list |
| `isn't an array; declare it with …` | add `array x[n]` above the code |
| `array elements are set with =` | use `buf[i] = value` (not `+=`) |
| `"main" must be at the top level` / `… outside any block` | move the block out of the handler |
| `missing "}"` | a block is not closed |
| `text is missing its closing "` | close the string |
| `tables hold whole numbers` | write `[1, 2, -3]` |
| `there is already …` | each `on press`, `on release`, `on boot`, `on sequence`, `main` and combo/function name appears once |
| `too many variables` / `not enough variable slots` | use fewer names, or reuse variables |
| `too many globals` | at most 16 across all scripts |
| `compiled scripts exceed keyboard storage` | shorten the scripts or remove unused ones |
| `Scripts need firmware 0.9.0` | update the firmware on the Firmware page |

Reserved words: `on boot global main combo function array const return run kill running profile set save click mouse move scroll press release tap type wait repeat while loop if else led self all off stop break continue block unblock pad let await sequence within held travel time random key depth pressed released ptime abs min max clamp sqrt pow sign and or not true false`.

## Cronus Zen GPC mapping

| GPC | This language |
|---|---|
| `main` / `while (1)` in `on boot` | `main { }` — runs every millisecond |
| `travel(key)` | `depth(key)` (0–100) |
| `ptime(key)` | `ptime(key)` (ms since the last press or release) |
| `press` / `release` edges | `pressed(key)` / `released(key)` in `main`, or `on press` / `on release` |
| `down(key)` / `key(...)` | `key(key)` |
| `block` / `suppress` | `block key` / `unblock key` |
| `set_axis` / gamepad output | `pad lx 50`, `pad press b3` |
| `combo name { }` with `run`, `stop`, `running` | `combo name { }` with `run`, `kill`, `running(name)` |
| user functions with parameters and return values | `function name(a, b) { }`, `return` |
| arrays | `array name[n]` |
| `const` data tables | `const name = [ … ]` |
| bitwise `& \| ^ << >>` | the same operators |
| `abs`, `min`, `max`, `clamp`, `pow`, `isqrt` | `abs`, `min`, `max`, `clamp`, `pow`, `sqrt` (integer square root) |
| `set_val` on a keyboard key (analog override of the value a key reports) | not available: use `block` plus `tap`/`press` instead |
| `on boot { loop { } }` | `main { }` (no task slot is used up per loop) |
| per-key RGB LEDs | `led key colour` |
| profile / memory banks | `profile n`, `save`, `global` |

## Recipes

Each recipe is a complete, compilable script.

### Toggle a held key

```script
// Press the bound key to start auto-clicking; press it again to stop
global auto

combo clicker {
  loop {
    click left
    wait 60ms
  }
}

on press {
  auto = not auto
  if auto {
    run clicker
    led self green
  } else {
    kill clicker
    led self off
  }
}
```

### Mode menu with a profile per mode

```script
global slot

on boot {
  if slot == 0 { led esc green }
  if slot == 1 { led esc amber }
  if slot == 2 { led esc red }
}

on press {
  slot = (slot + 1) % 3
  if slot == 0 { profile 1 }
  if slot == 1 { profile 2 }
  if slot == 2 { profile 3 }
  save
}
```

### Snap-tap style last-key-wins on a custom pair

```script
// A and D: the last one pressed wins, releasing the other
main {
  if pressed(a) { release d }
  if pressed(d) { release a }
}
```

### Analog curve for a stick

```script
const curve = [0, 4, 16, 36, 64, 100]

main {
  let x = curve[depth(w) / 20]
  pad ly x
}
```

### Turbo fire

```script
on press {
  while held {
    tap f
    wait 40ms
  }
}
```

### Hold-to-combo with a clean release

```script
combo jump_crouch {
  press space
  press ctrl
  wait 250ms
  release ctrl
  release space
}

on press { run jump_crouch }
on release { kill jump_crouch; release all }
```

### Timed reload macro

```script
on press {
  tap r
  wait 1800ms
  tap esc
}
```

### Counter stored across unplugging

```script
global shots

on press {
  shots += 1
  if shots % 30 == 0 {
    save
  }
}
```

### Sequence to unlock a mode

```script
global unlocked

on sequence s, e, c within 2s {
  unlocked = 1
  save
  led all off
  led esc green
}

on press {
  if unlocked {
    tap x
  }
}
```

### Using a function for a repeated shape

```script
function nudge(dx) {
  move dx, 0
  wait 8ms
  move 0 - dx, 0
}

on press {
  nudge(4)
  nudge(-4)
}
```

## Instructions for AI assistants

Use this section as the system prompt when asking an AI to write scripts for this keyboard.

**Rules**

1. Output one script per request, as a single ` ```script ` block. Add comments with `//`.
2. Use only the commands in [Statements](#statements) and the names in [Input](#input). Do not invent functions.
3. Put `global` declarations at the top. Put `array` and `const` declarations above the code that uses them.
4. A function must end with `return` or it returns 0. `return` may only appear inside `function`.
5. Use `main` only for things that must happen every millisecond. Prefer `on press` and `on release` otherwise.
6. In `main`, guard `press`, `tap` and `type` with `pressed(...)`, a state variable, or an `if` on depth,
   otherwise they repeat every millisecond.
7. Everything a `main` block presses must have a matching `release`, or be released with `release all` in an
   `on release` or `stop`.
8. A physical key used in `block` must be unblocked before the script is considered finished.
9. `save` only when a value must survive unplugging; it writes flash, so never call it in a loop.
10. Keep to the limits: 16 scripts, 4 KB total, 32 variable slots per script, 8 tasks.

**Template**

```script
// Name: what it does, in one line
global state

array buf[4]

const table = [0, 10, 20]

function helper(x) {
  return x * 2
}

combo worker {
  loop {
    wait 100ms
  }
}

on boot {
  led esc off
}

on press {
  state = helper(state + 1)
  run worker
}

on release {
  kill worker
  release all
}
```

**Pitfalls**

- `tap` inside `main` runs every millisecond. Use `if pressed(k) { tap x }`.
- `held` means the key that started the current task. In `main` it is always 0; use `key(k)` or `depth(k)` instead.
- `depth` and `travel` are percentages (0–100), not millimetres. Use `1.5mm` in an expression to write a depth.
- `pad` axes are −100 to 100 for sticks and 0 to 100 for triggers. Values are clamped.
- A `combo` runs in its own task. Start it with `run`, not by calling it.
- Blocking a key does not stop its LED or its scripts.
- Division truncates toward zero, and dividing by zero gives 0.
- `while held` in a press handler keeps the task busy; add a `wait` so the rest of the keyboard stays responsive.
- Reserved words cannot be variable names (see the list in [Errors](#errors)).

## DuckyScript compatibility

Lines that start with a Ducky command are translated before compiling. Existing payloads paste in unchanged.

| Ducky | Becomes |
|---|---|
| `REM text` | a comment |
| `STRING text` | `type "text"` |
| `STRINGLN text` | `type "text\n"` |
| `DELAY 500` | `wait 500ms` |
| `DEFAULT_DELAY 100` | a 100 ms wait after every following line |
| `REPEAT n` | repeats the previous line n times |
| `GUI r`, `CTRL ALT DELETE`, `ENTER`, `F5` … | `tap win+r`, `tap ctrl+alt+delete`, `tap enter`, `tap f5` |

```script
REM Open a terminal and print a greeting
GUI r
DELAY 300
STRINGLN echo hello from the WIN68 HE
```
