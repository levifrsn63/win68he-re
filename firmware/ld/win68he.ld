/*
 * AT32F405RCT7 under the stock AULA bootloader.
 *
 *  0x08000000 - 0x08003FFF  stock bootloader (never touched; IAP refuses to write it anyway)
 *  0x08004000 - 0x0800FFFF  APP      vectors, code, rodata, .data init        (48 KB)
 *  0x08010000 - 0x080107FF  HEADER   bootloader header + info block, alone in one 2 KB sector
 *  0x08010800 - 0x0801DFFF  APP2     reserved for growth                      (54 KB)
 *  0x0801E000 - 0x0801FFFF  PROFILES 4 stored profiles, one 2 KB sector each (settings.c)
 *  0x08020000 - 0x08020FFF  SCRIPTS  user scripts, two 2 KB sectors (script.c)
 *  0x08021000 - 0x080217FF  SETTINGS persistent settings, one 2 KB sector (settings.c)
 *  0x08021800 - 0x08021FFF  protected identity sector (bootloader never erases) — do not use
 */
MEMORY
{
    APP    (rx)  : ORIGIN = 0x08004000, LENGTH = 48K
    HEADER (r)   : ORIGIN = 0x08010000, LENGTH = 2K
    APP2   (rx)  : ORIGIN = 0x08010800, LENGTH = 54K
    RAM    (rwx) : ORIGIN = 0x20000000, LENGTH = 96K
}

ENTRY(Reset_Handler)
_estack = ORIGIN(RAM) + LENGTH(RAM);
_Min_Heap_Size  = 0x0;
_Min_Stack_Size = 0x1000;

SECTIONS
{
    .isr_vector :
    {
        . = ALIGN(512);
        KEEP(*(.isr_vector))
    } > APP

    .text :
    {
        *(.text*)
        *(.glue_7) *(.glue_7t) *(.eh_frame)
        KEEP(*(.init)) KEEP(*(.fini))
        . = ALIGN(4);
        _etext = .;
    } > APP

    .rodata :
    {
        *(.rodata*)
        . = ALIGN(4);
    } > APP

    .ARM.extab : { *(.ARM.extab* .gnu.linkonce.armextab.*) } > APP
    .ARM : { __exidx_start = .; *(.ARM.exidx*) __exidx_end = .; } > APP

    .preinit_array : { PROVIDE_HIDDEN(__preinit_array_start = .); KEEP(*(.preinit_array*)) PROVIDE_HIDDEN(__preinit_array_end = .); } > APP
    .init_array    : { PROVIDE_HIDDEN(__init_array_start = .); KEEP(*(SORT(.init_array.*))) KEEP(*(.init_array*)) PROVIDE_HIDDEN(__init_array_end = .); } > APP
    .fini_array    : { PROVIDE_HIDDEN(__fini_array_start = .); KEEP(*(SORT(.fini_array.*))) KEEP(*(.fini_array*)) PROVIDE_HIDDEN(__fini_array_end = .); } > APP

    _sidata = LOADADDR(.data);
    .data :
    {
        . = ALIGN(4);
        _sdata = .;
        *(.data*)
        . = ALIGN(4);
        _edata = .;
    } > RAM AT > APP

    .bl_header :
    {
        KEEP(*(.bl_header))
        . = ALIGN(16);
        KEEP(*(.bl_info))
    } > HEADER

    .bss (NOLOAD) :
    {
        . = ALIGN(4);
        _sbss = .;
        __bss_start__ = _sbss;
        *(.bss*)
        *(COMMON)
        . = ALIGN(4);
        _ebss = .;
        __bss_end__ = _ebss;
    } > RAM

    ._user_heap_stack (NOLOAD) :
    {
        . = ALIGN(8);
        PROVIDE(end = .);
        PROVIDE(_end = .);
        . = . + _Min_Heap_Size;
        . = . + _Min_Stack_Size;
        . = ALIGN(8);
    } > RAM

    .ARM.attributes 0 : { *(.ARM.attributes) }
}

ASSERT(ADDR(.bl_header) == 0x08010000, "bootloader header must be at 0x08010000")
