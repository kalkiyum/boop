"""Bounded serial transport for one bundle activation. No key material.
Usage: serial-bundle.py PORT 'bundle-begin ...' 'bundle-leaf ...'... 'bundle-commit ROOT'"""
import sys
import time
import serial

port, *commands = sys.argv[1:]
if (len(commands) < 3 or not commands[0].startswith('bundle-begin ')
        or not commands[-1].startswith('bundle-commit ')
        or not all(c.startswith('bundle-leaf ') for c in commands[1:-1])
        or any(len(c) > 500 for c in commands)):
    raise SystemExit('Expected bundle-begin, bundle-leaf..., bundle-commit')


def reply(device, prefixes, seconds):
    deadline = time.monotonic() + seconds
    while time.monotonic() < deadline:
        line = device.readline().decode('ascii', errors='replace').strip()
        if line.startswith(('BOOP_', 'button_pressed')):
            print(line, flush=True)
        if line.startswith(prefixes):
            return line
        # The opening `cancel` answers 'BOOP_STATUS Idle' when nothing is pending.
        if line.startswith(('BOOP_ERROR ', 'BOOP_STATUS ')) and line != 'BOOP_STATUS Idle':
            raise SystemExit(f'Device refused: {line}')
    raise SystemExit(f'No {prefixes} reply')


with serial.Serial(port, 115200, timeout=0.2, exclusive=True) as device:
    time.sleep(4)  # Opening the port may reset the board.
    device.reset_input_buffer()
    device.write(b'cancel\npayment-key\n')
    reply(device, 'BOOP_PAYMENT_KEY ', 8)
    device.write((commands[0] + '\n').encode('ascii'))
    reply(device, 'BOOP_BUNDLE_READY', 3)
    for index, leaf in enumerate(commands[1:-1], 1):
        device.write((leaf + '\n').encode('ascii'))
        reply(device, f'BOOP_BUNDLE_LEAF {index}', 3)
    device.write((commands[-1] + '\n').encode('ascii'))
    reply(device, 'BOOP_BUNDLE_PENDING ', 3)
    reply(device, 'BOOP_BUNDLE_SIG ', 190)
