# Образ для сервера: вход по паролю, распознавание на процессоре.
# Модель (около 900 МБ) в образ не входит: она скачивается в том /data при первом запуске.
FROM python:3.14-slim
ENV PYTHONUTF8=1 PYTHONDONTWRITEBYTECODE=1 PIP_NO_CACHE_DIR=1 PIP_DISABLE_PIP_VERSION_CHECK=1

WORKDIR /app
COPY server/requirements.txt server/requirements-cpu.txt ./
RUN pip install --only-binary=:all: -r requirements.txt -r requirements-cpu.txt

COPY server/skala server/skala
COPY web/dist web/dist
RUN useradd --create-home --uid 1000 skala && mkdir /data && chown skala /data
USER skala

ENV SKALA_HOME=/data SKALA_HOST=0.0.0.0
VOLUME /data
EXPOSE 8765
HEALTHCHECK --start-period=20m CMD ["python", "-c", "import urllib.request as u; u.urlopen('http://127.0.0.1:8765/healthz', timeout=3)"]

WORKDIR /app/server
CMD ["sh", "-c", "python -m skala.setup && exec python -m skala"]
