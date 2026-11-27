IMPORTANTE:

- NO uses ngrok ni ningún proxy de tunelización. El desarrollo local se hará en http://localhost (que cuenta como contexto seguro) con un servidor estático simple (por ejemplo `npx serve` o `http-server`), y la versión final se desplegará en un hosting en la nube con HTTPS.
- Usa HTML5, CSS3 y JavaScript vanilla (ES6+ con módulos). Sin frameworks pesados, salvo que sea estrictamente necesario.

REQUERIMIENTOS TÉCNICOS OBLIGATORIOS:
1. Arquitectura desacoplada (headless): el front-end opera de forma autónoma de cualquier base de datos externa. Si necesitas un backend, hazlo mínimo y simulado (mock API con endpoints REST en JSON) totalmente separado del front-end.
2. PROHIBIDO usar localStorage o sessionStorage u otras APIs síncronas bloqueantes. Toda persistencia local debe ser asíncrona (Cache API + IndexedDB).
3. Debe poder alcanzar mínimo 90/100 en la sección PWA de Google Lighthouse con throttling 3G.

Entrega el código organizado por SPRINTS. Para cada sprint indica primero la estructura de carpetas/archivos y luego el código completo de cada archivo, con comentarios breves en español explicando las partes clave.

=== SPRINT 1 (base necesaria para que lo demás funcione) ===
- Estructura del proyecto.
- index.html con Application Shell inmutable (header, área de contenido dinámico, barra de navegación inferior, formulario de reporte, lista de reportes).
- manifest.json completo (name, short_name, start_url, display standalone, theme_color, background_color, orientation, scope, íconos 192x192 y 512x512 con propósito "any" y "maskable").
- styles.css responsivo, mobile-first.
- Instrucciones de una línea para levantar el servidor local en localhost.

=== SPRINT 2: Core, Service Workers y Renderizado ===
- sw.js en la raíz del proyecto con scope global "/".
- Escuchadores de ciclo de vida: `install` (precache del shell con Cache API), `activate` (limpieza de cachés antiguas con versionado) y uso de `self.skipWaiting()` y `clients.claim()`.
- Registro del Service Worker en app.js con detección de actualizaciones.
- Íconos adaptativos (Maskable Icons) referenciados en el manifest, y meta tags para splash screen y home-screen (incluyendo las de iOS).
- Renderizado mixto: Client-Side Rendering para la interacción de la app (lista y formulario) e inyección estática de placeholders estructurales (skeleton screens) en el HTML para que se vea contenido inmediato.

=== SPRINT 3: Persistencia Offline, Sincronización y Hardware ===
- Dualidad de almacenamiento: Cache API para recursos inmutables del shell e IndexedDB (con un wrapper en módulo db.js usando promesas/async-await) para guardar reportes JSON y fotos (como Blob).
- API de Geolocalización: capturar latitud, longitud y precisión al crear un reporte, con manejo de errores (permiso denegado, timeout, sin señal GPS).
- API de la Cámara: capturar evidencia visual con `getUserMedia` (con fallback a `<input type="file" accept="image/*" capture="environment">`), mostrar vista previa y guardar la foto en IndexedDB.
- Estrategia de red Network-First con fallback local (caché/IndexedDB) para las peticiones a la API.
- Background Sync: registrar un tag de sincronización al guardar reportes sin conexión y, en el evento `sync` del Service Worker, enviar automáticamente los reportes pendientes al endpoint y marcarlos como sincronizados. Incluir fallback para navegadores sin soporte (reintento al evento `online`).
- Indicador visual de estado de conexión (online/offline) y de reportes pendientes de sincronizar.
- El flujo completo (arrancar la app, capturar coordenadas, tomar foto, guardar reporte) debe funcionar con el dispositivo en Modo Avión.

=== SPRINT 4: Notificaciones Push, Auditoría y Despliegue ===
- Notificaciones Push: solicitud de permiso, suscripción con la Push API y VAPID, manejo del evento `push` y `notificationclick` en el Service Worker para avisar cuando un reporte cambie a estado "solucionado".
- Servidor mínimo en Node.js (Express) con `web-push` que guarde suscripciones, reciba reportes y permita enviar una notificación de prueba.
- Optimizaciones para Lighthouse: meta viewport, theme-color, página offline de respaldo (offline.html), compresión/lazy loading, contraste y etiquetas de accesibilidad (aria-labels, labels en formularios, alt en imágenes).
- Archivos de configuración listos para desplegar en un hosting con HTTPS (por ejemplo Netlify, Vercel o Firebase Hosting), incluyendo cabeceras de caché adecuadas para sw.js (sin caché) y archivos estáticos.
- Un .gitignore y un README.md corto con solo los comandos de instalación, ejecución local y despliegue.


## Backend en Docker

El backend (Express + estáticos + API mock + Web Push) se empaqueta con `Dockerfile` y `docker-compose.yml`.

```bash
cp .env.example .env          # opcional: fija VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY
npm run docker:build          # docker compose build
npm run docker:up             # docker compose up -d  → http://localhost:8080
npm run docker:logs           # logs en vivo
npm run docker:down           # detener y eliminar
```

- El contenedor escucha en el puerto 8080; `APP_PORT` en `.env` cambia el puerto del host.
- `server/data` se monta como volumen: reportes y suscripciones push sobreviven a reinicios.
- Ejecuta como usuario `node` (no root) e incluye `HEALTHCHECK` contra `/api/health`.
- Sin claves VAPID en `.env`, el servidor genera unas por sesión y las suscripciones push dejan de valer al reiniciar. Genera un par estable con `npx web-push generate-vapid-keys`.

## Documentación

Documento único en Word (editable): **`docs/CivicGuard_Documentacion_Tecnica.docx`**

Incluye portada, índice automático y tres partes: I) configuración del entorno, II) ciclo de vida del Service Worker y III) plan de pruebas y despliegue. Se regenera con:

```bash
pip install python-docx        # solo la primera vez
npm run docs
```


Actúa como un ingeniero de software senior y redactor técnico. Necesito redactar la documentación técnica en español, con tono académico-profesional, del proyecto "CivicGuard PWA" (Sistema de Gestión de Emergencias e Incidencias en Infraestructura Urbana), de la Ingeniería en Desarrollo y Gestión de Software.

Basa TODO el contenido en el código fuente que te comparto a continuación. No inventes funciones, métricas ni resultados que no estén en el código o en los datos que te proporcione. Si falta información, déjala marcada como [COMPLETAR: descripción de lo que falta].

CONTEXTO IMPORTANTE:
- El proyecto NO usa ngrok. El desarrollo local se hace en http://localhost (contexto seguro), con un servidor estático local, y la versión final se despliega en un hosting en la nube con HTTPS.
- Requisitos del proyecto: arquitectura desacoplada (headless), prohibido localStorage (solo Cache API e IndexedDB), puntaje mínimo de 90/100 en la sección PWA de Google Lighthouse con throttling 3G.

Genera los siguientes tres documentos, cada uno bajo su propio título:

=== DOCUMENTO 1: Reporte de Configuración del Entorno ===
Incluye:
1. Bitácora de herramientas utilizadas (editor, Node.js, servidor local, navegador, DevTools, control de versiones) con su versión y propósito.
2. Parámetros del entorno local: puerto de desarrollo, comando para levantar el servidor, y justificación de que localhost es un contexto seguro para Service Workers.
3. Estrategia de supresión de cachés HTTP clásicas durante el desarrollo (DevTools > "Disable cache", "Update on reload", cabeceras Cache-Control: no-store/no-cache en el servidor local) y cómo se controla la caché del Service Worker con versionado.
4. Validación del contexto seguro (comprobación de window.isSecureContext, registro exitoso del SW, verificación en la pestaña Application).
5. Pruebas en dispositivo móvil real SIN ngrok (por ejemplo, depuración remota por USB con chrome://inspect y reenvío de puertos, o acceso por red local), indicando pasos.
Formato: texto estructurado con tablas donde ayuden.

=== DOCUMENTO 2: Mapeo del Ciclo de Vida del Service Worker ===
Analiza mi sw.js y documenta:
1. Diagrama de texto del ciclo de vida (registro → install → waiting → activate → fetch).
2. Explicación de cada evento asíncrono usado: `install` (qué se precachea), `activate` (limpieza de cachés antiguas), uso de `self.skipWaiting()` y `clients.claim()`, y los eventos `fetch`, `sync` y `push`.
3. Tabla con: evento, función del código, línea o fragmento relevante, estrategia de caché aplicada (Cache-First para el shell, Network-First con fallback local para la API).
4. Explicación del scope y por qué el sw.js está en la raíz.
5. Cómo se maneja el control seguro del estado de espera.

=== DOCUMENTO 3: Reporte del Plan de Pruebas y Despliegue ===
Incluye:
1. Plan de pruebas: casos de prueba en formato tabla (ID, descripción, pasos, resultado esperado, resultado obtenido [COMPLETAR], estado), cubriendo: instalación de la PWA, funcionamiento en Modo Avión, geolocalización, captura de cámara, almacenamiento en IndexedDB, Background Sync, notificaciones push y actualización del Service Worker.
2. Auditoría con Google Lighthouse: tabla de métricas (Rendimiento, Accesibilidad, Mejores prácticas, SEO y checklist PWA) con los valores que te proporcione, bajo throttling 3G. Indica si se cumple el mínimo de 90/100 en PWA y, si no, recomienda correcciones.
3. Informe de resultados y análisis de hallazgos.
4. Proceso de despliegue: hosting utilizado, pasos de publicación, configuración de HTTPS/SSL-TLS y cabeceras.
5. URL pública con HTTPS: [COMPLETAR] y enlace al repositorio: [COMPLETAR].
6. Conclusiones y trabajo futuro.

FORMATO DE ENTREGA:
- Entrégame cada documento por separado, en Markdown limpio, listo para pasar a Word.
- Usa tablas donde corresponda y evita relleno innecesario.
- Al final de cada documento, lista los campos [COMPLETAR] que debo llenar con datos reales.
- Haz primero el DOCUMENTO 1 y espera mi confirmación para continuar con el 2 y el 3.

CÓDIGO / DATOS:
[Pega aquí tus archivos y los resultados de Lighthouse]