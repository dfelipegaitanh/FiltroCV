# FiltroCV

Evaluador de hojas de vida que compara tu currículum (PDF, Word o texto plano) contra los requisitos de una vacante para calcular el porcentaje de coincidencia con filtros ATS, detectar palabras clave faltantes y generar recomendaciones accionables por sección usando Google Gemini.

## ¿Qué hace?

1. **Lectura local de tu hoja de vida (`src/lib/documentParser.ts`)**
   - Soporta archivos `.pdf` (con `pdfjs-dist`), `.docx` (con `mammoth`), `.txt` / `.md` o texto pegado directamente en el navegador.
   - Incluye un currículum y palabras clave de ejemplo (*Try sample*) para probar la herramienta de inmediato.
   - *Nota:* No soporta archivos `.doc` heredados ni PDFs escaneados como imagen sin texto seleccionable.

2. **Extracción de requisitos de la vacante (`src/components/KeywordInput.tsx`, `POST /api/extract-job-keywords`)**
   - **Manual:** Ingresa palabras clave separadas por comas, punto y coma o saltos de línea, o usa los presets integrados (*Web Development*, *Data & BI*, *Digital Marketing*).
   - **Texto de oferta:** Pega la descripción de la vacante (mínimo 20 caracteres) para que Gemini extraiga título del cargo, empresa, resumen y entre 8 y 15 palabras clave técnicas.
   - **URL de oferta:** Ingresa una URL pública (`http://` o `https://`) para analizar la vacante mediante Gemini URL Context (con validación contra hosts privados o locales).

3. **Evaluación de coincidencia y diagnóstico (`src/lib/keywordMatcher.ts`, `src/lib/resumeAdvisor.ts`, `POST /api/analyze-cv`)**
   - Normaliza mayúsculas y tildes, calcula el porcentaje de coincidencia contra un umbral configurable (`60%` a `90%`) y clasifica el ajuste (*Good fit*, *Partial fit*, *Not a match yet*).
   - Muestra fragmentos de contexto y resalta las palabras clave encontradas dentro del texto extraído del documento.
   - Evalúa variables estructurales locales (*Structure*, *Impact & metrics*, *Writing*, *Length & contact*) y genera un diagnóstico profundo con Gemini organizado por secciones (*Professional Summary*, *Work Experience*, *Technical Skills*, *Projects & Certifications*, *Education & Contact*) con textos sugeridos listos para copiar.

## Stack técnico

- **Frontend:** React 19, TypeScript, Vite 8, Tailwind CSS v4, Lucide Icons, `pdfjs-dist`, `mammoth`
- **Backend:** Express 4, `@google/genai`, `dotenv`, `tsx`

## Requisitos previos

- **Node.js** (v20 o superior recomendado) y **npm** (o **Bun**, ya que el proyecto incluye `bun.lock`)
- Una **API Key de Google Gemini** (necesaria para la extracción de vacantes por texto/URL y el diagnóstico con IA)

## Instalación y uso local

1. **Clonar el repositorio**

   ```bash
   git clone https://github.com/dfelipegaitanh/FiltroCV.git
   cd FiltroCV
   ```

2. **Instalar dependencias**

   ```bash
   npm install
   ```
   *(O con Bun: `bun install`)*

3. **Configurar variables de entorno**

   Crea un archivo `.env` a partir de `.env.example`:

   ```bash
   cp .env.example .env
   ```

   Edita `.env` y asigna tu clave de Gemini:

   ```env
   GEMINI_API_KEY="tu_api_key_de_gemini"
   # Opcional: puerto del servidor (por defecto 3000)
   # PORT=3000
   ```

4. **Ejecutar en desarrollo**

   ```bash
   npm run dev
   ```

   Esto inicia el servidor Express en `http://localhost:3000` junto con Vite en modo middleware para el frontend.

## Scripts disponibles

| Script | Comando | Descripción |
| --- | --- | --- |
| `npm run dev` | `tsx server.ts` | Inicia el servidor de desarrollo (Express + Vite) en el puerto `3000` (o `PORT`). |
| `npm run build` | `vite build` | Compila el frontend de producción en `dist/`. |
| `npm run preview` | `vite preview` | Previsualiza el build de Vite. |
| `npm run lint` | `tsc --noEmit` | Verifica tipos de TypeScript sin emitir archivos. |
| `npm run clean` | `rm -rf dist server.js` | Elimina los artefactos generados de compilación. |

Para servir el build de producción tras ejecutar `npm run build`:

```bash
NODE_ENV=production npx tsx server.ts
```

## Estructura principal

```text
├── server.ts                  # Servidor Express + endpoints /api/extract-job-keywords y /api/analyze-cv
├── index.html                 # Punto de entrada HTML
├── .env.example               # Plantilla de variables de entorno
├── package.json               # Dependencias y scripts
└── src/
    ├── App.tsx                # Flujo principal de carga, requisitos y reporte
    ├── components/
    │   ├── ResumeUpload.tsx   # Carga de archivo (PDF/DOCX/TXT) o texto pegado
    │   ├── KeywordInput.tsx   # Entrada manual, texto de oferta o URL
    │   └── EvaluationReport.tsx # Reporte de puntaje, palabras clave y sugerencias por sección
    └── lib/
        ├── documentParser.ts  # Extracción de texto en el navegador (pdfjs-dist, mammoth)
        ├── keywordMatcher.ts  # Motor de coincidencia y resaltado de palabras clave
        ├── resumeAdvisor.ts   # Chequeo local de estructura y sugerencias de respaldo
        └── apiClient.ts       # Cliente HTTP hacia el backend Express
```
