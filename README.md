# CuidaTope

**CuidaTope** es una aplicación web progresiva (PWA) **100% offline** para el autocontrol personal de facturación dentro del régimen del **Monotributo (ARCA, Argentina)**. Permite escanear códigos QR de comprobantes electrónicos (**RG 4892**), importar historial desde CSV y calcular en tiempo real el acumulado móvil de los últimos 365 días sin enviar datos fuera del dispositivo.

---

## Características principales

* **Escáner QR 100% local:** Lectura desde cámara en tiempo real (con soporte de linterna y guía de encuadre), carga de imágenes y extracción automática desde facturas en formato **PDF** sin subir archivos a servidores externos.
* **Importación masiva CSV:** Compatible con exportaciones de *"Mis Comprobantes Emitidos"* de ARCA, con soporte para Notas de Crédito con signo negativo y detección automática de comprobantes de terceros (*Recibidos*).
* **Cálculo de ventana móvil (365 días) y pre-vuelo:**
  * Deduplicación automática por comprobante (`CUIT + Punto de Venta + Tipo + Número`).
  * Descuento automático de **Notas de Crédito** (`sign: -1`) y conversión de comprobantes en moneda extranjera (`importe × ctz`).
  * Calculadora **"¿Puedo emitir esta factura hoy?"**, alivio próximo a 30/60/90 días, cupo mensual promedio seguro y anualización proporcional para actividades con menos de 12 meses.
  * Auditoría local automática (saltos de correlatividad, posibles dobles emisiones en el día y Notas de Crédito en moneda extranjera).
  * Gráfico mensual interactivo con vista alternativa en **tabla accesible**.
* **Escudo anti-recategorización de oficio:** Conciliación local de acreditaciones en billeteras/bancos (netas de transferencias propias/préstamos) y control de compras y gastos personales frente al tope legal del **40% / 80%**.
* **Simulador de recategorización:** Evalúa los 4 parámetros oficiales (ingresos brutos, superficie afectada, energía eléctrica y alquileres devengados) sobre la ventana 365d o el período cerrado de febrero/agosto, con proyector de ajuste por **IPC**, alícuota opcional de **IIBB provincial** y gestor de escalas JSON personalizables.
* **Privacidad, reporte y portabilidad:**
  * Almacenamiento exclusivo en el navegador (`IndexedDB`) con solicitud de persistencia (`Storage Persist`) y set de datos de ejemplo para prueba rápida.
  * Modo privacidad en pantalla, bloqueo opcional mediante PIN local (PBKDF2 / Web Crypto API) y resumen listo para copiar o descargar para tu contador.
  * Exportación e importación de respaldos portables en **JSON** y planillas **CSV** listas para Excel.

---

## Stack tecnológico

* **Interfaz y compilación:** Svelte 5, TypeScript, Tailwind CSS v4, Vite 8
* **PWA y caché offline:** `vite-plugin-pwa` (Workbox), `lucide-svelte`
* **Decodificación QR y PDF:** `barcode-detector`, `zxing-wasm` (binario `.wasm` autoalojado en `/public/wasm/`), `pdfjs-dist`
* **Persistencia y validación:** Dexie v4 (`IndexedDB`), Valibot, Web Crypto API

---

## Inicio rápido (desarrollo local)

### Requisitos

* Node.js 20 o superior (o Bun)

### Instalación y ejecución

```bash
npm install
npm run dev
```

### Verificación de tipos y compilación de producción

```bash
npm run lint
npm run build
```

Los artefactos generados para producción se emiten en el directorio `dist/`.

---

## Despliegue estático

La aplicación no requiere backend ni variables de entorno en tiempo de ejecución y puede alojarse en cualquier servicio de archivos estáticos con HTTPS (por ejemplo, Cloudflare Pages):

* **Comando de build:** `npm run build`
* **Directorio de salida:** `dist`
* **Cabeceras de seguridad:** `public/_headers` incluye `Strict-Transport-Security`, `Permissions-Policy: camera=(self)` y una `Content-Security-Policy` estricta (`connect-src 'self'`, `wasm-unsafe-eval`) para asegurar ejecución exclusivamente local.

---

## Actualización de escalas y nomencladores

Las tablas públicas del régimen y los códigos de comprobantes se mantienen desacoplados en archivos JSON dentro de `src/data/`:

* `src/data/scales-2026-08.json`: topes anuales, parámetros físicos, cuotas mensuales, precio unitario máximo y vigencia de la escala.
* `src/data/tipo-comprobante.json`: códigos oficiales ARCA y su signo contable (`+1` / `-1`).

---

## Estructura del proyecto

```text
/
├── public/
│   ├── _headers                    # Cabeceras HTTP de seguridad (CSP, Permissions-Policy)
│   ├── apple-touch-icon.png
│   ├── icon.svg
│   ├── pwa-192x192.png
│   ├── pwa-512x512.png
│   ├── pwa-maskable-512x512.png
│   └── wasm/
│       └── zxing_reader.wasm       # Decodificador QR WebAssembly local
├── src/
│   ├── app.css                     # Estilos base y tokens Tailwind CSS v4
│   ├── main.ts                     # Punto de entrada
│   ├── App.svelte                  # Navegación, estado offline/PWA y bloqueo por PIN
│   ├── data/
│   │   ├── scales-2026-08.json     # Escalas vigentes Monotributo ARCA
│   │   └── tipo-comprobante.json   # Tipos de comprobante y signo contable
│   ├── lib/
│   │   ├── arca/
│   │   │   ├── audit.ts            # Auditoría local, resumen contador y escalas JSON
│   │   │   ├── csv-importer.ts     # Importador CSV de Mis Comprobantes
│   │   │   ├── demo-data.ts        # Comprobantes de ejemplo para exploración inicial
│   │   │   ├── fiscal-engine.ts    # Motor 365d, períodos cerrados, billeteras y simulador
│   │   │   ├── format.ts           # Formateo ARS y fechas locales
│   │   │   ├── qr-parser.ts        # Decodificador RG 4892 y validación Mod-11
│   │   │   └── types.ts            # Definiciones de tipos fiscales
│   │   ├── pwa/
│   │   │   └── state.svelte.ts     # Instalación PWA, guía iOS y estado de red
│   │   ├── scanner/
│   │   │   ├── pdf-qr-reader.ts    # Lectura local de QR en archivos PDF e imágenes
│   │   │   └── qr-detector.ts      # Detección híbrida BarcodeDetector / zxing-wasm
│   │   └── storage/
│   │       ├── backup.ts           # Exportación e importación JSON / CSV
│   │       ├── crypto.ts           # Hash y verificación de PIN local (Web Crypto API)
│   │       └── db.ts               # Esquema IndexedDB (CuidaTopeDB) con Dexie v4
│   └── components/
│       ├── Dashboard.svelte        # Resumen 365d, alertas y evolución mensual SVG
│       ├── InvoiceList.svelte      # Listado, filtros y edición de comprobantes
│       ├── Recategorizer.svelte    # Simulador interactivo de los 4 parámetros
│       ├── ScannerModal.svelte     # Cámara, carga de archivo/PDF e ingreso manual
│       └── SettingsBackup.svelte   # Perfil fiscal, PIN, importación y respaldos
├── index.html
├── package.json
├── tsconfig.json
└── vite.config.ts
```

---

## Privacidad y aviso legal

* **Privacidad por diseño (Ley 25.326):** Todos los comprobantes, importes y configuraciones permanecen exclusivamente en el almacenamiento local del navegador del usuario (`IndexedDB`). No existen servidores propios, cuentas de usuario, solicitudes de Clave Fiscal ni transmisión de datos fiscales por red.
* **Carácter orientativo (Ley 20.488):** Esta herramienta ofrece cálculos informativos personales basados en especificaciones y escalas públicas de ARCA. No realiza liquidaciones impositivas ni presentaciones ante organismos fiscales ni sustituye el asesoramiento de un Contador Público matriculado.
