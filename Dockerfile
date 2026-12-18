# Stage 1: Build Frontend Assets
FROM node:22-alpine AS builder
WORKDIR /app

COPY package.json ./
COPY bun.lock* package-lock.json* ./
RUN npm install

COPY . .
RUN npm run build

# Stage 2: Production Cloud Run Container
FROM node:22-alpine AS runner
WORKDIR /app

ENV NODE_ENV=production
ENV PORT=8080

COPY package.json ./
COPY package-lock.json* ./
RUN npm install --omit=dev && npm install --no-save tsx

# Copy built frontend dist and backend runtime modules
COPY --from=builder /app/dist ./dist
COPY --from=builder /app/server.ts ./server.ts
COPY --from=builder /app/src/lib ./src/lib
COPY --from=builder /app/tsconfig.json ./tsconfig.json
COPY --from=builder /app/firebase-applet-config.json ./firebase-applet-config.json

EXPOSE 8080

USER node
CMD ["npx", "--no-install", "tsx", "server.ts"]
