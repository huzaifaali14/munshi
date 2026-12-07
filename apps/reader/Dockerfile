# Build from this folder:  docker build -t munshi-reader apps/reader
# The voice model is not in the image; it is mounted read-only at /models/voice (see download_model.py).
FROM python:3.12-slim
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1 HF_HUB_OFFLINE=1
WORKDIR /app
# On a slow connection, put Linux wheels in apps/reader/wheels first (see README) and nothing is downloaded from PyPI.
COPY requirements.txt wheels* ./wheels/
# RapidOCR pulls in the OpenCV build that needs GUI libraries; the headless one replaces it.
RUN --mount=type=cache,target=/root/.cache/pip \
    if ls wheels/*.whl >/dev/null 2>&1; then src="--no-index --find-links wheels"; else src="--timeout 120 --retries 10"; fi \
 && pip install $src -r wheels/requirements.txt \
 && pip uninstall -y opencv-python opencv-python-headless \
 && pip install $src --no-deps "$(grep opencv wheels/requirements.txt)" \
 && rm -rf wheels
COPY server.py parse.py download_model.py ./
# Fetches the OCR models into the image, so the running container needs no internet.
RUN python -c "import server; server.ocr_engine()"
RUN useradd --uid 10001 --no-create-home reader
USER 10001
EXPOSE 4020
CMD ["python", "server.py"]
