#include <Arduino.h>
#include <Wire.h>
#include <U8g2lib.h>
#include <stdarg.h>

// Keep diagnostics accessible through either board USB connector.
void logPrintf(const char *format, ...) {
  char message[256];
  va_list args;
  va_start(args, format);
  vsnprintf(message, sizeof(message), format, args);
  va_end(args);
  Serial0.print(message);
  if (Serial) Serial.print(message);
}

void logLine(const char *message) { logPrintf("%s\n", message); }

// GPIO numbers, not physical header positions. This is bring-up only.
constexpr uint8_t SDA_PIN = 8;
constexpr uint8_t SCL_PIN = 9;
constexpr uint8_t BUTTON_PIN = 4;
constexpr uint32_t DEBOUNCE_MS = 35;

#if BOOP_OLED_SH1106
U8G2_SH1106_128X64_NONAME_F_HW_I2C oled(U8G2_R0, U8X8_PIN_NONE, SCL_PIN, SDA_PIN);
constexpr const char *CONTROLLER = "SH1106";
#else
U8G2_SSD1306_128X64_NONAME_F_HW_I2C oled(U8G2_R0, U8X8_PIN_NONE, SCL_PIN, SDA_PIN);
constexpr const char *CONTROLLER = "SSD1306";
#endif

bool displayReady = false;
bool rawPressed = false;
bool stablePressed = false;
bool armed = false;
uint32_t lastChange = 0;
uint32_t presses = 0;
uint32_t lastHeartbeat = 0;

void drawScreen() {
  if (!displayReady) return;
  oled.clearBuffer();
  oled.setFont(u8g2_font_6x10_tf);
  oled.drawStr(0, 10, "BOOP / HARDWARE TEST");
  oled.drawStr(0, 23, "DEMO: 0.05 CCD");
  oled.drawStr(0, 35, "To: data-service");
  oled.drawStr(0, 47, "No payment or signing");
  char status[24];
  snprintf(status, sizeof(status), "Button presses: %lu", static_cast<unsigned long>(presses));
  oled.drawStr(0, 61, status);
  oled.sendBuffer();
}

// Address-only probes on the two OLED pins; never drive unrelated GPIOs.
void diagnoseOledBus() {
  Wire.end();
  pinMode(SDA_PIN, INPUT_PULLUP);
  pinMode(SCL_PIN, INPUT_PULLUP);
  delay(10);
  unsigned sdaHigh = 0, sclHigh = 0;
  for (unsigned i = 0; i < 100; ++i) {
    sdaHigh += digitalRead(SDA_PIN) == HIGH;
    sclHigh += digitalRead(SCL_PIN) == HIGH;
    delay(1);
  }
  logPrintf("Idle with internal pullups: GPIO8 HIGH=%u/100 GPIO9 HIGH=%u/100 button=%d\n",
            sdaHigh, sclHigh, digitalRead(BUTTON_PIN));
  logLine("HIGH does not prove jumper continuity or OLED power.");
  for (unsigned reversed = 0; reversed < 2; ++reversed) {
    for (uint32_t hz : {100000UL, 10000UL}) {
      const uint8_t sda = reversed ? SCL_PIN : SDA_PIN;
      const uint8_t scl = reversed ? SDA_PIN : SCL_PIN;
      if (!Wire.begin(sda, scl, hz)) {
        logLine("I2C controller initialization failed");
        Wire.end();
        continue;
      }
      Wire.setTimeOut(20);
      unsigned ack = 0, nack = 0, timeout = 0, other = 0;
      for (uint8_t address = 0x08; address <= 0x77; ++address) {
        Wire.beginTransmission(address);
        const uint8_t result = Wire.endTransmission();
        if (result == 0) {
          ++ack;
          logPrintf("ACK SDA=%u SCL=%u Hz=%lu address=0x%02X\n", sda, scl,
                    static_cast<unsigned long>(hz), address);
        } else if (result == 2) ++nack;
        else if (result == 5) ++timeout;
        else ++other;
      }
      logPrintf("Scan SDA=%u SCL=%u Hz=%lu: ACK=%u NACK=%u timeout=%u other=%u\n",
                sda, scl, static_cast<unsigned long>(hz), ack, nack, timeout, other);
      Wire.end();
    }
  }
  logLine("Diagnostic complete; restoring SDA=8 SCL=9. Send d to repeat; reset after fixing wiring.");
  Wire.begin(SDA_PIN, SCL_PIN, 100000);
  Wire.setTimeOut(50);
}

void setup() {
  Serial0.begin(115200);
  Serial.begin(115200);
  // Never wait indefinitely for a serial monitor; the display works standalone.
  delay(1200);
  pinMode(BUTTON_PIN, INPUT_PULLUP);
  rawPressed = digitalRead(BUTTON_PIN) == LOW;
  stablePressed = rawPressed;
  armed = !rawPressed; // A button held at boot must be released before counting.
  lastChange = millis();

  logPrintf("Boop bring-up; controller=%s; no signing or payments\n", CONTROLLER);
  logPrintf("Flash=%lu bytes PSRAM_heap=%lu bytes\n",
                static_cast<unsigned long>(ESP.getFlashChipSize()),
                static_cast<unsigned long>(ESP.getPsramSize()));
  if (ESP.getFlashChipSize() != 16UL * 1024 * 1024 || ESP.getPsramSize() < 7UL * 1024 * 1024 || ESP.getPsramSize() > 8UL * 1024 * 1024) {
    logLine("Unexpected flash capacity or PSRAM heap range; inspect before adding signing.");
  }

  diagnoseOledBus();
  Wire.begin(SDA_PIN, SCL_PIN);
  Wire.setClock(100000);
  Wire.setTimeOut(50);
  uint8_t detectedAddress = 0;
  unsigned candidates = 0;
  for (uint8_t address = 0x08; address <= 0x77; ++address) {
    Wire.beginTransmission(address);
    if (Wire.endTransmission() == 0) {
      logPrintf("I2C device at 0x%02X\n", address);
      if (address == 0x3C || address == 0x3D) {
        detectedAddress = address;
        ++candidates;
      }
    }
  }
  logPrintf("Display scan complete: candidates=%u\n", candidates);
  if (candidates == 1) {
    // U8g2 takes the 8-bit address; the scanner reports a 7-bit address.
    oled.setI2CAddress(detectedAddress << 1);
    oled.setBusClock(100000);
    // U8g2 configures GPIOs before Wire.begin; release the scanner bus first
    // so begin reinstalls the hardware pin routing after that GPIO setup.
    Wire.end();
    logLine("Starting OLED initialization");
    oled.begin();
    logLine("OLED initialization returned");
    displayReady = true;
    logLine("Drawing first frame");
    drawScreen();
    logLine("Display initialized; visually confirm text. Address does not identify controller.");
  } else {
    logLine("Expected one OLED at 0x3C/0x3D; check wiring. Button test remains active.");
  }
}

void loop() {
  if (Serial0.available() && Serial0.read() == 'd') diagnoseOledBus();
  if (Serial.available() && Serial.read() == 'd') diagnoseOledBus();
  const uint32_t now = millis();
  const bool sampled = digitalRead(BUTTON_PIN) == LOW;
  if (sampled != rawPressed) {
    rawPressed = sampled;
    lastChange = now;
  }
  if (rawPressed != stablePressed && static_cast<uint32_t>(now - lastChange) >= DEBOUNCE_MS) {
    stablePressed = rawPressed;
    if (!stablePressed) armed = true;
    else if (armed) {
      armed = false;
      ++presses;
      logPrintf("button_pressed count=%lu (test only)\n", static_cast<unsigned long>(presses));
      drawScreen();
    }
  }
  if (static_cast<uint32_t>(now - lastHeartbeat) >= 5000) {
    lastHeartbeat = now;
    logPrintf("boop_alive controller=%s display_initialized=%d presses=%lu\n",
                  CONTROLLER, displayReady, static_cast<unsigned long>(presses));
  }
  delay(1);
}
