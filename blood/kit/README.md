# `nf.kit`: los componentes que no saben nada de NF

Botones, campos, desplazamiento, tema y visor de registros, dibujados con `pkg/ui`. Valen para la ventana de Windows y
para la web. Están listos para sacarlos algún día a una biblioteca; hoy son un paquete más de este repositorio.

## Qué hay

| Carpeta | Contiene |
|---|---|
| `look` | Tema (colores, esquinas, densidad), medidas de las letras, iconos, colores de un cambio y de una terminal |
| `parts` | Botón, botón de icono, interruptor, píldora, búsqueda, texto en líneas, desplazamiento, avisos al pasar el ratón |
| `log` | `log_viewer`: almacén, índice, visor y barra |

`parts/hears.blood` dice qué pide el paquete a quien lo usa: convertir en mensajes suyos los del paquete (`Hears`) y
guardar cuánto se ha desplazado cada área (`Keeps`). NF lo hace en `blood/page/shell/kit.blood`.

## El visor de registros

```blood
let store = nf.kit.log_viewer.LogStore {}                        // guarda 10.000 líneas; `most` lo cambia
let log = nf.kit.log_viewer.LogViewer.open(move store, labels)   // `labels` trae todos los textos

log.append("app", lines, mut cmds)                               // líneas enteras
log.write("app", bytes, LogInput { text: "", source: "web" }, mut cmds)  // un trozo tal como sale del proceso
log.on("app", act, mut cmds)                                     // sus mensajes, que llegan por `Listens`
for ask in log.take_asks() { … }                                 // copiar un texto o decirlo a un lector de pantalla

nf.kit.log_viewer.draw(mut v, "app", log, theme, w, h, Frame { base: theme.page, title: "Logs" })
```

- El nivel es el que da quien escribe. Si no da ninguno, se lee del texto: `ERROR`, `[warn]`, `TypeError:`…
  `reads_levels: false` lo apaga.
- `highlight` es `.Levels` (solo el nivel, como en Eskais UI), `.Full` (los colores de la terminal) o `.None`.
- Un ejemplo que funciona: `node blood/samples/run.mjs CARPETA web`, y la muestra `log`.

Diferencias con el de Eskais UI: no tiene las acciones para agentes ni el aviso de cada línea nueva, solo el de los
errores. En `.Full` no hay negrita, cursiva, subrayado ni fondo.

## Reglas

- Solo depende de `ui`, `ui.tokens` y la biblioteca estándar. `kit_tests.blood` falla si una línea o el `package.blood`
  nombra otro `nf.*`. Hace falta: dentro del repositorio, `blood check` deja usar un paquete sin declararlo.
- Un componente que ya existe en Eskais UI se llama igual.
- Ningún texto fijo: los pone quien lo usa.
- Colores, esquinas, espacios y tamaño táctil salen del tema.
- Las piezas valen para cualquier mensaje (`ui.View<M>`) y cada componente lleva sus pruebas.

## Los nombres, por ahora

Las piezas que vienen de la página conservan su nombre (`nf.page.theme`, `nf.page.controls`…) para no tocar el resto
de la página mientras otros la cambian. Blood deja que un paquete declare cualquier nombre y no tiene alias de tipos,
así que un puente habría duplicado los tipos. Cambiarlos es sustituir estos prefijos en todo `blood/`:
`nf.page.theme`, `.metrics`, `.icon`, `.controls`, `.prose`, `.place`, `.scroller`, `.tips` y `.marks` (las píldoras).

## Qué falta por mover

| Pieza (`blood/page/parts`) | Qué estorba |
|---|---|
| `facts`, `tabs`, `rows`, `typing` | Casi nada: el tipo del mensaje |
| `dialog` | El tipo del mensaje y los textos de cerrar |
| `area` (texto en varias líneas) | Lee su borrador de `nf.page.State` |
| `choices` (menús y opciones) | Los menús y capas de la página |
| `table` | Orden y desplazamiento guardados en `nf.page.State` |
| `chart` | Las cuentas de ejes y etiquetas están en `nf.view` |
| `drawing` | Una curva de la historia de git, de `nf.view` |
| `marks` | Los iconos de estado de una tarea, de `nf.contracts` |
| `agent`, `grid` | Son de NF: se quedan |
| `blood/page/diff` (visor de cambios) | El documento y las filas están en `nf.view` |
| El aro del foco de los botones | Lo pinta `nf.page.ring`, en `blood/page/shell/frame.blood` |
