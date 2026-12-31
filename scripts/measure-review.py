"""Replay the synthetic MCP install test with tiktoken==0.9.0."""
import json
from pathlib import Path

import tiktoken

assert tiktoken.__version__ == "0.9.0"
encoding = tiktoken.get_encoding("o200k_base")
for size in ("small", "large"):
    parts = json.loads(Path(f"dist/review-{size}.json").read_text())
    for name, messages in parts.items():
        print(size, name, len(messages), sum(len(s.encode()) for s in messages),
              sum(len(encoding.encode_ordinary(s)) for s in messages))
