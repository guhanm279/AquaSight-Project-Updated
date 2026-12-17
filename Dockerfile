FROM node:24.24.0-bookworm-slim

WORKDIR /app

RUN apt-get update \
    && apt-get install -y --no-install-recommends libgomp1 python3 python3-venv \
    && rm -rf /var/lib/apt/lists/*

RUN python3 -m venv /opt/venv
ENV PATH="/opt/venv/bin:${PATH}" \
    AQUASIGHT_PYTHON="/opt/venv/bin/python" \
    PYTHONUNBUFFERED=1 \
    TF_NUM_INTRAOP_THREADS=1 \
    TF_NUM_INTEROP_THREADS=1 \
    OMP_NUM_THREADS=1

COPY requirements-model.txt ./
RUN pip install --no-cache-dir -r requirements-model.txt

COPY package.json package-lock.json ./
RUN npm ci

COPY --chown=node:node . .
RUN npm run build

ENV NODE_ENV=production
EXPOSE 3000
USER node

CMD ["npm", "start"]
