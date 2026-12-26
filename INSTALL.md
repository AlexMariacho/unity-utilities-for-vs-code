# Установка: чтобы всё заработало

Короткая инструкция для человека и для ИИ-агента. Команды — PowerShell, Windows; выполняются из корня репозитория.

## Из чего всё состоит

| Часть | Зачем | Без неё |
|---|---|---|
| **Расширение** (этот репозиторий, `.vsix`) | Авто-`using`, Find in Files, компактные использования, event-функции, использования в сценах | Нет функций плагина |
| **C#-сервер** (отдельное расширение) | Переход к определению, ошибки, подсказки после точки, переименование, счётчики «N usages» | Работают авто-`using`, Find in Files и поиск вхождений по имени |
| **Unity-пакет** (`unity-package/`) | RSCode в списке редакторов Unity, значения инспектора, Play/Pause, консоль | Путь к редактору указывается вручную, связи с Unity Editor нет |

**C#-сервер** (language server) — фоновая программа, которая анализирует C#-код. Редактор сам кода не понимает и задаёт вопросы серверу. В Rider такой анализатор встроен, в VS Code и форках его ставят отдельно:

| Редактор | C#-сервер | Причина |
|---|---|---|
| VS Code | `ms-dotnettools.csharp` | Расширения Microsoft лицензированы только для редакторов Microsoft |
| RSCode и другие форки | `muhammad-sammy.csharp` | Свободная сборка того же открытого проекта в Open VSX |

## Что нужно заранее

- .NET SDK: `dotnet --list-sdks` выводит хотя бы одну версию.
- Node.js и npm — для сборки `.vsix`.
- Unity 2021.3 или новее; Git — для установки Unity-пакета по URL.

## Шаги

**1. Собрать расширение**

```powershell
npm ci
npm run compile
npx --yes @vscode/vsce package
```

**2. Установить расширение и C#-сервер.** У каждого редактора своя папка расширений: установленное в VS Code в RSCode не появится.

RSCode:

```powershell
$cli = "$env:LOCALAPPDATA\Programs\RSCode\bin\rscode.cmd"
$vsix = (Get-ChildItem unity-utilities-for-vs-code-*.vsix | Sort-Object LastWriteTime | Select-Object -Last 1).FullName
& $cli --install-extension $vsix
& $cli --install-extension muhammad-sammy.csharp
```

VS Code: то же самое с `$cli = 'code'` и `ms-dotnettools.csharp`.

**3. Установить Unity-пакет.** *Window → Package Manager → + → Add package from git URL…*

```text
https://github.com/AlexMariacho/unity-utilities-for-vs-code.git?path=/unity-package
```

Старые пакеты `com.babushkin.vscode-bridge` и `com.mariachodev.vscode-bridge` сначала удалите из `Packages/manifest.json`.

**4. Выбрать редактор.** В Unity: *Preferences → External Tools → External Script Editor* → **RSCode** или **Visual Studio Code**, затем **Regenerate project files**.

**5. Открыть проект.** Двойной клик по скрипту в Unity или открыть в редакторе **папку** проекта (где лежат `Assets` и `ProjectSettings`), а не отдельный `.sln` или `.cs`.

При первом открытии C#-файла в RSCode сервер один раз докачивает около 130 МБ (OmniSharp и Razor). До конца загрузки нет ошибок и переходов, а счётчики показывают «no usages». Не закрывайте редактор; ход виден в Output → **C#**.

## Проверка

1. `& $cli --list-extensions` выводит `mariachodev.unity-utilities-for-vs-code` и C#-сервер.
2. В корне Unity-проекта есть файлы `.csproj`.
3. В скрипте `F12` на имени класса открывает его объявление.
4. `private МойКласс _x;` в файле без нужного `using` добавляет его сам.
5. Над методами видно «N usages», `Ctrl+Shift+F` открывает Find in Files.

## Если не работает

| Симптом | Что делать |
|---|---|
| Нет ничего от Unity | Открыта не папка проекта. Лог: Output → **Unity Utilities for VS Code** |
| Нет F12, ошибок, «N usages» | Не установлен C#-сервер (команда `Unity: Install C# Language Server`), нет .NET SDK или идёт первая докачка |
| Сервер работает, но не знает классы Unity | Нет `.csproj`: повторите шаг 4 |
| RSCode нет в списке Unity | Не установлен Unity-пакет; временно — *Browse…* → `%LOCALAPPDATA%\Programs\RSCode\rscode.exe` |
| Индексы устарели | Команда `Unity: Rebuild Indexes` |

Отладчика Unity (`visualstudiotoolsforunity.vstuc`) в Open VSX нет, поэтому отладка — в VS Code или Rider.

## Агенту

- Для команд RSCode используйте `bin\rscode.cmd`. Прямой запуск `rscode.exe` с `--install-extension` открывает окно и не завершается.
- Установка меняет редактор пользователя, а C#-сервер скачивается из интернета: получите согласие.
- Для проверок запускайте редактор с отдельными `--user-data-dir` и `--extensions-dir`.
- Перезапустите редактор или выполните `Developer: Reload Window` после обновления `.vsix`.
- Не правьте `.csproj` вручную: их создаёт Unity.
