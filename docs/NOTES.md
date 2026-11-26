---
slug: /hardware-notes
sidebar_label: Hardware notes
---

# AULA WIN68 HE — reverse-engineering notes

Status: static analysis of official firmware **V3.14.30** (product `SI2828HEARGB`, build `Apr 15 2026 16:38:47`).
Nothing has been flashed or sent to the keyboard yet. Items marked *(inferred)* are read from code, not tested on hardware.

## Identity
| | |
|---|---|
| USB VID:PID (app) | `2E3C:C365` (Artery Technology VID), bcdDevice `0200`, product string `WIN 68 HE` |
| USB VID:PID (bootloader) | **`2E3C:2F00`** (verified 2026-11-26), bcdDevice `0200`, single HID interface, usage page `0x0001` usage `0x0000`, no product string. (`0x7500` in the updater belongs to another product.) |
| Firmware ID string | `W669,01,KB,SI,SI2828HEARGB,V3.14.30` |
| Same PID also used by | WIN 60 HE (`SI2825HEARGB`, `SI2825KZHEARGB`), `SI2828KZHEARGB`, KP-TE153 — told apart by product string, not PID |

## MCU
**Artery AT32F405RCT7** (Cortex-M4F, 216 MHz, 256 KB flash, 102 KB SRAM, on-chip USB HS PHY) — confirmed by register map + header match. (Early notes said AT32F435; that was wrong.) Evidence: CRM @ `0x40023800`, flash ctrl @ `0x40023C00`, GPIO @ `0x40020000+`,
EDMA/DMA @ `0x40026000/0x40026400`, ADC @ `0x40012000`, TMR1 @ `0x40010000`. Exact part number unconfirmed.
**USB is OTGFS2 @ `0x40040000` (PB14/PB15, IRQ 77)** — confirmed by emulating the bootloader. (Earlier guess of OTGFS1 was wrong.)

## Flash layout
| Range | Content |
|---|---|
| `0x08000000–0x08003FFF` | 16 KB HID IAP bootloader (Artery-derived, strings `HID IAP Config`, `Artery`) |
| `0x08004000–~0x08026FE0` | Application (Keil/ARMCC, FreeRTOS). Vector table at `0x08004000` |
| `0x08010000` | App header: magic `0x5AA57733`, then pointer to info block (`0x0801FE00`) |
| `0x0801FE00` | Info block: build time/date, ID string, then at +0x50 magic `0x5AA5FFFF`, +0x54 flags `0x4A080006`, +0x58 press threshold `225`, +0x60 16-byte "unpopulated sensor" mask, +0x70 16-byte boot-combo mask, +0x80.. u16 curve table |

## Bootloader entry logic (`main` @ `0x08001628`)
1. If `*(0x08010000) != 0x5AA57733` or info+0x50 `!= 0x5AA5FFFF` → stay in bootloader (no valid app).
2. If flags bit 19 set and **PB8 reads low** → stay in bootloader.
3. Bootloader scans the Hall sensors itself (`0x08001824`, `0x08001C78`); if **all keys in the boot mask are pressed** → stay in bootloader.
   Boot mask decodes to **S + G + C** — **verified on hardware 2026-11-26**: hold S+G+C while plugging in → enumerates as `2E3C:2F00`, keys inert; replug normally to return.
4. Otherwise jump to app at `0x08004000`.

Implication: custom firmware can be flashed over USB without opening the case, and a broken app can be recovered by holding S+G+C
while plugging in — **as long as the bootloader (0x08000000–0x08003FFF) is never erased and the S/G/C sensors keep working**.
Custom firmware must keep a valid header at `0x08010000` → info block with the same masks, or recovery logic changes.

## Bootloader update protocol (HID IAP) — from bootloader disassembly
64-byte OUT/IN reports, report ID 1. Dispatcher @ `0x0800076C`, data parser @ `0x080005D8`.

| Host → device | Meaning |
|---|---|
| `01 0D …` | Info request → main loop replies `01 0D … [5]=0x32` + 50 bytes from the `WIT-INF` record @ `0x08021C00` (zeros if magic missing) |
| `01 0C st SH SL LL d…` | Data chunk. `seq = SH<<8 \| SL`. Payload length `LL-2`, **payload bytes XOR 0xFF**. Reply `01 0C 00` ok / `01 0C 02` bad sequence |

- `seq 0`: erases `[0x08004000, flash_end)` sector by sector, **skipping `0x08021800–0x08021FFF`**, resets write address to **`0x08000000`**, then writes.
- Each subsequent seq must be previous+1. `seq 0xFFFF` = finish.
- Writes are word-by-word; the address advances 4 per word even when the write is skipped.
- **Writable window is hardcoded `[0x08004000, 0x08000000 + flash_size)`** (flash size from `0x1FFFF7E0`), minus `0x08021800–0x08021FFF`.
  → the bootloader cannot overwrite itself; the image stream starts at `0x08000000` and its first 16 KB are ignored
  (Aula's updater embeds BL+app back-to-back for exactly this reason).
- Sector size picked from DEBUG IDCODE (`0xE0042000` bits 12–14): 1 KB / 2 KB / 4 KB.
- After finish, the app runs only if the header at `0x08010000` and the info-block magic are valid (see entry logic).
- Flash unlock keys `0x45670123 / 0xCDEF89AB`; erase @ `0x08001300`, word program @ `0x08001344`.

Host tool: `tools/iap.py` (currently `info` only — read-only).

**Hardware tests (2026-11-26, read-only):**
- Bootloader report descriptor: `05 01 09 00 a1 01 85 01 19 00 29 3e 15 00 25 ff 75 08 95 3f 81 02 … 95 3f 91 02 c0`
  → report ID 1, 63-byte IN and OUT.
- Device sees the report ID as `buf[0]` (no stripping): sending `01 01 0D` returns `01 0C 0D` (unknown-command ack echoes `buf[2]`).
  So data packets are framed `01 0C st SH SL LL …` exactly as sent by the host.
- `01 0D` (info) returns `01 0C 00` instead of the WIT-INF record — unexplained; not needed for flashing. Revisit if needed.


## Hardware init recipe (captured by emulating the stock bootloader — `tools/emu.py`)
Final register values written by the bootloader before it starts scanning. Our firmware replicates these.

**Clocks** — `FLASH_PSR=0x156`, `PWC_LDOOV|=3` (1.3 V), `CRM_PLLCFG=0x40521201` (src HEXT, MS=1, NS=72, FR=/4),
`CRM_CFG=0x40001002` (SCLK=PLL, AHB/1, APB1/2, APB2/1), `CRM_CTRL=0x07030003`.
Crystal frequency not read directly; TMR1 math says **HEXT = 12 MHz → SYSCLK 216 MHz → 8.000 kHz scan tick** *(inferred)*.
USB clock: HICK 48 MHz with automatic calibration (ACC) — crystal-independent (`0x08002044` called with 1).

**Clock enables** — `CRM_AHBEN1=0x0040000F` (GPIOA–D, EDMA), `CRM_APB2EN=0x101` (TMR1, ADC1), `CRM_APB1EN=0x10000000` (PWC).

**GPIO**
| Port | CFGR | ODRVR | notes |
|---|---|---|---|
| GPIOA | `0x0000FFFF` | `0x5555` | PA0–PA7 analog |
| GPIOB | `0x0005554F` | `0x00055545` | PB0–PB1 analog, PB3–PB9 output (row select), `ODT=0x3F8` (all rows off = high) |
| GPIOC | `0x00000FFF` | `0x0555` | PC0–PC5 analog |

**Row select is active-low.** Order PB9, PB8, PB7, PB6, PB5, PB4, PB3 (bootloader, 7 phases; app adds PB2 = 8 phases).
Keys live on PB8..PB4 (phases 1–5).

**TMR1** — `DIV=26`, `PR=999` → 8 kHz; `CM1=0x60` (PWM1 CH1), `CCTRL=0x3`, `C1DT=500` (ADC trigger mid-period), `BRK=0x8000`, `CTRL1=1`.

**ADC1** — `CTRL1=0x100` (scan), `CTRL2=0x001A0105` (ADCEN, DMA, ordinary trigger = TMR1 CH1 event (sel 0xA), rising edge),
`SPT1=0x00012492`, `SPT2=0x12492492` (all channels sample-time code 2),
`OSQ1=0x00F7B9AC`, `OSQ2=0x16A4A0E6`, `OSQ3=0x0A418820` (16 conversions, IN0..IN15 in order). `ADCCOM CCTRL=0`.

**EDMA stream 1** — `CTRL=0x25A3`, `DTCNT=16`, `PADDR=0x4001204C` (ADC1 ODT), `M0ADDR=buffer`, DMAMUX `0x100=1`, `0x104=5` (ADC1 request).

**Per-tick sequence (EDMA TC ISR, bootloader `0x08000508`):** clear flag → set current row pin high → phase++ (wrap) →
DMA dest = `buf + phase*32` → re-enable stream → pull next row pin low. Next TMR1 CH1 compare starts the next 16-channel sweep.
The app additionally discharges all analog pins (output-low pulse) between phases (`0x080059F2`).

**Alternate hardware variant** in the same code: 3-bit analog mux on PD2/PC13/PC14/PC15 (`0x08000710`), selected by info-block flags bit 0.
WIN68 HE flags `0x…06` → bit 0 clear → direct PB row select.

**Press detection in the bootloader:** `raw>>3 < 225` (raw < 1800) = pressed; `raw>>3 > 400` (raw > 3200) = invalid/ignored.
→ rest level is between 1800 and 3200 and **falls when a key is pressed** *(inferred from thresholds; verify with live data)*.

## Live sensor data (open-win68he v0, 2026-11-26)
- Rest: **2240–2400** raw (12-bit). Noise at rest ±1–7 counts. Empty grid positions read ~2000–2100.
- Full press: **1310–1510** raw → swing **~840–1010 counts** over full travel. Raw **decreases** when pressed (confirmed).
- Stock bootloader threshold 1800 ≈ 50–55 % of travel.
- Full-frame scan rate with 7 phases at 8 kHz: ~1140 frames/s.

## Per-key RGB LEDs (decoded from led_driver_Task @0x080154B0, verified on hardware with open-win68he v0.2)
- 68 × WS2812-type LEDs, **chain order = keys sorted by logical index** (row-major 6×22), colour order **G R B**.
- Driven by **SPI2 MOSI on PA10 (AF5, pull-up)**: master, MSB first, 8-bit, APB1 108 MHz / 16 = 6.75 MHz.
- One SPI byte per LED bit: `1 = 0xF8`, `0 = 0xC0` → 24 bytes/LED, 1632 bytes/frame (+ trailing zeros for latch).
- DMA1 channel 2, memory → SPI2 DT (`0x4000380C`), DMAMUX request `0x0D`, IRQ 12 (stock uses FDT interrupt).
- Stock code also contains an I2C2 LED-driver variant (0x08014DB4/0x08014EA0, PA12 enable) — not used on this board.
- LED current does not disturb the Hall readings (max drift 11 counts with rainbow running).

## Hall sensor scan (app)
- 16 ADC channels = ADC IN0..IN15 = `PA0–PA7, PB0, PB1, PC0–PC5`. Channel 15 (PC5) unused.
- 8 select phases drive `PB9, PB8, PB7, PB6, PB5, PB4, PB3, PB2` (table @ `0x0801CAD2`); phases 1–5 (PB8..PB4) carry keys = keyboard rows.
- Per phase (DMA1 CH1 TC ISR @ `0x080059F2`): select line high, all 16 analog pins briefly forced output-low (discharge), DMA re-armed
  to buffer `0x20000EE8 + phase*32` (16 × u16), change of ≥ 80 counts posts an event to `keyboard_Function`.
- TMR1 drives the scan cadence; ADC IRQ @ `0x080059D4`, TMR1 IRQ @ `0x080059B0`.
- Physical grid → key struct: table `0x0801D934` (`[phase][ch]`, u32 ptr). Logical 6×22 → key struct: `0x0801DB34`.
- Full map: [`sensor_map.csv`](https://github.com/levifrsn63/win68he-re/blob/main/docs/sensor_map.csv).

## RTOS tasks (created in `main` around `0x08004570`)
| Task | Entry | Prio |
|---|---|---|
| keyboard_Function | `0x080196C2` | 4 |
| led_driver_Task | `0x080154B0` | 3 |
| light_Effect_Task | `0x0801577C` | 2 |
| usb_protocol_Task | `0x0801262C` | 1 |

## Active IRQs (app vector table)
11 EDMA stream 1 (scan) · 12 EDMA stream 2 (`0x08014D14`, likely RGB LED driver) · 18 ADC · 25 TMR1 · 77 OTGFS2 (`0x08004E92`).

## Config protocol (from official web driver `hed.aulacn.com`, WebHID)
Vendor interface: usage page `0xFF1B`, usage `0x91`, report ID 1, 63-byte payload. `byte[0]` = command.
Logical key index: `row = idx / 22`, `col = idx % 22` (6 × 22).
| Cmd | Meaning |
|---|---|
| `01` | info / heartbeat; reply carries feature flags, battery, mode |
| `0A` (reply) | light-mode list |
| `17` | lighting / music-rhythm (`[4]=2`) |
| `18` | keymap read: `[1]=0x80` default layer, `0x82` Fn layer |
| `21 .. 18 xx` | trigger: `xx=02` live travel test on (bitmap of keys in [6..27]), `03` off, `04` read max travel, `05` read per-key (`[6]=row,[7]=col`), `06` reset |
| `21 01 09` | read polling rate |
More: `setAllTriggerValue`, `setDeadBand`, `setAdvancedKeys` (DKS/MT/TGL/RS), macros, Fn layer, sleep timer — see `vendor/web/deob/agreement.js`.

## Firmware source
`https://hed.aulacn.com/config/firmware.json` → `GD278CKB_W669KBSI_SI2828HEARGB_V31430.zip` → Windows updater EXE (`UpgradeToolPro`,
built from a Nuvoton "M484MagneticFirmwareUpgrade" project). Bootloader + app are embedded **unencrypted** in the EXE `.data` section
at file offsets `0x2CFE08` (BL) and `0x2D3E08` (app).

## Licensing note
`vendor/` holds Aula's firmware and web code for local analysis only. It is git-ignored and must not be published.
Publish only our own tools, notes and the clean-room firmware.

## Status (2026-11-26)
open-win68he v0.2 runs on the keyboard: Hall scan, HS USB keyboard (6KRO), Fn layer, per-key RGB with
solid/rainbow/reactive/breathe, vendor control interface, reboot-to-bootloader. Flashing via `tools/iap.py`.

## Next steps (old list)
1. ~~Verify bootloader entry~~ — done, works (`2E3C:2F00`).
2. ~~Decode the HID IAP protocol~~ — done (see section above). Still open: how the app jumps to the bootloader on command.
3. Read live Hall values via trigger-test (`21 .. 18 02`) to learn ADC ranges per key.
4. Decode USB descriptors / keyboard report format, RGB LED driver (DMA1 CH2 → likely WS2812-style on a timer).
5. Start clean-room firmware: AT32F435 BSP, scan engine, USB HID, header + info block compatible with the bootloader.
