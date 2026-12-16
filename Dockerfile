FROM python:3.11-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PORT=8501

WORKDIR /app

RUN apt-get update \
    && apt-get install -y --no-install-recommends libgl1 libglib2.0-0 libgomp1 \
    && rm -rf /var/lib/apt/lists/*

COPY requirements-deploy.txt requirements.txt ./
RUN pip install --no-cache-dir -r requirements-deploy.txt

COPY . .
RUN test -s ai_model/model/aquasight_flood_model.keras \
    && mkdir -p database static/uploaded_photos static/generated_complaints \
    && useradd --create-home --uid 10001 aquasight \
    && chown -R aquasight:aquasight database static

USER aquasight
EXPOSE 8501
VOLUME ["/app/database", "/app/static/uploaded_photos", "/app/static/generated_complaints"]

CMD ["sh", "-c", "streamlit run app/main.py --server.address=0.0.0.0 --server.port=${PORT}"]
