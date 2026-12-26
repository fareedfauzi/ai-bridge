"""Stands in for a real coding agent: records how it was started, then waits briefly."""

import json
import os
import sys
import time

with open(sys.argv[1], "a", encoding="utf-8") as log:
    log.write(json.dumps({"kind": "agent", "argv": sys.argv[2:], "cwd": os.getcwd()}) + "\n")
print("AI Bridge GUI test: this window closes by itself.")
time.sleep(3)
