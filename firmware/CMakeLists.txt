cmake_minimum_required(VERSION 3.20)
set(CMAKE_TOOLCHAIN_FILE "${CMAKE_CURRENT_LIST_DIR}/cmake/arm-gcc.cmake" CACHE FILEPATH "ARM GCC toolchain")
project(open_win68he C ASM)

set(AT32  ${CMAKE_CURRENT_LIST_DIR}/lib/at32f402_405/libraries)
set(TUSB  ${CMAKE_CURRENT_LIST_DIR}/lib/tinyusb/src)
set(ROOT  ${CMAKE_CURRENT_LIST_DIR}/..)

# keymap table generated from the decoded sensor map
set(KEYMAP_GEN ${CMAKE_CURRENT_BINARY_DIR}/keymap_gen.c)
find_package(Python3 REQUIRED COMPONENTS Interpreter)
add_custom_command(
    OUTPUT ${KEYMAP_GEN}
    COMMAND ${Python3_EXECUTABLE} -I ${ROOT}/tools/gen_keymap.py
            ${ROOT}/docs/sensor_map.csv ${ROOT}/docs/layout.json ${KEYMAP_GEN}
    DEPENDS ${ROOT}/tools/gen_keymap.py ${ROOT}/docs/sensor_map.csv ${ROOT}/docs/layout.json
    COMMENT "Generating keymap")

add_executable(win68he
    src/main.c src/system.c src/scan.c src/keys.c src/control.c src/usb_desc.c src/bl_header.c src/leds.c src/lighting.c src/settings.c src/script.c
    ${KEYMAP_GEN}
    ${AT32}/cmsis/cm4/device_support/startup/gcc/startup_at32f402_405.s
    ${AT32}/drivers/src/at32f402_405_crm.c
    ${AT32}/drivers/src/at32f402_405_flash.c
    ${AT32}/drivers/src/at32f402_405_pwc.c
    ${AT32}/drivers/src/at32f402_405_misc.c
    ${TUSB}/tusb.c
    ${TUSB}/common/tusb_fifo.c
    ${TUSB}/device/usbd.c
    ${TUSB}/class/hid/hid_device.c
    ${TUSB}/portable/synopsys/dwc2/dcd_dwc2.c
    ${TUSB}/portable/synopsys/dwc2/dwc2_common.c
)

target_include_directories(win68he PRIVATE
    src
    ${AT32}/cmsis/cm4/core_support
    ${AT32}/cmsis/cm4/device_support
    ${AT32}/drivers/inc
    ${TUSB})

target_compile_definitions(win68he PRIVATE AT32F405RCT7 USE_STDPERIPH_DRIVER)

set(CPU -mcpu=cortex-m4 -mthumb -mfpu=fpv4-sp-d16 -mfloat-abi=hard)
target_compile_options(win68he PRIVATE ${CPU} -Os -g3 -ffunction-sections -fdata-sections
    -Wall -Wextra -Wno-unused-parameter $<$<COMPILE_LANGUAGE:C>:-std=gnu11>)
target_link_options(win68he PRIVATE ${CPU} -T${CMAKE_CURRENT_LIST_DIR}/ld/win68he.ld
    -Wl,--gc-sections -Wl,-Map=${CMAKE_CURRENT_BINARY_DIR}/win68he.map -Wl,--print-memory-usage
    --specs=nano.specs --specs=nosys.specs)
set_target_properties(win68he PROPERTIES SUFFIX ".elf")

add_custom_command(TARGET win68he POST_BUILD
    COMMAND ${CMAKE_OBJCOPY} -O binary --gap-fill 0xFF $<TARGET_FILE:win68he> ${CMAKE_CURRENT_BINARY_DIR}/win68he_0x08004000.bin
    COMMAND ${CMAKE_SIZE} $<TARGET_FILE:win68he>)
