FROM debian:bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends libreoffice-writer libreoffice-impress python3 python3-olefile && rm -rf /var/lib/apt/lists/*
ENV HOME=/tmp
COPY convert.py /convert.py
USER 10001:10001
ENTRYPOINT ["timeout","45s","python3","/convert.py"]
