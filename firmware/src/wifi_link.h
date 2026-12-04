#pragma once
#include <stddef.h>

// Second host link next to USB serial. The board joins the owner's Wi-Fi,
// finds the host by its UDP beacon, connects out to it, and both prove they
// hold the pairing key set over USB. Every line is then authenticated and
// numbered. It is not encrypted: payment details are public on chain anyway.
// Wi-Fi settings change only over USB.

void wifiBegin();
void wifiLoop(bool mayConnect);
// USB-only commands: wifi-set, wifi-clear, wifi-status. True when handled.
bool wifiUsbCommand(const char *line);
// Copy of everything the board prints, for an authenticated host.
void wifiOutput(const char *text);
// One word: "off", "joining" (no Wi-Fi yet), "waiting" (no host), "linked".
const char *wifiState();
