export const EXAMPLES: { name: string; about: string; src: string }[] = [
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
];

export const REFERENCE: [string, string][] = [
  ["on press { }", "runs when the key goes down"],
  ["on release { }", "runs when the key comes up"],
  ["on sequence q, w, e within 800ms { }", "runs after consecutive physical presses, without a binding"],
  ["if await(enter, 3s) { } else { }", "waits for a fresh physical press and branches on timeout"],
  ["tap ctrl+c, v", "press and release keys"],
  ["press shift / release shift", "hold or let go"],
  ['type "hi\\n"', "type text"],
  ["wait 30ms · 2s", "pause"],
  ["repeat 3 { }", "do something N times"],
  ["while held { }", "loop while the key is down"],
  ["loop { }  break  continue", "loop forever, exit, skip"],
  ["if x > 2 { } else { }", "conditions"],
  ["x = 1   x += 1", "variables (remembered)"],
  ["led self #ff0000", "light this key (self, all, a key)"],
  ["led all off", "give LEDs back to the effect"],
  ["held  travel  time", "key is down · depth · ms"],
  ["key(shift)  random(10)", "other keys · random number"],
  ["1.5mm", "depth, compare with travel"],
  ["stop", "end the script"],
];
