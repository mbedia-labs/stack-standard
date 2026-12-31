# Estándar de proyecto

Cómo se construye un proyecto: arquitectura, tests, observabilidad, calidad, seguridad, versionado y
documentación. Complementa al [README](README.md) (ramas, Renovate, Node, pnpm, CI). Es la única
fuente de verdad: los repos y los `CLAUDE.md` lo referencian, no lo copian.

## Alcance

| Tipo de repo | Qué aplica |
|---|---|
| Proyecto nuevo con backend (API, Worker con lógica, servicio en Cloud Run) | Todo el documento desde el primer commit. |
| Web sin backend propio (estática, landing) | Todo menos [Backend](#backend-arquitectura-hexagonal), [Datos](#datos) y los umbrales de cobertura por capa. Sentry solo si hay JS de aplicación. |
| Proyecto existente | Adopción por fases, ver [Proyectos existentes](#proyectos-existentes). |

Empezar con la estructura completa es deliberado: añadirla a mitad de un proyecto cuesta mucho más.
Un proyecto nuevo se crea desde la plantilla `mbedia-labs/project-template`, que implementa este
documento con un ejemplo mínimo y el CI montado. Las configs comunes (lefthook, commitlint, gitleaks,
dependency-cruiser, Sentry, pino, cobertura) se copian de ahí; un cambio en ellas se hace primero en la
plantilla.

## Estructura del repo

Monorepo con pnpm workspaces y Turborepo:

```
apps/
  api/          # backend
  web/          # frontend (y otras apps: admin…)
packages/
  contracts/    # esquemas Zod y tipos compartidos de la API; de aquí sale el OpenAPI
  api-client/   # cliente generado desde el OpenAPI
  db/           # esquema, migraciones y acceso a la base de datos
  shared/       # utilidades puras sin dependencias de framework
docs/
  adr/          # decisiones de arquitectura
  runbooks/     # procedimientos de operación
```

- Las tareas (`build`, `test`, `lint`, `typecheck`) se lanzan con `turbo run`, que cachea por paquete.
- TypeScript `strict` en todos los paquetes. ESLint + Prettier.

## Backend: arquitectura hexagonal

El código se agrupa por contexto de negocio (`src/<contexto>/`). Cada contexto tiene cuatro capas:

| Capa | Contiene | Puede importar |
|---|---|---|
| `domain/` | Entidades, objetos de valor y reglas de negocio puras | `domain` y `shared`. Nada de framework, ORM, `fetch`, variables de entorno ni reloj. |
| `application/` | Casos de uso y **puertos** (interfaces de lo que el caso de uso necesita de fuera) | `domain` y `shared` |
| `infrastructure/` | **Adaptadores** que implementan los puertos: repositorios del ORM, clientes HTTP, colas, almacenamiento | `application`, `domain`, `shared` y librerías externas |
| `interface/` | Controladores HTTP, DTO, manejadores de tareas y de colas | `application`, `domain` y `shared`. Nunca `infrastructure`. |

Más `src/shared/` (utilidades puras y los puertos comunes a todos los contextos en
`src/shared/ports/`: reloj, generador de ids, notificación de errores) y `src/platform/` (arranque,
configuración, logger, Sentry, filtro HTTP global y los adaptadores de los puertos comunes).

Reglas:

- Un contexto usa a otro solo a través de sus casos de uso o puertos publicados, nunca de sus tablas
  ni de su `infrastructure`.
- El fichero del módulo (p. ej. `<contexto>.module.ts` en NestJS) es el único que conoce a la vez el
  puerto y su adaptador.
- Todo lo externo va detrás de un puerto: base de datos (un repositorio por agregado y una unidad de
  trabajo para las transacciones), mensajería, almacenamiento, colas, cobros, modelos de IA,
  notificación de errores, reloj y generación de identificadores.
- Errores de dominio tipados (`Result` o clases de error propias), no `throw new Error()` genéricos.
  El `interface/` de cada contexto traduce los suyos a códigos HTTP. Lo no controlado lo recoge un
  filtro global en `platform/`, que responde 500 y avisa por el puerto de notificación de errores.
- Ficheros de más de 500 líneas se parten.
- Fuera de alcance hasta que haya una necesidad concreta: bus de eventos, CQRS, event sourcing.

**Verificación:** `dependency-cruiser` comprueba en CI las reglas de importación de la tabla. Una
importación que las rompa falla el CI.

## Frontend: organización por features

El frontend no lleva puertos y adaptadores: su lógica es sobre todo de presentación. Lo que cuesta
cambiar después es el acceso a la API, y eso es lo que se fija.

```
src/
  app/                 # rutas (Next.js); solo composición
  features/<feature>/  # componentes, hooks, estado y llamadas a la API de esa feature
  shared/              # UI genérica, utilidades, cliente de la API configurado
```

- Una feature no importa de otra; lo común sube a `shared/`.
- Todo acceso a la API pasa por el cliente generado (`packages/api-client`) configurado en un único
  punto de `shared/`. Nada de `fetch` directo.
- La misma configuración de `dependency-cruiser` comprueba en CI las importaciones (feature a feature,
  cliente generado fuera de `shared/`). El `fetch` directo lo prohíbe ESLint (`no-restricted-globals`),
  porque no es una importación.

## Entornos

Tres entornos con nombre fijo en todos los proyectos: `dev`, `stg` y `prod`. Nunca `prd`, `staging`
ni `production`.

| Dónde | Nombre |
|---|---|
| Configs de Doppler | `dev`, `stg`, `prod` |
| Servicios desplegados (p. ej. Cloud Run) | sufijo `-dev`, `-stg`, `-prod` |
| GitHub Environments | `dev`, `stg`, `prod` |
| `SENTRY_ENVIRONMENT` (y su equivalente público en la web) | `dev`, `stg`, `prod` |

El nombre de la config de Doppler es la fuente del entorno: `SENTRY_ENVIRONMENT` tiene el mismo valor,
y la app valida al arrancar que es uno de los tres. `NODE_ENV` no es un nombre de entorno: es el modo
del framework (`development`, `production`, `test`).

## Contrato de la API y validación

- **Zod en todos los límites:** cuerpo, parámetros y respuesta HTTP; variables de entorno al arrancar
  (falla si falta alguna); mensajes de colas; respuestas de servicios externos y de modelos de IA.
- Los esquemas de la API viven en `packages/contracts`. El OpenAPI se genera desde ellos y el cliente
  desde el OpenAPI: un solo esquema valida, tipa y documenta.
- El OpenAPI generado se commitea y el CI falla si no está al día.
- **NestJS 12 o superior:** validación nativa con Standard Schema, sin `nestjs-zod`:
  - Entrada: `StandardSchemaValidationPipe` valida cuerpo, parámetros y query con el esquema que se
    pasa al decorador (`@Body({ schema })`).
  - Salida: `StandardSchemaSerializerInterceptor` valida la respuesta con su esquema y quita lo que el
    esquema no declara. Una respuesta que no lo cumple es un 500.
  - OpenAPI: `@nestjs/swagger` 12 genera OpenAPI 3.0 desde esos mismos esquemas, con componentes con
    nombre.
  - Los errores de validación siguen siendo un 400 con `{ message, error, statusCode }`, donde
    `message` es la lista de errores.
- **NestJS 11:** `nestjs-zod`, solo mientras el proyecto siga en esa versión. Se retira al subir a
  NestJS 12: `nestjs-zod` 5.6.0 solo declara compatibilidad con NestJS 10 y 11.

## Datos

- Migraciones versionadas en el repo, nunca cambios manuales en la base de datos.
- Con datos en producción, cambios de esquema en dos despliegues (*expand/contract*): primero se
  añade lo nuevo y el código usa ambos; en un despliegue posterior se retira lo viejo.
- Multi-tenant: aislamiento con Row Level Security (`FORCE`) desde el primer commit, con un único
  punto de entrada que fija el inquilino y que falla cerrado. Un test impide el acceso que se lo salte.
- `FORCE` no protege a un rol superusuario ni con `BYPASSRLS`: la app se conecta con un rol sin esos
  atributos, y `/ready` lo comprueba y falla si no es así.
- Antes del primer cliente de pago: probar una restauración completa del backup y dejar el
  procedimiento en `docs/runbooks/`.

## Tests

**TDD** en `domain`, `application`, parsers, cálculos con dinero, permisos y aislamiento entre
inquilinos: primero el test que falla, luego el código. No se exige en maquetación, configuración ni
spikes. En repos con GSD se activa `workflow.tdd_mode`.

| Nivel | Qué | Herramienta |
|---|---|---|
| Unitario | `domain` y `application`, con dobles en memoria de los puertos | Vitest |
| Integración | Adaptadores contra servicios reales (base de datos, colas) en contenedor. El aislamiento entre inquilinos siempre contra base de datos real. | Vitest + Testcontainers |
| Componente | Componentes y hooks del frontend, con la API simulada | Vitest + Testing Library + MSW |
| Extremo a extremo | Flujos críticos en el navegador, con comprobación de accesibilidad | Playwright + `@axe-core/playwright` |

**Cobertura** con `@vitest/coverage-v8`, medida por ramas:

- Proyectos nuevos: umbral del 90% de ramas en `**/domain/**` y `**/application/**`, comprobado en CI.
  El resto sin umbral. El código generado se excluye.
- Proyectos existentes: trinquete con `coverage.thresholds.autoUpdate`. El umbral parte de la cobertura
  actual, sube cuando mejora y nunca baja. Cada contexto que pasa a hexagonal hereda el 90%.
- Opcional: mutation testing semanal con Stryker sobre `domain`.

### Tests con Codex

Claude escribe los tests básicos con el código, con el test primero. Al final de cada fase o cambio
grande, Codex completa los que falten:

- Solo añade tests, no cambia el código de producción. Si un test descubre un fallo, lo deja indicado.
- El worker de Claude revisa los tests, los pasa, arregla los fallos que descubran y hace el commit.
- Un test sirve si comprueba comportamiento, no si solo sube el porcentaje.

Se lanza con el envoltorio `codex-coverage`, desde el worktree de la fase y con todo confirmado en git:

```bash
codex-coverage --effort medium -o <informe>.md < encargo.md   # medium o high
```

- **Encargo:** SHA base, ficheros de la fase, cómo se escriben los tests en el repo (con uno de ejemplo)
  y los comportamientos sin cubrir, sacados del informe de cobertura. Fuera del worktree, igual que el
  informe: el envoltorio exige el worktree limpio.
- **Permisos:** Codex escribe solo en ese worktree y en `$TMPDIR`, sin red y sin commits. Sí puede leer
  fuera.
- **Código de salida 3:** Codex ha tocado algo que no es un test. El envoltorio lista los ficheros y no
  deshace nada: lo decide el worker.
- **Código de salida 4:** Codex no ha escrito ningún test. El motivo está en su respuesta, y el worker
  decide: repetir con un encargo más concreto o darlo por cubierto.
- **Aviso sin código de error propio:** si Codex cambia o borra líneas de tests que ya existían, el
  envoltorio lista los ficheros y el worker los revisa antes del commit. Con el código 3 este aviso no
  sale: hay que mirar también los tests.
- Codex no pasa los tests: se lo prohíbe el encargo, no el sandbox.
- Una sola ejecución por worktree a la vez.

## Observabilidad

**Sentry** para errores, en backend y frontend, dentro del plan gratuito:

- Un proyecto de Sentry por app (api, web, admin…), región UE.
- Backend: filtro global que envía solo errores no controlados y 5xx (los 4xx esperados no), más los
  fallos de tareas y colas. El dominio no importa Sentry: va detrás del puerto de notificación de errores.
- Frontend: SDK de navegador.
- Datos personales: `dataCollection` restrictivo (SDK ≥ 11; sustituye a `sendDefaultPii`, y sus
  valores por defecto sí recogen usuario, cookies, cabeceras y cuerpos) y un `beforeSend` que elimina
  datos personales y texto introducido por el usuario. Sin adjuntos. La config es común y vive en la
  plantilla.
- Etiquetas: `environment` (`dev`, `stg` o `prod`, ver [Entornos](#entornos)), `release` (el tag `vX.Y.Z`; si no hay, el SHA) e inquilino si es multi-tenant.
- Cuota: replays apagados y muestreo de trazas bajo al empezar.
- DSN y token de source maps en Doppler. Sentry figura como encargado de tratamiento en los textos legales.

**Logs:** pino en JSON, con un `requestId` que se genera en la entrada, se propaga a todo el log de la
petición y se envía como etiqueta a Sentry. Nada de `console.log` ni del logger de texto del framework.
Cada línea lleva `severity` (`DEBUG`, `INFO`, `WARNING`, `ERROR`, `CRITICAL`) junto al `level` de pino
(`formatters.level`), para que la plataforma de logs filtre y alerte por nivel; sin él, Cloud Logging
lo guarda todo como `DEFAULT`.
La petición se loguea solo como método, ruta sin query string e id: ni query strings ni cabeceras
completas, que pueden llevar tokens o datos personales. Las líneas de dentro de la petición llevan el
`requestId`, no el objeto de la petición.

**Errores con datos de la query:** los errores de ORM o driver llevan valores de la query (teléfonos,
correos…): `DrizzleQueryError` en el mensaje (`params: …`) y en `params`, y el error de Postgres en su
propio mensaje y en `detail`. Todo error sale del proceso reducido por un único helper compartido:

- Un `Error` nuevo, **sin `cause`**: el mensaje principal sin los valores (la SQL se queda, solo lleva
  marcadores), cada causa reducida a su clase (y al SQLSTATE y la restricción si es de driver), y los
  frames del stack original. Sentry manda cada `cause` como un error enlazado con su mensaje en crudo.
- Se reconoce el error por su clase (`instanceof`) o por su forma, nunca por `name`:
  `DrizzleQueryError` no tiene `name` propio.
- Lo usan el adaptador del notificador de errores, el serializador de `err` de pino y el `beforeSend`
  de Sentry, que reduce también lo que el SDK captura por su cuenta (tareas programadas, eventos y colas
  en `@sentry/nestjs`).
- Un error se loguea como `{ err }`. `err.message` o `err.stack` dentro de una llamada al logger lo
  rechaza ESLint en CI; si hace falta el texto, se usa el helper.
- Un test de integración lanza una query real que falla con un dato personal y comprueba que no llega
  ni al log ni a Sentry.
- **Trazas:** con `tracesSampleRate > 0`, Sentry manda spans por un canal aparte que `beforeSend` no
  limpia. `beforeSendSpan`, en la API y en la web, pasa cada span por el mismo saneado:
  - el mensaje de estado de un span fallido (`sentry.status.message`, `status`) queda en su código
    (`internal_error`);
  - se quitan los atributos `db.*` con valores de la query;
  - se quita el selector del elemento de los spans de LCP, INP, CLS y click, y el nombre del span hecho
    con él, porque lleva el `aria-label` o el `title`.

  Un test con un span real del SDK lo cubre.
- **Proveedores externos:** el cuerpo de una respuesta de error puede repetir lo que envió el usuario.
  El error de un cliente HTTP lleva el status y, del cuerpo, solo el código y el tipo de error con forma
  de identificador, nunca el cuerpo en crudo. ESLint rechaza `res.text()` o `res.json()` dentro de un
  `new Error(...)`.

La implementación vive en la plantilla.

**Trazas:** el SDK de Sentry ya funciona sobre OpenTelemetry. Una instrumentación OpenTelemetry propia,
con su backend, solo cuando haya varios servicios que se llamen entre sí o se agote la cuota de Sentry.

**Operación:** endpoints `/health` (el proceso vive) y `/ready` (sus dependencias responden); alta en
el monitor de uptime y en la analítica web.

## Internacionalización

i18n desde el primer commit, con textos en ficheros de mensajes (`next-intl` en Next.js). Nunca textos
fijos en los componentes.

| Proyecto | Principal | Secundarios |
|---|---|---|
| Por defecto | `es` | `en` |
| Proyectos de agencia para clientes en Cataluña | `ca` | `es`, `en` |

Cada proyecto declara su idioma principal en su `AGENTS.md`.

## Calidad en local y en CI

- lefthook con lint-staged en `pre-commit` (formato y lint de lo que cambia) y commitlint en
  `commit-msg`.
- Los hooks se instalan desde el `prepare` raíz, que no hace nada si no hay repo git (build de Docker,
  install sin `.git`): `"prepare": "git rev-parse --git-dir >/dev/null 2>&1 || exit 0; lefthook install"`.
  Nunca `--ignore-scripts` en los Dockerfiles: también se salta los scripts de build permitidos en
  `allowBuilds`.
- commitlint también en CI sobre los commits del PR: los hooks locales se pueden saltar.
- El CI ejecuta los scripts del `package.json` raíz (`pnpm lint`, `pnpm test`…), no `turbo run`
  directamente: si no, se salta lo que el script añade (el lint de los ficheros de la raíz, los tests de
  `scripts/`).
- `node --test` siempre con un patrón explícito entre comillas (`node --test 'scripts/**/*.test.mjs'`),
  nunca con un directorio. Con un directorio, Node ejecuta también cualquier fichero cuyo nombre
  coincida con sus patrones de test (`*-test.*`, `test-*.*`), por ejemplo un script que purga datos de
  prueba.
- Commits convencionales (`feat:`, `fix:`, `docs:`…). De ellos salen la versión y el changelog.
- El CI completo corre en los PR y en cada push a `stg`, una sola vez por commit. El deploy de
  producción que lanza la promoción no lo repite: usa `ci-gate.yml`, que exige el CI de ese commit en
  verde (ver [Deploy sin repetir el CI](README.md#deploy-sin-repetir-el-ci)).
- Los PR de Renovate se saltan los tests pesados (e2e, Playwright); un nocturno los ejecuta en `stg`
  cuando cambian las dependencias (ver [Tests pesados de Renovate, de noche](README.md#tests-pesados-de-renovate-de-noche)).
- Los workflows reutilizables (promoción, `ci-gate`, nocturno de dependencias) corren en `ubuntu-latest`
  salvo que el caller pase su runner propio (`runner`, o `runs_on` en el nocturno). Si la cuenta se queda
  sin minutos de GitHub, se pasa el runner propio (ver [Runner de los workflows reutilizables](README.md#runner-de-los-workflows-reutilizables)).

## Seguridad

- Secretos en Doppler, nunca en el repo. gitleaks en `pre-commit` y en CI.
- Semgrep en CI para análisis estático. CodeQL no: en repos privados exige GitHub Advanced Security.
- SBOM con Syft en cada release, en formato CycloneDX JSON (`cyclonedx-json`, fichero `*.cdx.json`).
- Dependencias con Renovate según el [README](README.md).
- `minimumReleaseAge: 10080` en el `pnpm-workspace.yaml` del repo, nunca solo en la config global, y el
  CI lo comprueba antes de instalar (ver [README](README.md#minimumreleaseage-en-el-ci-y-en-el-lockfile)).

## Versionado y changelog

- Tag `vX.Y.Z` y GitHub Release en cada promoción a producción, con `release: true` en la promoción
  (ver [README](README.md#versionado)). `feat` sube la menor; el resto, el parche; un cambio
  incompatible (`!` o `BREAKING CHANGE`), la mayor (la menor mientras la versión sea `0.x`).
- Los GitHub Releases son la fuente de verdad. `CHANGELOG.md` es un espejo que se regenera solo; no se
  edita a mano.
- El changelog es técnico. Las novedades para clientes se escriben aparte, a mano.
- La versión llega al despliegue (`pass_version: true`) y de ahí a Sentry como `release`.

## Documentación

- `AGENTS.md` es la fuente de las instrucciones para agentes y `CLAUDE.md` solo contiene `@AGENTS.md`.
  En repos con GSD, `claude_md_path: ./AGENTS.md` en `.planning/config.json` hace que el generador
  escriba en `AGENTS.md`; se conserva lo que queda fuera de sus marcadores y no se edita dentro. Sin
  `.claude/CLAUDE.md`, para que no se carguen dos copias. Los dos ficheros se versionan.
- `AGENTS.md` tiene las mismas secciones, en este orden, en todos los repos (las de la plantilla):

  | Sección | Qué recoge |
  |---|---|
  | Idioma principal | Ver [Internacionalización](#internacionalización). |
  | Stack | Apps, paquetes y librerías principales. |
  | Comandos | Instalar, desarrollo, puertas locales (lint, typecheck, tests, build, código generado) y migraciones. |
  | Entornos y despliegue | Workflows de despliegue, URLs de `stg` y `prod`, cómo se comprueba que una versión está desplegada y sirve tráfico, y cómo se accede a la base de datos de `stg` en solo lectura. |
  | Gestor de tareas | Proyecto de Kaneo del repo. Kaneo es el gestor de todos los repos. |
  | Reglas del repo | Reglas propias del dominio y del producto: qué datos son intocables, qué no se publica, con qué cuentas o destinos se prueba. |
  | Ejecución autónoma (GSD) | El texto de la plantilla, sin cambios. |
  | Excepciones al estándar | Cada una con la regla, el motivo y el ADR o la fase que la retira. |

  Son datos del repo. Una política o un proceso propios no van aquí: se proponen para este estándar.
- ADR en `docs/adr/NNNN-titulo.md` (formato MADR: contexto, decisión, consecuencias) para cada
  decisión de arquitectura y para cada excepción a este estándar.
- Runbooks en `docs/runbooks/`: restaurar backup, rotar secretos, revertir un despliegue.
- Ejecución autónoma con GSD: la política es [AUTONOMOUS-RUN.md](AUTONOMOUS-RUN.md), la misma en todos
  los repos. Cada repo la carga desde `AGENTS.md`; no hay políticas por repo.

## Feature flags

El código se despliega apagado y se activa sin desplegar. Al empezar basta con flags en la
configuración (Doppler) o en una tabla; un servicio de flags solo cuando haga falta segmentar usuarios.

## Webs públicas

- Accesibilidad: axe en los tests de Playwright, sin violaciones de nivel serio o crítico.
- Rendimiento: Lighthouse CI con presupuestos (LCP, CLS, peso de JS) en las páginas principales.

## Proyectos existentes

Se adaptan por fases, sin reescrituras completas. Cada fase en su rama y con CI:

1. **Barato, primero:** versionado y changelog, lefthook + commitlint en CI, gitleaks, Semgrep,
   Sentry, `AGENTS.md`, ADR de las decisiones ya tomadas, `/health` y `/ready`.
2. **Incremental, por módulo:** pino con `requestId`, Zod en los límites (sustituyendo a
   class-validator), OpenAPI y cliente generado, axe, trinquete de cobertura, i18n.
3. **Patrón strangler:** hexagonal y frontend por features. El código nuevo nace con la estructura
   del estándar. Cada contexto existente se migra cuando se toca: primero sus puertos externos, después
   sus repositorios, después las transacciones. `dependency-cruiser` se activa por contexto migrado.

TDD se aplica al código nuevo y a cada bug corregido (primero el test que lo reproduce).

Lo que un repo no cumpla todavía se anota como excepción en su `AGENTS.md`, con el ADR o la fase que
lo resolverá.
