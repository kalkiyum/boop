"""Read public identities and verify reset persistence. Never enrolls or signs."""
import json
import re
import sys
import time
from datetime import datetime, timezone

import serial

with serial.Serial(sys.argv[1], 115200, timeout=0.2) as device:
    def read_until(prefix, seconds=8):
        deadline = time.monotonic() + seconds
        while time.monotonic() < deadline:
            line = device.readline().decode('ascii', errors='replace').strip()
            if line.startswith('BOOP_SIG '):
                raise AssertionError('Unexpected signature during public-key check')
            if line.startswith(prefix):
                return line[len(prefix):]
        raise AssertionError('Missing response: ' + prefix)

    def public_key(command, prefix):
        device.write(command + b'\n')
        result = read_until(prefix)
        assert re.fullmatch('[0-9a-f]{64}', result), 'Invalid public key encoding'
        return result

    time.sleep(4)
    device.reset_input_buffer()
    device.write(b'cancel\n')
    read_until('BOOP_STATUS Cancelled')
    demo = public_key(b'key', 'BOOP_KEY ')
    payment = public_key(b'payment-key', 'BOOP_PAYMENT_KEY ')
    assert demo != payment, 'Payment key must be separate from demo'
    for command in (b'payment-sign deadbeef', b'payment-key extra', b'export-private-key'):
        device.write(command + b'\n')
        assert read_until('BOOP_ERROR ') == 'unknown_command'
    device.dtr = False
    device.rts = True
    time.sleep(0.15)
    device.rts = False
    # Confirm actual boot diagnostics, not just a second key read.
    read_until('Boop demo signing; controller=')
    read_until('I2C device at 0x3C')
    assert public_key(b'key', 'BOOP_KEY ') == demo, 'Demo identity changed on reset'
    assert public_key(b'payment-key', 'BOOP_PAYMENT_KEY ') == payment, 'Payment identity changed on reset'
    print(json.dumps({
        'checkedAt': datetime.now(timezone.utc).isoformat(),
        'port': sys.argv[1],
        'demoPublicKey': demo,
        'paymentCandidatePublicKey': payment,
        'distinctKeys': True,
        'bothKeysPersistAfterReset': True,
        'oledAddressAcknowledged': '0x3C',
        'unsupportedCommandsRejected': True,
        'paymentSigningImplemented': False,
        'accountEnrolled': False,
        'transactionSubmitted': False,
    }, indent=2))
