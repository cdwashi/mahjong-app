FROM node:20-alpine AS builder

WORKDIR /app

COPY package*.json ./
RUN npm ci

COPY . .

ARG NEXT_PUBLIC_BASE_PATH=/mahjong
ENV NEXT_PUBLIC_BASE_PATH=${NEXT_PUBLIC_BASE_PATH}

RUN npm run build

FROM nginx:1.27-alpine

ARG NEXT_PUBLIC_BASE_PATH=/mahjong

COPY nginx.conf /etc/nginx/conf.d/default.conf
RUN sed -i "s|__APP_BASE_PATH__|${NEXT_PUBLIC_BASE_PATH}|g" /etc/nginx/conf.d/default.conf

COPY --from=builder /app/out /tmp/out
RUN mkdir -p "/usr/share/nginx/html${NEXT_PUBLIC_BASE_PATH}" \
  && cp -a /tmp/out/. "/usr/share/nginx/html${NEXT_PUBLIC_BASE_PATH}/" \
  && rm -rf /tmp/out

EXPOSE 80

CMD ["nginx", "-g", "daemon off;"]
