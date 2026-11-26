"""Capture a bounded physical OLED regression over the established COM bridge."""
import argparse
import re
import secrets
import time
from datetime import datetime, timezone

import serial

parser = argparse.ArgumentParser()
parser.add_argument("port")
parser.add_argument("mode", choices=["missing", "restored"])
parser.add_argument("demo_public_key")
args = parser.parse_args()
if not re.fullmatch("[0-9a-f]{64}", args.demo_public_key):
    parser.error("Expected a pinned lowercase demo key")

with serial.Serial(args.port, 115200, timeout=0.2, write_timeout=2, exclusive=True) as device:
    def wait_for(matches, description, seconds=12):
        deadline = time.monotonic() + seconds
        while time.monotonic() < deadline:
            line = device.readline().decode("ascii", errors="replace").strip()
            if line:
                print(line, flush=True)
            if line.startswith(("BOOP_PENDING ", "BOOP_SIG ")):
                raise RuntimeError("Unexpected pending request or signature")
            if matches(line):
                return line
        raise TimeoutError(description)

    print(datetime.now(timezone.utc).isoformat(), args.mode, args.port, flush=True)
    device.dtr = False
    device.rts = True
    time.sleep(0.15)
    device.reset_input_buffer()
    device.rts = False

    wait_for(lambda line: line.startswith("Boop demo signing; controller=SH1106;"), "Fresh boot not observed")
    if args.mode == "restored":
        wait_for(lambda line: line == "I2C device at 0x3C", "OLED ACK not observed")
    expected_count = 0 if args.mode == "missing" else 1
    scan = wait_for(lambda line: line.startswith("Display scan complete:"), "OLED scan missing", 18)
    if scan != f"Display scan complete: candidates={expected_count}":
        raise RuntimeError("Unexpected OLED scan result")
    expected_display = 0 if args.mode == "missing" else 1
    heartbeat_prefix = f"boop_alive controller=SH1106 display_initialized={expected_display} "
    wait_for(lambda line: line.startswith(heartbeat_prefix), "Expected OLED state not observed")
    device.write(b"key\n")
    key = wait_for(lambda line: line.startswith("BOOP_KEY "), "No public key response", 4)
    if key != f"BOOP_KEY {args.demo_public_key}":
        raise RuntimeError("Physical demo identity changed")
    if args.mode == "missing":
        nonce = secrets.token_hex(32)
        print(f"> demo {nonce}", flush=True)
        device.write(f"demo {nonce}\n".encode("ascii"))
        reply = wait_for(lambda line: line.startswith("BOOP_ERROR "), "No rejection response", 4)
        if reply != "BOOP_ERROR unavailable":
            raise RuntimeError("Unexpected rejection reason")
        wait_for(lambda line: line.startswith(heartbeat_prefix), "No post-rejection heartbeat", 7)
    print(f"PASS: OLED {args.mode}; pinned demo identity verified", flush=True)
