# The Gee service. Build from this folder:
#   docker build -t gee-service .
#   docker run -p 8787:8787 -v gee-data:/data --env-file .env gee-service
FROM python:3.12-slim

WORKDIR /app
COPY pyproject.toml README.md ./
COPY koolgee_service ./koolgee_service
RUN pip install --no-cache-dir ".[postgres]"

# Your settings; copy gee.config.example.toml to gee.config.toml first.
COPY gee.config.toml /app/gee.config.toml

# The SQLite database lives on a volume, so it outlives the container.
ENV GEE_CONFIG=/app/gee.config.toml \
    DATABASE_URL=sqlite:////data/gee.db
VOLUME /data
EXPOSE 8787

# One worker: the per-user "replies at once" count and the sign-in throttle are in memory.
# Behind a reverse proxy, set `proxies_in_front` in gee.config.toml so callers' addresses are right.
CMD ["uvicorn", "koolgee_service.app:app", "--host", "0.0.0.0", "--port", "8787", "--no-proxy-headers"]
