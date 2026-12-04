import { describe, expect, it } from 'vitest';
import { barChart, niceCeiling } from '../src/chart';

const SPEC = {
  title: 'Steps before and after shrinking',
  unit: 'steps',
  series: [
    {
      name: 'recorded',
      values: [
        { label: 'tasks/page-size-zero', value: 53 },
        { label: 'polls/<results> & "votes"', value: 47 },
      ],
    },
    {
      name: 'minimal',
      values: [
        { label: 'tasks/page-size-zero', value: 2 },
        { label: 'polls/<results> & "votes"', value: 0 },
      ],
    },
  ],
};

/** A small well-formedness check: every tag closes in order, attributes are quoted. */
function wellFormed(xml: string): boolean {
  const stack: string[] = [];
  for (const [, close, name, attrs, self] of xml.matchAll(
    /<(\/?)([A-Za-z][\w:-]*)([^>]*?)(\/?)>/g,
  )) {
    if (/=[^"\s]/.test(attrs ?? '')) return false;
    if (close) {
      if (stack.pop() !== name) return false;
    } else if (!self) {
      stack.push(name ?? '');
    }
  }
  return stack.length === 0 && !/&(?!amp;|lt;|gt;|quot;)/.test(xml);
}

describe('barChart', () => {
  it('is well-formed SVG with an accessible title and description', () => {
    const svg = barChart(SPEC);
    expect(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg"')).toBe(true);
    expect(wellFormed(svg)).toBe(true);
    expect(svg).toContain('role="img"');
    expect(svg).toMatch(/<title id="chart-title">Steps before and after shrinking<\/title>/);
    expect(svg).toMatch(/<desc id="chart-desc">[^<]+<\/desc>/);
  });

  it('draws one bar rect per value, labels every bar and band, and a legend', () => {
    const svg = barChart(SPEC);
    expect(svg.match(/<rect class="bar /g)).toHaveLength(4);
    for (const value of ['53', '47', '2', '0']) expect(svg).toContain(`>${value}</text>`);
    expect(svg).toContain('>tasks/page-size-zero</text>');
    expect(svg).toContain('>polls/&lt;results&gt; &amp; &quot;votes&quot;</text>');
    expect(svg).toContain('>recorded</text>');
    expect(svg).toContain('>minimal</text>');
    expect(svg).toContain('@media (prefers-color-scheme: dark)');
  });

  it('a single series has no legend', () => {
    const svg = barChart({ ...SPEC, series: [SPEC.series[0] ?? { name: '', values: [] }] });
    expect(svg).not.toContain('class="legend"');
  });

  it('is byte-identical twice', () => {
    expect(barChart(SPEC)).toBe(barChart(SPEC));
  });

  it('rounds the axis up to 1, 2, 2.5 or 5 times a power of ten', () => {
    expect([0, 0.7, 3, 53, 120, 240, 4_100].map(niceCeiling)).toEqual([
      1, 1, 5, 100, 200, 250, 5_000,
    ]);
  });
});
