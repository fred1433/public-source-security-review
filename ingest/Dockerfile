FROM node:24-alpine
WORKDIR /app
COPY package.json ./
COPY src src
COPY data data
COPY evidence evidence
COPY fixtures fixtures
USER node
EXPOSE 4000
CMD ["node", "src/server.ts"]
