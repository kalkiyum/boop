"""Bounded serial transport for one device-approved payment. No key material."""
import select
import sys
import time
import serial

port, command = sys.argv[1:]
if not command.startswith(('pay ', 'fund ')) or len(command) > 300:
    raise SystemExit('Expected a single pay or fund command')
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
                digest = line.split(' ')[1]
                break
            if line.startswith('BOOP_ERROR ') or line.startswith('BOOP_STATUS '):
                raise SystemExit('Device rejected, cancelled or expired the payment')
        else:
            raise SystemExit('No physical approval received before timeout')
        # Keep the port open (reopening can reset the board) and relay one
        # settlement result from the caller for display. EOF means no result.
        ready, _, _ = select.select([sys.stdin], [], [], 200)
        result = sys.stdin.readline().strip() if ready else ''
        if result:
            if not result.startswith(f'pay-result {digest} ') or len(result) > 160:
                raise SystemExit('Unexpected result line')
            device.write((result + '\n').encode('ascii'))
            deadline = time.monotonic() + 5
            while time.monotonic() < deadline:
                line = device.readline().decode('ascii', errors='replace').strip()
                if line.startswith(('BOOP_STATUS ', 'BOOP_ERROR ')):
                    print(line, flush=True)
                    break
    finally:
        device.write(b'cancel\n')
        device.flush()
