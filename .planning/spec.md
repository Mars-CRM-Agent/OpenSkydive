# SPEC — OpenSkydive (fork) STT/TTS через HTTP API

Статус: черновик, создан исполнителем по поручению владельца 2027-01-01
(TASK-ID `2027-01-01-openskydive-foundation`, lplan «выполняй»).
Согласование владельцем точной редакции/SHA — **не получено**; до него реализация
в этом репозитории не начинается (SDD §1.4).

Проект внешний (форк `Mars-CRM-Agent/OpenSkydive`), конституция не пишется.
База: оригинал, HEAD `524f1dd99375ddb1eda350630451620893ae2fa9` (v0.1.84).
Форк: `johnnykor82/OpenSkydive`, клон: `~/AgentWorkspace/projects/openskydive`.

## 1. Цель и границы

Цель: голос OpenSkydive (распознавание речи и синтез) работает через **наши модели на
Mac Studio по HTTP**, а не через облако Mars Voice и не через sherpa-onnx внутри приложения.
STT = GigaAM v4, TTS = VoxCPM2.

Топология:
- **Mac Studio** — resident HTTP-фронт `~/AgentWorkspace/projects/voice-api` (порт 8790),
  держит обе модели в памяти. Это отдельный проект, не этот репозиторий.
- **JKMac** — только приложение OpenSkydive + MCP-сервис. Моделей здесь нет.

Границы (вне объёма):
- переписывание `src/voice/worker.js` и каталога sherpa-onnx моделей;
- изменение Swift-кода приложения (`app/Sources/OpenSkydive/**`);
- account/Mars Voice путь (остаётся как есть, HTTP-провайдер к нему не привязан);
- gateway/LiteLLM/`~/.hermes/config.yaml`.

## 2. Акторы

| Актор | Роль |
|---|---|
| Приложение OpenSkydive (JKMac) | шлёт аудио на WS, играет PCM |
| Node-сервис OpenSkydive (`src/**`) | адаптеры STT/TTS, конфиг |
| voice-api (Mac Studio, :8790) | resident STT/TTS за HTTP |
| Владелец | принимает редакции и результат |

## 3. Функциональные требования

### STT

- **REQ-STT-001.** `src/voice/routes.js` `voiceUpgrade()` получает ветку для HTTP-бэкенда:
  при выборе HTTP-модели открывается не `voice.open(id)` (sherpa worker), а HTTP-адаптер.
  Контракт адаптера тот же: `{feed(Float32Array 16 kHz mono), done(), close()}` +
  колбэк `onResult({text, is_final, …})` (recon: routes.js:90-98).
- **REQ-STT-002.** Адаптер конвертирует Float32 16 kHz → PCM16 LE и отправляет на
  `OPENSKYDIVE_STT_URL`; получает `{"text": …}` и отдаёт в тот же `{text, is_final}` контракт.
- **REQ-STT-003.** HTTP-модель должна быть видна приложению: появиться в `GET /voice/models`
  (иначе UI Settings > Voice её не покажет), при этом её `install()` НЕ требует
  sherpa-runtime и НЕ скачивает архив (recon: models.js:99,113,121-134).
- **REQ-STT-004.** Partials: GigaAM — offline-модель, приёмлем путь whisper/sense-voice
  (`…` как partial, `is_final` на фразу). Полноценный стриминг partials — вне объёма
  этого этапа; фиксируется как ограничение, не как дефект.

### TTS

- **REQ-TTS-001.** `src/agent/tts.js` `speak()` получает ветку HTTP-провайдера: если
  `cfg.agent.ttsUrl` / `OPENSKYDIVE_TTS_URL` задан — POST `{text, voice, lang}` на этот URL,
  иначе текущее поведение (account / BYOK Gemini) не меняется.
- **REQ-TTS-002.** Полученный PCM16 LE mono прогоняется через существующий
  `voiceOut.hearRun(..., mimeType:"audio/pcm;rate=<R>")` / `voiceOut.fill(...)`.
  Очередь, `supersede`, cooldown, MAX_CHARS и unvoiced-путь переиспользуются без изменений.
- **REQ-TTS-003.** Sample rate берётся из ответа voice-api (заголовок `X-Sample-Rate`),
  не константа 24000: playback в `SpeechOutput.swift` принимает любой rate
  (recon: SpeechOutput.swift:47-64,138-143). Swift не меняем.
- **REQ-TTS-004.** HTTP-провайдер снимает требование account-токена: без account-токена TTS
  должен работать (сегодня без токена — тишина, recon: tts.js:122-124,238-244).
  (Пометка исполнителя: в первой редакции сюда попали посторонние иероглифы — исправлено.)
- **REQ-TTS-005.** `synth()`/`preview()` (разовый синтез, Settings) идут тем же HTTP-путём.

### Конфигурация

- **REQ-CFG-001.** `loadConfig()` (`src/agent/../config.js:109-132`) получает два поля по
  образцу `account`: `sttUrl: env.OPENSKYDIVE_STT_URL || fromFile.agent?.sttUrl`,
  `ttsUrl: env.OPENSKYDIVE_TTS_URL || fromFile.agent?.ttsUrl`.
  Сейчас обоих env нет (grep по src+app: 0 совпадений).
- **REQ-CFG-002.** Секреты в эти поля не вносятся; значения — URL.

## 4. Критерии приёмки

- **AC-001.** STT: время до `is_final` на фразу **< 2 с** (замер на прогретом
  resident-фронте, не холодный старт).
- **AC-002.** TTS: время до первого аудио **< 3 с** (прогретый фронт).
- **AC-003.** MCP: `observe` и `act` работают (`http://127.0.0.1:18790/mcp`,
  инструменты `observe`/`act`); account для этого не нужен.
- **AC-004.** Без `OPENSKYDIVE_STT_URL`/`OPENSKYDIVE_TTS_URL` поведение оригинала
  не меняется (регресс: sherpa-путь и account/BYOK-путь целы).
- **AC-005.** Доказательства (логи, замеры, PCM/wav) — в `docs/verification/` проекта.

## 5. Ограничения

- **CON-001.** Вход STT в приложении — Float32 16 kHz mono (не PCM16);
  wire-формат voice-api — PCM16 LE 16 kHz. Конвертация — на стороне адаптера.
- **CON-002.** Resident-фронт на Studio обязателен: GigaAM/VoxCPM2 умеют только
  pipe/CLI, без warm-сервера латентность первого запроса = загрузка модели
  (TTS ~3.2 ГБ).
- **CON-003.** Модель voice-api держится в памяти, idle-выгрузки отключены
  (иначе AC-001/AC-002 невыполнимы на первом запросе после паузы).
- **CON-004.** Коммит в этот клон — только после независимого ревью (поручение 2027-01-01).

## 6. Открытые вопросы

- **Q-001.** Как именно HTTP-модель попадает в каталог: новая запись в `catalog.js`
  с `engine:"http"` (правка `list()`/`ready()` в models.js) или отдельный
  `custom.json`? Требует решения владельца / plan-этапа.
- **Q-002.** Выбор STT живёт в UserDefaults приложения (`local:<id>`), не в config.json —
  нужен ли отдельный префикс (напр. `http:`) или переиспользуем `local:`.
- **Q-003.** Идентичность голоса TTS: voice-api отдаёт один константный голос
  (CON-004 плагина VoxCPM2); поле `voice` в запросе игнорируется. приемлемо ли это
  для `voiceconf.js` CATALOG на этом этапе.