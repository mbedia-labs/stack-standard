# Ejecución autónoma con GSD

Cómo trabaja una sesión de agente sin el propietario delante: `/gsd-autonomous` y cualquier fase de
GSD que se ejecute sola. Es la política común de todos los repos. Cada repo la referencia y solo anota
lo suyo en `.planning/AUTONOMOUS-RUN.md` (ver [Adopción en un repo](#adopción-en-un-repo)). Complementa
a [PROYECTOS.md](PROYECTOS.md), que sigue siendo la referencia de cómo se construye el código.

## Comando

```text
/gsd-autonomous --from X --to Y --converge --codex lee .planning/AUTONOMOUS-RUN.md y crea el worktree si es necesario
```

- `X` e `Y` son la primera y la última fase. Para una sola fase, `--from X --to X`.
- Una fase gasta entre la mitad y dos tercios del contexto de una sesión. Se hace **una fase por
  sesión**: al acabarla, `/clear` y se reanuda con el mismo comando desde la fase siguiente.

## Criterio de decisión

Ante cualquier elección gana la opción mejor para el producto, no la más rápida ni la más barata de
implementar:

1. Integridad de los datos: ante la duda, la que deja intacto el dato del cliente.
2. Seguridad y privacidad.
3. Coherencia con el resto del producto y con este estándar.
4. Que escale sin rehacerla.
5. Fidelidad a la realidad del negocio.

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
no coincide y no hay una excepción anotada (regla 1), lo corrige en un commit propio antes de planificar.

## Flujo por fase

1. **Discusión.** Las zonas grises se responden con la opción recomendada según el criterio de
   decisión, y se anotan en el CONTEXT de la fase, en «Auto-decidido (revisar al final)». Fuentes
   vinculantes, en este orden: el CONTEXT de la fase, ROADMAP (objetivo y criterios de éxito),
   REQUIREMENTS, el CONTEXT y el VERIFICATION de fases anteriores, `AGENTS.md`.
2. **Planificación** siempre con `gsd-plan-review-convergence` y Codex. Si los planes ya existen, la
   convergencia solo los revisa: se corrige lo que marca el revisor, sin replanificar desde cero.
3. **Ejecución** con TDD donde el estándar lo exige: primero el test que falla.
4. **Puertas locales:** las de `AGENTS.md` (lint, typecheck, reglas de capas, tests, build, código
   generado al día con `git diff --exit-code`). Todas en verde antes de abrir el PR.
5. **Revisión:** `/gsd-code-review` con Codex y corrección automática, después `/gsd-secure-phase` y
   `/gsd-validate-phase`, y al final la verificación. Tras cada ronda de correcciones se vuelve a
   revisar: cada arreglo puede abrir el siguiente fallo.
6. **Integración en `stg`:** fusionar `origin/stg` en la rama de la fase, PR a `stg`, CI en verde,
   merge y despliegue de staging comprobado (regla 12).
7. **Cierre:** las comprobaciones manuales pendientes van a STATE.md `## Pending Manual Review` y la
   fase se completa con sus artefactos honestos (regla 7).

## Reglas

Cada regla se puede comprobar en el diff, en el CI o en los artefactos de la fase.

### Estándar y excepciones

1. **Excepción solo por escrito.** Apartarse de este estándar o de esta política exige, antes del
   commit que lo hace, una entrada en «Excepciones al estándar» de `AGENTS.md` con la regla, el motivo
   y el ADR o la fase que la retira. Sin esa entrada se cumple el estándar. La ejecución autónoma no
   añade excepciones: las propone al propietario (ver [Cuándo parar](#cuándo-parar)).
2. **El código nuevo sigue los patrones del estándar** aunque el código de alrededor no lo haga
   (patrón strangler de [Proyectos existentes](PROYECTOS.md#proyectos-existentes)). Copiar un patrón
   viejo del repo no es una razón.

### Checks y dependencias

3. **Ningún check se desactiva para ponerse en verde.** Prohibido: `--no-verify`, `it.skip`,
   `.only` o borrar un test que falla, bajar un umbral de cobertura, `continue-on-error`, `@ts-ignore`,
   `@ts-expect-error` o `any` para callar al compilador, `eslint-disable` sin motivo en la misma línea,
   y quitar o relajar reglas de lint, Semgrep, gitleaks o dependency-cruiser. Si un check está mal, se
   arregla el check en un commit propio que explica por qué.
4. **`minimumReleaseAge` no se salta nunca**, ni se fija una versión más nueva que la que instala pnpm.
   Solo pnpm (`pnpm dlx`, `pnpm view`); nunca npm, npx, yarn ni bun.
5. **Un fallo intermitente se demuestra:** se repite solo el test que falla. Si vuelve a fallar, es un
   fallo de verdad.

### Revisión

6. **Revisión de Codex con evidencia.** Un informe de la lane de Codex que no cita código (fichero y
   línea) cuenta como fallido: se repite y, si vuelve a pasar, la fase se bloquea. Codex corrobora; el
   revisor interno también revisa siempre, y una lane que dice que no ha cubierto todo no despeja nada.
7. **Artefactos honestos.** Nunca se fuerza `status: passed`, `status: validated` ni
   `nyquist_compliant: true`. Una verificación `human_needed` se queda así hasta que el propietario hace
   la comprobación; anotarla no la aprueba.
8. **Causa raíz.** Se corrige la causa, no el síntoma. Si una heurística sigue dejando pasar casos
   nuevos, se cambia por una lista de permitidos que falla cerrada en vez de añadir casos.
9. **Invariantes en todo el repo.** Si una fase añade una invariante (un bloqueo, un permiso, un
   aislamiento), se buscan todos los que escriben ese dato en el repo, no solo en los ficheros de la fase.

### Datos, privacidad y secretos

10. **Datos personales fuera de logs, errores, commits e informes.** Los errores de ORM o driver (por
    ejemplo `DrizzleQueryError`) llevan los valores de la query en el mensaje y en sus `cause`: salen
    del proceso solo reducidos por el helper compartido, sin `cause`, también los que captura el SDK de
    Sentry por su cuenta, y nunca se loguea `err.message` ni `err.stack` en crudo (ver
    [Observabilidad](PROYECTOS.md#observabilidad)). Documentos de cliente y salidas crudas no se
    versionan.
11. **Secretos:** nunca un valor en código, logs, commits ni informes, y nunca se lee un fichero de
    secretos (su contenido queda en la transcripción). En el SUMMARY va el nombre de la clave, la config
    y el motivo.
12. **Comprobaciones en `stg` de solo lectura:** `SELECT` sueltos, y cualquier otra cosa dentro de
    `BEGIN READ ONLY; … ROLLBACK;`. Nunca un `SET` de sesión: con un pooler de conexiones se queda en la
    conexión que hereda la aplicación. Un run de deploy en verde no basta: se comprueba que la versión
    nueva sirve todo el tráfico y que `/health` responde 200.

### Git

13. **Ramas publicadas: merge, nunca rebase.** Para ponerse al día con `stg` se fusiona `origin/stg`.
    Nunca force-push, ni `git reset --hard` o `git checkout`/`git restore` sobre cambios que no son de
    la ejecución.
14. **Fases en paralelo:** si chocan números de migración o ids de un registro, se toma el lado de
    `stg` y se renumera lo propio con la herramienta del repo, nunca editando el registro a mano.

## Qué puede hacer sola

- Crear su worktree y su rama, hacer commits y push de esa rama.
- Abrir el PR a `stg`, fusionarlo con el CI en verde y comprobar el despliegue de staging.
- Aplicar migraciones en local, y en `stg` a través del workflow de despliegue.
- Comprobaciones de solo lectura en la base de `stg` (regla 12).
- Crear o cambiar en Doppler `dev` y `stg` las claves que pida un plan (regla 11).
- Escribir en el gestor de tareas del repo según su `AGENTS.md`.
- Gastar en servicios de pago hasta el [presupuesto](#presupuesto).
- UAT en el navegador de `stg` con la sesión que ya tenga abierta el propietario, y solo con cuentas de
  prueba.

## Qué nunca hace sin el propietario

Lo redacta si hace falta, lo anota en STATE.md `## Needs Human` y sigue con lo demás:

- Push o merge a `main`, PR `stg` → `main`, lanzar la promoción, desplegar en producción o acceder a
  datos de producción (también Doppler `prod`).
- Cambios de cloud, IAM, DNS o proxy: crear o borrar recursos, cuentas de servicio, permisos, dominios,
  reglas o `terraform apply`.
- Borrar datos, `DROP` de tablas o columnas con datos, o el paso de contracción de un
  *expand/contract*.
- Aprobar algo que firma el propietario: textos legales, privacidad, cambios de alcance de un requisito
  o una excepción al estándar (regla 1).
- Iniciar sesión con credenciales reales, escribir o restablecer contraseñas, o completar pasos de 2FA.
- Enviar mensajes a personas reales (correo, mensajería) salvo a los destinos de prueba del repo.
- Cambiar esta política, la config de GSD o los permisos del agente para ampliar lo que puede hacer.

## Cuándo parar

| Situación | Qué hace |
|---|---|
| Zona gris que el CONTEXT no cubre | Decide con el criterio de decisión, lo anota en «Auto-decidido» y sigue. |
| Comprobación que solo puede hacer una persona | La anota en `## Pending Manual Review` (fase, punto, cómo comprobarlo) y sigue. |
| Decisión del propietario ([lista anterior](#qué-nunca-hace-sin-el-propietario)) | La anota en `## Needs Human` y sigue con lo que no depende de ella. |
| Tres intentos fallidos de arreglar lo mismo, convergencia o revisión de código que no convergen, revisión de Codex sin citas dos veces, CI en rojo de verdad, despliegue roto, un «PARA» de un plan, presupuesto agotado | Bloquea la fase en `## Needs Human`. Sigue con la siguiente fase que no dependa de ella; si no hay, para e informa. |
| Riesgo de pérdida de datos o de afectar a producción, un secreto expuesto, o cambios que no son suyos en el worktree | Para toda la ejecución y avisa de inmediato. |

## Presupuesto

**20 USD por ejecución**, salvo que el `.planning/AUTONOMOUS-RUN.md` del repo diga otra cifra. Cuenta
todo el gasto que provoca la ejecución en servicios de pago: inferencia de la aplicación, evals, APIs de
terceros y recursos cloud.

- Antes de cada operación de pago se estima su coste. Si lo acumulado más la estimación supera el tope,
  no se lanza: se anota como bloqueo y se sigue con el trabajo que no cuesta dinero.
- El gasto de cada fase va en su SUMMARY y el total en el informe final.

## Worktrees

- Cada ejecución trabaja en su propio worktree, nunca en el checkout principal ni en uno que use otra
  sesión. Si el directorio actual ya es un worktree limpio en la rama de la fase, se usa; si no, se crea:
  `git fetch origin` y `git worktree add -b <rama> ../<repo>-<fase> origin/stg`, con la rama según
  `git.phase_branch_template`.
- Dentro del worktree, `pnpm install --frozen-lockfile` antes de nada. Los ejecutores no crean worktrees
  propios dentro de él: comparten `node_modules` y lo rompen.
- Una base de datos de test por worktree cuando haya fases en paralelo.
- Al terminar, con el PR fusionado, se borra el worktree. Si la fase queda bloqueada, se conserva y su
  ruta va en el informe.

## Informe final

Uno solo, al terminar o al parar:

- PR y merges, con el despliegue de `stg` comprobado (run y versión).
- Comprobaciones manuales pendientes.
- Lo auto-decidido.
- Decisiones del propietario que esperan.
- Bloqueos y su motivo.
- Excepciones propuestas.
- Gasto total frente al presupuesto.
- Estado de las tareas en el gestor.
- Worktrees que quedan.
- Aprendizajes generales, propuestos como PR a este repo.

Lo aprendido que solo vale para un repo va a su `AGENTS.md`. El historial de la ejecución va en los
SUMMARY y en STATE.md, no en la política.

## Adopción en un repo

La plantilla `mbedia-labs/project-template` ya lo trae. Un repo existente lo adopta en un PR a `stg`:

1. **`AGENTS.md`** lleva la sección «Ejecución autónoma (GSD)» de la plantilla. `CLAUDE.md` solo
   contiene `@AGENTS.md`, así que toda sesión la carga al empezar y lee esta política y la del repo.
2. **`.planning/config.json`** con los valores de [Configuración de GSD](#configuración-de-gsd),
   versionado.
3. **`.planning/AUTONOMOUS-RUN.md`** sale del modelo de la plantilla y solo lleva lo propio del repo:
   puertas locales, cómo se comprueba el despliegue de `stg`, autorizaciones o prohibiciones
   adicionales, presupuesto si no es el común, excepciones (regla 1) y, si hay una en curso, el punto de
   partida de la ejecución. Nada de lo que ya dice esta política.
4. Si el repo tenía su propia política, se compara con esta: lo general que falte aquí se propone como
   PR a este repo, lo que la contradiga se elimina o pasa a excepción con su ADR, y el historial se
   saca del fichero.
