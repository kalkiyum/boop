"""Bounded serial transport. No secret-key operations. Node verifies signatures."""
import sys
import time
import serial

port, challenge = sys.argv[1:]
with serial.Serial(port, 115200, timeout=0.2) as device:
    # Opening the COM bridge may reset some boards. Wait for startup diagnostics.
    time.sleep(4)
    device.reset_input_buffer()
    device.write(b'cancel\nkey\n')
    public_seen = False
    deadline = time.monotonic() + 8
    while time.monotonic() < deadline:
        line = device.readline().decode('ascii', errors='replace').strip()
        if line.startswith('BOOP_KEY '):
            print(line, flush=True)
            public_seen = True
            break
    if not public_seen:
        raise SystemExit('Device public key not received')
    device.write(('demo ' + challenge + '\n').encode('ascii'))
    try:
        deadline = time.monotonic() + 65
        while time.monotonic() < deadline:
            line = device.readline().decode('ascii', errors='replace').strip()
            if line.startswith('BOOP_'):
                print(line, flush=True)
            if line.startswith('BOOP_SIG '):
                break
            if line.startswith('BOOP_ERROR ') or line == 'BOOP_STATUS Expired':
                raise SystemExit('Device rejected or expired the request')
        else:
            raise SystemExit('No physical approval received before timeout')
    finally:
        device.write(b'cancel\n')
        device.flush()
