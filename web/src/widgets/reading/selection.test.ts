// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { wrapRangeInPlace } from './selection';

describe('wrapRangeInPlace (Vigilia multi-block highlight)', () => {
	it('wraps a selection crossing two paragraphs without breaking block DOM structure', () => {
		const article = document.createElement('article');
		article.innerHTML =
			'<p data-chunk-id="p0020.0001">Establecer la dirección del socket.</p>' +
			'<p data-chunk-id="p0020.0002">Conocer la dirección de destino.</p>';
		document.body.appendChild(article);

		const p1Text = article.querySelectorAll('p')[0].firstChild as Text;
		const p2Text = article.querySelectorAll('p')[1].firstChild as Text;
		const range = document.createRange();
		range.setStart(p1Text, 11); // "la dirección del socket."
		range.setEnd(p2Text, 20); // "Conocer la dirección"

		const segments = wrapRangeInPlace(range, 'sub sub-aka');

		// Both <p> blocks must remain direct children of <article>, never ripped into a <span>.
		expect(article.children).toHaveLength(2);
		expect(article.children[0].tagName).toBe('P');
		expect(article.children[1].tagName).toBe('P');
		expect(article.querySelector('span p')).toBeNull();

		expect(segments).toHaveLength(2);
		expect(segments[0].chunkId).toBe('p0020.0001');
		expect(segments[0].text).toBe('la dirección del socket.');
		expect(segments[1].chunkId).toBe('p0020.0002');
		expect(segments[1].text).toBe('Conocer la dirección');
		article.remove();
	});

	it('wraps a selection crossing inline formatting and list items without breaking tags', () => {
		const article = document.createElement('article');
		article.innerHTML =
			'<ul class="reader-list" data-chunk-id="p0020.0003">' +
			'<li>Usar las <strong>operaciones</strong> del socket</li>' +
			'<li>Cerrar la conexión</li>' +
			'</ul>';
		document.body.appendChild(article);

		const lis = article.querySelectorAll('li');
		const firstText = lis[0].firstChild as Text;
		const secondText = lis[1].firstChild as Text;
		const range = document.createRange();
		range.setStart(firstText, 5); // "las "
		range.setEnd(secondText, 6); // "Cerrar"

		const segments = wrapRangeInPlace(range, 'sub sub-bronce');

		expect(article.querySelectorAll('li')).toHaveLength(2);
		expect(article.querySelector('span li')).toBeNull();
		expect(article.querySelector('strong')?.textContent).toBe('operaciones');
		expect(segments).toHaveLength(1);
		expect(segments[0].chunkId).toBe('p0020.0003');
		expect(segments[0].spans.length).toBeGreaterThanOrEqual(4);
		article.remove();
	});
});
