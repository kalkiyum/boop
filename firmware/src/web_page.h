#pragma once
#include <Arduino.h>

// The board's own web pages.
//
// Status page (http://boop.local, on the owner's Wi-Fi): read-only. It shows
// the permission, budgets, what the board saw on chain and its decisions. It
// has no forms and cannot change anything.
//
// Setup hotspot ("Boop-Setup-XXXX"): started when no Wi-Fi is saved, by
// holding the button at power-on, or with wifi-setup over USB; it closes after
// 10 minutes. Its WPA2 password (12 characters, 60 bits) is shown only on the
// OLED. The page proposes a network and shows a 4-digit code; the board shows
// the same code and the full name, and saves it only after a hold. Every page
// checks the Host header (no DNS rebinding).

void webBegin(bool setupMode);
void webLoop();
void webStartSetup();
bool webSetupMode();
const char *webSetupSsid();
const char *webSetupPassword();
// A network proposed on the setup page, once: its name, the code the page
// showed the sender, and whether it was in the scan. The board then asks for
// a hold and answers with webProposalResult.
bool webTakeProposal(char ssid[33], char code[5], bool &scanned);
void webProposalResult(bool accepted);

// Implemented by main.cpp: the status page's data.
void webStatusJson(String &out);
