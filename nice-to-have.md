# Ignit — Ideas & Nice-to-Have (Futuro)

Ideas de producto recopiladas para futuras iteraciones de Ignit (foco en lectura calma, estética editorial, offline-first y crecimiento orgánico).

---

## 1. Crecimiento orgánico y compartir

- **Tarjetas de cita compartibles («Cita de Vigilia»)**: al subrayar un párrafo en el lector, generar una imagen editorial (en paleta `noche-azul` o papel `original`, con título, autor y el sello de Ignit) lista para Instagram Stories, X o WhatsApp.
- **Estanterías / Colecciones compartibles por link**: armar listas curadas (ej. *"5 relatos cortos de ciencia ficción"*, *"Para empezar con sistemas distribuidos"*) con URL pública y tarjeta OpenGraph automática.
- **Página pública de libro con vista previa**: ficha limpia con sinopsis, tiempo estimado de lectura, portada y botón directo al lector.
- **Reseña corta de 1 párrafo («Nota al cerrar»)**: al terminar un libro, invitar a dejar una mini-impresión editorial de 2–3 líneas (sin estrellas numéricas) compartible o publicable en la ficha.

## 2. Retención y hábito de lectura (sin ansiedad)

- **Subrayados y notas al margen (privados + exportables)**: guardar pasajes favoritos, reunirlos en una pestaña *"Cuaderno"* y exportarlos a Markdown / Obsidian / Notion.
- **«Retomar donde dejaste» inteligente**: botón opcional *"¿Dónde había quedado?"* que usa el LLM para generar un recordatorio de 3 líneas de los últimos capítulos leídos (sin spoilers de lo que sigue).
- **Ritmo de lectura sin culpa (anti-racha tóxica)**: registro sereno (ej. *"Leíste 4 días esta semana · 38 min"*) y estimación real de tiempo restante del capítulo.
- **Modo «Lectura en 10 minutos» / Cola corta**: filtro por duración (relatos cortos < 30 min, ensayos, libros largos).

## 3. Experiencia de lectura («Vigilia»)

- **Soporte para EPUB además de PDF**: mejor adaptación en mobile PWA y procesamiento más rápido y limpio.
- **Diccionario / Glosario contextual inline**: seleccionar una palabra o concepto técnico difícil y ver una explicación breve al margen sin salir del lector.
- **Modo audio / Read-aloud (TTS)**: escuchar capítulos sincronizados con la posición de lectura.
- **Marcadores rápidos + búsqueda dentro del libro**: saltar rápidamente a frases o palabras dentro de la obra.

## 4. Comunidad calma

- **Clubes de lectura chicos / Lectura en paralelo**: link privado para leer un mismo libro con 3–10 amigos, viendo por qué capítulo va cada uno y dejando comentarios al final de cada capítulo (sin spoilers para quien va atrás).
- **«Recomendado por la sala» (curaduría editorial)**: sección rotativa semanal de libros destacados del catálogo libre.
- **Notificaciones sutiles (PWA Push / email digest)**: aviso cuando un libro subido queda listo en Vigilia o resumen mensual tranquilo de lecturas y subrayados.

## 5. Calidad de catálogo e infraestructura

- **Detección de duplicados inteligente al subir**: si el libro ya existe limpio y aprobado en el catálogo libre, ofrecer sumarlo directo a la biblioteca personal.
- **Capítulos y tabla de contenidos asistida por IA**: detectar capítulos automáticamente cuando un PDF no trae TOC embebido.
- **Importación rápida por URL o email**: pegar un link a un PDF público (ej. arXiv, dominio público) o enviarlo por correo a una dirección personal.

## 6. Ecosistema e IA (MCP)

- **Servidor MCP para usuarios («Conectá tu biblioteca a tu IA»)**: exponer la biblioteca personal y el catálogo abierto como capa fina sobre la API existente (con token por usuario / OAuth) para que el lector pueda buscar pasajes en sus PDFs ya procesados, consultar subrayados/notas/léxico y pedir resúmenes por capítulo citando páginas exactas desde Claude, Cursor o Antigravity.
- **MCP interno de curación**: herramientas para revisar la cola de publicaciones pendientes, inspeccionar chunks con ruido y aprobar o rechazar libros desde el asistente sin entrar al panel `/admin`.

---

## Top 3 sugerido post-legalización

1. **Tarjetas de cita compartibles + Subrayados**
2. **Soporte EPUB**
3. **Detección de duplicados + Colecciones compartibles**
