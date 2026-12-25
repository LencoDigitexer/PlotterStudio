# Contributing to BambuPlot Studio

Спасибо за интерес к развитию **BambuPlot Studio**! Любые улучшения — от новых профилей ЧПУ-плоттеров и шрифтов до оптимизации векторизации — приветствуются.

## Локальная разработка

Требования: **Node.js 20+** (рекомендуется **22 LTS**).

```bash
git clone https://github.com/<your-username>/bambuplot-studio.git
cd bambuplot-studio
npm install --legacy-peer-deps
npm run dev
```

Приложение запустится на `http://localhost:3000` вместе с локальным FTPS/MQTT-сервером для прямой отправки `.gcode` на Bambu Lab A1.

## Проверка перед Pull Request

```bash
npm run lint         # проверка типов TypeScript (tsc --noEmit)
npm run build:pages  # сборка статического бандла для GitHub Pages
```

## Как добавить новый профиль принтера или плоттера

Все встроенные профили находятся в [`src/core/printers.ts`](src/core/printers.ts). Вы также можете экспортировать собственный JSON-профиль прямо из интерфейса (**Подготовка → JSON → Экспорт JSON**) и приложить его в PR.

## Правила кода

- Строгая типизация TypeScript, без `any` в новом коде.
- Никогда не сохраняйте `Access Code` в `localStorage` и не выводите его в логи.
- Не добавляйте команды нагрева (`M104/M109/M140/M190`) в генераторы траекторий плоттера.
- Делайте PR небольшими и сфокусированными на одной задаче.
