// Фирменные константы ЭФИР 2027

// Знак: 15 точек четырёх размеров (из «Symbol logo white.svg», единицы viewBox)
export const LOGO = {
  w: 543.08, h: 561.72,
  dots: [
    [417.22, 443.62, 25], [271.54, 526.72, 35], [271.54, 278.95, 55], [271.54, 145.71, 46],
    [271.54, 415.09, 46], [417.22, 215.81, 35], [125.87, 215.81, 35], [417.22, 347, 35],
    [125.87, 347, 35], [125.87, 443.62, 25], [518.08, 281.85, 25], [125.87, 117.64, 25],
    [417.22, 117.64, 25], [271.54, 35, 35], [25, 281.85, 25],
  ],
  // Шаг решётки паттерна: соседние знаки делят крайние точки
  stepX: 493.08,
  stepY: 491.72,
  sizes: [25, 35, 46, 55], // радиусы, ранг 0..3
};
export const sizeRank = r => LOGO.sizes.indexOf(r);

export const COLORS = {
  cyan: '#1DFCFF', blue: '#061EDC', red: '#DE0304', white: '#FFFFFF', black: '#000000',
};
// Цвета точек паттерна (как на футболке)
export const DOT_COLORS = {
  white: '#FFFFFF', cyan: '#4AF6FF', blue: '#2F45C8', red: '#ED1C24',
};
export const DOT_COLOR_NAMES = { white: 'Белый', cyan: 'Циан', blue: 'Синий', red: 'Красный' };

// Точные CMYK из «палитра cmyk.svg» (для печати)
export const CMYK = {
  cyan: [47.27, 0, 8.28, 0], blue: [82.81, 66.8, 0, 0], red: [0, 98.83, 96.88, 0],
  white: [0, 0, 0, 0], richBlack: [60, 40, 40, 100],
};

// Направления: форма и палитра облака
export const DIRECTIONS = {
  robo: { name: 'Робототехника', shape: 'circle', palette: 'cyan' },
  eng: { name: 'Инженерия', shape: 'square', palette: 'blue' },
  phys: { name: 'Эксп. физика', shape: 'triangle', palette: 'red' },
  all: { name: 'Общее (ЦСК)', shape: 'blob', palette: 'csk' },
};

// Палитры облаков: от яркого к тёмному (сняты с mesh-исходников)
export const CLOUD_PALETTES = {
  cyan: { name: 'Циан', hues: [['#63FBFF', '#45C9C9', '#2E8A87', '#173F3E']] },
  blue: { name: 'Синий', hues: [['#2F5FE0', '#2958D8', '#0A2370', '#04122F']] },
  red: { name: 'Красный', hues: [['#F0182A', '#E01622', '#661B2E', '#2E0A11']] },
  csk: { name: 'ЦСК', hues: [['#63FBFF', '#45C9C9', '#2E8A87', '#173F3E'], ['#3A8CFF', '#2958D8', '#0A2370', '#04122F'], ['#F0182A', '#E01622', '#661B2E', '#2E0A11']] },
  cb: { name: 'Циан + синий', hues: [['#63FBFF', '#45C9C9', '#2E8A87', '#173F3E'], ['#3A8CFF', '#2958D8', '#0A2370', '#04122F']] },
  mono: { name: 'Ч/б', hues: [['#FFFFFF', '#A8A8A8', '#4A4A4A', '#151515']] },
};

export const SHAPES = { circle: 'Круг', square: 'Квадрат', triangle: 'Треугольник', blob: 'Пятно' };

export const FESTIVAL = { place: 'Лицей НИУ ВШЭ', date: '17.01.2027' };

// Форматы макетов. 1x = базовый размер в px
export const FORMATS = {
  insta: { name: 'Instagram 4:5', w: 1080, h: 1350 },
  square: { name: 'Квадрат 1:1', w: 1080, h: 1080 },
  a4: { name: 'A4 (1x = 150 dpi)', w: 1240, h: 1754, mm: [210, 297] },
  wide: { name: '16:9', w: 1920, h: 1080 },
};

let fontsReady = null;
export function loadFonts(base = './assets/fonts/') {
  if (fontsReady) return fontsReady;
  const list = [
    ['Unbounded', 'Unbounded-Regular.ttf', '400'],
    ['Unbounded', 'Unbounded-Medium.ttf', '500'],
    ['Unbounded', 'Unbounded-Black.ttf', '900'],
    ['Ubuntu Mono', 'UbuntuMono-Regular.ttf', '400'],
    ['Ubuntu Mono', 'UbuntuMono-Bold.ttf', '700'],
  ];
  fontsReady = Promise.all(list.map(async ([fam, file, weight]) => {
    const f = new FontFace(fam, `url(${base}${file})`, { weight });
    await f.load(); document.fonts.add(f);
  })).catch(e => console.warn('Шрифты не загрузились', e));
  return fontsReady;
}
