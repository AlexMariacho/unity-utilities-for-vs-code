# Rider for Unity — разбор функционала и план для VS Code

Цель проекта — VS Code-расширение, которое даёт Unity-разработчику то, за что обычно выбирают JetBrains Rider:
IDE «понимает» не только C#-код, но и сам Unity-проект (ассеты, сцены, префабы, мета-файлы, редактор).

## 1. Что умеет Rider (Unity support plugin)

### 1.1. Код: автодополнение и генерация
| Возможность | Как в Rider | Статус у нас |
|---|---|---|
| Event-функции Unity (`Update`, `OnTriggerEnter`, …) | Автодополнение внутри тела класса-наследника `MonoBehaviour`/`ScriptableObject`/`Editor`/`EditorWindow`/… с правильной сигнатурой; уже объявленные не предлагаются | **MVP готов** |
| Generate → Unity event functions (Alt+Insert) | Диалог выбора нескольких функций | план (команда + QuickPick) |
| Иконки на полях у event-функций | Gutter-иконка + подсказка с документацией | план (декорации/CodeLens) |
| Автодополнение типов из неподключённых namespace (import completion) | Показывает все типы из всех сборок, на которые ссылается проект, при выборе добавляет `using` | **MVP готов** |
| Шаблоны файлов / live templates | `MonoBehaviour`, `ScriptableObject`, `Editor`, `PropertyDrawer`, `[MenuItem]`, корутины… | **MVP готов** (snippets) |
| Строковые литералы с семантикой | Автодополнение и проверка тегов, слоёв, имён сцен, input-осей, параметров Animator, путей `Resources.Load` | план |
| `.asmdef` | Автодополнение ссылок на сборки, переход по ним | план |
| Serialized field rename | Предлагает `[FormerlySerializedAs]` | план |

### 1.2. Знание об ассетах (то, чего нет у C#-сервера)
| Возможность | Как в Rider | Статус у нас |
|---|---|---|
| Code Vision «asset usages» над классом | «Used in 2 scenes, 5 prefabs» → клик раскрывает список с путём GameObject | **MVP готов** (CodeLens + QuickPick) |
| Find Usages в ассетах | Использования скрипта, методов из `UnityEvent` (onClick и т.п.), анимационных событий | частично (скрипт), методы — план |
| Значения serialized-полей из инспектора | Code Vision над полем: «Player.prefab: 5, Enemy.prefab: 3» | **готово** (через Unity Editor) |
| Методы, вызываемые из `UnityEvent`, не помечаются как «неиспользуемые» | Анализ сцен/префабов | план |
| Использования через вложенные префабы и варианты | Учитывает `PrefabInstance` | план |

### 1.3. Инспекции и производительность
- Подсветка «performance critical context» (код, вызываемый из `Update` и т.п.) и дорогих вызовов внутри него: `GetComponent`, `Find*`, `Camera.main`, `AddComponent`.
- Предупреждения: сравнение `tag` через `==` вместо `CompareTag`, `?.`/`??` на `UnityEngine.Object`, неверная сигнатура event-функции, `SendMessage` с несуществующим методом, `new MonoBehaviour()`, строковые `Invoke("Method")`.
- Burst-проверки (managed-типы, `try/catch` в Burst-коде).
- В VS Code большая часть этого уже есть через **Microsoft.Unity.Analyzers** (входят в расширение Microsoft «Unity» / C# Dev Kit) — дублировать не нужно, нужно убедиться, что они подключены.

### 1.4. Интеграция с редактором Unity
- Двусторонний канал Rider ↔ Unity Editor (плагин в редакторе): Play/Pause/Step из IDE, Refresh ассетов при сохранении, лог консоли Unity прямо в IDE с переходом к строке, запуск Unity-тестов, Unity Explorer (дерево Assets/Packages/Scratches).
- Отладка (attach к редактору/плееру) — в VS Code уже даёт расширение Microsoft «Unity» (`visualstudiotoolsforunity.vstuc`).
- Шейдеры: подсветка и автодополнение ShaderLab/HLSL/`.compute`.

## 2. Архитектурные решения

1. **Не конкурируем с C#-сервером, а дополняем его.** Рефакторинги, go-to-definition, диагностики — это Roslyn (C# Dev Kit / OmniSharp). Наше расширение добавляет Unity-контекст: event-функции, типы из неподключённых namespace, данные из ассетов.
2. **Модель проекта — из `.csproj`, которые генерирует Unity** (`com.unity.ide.visualstudio`): для каждой сборки известен список файлов (`<Compile>`), DLL-ссылки (`<Reference><HintPath>`) и ссылки на другие сборки (`<ProjectReference>`). Это даёт правильную видимость: в runtime-коде не будут предлагаться типы из `UnityEditor`, если сборка на него не ссылается.
   Фолбэк, если `.csproj` ещё нет: `Managed/` установленного редактора (версия из `ProjectSettings/ProjectVersion.txt`) + `Library/ScriptAssemblies`.
3. **Индекс типов из DLL — собственный читатель метаданных ECMA-335 на TypeScript** (PE → CLI header → `#~`-поток → таблица `TypeDef`). Без зависимостей и без .NET-рантайма, сотня сборок Unity читается за доли секунды. Для каждого типа хранится базовый тип — это позволяет разрешать цепочку наследования (`MyBase : NetworkBehaviour : MonoBehaviour`) даже через сторонние DLL.
4. **Индекс типов исходников** — лёгкий сканер C# (без полного парсера): вырезает комментарии/строки, отслеживает скобки, `namespace` (блочные и file-scoped), объявления типов и базовые списки. Обновляется по событиям файловой системы.
5. **Индекс ассетов** — `.meta` (GUID скрипта) + построчный разбор Unity YAML (`.unity`, `.prefab`, `.asset`): документы `MonoBehaviour` (`m_Script.guid`, `m_GameObject`), `GameObject` (`m_Name`), `Transform` (`m_Father`) → путь в иерархии. Работает в фоне, инкрементально по file watcher.

## 3. Дорожная карта

**Этап 1 (сделан, MVP)** — event-функции, import completion с авто-`using`, CodeLens использований скрипта в сценах/префабах/ScriptableObject-ассетах, snippets.

**Этап 2** — значения serialized-полей над полями (Code Vision), использования методов из `UnityEvent`, учёт `PrefabInstance`/вариантов, кэш индекса на диске, команда «Generate event functions», декорации у event-функций, hover-документация.

**Этап 3** — строковые литералы (теги/слои/сцены/Animator/Input), `.asmdef`, `[FormerlySerializedAs]` при переименовании.

**Этап 4 (сделан частично)** — пакет для Unity Editor (`unity-package`, TCP + JSON-строки): живые экземпляры в открытых сценах,
значения инспектора над полями, «показать объект в Unity», Play/Pause/Step/Refresh, консоль Unity в VS Code.
Осталось: запуск Unity-тестов, вывод окна Unity на передний план, Unity Explorer.

**Визуальное направление** — изучить отдельную опциональную тему VS Code в духе Rider, а также поддерживаемые API для декораций и интерфейса Unity. Это планы, не реализованные возможности; расширения VS Code не могут произвольно менять весь интерфейс редактора. Не копировать проприетарные ресурсы Rider.
