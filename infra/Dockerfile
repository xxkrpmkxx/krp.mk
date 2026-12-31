FROM node:24-alpine AS web
WORKDIR /src
COPY apps/web/package.json apps/web/package-lock.json ./
RUN npm ci --no-fund --no-audit
COPY apps/web ./
RUN npm run build

FROM python:3.13-slim
COPY --from=ghcr.io/astral-sh/uv:latest /uv /bin/uv
WORKDIR /app
COPY services/api/pyproject.toml services/api/uv.lock ./
RUN uv sync --frozen --no-dev --no-install-project
COPY services/api/krpmk ./krpmk
COPY --from=web /src/dist ./krpmk/web
RUN useradd --create-home krpmk && mkdir /data && chown krpmk /data
USER krpmk
ENV KRPMK_DATA=/data KRPMK_HOST=0.0.0.0 PATH=/app/.venv/bin:$PATH
VOLUME /data
EXPOSE 47808
HEALTHCHECK CMD python -c "import urllib.request as u; u.urlopen('http://127.0.0.1:47808/api/status')"
CMD ["python", "-m", "krpmk"]
