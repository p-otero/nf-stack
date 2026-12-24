# Entornos por tarea: arranque, direcciones y `.env`

**Aprobado por Pablo el 24-12-2026.** Sustituye a la idea de arrancar las apps con nf-ports. Lo pedido por Pablo va marcado con (P).

## Qué tiene que cumplir

- NF da a cada tarea o worktree su dirección, y dos a la vez no se pisan (P).
- No obliga a instalar nf-ports ni nada en el proyecto (P).
- Gestiona los `.env`: los mismos para todos los worktrees, o editados en uno (P).
- Una tarea es una app y, normalmente, un worktree (P). La app puede tener partes, como web y API, que arrancan y paran
  juntas.

## La pieza central: el entorno

Un **entorno** es un worktree con lo que necesita para funcionar. NF lo prepara la primera vez que ve el worktree y lo
conserva mientras exista.

| Parte | Qué es | Dónde se guarda |
|---|---|---|
| Nombre | `tdw-005`, el de la tarea; sin tarea, el de la rama | `~/.nf` |
| Puertos | Uno fijo por parte de la app, reservado para ese worktree | `~/.nf` |
| `.env` | Los valores comunes, los cambios de este worktree y las direcciones | En el worktree, y los cambios en `~/.nf` |
| Preparación | Instalar dependencias, migraciones | La orden, en la configuración del proyecto |
| App | Sus partes y en qué orden arrancan | Detectado en la rama, con correcciones en el proyecto |

## Direcciones: un nombre por tarea, sin proxy

```text
tarea TDW-005   web  http://tdw-005.localhost:4310     api  http://tdw-005.localhost:4311
tarea TDW-006   web  http://tdw-006.localhost:4320     api  http://tdw-006.localhost:4321
```

- El nombre es de la tarea y el puerto, de la app. El navegador lleva cualquier nombre `.localhost` a este PC sin
  instalar nada: ni proxy, ni certificado, ni administrador.
- El nombre hace falta. El navegador comparte las cookies entre puertos: con `localhost` a secas, entrar en una rama
  cierra la sesión de la otra. Comprobado en Chrome: con nombres distintos no ocurre.
- El front y la API de una tarea comparten nombre, así que la cookie de sesión llega a los dos.
- Vite (comprobado con la 8.3.8) y Next.js (leído en su código) aceptan estos nombres sin configurar nada.
- Node no resuelve `.localhost` en Windows (comprobado). Entre servidores se usa `127.0.0.1` y el mismo puerto.

Cómo recibe cada app su puerto: la variable `PORT`; el argumento de su herramienta cuando la ignora, como Vite; o la
variable que diga el proyecto. NF comprueba que la app escucha ahí y, si no, explica por qué.

**Límite:** un acceso con Google o similar exige una dirección fija registrada. Para eso una app puede pedir **puerto
fijo**: lo tiene el worktree que elija la persona y se abre en `http://localhost:3000`; los demás usan el suyo (P).

## `.env`: comunes y por worktree

Cuatro capas; cada una pisa a la anterior:

1. Lo que trae la rama en git.
2. **Comunes:** los `.env` del checkout principal, que se editan desde NF (P). No hay un almacén nuevo: son los
   ficheros de siempre.
3. **De este worktree:** solo las claves que cambian.
4. **De NF:** puertos y direcciones, con plantillas: `VITE_API_URL={url:api}`, `CORS_ORIGIN={url:web}`,
   `DATABASE_URL=postgres://localhost/tienda_{task}`.

- NF escribe el resultado en el worktree, con los nombres de fichero del proyecto. Así lo usan también los tests y el
  agente, no solo la app que arranca NF. Por eso los puertos son fijos: quien arranque a mano tampoco choca.
- Solo escribe si git ignora ese fichero, y nunca encima de uno que no escribió: antes compara, y las diferencias pasan a
  ser cambios de ese worktree.
- Al editar un valor se elige **solo este worktree** o **todos**. «Todos» cambia el checkout principal y rehace los demás.
- Si la rama añade una clave en `.env.example` que nadie tiene, la pide antes de arrancar.
- Los valores se ven tapados. No salen en los registros de NF, ni en el tablero, ni en el móvil.

## Arrancar

```text
worktree nuevo → nombre y puertos → .env → preparación → apps → comprobar que responden → abrir
```

- **Detección en la rama:** `t3.json`, espacios de trabajo y `package.json`, y el tipo de cada app (front, API). Lo que
  no acierte se corrige en la configuración del proyecto en NF.
- Si el proyecto ya tiene `nfp.json`, NF lee sus correcciones para no escribirlas dos veces. No ejecuta nf-ports.
- Una app por tarea (P). Si tiene web y API, son partes con un solo botón y registros separados. Una de escritorio no
  tiene dirección.
- Ninguna orden se ejecuta hasta que la persona la acepta. Si la rama la cambia, se vuelve a preguntar.
- **Para agentes y terminal:** `nf run -- <orden>` ejecuta con el entorno de ese worktree; `nf env` dice sus direcciones y
  qué claves tiene, sin valores.

## Desde el móvil

Se prueba desde la PWA igual que en el PC (P): se arranca la tarea, se ven sus registros, se abre y se para.

```text
Try it en la PWA → NF arranca la app en el PC → publica sus puertos en Tailscale → se abre http://pc.red.ts.net:4310
```

- `tdw-005.localhost` solo existe en el PC. En el móvil la dirección es la del PC en Tailscale, con el mismo puerto.
- Si la app recibe direcciones de NF (`{url:api}`), arranca con las del móvil. Si ya corría con las del PC, NF avisa y la
  reinicia. Si no usa ninguna, sirve la misma sin reiniciar.
- Los puertos se publican mientras la app corre y se retiran al pararla. Nunca con Funnel. Los ve cualquiera de la red de
  Tailscale del PC, no solo la persona dueña.
- La persona dueña arranca y para desde el móvil las órdenes ya aceptadas. Aceptar una orden nueva y ver o editar valores
  de `.env`, solo en el PC. `try.fromPhone: false` lo apaga.
- Vite deja añadir el nombre del PC con una variable de entorno (comprobado). Next.js pide configurarlo en el proyecto, y
  NF lo dice antes de arrancar.
- Todas las tareas comparten nombre en el móvil y, por tanto, sesión: al probar otra puede pedir entrar de nuevo.
- La dirección es HTTP. Fuera de `localhost` el navegador no da cámara, portapapeles ni cookies `Secure` por HTTP. Una app
  que los necesite pide HTTPS en Tailscale, que se activa en su cuenta. Queda para después.

## Lo que ya sirve del motor actual

En la rama `feat/blood-try-it-engine`: el proceso que vigila la app, parar el árbol entero, registros, órdenes aceptadas,
apps de escritorio y `t3.json`. Cambia: las partes de la app sin nf-ports, puertos fijos y nombres. Sobra: ejecutar
`nfp up` y su proxy.

## Por qué con puerto

Pablo eligió la dirección con puerto. Las dos opciones usan un nombre por tarea y separan las sesiones:

| | Con puerto: `http://tdw-005.localhost:4310` | Sin puerto: `http://tdw-005.tienda.localhost` |
|---|---|---|
| Qué hace falta | Nada | Un proxy de NF en el puerto 80, encendido mientras haya algo en marcha |
| Si NF falla o se cierra | La app sigue | La app sigue, pero su dirección no abre |
| Recarga en caliente y subidas | Directas | Pasan por el proxy, que tiene que soportarlas |
| Puerto ocupado | NF elige otro | Si otro programa tiene el 80, vuelve a hacer falta el puerto |
| Web y API | Mismo nombre: la sesión llega a las dos | Un nombre por parte, o repartir por rutas |

Comprobado en Chrome y en este PC: el puerto 80 se abre sin administrador, y las dos opciones valen por HTTP, cookies
`Secure` incluidas. No hace falta certificado. El proxy se puede añadir después sin rehacer lo demás.

## Base de datos

Una común para todas las tareas, y una propia en la que toque migraciones (P): se cambia `DATABASE_URL` solo en su
worktree.

## Orden

1. Nombres, puertos y `.env` por worktree, con `nf env` y `nf run`.
2. La app con sus partes sobre el motor que ya hay, y la detección.
3. Pantallas: «Try it» y las del entorno. Las 27 están aprobadas (P); viven en la rama
   `feat/task-environment-screens-design`, en `docs/blood-port/screens.md`.
4. Móvil.
