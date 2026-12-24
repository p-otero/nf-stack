# Arquitectura de NF en Blood

Un solo `nf.exe` con cuatro caras sobre los mismos datos. Lo decidido por Pablo el 2026-12-24 va marcado con (P).

```text
 Agentes en T3 Code        Persona en el PC          Navegador: T3 Code, otras apps, móvil
        │                         │                               │
   órdenes `nf`            ventana `nf app`              página web (la misma, en WebAssembly)
        │                         │                               │
        │                         │                     servidor `nf serve`, solo en 127.0.0.1
        │                         │                               │   └─ Tailscale, solo para el dueño
        └────────────┬────────────┴───────────────────────────────┘
                     │
        reglas de tareas, intentos y revisiones (`nf.work`)
                     │
     SQLite en `~/.nf`   ·   git (en el proceso o `git.exe`)   ·   lectura de T3 Code, Pi y GitHub
```

## Las caras

| Cara | Para qué | Proceso |
|---|---|---|
| Órdenes `nf` | Los agentes y la terminal | Uno por orden, unos 10 ms |
| Ventana `nf app` | Revisar en el PC. Es la principal (P) | Lee la base sin servidor |
| Web | Cualquier navegador integrado, T3 Code incluido, y el móvil. Completa, no recortada (P) | La sirve `nf serve` |
| Servidor `nf serve` | Lo que necesita la web. Con el acceso desde el móvil encendido, sigue aunque se cierre la ventana | Uno por carpeta de datos, en segundo plano |

- **Una sola interfaz.** `nf.page` y `nf.view` valen para la ventana y para la web. Una función nueva sale en las dos,
  salvo lo que solo tiene sentido en una, como la barra de título.
- **La ventana no transmite nada.** Encender el acceso desde el móvil arranca el `nf serve` en segundo plano que ya
  existe. Quien no lo use no paga su memoria.
- **Los datos se quedan en el PC.** No hay nube propia: si el PC está apagado o suspendido, el móvil no entra.

## El móvil

1. En la ventana, «Acceso desde el móvil» enciende el servidor y la entrada privada de Tailscale, y enseña un QR.
2. El teléfono abre esa dirección y la guarda en la pantalla de inicio: icono propio y pantalla completa (PWA).
3. Solo entra la cuenta de Tailscale dueña del PC. Nunca `tailscale funnel`.

Los avisos al teléfono los da T3 Code. Los propios pedirían HTTPS, y el certificado publica el nombre del PC: aplazado.

## Probar la app de una tarea («Try it»)

| App | En el PC | En el móvil |
|---|---|---|
| Web | NF arranca la rama en su worktree y abre el navegador | La misma, por Tailscale, en un puerto propio |
| De escritorio | NF la compila y la abre en su ventana | Capturas y vídeo del agente, o escritorio remoto. NF no transmite ventanas (P) |

NF guarda qué arrancó, enseña sus registros y lo para. Una app web no puede leer ni usar la dirección de NF: va en
otro puerto y sin su token.

NF da a cada worktree su dirección y su `.env` sin que dos se pisen, y sin obligar a usar nf-ports (P). Está
acordado en [environments.md](environments.md).

## La tarea

Pulsar una tarjeta del tablero abre la tarea a pantalla completa, con la barra lateral a la vista; el diálogo desaparece
(P). Volver deja el tablero donde estaba. Las tarjetas en revisión conservan `Approve` y `Reject`, para aprobar rápido
sin abrir la tarea (P). El cambio de tarea enseña solo las del proyecto abierto (P).

## Los componentes

Los que no saben nada de NF (botones, campos, diálogos, tablas, desplazamiento, visor de registros, visor de cambios,
tema) van en un paquete propio que solo depende de `pkg/ui`. Así se podrán sacar a una biblioteca, quizá como segundo
lenguaje de Eskais UI (P). De momento solo quedan listos: ni biblioteca, ni repositorio, ni publicación.
El paquete es [`blood/kit`](../../blood/kit/README.md), que dice qué hay y qué falta por mover.

- No nombran tareas, intentos ni ningún tipo de `nf.*`; reciben texto y datos, y valen para cualquier mensaje.
- Se llaman como en Eskais UI cuando son lo mismo, y toman de su tema los colores, las esquinas y la densidad.
- Cada uno lleva sus pruebas y no trae textos fijos: los pone quien lo usa.

## Cambios grandes

La lista de ficheros llega entera y el parche de cada uno se pide al verlo, sin el tope de 2 MB o 300 ficheros
heredado de la versión en TypeScript.

- `/api/git/commit`, `compare` y `worktree` siguen contestando igual. Con `patches=first` dan todos los ficheros con
  sus líneas, los primeros 256 KB de parches y una marca por fichero que cambia cuando cambia su contenido.
- `/api/git/patch` da los parches de los ficheros que se le nombran: hasta 64, y hasta 1 MB. Un fichero que no cabe se
  sigue pidiendo desde `at`, donde dijo `next`.
- `nf.page.diff` anota la caja en la que se dibujó; tras cada fotograma, `Feed.turn` pide lo que está a dos pantallas
  por delante y una por detrás, con dos peticiones a la vez como mucho. Lo que falla se queda en su sitio con «Retry».
- Un fichero sin cargar ocupa lo que dicen sus líneas. Al llegar, la vista se queda donde estaba.
- Desde 60.000 filas se sueltan los ficheros más lejanos, hasta dejar 40.000.
- Los ficheros sin seguimiento se siguen cortando en 2.000, con su aviso.
