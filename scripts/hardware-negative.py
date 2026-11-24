"""Physical serial boundary tests; keep the button released throughout."""
import sys
import time
import serial

with serial.Serial(sys.argv[1], 115200, timeout=0.2) as device:
    def read_until(expected, seconds=5):
        deadline = time.monotonic() + seconds
        while time.monotonic() < deadline:
            line = device.readline().decode('ascii', errors='replace').strip()
            if line:
                print(line, flush=True)
            if line.startswith('BOOP_SIG '):
                raise AssertionError('Unexpected signature without requested physical approval')
            if line == expected or (expected == 'BOOP_KEY ' and line.startswith(expected)):
                return line
        raise AssertionError('Missing response: ' + expected)

    time.sleep(4)
    device.reset_input_buffer()
    device.write(b'cancel\nkey\n')
    first_key = read_until('BOOP_KEY ')
    for command, error in [
        (b'demo 00\n', 'invalid_challenge'),
        (b'demo ' + b'A' * 64 + b'\n', 'invalid_challenge'),
        (b'x' * 100 + b'\n', 'line_too_long'),
        (b'demo ' + b'0' * 32 + b'\x00' + b'0' * 31 + b'\n', 'line_too_long'),
        (b'sign deadbeef\n', 'unknown_command'),
    ]:
        device.write(command)
        read_until('BOOP_ERROR ' + error)
    nonce = '01' * 32
    device.write(('demo ' + nonce + '\n').encode())
    read_until('BOOP_PENDING ' + nonce)
    device.write(('demo ' + '02' * 32 + '\n').encode())
    read_until('BOOP_ERROR busy')
    device.write(b'cancel\n')
    read_until('BOOP_STATUS Cancelled')
    device.write(('demo ' + nonce + '\n').encode())
    read_until('BOOP_PENDING ' + nonce)
    read_until('BOOP_STATUS Expired', 64)
    device.write(b'key\n')
    assert read_until('BOOP_KEY ') == first_key
    # Reset via the same bridge lines used by esptool; confirm NVS survives.
    device.dtr = False
    device.rts = True
    time.sleep(0.15)
    device.rts = False
    time.sleep(5)
    device.reset_input_buffer()
    device.write(b'key\n')
    assert read_until('BOOP_KEY ') == first_key
    print('PASS: malformed input, overflow, opaque sign rejection, busy, cancel, timeout without signature, key persistence', flush=True)
