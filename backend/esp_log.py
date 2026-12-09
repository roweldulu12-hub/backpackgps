import socket
import sys
import time

host = sys.argv[1] if len(sys.argv) > 1 else "smartbackpack.local"

while True:
    try:
        print(f"Connecting to {host}:23 ...")
        with socket.create_connection((host, 23), timeout=10) as s:
            s.settimeout(None)
            while True:
                data = s.recv(1024)
                if not data:
                    print("\nConnection closed by ESP32. Reconnecting...")
                    break
                sys.stdout.write(data.decode(errors="replace"))
                sys.stdout.flush()
    except (OSError, socket.timeout) as e:
        print(f"Cannot reach {host}: {e}. Retrying in 5 s...")
    time.sleep(5)