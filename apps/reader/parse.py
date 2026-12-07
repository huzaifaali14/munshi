"""Child process: parses one untrusted file from stdin, prints the text. Limits are set before any parser is loaded."""
import io, json, resource, sys, zipfile

kind = sys.argv[1]
resource.setrlimit(resource.RLIMIT_CPU, (30, 30))
if sys.platform == "linux":
    resource.setrlimit(resource.RLIMIT_AS, (2 << 30, 2 << 30))
    resource.setrlimit(resource.RLIMIT_NPROC, (256, 256))
data = sys.stdin.buffer.read()
MAX_TEXT, MAX_PAGES, MAX_OCR_PAGES, MAX_UNZIPPED = 60_000, 60, 8, 100 << 20


def pdf():
    import pypdfium2 as pdfium

    doc = pdfium.PdfDocument(data)
    texts, images, left = [], [], 0
    for i in range(min(len(doc), MAX_PAGES)):
        page = doc[i]
        text = page.get_textpage().get_text_bounded().replace("\r\n", "\n").strip()
        # A few stray characters on a page are usually a stamp over a scan.
        if len(text) >= 40:
            texts.append(text)
        elif len(images) < MAX_OCR_PAGES:
            scale = min(2.5, 2200 / max(page.get_size()))
            buf = io.BytesIO()
            page.render(scale=scale).to_pil().convert("RGB").save(buf, "JPEG", quality=90)
            images.append(buf.getvalue())
        else:
            left += 1
    head = {"text": "\n\n".join(texts)[:MAX_TEXT], "images": [len(i) for i in images], "complete": left == 0 and len(doc) <= MAX_PAGES}
    sys.stdout.buffer.write(json.dumps(head).encode() + b"\n" + b"".join(images))


def office():
    with zipfile.ZipFile(io.BytesIO(data)) as z:
        if sum(f.file_size for f in z.infolist()) > MAX_UNZIPPED:
            sys.exit(3)
    from markitdown import MarkItDown, StreamInfo

    text = MarkItDown(enable_plugins=False).convert_stream(io.BytesIO(data), stream_info=StreamInfo(extension=f".{kind}")).text_content
    sys.stdout.buffer.write(text[:MAX_TEXT].encode())


pdf() if kind == "pdf" else office()
