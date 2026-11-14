# Подготовка к reverse proxy и CDN

TaskFlow уже выставляет ETag/Last-Modified и разумные Cache-Control для статических ресурсов. CDN как внешний сервис не активирован, потому что для него нужны учётная запись провайдера, домен, DNS и production deployment.

Пример фрагмента Nginx перед Node.js (адаптировать домен и TLS-сертификаты):

```nginx
server {
    listen 443 ssl http2;
    server_name taskflow.example.com;

    # Здесь должны быть ssl_certificate и ssl_certificate_key.

    location /api/ {
        proxy_pass http://127.0.0.1:3000;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-Proto https;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Real-IP $remote_addr;
        add_header Cache-Control "private, no-store" always;
    }

    location ~* \.(js|css|webmanifest)$ {
        proxy_pass http://127.0.0.1:3000;
        add_header Cache-Control "public, max-age=3600, must-revalidate";
    }

    location / {
        proxy_pass http://127.0.0.1:3000;
        add_header Cache-Control "no-cache, must-revalidate";
    }
}
```

Для CDN нужно кэшировать только `/`, `/app.js`, `/styles.css`, `/manifest.webmanifest` и статические изображения/шрифты, если они появятся. Никогда не кэшировать `/api/*`, auth cookies, персональные данные и ответы с `Set-Cookie`. При каждом релизе увеличивать `CACHE_NAME` в Service Worker и очищать старую версию.
