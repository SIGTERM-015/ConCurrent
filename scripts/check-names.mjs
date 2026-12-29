// Names in the code are English: files, identifiers, addresses, saved keys and values, classes, screenshots. What people
// read is in two languages, and is not looked at: the texts inside t(es, en), prose, and what the tests expect to read.
//   node scripts/check-names.mjs     prints each Spanish name with its place, and exits 1 when there is any
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const root = new URL('../', import.meta.url);
const ts = createRequire(new URL('apps/web/package.json', root))('typescript');

/** Without accents. Not here: what is also a word in English, such as `late`, `via`, `solo` or `dice`. */
const SPANISH = new Set(
	`abajo abierta abierto abre abrir acabar acceder accion acceso accesos aceptar activa activada activado activar actualizar
	adivina ahora ajena ajeno ajuste ajustes algo alguien algun alguno algunos alta alto anadir anclaje anillo anillos anterior
	antes anulado anular anuncio apagada apagado aparato aparatos aparecer aqui arrancando arrastrar arrastre arriba aspecto
	atajo atardecer autorizacion autorizar avanzado avisa avisar aviso avisos ayer ayuda azar azul baja bajada bajar bajo banda
	bandas barra bienvenida bloqueada bloqueadas bloqueado bloqueo borrado borrar boton botones brazo buena bueno buscando buscar
	cabecera cada caduca caducado caja cambia cambiar cambio cancelar cansado carga cargado cargando cargar casa cerca cerrado
	cerrar cielo clave claves codigo codigos cola coleccion compartido compartidos compartir comprobar condiciones conecta
	conectada conectado conectar conexion conexiones confirmar conocido contacto contador contrasena copiar corazon correo cortado
	corto creado crear cuadro cual cualquier cuando cuanto cuenta cuentas cuerda cuerpo dato datos debajo dedo dejar demasiado dentro
	derecha desactivar desbloquear descarga descargar desconectado desconocida desconocido desde deslizar despues desvincular
	detalle detalles detenido dia dias dibujar direccion donde duracion electro ejemplo elegido elegir eliminar empezar encendido encima
	encontrado entrada entrar enlace enlaces enviado enviando enviar envio equipo escalon escalones escribir escritorio espacio espacios espera
	esperar esta estado estados estrecho estrella estrellas etiqueta etiquetas exacto falla fallo falta fecha fechas fiesta fijo
	filas flecha flechas fondo formulario fuera fuerte fuerza funcion generales gente grande grupo guardado guardar guia hacer
	hasta hecho hechos hola hoja hojas hora horario horarios horas hoy huella identificador idioma idiomas iguales imagen inicio
	integracion integraciones intensidad interruptor invita invitacion invitaciones invitada invitadas invitado invitados invitar
	izquierda juego juegos jugar juntar junto juntos lado lapiz largo latido latidos leer lejos letra letras limite limites linea
	lineas lista listo llave llamada llegar lleva llevas luces luego luna luz malo mando mano mantener marcado marcar marcha mas
	maximo mayor mejor menos mensaje mensajes mientras minimo minuto minutos mirar mitad modo modos momento mostrar motivo mover
	movil moviles mucho muchos muestra muneca nada nadie navegador ninguno ningun nivel niveles noche nombre nombres 
	notificacion notificaciones nueva nuevas nuevo nuevos numero numeros nunca ocupado ofrecida ola orden ordenador ordenes oscuro
	otra otras otro otros pagina paginas palabra pantalla pantallas parada parado parar pasa pasar paso pasos pausa pausas pedido
	pedir pequeno perdida perdido permiso permisos permitido permitir pero persona personas pestana pestanas poner posicion
	preferida pregunta primera primero privacidad probar programa programas propia propio propios proveedor prueba pruebas publico
	puerta puerto puesta puesto puestos pulsacion pulsaciones pulsando pulsar pulsera pulseras pulso punto puntos quien quitado
	quitar rango raton reanudar rechazado recibir reconectar recuperado reintentar reloj repetido responde respuesta resultado ritmo ritmos
	rojo rueda ruleta sacar sala salida salir segundo segundos seguido seguir seguridad seleccion sesion siempre siguiente
	silencio simulador sonido subida subidas subir sube suelta suyo tambien tarde tecla teclado telefono tema temas texto textos
	tiempo tipo tipos titulo tobillera tobillo tocado tocar todas todavia todos toque toques trabajo tuyo ultima ultimo
	unida uso usos usuario usuarios vacia vacio valor valores varios velocidad ventana ventanas verde vias vibracion vibrando vibrar vieja
	viejo volver vuelta vuelve zona zonas
		calma emparejado emparejar firme intenso leve lidera medias muestras plegado quita sigue suave vibra vibrado`
		.split(/\s+/)
		.filter((word) => /^[a-z]+$/.test(word)),
);

/** Who has to say the old names, or this list. */
const SAYS_THEM = /^(scripts\/check-names\.mjs$|scripts\/test\/check-names\.test\.mjs$|apps\/web\/(src|browser)\/old-names\.)/;
const BINARY = /\.(png|jpe?g|webp|svg|ico|jar|woff2?|bat)$|(^|\/)(pnpm-lock\.yaml|LICENSE|gradlew)$/;
const CODE = /\.(tsx?|mts|cts|[mc]?js)$/;
const isTest = (path) => /(^|\/)(test|browser|androidTest)\/|\.test\./.test(path);
/** In lower case like a name, but it is what a test reads on the screen. */
const READ = new Set(['hora', 'minuto', 'privacidad']);

const plain = (text) => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
export const spanishWords = (name) =>
	plain(name)
		.replace(/([a-z0-9])([A-Z])/g, '$1 $2')
		.toLowerCase()
		.split(/[^a-z]+/)
		.filter((word) => SPANISH.has(word));

/** Whether it is prose, or a word on the screen. In the tests those begin with a capital, as they do there. */
const isText = (raw, path, shot) => /\S\s+\S/.test(raw) || /[^\x00-\x7f]/.test(raw) || (isTest(path) && (/^[^a-zA-Z]*[A-Z]/.test(raw) || (READ.has(raw) && !shot)));
/** What the database is asked, whose tables, columns and values are names too. */
const SQL = /\b(SELECT|INSERT INTO|UPDATE|DELETE FROM|WHERE|SET|CASE|VALUES|json_\w+)\b/;
/** The names that prose or a script in a string may have in it: a key of the storage, or an address. */
const INSIDE = /concurrent[-.][\w.-]+|#\/[\w%/.-]+/g;

/**
 * Every name of a file and, with `prose`, the comments and the titles of the tests, which are not names but talk about them. `start` and
 * `end` are where it is, without quotes. `bound` says that the identifier stands for something here, and is not the key of
 * an object. Classes and selectors are looked at one by one: with a space between them they would pass for prose.
 */
export function namesOf(path, text, { prose = false } = {}) {
	if (!CODE.test(path)) return namesAround(path, text);
	const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, path.endsWith('x') ? ts.ScriptKind.TSX : undefined);
	const found = [];
	const add = (kind, start, end, more) => found.push({ kind, text: text.slice(start, end), start, end, ...more });

	const string = (node, { said, shot, classes, selector }) => {
		const start = node.getStart(source) + 1;
		const end = node.getEnd() - (node.kind === ts.SyntaxKind.TemplateHead || node.kind === ts.SyntaxKind.TemplateMiddle ? 2 : 1);
		const raw = text.slice(start, end);
		const { parent } = node;
		if ((ts.isImportDeclaration(parent) || ts.isExportDeclaration(parent) || ts.isExternalModuleReference(parent) || (ts.isCallExpression(parent) && (parent.expression.kind === ts.SyntaxKind.ImportKeyword || /^vi\.\w*[mM]ock$/.test(parent.expression.getText(source))))) && raw.startsWith('.')) return add('import', start, end);
		if (classes) for (const one of raw.matchAll(/[\w-]+/g)) add('string', start + one.index, start + one.index + one[0].length, { shot: false });
		else if (selector) for (const one of raw.matchAll(/(?<=[.#])[a-zA-Z][\w-]*/g)) add('string', start + one.index, start + one.index + one[0].length, { shot: false });
		else if (SQL.test(raw) && path.startsWith('apps/worker/')) for (const one of raw.matchAll(/[a-zA-Z_]\w*/g)) add('string', start + one.index, start + one.index + one[0].length, { shot: false });
		else if (said || isText(raw, path, shot)) for (const one of raw.matchAll(INSIDE)) add('string', start + one.index, start + one.index + one[0].length, { shot: false });
		else add('string', start, end, { shot });
	};
	const visit = (node, at) => {
		if (ts.isIdentifier(node)) {
			const { parent } = node;
			const key = (ts.isPropertyAccessExpression(parent) && parent.name === node) || (ts.isBindingElement(parent) && parent.propertyName === node) || (ts.isQualifiedName(parent) && parent.right === node) || ((ts.isPropertyAssignment(parent) || ts.isPropertySignature(parent) || ts.isPropertyDeclaration(parent) || ts.isMethodDeclaration(parent) || ts.isJsxAttribute(parent)) && parent.name === node);
			// A table of what each word on the screen should say.
			if (key && isTest(path) && /^[A-Z]/.test(node.text)) return;
			add('identifier', node.getStart(source), node.getEnd(), { bound: !key });
		} else if (ts.isStringLiteralLike(node) || ts.isTemplateHead(node) || ts.isTemplateMiddleOrTemplateTail(node)) string(node, at);
		else if (ts.isCallExpression(node)) {
			const called = node.expression.getText(source);
			visit(node.expression, at);
			node.arguments.forEach((one, i) => {
				if (i === 0 && /^(it|test|describe)(\.\w+)*$/.test(called) && (ts.isStringLiteralLike(one) || ts.isTemplateExpression(one))) {
					if (prose) add('title', one.getStart(source) + 1, one.getEnd() - 1);
					return;
				}
				visit(one, { ...at, said: at.said || called === 't', shot: at.shot || (called === 'shot' && i === 1), selector: i === 0 && /(^|\.)(locator|querySelector(All)?|closest|matches)$/.test(called) });
			});
			node.typeArguments?.forEach((one) => visit(one, at));
		} else if (ts.isJsxAttribute(node) && /^(class|id|aria-labelledby|aria-describedby|for)$/.test(node.name.getText(source))) ts.forEachChild(node, (child) => visit(child, { ...at, classes: true }));
		else if (ts.isBinaryExpression(node) && /^[!=]==?$/.test(node.operatorToken.getText(source))) for (const side of [node.left, node.right]) visit(side, { ...at, said: false, classes: false });
		else ts.forEachChild(node, (child) => visit(child, at));
	};
	visit(source, { said: false, shot: false, classes: false, selector: false });

	const seen = new Set();
	const comments = (node) => {
		if (!ts.isJsxText(node))
			for (const { pos, end } of [...(ts.getLeadingCommentRanges(text, node.pos) ?? []), ...(ts.getTrailingCommentRanges(text, node.end) ?? [])])
				if (!seen.has(pos)) {
					seen.add(pos);
					add('comment', pos, end);
				}
		for (const child of node.getChildren(source)) comments(child);
	};
	if (prose) comments(source);
	return found;
}

/** The files that are not TypeScript or JavaScript. */
function namesAround(path, text) {
	const found = [];
	const each = (pattern, kind = 'string', inside = text, from = 0) => {
		for (const one of inside.matchAll(pattern)) found.push({ kind, text: one[0], start: from + one.index, end: from + one.index + one[0].length });
	};
	each(INSIDE);
	if (/\.(md|mdx|astro)$/.test(path)) each(/`[^`\n]+`/g);
	else if (/\.css$/.test(path)) {
		each(/\/\*[^]*?\*\//g, 'comment');
		each(/(?<=[.#]|--|@keyframes )[a-zA-Z][\w-]*/g, 'class', blank(text, /\/\*[^]*?\*\/|url\([^)]*\)/g));
	} else if (/\.kts?$/.test(path)) {
		const code = blank(text, /\/\*[^]*?\*\/|(?<![:"])\/\/.*/g);
		each(/\b[a-zA-Z_]\w*/g, 'identifier', blank(code, /"""[^]*?"""|"(?:\\.|[^"\\\n])*"/g));
		each(/(?<=")[a-z][\w./-]*(?=")/g, 'string', code);
	} else if (/\.xml$/.test(path)) each(/(?<=name=")[\w.-]+/g, 'string');
	else if (/\.sql$/.test(path)) each(/\b[a-zA-Z_]\w*/g, 'string', blank(text, /--.*/g));
	else if (/\.(ya?ml|sh|html|json|webmanifest|toml)$/.test(path)) each(/\b[a-zA-Z_][\w-]*/g, 'string');
	return found;
}
/** The same length, so that what is left stays where it was. */
const blank = (text, pattern) => text.replace(pattern, (one) => one.replace(/[^\n]/g, ' '));

/** The Spanish names of one file, once each. */
export function spanishIn(path, text) {
	const found = spanishWords(path).length ? [{ line: 0, name: path }] : [];
	const seen = new Set();
	for (const { kind, text: name, start } of namesOf(path, text)) {
		if (kind === 'comment' || kind === 'title' || kind === 'import' || seen.has(name) || !spanishWords(name).length) continue;
		seen.add(name);
		found.push({ line: text.slice(0, start).split('\n').length, name });
	}
	return found;
}

export const filesOf = (cwd = fileURLToPath(root)) =>
	execFileSync('git', ['ls-files', '-co', '--exclude-standard'], { cwd, encoding: 'utf8' })
		.split('\n')
		.filter((path) => path && !BINARY.test(path) && !SAYS_THEM.test(path) && existsSync(new URL(path, root)));

if (process.argv[1] === fileURLToPath(import.meta.url)) {
	let count = 0;
	for (const path of filesOf())
		for (const { line, name } of spanishIn(path, readFileSync(new URL(path, root), 'utf8'))) {
			count++;
			console.error(line ? `${path}:${line}  ${name}` : `${path}  (its own name)`);
		}
	if (count) {
		console.error(`\n${count} names are in Spanish. Code, addresses, keys and file names are in English.`);
		process.exit(1);
	}
}
