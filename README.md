<div align="center">

# RuStore APK Downloader

**Поиск приложений RuStore по названию или package name и получение прямых оригинальных ссылок на APK.**

[![Release](https://img.shields.io/github/v/release/Basil-AS/rustore-downloader?style=for-the-badge)](https://github.com/Basil-AS/rustore-downloader/releases/latest)
[![Cloudflare Workers](https://img.shields.io/badge/Deploy-Cloudflare_Workers-F38020?style=for-the-badge&logo=cloudflare&logoColor=white)](https://dash.cloudflare.com/)
[![MIT License](https://img.shields.io/badge/License-MIT-green?style=for-the-badge)](./LICENSE)
[![Verify web app](https://github.com/Basil-AS/rustore-downloader/actions/workflows/verify.yml/badge.svg)](https://github.com/Basil-AS/rustore-downloader/actions/workflows/verify.yml)
[![Browser & CLI](https://github.com/Basil-AS/rustore-downloader/actions/workflows/ui-smoke.yml/badge.svg)](https://github.com/Basil-AS/rustore-downloader/actions/workflows/ui-smoke.yml)

</div>

## Возможности

- поиск по названию приложения и package name;
- автодополнение через публичный веб-API RuStore;
- карточка приложения, версия, размер, Android SDK, описание, скриншоты, история версий и отзывы;
- получение APK или Split APK через актуальный `v2/download-link` с fallback на v1;
- актуальный `ruStoreVerCode`, резервное значение `110802`;
- кэширование, отмена устаревших запросов, retry и timeout;
- Cloudflare Pages Function `/api/*` без отдельного сервера;
- альтернативные транспорты: Vercel, собственный Cloudflare Worker и CorsProxy с API key.

## Почему чистого GitHub Pages недостаточно

RuStore требует нестандартный заголовок `ruStoreVerCode` для запросов к `backapi.rustore.ru`. Браузер с полностью статического GitHub Pages упирается в CORS, поэтому полный поиск карточек и получение APK требуют server-side/edge транспорта.

Ранее проект использовал анонимный `corsproxy.io`, но этот вариант больше не является рабочей схемой без API key. Проверенный публичный demo Worker также нельзя использовать как production-прокси.

## Рекомендуемый вариант — Cloudflare Pages

В репозитории уже находится Pages Function [`functions/api/[[path]].js`](./functions/api/[[path]].js). Она принимает только разрешённые RuStore API endpoints и проксирует их на `backapi.rustore.ru`.

После размещения на домене `*.pages.dev` frontend автоматически переключается на same-origin `/api`, поэтому CORS больше не нужен.

### Деплой из GitHub

1. Откройте Cloudflare Dashboard → **Workers & Pages**.
2. Нажмите **Create application** → **Pages** → **Import an existing Git repository**.
3. Подключите GitHub и выберите `Basil-AS/rustore-downloader`.
4. Укажите:

```text
Production branch: main
Build command: exit 0
Build output directory: .
```

5. Нажмите **Save and Deploy**.

Cloudflare выдаст адрес вида:

```text
https://rustore-downloader.pages.dev
```

Имя может отличаться, если такой Pages project name уже занят.

После этого каждый push в `main` автоматически создаёт новый production deployment, а остальные ветки могут получать preview deployments.

### Как работает Cloudflare-вариант

```text
Browser
   ↓
https://PROJECT.pages.dev/api/applicationData/...
   ↓
Cloudflare Pages Function
   ↓  ruStoreVerCode
https://backapi.rustore.ru/applicationData/...
   ↓
JSON с временной ссылкой RuStore
   ↓
APK скачивается напрямую с CDN RuStore
```

Сам APK через Cloudflare Function не проксируется.

## Альтернатива — Vercel

Файл [`vercel.json`](./vercel.json) оставлен как дополнительный вариант. На `*.vercel.app` приложение также автоматически использует same-origin `/api`.

## Отдельный Cloudflare Worker

Для использования GitHub Pages как frontend можно развернуть готовый ограниченный proxy из [`worker/worker.js`](./worker/worker.js):

```bash
cd worker
npx wrangler deploy
```

После деплоя укажите URL Worker в браузере:

```js
localStorage.setItem(
  "rustoreProxyUrl",
  "https://YOUR-WORKER.workers.dev/?url={url}"
);
location.reload();
```

Сбросить настройку:

```js
localStorage.removeItem("rustoreProxyUrl");
location.reload();
```

## CorsProxy с собственным API key

Поддерживается как дополнительный вариант:

```js
localStorage.setItem("rustoreCorsProxyKey", "YOUR_API_KEY");
location.reload();
```

Сброс:

```js
localStorage.removeItem("rustoreCorsProxyKey");
location.reload();
```

## GitHub Pages

`https://basil-as.github.io/rustore-downloader/` остаётся статическим frontend/demo. Без настроенного Worker или CorsProxy key он явно покажет, что API-транспорт отсутствует.

Для полностью рабочего публичного экземпляра используйте Cloudflare Pages.

## Локальный запуск

Для проверки только интерфейса:

```bash
python -m http.server 8080
```

Для локальной проверки Pages Function используйте Wrangler/Cloudflare Pages development environment либо задайте отдельный `rustoreProxyUrl`.

## Ограничения

- используется внутренний, официально не документированный API пользовательского клиента RuStore;
- RuStore может менять endpoints, обязательные заголовки и payload без предупреждения;
- обычно download endpoint выдаёт последнюю опубликованную версию;
- временные CDN-ссылки могут истечь;
- проект не связан с VK или RuStore.

## Лицензия

Код распространяется по [MIT License](./LICENSE). Сведения о происхождении и атрибуция находятся в [NOTICE](./NOTICE).

## Происхождение

Проект основан на интерфейсе [`kolya00736/rustore-downloader`](https://github.com/kolya00736/rustore-downloader). Текущая реализация существенно переработана: обновлён RuStore API transport, добавлены поиск по package name, Split APK, Cloudflare Pages/Worker transport, Vercel fallback, оптимизация запросов и новый интерфейс.


## Batch APK downloads (CLI)

The standalone [Python downloader](scripts/rustore-download.py) requires Python 3.9+ and curl. No pip dependencies are needed.

```sh
curl -fL https://raw.githubusercontent.com/Basil-AS/rustore-downloader/main/scripts/rustore-download.py -o rustore-download.py
python3 rustore-download.py --help
python3 rustore-download.py --file packages.txt
```

Supply package IDs as positional arguments, in a text file (`--file`), via standard input, or paste them interactively when running without arguments. Text lists support whitespace, commas, semicolons and `#` comments. Duplicate IDs are removed.

```sh
cat packages.txt | python3 rustore-download.py
python3 rustore-download.py --failed
python3 rustore-download.py --file packages.txt --output ./apk
```

Downloads are saved under the current working directory by default, grouped by package and version. The CLI downloads all returned APK parts, checks file size and ZIP integrity, resumes compatible partial transfers, retries transient failures with backoff and refreshes expired CDN links. Failed and pending packages are recorded in `failed.txt`. ZIP integrity checks do not verify APK signing certificates. Use `--api` to select an alternative HTTPS API base URL.


## Связанный проект

[Google Play Downloader](https://basil-as.github.io/google-play-downloader/) — поиск и получение оригинальных APK/APKS из Google Play.


[AppGallery Downloader](https://basil-as.github.io/appgallery-downloader/) — загрузчик Android APK из Huawei AppGallery.

## Downloader family parity

The three repositories share `js/family.js`, `tests/family.test.mjs` and `scripts/check-family.mjs`. Keep them byte-identical; coordinate changes in all three PRs. Run `npm run check:family` with sibling checkouts or `npm run check:family -- --remote` after all PRs merge. RuStore main is the canonical shared source. Store-specific APIs and existing deployments remain independent. [Target API contract and rollout](https://github.com/Basil-AS/appgallery-downloader/blob/master/docs/store-family.md).


## Downloader Family 2.2 — API, отказоустойчивость и пакетная загрузка

В веб-интерфейсе нажмите **API и скрипты**:
- **API** — актуальные маршруты (`/api/health`, `/api/applicationData/apps`, `/api/applicationData/overallInfo/{package}`, `/api/applicationData/v2/download-link`, `/api/applicationData/download-link`, `/api/v1/apks-part`) и примеры `curl`.
- **Пакетная загрузка** — автономный скрипт [download_rustore.mjs](https://basil-as.github.io/rustore-downloader/download_rustore.mjs) (`download.mjs` сохранён как совместимый алиас).
- **Транспорт и резерв** — выбор режима отказоустойчивости (`auto` — direct-first + Worker failover, `worker`, `fallback`, `direct`), добавление резервных Cloudflare Worker-зеркал (также через `?worker=https://mirror.example.workers.dev`), живая диагностика узлов и сброс Circuit Breaker.

В окне загрузки главная кнопка сразу сохраняет единый финальный файл `<package>-<versionName>-<versionCode>-rustore.apk` или `.apks`, а в раскрываемом меню **«Сырые ссылки и данные магазина»** доступны отдельные файлы CDN RuStore, страница в RuStore и JSON-метаданные.

Требуется только Node.js 22+ (Windows, macOS, Linux). `zip`, `unzip`, Git Bash, WSL и npm-пакеты не нужны. APK проверяются потоково (ZIP/ZIP64, CRC32 и AndroidManifest.xml); APKS собирается средствами Node.js без изменения исходных байтов.

```bash
node download_rustore.mjs com.vkontakte.android
node download_rustore.mjs --file packages.txt
node download_rustore.mjs --failed
node download_rustore.mjs search "ВКонтакте"
node download_rustore.mjs details com.vkontakte.android
node download_rustore.mjs resolve com.vkontakte.android
node download_rustore.mjs health
node download_rustore.mjs com.vkontakte.android --transport auto --fallback-worker https://mirror.example.workers.dev
node download_rustore.mjs --help
```

| Параметр CLI | Назначение |
| --- | --- |
| `--transport MODE` | `auto` (direct-first + Worker failover), `direct` (только напрямую), `worker` (только Worker + зеркала), `fallback` (зеркала первыми) |
| `--worker URL` | Переопределить основной Worker origin (HTTPS или `localhost`) |
| `--fallback-worker URL` | Резервные Worker-зеркала (повторяемый или через запятую; также `APK_FAMILY_FALLBACK_WORKERS`) |
| `--output, -o DIR` | Каталог сохранения (по умолчанию текущий) |
| `--keep-files` | Сохранить отдельные APK и `delivery.json` в каталоге `.parts` |
| `health` | Диагностика доступности и задержки основного и резервных узлов в JSON |

Сборка standalone CLI: `node scripts/build-cli.mjs`, контроль актуальности: `node scripts/build-cli.mjs --check`. Общие модули синхронизируются побайтово через `npm run check:family -- --remote`.
