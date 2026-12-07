# Reader

Reads files, photos and voice notes with free local tools. See `server.py`.

Slow or unreliable internet? Fetch the packages on your machine first, then build as usual:

    python3.12 -m pip download -d apps/reader/wheels --only-binary=:all: --python-version 3.12 \
      --platform manylinux2014_x86_64 --platform manylinux_2_27_x86_64 --platform manylinux_2_28_x86_64 \
      -r apps/reader/requirements.txt
