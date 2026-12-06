#pragma once
#include <Arduino.h>

// The board's own web pages.
//
// Status page (http://boop.local, on the owner's Wi-Fi): shows the permission,
// budgets, what the board saw on chain and its decisions. Read-only unless
// the board is wired to a computer (USB frames on its own USB port): then it
// also offers a renewal (limits, agents and payees edited), publishing again,
// agent wallet keys and Wi-Fi setup. Every change that matters waits for a
// hold on the board. POSTs need a
// JSON body (a cross-site form cannot send one) and a matching Origin.
//
// Setup hotspot ("Boop-Setup-XXXX"): started when no Wi-Fi is saved, by
// holding the button at power-on, or with wifi-setup over USB; it closes after
// 10 minutes, or earlier with a tap on the board or Stop setup on its page. Its WPA2 password (12 characters, 60 bits) is shown only on the
// OLED. The page proposes a network and shows a 4-digit code; the board shows
// the same code and the full name, and saves it only after a hold. Every page
// checks the Host header (no DNS rebinding).

void webBegin(bool setupMode);
void webLoop();
void webStartSetup();
bool webSetupMode();
// Close the hotspot and go back to the saved network (tap on the board, or
// "Stop setup" on the setup page). False if there is nothing to go back to.
bool webCanStopSetup();
bool webStopSetup();
const char *webSetupSsid();
const char *webSetupPassword();
// A network proposed on the setup page, once: its name, the code the page
// showed the sender, and whether it was in the scan. The board then asks for
// a hold and answers with webProposalResult.
bool webTakeProposal(char ssid[33], char code[5], bool &scanned);
void webProposalResult(bool accepted);

// Implemented by main.cpp: the status page's data, and the controls offered
// only while the board is wired to a computer (each needs a hold on the board).
void webStatusJson(String &out);
bool usbWired();
bool webRenew(const String &body, String &reply);
bool webRetryPublish(String &reply);
bool webBundleJson(String &out, bool draft);
// Agent wallet keys (wallets.h): import while wired; show or delete after a hold.
bool webKeyImport(const String &body, String &reply);
bool webKeyRequest(const String &body, String &reply);
bool webKeyTake(const String &body, String &reply);
bool webVaultRequest(const String &body, String &reply);
