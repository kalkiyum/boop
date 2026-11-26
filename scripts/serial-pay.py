"""Bounded serial transport for one device-approved payment. No key material."""
import sys
import time
import serial

port, command = sys.argv[1:]
if not command.startswith('pay ') or len(command) > 300:
    raise SystemExit('Expected a single pay command')
with serial.Serial(port, 115200, timeout=0.2, exclusive=True) as device:
    # Opening the COM bridge may reset some boards. Wait for startup diagnostics.
    time.sleep(4)
    device.reset_input_buffer()
    device.write(b'cancel\npayment-key\n')
    deadline = time.monotonic() + 8
    while time.monotonic() < deadline:
        line = device.readline().decode('ascii', errors='replace').strip()
        if line.startswith('BOOP_PAYMENT_KEY '):
            print(line, flush=True)
            break
    else:
        raise SystemExit('Device payment key not received')
    device.write((command + '\n').encode('ascii'))
    try:
        deadline = time.monotonic() + 70
        while time.monotonic() < deadline:
            line = device.readline().decode('ascii', errors='replace').strip()
            if line.startswith(('BOOP_', 'button_pressed')):
                print(line, flush=True)
            if line.startswith('BOOP_PAYSIG '):
                break
            if line.startswith('BOOP_ERROR ') or line.startswith('BOOP_STATUS '):
                raise SystemExit('Device rejected, cancelled or expired the payment')
        else:
            raise SystemExit('No physical approval received before timeout')
    finally:
        device.write(b'cancel\n')
        device.flush()
