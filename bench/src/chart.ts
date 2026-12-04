// Grouped horizontal bar charts as standalone SVG, for bench/results/*.svg (embedded in the
// README). Colours are the dataviz reference palette's categorical slots in fixed order, light and
// dark (validated with its validate_palette.js: every adjacent pair passes in both modes). Light
// slots 2-4 sit below 3:1 on white, so every bar carries a visible value label, and the README has
// the same numbers as a table.

export type BarSeries = { name: string; values: { label: string; value: number }[] };
export type BarChartSpec = { title: string; unit: string; series: BarSeries[] };

const LIGHT = [
  '#257de0',
  '#f47230',
  '#00b894',
  '#f2a600',
  '#ee7fac',
  '#008a17',
  '#6a4ce2',
  '#ec4647',
];
const DARK = [
  '#338ced',
  '#e76624',
  '#00a888',
  '#d28e05',
  '#e24d8b',
  '#0aac23',
  '#9887ef',
  '#eb6263',
];

const WIDTH = 760;
const BAR = 12;
const GAP = 2;
const BAND_PAD = 14;
const CHAR = 6.8; // average advance of a 12px system sans glyph
const LABEL_ROOM = 56;
const NUMBER = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 });

/** One SVG: a band per label, one bar per series in it, the value at each bar's tip. */
export function barChart(spec: BarChartSpec): string {
  if (spec.series.length === 0 || spec.series.length > LIGHT.length) {
    throw new Error(`barChart takes 1 to ${LIGHT.length} series, not ${spec.series.length}`);
  }
  const labels = [...new Set(spec.series.flatMap((s) => s.values.map((v) => v.label)))];
  const amountOf = (s: BarSeries, label: string) =>
    s.values.find((v) => v.label === label)?.value ?? 0;
  const max = Math.max(0, ...spec.series.flatMap((s) => s.values.map((v) => v.value)));
  const top = niceCeiling(max);
  const ticks = tickValues(top);

  const legend = spec.series.length >= 2;
  const left = Math.min(260, Math.ceil(Math.max(...labels.map((l) => l.length)) * CHAR) + 16);
  const plotTop = legend ? 70 : 48;
  const band = spec.series.length * BAR + (spec.series.length - 1) * GAP + BAND_PAD;
  const plotHeight = labels.length * band;
  const plotWidth = WIDTH - left - LABEL_ROOM;
  const height = plotTop + plotHeight + 52;
  const x = (v: number) => left + (top === 0 ? 0 : (v / top) * plotWidth);

  const out: string[] = [];
  const titleId = 'chart-title';
  out.push(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${height}" viewBox="0 0 ${WIDTH} ${height}" role="img" aria-labelledby="${titleId} chart-desc">`,
    `<title id="${titleId}">${esc(spec.title)}</title>`,
    `<desc id="chart-desc">${esc(describe(spec, labels))}</desc>`,
    `<style>${style()}</style>`,
    `<clipPath id="plot"><rect class="clip" x="${left}" y="${plotTop - 4}" width="${plotWidth + LABEL_ROOM}" height="${plotHeight + 8}"/></clipPath>`,
    `<text class="title" x="0" y="20">${esc(spec.title)}</text>`,
  );

  if (legend) {
    let lx = 0;
    spec.series.forEach((s, i) => {
      out.push(
        `<path class="s${i + 1}" d="${roundedBox(lx, 38, 10, 10, 2)}"/>`,
        `<text class="legend" x="${lx + 15}" y="47">${esc(s.name)}</text>`,
      );
      lx += 15 + s.name.length * CHAR + 22;
    });
  }

  for (const t of ticks) {
    out.push(
      `<line class="grid" x1="${fx(x(t))}" x2="${fx(x(t))}" y1="${plotTop - 4}" y2="${plotTop + plotHeight}"/>`,
      `<text class="tick" x="${fx(x(t))}" y="${plotTop + plotHeight + 16}" text-anchor="middle">${NUMBER.format(t)}</text>`,
    );
  }
  out.push(
    `<line class="axis" x1="${left}" x2="${left}" y1="${plotTop - 4}" y2="${plotTop + plotHeight}"/>`,
    `<text class="unit" x="${fx(left + plotWidth / 2)}" y="${plotTop + plotHeight + 38}" text-anchor="middle">${esc(spec.unit)}</text>`,
  );

  labels.forEach((label, row) => {
    const y0 = plotTop + row * band + BAND_PAD / 2;
    const mid = y0 + (band - BAND_PAD) / 2;
    out.push(
      `<text class="label" x="${left - 10}" y="${fx(mid + 4)}" text-anchor="end">${esc(label)}</text>`,
    );
    spec.series.forEach((s, i) => {
      const value = amountOf(s, label);
      const y = y0 + i * (BAR + GAP);
      const width = x(value) - left;
      // The bar starts 4px left of the baseline, under the clip, so only its tip is rounded.
      out.push(
        `<rect class="bar s${i + 1}" x="${left - 4}" y="${fx(y)}" width="${fx(width + 4)}" height="${BAR}" rx="4" clip-path="url(#plot)"><title>${esc(`${label}, ${s.name}: ${NUMBER.format(value)} ${spec.unit}`)}</title></rect>`,
        `<text class="value" x="${fx(left + width + 6)}" y="${fx(y + BAR - 2)}">${NUMBER.format(value)}</text>`,
      );
    });
  });
  out.push('</svg>');
  return `${out.join('\n')}\n`;
}

function describe(spec: BarChartSpec, labels: string[]): string {
  const names = spec.series.map((s) => s.name).join(', ');
  return `Horizontal bars in ${spec.unit} for ${labels.length} items (${labels.join(', ')}); series: ${names}. The README next to this chart has the numbers as a table.`;
}

function style(): string {
  const slots = (colors: string[]) => colors.map((c, i) => `.s${i + 1}{fill:${c}}`).join('');
  return [
    'text{font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;fill:#191919}',
    '.title{font-size:15px;font-weight:600}',
    '.legend,.label{font-size:12px}',
    '.tick,.unit,.value{font-size:11px;fill:#5c5c5c}',
    '.grid{stroke:#e3e3e3;stroke-width:1}',
    '.axis{stroke:#9c9c9c;stroke-width:1}',
    slots(LIGHT),
    '@media (prefers-color-scheme: dark){',
    'text{fill:#efefef}',
    '.tick,.unit,.value{fill:#a8a8a8}',
    '.grid{stroke:#333}',
    '.axis{stroke:#6b6b6b}',
    slots(DARK),
    '}',
  ].join('');
}

/** The smallest 1, 2, 2.5 or 5 times a power of ten at or above `max` (1 for 0). */
export function niceCeiling(max: number): number {
  if (max <= 0) return 1;
  const power = 10 ** Math.floor(Math.log10(max));
  for (const step of [1, 2, 2.5, 5, 10]) {
    if (step * power >= max) return step * power;
  }
  return 10 * power;
}

/** 0 to `top` in 4 steps for a top of 2 x 10^k, else 5 (1, 2.5, 5 x 10^k give round steps). */
function tickValues(top: number): number[] {
  const mantissa = top / 10 ** Math.floor(Math.log10(top));
  const count = Math.abs(mantissa - 2) < 1e-9 ? 4 : 5;
  return Array.from({ length: count + 1 }, (_, i) => Math.round((top / count) * i * 1000) / 1000);
}

function roundedBox(x: number, y: number, w: number, h: number, r: number): string {
  return `M${x + r} ${y}h${w - 2 * r}a${r} ${r} 0 0 1 ${r} ${r}v${h - 2 * r}a${r} ${r} 0 0 1 -${r} ${r}h-${w - 2 * r}a${r} ${r} 0 0 1 -${r} -${r}v-${h - 2 * r}a${r} ${r} 0 0 1 ${r} -${r}z`;
}

const fx = (n: number) => String(Math.round(n * 10) / 10);

function esc(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}
