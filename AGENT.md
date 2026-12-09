# API редактора ЭФИР для агента

Приложение открывает в браузере глобальный объект `window.EFIR`. Агент (например, Claude в браузере) может собрать носитель без кликов по интерфейсу: открыть страницу, вызвать методы через консоль или JS-инструмент и скачать файлы.

Правила стиля (цвета, шрифты, что нельзя делать) описаны в `ЭФИР_гайд_для_агента.md` в папке айдентики. Приложение уже соблюдает их по умолчанию.

## Быстрый пример: пост спикера

```js
await EFIR.layout.setImage('https://…/speaker.png'); // лучше PNG с уже вырезанным фоном
EFIR.layout.set({
  format: 'insta',            // insta | square | a4 | wide
  style: 'headline',          // headline («СПИКЕР» на ширину) | card (имя слева + детали)
  direction: 'phys',          // robo | eng | phys | all — форма и цвет облака
  title: 'Спикер',
  subtitle: 'Генадий Павлюк',
  details: 'Тема: Квантовая оптика\nВремя: 12:30',
  header: true,
  cloud: { count: 1, seed: 7, hard: 0.6 },
});
EFIR.switchTab('layout');
await EFIR.export('layout', { formats: ['png', 'pdf'], scales: ['1', '2'] });
```

## Документы: дипломы, сертификаты, письма

```js
EFIR.switchTab('docs');
EFIR.docs.template('diploma', 2);          // diploma (место 1|2|3) | cert | letter_help | letter_speaker
EFIR.docs.set({ name: 'Иван Петров', sub: 'команда «Импульс»', date: '16.01.2027' });
await EFIR.export('docs', { formats: ['pdf', 'png'], scales: ['1'] });
// много имён сразу — один многостраничный PDF:
await EFIR.docs.batchPdf(['Мария Иванова | команда «Инерция» | 1', 'Иван Петров | команда «Импульс» | 2']);
// письма: 'Обращение | выделенная строка'
```

Поля `docs.set`: `kind, place, bleed, date, label (пусто — авто), name, sub, desc ({место} → цифра), sig1, role1, sig2, role2, greeting, body (абзацы через пустую строку), highlight, cloud {img 58–65, rot 0|90|180|270, scale, x, y (pt)}, batch`.

## Методы

| Метод | Что делает |
|---|---|
| `EFIR.switchTab(id)` | `layout`, `pattern`, `cloud`, `photo` |
| `EFIR.state()` / `EFIR.load(obj)` | весь проект в JSON и загрузка проекта |
| `EFIR.layout.set(fields)` | поля макета (список ниже) |
| `EFIR.layout.setImage(src)` / `clearImage()` | главное изображение (URL, dataURL, canvas) |
| `EFIR.layout.layers()` | список слоёв снизу вверх: `id, type, name, visible` и параметры |
| `EFIR.layout.addLayer(type, opts)` | `'text'` `{content, x, y, w, size}` · `'dim'` `{a:[x,y], b:[x,y], label, dashed, ticks, flip, size}` · `'callout'` `{p:[x,y], tip:[x,y], text, size}`; координаты в долях холста |
| `EFIR.layout.moveLayer(id, ±1)` / `removeLayer(id)` / `select(id)` | порядок, удаление (только добавленные слои), выделение |
| `EFIR.layout.addCloud(+1 / -1)` | добавить или убрать облако (1–6); новое встаёт в свободное место кадра и выделяется |
| `EFIR.layout.selection()` / `geometry()` / `grid(on)` | выделение; фактические рамки блоков, фото и граница фото в посте (`barrier`, пиксели просмотра); сетка на экране |
| `EFIR.undo()` / `EFIR.redo()` | отмена и повтор на текущей вкладке (в постере — его собственная история) |

В постах (`format: 'insta'` и `'square'`) `dx`, `dy`, `size` у `header`, `title`, `subtitle` игнорируются, `img.x` всегда 0, а фото не поднимается выше низа шапки, заголовка и подзаголовка (в стиле «Карточка» — и основного текста); слишком крупное фото рисуется меньше. Снять ограничения: `EFIR.layout.set({ postLock: false })`.
| `EFIR.pattern.set(opts)` | `w, h, cols, fit ('bleed'/'inside'), bg ('black'/'transparent'), source ('full'/'noise'/'image'), noiseScale, noiseThr, seed, imageThr, invert, tone, multiScale, depth, colorMode ('single'/'random'/'zones'/'image'), color, colors[], anim{type ('reveal-linear','reveal-chaos','flow-linear','flow-chaos','shimmer','blink-random','blink-zones','blink-wave'), dir, duration, density, speed, allDots}` |
| `EFIR.pattern.setImage(src)` | перевести изображение в паттерн |
| `EFIR.pattern.svg()` | SVG-строка текущего паттерна |
| `EFIR.cloud.set(opts)` | новое облако: `shape ('circle'/'square'/'triangle'/'blob'), palette ('cyan'/'blue'/'red'/'csk'/'cb'/'mono'), seed, rows, irregular, warp, contrast, brightness, darkEdge, softness` |
| `EFIR.cloud.toLayout()` | отправить текущее облако в макет (источник облаков: «Из редактора») |
| `EFIR.cloud.getMesh()` / `setMesh(m)` | сетка облака: `{rows, cols, nodes:[{x,y,c:[r,g,b],a}]}`, где x и y заданы в долях 0..1 |
| `EFIR.photo.load(src)` → `removeBackground()` → `toLayout()` | подготовка фото |
| `EFIR.photo.set({exposure, contrast, highlights, shadows, saturation, temperature, expand, hardness, feather})` | цветокоррекция и маска |
| `EFIR.photo.brush({tool, size, soft})` | инструмент правки маски: `'none'`, `'brush'` (вернуть), `'eraser'` (убрать); размер — для стороны 1000 px |
| `EFIR.render(tab, scale)` | PNG текущей вкладки в виде dataURL (без скачивания) |
| `EFIR.export(tab, {formats, scales})` | скачать файлы: `formats` из `png, jpg, svg, pdf`; `scales` из `'0.5','1','2','3','4'` |

### Поля `layout.set`
`format, style, direction, title, subtitle, details, place, date, dimLabel, img {scale, x, y}, cloud {mode ('auto'/'custom'), count 1–3, seed, scale, x, y, soft, hard, items:[{dx,dy,s}]}, bg ('none'/'grid'/'mm'/'stars'), bgOpacity, bgFade, noiseOpacity`.

Видимость: `header`, `blueprint`, `noise` (true/false) или `layers: { title: { visible, dx, dy, size }, cloudHL: { visible:false } }`. Без шапки макет поднимается.

Смещения `img.x/y` и `cloud.x/y` задаются в долях ширины и высоты холста.

## Советы
- В «Деталях» строка `Подпись: значение` получает жирную подпись. Пустая строка даёт отступ.
- Пост проекта: `style:'headline', title:'Проект', blueprint:true, dimLabel:'11М2'`. Объект при этом должен быть вырезан.
- Карточка участника: `style:'card', title:'Имя Фамилия', details:'Класс: …\n\nПрофиль: …'`.
- Перебирайте `cloud.seed`, пока облако не ляжет удачно. Проверяйте результат через `EFIR.render()`.


## Научный постер A1 (`EFIR.poster`)

```js
EFIR.switchTab('poster');
EFIR.poster.template('physics', 'portrait');   // physics | engineering | robotics | empty; portrait | landscape
EFIR.poster.set({ title: 'Название работы', authors: 'И. Петров', affil: 'Лицей НИУ ВШЭ, 10 класс', label: 'Исследовательская работа', footer: '' });
const blocks = EFIR.poster.get().blocks;        // { id, type, x, y, w, h (мм), … }
EFIR.poster.update(blocks[0].id, { heading: 'Введение', body: 'Текст с **жирным**, *курсивом* и формулой $T = 2\\pi\\sqrt{L/g}$\n$$E = \\frac{mv^2}{2}$$\n- пункт' });
const img = blocks.find(b => b.type === 'image');
await EFIR.poster.addFile('photo.jpg', 'photo.jpg', img.id);   // картинка или PDF в блок (4-й аргумент — страница PDF)
EFIR.poster.pasteTable('A\tB\n1\t2');          // TSV или HTML-таблица из Excel → новый блок таблицы
EFIR.poster.addBlock('chart', { kind: 'scatter', trend: true, xLabel: '$L$, м', yLabel: '$T^2$, с$^2$', data: [['x', 'y'], ['1', '2'], ['2', '4']], gc: 2, gr: 10, gw: 4, gh: 6 });
EFIR.poster.addBlock('qr', { url: 'https://…', label: 'Полный текст' });
EFIR.poster.preflight();                         // [{ level: 'err' | 'warn' | 'ok', text, id }]
await EFIR.poster.exportPdf('rgb');              // скачать PDF для экрана; 'cmyk' — для печати
const bytes = await EFIR.poster.buildPdfBytes('cmyk');   // Uint8Array без скачивания
```

Позиция блока — в ячейках невидимой модульной сетки: `gc`, `gr` (колонка и ряд, с 0), `gw`, `gh` (ширина и высота в модулях). Книжная A1 — 6 × 20 модулей, альбомная — 8 × 13; две колонки сетки = одна колонка текста. Поля `x, y, w, h` (мм) пересчитываются из сетки; если передать мм в `addBlock`, они округлятся до ближайших модулей.

Формулы во всех текстах (абзацы, заголовки, подписи, ячейки таблиц, подписи осей) — LaTeX: `$…$` в строке, `$$…$$` отдельной строкой. Доступны пакеты ams, physics, mhchem, cancel, braket, boldsymbol. Люди набирают их в окне MathLive (`js/poster-formula.js`), оно пишет тот же LaTeX; его команды `\mleft`, `\mright`, `\differentialD` и т. п. MathJax понимает. `\placeholder{}` — незаполненная клетка: проверка перед печатью считает её ошибкой.

Типы блоков и поля:
- `text`: `heading`, `body`, `num` (нумерация раздела), `size` (pt), `headSize`, `align`, `style` (`plain` | `outline` | `tint`).
- `image`: `asset`, `page`, `fit` (`contain` | `cover`), `caption`, `captionOn`, `trim` (обрезка полей PDF).
- `table`: `data` (массив строк), `header`, `grid`, `size`, `caption`.
- `chart`: `kind` (`bar` | `line` | `scatter`), `data` (первая строка — названия серий), `xLabel`, `yLabel`, `legend`, `trend`.
- `qr`: `url`, `label`.

Поля постера: `orient`, `accent` (`red` | `blue` | `cyan`), `lang` (`ru` | `en` для «Рис./Fig.»), `titleWeight` (500 | 900), `headerH` (мм), `footer`, `bleed`, `cmykVectorPdf`. В шапке только лого лицея.
Прочее: `select(ids)`, `remove(id)`, `undo()`, `redo()`, `autoLayout()`, `png(dpi)`, `layout()`.
