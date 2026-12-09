# Sklad 1 — LAN device bridge (terminalga masofadan yuz yuklash)

Railway buluti **192.168.x.x** terminalga ulana olmaydi. Bridge — do'konda (Sklad 1 Wi‑Fi/LAN) doimiy yoqilgan kompyuter: har 30 soniyada Railway dan navbatni oladi va Hikvision ga yuklaydi.

## Railway (bir marta)

1. **FaceIdBot** → Variables → `DEVICE_BRIDGE_SECRET` = kuchli kalit (min 24 belgi).
2. Deploy — `main` yoki yangi branch.

`FACE_DEVICE_IP` LAN bo'lishi normal (masalan `192.168.110.135` yoki `.50`).

## Sklad 1 kompyuter (bir marta)

1. [face-id-bot](https://github.com/davlatbekkhasanov-spec/face-id-bot) klonlang yoki `git pull`.
2. `npm install`
3. `.env` (faqat LAN mashinada):

```env
FACE_DEVICE_IP=192.168.110.135
FACE_DEVICE_USER=admin
FACE_DEVICE_PASSWORD=...
DEVICE_BRIDGE_URL=https://faceidbot-production.up.railway.app
DEVICE_BRIDGE_SECRET=<Railway dagi bilan bir xil>
```

4. Ulanish: `node scripts/test-device.mjs`
5. Bridge: `node scripts/lan-device-bridge.mjs`  
   Yoki Task Scheduler / `ISHGA-TUSHIR-bridge.bat` bilan avto-ishga tushirish.

## Admin — Telegram

**Отчёты** → **📤 Terminalga yuklash**  
Navbat: Davrbek (`6510829704`), Asadbek (`2051507685`), Shuxrat (`2053863653`).  
Bridge ishlayotgan bo'lsa, ~30 s ichida terminalda paydo bo'ladi.

## Muammo?

| Belgı | Yechim |
|--------|--------|
| `DEVICE_BRIDGE_SECRET sozlanmagan` | Railway da o'zgaruvchini qo'shing, redeploy |
| `face_not_on_server` | Hodim rasmi Railway `/data` da yo'q — Telegram orqali ro'yxatdan o'tkazing |
| `Ulanish yo'q` | IP/parol, terminal LAN, `test-device.mjs` |

## Alternativa (port forward)

Routerda terminal HTTP (80) ni ochiq IP ga port forward qilsangiz, `FACE_DEVICE_IP` ni tashqi IP qilib Railway da yangilang va bridge kerak bo'lmaydi (xavfsizlik riski — tavsiya etilmaydi).