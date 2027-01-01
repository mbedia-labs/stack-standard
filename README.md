# stack-standard

Estándar común para todos mis repos (en cualquier organización): ramas, ciclo de despliegue,
Renovate, Node y pnpm. Este repo es la única fuente de verdad; los repos solo lo referencian.

Cómo se construye cada proyecto (arquitectura, tests, observabilidad, calidad, seguridad, versionado y
documentación): [PROYECTOS.md](PROYECTOS.md). Cuándo se usa GSD y cómo trabaja un agente en una
ejecución autónoma: [AUTONOMOUS-RUN.md](AUTONOMOUS-RUN.md).

## Ramas

- `main` = producción. `stg` = integración y staging.
- Todo desarrollo sale de `stg` en una rama propia (`feat/*`, `fix/*`…) y vuelve a `stg` con un PR que pasa CI.
- Nadie hace push directo a `main`. Lo actualiza solo la promoción semanal (o un hotfix, que después se fusiona en `stg`).
- Un push a `stg` despliega staging. Un push o una promoción a `main` despliega producción.

## Ciclo semanal

| Cuándo | Qué |
|---|---|
| Lunes antes de las 5:00 (Europe/Madrid) | Renovate abre un PR agrupado con minor, patch y pin contra `stg`, solo con versiones de 7 días o más (ver [Espera de 7 días](#espera-de-7-días)). Si el CI pasa, se fusiona solo en la siguiente ejecución de Renovate (el mismo lunes). Igual con las GitHub Actions, el runtime de Node y las imágenes Docker (un PR por imagen). Un digest nuevo para el mismo tag va en su propio PR y lo fusiona una persona. Los mayores no abren PR: esperan aprobación en el Dependency Dashboard (ver [Mayores](#mayores)). |
| Jueves 06:00 UTC | `promote-stg-to-main` hace fast-forward de `main` al commit más reciente de `stg` con todo en verde y lanza el deploy de producción. Si `main` ha divergido (hotfix), falla y avisa. |

La promoción lleva a producción **todo** lo que está en verde en `stg`, no solo las dependencias.

Las alertas de seguridad no esperan: Renovate las abre en cualquier momento, sin `minimumReleaseAge`.
No se fusionan solas: una versión recién publicada es justo la que no ha pasado la espera que filtra
paquetes comprometidos, así que siempre las revisa una persona.

Con `rebaseWhen: conflicted`, un PR en verde no se vuelve a probar si `stg` cambia; solo se rebasa si
hay conflicto. Dos PRs fusionados seguidos pueden no haberse probado juntos: lo detecta el CI del push
a `stg`, y la promoción nunca lleva a producción un commit de `stg` en rojo. Un PR en rojo se queda
abierto hasta que cambia (versión nueva, conflicto o rebase pedido en el PR).

## Espera de 7 días

Renovate no propone ninguna versión con menos de 7 días, venga de donde venga: npm, GitHub Actions,
imágenes Docker, Node o cualquier otro origen. Las versiones que aún esperan salen en
*Pending Status Checks* del Dependency Dashboard. No frenan a las demás de su grupo: el PR sale con las
que ya cumplen y, si la última versión es reciente, propone la más nueva que tenga 7 días.

| Caso | Qué hace Renovate | Qué hacer |
|---|---|---|
| Versión nueva en npm, GitHub, Docker Hub o Node | Espera 7 días y después sigue el ciclo normal. | Nada. |
| Digest nuevo del mismo tag | Espera 7 días desde la fecha del tag y abre un PR propio, sin fusión automática. | Revisarlo y fusionarlo a mano. El check `renovate/stability-days` se queda pendiente aunque la espera se haya cumplido, porque Renovate no guarda la fecha de los digests. |
| Primer digest de un tag que ya se usa (`pinDigest`) | No espera: congela lo que el tag ya descarga hoy. Esperar lo dejaría sin fijar más tiempo. | Nada. |
| Registro sin fechas (ghcr.io, mcr.microsoft.com, quay.io y casi todos menos Docker Hub) | Retiene la versión sin plazo. | Mirar la fecha en la página del proyecto o del registro. Si tiene 7 días, marcar su casilla en *Pending Status Checks*: Renovate abre el PR y lo fusiona una persona. |
| Tag sin versión (`latest`, `alpine`) o que se publica cada pocos días (`3`, `26-alpine`) | El digest queda retenido, a veces para siempre: en Docker Hub cada publicación del tag reinicia la cuenta. | Usar un tag con versión exacta (ver [Imágenes Docker](#imágenes-docker)). |
| Alerta de seguridad | No espera. | Revisar el PR (ver [Ciclo semanal](#ciclo-semanal)). |

Lo que la espera no detecta: un **tag de una action movido** a otro commit. La fecha es la de la release
o la del commit, no la del momento en que se movió el tag. Como las actions van fijadas por SHA, el
cambio llega como un PR de digest. Si el comentario lleva la versión exacta (`# v7.0.1`), ese PR significa
que alguien ha movido el tag: no fusionarlo sin saber por qué. Con un tag de major (`# v7`) es lo normal
en cada versión, así que conviene escribir siempre la versión exacta.

No usar `minimumReleaseAgeBehaviour: "timestamp-optional"` en ningún repo: las versiones sin fecha
pasarían sin espera, también las de Docker Hub cuando falla su API.

## Mayores

Los mayores (también el de Node) no abren PR ni gastan CI hasta que se aprueban marcando su casilla en
la sección *Pending Approval* del Dependency Dashboard del repo. Al aprobarlo, Renovate abre el PR y
nunca lo fusiona solo. Cerrar un PR de Renovate sin fusionarlo hace que ignore esa versión: para
descartarlo, mejor dejarlo sin aprobar. Si un mayor obliga a adaptar código, ver
[Cuándo se usa GSD](AUTONOMOUS-RUN.md#cuándo-se-usa-gsd).

TypeScript no pasa de 6.x (`allowedVersions: "<7"`) hasta que typescript-eslint soporte TS 7.0
([typescript-eslint#10940](https://github.com/typescript-eslint/typescript-eslint/issues/10940)).
Cuando esa issue se resuelva, se quita la regla de `default.json`.

La imagen Docker `postgres` no recibe majors (`enabled: false`): la versión debe coincidir con la
base de datos de producción gestionada (Supabase/Neon/self-hosted), así que el major se sube a mano
junto con la migración de producción. Minors y digests siguen llegando.

## Uso en un repo

`renovate.json`:

```json
{
  "$schema": "https://docs.renovatebot.com/renovate-schema.json",
  "extends": ["github>mbedia-labs/stack-standard"]
}
```

Solo se puede añadir:

- `packageRules` propias del repo, cada una con un `description` que explique el motivo.
- `"baseBranchPatterns": ["main"]` si el repo no tiene `stg`: no despliega, o es un servicio de
  infraestructura sin entorno de staging (ver [Imágenes Docker](#imágenes-docker)).

Nada de horarios, límites ni `rangeStrategy` propios: si algo debe cambiar, se cambia aquí para todos.

`.github/workflows/promote-stg-to-main.yml`:

```yaml
name: Promote stg → main
on:
  workflow_dispatch:
  schedule:
    - cron: "0 6 * * 4"
permissions: {}
concurrency:
  group: promote-stg-to-main
  cancel-in-progress: false
jobs:
  promote:
    permissions:
      contents: write
      checks: read
      actions: write
    uses: mbedia-labs/stack-standard/.github/workflows/promote-stg-to-main.yml@<sha> # vX.Y.Z
    with:
      deploy_workflow: deploy.yml                 # varios: "deploy.yml deploy-web.yml"
      # deploy_fields: "environment=prod"         # inputs extra del deploy
      # pass_sha: true                            # añade sha=<commit promocionado>
      # release: true                             # tag vX.Y.Z, GitHub Release y CHANGELOG.md (ver Versionado)
      # pass_version: true                        # añade version=vX.Y.Z (requiere release)
      # deps_verified: true                       # exige el nocturno de dependencias (ver Tests pesados de Renovate)
      # runner: <org>-ci                          # runner propio (ver Runners); por defecto ubuntu-latest
    # secrets:
    #   stg_token: ${{ secrets.STG_TOKEN }}       # solo si stg está protegida (ver Versionado)
```

Fijar siempre por SHA (Renovate lo actualiza con un PR), nunca `@main`. Cada workflow de deploy debe
aceptar `workflow_dispatch` en `main`.

La promoción corre en `ubuntu-latest` salvo que se pase `runner` (ver [Runners](#runners)).

Un push hecho con `GITHUB_TOKEN` no dispara workflows, así que la promoción los lanza ella misma. Para
no redesplegar lo que no ha cambiado, aplica el filtro `on.push.paths` (o `paths-ignore`) de cada
workflow a los ficheros cambiados desde el `main` anterior, con las mismas reglas de glob que GitHub. Un
deploy sin filtro se lanza siempre. Por eso hay que listar en `deploy_workflow` todos los deploys de
producción, también los que solo cambian de vez en cuando (por ejemplo una imagen de terceros).

### Deploy sin repetir el CI

La promoción lleva a `main` un commit que ya pasó el CI en `stg`. El deploy que ella lanza
(`workflow_dispatch`) no vuelve a ejecutar el CI: lo sustituye el workflow reutilizable `ci-gate.yml`,
un job de segundos que consulta la API de GitHub y exige que el commit desplegado tenga una ejecución
de push del CI en `stg` (o en `main`, para un hotfix) terminada en verde. Si falta, está en curso o
está en rojo, falla y el deploy no corre. Nunca vuelve a ejecutar el CI como alternativa. El CI de los
PR y de cada push a `stg`, y un deploy lanzado por push, siguen igual.

En cada workflow de deploy de producción (`deploy.yml`, `deploy-web.yml`…):

```yaml
jobs:
  ci:
    if: github.event_name != 'workflow_dispatch'   # push: el CI de siempre
    uses: ./.github/workflows/ci.yml
    # (secrets y permisos como ya estuvieran)
  ci-gate:
    if: github.event_name == 'workflow_dispatch'   # promoción o lanzamiento manual
    permissions:
      actions: read
    uses: mbedia-labs/stack-standard/.github/workflows/ci-gate.yml@<sha> # vX.Y.Z
    # with:
    #   ci_workflow: ci.yml          # fichero del CI cuyo push debe estar en verde (por defecto ci.yml)
    #   ci_workflows: ""             # varios ficheros; basta un push en verde de uno (sustituye a ci_workflow)
    #   paths: ""                    # globs del filtro paths del deploy (ver abajo); vacío: sin alternativa
    #   sha: ${{ inputs.sha }}       # solo si el deploy despliega inputs.sha (pass_sha); por defecto github.sha
    #   branches: "stg main"         # ramas cuyo push cuenta (por defecto "stg main")
    #   runner: <org>-ci             # runner propio (ver Runners); por defecto ubuntu-latest
  deploy:
    needs: [ci, ci-gate]
    # Uno de los dos se salta: el deploy corre si el otro está en verde.
    if: ${{ !cancelled() && (needs.ci.result == 'success' || needs.ci-gate.result == 'success') }}
    # …
```

Un deploy que solo tiene `workflow_dispatch` puede quitar el job `ci` y dejar `needs: ci-gate`. Los
jobs que dependían de `ci` (por ejemplo `needs: [ci, deploy]`) pasan a la misma condición. Un
lanzamiento manual del deploy también pasa por la puerta: solo despliega commits con el CI en verde.

#### CI dentro del deploy (`workflow_call`) y filtro `paths`

Si `ci.yml` no corre en el push, sino que cada deploy lo llama con `workflow_call` en su job `ci`, no
hay push run de `ci.yml`: el CI en verde es el push run del propio deploy. Se pasan en `ci_workflows`
todos los workflows que llaman al mismo CI; basta uno en verde para el commit, porque el CI es el
mismo. Cuenta el run entero: si el deploy a `stg` falló, ese run no vale.

Si esos workflows tienen filtro `paths`, el commit promocionado puede no tener ningún run (por
ejemplo, solo cambió el changelog o la documentación). Con `paths` (los mismos globs del filtro del
deploy, separados por espacios o saltos de línea), la puerta busca el run en verde más reciente de un
antecesor del commit en esas ramas y compara los dos con la API de GitHub, sin checkout. Si ningún
fichero de esos `paths` cambió, el código que despliega ese deploy es el que ya pasó el CI y la puerta
pasa; si alguno cambió, falla. La comparación es conservadora: `*` también cruza `/`, no admite
patrones negados (`!`) y con 300 ficheros o más falla. Sin un run del commit ni `paths`, falla como
antes. Un run del commit pendiente o en rojo falla siempre, sin buscar antecesores.

```yaml
  ci-gate:
    if: github.event_name == 'workflow_dispatch'
    permissions:
      actions: read
      contents: read                 # la comparación de commits la necesita
    uses: mbedia-labs/stack-standard/.github/workflows/ci-gate.yml@<sha> # vX.Y.Z
    with:
      ci_workflows: deploy.yml deploy-web.yml
      paths: |                       # copia del filtro on.push.paths de este deploy
        apps/api/**
        .github/workflows/deploy.yml
        pnpm-lock.yaml
```

El job `gate` no declara permisos: usa los que le da el job que lo llama. Con `actions: read` basta
sin `paths`; con `paths` hace falta también `contents: read`; con `pr_jobs` (siguiente apartado),
`contents: read` y `pull-requests: read`.

#### Push a `stg`: no repetir el CI que ya pasó la PR

Opcional. Con `pr_jobs`, `ci-gate.yml` hace otra cosa: en un push, busca la PR fusionada que produjo el
commit y dice en su salida `pr_verified` si el CI de esa PR ya pasó sobre el mismo contenido. Si es
`'true'`, el deploy no repite el CI. Con cualquier otro resultado, el CI completo corre como siempre.

`pr_verified` es `'true'` solo si se cumple todo:

- una PR fusionada tiene ese commit como resultado (merge commit, squash o rebase);
- la ejecución más reciente de `ci_workflow` para el último commit de la PR terminó en verde;
- el árbol (tree SHA) del commit es idéntico al del commit de fusión que probó esa ejecución, o solo
  cambian ficheros de `pr_ignore_paths` (ver [más abajo](#ficheros-que-no-obligan-a-repetir-el-ci));
- cada job de `pr_jobs` corrió y acabó en `success`. Uno saltado no vale: es lo que pasa con los jobs
  pesados en una PR de solo Markdown.

Sin PR, con otro árbol, con la ejecución pendiente, en rojo o ausente, o con un error de la API, da
`'false'` y un aviso con el motivo; el job no falla.

**Condición de uso:** la rama tiene que estar al día con `stg` al fusionar; si no, se repite el CI. En
detalle, basta con que `stg` no haya cambiado desde la última ejecución del CI de la PR. Si otra PR
entró en medio, el contenido fusionado no lo probó nadie y el CI corre. La única excepción son los
ficheros de `pr_ignore_paths`.

El CI (`ci.yml`) declara qué commit probó. La API solo da la cabeza de la PR, no la fusión que se
probó, y comparar con la cabeza no basta: `stg` pudo tener un cambio durante el CI y revertirlo antes
de fusionar. El SHA va al principio de `run-name`:

```yaml
name: CI
run-name: ${{ github.sha }} ${{ github.event.pull_request.title }}
on:
  pull_request:
  workflow_call:
```

Los jobs deben usar el checkout por defecto (`actions/checkout` sin `ref`), que es ese commit.

En cada deploy que corre en el push:

```yaml
jobs:
  pr-ci:
    if: github.event_name == 'push'
    permissions:
      actions: read                  # ejecuciones y jobs del CI de la PR
      contents: read                 # árboles de los commits
      pull-requests: read            # la PR que produjo el commit
    uses: mbedia-labs/stack-standard/.github/workflows/ci-gate.yml@<sha> # vX.Y.Z
    with:
      ci_workflow: ci.yml            # el que corre en pull_request
      pr_jobs: |                     # uno por línea: todos los que el CI ejecutaría en el push
        lint
        test
        e2e
  ci:
    needs: pr-ci
    # != 'true': si pr-ci falla o no responde, el CI corre.
    if: ${{ !cancelled() && github.event_name != 'workflow_dispatch' && needs.pr-ci.outputs.pr_verified != 'true' }}
    uses: ./.github/workflows/ci.yml
  ci-gate:                           # promoción o lanzamiento manual: igual que arriba
    if: github.event_name == 'workflow_dispatch'
    permissions:
      actions: read
      contents: read
    uses: mbedia-labs/stack-standard/.github/workflows/ci-gate.yml@<sha> # vX.Y.Z
    with:
      ci_workflows: deploy.yml deploy-web.yml
      paths: |
        apps/api/**
  deploy:
    needs: [pr-ci, ci, ci-gate]
    if: ${{ !cancelled() && (needs.pr-ci.outputs.pr_verified == 'true' || needs.ci.result == 'success' || needs.ci-gate.result == 'success') }}
    # …
  smoke:
    needs: deploy
    # Sin una función de estado se saltaría: el success() implícito mira también los jobs anteriores
    # a deploy, y ahí siempre hay alguno saltado.
    if: ${{ !cancelled() && needs.deploy.result == 'success' }}
    # …
```

- `pr_jobs` lleva los nombres que muestra la pestaña Actions en la ejecución de la PR. Un nombre cubre
  también los jobs de su matriz (`test` cubre `test (1)` y `test (2)`) y los del workflow que llama
  (`e2e` cubre `e2e / run`), y todos deben estar en `success`. Si la matriz pone su propio nombre
  (`name: Test ${{ matrix.shard }}`), va una línea por job. Un job que falte en la lista y se salte en
  la PR no se detecta: la lista tiene que estar completa.
- Un job que en la PR prueba menos que en el push (por ejemplo, solo lo afectado) sigue contando como
  `success`. Quitarlo de `pr_jobs` no lo arregla: lo que no está en la lista no se comprueba. Si esa
  diferencia importa, haz lo mismo que con las PR de Renovate (siguiente apartado).
- La promoción no cambia. Un deploy a `stg` que se saltó el CI por esta vía termina en verde, y ese
  push es el que buscan la promoción y `ci-gate`.

##### Ficheros que no obligan a repetir el CI

Con `release: true`, cada promoción deja en `stg` un commit que solo toca `CHANGELOG.md`. Las PR cuyo CI
ya había empezado dejan de tener el mismo árbol que `stg` al fusionarse, y el deploy repite el CI entero.
`pr_ignore_paths` lo evita:

```yaml
    with:
      ci_workflow: ci.yml
      pr_jobs: |
        lint
        test
      pr_ignore_paths: CHANGELOG.md  # vacío por defecto: los árboles deben ser idénticos
```

- Son rutas exactas de fichero desde la raíz, separadas por espacios o líneas. No admite comodines
  (`*`, `?`, `[`): con uno, `pr_verified` es siempre `'false'` y el aviso lo dice. Una ruta con espacios
  no se puede poner.
- Se comparan los dos árboles completos: ficheros añadidos, borrados y cambios de contenido, modo o tipo.
  Si cambia un solo fichero fuera de la lista, el CI corre y el aviso lo nombra. Renombrar un fichero
  desde o hacia `CHANGELOG.md` cuenta como cambio del otro fichero, que también tendría que estar en la
  lista.
- Lo demás se exige igual: la ejecución más reciente en verde y los jobs de `pr_jobs` en `success`.
- Si la API falla o devuelve un árbol cortado (`truncated`, en repos muy grandes), el CI corre.

**Límite:** los cambios en esos ficheros se despliegan sin pasar el CI, tampoco el formato ni gitleaks.
Pon solo ficheros que no afecten a la compilación ni a los tests. Si la web muestra el `CHANGELOG.md` o
un test lo lee, no lo pongas.

##### PR de Renovate sin los tests pesados

Las PR de Renovate se saltan los tests pesados (ver [En el CI de los PR](#en-el-ci-de-los-pr)). Lo que
ve `ci-gate` depende de dónde esté el `if`:

- **En el job:** queda `skipped`. Si está en `pr_jobs`, `pr_verified` es `'false'` y el push ejecuta el
  CI completo.
- **En los steps:** el job acaba en `success` sin haberlos ejecutado. `pr_verified` es `'true'` y el push
  despliega sin que nadie los haya pasado. Ese push en verde también le vale a la promoción, salvo con
  `deps_verified: true`.

Para evitarlo, pon el `if` en el job. Si los tests pesados comparten job con otros, añade al CI un job
con el mismo `if` que solo sirva de señal, y su nombre a `pr_jobs`:

```yaml
  heavy-ran:                         # skipped cuando no corren los tests pesados
    if: ${{ !startsWith(github.head_ref || github.ref_name, 'renovate/') }}
    runs-on: ubuntu-latest
    steps:
      - run: echo "Esta ejecución incluye los tests pesados"
```

La alternativa es excluir esas PR en el `if` de `pr-ci`: si se salta, `pr_verified` queda vacío y el CI
corre. Es más frágil: en el push `github.head_ref` está vacío y `github.ref_name` es `stg`, así que hay
que reconocerlas por el autor o el mensaje del commit, que dependen de cómo se fusionó. Si no reconoce
una, se despliega sin los tests pesados.

#### Que un deploy antiguo no pise a uno nuevo

Un push que se salta el CI despliega en minutos. Uno anterior con el CI completo puede seguir en marcha,
desplegar después y dejar en `stg` código viejo. Cada workflow de deploy lleva un grupo de `concurrency`
en el nivel superior, fuera de `jobs`:

```yaml
concurrency:
  group: deploy-api-${{ github.ref }}   # un nombre distinto por workflow de deploy
  cancel-in-progress: false
```

Ponerlo solo en el job `deploy` no sirve: el push antiguo entra en el grupo al acabar su CI, cuando el
nuevo ya ha desplegado. El CI que se llama con `workflow_call` no puede usar el mismo grupo: ahí
`github.workflow` es el nombre del workflow de deploy, y las mayúsculas no distinguen grupos.

| `cancel-in-progress` | Ejecución en marcha | Push nuevo |
|---|---|---|
| `false` (por defecto) | Termina, y despliega si su CI pasa | Espera a que acabe y despliega después |
| `true` | Se cancela, aunque esté a mitad del deploy | Empieza cuando la anterior se ha cancelado |

Usa `false` si cortar un deploy a medias puede dejar el entorno roto (por ejemplo, con migraciones). En
los dos casos solo puede haber una ejecución en cola: si llega otra, la que esperaba se cancela y la nueva
ocupa su sitio. No se pierde código, porque el último push incluye los anteriores. `queue: max` guarda
hasta 100 en cola y no se puede combinar con `cancel-in-progress: true`; aquí no hace falta.

El grupo ordena por llegada, no por antigüedad del commit, y GitHub no garantiza el orden. **Relanzar a
mano un push antiguo** usa su commit original y lo despliega encima del nuevo. Para cerrarlo, cada job que
despliega comprueba, justo antes de hacerlo, si otra ejecución del mismo workflow y rama con un
`run_number` mayor ya desplegó en verde, y en ese caso falla. `run_number` no cambia al relanzar; la
fecha de inicio sí.

La comprobación va dentro de cada job que despliega o deshace un despliegue, no en uno solo ni en un job
previo: «Re-run failed jobs» solo repite los jobs fallidos y los que dependen de ellos. Un job que ya pasó
no se repite y conserva sus outputs, así que su comprobación sería la del intento anterior. En los jobs que
deshacen, solo si `github.run_attempt > 1`: al relanzar, pueden deshacer el despliegue de una ejecución más
nueva. En el primer intento el grupo impide que otra despliegue entre medias, y un fallo de la comprobación
dejaría sin deshacer un despliegue roto. Ese job solo debe correr si su ejecución llegó a desplegar.

La comprobación solo cuenta ejecuciones en verde. No ve una más nueva que desplegó y acabó en rojo (por
ejemplo, porque falló la verificación posterior), ni una que el relanzamiento canceló antes de desplegar.
Antes de relanzar una antigua, mira si hay alguna más nueva en rojo o cancelada. Si la hay, no relances la
antigua: relanza la más nueva o sube un commit que lo arregle. Para volver a una versión anterior, revierte
el commit en `stg`.

## Tests pesados de Renovate, de noche

Los tests pesados (e2e, Playwright) de cada PR de Renovate gastan muchos minutos de GitHub-hosted y casi
nunca fallan por un minor o un patch. Por eso los PR de Renovate se los saltan y los ejecuta un
workflow nocturno sobre `stg`, solo cuando cambian las dependencias. La promoción puede exigir que ese
nocturno haya cubierto las dependencias del commit que lleva a producción.

### En el CI de los PR

Cada job o step pesado lleva:

```yaml
if: ${{ !startsWith(github.head_ref || github.ref_name, 'renovate/') }}
```

Un step saltado deja el job en verde, y un job saltado por su `if` cuenta como superado en los checks
obligatorios, así que el automerge de Renovate no se bloquea. Lint, typecheck, unitarios, build y
auditorías siguen en los PR de Renovate.

Si el deploy usa `pr_jobs`, un step saltado no basta: ver
[PR de Renovate sin los tests pesados](#pr-de-renovate-sin-los-tests-pesados).

### El nocturno

`templates/nightly-heavy-checks.yml` se copia a `.github/workflows/nightly-heavy-checks.yml`. Su primer
job llama al reutilizable `nightly-deps-check.yml`, que hace:

1. **Desde el `schedule`** (corre en `main`): lanza el mismo workflow por `workflow_dispatch` sobre
   `stg` y termina. Los tests pesados nunca corren desde `main`.
2. **En `stg`**: compara los manifiestos de dependencias del commit (`pnpm-lock.yaml`,
   `pnpm-workspace.yaml`, `.npmrc`, `.nvmrc` y todos los `package.json`) con los de cada commit que
   probó un nocturno anterior en verde. Si coinciden con alguno, sale en verde sin ejecutar nada. Si
   no, el output `run` vale `true` y corren los jobs pesados del caller (`heavy`).

Cuenta como prueba un run por `workflow_dispatch` en `stg` del nocturno con todos los jobs de
`heavy_jobs` en `success`. Un run sin cambios (jobs pesados saltados) no cuenta. Si el job llama a un
workflow reutilizable, sus jobs internos (`heavy / …`) saltados por su propio `if` se aceptan siempre que
al menos uno termine en `success` y ninguno en otro estado (por ejemplo, los jobs solo de PR de un
`pr-checks.yml` llamado desde el nocturno). Un job pesado de nivel superior saltado no cuenta. La comparación es por
contenido: no importa si los commits son antecesores. El script es `scripts/deps-verified.mjs` de este
repo, en el mismo commit que el workflow fijado (`job.workflow_sha`); sus tests, en
`scripts/deps-verified.test.mjs`.

Inputs de `nightly-deps-check.yml`:

| Input | Por defecto | Qué |
|---|---|---|
| `branch` | `stg` | Rama donde corren los tests pesados |
| `heavy_jobs` | `heavy` | Nombres de los jobs pesados del caller, separados por espacios. Si algún nombre lleva espacios, sepáralos por comas o saltos de línea. Si el job llama a un workflow reutilizable, cuentan todos sus `heavy / …` |
| `paths` | vacío | Pathspecs de git de los manifiestos; vacío = la lista de arriba |
| `runs_on` | `ubuntu-latest` | Runner de la comprobación: una etiqueta o un array JSON de etiquetas (ver [Runners](#runners)). En un repo privado, el runner propio |

El job necesita `contents: read` y `actions: write` (para lanzar el workflow sobre `stg`). Los jobs
pesados del caller van en el runner que ya usen en `stg`: el código de `stg` ya pasó la espera de
`minimumReleaseAge` (ver [Runners](#runners)).

**La hora del cron no importa.** `schedule` solo corre en la rama por defecto y GitHub lo arranca con
retraso: con el cron a las 01:30 UTC se han visto arranques entre las 14:54 y las 20:48 UTC. Nada
depende de que el nocturno termine antes de la promoción: si no ha cubierto las dependencias, la
promoción se bloquea y se reintenta tras lanzarlo a mano. El workflow solo existe para `schedule` y
`workflow_dispatch` cuando está en `main`.

### La comprobación en la promoción

Con `deps_verified: true`, `promote-stg-to-main.yml` elige el commit de `stg` como siempre y, antes del
fast-forward, aplica el mismo script a ese commit. Si sus manifiestos no coinciden con los de un commit
que probó un nocturno en verde, falla con `Dependencies not verified` y no promociona. Desactivado por
defecto. Para activarlo con una variable del repo: `deps_verified: ${{ vars.DEPS_VERIFIED == 'true' }}`.

| Input | Por defecto | Qué |
|---|---|---|
| `deps_verified` | `false` | Activa la comprobación |
| `deps_workflow` | `nightly-heavy-checks.yml` | Fichero del nocturno del caller |
| `deps_jobs` | `heavy` | Igual que `heavy_jobs` del nocturno |
| `deps_paths` | vacío | Igual que `paths` del nocturno |

Para desbloquear: `gh workflow run nightly-heavy-checks.yml --ref stg` y, cuando termine en verde,
relanzar la promoción.

### Adoptarlo en un repo

1. En el CI de los PR, el `if` de arriba en cada job o step pesado. Si el nocturno llamará al CI, un
   input (por ejemplo `heavy_only`) que deje solo la parte pesada.
2. `templates/nightly-heavy-checks.yml` en `.github/workflows/`, con el SHA de este repo y el job
   `heavy` adaptado (llamar al CI o escribir los steps).
3. Fusionar en `stg` y promocionar a `main` (el `schedule` y el `workflow_dispatch` se leen de `main`).
4. Primer nocturno a mano: `gh workflow run nightly-heavy-checks.yml --ref stg`. Sin pruebas previas
   ejecuta los tests pesados y deja la primera prueba.
5. Tras unos días en verde, `deps_verified: true` en la promoción.

## Versionado

Con `release: true`, tras el fast-forward de `main` la promoción:

1. Calcula la versión con git-cliff sobre los commits convencionales desde el último tag: `feat` sube
   la menor, el resto el parche, y un cambio incompatible (`!` o `BREAKING CHANGE`) la mayor, o la
   menor mientras la versión sea `0.x`. Sin tags previos, `v0.1.0`.
2. Crea un tag anotado `vX.Y.Z` sobre el commit promocionado y un GitHub Release con sus notas.
3. Despacha los deploys (con `version=vX.Y.Z` si `pass_version: true`).
4. Regenera `CHANGELOG.md` y lo sube a `stg` con el commit `docs(changelog): vX.Y.Z`. Llega a `main`
   con la promoción siguiente.

Los GitHub Releases son la fuente de verdad; `CHANGELOG.md` es su espejo y no se edita a mano. Si el
repo tiene su propio `cliff.toml`, se usa ese; si no, el del workflow.

El commit del changelog no tiene ejecuciones en `stg` (lo sube `GITHUB_TOKEN`). La promoción lo salta:
si `stg` solo añade commits del changelog, no hay nada que promocionar y termina sin error.

Si `stg` está protegida, `GITHUB_TOKEN` no puede subir el changelog: el release se publica igual y el
job deja un aviso. Para que se suba, se pasa `stg_token`, un token de una GitHub App o un PAT
fine-grained con permiso para saltarse la protección de `stg` (`contents: write`). Con ese token el
commit sí dispara el CI de `stg`.

## Runners

| Qué | Dónde |
|---|---|
| Jobs de ramas `renovate/*` (el CI de los PRs de Renovate, sin los tests pesados) | GitHub-hosted (`ubuntu-latest`) |
| La promoción (`promote-stg-to-main`) y `ci-gate`: solo llaman a la API de GitHub | GitHub-hosted (`ubuntu-latest`) por defecto; el input `runner` los lleva al runner propio |
| Todo lo demás: CI de PRs propios, push a `stg`/`main`, deploys, crons | Self-hosted de la cuenta (`<org>-ci`) |
| Cualquier job de un repo público | GitHub-hosted (un self-hosted nunca ejecuta código de un repo público) |

El código que trae Renovate no se ha revisado: no corre en las máquinas propias hasta que está en
`stg`, tras la espera de `minimumReleaseAge`. Cada job de un repo privado usa:

```yaml
runs-on: ${{ startsWith(github.head_ref || github.ref_name, 'renovate/') && 'ubuntu-latest' || '<org>-ci' }}
```

`github.head_ref` es la rama del PR; en push y `workflow_dispatch` vale vacío y se usa `github.ref_name`.
Si se acaban los minutos de GitHub, el CI de Renovate no arranca y sus PRs se quedan sin fusionar: falla
cerrado, y el resto del CI sigue en los runners propios.

### Runner de los workflows reutilizables

`promote-stg-to-main.yml` y `ci-gate.yml` aceptan `runner` (`nightly-deps-check.yml`, `runs_on`). Por
defecto `ubuntu-latest`: quien no lo pasa sigue en GitHub-hosted. Si la cuenta se queda sin minutos de
GitHub, la promoción y la puerta del deploy no arrancan; con `runner` corren en el runner propio. Admite
una etiqueta o un array JSON de etiquetas, que se lee con `fromJSON` cuando el valor empieza por `[`:

```yaml
    with:
      runner: <org>-ci                          # una etiqueta
      # runner: '["self-hosted","<org>-ci"]'    # varias: el runner debe tener todas
```

El runner debe ser Linux y llevar lo que usan los scripts. La promoción y `ci-gate` comprueban `gh`,
`jq` (y la promoción `git` y `base64`) en su primer paso: si falta alguno, fallan con su nombre antes de
tocar nada.

| Workflow | Necesita en el runner | Opcional |
|---|---|---|
| `ci-gate.yml` | `bash`, `gh`, `jq`, coreutils (`sort`, `tr`, `awk`) | |
| `promote-stg-to-main.yml` | `bash`, `gh`, `jq`, `git`, `curl`, `tar`, GNU coreutils (`base64 -w0`) | `yq` (mikefarah): sin él, cada deploy se lanza sin aplicar su filtro `paths` |
| `nightly-deps-check.yml` | `bash`, `gh`, `git` | |

Node (con `deps_verified`) y `git-cliff` (con `release`) los instala el propio workflow, sin `sudo`. El
runner tiene que estar disponible para el repo que llama (grupo de runners de la organización).

## CI en runners self-hosted

Los jobs de un runner self-hosted comparten la red del host con sus servicios y con otros jobs que
corren a la vez. Por eso un job nunca ocupa un puerto fijo del host:

- Service containers sin puerto de host fijo y solo en loopback: `ports: ["127.0.0.1::5432"]` (Docker
  elige uno libre) y la URL con `${{ job.services.postgres.ports['5432'] }}`. Nada de `5432:5432`. El
  contexto `job` no existe en el `env:` del job: la URL se escribe en `$GITHUB_ENV` en el primer step
  (`echo "DATABASE_URL=postgresql://…@127.0.0.1:${{ job.services.postgres.ports['5432'] }}/db" >> "$GITHUB_ENV"`)
  o va en el `env:` de cada step.
- Los smoke tests que arrancan una imagen con `--network host` y la sondean en un puerto fijo van en
  `ubuntu-latest`: en un runner self-hosted chocarían con los servicios del host.
- Servidores de test (Playwright `webServer`, `next start`, APIs): puerto libre elegido en el propio job
  (por ejemplo `PORT=$(node -e "const n=require('net');(function t(){const p=20000+Math.floor(Math.random()*12000);const s=n.createServer().once('error',t).listen(p,'127.0.0.1',()=>{console.log(p);s.close()})})()")`),
  pasado por variable de entorno al config. El puerto se elige entre 20000 y 31999, fuera del rango
  efímero de Linux (32768–60999): `listen(0)` da uno de ese rango, y las conexiones salientes de otros
  jobs del mismo host pueden ocuparlo antes de que arranque el servidor (`EADDRINUSE`). Si el propio
  test arranca el servidor en su proceso (`app.listen(0, '127.0.0.1')` y lee el puerto asignado), no
  hace falta nada de esto: el puerto queda ocupado desde el primer momento.
- Los servicios permanentes del host no publican los puertos habituales de desarrollo (3000, 3001, 4173,
  5173, 5432, 6379, 8080, 9000).

## Runtime y gestor de paquetes

- Node 26 LTS: `.nvmrc` = `26`, `engines.node` = `>=26`, `node-version-file: .nvmrc` en CI, `FROM node:26-*` en Docker. El salto de mayor se aprueba en el Dependency Dashboard y llega como PR manual; `engines.node` se sube a mano en ese mismo PR.
- pnpm es el único gestor: `packageManager: pnpm@<última>`. Nada de npm, npx, yarn ni bun. La config de pnpm va en `pnpm-workspace.yaml`.
- En los proyectos, pnpm y Renovate mantienen `minimumReleaseAge` en 7 días para paquetes npm.
  Renovate la aplica también al resto de dependencias (ver [Espera de 7 días](#espera-de-7-días)).
  Las [alertas de seguridad](#ciclo-semanal) de Renovate pueden abrir un PR antes.
- `pnpm-workspace.yaml` lleva siempre:

  ```yaml
  minimumReleaseAge: 10080 # 7 días, en minutos
  blockExoticSubdeps: true
  trustPolicy: no-downgrade
  ```

### `minimumReleaseAge` en el CI y en el lockfile

El valor tiene que estar en el `pnpm-workspace.yaml` del repo. Si solo está en la config global de
pnpm de una máquina, solo se aplica ahí: el CI y Renovate usan el valor por defecto de pnpm, 1 día, y
un lockfile con paquetes de 2 a 6 días pasa el CI y falla después en local.

- **CI.** `pnpm install --frozen-lockfile` vuelve a comprobar cada entrada del lockfile contra
  `minimumReleaseAge` (salvo con `trustLockfile: true`, que no se usa) y falla con
  `ERR_PNPM_MINIMUM_RELEASE_AGE_VIOLATION`. No hace falta otro script. Para que el CI no pase en
  silencio si falta el ajuste, cada job que instala lleva antes este step, que lee la config efectiva
  de pnpm (fichero del repo y variables de entorno):

  ```yaml
  - name: minimumReleaseAge >= 7 days, lockfile checked
    run: |
      [ "$(pnpm config get minimumReleaseAge)" -ge 10080 ] 2>/dev/null && [ "$(pnpm config get trustLockfile)" != true ] ||
        { echo "::error::pnpm-workspace.yaml needs minimumReleaseAge >= 10080 and no trustLockfile: true"; exit 1; }
  - run: pnpm install --frozen-lockfile
  ```

- **Renovate.** El preset activa `minimumReleaseAgePackageManagerSync` con
  `npm.minimumReleaseAgePackageManager: "7 days"`. Renovate pasa a pnpm
  `--config.minimum-release-age` con el mayor entre ese valor y el del `pnpm-workspace.yaml`, también
  en el lock file maintenance, con la versión de pnpm de `packageManager`. Sin eso, el
  `minimumReleaseAge` de las `packageRules` solo retrasa el PR y no llega a pnpm. Si pnpm no encuentra
  una versión con 7 días, el PR sale con un error de artefacto que nombra los paquetes.
- **Al adoptarlo** en un repo cuyo lockfile ya tiene paquetes de menos de 7 días, el CI falla hasta que
  cumplan la espera (como mucho 7 días) o hasta regenerar el lockfile con la espera puesta
  (`pnpm clean --lockfile` y `pnpm install`). Nada de `minimumReleaseAgeExclude` para salir del paso.

### Herramientas de IA de uso local

La espera general es de 7 días. En equipos que adopten la excepción local, `update-stack`
puede actualizar las siguientes herramientas tras **48 horas** desde la publicación:

- Claude Code, Codex CLI, OpenCode y GSD globales con pnpm.
- Headroom, MemPalace y Graphify en sus entornos aislados de pipx o uv.

La espera de 48 horas también afecta a las dependencias que se resuelvan en esa operación.
Ejecuta la actualización por separado, fuera de los repositorios. Por ejemplo:

```bash
PNPM_CONFIG_MINIMUM_RELEASE_AGE=2880 pnpm add -g @openai/codex@latest
```

No exportes la variable ni cambies la configuración global de pnpm. La excepción no se
aplica a los proyectos, al CI ni al preset de Renovate.

## Imágenes Docker

Toda imagen que se despliega sale de un fichero que Renovate lee, con versión exacta y digest:

| Caso | Dónde vive la versión |
|---|---|
| Código propio | `FROM` del Dockerfile de la app. |
| Imagen de terceros en Cloud Run | `infra/<servicio>/Dockerfile` con solo `FROM <imagen>:<versión>@sha256:…`. El CI la construye, la sube a Artifact Registry y despliega con `gcloud run deploy --image …@<digest>`. Sin YAML de servicio ni `services replace`. |
| Host con docker compose | `image: <imagen>:<versión>@sha256:…` literal en el compose. Sin variables ni `.env` para la imagen. |

- Tag con versión exacta (`3.5.0`, `v2.9.1`). Nunca `latest` ni tags de major (`3`): cambian sin
  aviso y Renovate no tiene versión con la que comparar.
- El `FROM` apunta al registro de origen (Docker Hub, ghcr.io), no a un mirror: Renovate consulta
  las versiones ahí.
- El digest lo añade y mantiene Renovate (`docker:pinDigests`). En ghcr.io, mcr.microsoft.com y otros
  registros sin fechas, las versiones nuevas esperan a que una persona las apruebe en el Dependency
  Dashboard (ver [Espera de 7 días](#espera-de-7-días)).

Servicios de infraestructura sin staging (solo `main`): el CI del PR arranca la imagen nueva y
comprueba que responde (smoke test). Es la puerta del automerge, porque fusionar despliega a
producción.

## Cambios en este repo

Cada merge a `main` crea solo su tag `vX.Y.Z` y su GitHub Release (`.github/workflows/release.yml`,
con la misma config de git-cliff que la promoción: `feat` sube la menor y el resto el parche). Los
repos fijan el workflow por SHA y Renovate les propone el nuevo. El preset (`default.json`) se lee de `main`, así que cualquier cambio en él afecta a todos
los repos en la siguiente ejecución de Renovate.
