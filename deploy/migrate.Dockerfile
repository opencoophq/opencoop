FROM node:24-alpine@sha256:0b019592717d952c939500c73f855a8441f7b6d0b9ad4b4cdcaf086c7de477c4
WORKDIR /app
COPY packages/database/prisma ./prisma
COPY packages/database/package.json ./
RUN npm install prisma@6 @prisma/client@6
RUN addgroup -S app && adduser -S app -G app && chown -R app:app /app
USER app
CMD ["npx", "prisma", "migrate", "deploy"]
