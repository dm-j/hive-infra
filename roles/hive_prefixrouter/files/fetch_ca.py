"""Fetch the OneCLI gateway's CA certificate and install it only if it changed.

usage: fetch_ca.py <url> <destination> <check: True|False>
Prints "changed" or "unchanged". With check=True nothing is written. The
certificate is public (no secret); the file is world-readable (0644).
"""
import os
import sys
import urllib.request

url, dest, check = sys.argv[1], sys.argv[2], sys.argv[3] == "True"
pem = urllib.request.urlopen(url, timeout=15).read()
if not pem.startswith(b"-----BEGIN CERTIFICATE-----"):
    sys.exit("the response is not a PEM certificate")
old = open(dest, "rb").read() if os.path.exists(dest) else None
if old == pem:
    print("unchanged")
    sys.exit(0)
print("changed")
if not check:
    tmp = dest + ".tmp"
    fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o644)
    with os.fdopen(fd, "wb") as f:
        f.write(pem)
    os.replace(tmp, dest)
