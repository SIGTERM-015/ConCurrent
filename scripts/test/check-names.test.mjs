import assert from 'node:assert/strict';
import { test } from 'node:test';
import { spanishIn } from '../check-names.mjs';

const names = (path, text) => spanishIn(path, text).map(({ name }) => name);
const SCREEN = 'apps/web/src/screens/New.tsx';
const TEST = 'apps/web/browser/new.test.mjs';

test('finds a Spanish name wherever one can be', () => {
	for (const [path, text, found] of [
		['apps/web/src/screens/Ajustes.tsx', '', ['apps/web/src/screens/Ajustes.tsx']],
		[SCREEN, 'export function NuevaClave() {}', ['NuevaClave']],
		[SCREEN, "const x = { boton: 1 }; type A = 'ruleta' | 'guess';", ['boton', 'ruleta']],
		[SCREEN, "hrefTo('devices', id, 'conexion')", ['conexion']],
		[SCREEN, '<a href={`#/aparatos/${id}`} />', ['#/aparatos/']],
		[SCREEN, "<a class={'row pulsera' + (how === 'ruleta' ? ' hoja' : '')} />", ['pulsera', 'ruleta', 'hoja']],
		[TEST, "page.locator('.row .pulsera').click(); page.locator('.row', { hasText: 'Puesto' })", ['pulsera']],
		[SCREEN, "localStorage.getItem('concurrent-tema')", ['concurrent-tema']],
		[SCREEN, "t(at[0] === 'nombre' ? 'Uno' : 'Dos', 'One')", ['nombre']],
		[TEST, "await shot(page, 'corazon-320'); await shot(page, `oscuro-${size}`);", ['corazon-320', 'oscuro-']],
		[TEST, "init: `localStorage.setItem('concurrent-aparatos', '[]')`", ['concurrent-aparatos']],
		['apps/web/src/styles.css', '.hoja { --fondo: red; }', ['hoja', 'fondo']],
		['apps/web/index.html', "<script>theme = localStorage.getItem('concurrent-tema');</script>", ['concurrent-tema']],
		['docs/architecture.md', 'Open `/?boton` on the phone.', ['`/?boton`']],
		['apps/android/app/src/main/java/A.kt', 'val pulsera = prefs.getString("ultimo", null)', ['pulsera', 'ultimo']],
		['apps/android/app/src/main/res/values-es/strings.xml', '<string name="estado">Parado</string>', ['estado']],
		['apps/worker/migrations/0002_b.sql', "ALTER TABLE devices ADD COLUMN state TEXT CHECK (state IN ('puesto', 'off')); -- la pulsera", ['puesto']],
		['apps/worker/src/a.ts', "db.prepare(`UPDATE audit_log SET outcome='enviado' WHERE id=${id}`); storage.put('pausa', x)", ['enviado', 'pausa']],
		['apps/worker/migrations/0001_a.sql', 'CREATE TABLE aparatos (id TEXT)', ['aparatos']],
	])
		assert.deepEqual(names(path, text), found, text || path);
});

test('leaves alone what people read, prose and what is English too', () => {
	for (const [path, text] of [
		[SCREEN, "t('Aparatos', 'Devices'); t(`${n} pulsaciones`, `${n} bpm`); t(<b>El móvil</b>, <b>The phone</b>); t('hora', 'hour')"],
		[SCREEN, '// The steps of Añadir.\nconst late = via.solo; // hoja'],
		[SCREEN, "const names = { es: 'Español' }; const more = `${n} más`;"],
		[TEST, "await page.getByRole('button', { name: 'Aparatos' }); getByText('Quitar acceso'); it('adds from Aparatos', () => {});"],
		[TEST, "expect(seen).toEqual({ Toque: ['', 'Dura 1 s'] }); getByRole('link', { name: 'privacidad' })"],
		['apps/android/app/src/main/res/values-es/strings.xml', '<string name="state_idle">Parado</string>'],
		['apps/android/app/src/test/java/ATest.kt', 'has("Collar", "Parado") // la pantalla'],
		['docs/architecture.md', 'The button says Aparatos.'],
		['apps/worker/src/page.ts', "const title = spanish ? `${name} te ha invitado` : 'Te han invitado';"],
	])
		assert.deepEqual(names(path, text), [], text);
});
