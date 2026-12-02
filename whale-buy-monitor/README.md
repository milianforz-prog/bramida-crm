# Whale Monitor (OKX)

Монитор крупных сделок (киты buy/sell), нескольких пар сразу и ваших SWAP-позиций OKX. Пуши на iPhone через **ntfy**.

## Возможности

- watchlist до 12 пар (spot `BTC-USDT` или swap `PIEVERSE-USDT-SWAP`);
- кит = notional ≥ порога; кластер buy **и** sell за окно секунд;
- read-only позиции/ордера OKX;
- фоновый серверный вотчер + пуш в ntfy;
- PWA (добавить на экран Домой в Safari).

## Пуш на iPhone

1. App Store → установить **ntfy**.
2. Subscribe to topic (придумайте уникальное имя).
3. В приложении введите тот же topic и нажмите **Сохранить** / **Тест пуш**.  
   Либо задайте секрет `NTFY_TOPIC` в Cursor Secrets.

Safari: «Поделиться» → «На экран Домой», затем **Разрешить iOS** для системных уведомлений, когда приложение открыто.

## Запуск локально

```bash
npm start
```

Откройте `http://127.0.0.1:8765`.

Секреты (только сервер): `OKX_API_KEY`, `OKX_SECRET_KEY`, `OKX_PASSPHRASE`, опционально `NTFY_TOPIC`.
