"""Line relay between stdin/stdout and the device. No key material.
Keeps the port open: opening it can reset the board."""
import sys
import threading
import time
import serial

with serial.Serial(sys.argv[1], 115200, timeout=0.2, exclusive=True) as device:
    time.sleep(4)
    device.reset_input_buffer()
    device.write(b'cancel\n')
    print('BRIDGE_READY', flush=True)

    def forward():
        for line in sys.stdin:
            if len(line) <= 500:
                device.write(line.encode('ascii'))
        device.close()  # Caller is gone.

    threading.Thread(target=forward, daemon=True).start()
    while True:
        line = device.readline().decode('ascii', errors='replace').strip()
        if line.startswith(('BOOP_', 'button_pressed')):
            print(line, flush=True)
