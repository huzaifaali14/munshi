"""Munshi reader: turns files, photos and voice notes into plain text with free, local tools. No AI key, no internet.

  POST /read        body = file bytes, Content-Type = its real type   -> {"text", "method", "quality", "low_lines"}
  POST /transcribe  body = audio bytes                                -> {"text", "language", "seconds", "quality"}
  GET  /health

Files come from users and are untrusted: parsing happens in a short-lived child process with time and memory limits.
"""
import io, json, logging, math, os, statistics, subprocess, sys, threading, time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

PORT = int(os.environ.get("PORT", "4020"))
MODEL_DIR = os.environ.get("VOICE_MODEL_DIR", "/models/voice")
THREADS = int(os.environ.get("READER_THREADS", "2"))
MAX_BYTES = 12 * 1024 * 1024
MAX_SECONDS = int(os.environ.get("VOICE_MAX_SECONDS", "300"))
MAX_TEXT = 60_000
PARSE_TIMEOUT = 40
# Urdu and Hindi sound alike and the detector often picks Hindi. Urdu script is right for Munshi's users.
HINDI_AS_URDU = os.environ.get("VOICE_HINDI_AS_URDU", "1") == "1"
LOW_SCORE = 0.9

log = logging.getLogger("reader")


class Unreadable(Exception):
    """The file itself can't be read; trying again won't help."""


# ---------- photos ----------
_ocr = None
_ocr_lock = threading.Lock()


def ocr_engine():
    global _ocr
    if _ocr is None:
        from rapidocr import RapidOCR

        _ocr = RapidOCR(params={"Global.text_score": 0.0, "Global.log_level": "error", "EngineConfig.onnxruntime.intra_op_num_threads": THREADS})
    return _ocr


def load_image(data: bytes):
    from PIL import Image, ImageOps

    Image.MAX_IMAGE_PIXELS = 50_000_000
    try:
        img = Image.open(io.BytesIO(data))
        if img.width * img.height > Image.MAX_IMAGE_PIXELS:
            raise Unreadable("image too large")
        img = ImageOps.exif_transpose(img).convert("RGB")
    except Unreadable:
        raise
    except Exception as err:
        raise Unreadable("bad image") from err
    img.thumbnail((2400, 2400))
    return img


def page_lines(boxes):
    """Puts recognised pieces into printed lines. The page tilt is measured and removed first: on a tilted receipt
    plain top-to-bottom grouping would put an amount on its neighbour's line."""
    angles = []
    for pts, _, _ in boxes:
        dx, dy = pts[1][0] - pts[0][0], pts[1][1] - pts[0][1]
        if math.hypot(dx, dy) > 40:
            angles.append(math.atan2(dy, dx))
    tilt = statistics.median(angles) if angles else 0.0
    c, s = math.cos(-tilt), math.sin(-tilt)
    pieces = []
    for pts, text, _ in boxes:
        turned = [(x * c - y * s, x * s + y * c) for x, y in pts]
        ys = [p[1] for p in turned]
        xs = [p[0] for p in turned]
        pieces.append({"x": min(xs), "right": max(xs), "y": sum(ys) / 4, "h": max(ys) - min(ys), "text": text})
    lines = []
    for p in sorted(pieces, key=lambda p: p["y"]):
        line = lines[-1] if lines else None
        if line and abs(p["y"] - statistics.mean(q["y"] for q in line)) < 0.5 * min(p["h"], statistics.mean(q["h"] for q in line)):
            line.append(p)
        else:
            lines.append([p])
    out = []
    for line in lines:
        line.sort(key=lambda p: p["x"])
        text = line[0]["text"]
        for a, b in zip(line, line[1:]):
            text += ("   " if b["x"] - a["right"] > a["h"] else " ") + b["text"]
        out.append(text)
    return out


def box_is_tall(b):
    return math.dist(b[0], b[3]) > 1.5 * math.dist(b[0], b[1]) or abs(b[1][1] - b[0][1]) > abs(b[1][0] - b[0][0])


def ocr_image(img):
    import numpy as np

    def run(im):
        # use_cls off: the engine would flip each upside-down piece by itself, which hides that the whole page is turned.
        r = ocr_engine()(np.asarray(im)[:, :, ::-1], use_cls=False)
        if r.txts is None:
            return []
        return [(b.tolist(), t, float(s)) for b, t, s in zip(r.boxes, r.txts, r.scores) if t.strip()]

    with _ocr_lock:
        boxes = run(img)
        # A sideways photo has mostly tall pieces; an upside-down one reads as nonsense. Turned copies are tried and the best read wins.
        weight = sum(len(t) for _, t, _ in boxes)
        turns = []
        if boxes and sum(1 for b, t, _ in boxes if len(t) > 3 and box_is_tall(b)) > sum(1 for _, t, _ in boxes if len(t) > 3) / 2:
            turns = [90, 270]
        elif boxes and sum(s * len(t) for _, t, s in boxes) / weight < 0.75:
            turns = [180]
        if turns:
            tries = [boxes] if turns == [180] else []
            tries += [run(img.rotate(a, expand=True)) for a in turns]
            boxes = max(tries, key=lambda bs: sum(s * len(t) for _, t, s in bs) / max(1, sum(len(t) for _, t, _ in bs)))
    scores = [s for _, _, s in boxes]
    return page_lines(boxes), scores


def result(text, method, scores):
    low = sum(1 for s in scores if s < LOW_SCORE)
    quality = sum(scores) / len(scores) if scores else (1.0 if method == "text" else 0.0)
    return {"text": text[:MAX_TEXT], "method": method, "quality": round(quality, 4), "low_lines": round(low / len(scores), 4) if scores else 0.0, "worst": round(min(scores), 4) if scores else quality}


def read_image(data):
    lines, scores = ocr_image(load_image(data))
    return result("\n".join(lines), "ocr", scores)


# ---------- files ----------
def child(kind: str, data: bytes) -> bytes:
    try:
        run = subprocess.run([sys.executable, "-I", os.path.join(os.path.dirname(os.path.abspath(__file__)), "parse.py"), kind], input=data, capture_output=True, timeout=PARSE_TIMEOUT)
    except subprocess.TimeoutExpired as err:
        raise Unreadable("took too long") from err
    if run.returncode != 0:
        raise Unreadable("cannot be parsed")
    return run.stdout


def read_pdf(data):
    out = child("pdf", data)
    head, _, rest = out.partition(b"\n")
    meta = json.loads(head)
    if not meta["images"]:
        return result(meta["text"], "text", [])
    # Scanned pages come back as images after the JSON line.
    pages, scores, at = [meta["text"]] if meta["text"] else [], [], 0
    for size in meta["images"]:
        lines, s = ocr_image(load_image(rest[at : at + size]))
        pages.append("\n".join(lines))
        scores += s
        at += size
    return result("\n\n".join(pages), "ocr", scores) | {"complete": meta["complete"]}


OFFICE = {
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "xlsx",
    "application/vnd.openxmlformats-officedocument.presentationml.presentation": "pptx",
}


def read_file(mime, data):
    if mime.startswith("image/"):
        return read_image(data)
    if mime == "application/pdf":
        return read_pdf(data)
    if mime in OFFICE:
        return result(child(OFFICE[mime], data).decode("utf-8", "replace"), "text", [])
    if mime == "text/plain":
        return result(data.decode("utf-8", "replace"), "text", [])
    raise Unreadable("unsupported type")


# ---------- voice ----------
_voice = None
_quiet = []
_voice_lock = threading.Lock()


def voice_model():
    global _voice, _quiet
    if _voice is None:
        from faster_whisper import WhisperModel

        _voice = WhisperModel(MODEL_DIR, device="cpu", compute_type="int8", cpu_threads=THREADS, local_files_only=True)
        _quiet = currency_sign_tokens(_voice)
    return _voice


def currency_sign_tokens(model):
    """Whisper likes to write "$1,250" when someone only said the number, which would change the currency of an expense.
    Without the signs it writes the word, and only if it was spoken."""
    vocab = model.hf_tokenizer.get_vocab()
    return [i for t, i in vocab.items() if any(sign in model.hf_tokenizer.decode([i]) for sign in "$€£¥₹")]


def transcribe(data):
    from faster_whisper.audio import decode_audio

    try:
        audio = decode_audio(io.BytesIO(data), sampling_rate=16000)
    except Exception as err:
        raise Unreadable("bad audio") from err
    seconds = len(audio) / 16000
    if seconds > MAX_SECONDS:
        raise Unreadable("too long")
    with _voice_lock:
        model = voice_model()
        options = dict(beam_size=5, vad_filter=True, condition_on_previous_text=False, suppress_tokens=[-1, *_quiet])
        segments, info = model.transcribe(audio, **options)
        language = info.language
        if language == "hi" and HINDI_AS_URDU:
            language = "ur"
            segments, info = model.transcribe(audio, language="ur", **options)
        segments = list(segments)
    total = sum(s.end - s.start for s in segments) or 1
    quality = sum(math.exp(s.avg_logprob) * (s.end - s.start) for s in segments) / total if segments else 0.0
    return {"text": " ".join(s.text.strip() for s in segments).strip(), "language": language, "seconds": round(seconds, 1), "quality": round(quality, 4)}


# ---------- http ----------
class Handler(BaseHTTPRequestHandler):
    timeout = 30

    def log_message(self, *args):
        pass

    def send(self, status, body):
        out = json.dumps(body).encode()
        self.send_response(status)
        self.send_header("content-type", "application/json")
        self.send_header("content-length", str(len(out)))
        self.end_headers()
        self.wfile.write(out)

    def do_GET(self):
        ok = self.path == "/health"
        self.send(200 if ok else 404, {"status": "ok" if ok else "not_found"})

    def do_POST(self):
        size = int(self.headers.get("content-length") or 0)
        if not 0 < size <= MAX_BYTES:
            return self.send(413, {"error": "size"})
        data = self.rfile.read(size)
        started = time.time()
        try:
            if self.path == "/read":
                body = read_file((self.headers.get("content-type") or "").split(";")[0].strip(), data)
            elif self.path == "/transcribe":
                body = transcribe(data)
            else:
                return self.send(404, {"error": "not_found"})
        except Unreadable as err:
            return self.send(422, {"error": str(err)})
        except Exception:
            log.exception("%s failed", self.path)
            return self.send(500, {"error": "internal"})
        body["ms"] = int((time.time() - started) * 1000)
        # Never log what a file or voice note says.
        log.info("%s %d bytes %d ms quality=%s", self.path, size, body["ms"], body["quality"])
        self.send(200, body)


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
    logging.getLogger("faster_whisper").setLevel(logging.WARNING)
    ocr_engine()
    if os.path.exists(os.path.join(MODEL_DIR, ".revision")):
        voice_model()
    log.info("reader listening on %d", PORT)
    ThreadingHTTPServer(("", PORT), Handler).serve_forever()
