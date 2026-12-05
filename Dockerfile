# The Next.js app. Build from the repository root: docker build -t reenact-web .
FROM node:22-slim

WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
# The address of the backend is fixed into the build (next.config.ts reads it for the /api proxy).
ARG BACKEND_URL=http://backend:8000
ENV BACKEND_URL=$BACKEND_URL NODE_ENV=production NEXT_TELEMETRY_DISABLED=1
RUN npm run build

EXPOSE 3000
# Bring the account tables up to date (once the app has accounts), then serve.
CMD ["sh", "-c", "npm run auth:migrate --if-present && npm start"]
