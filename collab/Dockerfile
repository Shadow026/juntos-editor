FROM node:22-alpine

WORKDIR /app

COPY package.json package-lock.json* ./
RUN npm install --no-audit --no-fund

COPY . .

EXPOSE 1234

ENV NODE_ENV=development
ENV PORT=1234

CMD ["npm", "start"]
