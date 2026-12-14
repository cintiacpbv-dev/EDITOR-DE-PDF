# MI PDF · editor de PDF

Editor de PDF web, minimalista y en español. Todo el procesamiento ocurre en el navegador: los documentos nunca se suben a un servidor y no hace falta base de datos.

## Qué puede hacer

**Editar y anotar**
- **Editar texto existente**: haz clic en cualquier línea del PDF y reescríbela. MI PDF detecta el tamaño, la familia tipográfica, el color del texto y el color del papel para que el cambio se integre.
- **Mover imágenes del PDF**: con la herramienta Seleccionar, las imágenes que ya trae el documento se pueden arrastrar, redimensionar o borrar. Al descargar, la imagen original se elimina del archivo (no solo se tapa).
- Añadir texto, resaltar / subrayar / tachar (el resaltado se ajusta letra a letra al texto y queda por debajo de él, como un marcador real), dibujo a mano alzada, rectángulos, elipses, líneas, flechas, notas adhesivas (se exportan como comentarios PDF reales), imágenes (también pegando con Ctrl+V).
- **Firmar**: dibujar, escribir o subir una foto (el fondo blanco se elimina automáticamente). Las firmas se recuerdan en el navegador.
- **Corrector** (tapa con el color del papel) y **Censurar**: al descargar, las páginas con zonas censuradas se convierten en imagen para que el contenido oculto no se pueda recuperar.
- **Formularios**: detecta campos rellenables (texto, casillas, listas, radio) y los rellena y aplana al descargar.

**Organizar (tipo iLovePDF)**
- Unir PDF e imágenes, insertar páginas en blanco, reordenar arrastrando miniaturas, girar, duplicar, eliminar, invertir orden.
- Dividir por rangos (`1-3, 4, 7-fin`), cada página, cada N páginas o extraer las seleccionadas (varios archivos → .zip).
- **Foliar / numerar**: plantillas (`Página {n} de {total}`, `Folio 001`, estilo Bates con prefijo), posición, inicio, dígitos, omitir portada, fondo blanco para escaneos. Vista previa en vivo.
- Marca de agua, comprimir (150 o 100 ppp), exportar páginas como JPG, imágenes a PDF.

**OCR**
- Tesseract 5 con su motor de red neuronal LSTM y modelos *best*, ejecutado en el navegador (WebAssembly). Español, inglés, portugués, francés, alemán, italiano y catalán.
- Crea una capa de texto invisible: el PDF descargado se ve igual pero se puede buscar y copiar. Detecta automáticamente documentos escaneados y lo sugiere.
- El motor y los modelos se sirven desde el propio sitio (`/ocr`), copiados desde npm en cada build por `scripts/copy-ocr-assets.mjs`.

**Detalles inteligentes**
- Paleta de comandos (`Ctrl/⌘ K`) con búsqueda en lenguaje natural («foliar», «unir», «firmar»…).
- Barra contextual sobre el elemento seleccionado, sugerencias automáticas (escaneos, formularios), búsqueda en el documento (incluido el texto del OCR), deshacer/rehacer ilimitado y atajos de teclado (`?`).

## Desarrollo

```bash
npm install
npm run dev      # http://localhost:5173
npm run build    # genera dist/
npm run typecheck
```

## Despliegue en Vercel

1. Importa el repositorio en [vercel.com/new](https://vercel.com/new).
2. Vercel detecta Vite automáticamente (también está en `vercel.json`): comando `npm run build`, carpeta `dist`.
3. Despliega. No hay variables de entorno ni base de datos.

## Tecnología

React 19 + TypeScript + Vite · [pdf.js](https://mozilla.github.io/pdf.js/) para visualizar · [pdf-lib](https://pdf-lib.js.org/) para generar el PDF final · [Tesseract.js](https://tesseract.projectnaptha.com/) para OCR · fflate para los .zip.

## Limitaciones conocidas

- «Editar texto» tapa la línea original y escribe encima con una fuente estándar (Helvetica, Times o Courier); el texto original sigue en el archivo salvo que se use **Censurar**.
- La compresión convierte las páginas en imagen (el texto deja de ser seleccionable); si el resultado no es más pequeño, se conserva el original.
- Los PDF protegidos con contraseña deben desbloquearse antes de abrirlos.
