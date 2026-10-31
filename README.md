# Unity for VS Code

Расширение VS Code, которое добавляет к C# то, что знает о проекте Rider: Unity-контекст.
Разбор функционала Rider и дорожная карта: [docs/RESEARCH.md](docs/RESEARCH.md).

## Возможности (v0.1)

- **Event-функции Unity.** Внутри класса-наследника `MonoBehaviour` / `ScriptableObject` / `Editor` / `EditorWindow` / `AssetPostprocessor`
  (в том числе через цепочку `MyBase : NetworkBehaviour : MonoBehaviour`) автодополнение предлагает `Update`, `OnTriggerEnter(Collider other)` и т.д.
  с правильной сигнатурой. Уже объявленные методы не предлагаются.
- **Типы из всех сборок и исходников с авто-`using`.** Набираете `Rigidb` в файле без `using UnityEngine;` — в подсказках есть `Rigidbody`,
  а при выборе добавляется `using UnityEngine;` в отсортированный блок. Видимость берётся из `.csproj`, которые генерирует Unity:
  в runtime-сборке не будет типов `UnityEditor`, если она на него не ссылается.
- **Использования скрипта в ассетах.** CodeLens над классом: «Used in 2 scenes, 5 prefabs». По клику — список GameObject'ов с путём в иерархии,
  включая использования через вложенные префабы и варианты; выбор открывает место в YAML.
- **Сниппеты:** `mb`, `so`, `customeditor`, `editorwindow`, `propertydrawer`, `sf`, `coroutine`, `requirecomponent`, `menuitem`, `singleton`.

Команды: `Unity: Rebuild Indexes`, `Unity: Show Asset Usages of Current Script`. Лог — Output → «Unity for VS Code».

## Требования

- Unity-проект открыт как папка (или лежит на один уровень ниже папки workspace).
- В Unity выбран внешний редактор VS Code (пакет `com.unity.ide.visualstudio`), чтобы были сгенерированы `.csproj`.
  Без них расширение берёт сборки из установленного редактора (`unityForVSCode.editorPath`, Unity Hub) и `Library/ScriptAssemblies`.
- Сцены и префабы в режиме Force Text (по умолчанию в Unity).

Расширение дополняет C# Dev Kit / OmniSharp, а не заменяет их. Если в C# Dev Kit включено
`dotnet.completion.showCompletionItemsFromUnimportedNamespaces`, типы будут продублированы — отключите одно из двух
(`unityForVSCode.typeCompletion.enabled`).

## Разработка

```bash
npm install
npm test          # компиляция + юнит-тесты ядра (node:test)
```

F5 в VS Code запускает Extension Development Host. Код разделён на:

- `src/core/` — чистая логика без зависимости от `vscode`: сканер C#, читатель метаданных .NET (ECMA-335), парсер Unity YAML, индекс типов, вставка `using`;
- `src/services/` — модель проекта из `.csproj`, фоновая индексация и file watchers;
- `src/providers/` — провайдеры автодополнения и CodeLens.
