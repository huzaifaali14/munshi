"""Downloads the pinned voice model (MIT licence) into VOICE_MODEL_DIR once. Run as a job with internet access."""
import os, sys
from pathlib import Path

os.environ["HF_HUB_OFFLINE"] = "0"
from huggingface_hub import snapshot_download

REPO, REVISION = "deepdml/faster-whisper-large-v3-turbo-ct2", "4df90f75321148c3a29a9e2351b7ddf8f5b115a8"
target = Path(os.environ.get("VOICE_MODEL_DIR", "/models/voice"))
done = target / ".revision"
if done.exists() and done.read_text() == REVISION:
    sys.exit("already downloaded" if "-v" in sys.argv else 0)
snapshot_download(REPO, revision=REVISION, local_dir=target, allow_patterns=["*.json", "model.bin"])
done.write_text(REVISION)
