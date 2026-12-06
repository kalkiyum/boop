#pragma once
#include <stddef.h>

// Second host link next to USB serial. The board joins the owner's Wi-Fi,
// finds the host by its UDP beacon, connects out to it, and both prove they
// hold the pairing key set over USB. Every line is then authenticated and
// numbered. It is not encrypted: payment details are public on chain anyway.
// Wi-Fi settings change only over USB, or from the board's own setup
// hotspot with a hold on the board (web_page.cpp).

void wifiBegin();
void wifiLoop(bool mayConnect);
// USB-only commands: wifi-set, wifi-clear, wifi-status. True when handled.
bool wifiUsbCommand(const char *line);
// Copy of everything the board prints, for an authenticated host.
void wifiOutput(const char *text);
// One word: "off", "joining" (no Wi-Fi yet), "online" (no laptop paired),
// "waiting" (no host), "linked".
const char *wifiState();
bool wifiHasNetwork();
const char *wifiSsid();
// Save a network and join it, keeping the pairing key. False if invalid.
bool wifiSaveNetwork(const char *ssid, const char *pass);
