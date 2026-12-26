# Unity Utilities for VS Code

Расширение VS Code, которое добавляет к C# то, что знает о проекте Rider: Unity-контекст.
Автор: **mariachodev**. Проект не связан с JetBrains.
Разбор функционала Rider и дорожная карта: [docs/RESEARCH.md](docs/RESEARCH.md).

## Установка

**Полная инструкция для RSCode и VS Code, с проверкой и решением проблем: [INSTALL.md](INSTALL.md).** Нужны три части: это расширение, C#-сервер и пакет Unity.

VS Code 1.90 или новее; для сборки расширения нужны Node.js и npm.

### Расширение VS Code

VS Code не устанавливает расширения непосредственно по Git URL. Соберите VSIX из репозитория:

```bash
git clone https://github.com/AlexMariacho/unity-utilities-for-vs-code.git
cd unity-utilities-for-vs-code
npm ci
npm run compile
npx --yes @vscode/vsce package
code --install-extension unity-utilities-for-vs-code-0.5.0.vsix
```

Вместо последней команды можно выбрать **Extensions: Install from VSIX...** в палитре команд и указать созданный файл. При обновлении повторите сборку из новой версии репозитория и установку VSIX. Расширение не опубликовано в Marketplace; установка из VSIX не обеспечивает автоматическое обновление.

### C#-сервер

Переход к определению, ошибки и счётчики использований даёт отдельное расширение: `ms-dotnettools.csharp` в VS Code, `muhammad-sammy.csharp` в RSCode и других форках. Если его нет, плагин предложит установку (команда `Unity: Install C# Language Server`).

### Пакет Unity

В Unity 2021.3 или новее откройте **Window → Package Manager → + → Add package from git URL...** и укажите:

```text
https://github.com/AlexMariacho/unity-utilities-for-vs-code.git?path=/unity-package
```

Для установки конкретной версии добавьте `#<tag-or-commit>` в конце URL. Для Git-зависимости Unity должен быть доступен Git. Если ранее был установлен пакет `com.babushkin.vscode-bridge` или `com.mariachodev.vscode-bridge`, сначала удалите его: одновременная установка старого и нового пакетов запускает два моста. Затем откройте Unity-проект в VS Code.

## Возможности

- **Авто-`using`.** Набрали `private PlayerController _player` — `using` добавится сам, если тип с таким именем есть ровно в одном пространстве имён. Работает и при вставке кода.
  Если вариантов несколько — `Ctrl+.` предложит каждый; `Unity: Import All Missing Types` исправляет весь файл. Удалённый вами `using` повторно не добавляется. Настройка `unityForVSCode.autoImport.enabled`.
- **Новые классы видны сразу.** Созданный скрипт попадает в индекс и в `.csproj` своей сборки (по `.asmdef` / `.asmref` / папкам `Editor` и `Plugins`), не дожидаясь, пока Unity перегенерирует проекты. Настройка `unityForVSCode.projectSync.enabled`.
- **Find in Files** (`Ctrl+Shift+F`). Окно в духе Rider: маска файлов, `Cc` / `W` / `.*`, область Solution / Project / Directory / Scope, превью. `Enter` открывает место и закрывает окно (если не нажат Pin), `Ctrl+Enter` переносит результаты в нижнюю панель **Find**. Стандартный поиск вернётся, если выключить `unityForVSCode.findInFiles.enabled`.
  Сцены и префабы ищутся, только если они указаны в маске.
- **Использования.** Над классами, методами и свойствами — «N usages»; клик или `Shift+F12` открывает компактный список: файл, строка, код — без окна с превью. Единственное использование открывается сразу, булавка переносит список в панель **Find**.
  Заменяет CodeLens ссылок расширения C#. Чтобы вернуть его, выключите `unityForVSCode.references.enabled` и включите `dotnet.codeLens.enableReferencesCodeLens`.
- **Зависимости C# файлов.** Включите `unityForVSCode.folderDependencies.enabled` и в контекстном меню папки Explorer выберите `Unity: Show C# Folder Dependencies`. Диаграмма показывает связи от файла использования к файлу объявления класса, интерфейса, структуры или enum внутри выбранной папки и её подпапок. Анализ выполняется по запросу через document symbols и references C# language server, без отдельного индекса; полнота зависит от загруженного проекта и провайдера. Построение можно отменить между запросами.
- **New Unity File.** В контекстном меню папки или файла в Explorer выберите `New Unity File` → `MonoBehaviour`, `ScriptableObject` или `EditorWindow` и введите имя класса. Скрипт создаётся рядом с выбранным элементом и открывается в редакторе; существующие файлы не перезаписываются. Код `EditorWindow` ограничен директивой `UNITY_EDITOR`. Настройка `unityForVSCode.defaultNamespace` задаёт пространство имён создаваемых файлов; пустое значение (по умолчанию) не добавляет `namespace`.
- **Event-функции Unity.** Внутри класса-наследника `MonoBehaviour` / `ScriptableObject` / `Editor` / `EditorWindow` / `AssetPostprocessor`
  (в том числе через цепочку `MyBase : NetworkBehaviour : MonoBehaviour`) автодополнение предлагает `Update`, `OnTriggerEnter(Collider other)` и т.д.
  с правильной сигнатурой. Уже объявленные методы не предлагаются.
- **Типы из всех сборок и исходников с авто-`using`.** Набираете `Rigidb` в файле без `using UnityEngine;` — в подсказках есть `Rigidbody`,
  а при выборе добавляется `using UnityEngine;` в отсортированный блок. Видимость берётся из `.csproj`, которые генерирует Unity:
  в runtime-сборке не будет типов `UnityEditor`, если она на него не ссылается.
- **Использования скрипта в ассетах.** CodeLens над классом: «Used in 2 scenes, 5 prefabs». По клику — список GameObject'ов с путём в иерархии,
  включая использования через вложенные префабы и варианты; выбор открывает место в YAML.
- **Связь с Unity Editor** (нужен пакет [unity-package](unity-package/README.md)):
  - над классом — сколько экземпляров скрипта сейчас в открытых сценах (с несохранёнными изменениями);
  - над serialized-полями — значения из инспектора: «Inspector: 5 ×2, 2.5» (открытые сцены, префабы, ScriptableObject-ассеты);
  - выбор в списке использований выделяет объект в Unity (при необходимости открывает сцену или префаб);
  - кнопки Play/Pause в статус-баре, команды Step и Refresh Assets, Refresh при сохранении скрипта;
  - консоль Unity в Output → «Unity Console» с кликабельными ссылками на строки.
- **Сниппеты:** `mb`, `so`, `customeditor`, `editorwindow`, `propertydrawer`, `sf`, `coroutine`, `requirecomponent`, `menuitem`, `singleton`.

Команды: `Unity: Rebuild Indexes`, `Unity: Show Asset Usages of Current Script`, `Unity: Play / Stop`, `Unity: Pause / Resume`,
`Unity: Step Frame`, `Unity: Refresh Assets`, `Unity: Show Console`. Лог — Output → «Unity Utilities for VS Code».

## Требования

- Unity-проект открыт как папка (или лежит не более чем на два уровня ниже папки workspace).
- В Unity выбран внешний редактор VS Code (пакет `com.unity.ide.visualstudio`), чтобы были сгенерированы `.csproj`.
  Без них расширение берёт сборки из установленного редактора (`unityForVSCode.editorPath`, Unity Hub) и `Library/ScriptAssemblies`.
- Сцены и префабы в режиме Force Text (по умолчанию в Unity).

Расширение дополняет C# Dev Kit / OmniSharp, а не заменяет их. Если в C# Dev Kit включено
`dotnet.completion.showCompletionItemsFromUnimportedNamespaces`, типы будут продублированы — отключите одно из двух
(`unityForVSCode.typeCompletion.enabled`).

Отключение расширения VS Code убирает его меню, сниппеты, команды и интеграцию в VS Code. Другие расширения и созданные файлы оно не отключает. Пакет моста в Unity устанавливается отдельно и продолжает работать в Unity, пока его не удалить через Package Manager.

## Пакет для Unity

Альтернативно выберите в Package Manager *Add package from disk…* → `unity-package/package.json`.
Редактор открывает порт только на `127.0.0.1`, порт и токен
лежат в `Library/VSCodeBridge/connection.json`; расширение подключается само и переподключается после перекомпиляции.

## Разработка

После изменений обновляйте версию соответствующего пакета в формате `major.minor.patch`: повышение `minor` обнуляет `patch`, повышение `major` обнуляет `minor` и `patch`. Версии расширения VS Code и Unity-пакета ведутся независимо; версию расширения необходимо синхронизировать с `package-lock.json`.

```bash
npm install
npm test          # компиляция + юнит-тесты ядра (node:test)
```

F5 в VS Code запускает Extension Development Host. Код разделён на:

- `src/core/` — чистая логика без зависимости от `vscode`: сканер C#, читатель метаданных .NET (ECMA-335), парсер Unity YAML, индекс типов, вставка `using`;
- `src/services/` — модель проекта из `.csproj`, фоновая индексация и file watchers;
- `src/providers/` — провайдеры автодополнения, CodeLens и управления редактором;
- `unity-package/` — Editor-пакет для Unity: TCP-сервер (JSON по строке), обработчики запросов.
