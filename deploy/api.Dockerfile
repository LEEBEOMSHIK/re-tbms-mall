ARG PYTHON_IMAGE=python:3.11.15-slim-bookworm@sha256:d29f48a31a8b408ed19272ca1e7b10ebae13b240a27e862d3d4217c528e2e0c3
FROM ${PYTHON_IMAGE}

ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1 MALL_DATA_DIR=/data
WORKDIR /srv/api
COPY services/api/requirements.txt ./requirements.txt
RUN pip install --no-cache-dir -r requirements.txt && mkdir /data && chown 10001:10001 /data
COPY services/api/app/ ./app/
USER 10001:10001
EXPOSE 8100
HEALTHCHECK --interval=20s --timeout=3s CMD ["python", "-c", "from urllib.request import urlopen; urlopen('http://127.0.0.1:8100/api/v1/health', timeout=2).close()"]
CMD ["python", "-m", "uvicorn", "app.production:application", "--factory", "--host", "0.0.0.0", "--port", "8100", "--workers", "1"]
