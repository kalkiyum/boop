#!/bin/sh
# Builds the firmware's Wi-Fi HMAC calls natively against the same Crypto
# library and compares the bytes with the host implementation.
# Run from the repo root after one firmware build: sh firmware/test-native/check.sh
set -e
L=firmware/.pio/libdeps/boop-sh1106/Crypto
OUT=$(mktemp -d)
c++ -std=c++17 -w -Ifirmware/test-native -I$L -include firmware/test-native/ProgMemUtil.h \
  firmware/test-native/wifi_hmac.cpp $L/SHA256.cpp $L/Hash.cpp $L/Crypto.cpp -o "$OUT/hmac"
"$OUT/hmac" > "$OUT/firmware.txt"
node_modules/.bin/tsx -e "
import { beaconText, frameTag, wifiProofs } from './scripts/transport.ts';
const key=Buffer.from(Array.from({length:32},(_,i)=>(i*7+1)&255)), dn=Buffer.from(Array.from({length:16},(_,i)=>0xa0+i)), hn=Buffer.from(Array.from({length:16},(_,i)=>0x10+3*i));
const p=wifiProofs(key,dn,hn);
console.log([p.host.toString('hex'),p.device.toString('hex'),p.session.toString('hex'),frameTag(p.session,'H',1n,'pay 1234 5 researcher abc'),frameTag(p.session,'D',0x0102030405060708n,'BOOP_PONG'),beaconText(key,4022,'192.168.1.23').split(' ')[3]].join('\n'))" > "$OUT/host.txt"
diff "$OUT/firmware.txt" "$OUT/host.txt" && echo "Wi-Fi HMAC: firmware and host agree"
