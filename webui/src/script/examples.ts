export const EXAMPLES: { name: string; about: string; src: string }[] = [
  {
    name: "Mode switch + Esc light",
    about: "Cycles a shared mode and shows it on the Esc LED. Other scripts can read it.",
    src: `// "global" variables are shared by every script.
global mode

// Runs when the keyboard starts (and after saving), so the light survives replugging.
on boot {
  led esc green
}

on press {
  mode = (mode + 1) % 3
  if mode == 0 { led esc green }
  else if mode == 1 { led esc orange }
  else { led esc red }
}`,
  },
  {
    name: "Mode-aware key",
    about: "Does something different depending on the shared mode.",
    src: `global mode

on press {
  if mode == 0 {
    tap j
  } else if mode == 1 {
    // burst of three
    repeat 3 { tap j; wait 25ms }
  } else {
    // rapid fire while held
    while held { tap j; wait 30ms }
  }
}`,
  },
  {
    name: "DuckyScript payload",
    about: "Classic DuckyScript lines work as-is.",
    src: `REM Open Notepad and type a note
GUI r
DELAY 300
STRINGLN notepad
DELAY 600
STRING Hello from the WIN68 HE
ENTER`,
  },
  {
    name: "Rapid fire",
    about: "Repeats a key while you hold the trigger.",
    src: `// Hold to fire J every 30 ms
on press {
  led self #ff3b30
  while held {
    tap j
    wait 30ms
  }
  led self off
}`,
  },
  {
    name: "Toggle a held key",
    about: "Press once to hold W down, press again to let go.",
    src: `// Variables remember their value between presses
on press {
  press w
  led self #30d158
  // Wait for the initial release, then wait for the next physical press.
  while held { wait 1ms }
  while not held { wait 1ms }
  release w
  led self off
}`,
  },
  {
    name: "Sequence with confirmation",
    about: "Press Q, W, E, then confirm with Enter within three seconds.",
    src: `on sequence q, w, e within 800ms {
  led all #ffb020
  if await(enter, 3s) {
    tap f2
  } else {
    led all #f33
    wait 250ms
  }
  led all off
}`,
  },
  {
    name: "Text snippet",
    about: "Types a phrase, then presses Enter.",
    src: `type "gg, well played"
tap enter`,
  },
  {
    name: "Depth actions",
    about: "Different keys depending on how far you press.",
    src: `// A light press taps 1, a deep press taps 2
on press {
  wait 40ms
  if travel > 2.5mm {
    tap 2
  } else {
    tap 1
  }
}`,
  },
  {
    name: "Shortcut chain",
    about: "Runs a sequence of shortcuts.",
    src: `// Copy, new tab, paste and go
tap ctrl+c
wait 50ms
tap ctrl+t
wait 150ms
tap ctrl+v, enter`,
  },
  {
    name: "Counter",
    about: "Counts presses and flashes every fifth one.",
    src: `on press {
  count += 1
  if count % 5 == 0 {
    led all #ffd60a
    wait 120ms
    led all off
  }
}`,
  },
  {
    name: "Media knob",
    about: "Volume up while held, faster the longer you hold.",
    src: `on press {
  delay = 200
  while held {
    tap volup
    wait delay
    if delay > 40 { delay -= 30 }
  }
}`,
  },
  {
    name: "Gaming toggle",
    about: "One key flips between a typing and a gaming setup and remembers it.",
    src: `global gaming

on boot {
  if gaming { led esc red } else { led esc off }
}

on press {
  gaming = !gaming
  if gaming {
    set actuation all 0.4mm
    set rapid all 0.15mm
    set lighting reactive
    led esc red
  } else {
    set actuation all 1.5mm
    set rapid all off
    set lighting wave
    led esc off
  }
  save
}
`,
  },
  {
    name: "Stick recoil",
    about: "Pulls the right stick down while G is pressed, scaled by how far it is pressed.",
    src: `main {
  if depth(g) > 0 {
    pad ry 0 - depth(g)
  } else {
    pad ry off
  }
}
`,
  },
  {
    name: "Turbo while held",
    about: "Taps E about 25 times a second for as long as the key is held.",
    src: `on press {
  while held {
    tap e
    wait 40ms
  }
}
`,
  },
  {
    name: "Strafe combo",
    about: "Alternates A and D while the key is held. The combo is stopped on release.",
    src: `combo strafe {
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
on release { kill strafe; release all }
`,
  },
  {
    name: "Holsta · Turbo loot",
    about: "Holsta's Turbo Loot: taps the bound key about every 10 ms while it is held (the E key by default in Holsta).",
    src: `// Turbo loot: press and release every 5 ms while the bound key is held
on press {
  while held {
    press e
    wait 5ms
    release e
    wait 5ms
  }
}
`,
  },
  {
    name: "Holsta · Turbo jump",
    about: "Holsta's Turbo Jump: repeats space while the bound key is held.",
    src: `// Turbo jump: repeats space every 10 ms while the bound key is held
on press {
  while held {
    press space
    wait 5ms
    release space
    wait 5ms
  }
}
`,
  },
  {
    name: "Holsta · Superglide 144 FPS",
    about: "Holsta's Superglide: jump, wait one frame, then crouch. One frame at 144 FPS is about 7 ms.",
    src: `// Superglide at 144 FPS: space (jump), one frame, then ctrl (crouch).
// For another frame rate, change the wait: 1000 / fps milliseconds.
on press {
  tap space
  wait 7ms
  tap ctrl
}
`,
  },
  {
    name: "Holsta · Auto strafe 144 FPS",
    about: "Holsta's auto strafe: alternates A and D taps for as long as the bound key is held.",
    src: `// Auto strafe at 144 FPS: one tap of A, then one of D, each about 7 ms
combo strafe {
  loop {
    press a
    wait 7ms
    release a
    wait 7ms
    press d
    wait 7ms
    release d
    wait 7ms
  }
}

on press { run strafe }
on release { kill strafe; release all }
`,
  },
  {
    name: "Holsta · Spam movement keys",
    about: "Holsta's spam: while the bound key is held, re-taps whichever of W, A, S, D you are holding, every 10 ms.",
    src: `// Spam movement: while the bound key is held, re-tap W, A, S or D that you hold
combo spam {
  loop {
    if key(w) { press w; wait 5ms; release w; wait 5ms }
    if key(a) { press a; wait 5ms; release a; wait 5ms }
    if key(s) { press s; wait 5ms; release s; wait 5ms }
    if key(d) { press d; wait 5ms; release d; wait 5ms }
    wait 1ms
  }
}

on press { run spam }
on release { kill spam; release all }
`,
  },
];

export const REFERENCE: [string, string][] = [
  ["on press { }   on release { }", "run when the bound key goes down or up"],
  ["on boot { }", "run at power-up and after saving"],
  ["on sequence q, w, e within 800ms { }", "run after those keys are pressed in order"],
  ["main { }", "run every millisecond: pressed(), depth(), pad, held outputs"],
  ["combo name { }   run name   kill name   running(name)", "a stoppable background task"],
  ["function name(a, b) { return a + b }", "reusable code with parameters; let makes locals"],
  ["array buf[8]   buf[i] = x", "numbers stored per script"],
  ["const curve = [0, 4, 16]   curve[i]", "fixed table of whole numbers"],
  ["global mode", "a variable shared by every script (kept by save)"],
  ["x = 1   x += 1   let y = 2", "variables keep their value between presses"],
  ["tap ctrl+c, v   press shift   release all", "keyboard output"],
  ['type "hi\n"', "type text (\n is Enter)"],
  ["click left   mouse press right   move 10, -4   scroll -1", "mouse output"],
  ["pad lx 50   pad ry off   pad press b3", "gamepad sticks, triggers and buttons"],
  ["block caps   unblock caps", "stop a key's normal output"],
  ["led esc red   led self #ff3b30   led all off", "light a key while the script runs"],
  ["set actuation all 0.5mm   set rapid self off", "change settings; set lighting wave; set brightness 60%"],
  ["profile 2   save", "switch profile; keep settings and globals"],
  ["held   travel   time   random(10)", "trigger held / depth 0-100 / milliseconds / random"],
  ["key(a)   depth(a)   pressed(a)   released(a)   ptime(a)", "any key: held, depth, edges, time since change"],
  ["await(enter, 3s)", "wait up to the time for a press"],
  ["& | ^ ~ << >>   abs min max clamp sqrt pow sign", "bit operations and math"],
  ["repeat 3 { }  while held { }  loop { }", "loops (break and continue work inside)"],
  ["if x > 2 { } else if y { } else { }", "conditions"],
  ["wait 30ms   1.5mm   2s", "time and depth literals (1.5mm is percent of travel)"],
  ["stop", "end this task and release its keys"],
  ["STRING  DELAY  GUI r  REPEAT", "DuckyScript lines are understood too"],
];
