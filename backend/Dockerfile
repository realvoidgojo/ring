FROM python:3.12-slim
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1
WORKDIR /srv
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt && useradd --create-home ring
ENV TIKTOKEN_CACHE_DIR=/srv/tokenizer-cache
RUN python -c "import tiktoken; tiktoken.get_encoding('cl100k_base')"
COPY app ./app
COPY migrations ./migrations
USER ring
CMD ["python", "-m", "app.start"]
