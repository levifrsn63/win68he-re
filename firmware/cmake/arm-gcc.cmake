set(CMAKE_SYSTEM_NAME Generic)
set(CMAKE_SYSTEM_PROCESSOR arm)
set(CMAKE_TRY_COMPILE_TARGET_TYPE STATIC_LIBRARY)

get_filename_component(_TC_ROOT "${CMAKE_CURRENT_LIST_DIR}/../../.toolchain" ABSOLUTE)
find_program(CMAKE_C_COMPILER NAMES arm-none-eabi-gcc HINTS "${_TC_ROOT}/bin" REQUIRED)
set(CMAKE_ASM_COMPILER "${CMAKE_C_COMPILER}")
get_filename_component(_BIN "${CMAKE_C_COMPILER}" DIRECTORY)
find_program(CMAKE_OBJCOPY NAMES arm-none-eabi-objcopy HINTS "${_BIN}" REQUIRED)
find_program(CMAKE_SIZE NAMES arm-none-eabi-size HINTS "${_BIN}" REQUIRED)

if(CMAKE_GENERATOR STREQUAL "Ninja")
    find_program(CMAKE_MAKE_PROGRAM NAMES ninja HINTS "${_TC_ROOT}/ninja" REQUIRED)
endif()
