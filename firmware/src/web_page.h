#pragma once
#include <Arduino.h>

// The board's own web pages.
//
// Status page (http://boop.local, on the owner's Wi-Fi): read-only. It shows
// the permission, budgets, what the board saw on chain and its decisions. It
// has no forms and cannot change anything.
//
// Setup hotspot ("Boop-Setup-XXXX"): started when no Wi-Fi is saved, by
// holding the button at power-on, or with wifi-setup over USB. Its WPA2
// password is shown only on the OLED. The page proposes a network; the board
// saves it only after a hold on the board.

void webBegin(bool setupMode);
void webLoop();
void webStartSetup();
bool webSetupMode();
const char *webSetupSsid();
const char *webSetupPassword();
// A network proposed on the setup page, once: true and its name. The board
// then asks for a hold and answers with webProposalResult.
bool webTakeProposal(char ssid[33]);
void webProposalResult(bool accepted);

// Implemented by main.cpp: the status page's data.
void webStatusJson(String &out);
