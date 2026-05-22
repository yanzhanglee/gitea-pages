FROM node:24-alpine

RUN apk add --no-cache git openssh-client

WORKDIR /app

COPY package.json package-lock.json* ./
RUN if [ -f package-lock.json ]; then npm ci --omit=dev; else npm install --omit=dev; fi

COPY src ./src
COPY config.example.json README.md ./

ENV NODE_ENV=production
ENV PAGES_CONFIG=/config/config.json

EXPOSE 8080

CMD ["node", "src/main.js"]
