#pragma once
#include <stdint.h>
#include <string.h>
#define pgm_read_byte(p) (*(const uint8_t*)(p))
#define pgm_read_dword(p) (*(const uint32_t*)(p))
#define PROGMEM
