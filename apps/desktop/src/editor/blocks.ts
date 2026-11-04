import { WidgetType } from '@codemirror/view';
import { buildChart, type ChartModel } from '@pixo/core';

const SVG = 'http://www.w3.org/2000/svg';
const NUMBER = new Intl.NumberFormat('ru-RU');

function svg<K extends keyof SVGElementTagNameMap>(
    tag: K,
    attrs: Record<string, string | number>,
    style = '',
): SVGElementTagNameMap[K] {
    const el = document.createElementNS(SVG, tag);
    for (const [key, value] of Object.entries(attrs)) el.setAttribute(key, String(value));
    if (style) el.setAttribute('style', style);
    return el;
}

/** Подсказка при наведении на элемент графика. */
function tooltip(el: SVGElement, text: string): void {
    const title = svg('title', {});
    title.textContent = text;
    el.appendChild(title);
}

/** Столбец со скруглением 4 у вершины, низ — ровно на базовой линии. */
function barPath(x: number, y: number, width: number, height: number): string {
    const r = Math.min(4, width / 2, height);
    return `M${x},${y + height}V${y + r}Q${x},${y} ${x + r},${y}H${x + width - r}Q${x + width},${y} ${x + width},${y + r}V${y + height}Z`;
}

/** SVG графика по модели из `@pixo/core` — правила dataviz: тонкие метки, бледная сетка, без двух осей. */
export function renderChart(model: ChartModel): HTMLElement {
    const root = document.createElement('figure');
    root.className = 'cm-chart';
    if (model.title) {
        const caption = document.createElement('figcaption');
        caption.className = 'cm-chart__title';
        caption.textContent = model.title;
        root.appendChild(caption);
    }
    if (model.series.length > 1) {
        const legend = document.createElement('div');
        legend.className = 'cm-chart__legend';
        model.series.forEach((series, i) => {
            const item = document.createElement('span');
            item.className = 'cm-chart__legend-item';
            const swatch = document.createElement('span');
            swatch.className = 'cm-chart__swatch';
            swatch.style.background = `var(--chart-${i + 1})`;
            item.append(swatch, series.name);
            legend.appendChild(item);
        });
        root.appendChild(legend);
    }

    const width = 640;
    const height = 260;
    const pad = { top: 12, right: 12, bottom: 32, left: 72 };
    const plotW = width - pad.left - pad.right;
    const plotH = height - pad.top - pad.bottom;
    const y = (value: number) =>
        pad.top + plotH - (model.max === 0 ? 0 : (value / model.max) * plotH);
    const chart = svg('svg', {
        viewBox: `0 0 ${width} ${height}`,
        role: 'img',
        'aria-label': model.title ?? 'График',
    });

    for (const tick of model.ticks) {
        chart.appendChild(
            svg(
                'line',
                { x1: pad.left, x2: width - pad.right, y1: y(tick), y2: y(tick) },
                'stroke: var(--divider); stroke-width: 1',
            ),
        );
        const label = svg(
            'text',
            { x: pad.left - 8, y: y(tick) + 4, 'text-anchor': 'end' },
            'fill: var(--text-muted); font: var(--text-caption)',
        );
        label.textContent = NUMBER.format(tick);
        chart.appendChild(label);
    }

    const groupW = plotW / Math.max(model.categories.length, 1);
    model.categories.forEach((category, c) => {
        const label = svg(
            'text',
            { x: pad.left + groupW * (c + 0.5), y: height - 10, 'text-anchor': 'middle' },
            'fill: var(--text-muted); font: var(--text-caption)',
        );
        label.textContent = category;
        chart.appendChild(label);
    });

    if (model.type === 'bar') {
        const gap = 2;
        const barW = Math.min(
            32,
            (groupW * 0.6 - gap * (model.series.length - 1)) / model.series.length,
        );
        model.categories.forEach((category, c) => {
            const total = barW * model.series.length + gap * (model.series.length - 1);
            const start = pad.left + groupW * (c + 0.5) - total / 2;
            model.series.forEach((series, s) => {
                const value = series.values[c];
                if (value === null || value === undefined) return;
                const top = y(value);
                const bar = svg(
                    'path',
                    { d: barPath(start + s * (barW + gap), top, barW, pad.top + plotH - top) },
                    `fill: var(--chart-${s + 1})`,
                );
                tooltip(bar, `${category} — ${series.name}: ${NUMBER.format(value)}`);
                chart.appendChild(bar);
            });
        });
    } else {
        model.series.forEach((series, s) => {
            const points = series.values
                .map((value, c) =>
                    value === null ? null : ([pad.left + groupW * (c + 0.5), y(value)] as const),
                )
                .filter((p): p is readonly [number, number] => p !== null);
            chart.appendChild(
                svg(
                    'polyline',
                    { points: points.map((p) => p.join(',')).join(' '), fill: 'none' },
                    `stroke: var(--chart-${s + 1}); stroke-width: 2`,
                ),
            );
            series.values.forEach((value, c) => {
                if (value === null) return;
                const dot = svg(
                    'circle',
                    { cx: pad.left + groupW * (c + 0.5), cy: y(value), r: 4 },
                    `fill: var(--chart-${s + 1}); stroke: var(--surface); stroke-width: 2`,
                );
                tooltip(
                    dot,
                    `${model.categories[c] ?? ''} — ${series.name}: ${NUMBER.format(value)}`,
                );
                chart.appendChild(dot);
            });
        });
    }
    root.appendChild(chart);
    return root;
}

/** График из блока ```chart: описание + таблица этого же документа. */
export class ChartWidget extends WidgetType {
    constructor(
        readonly spec: string,
        readonly doc: string,
    ) {
        super();
    }
    override eq(other: ChartWidget): boolean {
        return other.spec === this.spec && other.doc === this.doc;
    }
    toDOM(): HTMLElement {
        const model = buildChart(this.spec, this.doc);
        if ('error' in model) {
            const error = document.createElement('div');
            error.className = 'cm-block-error';
            error.textContent = `График не построен: ${model.error}`;
            return error;
        }
        return renderChart(model);
    }
    override ignoreEvent(): boolean {
        return false;
    }
}

/** Отрисованные схемы: повторная отрисовка того же текста — из кэша, без мигания. */
const mermaidCache = new Map<string, string>();
let mermaidCounter = 0;

/** Схема Mermaid. Библиотека грузится только когда схема есть в документе. */
export class MermaidWidget extends WidgetType {
    constructor(readonly source: string) {
        super();
    }
    override eq(other: MermaidWidget): boolean {
        return other.source === this.source;
    }
    toDOM(): HTMLElement {
        const box = document.createElement('div');
        box.className = 'cm-mermaid';
        box.setAttribute('role', 'img');
        box.setAttribute('aria-label', 'Схема Mermaid');
        const cached = mermaidCache.get(this.source);
        if (cached) {
            box.innerHTML = cached;
            return box;
        }
        box.textContent = 'Схема рисуется…';
        void renderMermaid(this.source).then(
            (markup) => {
                mermaidCache.set(this.source, markup);
                box.innerHTML = markup;
            },
            (error: unknown) => {
                box.className = 'cm-block-error';
                box.textContent = `Схема не отрисовалась: ${error instanceof Error ? error.message : String(error)}`;
            },
        );
        return box;
    }
    override ignoreEvent(): boolean {
        return false;
    }
}

async function renderMermaid(source: string): Promise<string> {
    const { default: mermaid } = await import('mermaid');
    const css = getComputedStyle(document.documentElement);
    const token = (name: string) => css.getPropertyValue(name).trim();
    mermaid.initialize({
        startOnLoad: false,
        // strict: без HTML и скриптов из текста схемы.
        securityLevel: 'strict',
        theme: 'base',
        fontFamily: token('--font-sans'),
        themeVariables: {
            primaryColor: token('--primary-soft'),
            primaryBorderColor: token('--primary-muted'),
            primaryTextColor: token('--ink'),
            lineColor: token('--text-muted'),
            fontFamily: token('--font-sans'),
        },
    });
    mermaidCounter += 1;
    const { svg: markup } = await mermaid.render(`pixo-mermaid-${mermaidCounter}`, source);
    return markup;
}
