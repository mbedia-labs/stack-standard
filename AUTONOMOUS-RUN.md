# Ejecución autónoma con GSD

Cómo trabaja una sesión de agente sin el propietario delante: `/gsd-autonomous` y cualquier fase de
GSD que se ejecute sola. Es igual en todos los repos y no tiene variantes por proyecto. Lo que cambia
de un repo a otro son datos (comandos, entornos, proyecto de Kaneo) y viven en su `AGENTS.md`, en las
secciones fijas de [Documentación](PROYECTOS.md#documentación). Complementa a [PROYECTOS.md](PROYECTOS.md),
que sigue siendo la referencia de cómo se construye el código.

## Cuándo se usa GSD

Vale para todo trabajo de un agente, también con el propietario delante:

| Trabajo | Cómo |
|---|---|
| Función grande (varios PR o sesiones) | Fase completa. |
| Arreglo que toca datos, cobros, permisos o comportamiento | `/gsd-quick`, con [revisión de Codex](#revisión). |
| Textos, CI y dependencias | Encargo suelto con PR. Si una dependencia mayor obliga a adaptar código, `/gsd-quick`. |

Lo que va fuera de una fase también lleva su tarea en Kaneo: ver
[Trabajo fuera de una fase](#trabajo-fuera-de-una-fase).

## Comando

```text
/gsd-autonomous --from X --to Y --converge --codex sigue la política de ejecución autónoma y crea el worktree si es necesario
```

- `X` e `Y` son la primera y la última fase. Para una sola fase, `--from X --to X`.
- Una fase gasta entre la mitad y dos tercios del contexto de una sesión. Se hace **una fase por
  sesión**: al acabarla, `/clear` y se reanuda con el mismo comando desde la fase siguiente.
- El estado de la ejecución (fases, punto de partida, ramas, worktrees) vive en STATE.md, no en un
  fichero aparte.

## Criterio de decisión

Ante cualquier elección gana la opción mejor para el producto, no la más rápida ni la más barata de
implementar:

1. Integridad de los datos: ante la duda, la que deja intacto el dato del cliente.
2. Seguridad y privacidad.
3. Coherencia con el resto del producto y con este estándar.
4. Que escale sin rehacerla.
5. Fidelidad a la realidad del negocio: nunca se inventa un dato, una cifra o un texto para rellenar.

El atajo no es una opción: si la solución correcta no cabe en la fase, se para y se anota (ver
[Cuándo parar](#cuándo-parar)), no se entrega la versión fácil.

## Configuración de GSD

`.planning/config.json` lleva siempre estos valores (la plantilla ya los trae):

| Clave | Valor | Por qué |
|---|---|---|
| `mode` | `"yolo"` | Sin confirmaciones intermedias: la ejecución es autónoma. |
| `workflow.plan_review_convergence` | `true` | Todo plan pasa por la convergencia antes de ejecutarse. |
| `review.default_reviewers` | `["codex"]` | Codex es el revisor externo de la convergencia y de la revisión de código. |
| `review.effort.codex` | `"high"` | En `low`, Codex devolvió «sin hallazgos» sin citar código mientras otro revisor encontraba siete. Nunca por debajo de `high`. |
| `workflow.code_review` | `true` | Revisión de código antes de verificar la fase. |
| `workflow.tdd_mode` | `true` | El estándar exige TDD en dominio, casos de uso, parsers, dinero, permisos y aislamiento ([Tests](PROYECTOS.md#tests)). |
| `git.base_branch` | `"stg"` | Las ramas salen de `stg` y vuelven a `stg` ([ramas](README.md#ramas)). |
| `claude_md_path` | `"./AGENTS.md"` | Ver [Documentación](PROYECTOS.md#documentación). |

Al empezar, la sesión comprueba estos valores (`gsd-tools query config-get <clave> --raw`). Si alguno
no coincide, lo corrige en un commit propio antes de planificar. `.planning/config.json` se versiona:
nunca lleva cambios sin commitear.

## Flujo por fase

1. **Discusión.** Si la fase ya tiene CONTEXT, no se rediscute, y una decisión bloqueada (`D-NN`)
   nunca se reabre. Las zonas grises se responden con la opción recomendada según el criterio de
   decisión, y se anotan en el CONTEXT de la fase, en «Auto-decidido (revisar al final)». Fuentes
   vinculantes, en este orden: el CONTEXT o la spec de la fase, ROADMAP (objetivo y criterios de
   éxito), REQUIREMENTS, el CONTEXT y el VERIFICATION de fases anteriores, `AGENTS.md`.
2. **Investigación** con `--research-phase` en las fases que ROADMAP marca para investigar. Una fase
   con interfaz pasa antes por `/gsd-ui-phase`.
3. **Planificación** siempre con `gsd-plan-review-convergence` y Codex. Si los planes ya existen, la
   convergencia solo los revisa: se corrige lo que marca el revisor, sin replanificar desde cero.
4. **Ejecución** con TDD donde el estándar lo exige: primero el test que falla. Al terminar, Codex
   completa los tests que falten ([Tests con Codex](PROYECTOS.md#tests-con-codex)).
5. **Puertas locales:** las de «Comandos» en `AGENTS.md`, con el código generado al día
   (`git diff --exit-code`). Todas en verde antes de abrir el PR.
6. **Revisión:** `/gsd-code-review` con Codex y corrección automática, después `/gsd-secure-phase` y
   `/gsd-validate-phase`, y al final la verificación. Tras cada ronda de correcciones se vuelve a
   revisar: cada arreglo puede abrir el siguiente fallo.
7. **Registro de deudas:** antes de completar la fase, se releen sus entradas abiertas de
   `.planning/WINDOWS.md` (ver [Registro de deudas](#registro-de-deudas-windows)).
8. **Integración en `stg`:** se fusiona `origin/stg` en la rama de la fase, se abre el PR a `stg` y,
   con el CI en verde, se fusiona con **merge commit** (nunca squash ni rebase: la verificación y la
   revisión trabajan sobre los commits de cada tarea). Después se comprueba el despliegue de `stg`
   como dice «Entornos y despliegue» en `AGENTS.md` (regla 12). Si el repo no tiene entorno de `stg`,
   se comprueba levantando el stack completo en local. Si lo fusionado deja `stg` roto o mal, se abre
   y fusiona un PR de revert antes de parar, para que la promoción semanal no lo lleve a producción.
9. **Cierre:** las comprobaciones que solo puede hacer una persona van a STATE.md
   `## Pending Manual Review` y la fase se completa con sus artefactos honestos (regla 7).

## Kaneo

Kaneo es el gestor de tareas de todos los repos. El proyecto de cada repo está en «Gestor de tareas»
de su `AGENTS.md`. Las tareas se escriben en español, para que las entienda alguien de producto.

- **Quién:** la sesión principal o el bot que encarga el trabajo. Los ejecutores no tienen acceso a
  Kaneo: lo que haya que anotar lo cuentan en su informe.
- **Done**, solo cuando el cambio está en producción y comprobado.
- **Nunca secretos ni datos personales** en una tarea o un comentario (reglas 10 y 11).
- Si Kaneo no responde, se anota en `## Needs Human` (fuera de una fase, en el informe) y se sigue.

### Fases

- Una tarea padre por fase, `Fase NN — <slug del directorio de la fase>`, y una subtarea por
  requisito de la fase. Nunca tareas por plan ni dos padres para la misma fase. Si ROADMAP ya las
  lista, se reutilizan.
- ROADMAP lleva `**Kaneo**: <ids>` en la fase, y la primera línea de cada PLAN.md, `Kaneo: <id>`.
- Estados: al planificar, **Todo**; al ejecutar, **In Progress**; al fusionar en `stg`, un comentario
  con el PR.

### Trabajo fuera de una fase

- **Todo arreglo, incidencia o problema encontrado tiene su tarea**, también lo que va por
  `/gsd-quick` o por encargo suelto. Antes de crearla se busca si ya existe. Quedan fuera los PR de
  Renovate que se fusionan solos y los cambios de texto mínimos.
- **La tarea dice** qué pasa, qué hay que hacer y cuándo se da por hecha, en palabras de producto.
- **Se comenta en el momento:** al empezar, al bloquearse (con el motivo) y al fusionar en `stg` (con
  el PR). Si el estado cambia, se actualiza también la descripción: no basta con el comentario.
- **Lo que no se va a hacer** se cancela con el motivo, no se borra.
- **Un problema que aparece durante otro trabajo** y no se arregla allí tiene su propia tarea antes de
  cerrar ese trabajo. Dentro de una fase va al [registro de deudas](#registro-de-deudas-windows).

## Registro de deudas (WINDOWS)

`.planning/WINDOWS.md` es el registro de GSD de lo que un agente ve y no le toca arreglar
(`gsd-tools windows append|fixed|waive`).

- **Se relee antes de cerrar cada fase:** cada entrada abierta de la fase acaba con un resultado,
  comprobado contra el código y nunca contra un SUMMARY:
  - `fixed`, si ya no ocurre;
  - `waived`, con motivo, si no se puede arreglar nunca;
  - `promoted → <tarea>`, si pasa a trabajo planificado;
  - abierta, si sigue pendiente y su descripción es exacta.
- **En una fase, WINDOWS es la bandeja de entrada y Kaneo lleva lo planificado:** cuando una fase o un
  arreglo suelto coge una entrada, se crea o reutiliza su tarea en Kaneo y la entrada se cierra con
  `gsd-tools windows waive <id> "promoted → <tarea>"`. Solo la sesión principal promueve.
- **Nunca se edita a mano**, ni en un conflicto de merge: se toma el lado de `stg` y se vuelven a
  añadir las propias con `windows append`, renumerando las referencias.
- **Archivo:** `pnpm windows:archive` mueve lo resuelto a `.planning/milestones/WINDOWS-archive.md`
  sin perder los ids. Se ejecuta al cerrar un milestone o cuando hay más de 30 entradas.

## Reglas

Cada regla se puede comprobar en el diff, en el CI o en los artefactos de la fase.

### Estándar y excepciones

1. **Excepción solo por escrito.** Apartarse de este estándar exige, antes del commit que lo hace,
   una entrada en «Excepciones al estándar» de `AGENTS.md` con la regla, el motivo y el ADR o la fase
   que la retira. Sin esa entrada se cumple el estándar. La ejecución autónoma no añade excepciones:
   las propone al propietario (ver [Cuándo parar](#cuándo-parar)).
2. **El código nuevo sigue los patrones del estándar** aunque el código de alrededor no lo haga
   (patrón strangler de [Proyectos existentes](PROYECTOS.md#proyectos-existentes)). Copiar un patrón
   viejo del repo no es una razón.

### Checks y dependencias

3. **Ningún check se desactiva para ponerse en verde.** Prohibido:
   - `--no-verify`;
   - `it.skip`, `.only` o borrar un test que falla;
   - bajar un umbral de cobertura;
   - `continue-on-error`;
   - `@ts-ignore`, `@ts-expect-error` o `any` para callar al compilador;
   - `eslint-disable` sin motivo en la misma línea;
   - quitar o relajar reglas de lint, Semgrep, gitleaks, dependency-cruiser o los guards de build.

   Si un check está mal, se arregla el check en un commit propio que explica por qué.
4. **`minimumReleaseAge` no se salta nunca**, ni se fija una versión más nueva que la que instala pnpm.
   Solo pnpm (`pnpm dlx`, `pnpm view`); nunca npm, npx, yarn ni bun.
5. **Un fallo intermitente se demuestra:** se repite solo el test que falla. Si vuelve a fallar, es un
   fallo de verdad.

### Revisión

6. **Revisión de Codex con evidencia.** Codex revisa los planes y el código, por GSD (`--codex`) o con
   el envoltorio `codex-review`, con el effort de [Configuración de GSD](#configuración-de-gsd). El
   resultado queda anotado en el PR o en los ficheros de revisión. Un informe de la lane de Codex que
   no cita código (fichero y línea) cuenta como fallido: se repite y, si vuelve a pasar, la
   fase se bloquea. Codex corrobora; el revisor interno también revisa siempre, y una lane que dice que
   no ha cubierto todo no despeja nada.
7. **Artefactos honestos.** Nunca se fuerza `status: passed`, `status: validated` ni
   `nyquist_compliant: true`. Una verificación `human_needed` se queda así hasta que el propietario hace
   la comprobación: anotarla no la aprueba, y la tarea de Kaneo no pasa a Done.
8. **Causa raíz.** Se corrige la causa, no el síntoma. Si una heurística sigue dejando pasar casos
   nuevos, se cambia por una lista de permitidos que falla cerrada en vez de añadir casos.
9. **Invariantes en todo el repo.** Si una fase añade una invariante (un bloqueo, un permiso, un
   aislamiento), se buscan todos los que escriben ese dato en el repo, no solo en los ficheros de la fase.

### Datos, privacidad y secretos

10. **Datos personales fuera de logs, errores, commits e informes.** Los errores de ORM o driver (por
    ejemplo `DrizzleQueryError`) llevan los valores de la query en el mensaje y en sus `cause`: salen
    del proceso solo reducidos por el helper compartido, sin `cause`, también los que captura el SDK de
    Sentry por su cuenta, y nunca se loguea `err.message` ni `err.stack` en crudo. Los spans de trazas
    pasan por `beforeSendSpan` (estado de error, valores de `db.*`, selectores de elementos), y el error
    de un proveedor externo nunca lleva el cuerpo de su respuesta (ver
    [Observabilidad](PROYECTOS.md#observabilidad)). Documentos de cliente, salidas crudas y datos
    personales reales no se versionan ni van a fixtures, seeds, Kaneo o informes.
11. **Secretos:** nunca un valor en código, logs, commits ni informes, y nunca se lee un fichero de
    secretos (su contenido queda en la transcripción). Cada cambio en Doppler va en el SUMMARY con el
    nombre de la clave, la config y el motivo.
12. **Comprobaciones en `stg`:**
    - Base de datos de solo lectura: `SELECT` sueltos, y cualquier otra cosa dentro de
      `BEGIN READ ONLY; … ROLLBACK;`. Nunca un `SET` de sesión: con un pooler de conexiones se queda en
      la conexión que hereda la aplicación.
    - Un run de deploy en verde no basta: se comprueba que la versión nueva sirve todo el tráfico y
      que la comprobación de salud de «Entornos y despliegue» responde.
    - Los datos de prueba que crea la ejecución se llaman `zz-test-<fase>-<fecha>`, sus ids van en el
      SUMMARY y se borran o archivan al terminar.

### Git

13. **Ramas publicadas: merge, nunca rebase.** Para ponerse al día con `stg` se fusiona `origin/stg`.
    Nunca force-push, ni `git reset --hard` o `git checkout`/`git restore` sobre cambios que no son de
    la ejecución. Antes de leer `origin/*` como evidencia, `git fetch`.
14. **Fases en paralelo:** si chocan números de migración o ids de un registro, se toma el lado de
    `stg` y se renumera lo propio con la herramienta del repo, nunca editando el registro a mano.

## Qué puede hacer

Todo lo que no es producción, sin preguntar:

- Crear worktrees y ramas, hacer commits y push de su rama.
- Abrir PR a `stg`, fusionarlos con el CI en verde y desplegar y comprobar `stg`.
- Migraciones en local, y en `stg` a través del workflow de despliegue.
- Doppler `dev` y `stg`.
- Recursos de cloud, IAM, DNS y Cloudflare de los entornos que no son producción: por ejemplo, el DNS
  de `app.stg.<dominio>`, pero no el de `app.<dominio>`.
- Crear lo que haga falta, aunque cueste dinero. Lo que genera un gasto se avisa en el momento (qué
  es, cuánto cuesta y cómo se borra), se anota en el SUMMARY y va en el informe final.
- Escribir en el proyecto de Kaneo del repo.
- UAT en el navegador de `stg` con la sesión que ya tenga abierta el propietario, y solo con cuentas
  de prueba.

## Qué necesita autorización

**Producción, solo con autorización explícita del propietario para ese cambio concreto.** La
ejecución lo pide, espera la respuesta y mientras sigue con lo que no depende de ello:

- Push o merge a `main`, PR `stg` → `main`, lanzar la promoción o desplegar en producción.
- Doppler `prod`, y DNS, Cloudflare, IAM o recursos de cloud de producción.
- Leer o escribir datos de producción.

**Nunca la aprueba la propia ejecución.** Lo redacta, lo anota en STATE.md `## Needs Human` y sigue
con lo demás:

- Borrar datos, `DROP` de tablas o columnas con datos, o el paso de contracción de un
  *expand/contract*.
- Lo que firma el propietario: textos legales, privacidad, afirmaciones comerciales (precios, cifras,
  certificaciones), cambios de alcance de un requisito o una excepción al estándar (regla 1). El
  requisito se queda **Pending**, y lo que depende de ello se entrega apagado tras su flag.
- Iniciar sesión con credenciales reales, escribir o restablecer contraseñas, o completar pasos de 2FA.
- Enviar mensajes o formularios con efecto real (correo, mensajería, altas) salvo a destinos de prueba.
- Cambiar esta política, la config de GSD o los permisos del agente para ampliar lo que puede hacer.

## Cuándo parar

| Situación | Qué hace |
|---|---|
| Zona gris que el CONTEXT no cubre | Decide con el criterio de decisión, lo anota en «Auto-decidido» y sigue. |
| Comprobación que solo puede hacer una persona | La anota en `## Pending Manual Review` (fase, punto, cómo comprobarlo) y sigue. |
| Cambio en producción | Pide autorización y espera; mientras, sigue con lo que no depende de él. |
| Decisión del propietario ([lista anterior](#qué-necesita-autorización)) | La anota en `## Needs Human` y sigue con lo que no depende de ella. |
| Tres intentos fallidos de arreglar lo mismo, convergencia o revisión de código que no convergen, revisión de Codex sin citas dos veces, CI en rojo de verdad, despliegue roto, un «PARA» de un plan | Bloquea la fase en `## Needs Human`. Sigue con la siguiente fase que no dependa de ella; si no hay, para e informa. |
| Riesgo de pérdida de datos, un secreto expuesto, o cambios que no son suyos en el worktree | Para toda la ejecución y avisa de inmediato. |

## Worktrees

- Cada ejecución trabaja en su propio worktree, nunca en el checkout principal ni en uno que use otra
  sesión. Si el directorio actual ya es un worktree limpio en la rama de la fase, se usa. Si no, se
  crea con la rama según `git.phase_branch_template`:

  ```bash
  git fetch origin
  git worktree add -b <rama> ../<repo>-<fase> origin/stg
  ```
- Dentro del worktree, `pnpm install --frozen-lockfile` antes de nada. Los ejecutores no crean worktrees
  propios dentro de él: comparten `node_modules` y lo rompen.
- Doppler guarda el proyecto y la config por directorio (`doppler setup`), y un worktree nuevo no los
  hereda: ahí `doppler run -p <proyecto> -c <config>` responde que el proyecto no existe aunque la
  sesión tenga acceso. Desde el worktree se usa `doppler run --scope <ruta del checkout principal> -p
  <proyecto> -c <config> -- <cmd>`, sin volver a hacer `doppler setup` ni tocar el login.
- Una base de datos de test por worktree cuando haya fases en paralelo.
- Al terminar, con el PR fusionado, se borra el worktree. Si la fase queda bloqueada, se conserva y su
  ruta va en el informe.

## Trampas conocidas

Comprobadas en ejecuciones reales. Cada una ya costó un ciclo o un falso verde.

- **Revisión de Codex que no llega a ejecutarse.** Un rechazo del filtro de contenido de Codex (por
  ejemplo, un prompt que repite palabras como «bomb») o un corte por límite de uso no es una
  revisión. Se reformula el prompt o se espera al reinicio del límite, y el ciclo no cuenta.
- **Límites de memoria.** `RLIMIT_AS` y los topes de memoria se miden en la arquitectura de
  despliegue (x64), no en un portátil arm64: el rango de JIT que reserva V8 cuenta contra
  `RLIMIT_AS` y cambia de una arquitectura a otra.
- **zsh en comandos escritos a mano.** `$var` no se divide en palabras, y `$var:algo` aplica un
  modificador de zsh en vez de concatenar (`"$B:rama"` no es `rama` precedida de `$B`). Se usa
  `"${var}"`, arrays, o `node -e` para lógica de verdad.
- **`gh pr create` con errores 502 de GraphQL.** La API REST funciona:
  `gh api repos/<owner>/<repo>/pulls -f title=… -f head=… -f base=… -F body=@fichero`.
- **Preguntas al propietario sobre el modelo de datos.** Antes, se comprueba cómo se guarda el dato
  y qué códigos de catálogo existen. Si una respuesta llega al instante, puede ser un clic
  accidental: se confirma antes de actuar.
- **Campos de interfaz con estado.** Al que arregla un fallo en un campo con estado se le pide desde
  el principio un test de secuencia (escribir, guardar, recargar, volver a editar), no solo el caso
  que falló.

## Informe final

Uno solo, al terminar o al parar:

- PR y merges, con el despliegue de `stg` comprobado (run y versión).
- Comprobaciones manuales pendientes.
- Lo auto-decidido.
- Autorizaciones y decisiones del propietario que esperan.
- Bloqueos y su motivo.
- Resultado del registro de deudas.
- Tareas de Kaneo y su estado.
- Lo creado que genera gasto.
- Excepciones propuestas.
- Worktrees que quedan.
- Aprendizajes generales, propuestos como PR a este repo.

Lo aprendido que solo vale para un repo va a su `AGENTS.md`. El historial de la ejecución va en los
SUMMARY y en STATE.md.

## Adopción en un repo

La plantilla `mbedia-labs/project-template` ya lo trae. Un repo existente lo adopta en un PR a `stg`:

1. **`AGENTS.md`** lleva la sección «Ejecución autónoma (GSD)» de la plantilla y las secciones fijas
   de [Documentación](PROYECTOS.md#documentación). `CLAUDE.md` solo contiene `@AGENTS.md`, así que toda
   sesión la carga al empezar y lee esta política.
2. **`.planning/config.json`** con los valores de [Configuración de GSD](#configuración-de-gsd),
   versionado.
3. **`pnpm windows:archive`**, copiado de la plantilla (`scripts/ops/windows-archive.mjs` y su test).
4. **Sin política propia.** Si el repo tenía `.planning/AUTONOMOUS-RUN.md`, se borra:
   - lo que son datos del repo (comandos, entornos, Kaneo, reglas del producto) pasa a su sección de
     `AGENTS.md`;
   - lo general que falte aquí se propone como PR a este repo;
   - lo que contradiga esta política se elimina;
   - el estado de la ejecución pasa a STATE.md y el historial se descarta.
