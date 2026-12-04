# CLAUDE.md — Virtual Grade

## Qué es esto
Plataforma de tareas, exámenes y asistencia para grupos de LEIP (UPN Unidad 321 Zacatecas).
Sustituye el flujo actual de foto + WhatsApp/Telegram por una app con autenticación real,
entrega de archivos, calificación (manual para tareas, automática para exámenes), registro
de asistencia por sesión, y una calificación final por estudiante que combina las tres
categorías según la ponderación que define cada docente en su curso.

Este proyecto es **independiente**. No debe tocar, reutilizar ni referenciar los repos o
proyectos de Supabase de `aula-virtual-dena` ni `miniapp-academica` (backend/frontend). Si
alguna tarea requiere código o configuración de esos proyectos, pregúntame primero.

## Stack
- Next.js (App Router) + TypeScript + TailwindCSS
- Supabase: Postgres con RLS, Supabase Auth, Supabase Storage
- Despliegue en Vercel

## Decisiones de arquitectura (y por qué)
Este proyecto viene de un prototipo probado como artifact de Claude (React + almacenamiento
en el navegador). Al construir la versión real, estas son las diferencias deliberadas:

- **Autenticación real para ambos roles.** El prototipo usaba un PIN fijo ("1234") para el
  docente y contraseñas en texto plano para estudiantes — válido para probar el flujo, no
  para producción. Aquí ambos roles se autentican con Supabase Auth (email + contraseña).
- **Archivos en Supabase Storage, no en la base de datos.** El prototipo guardaba los
  archivos como base64 con un tope artificial de 3 MB. Aquí los archivos van a buckets de
  Storage; la base de datos solo guarda la ruta.
- **Esquema relacional normalizado.** El prototipo guardaba alumnos y preguntas como arrays
  embebidos en un solo JSON. Aquí van en tablas propias con relaciones foráneas (ver abajo).
- **Sin calificación automática por IA para tareas.** El docente califica manualmente cada
  tarea. El examen de opción múltiple sí se autocalifica, pero con lógica determinista
  (conteo de puntos), sin llamar a ningún modelo.
- **Sin código de actividad ni rúbrica de evaluación.** Decisión explícita tras probar el
  prototipo: las actividades se identifican por título, y la calificación es una nota
  (0-10) más retroalimentación libre, sin desglose por criterios.
- **Lecturas protegidas server-side con la secret key, no con RLS nueva.** Dos casos: la
  columna `correcta` de `preguntas_examen` (esa tabla no tiene ninguna policy — es
  inaccesible salvo con la secret key), y la asistencia de un estudiante en
  `/estudiante/cursos/[id]` (esas tablas solo tienen policy de lectura para el docente). En
  ambos casos el patrón es el mismo: verificar con el cliente normal (RLS) que quien pide
  el dato tiene derecho a verlo, y **solo después** usar `lib/supabase/admin.ts` para leer
  nada más lo puntual — nunca la tabla cruda, nunca datos de otro usuario. Si hace falta
  este patrón en un caso nuevo, seguirlo en vez de agregar una policy de lectura amplia.
- **`actividades.ponderacion` quedó en el esquema pero sin usar.** La ponderación se movió a
  nivel curso (ver "Calificación final" abajo); dentro de cada categoría (tareas, exámenes)
  todas las actividades cuentan igual entre sí (promedio simple). La columna no se eliminó
  a propósito — ya tiene `default 10` y hay actividades reales con valores ahí — pero
  ningún formulario la muestra ni la escribe. No reactivarla sin decisión explícita.

## Roles
- **DOCENTE** (solo correos en `docentes_autorizados`, ver abajo): crea cursos (con clave de acceso) y define ahí la ponderación de tareas,
  exámenes y asistencia; publica actividades (tarea o examen) y puede editarlas después
  (incluso con entregas ya recibidas); adjunta material de apoyo; revisa entregas y
  califica tareas; toma asistencia por sesión (una por día).
- **ESTUDIANTE**: se inscribe a un curso con su clave de acceso, entrega tareas (archivo +
  comentario opcional) o responde exámenes de opción múltiple (autocalificados), y ve su
  calificación final combinada del curso.

## Reglas de negocio confirmadas en el prototipo
- Una actividad tiene `fecha_apertura` (opcional) y `fecha_cierre` (obligatoria). Fuera de
  ese rango, o si el docente la bloquea manualmente, no admite entregas.
- Al eliminar una actividad se eliminan también sus entregas asociadas y sus archivos en
  Storage (materiales y entregas).
- Formatos de archivo permitidos, tanto para material de apoyo como para entregas: PDF,
  DOCX, JPG, PNG.
- El examen de opción múltiple se autocalifica al momento de la entrega. Las tareas quedan
  en estado `PENDIENTE` hasta que el docente asigna calificación (0-10) y retroalimentación.
- Un estudiante solo puede entregar una vez por actividad. Para un reenvío, el docente
  elimina la entrega (ver "Eliminar la entrega de un estudiante" abajo).

## Funcionalidad agregada durante el desarrollo (no venía del prototipo)
- **Edición de tareas y exámenes.** El docente puede editar título, instrucciones, fechas,
  material (reemplazar o quitar) y, en un examen, las preguntas — se permite aunque ya
  haya entregas. Al editar un examen, las preguntas solo se reemplazan si de verdad
  cambiaron (se comparan contra las actuales); si no cambiaron, no se tocan, para no
  arrastrar en cascada las `respuestas_examen` ya presentadas solo por guardar un cambio
  no relacionado (p. ej. la fecha de cierre). Si el examen ya tiene respuestas y sí se
  edita, se le avisa al docente antes de guardar, pero no se bloquea.
- **`/login` separado de `/registro`.** El prototipo y las primeras versiones solo tenían
  alta de cuenta; se agregó inicio de sesión normal (`signInWithPassword`) con el mismo
  redirect por rol.
- **Asistencia por sesión.** `sesiones_asistencia` (una fila por día de clase tomado en un
  curso, `unique(curso_id, fecha)` para que no se dupliquen) y `asistencias` (una fila por
  estudiante inscrito por sesión, `presente`/`ausente`/`justificado`, por default
  `presente`). Solo el docente dueño del curso puede tomarla; la lectura para el estudiante
  no pasa por RLS — ver el patrón de secret key arriba. `justificado` se agregó después
  (migración `20260822120000`) y se excluye por completo del % de asistencia: no cuenta ni
  como presente ni como ausente, ni en el numerador ni en el denominador (ver siguiente
  punto). El resumen por sesión que ve el docente muestra los tres conteos por separado.
- **Ponderación configurable por curso y calificación final combinada.** Cada curso tiene
  `porcentaje_tareas` + `porcentaje_examenes` + `porcentaje_asistencia`, editables por el
  docente pero deben sumar 100 (`CHECK` en base de datos además de la validación en la
  app). La calificación final de un estudiante combina: promedio simple de tareas
  calificadas, promedio simple de exámenes calificados, y % de asistencia. El % de
  asistencia es `presentes / (presentes + ausentes)` *desde que ese estudiante se
  inscribió* (no desde el inicio del curso) — los registros `justificado` no suman a
  ninguno de los dos lados de esa división. Si `presentes + ausentes = 0` (sin registros
  todavía, o el estudiante solo tiene justificados), no hay dato para esa categoría: se
  excluye del cálculo y su peso se reparte proporcionalmente entre las que sí tienen —
  nunca cuenta como 0 — y se le indica al estudiante que es una calificación parcial. Ver
  `lib/calificacion-final.ts` (`calcularPorcentajeAsistencia`, `calcularCalificacionFinal`,
  `promedioCalificaciones`). El promedio de tareas/exámenes de un estudiante (solo entregas
  calificadas, excluye las que no) vive en `promedioCalificaciones` — la usan tanto la vista
  del estudiante como el libro de calificaciones del docente, para no duplicar la lógica.
- **Promedio del estudiante sobre el total de actividades** (25-nov-2026, decisión del
  docente). Solo `/estudiante/cursos/[id]` y su PDF: tareas = suma de calificaciones /
  N_tareas, exámenes = suma / N_exámenes (intento más reciente), con lo no entregado, sin
  calificar o aún no creado contando 0. `N = max(5, actividades visibles)`
  (`TOTAL_TAREAS_PREVISTAS`, `TOTAL_EXAMENES_PREVISTOS` y `totalActividadesCurso` en
  `lib/promedio-total-curso.ts`, el único lugar que decide N). Las actividades ocultas no
  suman ni dividen. Asistencia igual que siempre; si no hay presentes ni ausentes se
  excluye y el divisor es peso_tareas + peso_exámenes. Nota final a 2 decimales. **El
  libro del docente, su Excel y el resumen del grupo siguen con `lib/calificacion-final.ts`
  (promedio solo de lo calificado), así que pueden dar un número distinto al del
  estudiante.** Lo de abajo sobre "la misma fórmula que la vista del estudiante" ya solo
  aplica al % de asistencia.
- **Libro de calificaciones del docente.** `/docente/cursos/[id]/calificaciones`, enlazada
  desde `/docente/cursos/[id]`. Una fila por estudiante inscrito, una columna por tarea
  (nota, "Sin calificar" si hay entrega sin evaluar, "Sin entregar" si no hay entrega), una
  columna por examen ("No presentado" si no hay entrega, "Sin calificar" si tiene preguntas
  abiertas que el docente no ha calificado), % de asistencia y la calificación final
  resaltada, calculados con las mismas funciones de `lib/calificacion-final.ts` que usa la
  vista del estudiante (no hay una segunda fórmula). El % de asistencia se calcula por
  estudiante desde su propia fecha de inscripción, igual que en su vista individual; a
  diferencia de ahí, aquí no hace falta la secret key porque `asistencias` y
  `sesiones_asistencia` ya tienen policy de lectura para el docente dueño del curso. Con
  overflow-x-auto y primera columna fija (`sticky left-0`) para cursos con muchas
  actividades. Toda esta obtención de datos y cálculo por estudiante vive en
  `lib/libro-calificaciones.ts` (`obtenerLibroCalificaciones`, más `textoCeldaTarea` /
  `textoCeldaExamen` / `textoAsistencia` / `textoCalificacionFinalBase` /
  `textoCalificacionFinalConParcial` para el texto exacto de cada celda) — ni la página ni
  la exportación a Excel recalculan nada por su cuenta, ambas consumen esa misma función.
- **Exportación del libro de calificaciones a Excel.** Botón "Exportar a Excel" en el libro
  de calificaciones, visible solo si hay estudiantes inscritos. Descarga un `.xlsx` real
  generado en el servidor con `exceljs` desde
  `app/docente/cursos/[id]/calificaciones/export/route.ts` (Route Handler, no una página) —
  repite ahí las mismas verificaciones de sesión/rol/dueño del curso que la página, porque
  una ruta de servidor no hereda esa protección. Mismas columnas y mismos textos que la
  tabla en pantalla (vía las funciones de `lib/libro-calificaciones.ts`); la nota final
  parcial se distingue con el sufijo de texto " (parcial)" en la misma celda, ya que un
  `.xlsx` no puede reproducir el color aparte que usa la pantalla. Nombre del archivo:
  `calificaciones-{slug-del-curso}-{fecha-de-hoy}.xlsx`, con el slug sin acentos ni
  caracteres especiales para que el header `Content-Disposition` no tenga problemas.
- **Resumen de aprovechamiento del grupo.** Tarjeta "Resumen del grupo" arriba de la tabla
  del libro de calificaciones: promedio del grupo y cuántos estudiantes tienen calificación
  final menor a 6 (con "Ver quiénes", con 2 decimales). `resumirGrupo`
  (`lib/resumen-grupo.ts`) **no calcula ninguna nota**: solo agrega el `resultado` que
  `obtenerLibroCalificaciones` ya calculó para cada fila, así nunca contradice la columna
  "Final". Reglas, explicadas también en la tarjeta: promedio simple por estudiante; quien
  no tiene calificación final ("Sin datos") se excluye del promedio y del conteo, nunca
  cuenta como 0; las parciales sí entran y se cuentan aparte; "menor a 6" es estricto y se
  compara con el valor de 2 decimales (un 5.96 se ve "6.0/10" en la tabla y sí cuenta);
  grupo vacío o sin ninguna nota → "Sin datos". Cuenta cuentas inscritas, no personas: un
  alumno con dos cuentas cuenta dos veces. No va en la exportación a Excel. Pruebas
  unitarias con datos sintéticos en `tests/unit/` (`npm test`, test runner de Node, sin
  Supabase); por eso `tsconfig.json` tiene `allowImportingTsExtensions`.
- **Eliminar una sesión de asistencia.** Botón "Eliminar" junto a cada fecha ya tomada en
  `/docente/cursos/[id]` (sección Asistencia), con `confirm()` nativo — mismo patrón que
  `BotonEliminarActividad`. Borra la fila de `sesiones_asistencia`; el `on delete cascade`
  de `asistencias.sesion_id` se encarga de los registros de cada estudiante para esa fecha,
  sin que la app tenga que borrarlos aparte. Solo edita/borra, no hay edición de una sesión
  existente (cambiar quién estuvo presente ese día) — para eso hay que borrar y volver a
  tomar asistencia. El % de asistencia y la nota final no necesitan ningún ajuste aparte: se
  calculan al vuelo desde `asistencias` en cada carga, nunca se guarda un valor fijo.
- **Un estudiante puede unirse a varios cursos.** `FormularioInscripcion`
  (`app/estudiante/formulario-inscripcion.tsx`) es el mismo formulario en ambos casos —
  cuando el estudiante no tiene ningún curso se muestra directo, y cuando ya tiene al menos
  uno se muestra colapsado detrás de un botón "+ Unirme a otro curso" (prop
  `mostrarBotonToggle`, mismo patrón de expandir/colapsar que `FormularioCurso` en el panel
  del docente). No hay límite de cursos por estudiante. El RPC `inscribirse_a_curso` (único
  camino para inscribirse, `security definer`, ver "Inscripción por clave de acceso" en la
  migración inicial) antes usaba `on conflict do nothing` cuando el estudiante ya estaba
  inscrito — no fallaba ni avisaba, el formulario se quedaba sin ningún mensaje. Desde la
  migración `20260828130000` verifica la inscripción existente antes del insert y hace
  `raise exception 'Ya estás inscrito en este curso'`, mismo mecanismo que ya usaba "Clave
  de acceso inválida". `clave_acceso` es única por curso y no expira sola — no hay
  ninguna lógica de vencimiento en el esquema; solo cambia cuando el docente la renueva
  (ver "Cambiar la clave de acceso de un curso").
- **Entregas a medias no bloquean al estudiante.** Una tarea se entrega en tres pasos:
  `crearEntrega` (fila en `entregas`), subida directa del navegador a Storage, y
  `confirmarArchivosEntrega` (filas en `archivos_entrega`). Si la subida se interrumpe
  (pestaña cerrada, celular bloqueado, conexión cortada) y `cancelarEntrega` no alcanza a
  correr, queda una fila de `entregas` sin archivos. Una entrega de tarea **sin archivos ni
  calificación** se trata como "sin entregar": la tarjeta del estudiante y "Pendientes"
  vuelven a mostrarla, y `crearEntrega` reutiliza esa fila en vez de fallar con "Ya
  entregaste esta actividad". Los cuestionarios no aplican (nunca llevan archivo; su
  entrega cuenta por sus `respuestas_examen`).
- **Tipo de archivo por extensión, no por `File.type`.** `formulario-entrega.tsx` valida
  el formato y deduce el `contentType` que manda a Storage a partir de la extensión.
  `File.type` llega vacío o no estándar en Windows sin Office (`.docx`) y en algunos
  Android (`image/jpg`, `application/octet-stream`), y antes rechazaba archivos válidos.
  Las subidas fallidas se reportan a Sentry (`flujo: entrega-tarea`): ocurren en el
  navegador y no dejan ningún otro rastro.
- **Reintento automático de subidas.** Casi todos los fallos reales de entrega fueron
  "Failed to fetch": el celular perdía la red a mitad del POST a Storage (en los logs de
  Supabase aparece el OPTIONS, pero el POST nunca llega). `subirConReintentos`
  (`formulario-entrega.tsx`) reintenta hasta 3 veces solo ante cortes de red, y trata
  "The resource already exists" como éxito, porque la ruta es única por entrega e índice
  y `crearEntrega` vacía la carpeta antes. Solo se reporta a Sentry si fallan los 3 intentos.
- **Archivos leídos en memoria antes de entregar.** En Android, un archivo elegido desde
  WhatsApp, Drive o Descargas a veces no se puede leer, y la subida falla al instante con
  "Failed to fetch", igual que un corte de red: el OPTIONS llega a Storage y el POST no, y
  los 3 reintentos fallan en segundos (20-nov-2026, PDF de 745 KB). `formulario-entrega.tsx`
  lee cada archivo con `arrayBuffer()` **antes** de `crearEntrega`. Si no puede, le pide al
  estudiante abrir o guardar el archivo y volver a elegirlo, y lo reporta a Sentry
  (`etapa: leer-archivo`). Si sí puede, sube esa copia en memoria.
- **Rastro de las entregas frenadas antes de subir.** (23-nov-2026) Los estudiantes
  reportaban que no podían entregar, pero Sentry y los registros de Supabase se veían
  limpios: todo lo que el formulario frena antes de subir (formato, tamaño, número de
  archivos, "Ya entregaste esta tarea", sesión expirada) se mostraba en pantalla y no
  quedaba en ningún lado. Ahora `formulario-entrega.tsx` lo manda a Sentry como
  `warning` (`flujo: entrega-tarea`, `etapa`: `validacion`, `crear-entrega`,
  `confirmar-archivos` o `reducir-foto-tiempo`, más `motivo`), con solo la extensión y
  el tamaño de cada archivo, nunca su nombre. La reducción de cada foto tiene un límite de
  20 s (`LIMITE_REDUCIR_FOTO_MS`): si se cuelga, se sube la original. Y una excepción no
  prevista (p. ej. una Server Action que ya no existe tras publicar una versión nueva con
  la página abierta) ya no deja el botón en "Entregando…": se reporta (`etapa:
  inesperado`) y se le pide recargar. Los registros de Vercel no sirven para esto: en el
  plan gratuito duran alrededor de 1 hora.
- **Fotos reducidas antes de subirse.** `comprimirImagen` (`lib/comprimir-imagen.ts`),
  llamada por `formulario-entrega.tsx` **antes** de validar el tamaño: JPG de más de
  600 KB y PNG de más de 1.5 MB pasan a JPEG de 2000 px de lado mayor y calidad 0.82
  (respetando la orientación EXIF; un PNG convertido cambia su nombre a `.jpg`). HEIC
  no se toca (solo Safari lo decodifica). Si algo falla o el resultado pesa más, sube el
  original: nunca bloquea una entrega. Motivo: en la auditoría del 17-nov-2026 el 88 % de
  Storage eran fotos de ~2.5 MB, el proyecto está en el **plan gratuito (1 GB)** y a ese
  ritmo (~11 MB diarios) se llenaba hacia el 8-ene-2027. Lleno, ninguna subida entra.
  Los archivos ya subidos no se tocaron.
- **Material de apoyo por `/material/[materialId]`.** Mismo patrón que
  `/recursos/[recursoId]`: verifica con RLS (`materiales_select`), firma un enlace de
  5 min al hacer clic y redirige; DOCX se descarga con `nombreDescarga`. Antes la página
  del curso del estudiante firmaba el enlace al cargarse, por 10 minutos, y si la
  dejaba abierta el clic terminaba en un error de Storage.
- **Limpieza de entregas solo sobre la propia.** `cancelarEntrega` usa la secret key,
  pero antes verifica con RLS que la entrega sea del estudiante y siga a medias (sin
  archivos registrados ni calificación); `confirmarArchivosEntrega` también pasa por
  ella. Antes borraban por id sin verificar: como son Server Actions (endpoints que
  cualquiera con sesión puede llamar), conocer el id de una entrega ajena bastaba para
  borrarla con todo y su calificación. La migración `20261118120000` además le quita al
  estudiante el borrado de archivos ya confirmados (policy `archivos_entrega_delete_propio`
  eliminada; `storage_entregas_delete` solo para archivos sin fila en
  `archivos_entrega`).
- **Recuperar contraseña.** `/recuperar` pide el enlace con un cliente aparte de flujo
  `implicit`, no con el cliente PKCE de `@supabase/ssr`. Con PKCE el enlace solo se podía
  canjear en el mismo navegador donde se pidió (el `code_verifier` vive en una cookie), y
  fallaba al abrirlo en otro dispositivo o desde la app de Gmail. El enlace llega con la
  sesión en el fragmento (`#access_token=...`) y lo lee `/restablecer-contrasena` del lado
  del cliente. Los errores de envío (p. ej. límite de correos por hora) se muestran y van a
  Sentry; "ese correo no tiene cuenta" nunca se revela. **Depende de la configuración de
  Supabase Auth** (URL Configuration): Site URL `https://edugrade-leip.vercel.app` y
  Redirect URLs `https://edugrade-leip.vercel.app/**` y `http://localhost:3210/**` (la de
  las pruebas e2e). Si la URL de producción no está permitida, Supabase redirige a la Site
  URL; hasta el 16-oct-2026 era `http://localhost:3000` y ningún enlace funcionaba.
- **Eliminar la entrega de un estudiante.** Botón "Eliminar entrega" en
  `/docente/actividades/[id]`, solo para el docente; el estudiante sigue sin policy de
  delete sobre `entregas`, a propósito. Sirve para que el estudiante reenvíe tras subir un
  archivo equivocado. Se permite aunque ya esté calificada (la calificación se borra con
  ella), y el `confirm()` lo avisa, igual que avisa si la tarea ya cerró (entonces hay que
  ampliar la fecha para que pueda reenviar). `eliminarEntrega` borra primero los objetos
  de Storage y después la fila: `storage_entregas_delete_docente` necesita que la fila de
  `entregas` siga existiendo para validar al docente. `archivos_entrega`, `evaluaciones` y
  `respuestas_examen` se van por cascade. Usa las policies de delete del docente de la
  migración `20260901120000`; no hizo falta migración nueva.
- **Límite de 1000 filas por consulta.** Supabase (PostgREST) devuelve como máximo 1000
  filas por consulta, sin error ni aviso. Toda consulta que lea algo de un curso completo
  y crezca con el semestre (`asistencias` ≈ estudiantes × sesiones, `entregas` ≈
  estudiantes × actividades) usa `leerTodasLasFilas` (`lib/leer-todas-las-filas.ts`), que
  pide por páginas con `.range()` y un orden único (`.order("id")` como desempate). Se usa
  en el libro de calificaciones (y por lo tanto en su exportación), la pestaña Asistencia y
  las pestañas Tareas y Exámenes. Antes de este cambio, un grupo de 32 estudiantes habría
  pasado de 1000 registros de asistencia hacia la sesión 31, y el % de asistencia y la nota
  final del libro se habrían calculado con datos incompletos. Las consultas acotadas a un
  solo estudiante o una sola sesión no lo necesitan.
- **Eliminar a un estudiante también borra su asistencia.** `eliminarEstudianteDeCurso`
  borra sus registros de `asistencias` del curso después de la fase 2 (no es fatal si
  falla: solo dejaría registros sueltos que no afectan ningún cálculo). Usa la policy
  `asistencias_delete_docente`; no hizo falta migración. Antes ninguna fase los tocaba: el
  16-oct-2026 se borraron 24 registros sueltos de 5 estudiantes ya no inscritos (respaldo
  local en `backups/2026-10-16-asistencias-sueltas/`, fuera de Git).
- **Alta de docentes solo por lista de correos autorizados.** `/registro` ya no deja elegir
  rol. `handle_new_user` (migración `20261017120000`) asigna `DOCENTE` solo si el correo
  está en `docentes_autorizados`, y `ESTUDIANTE` en cualquier otro caso; ignora el `rol`
  que venga en `user_metadata` (antes lo respetaba, y cualquiera podía registrarse como
  docente llamando a `signUp()` directo, sin el formulario). La tabla no tiene ninguna
  policy: se administra desde el editor SQL de Supabase o con la secret key. Para sumar a
  un docente: `insert into docentes_autorizados (correo) values ('...')` **justo antes**
  de que se registre — "Confirm email" está desactivado, así que un correo autorizado sin
  cuenta lo podría registrar otra persona primero. La lista solo importa al crear la
  cuenta (el rol queda fijo desde el alta). En las pruebas e2e, `crearCuenta("DOCENTE")`
  autoriza el correo de prueba solo mientras crea la cuenta y lo quita enseguida.
- **Reporte de desempeño del estudiante (PDF).** Botón "Descargar mi reporte (PDF)" en
  `/estudiante/cursos/[id]`, bajo la calificación final. Lo genera en el servidor
  `app/estudiante/cursos/[id]/reporte/route.ts` con `pdf-lib` (fuentes estándar de PDF:
  cubren acentos y ñ; cualquier carácter fuera de WinAnsi se sustituye por "?" en vez de
  tronar). Incluye promedio general con su desglose, asistencias / faltas / justificadas,
  pendientes y el detalle de cada tarea y examen. Los datos y cálculos salen de
  `obtenerResumenCursoEstudiante` (`lib/resumen-curso-estudiante.ts`), la misma función
  que usa la página del curso — el PDF nunca puede dar un número distinto al de la
  pantalla, mismo criterio que `lib/libro-calificaciones.ts`. Situación de cada actividad
  (`situacionActividad`): calificada, entregada sin calificar, **por entregar** (sigue
  abierta), **no entregada** (ya pasó su cierre) o **aún no disponible** (no abre todavía
  o el docente la bloqueó antes del cierre; no cuenta ni como pendiente ni como falta). Una
  entrega de tarea a medias (sin archivos ni calificación) cuenta como no entregada,
  igual que en la tarjeta (`tieneEntregaReal`). Solo el propio estudiante inscrito: la
  ruta responde 401 sin sesión, 403 a un docente y 404 a un estudiante no inscrito. Las
  fechas se muestran en hora de `America/Mexico_City`. La prueba e2e lee el texto del PDF
  con `unpdf` (solo dependencia de desarrollo).
- **Aviso "Por vencer".** Etiqueta terracota con un punto que parpadea
  (`AvisoPorVencer`, `app/estudiante/aviso-por-vencer.tsx`, clase `.badge-por-vencer`) en la
  lista de Pendientes del panel del estudiante y en las tarjetas de tarea y examen de su
  curso, cuando la actividad está abierta, el estudiante todavía no la entrega y cierra en
  menos de 2 días (`cierraPronto`, que antes era de 1 día). Una tarea entregada a medias
  (sin archivos ni calificación) sí lleva el aviso, igual que en el resto de la app. El
  docente no lo ve.
- **Tablón de anuncios por curso.** Tabla `anuncios` (migración `20261031120000`): avisos
  del docente a su grupo, solo de ida (los estudiantes no comentan) y sin adjuntos. El
  docente los publica, edita, fija y elimina en la pestaña **Anuncios**
  (`/docente/cursos/[id]/anuncios`). El estudiante los ve arriba de la página de su curso
  (`TablonAnuncios`: fijados primero, luego del más nuevo al más viejo, 3 visibles y el
  resto tras "Ver anuncios anteriores"), y los de la última semana de todos sus cursos
  en "Anuncios recientes" de su panel. "Nuevo" = publicado hace menos de 3 días; no se
  guarda quién leyó qué. `editado_at` lo escribe solo `editarAnuncio` (no un trigger),
  para que fijar/desfijar no lo marque como editado. Los enlaces http(s) se vuelven
  clicables con `lib/texto-con-enlaces.tsx`, que arma elementos de React (nunca HTML
  crudo). Fechas en hora de `America/Mexico_City` (`fechaAnuncio`), porque también se
  renderizan en el servidor. RLS: lee el docente dueño o un inscrito
  (`esta_inscrito_en_curso`), y solo el docente dueño escribe.
- **Recursos del curso.** Migración `20261111120000`: material de consulta fuera de
  tareas y exámenes (lecturas, presentaciones, imágenes, ligas), organizado por
  **unidades**. El docente lo administra en la pestaña **Recursos**
  (`/docente/cursos/[id]/recursos`): crea, renombra, reordena (↑/↓), oculta y elimina
  unidades; dentro de cada una agrega **archivos** (PDF, DOCX, PPTX, JPG, PNG, hasta
  25 MB) o **enlaces** (http/https; sin esquema se completa con `https://`), y los edita,
  reordena, mueve de unidad, oculta o elimina. El estudiante los ve al final de la
  página de su curso (`RecursosCurso`), una unidad plegable por `<details>` (la última
  abierta), sin las unidades ni los recursos ocultos.
  - Tablas `unidades_recursos` y `recursos_curso`; la FK compuesta
    `(unidad_id, curso_id)` impide colgar un recurso de una unidad de otro curso.
  - **Ocultar es real, no solo de pantalla:** la RLS de lectura solo devuelve al
    estudiante inscrito unidades visibles y recursos visibles dentro de una unidad
    visible. Por eso los archivos van en un **bucket aparte**, `recursos-curso`, cuya
    policy de lectura exige que la fila de `recursos_curso` le sea visible. En
    `materiales-actividades` cualquier inscrito puede leer toda la carpeta del curso,
    y ahí un recurso oculto quedaría expuesto.
  - El archivo se sube **directo del navegador** (no por Server Action: una
    presentación pasa fácil el límite de ~4.5 MB de Vercel) a
    `{curso_id}/{uuid}/{nombre}`, y después `registrarArchivoRecurso` crea la fila
    (si falla, borra el archivo). `subirConReintentos` (`lib/subir-archivo.ts`) es el
    mismo reintento ante cortes de red que usan las entregas de tareas.
  - Se abren por `/recursos/[recursoId]` (`app/recursos/[recursoId]/route.ts`, docente y
    estudiante): verifica con RLS, firma un enlace de 5 min en ese momento y redirige,
    así la página no reparte enlaces que vencen mientras sigue abierta. DOCX y PPTX se
    descargan con su nombre original pasado por `nombreDescarga` (sin acentos ni
    símbolos): el SDK de Storage codifica dos veces el parámetro `download`, y un
    acento llegaba al navegador como `%C3%B3`.
  - Mostrar un recurso: `lib/item-recurso.tsx`, igual para ambos roles. Reglas y tipos:
    `lib/recursos.ts`.

  Con la séptima pestaña, la franja va en 2 filas (4 + 3) en celular y en una sola fila
  desde `sm`.
- **Modo revisión de entregas.** `/docente/actividades/[id]/revisar/[entregaId]`: una
  entrega a la vez, con el archivo a la vista y la calificación al lado (en celular,
  abajo). Se entra desde el botón "Calificar una por una (n sin calificar)" de la lista,
  que abre la primera sin calificar, o desde "Ver archivo y calificar aquí" en cada
  entrega. "Guardar y siguiente" (`siguienteHref` en `FormularioCalificacion`) salta a
  la siguiente **sin calificar** dando la vuelta al final, y cuando ya no queda ninguna
  regresa a la lista. "Anterior / Siguiente" recorren todas en el orden de la lista. Una
  entrega a medias (sin archivos) no cuenta como "sin calificar". Vista previa por
  extensión (`lib/vista-previa-archivo.ts`):
  - **PDF:** `<iframe>` con la URL firmada (Supabase la sirve inline y sin
    `X-Frame-Options`). En celular, solo el enlace, porque los navegadores móviles no
    muestran PDF incrustado.
  - **JPG/PNG:** `<img>`. **HEIC:** solo enlace (únicamente Safari lo muestra).
  - **DOCX:** se convierte a HTML en el servidor con `mammoth` y se muestra en un
    `<iframe sandbox="">` sin scripts. Es una vista aproximada (sin márgenes ni fuentes),
    por eso siempre está también "Abrir aparte". Se eligió esto en vez del visor de
    Microsoft Office para que el trabajo del estudiante no salga a un servicio externo.

  Enlaces firmados de 30 min (la lista sigue con 10). `calificarEntrega` revalida con
  `"layout"` para que también se actualice el conteo del modo revisión. La prueba e2e usa
  `tests/e2e/fixtures/prueba.docx`, generado con `jszip`.
- **Archivar cursos.** Columna `cursos.archivado_at` (migración `20261101120000`; `null` =
  activo). Es solo organización del docente:
  - el curso sale de la lista principal de `/docente` y del conteo de entregas por calificar, y pasa a una sección
    plegada "Cursos archivados" (`<details>`);
  - sigue completo y editable;
  - se archiva y desarchiva con un botón en el Resumen del curso
    (`cambiarArchivadoCurso`).

  Por decisión del docente, a los estudiantes no se les cambia nada: él los elimina del
  curso al terminar. Lo único que sí cambia es que `inscribirse_a_curso` rechaza
  inscripciones nuevas a un curso archivado ("Este curso ya terminó y no admite
  inscripciones").
- **Duplicar curso.** Botón en el Resumen del curso (`duplicarCurso`). Crea un curso nuevo
  con nombre, grupo, periodo y clave nuevos, más:
  - la misma ponderación;
  - todas las actividades en orden de creación, con sus preguntas y su material (copiado
    dentro de Storage).

  Las actividades se copian **ocultas y con sus fechas originales**: por decisión del
  docente, él ajusta la fecha de cada una al publicarla; no se recorren automáticamente.
  También copia las unidades y recursos del curso (`lib/duplicar-recursos.ts`), con sus
  archivos copiados en `recursos-curso` y **con su misma visibilidad** (no tienen fechas
  que ajustar). No copia estudiantes, entregas, asistencia ni anuncios. Es todo o nada:
  si una actividad o un recurso falla, se borran el curso nuevo y los archivos ya
  copiados. Al terminar lleva
  a la pestaña Tareas del curso nuevo. La copia de cada actividad vive en
  `lib/duplicar-actividad.ts` (`duplicarActividad`), compartida con "Copiar a otro curso"
  (`copiarActividad`). La clave de acceso se genera con `lib/clave-acceso.ts`,
  compartido con `FormularioCurso`.
- **Cambiar la clave de acceso de un curso.** Botón "Cambiar clave de acceso" en el Resumen
  del curso (`/docente/cursos/[id]`, sección "Al terminar el semestre", junto a duplicar y
  archivar), para renovarla p. ej. tras limpiar el grupo al terminar el ciclo. Pide
  `confirm()` avisando que la clave actual dejará de funcionar para inscripciones nuevas.
  `cambiarClaveAcceso` (`app/docente/cursos/[id]/actions.ts`) verifica sesión, rol
  `DOCENTE` y que el curso sea suyo antes del update (un update que RLS filtra no da error,
  y sin esa verificación respondería "éxito" sin haber guardado nada), genera la clave con
  `lib/clave-acceso.ts` y la guarda; si choca con la `unique` de `clave_acceso` (23505)
  reintenta con otra, hasta 5 veces. La clave nueva se muestra junto al botón con "Copiar"
  y queda en la franja verde del curso y en la tarjeta de `/docente` (se revalidan). No hizo
  falta migración: `cursos_update_docente` ya permite al dueño actualizar su curso. Tampoco
  se tocó `inscribirse_a_curso`: busca el curso por la clave vigente, así que la anterior
  responde "Clave de acceso inválida" en cuanto se guarda la nueva. No toca `inscripciones`:
  los ya inscritos siguen igual. No se guarda historial de claves anteriores. Prueba e2e en
  `tests/e2e/cambiar-clave-curso.spec.ts`.
- **Cerrar y reabrir las inscripciones de un curso.** Complementa "Cambiar la clave de
  acceso": cambiar la clave reemplaza la llave; cerrar inscripciones cierra la puerta aunque
  alguien tenga la clave vigente. Columna `cursos.inscripciones_cerradas` (boolean, not null,
  default false; migración `20261127120000`). **Aplicar esa migración a la base de producción
  es requisito para que el botón funcione**: sin ella, las páginas cargan normal (ven todo como
  abierto) y el botón responde con `MENSAJE_FALTA_MIGRACION` en vez de fallar.
  - Botón "Cerrar inscripciones" / "Abrir inscripciones" en el Resumen del curso (sección "Al
    terminar el semestre", `boton-inscripciones-curso.tsx`). Cerrar pide `confirm()`
    (`CONFIRMAR_CERRAR_INSCRIPCIONES`); reabrir no.
  - `cerrarInscripciones` / `abrirInscripciones` (`app/docente/cursos/[id]/actions.ts`)
    verifican sesión, rol `DOCENTE` y que el curso sea suyo antes del update, mismo patrón y
    mismo motivo que `cambiarClaveAcceso`.
  - `inscribirse_a_curso` hace `raise exception 'Las inscripciones de este curso están
    cerradas'`. Orden de los chequeos: rol, clave, archivado, ya inscrito, cerradas. El de
    cerradas va después de "Ya estás inscrito" a propósito, para que un inscrito que vuelve a
    teclear la clave no crea que lo sacaron. El formulario del estudiante muestra el mensaje
    tal cual, como los demás errores del RPC.
  - Indicador "Inscripciones cerradas" junto a la clave en la franja verde del curso (las 7
    pestañas) y en la tarjeta del curso en `/docente`.
  - La columna se lee **aparte** del select principal de cada página
    (`leerCursosConInscripcionesCerradas`, `lib/inscripciones-curso.ts`): si fuera en el mismo
    select y faltara la migración, la consulta entera fallaría y el docente no podría abrir su
    curso.
  - No toca inscripciones, entregas, asistencia ni calificaciones; el docente sigue usando el
    curso igual. Es independiente de archivar (un curso archivado ya rechaza inscripciones por
    su lado) y de la clave (cambiarla no reabre ni cierra nada).
  - Pruebas: `tests/unit/inscripciones-curso.test.ts` y
    `tests/e2e/inscripciones-cerradas.spec.ts`.
- **Tipos de pregunta y orden aleatorio (exámenes y cuestionarios).** Reglas en
  `lib/preguntas-examen.ts` (`validarPreguntas`, compartida por `crearExamen` y
  `editarExamen`):
  - Opción múltiple de **2 a 6 opciones** (antes siempre 4), sin opciones repetidas: la
    correcta se guarda y se compara por su texto, así que un duplicado la haría ambigua.
  - **Verdadero/Falso** no es un tipo aparte en la base de datos: es una pregunta de
    opción múltiple con exactamente `["Verdadero", "Falso"]`, y el formulario la reconoce
    así al editar (`esVerdaderoFalso`).
  - **Orden aleatorio:** `actividades.orden_aleatorio` (migración `20261101130000`),
    casilla por examen o cuestionario, etiqueta "Aleatorio" en la tarjeta del docente. Al
    cargar las preguntas para el estudiante, `ordenarParaEstudiante` baraja las preguntas
    y las opciones con una semilla `estudiante:actividad`. El orden es distinto para cada
    estudiante pero fijo para él (no cambia al recargar). Las de Verdadero/Falso no se
    barajan. Solo afecta la vista: las respuestas van por `pregunta_id` y por el texto de
    la opción, así que la calificación no depende del orden. Se copia al duplicar o
    copiar la actividad.

  `FormularioCrearExamen` envía con `onSubmit` + `startTransition` en vez de
  `action={formAction}`: con `action`, React vaciaba título, fechas y casillas tras
  cualquier error de validación.
- **Preguntas abiertas (exámenes y cuestionarios).** Migración `20261101140000`:
  - `preguntas_examen.tipo` (`OPCION_MULTIPLE` | `ABIERTA`). En una abierta, `opciones`
    queda en `[]` y `correcta` en `''`.
  - `respuestas_examen.puntos_otorgados`. El texto escrito va en
    `respuesta_seleccionada`.
  - La vista `preguntas_examen_estudiante` expone `tipo`, nunca `correcta`.

  Una sola fórmula de nota en `lib/calificar-examen.ts` (`calificarExamen`):
  - opción múltiple: todos los puntos si la respuesta coincide con `correcta`;
  - abierta: lo que dio el docente, y 0 si quedó en blanco;
  - la nota es `null` mientras quede alguna abierta contestada sin calificar.

  Flujo:
  - `presentarExamen` guarda las respuestas. Si la nota sale `null`, **no** crea
    evaluación: la entrega queda `PENDIENTE` y el estudiante ve "Enviado, pendiente de
    calificar".
  - El docente califica en `/docente/actividades/[id]/respuestas` (enlace "Calificar
    respuestas escritas" en la tarjeta del examen o cuestionario, con su conteo). Asigna
    de 0 a los puntos de cada abierta, más retroalimentación.
  - `calificarRespuestasAbiertas` verifica con RLS que la entrega es suya y escribe
    `puntos_otorgados` con la secret key, porque `respuestas_examen` no tiene policy de
    update. Después hace upsert de la evaluación (`origen: MANUAL`) con el cliente
    normal. Se puede volver a calificar.
  - La revisión del estudiante ("Ver mis respuestas") muestra su texto y los puntos.

  Con esto un examen entregado **ya puede no tener evaluación**:
  - el libro de calificaciones muestra "Sin calificar";
  - el PDF muestra "Presentado, sin calificar";
  - `contarPendientesCurso` (antes `contarPendientesTareas`) cuenta pendientes de tareas
    y de exámenes por separado, y la franja de pestañas muestra el número también en
    "Exámenes".
- **Límite de tiempo (exámenes y cuestionarios).** Migración `20261101150000`:
  `actividades.limite_minutos` (opcional, 1–600) y la tabla `intentos_examen`. Lógica en
  `lib/intentos-examen.ts`.
  - El estudiante ve "Comenzar examen"; las preguntas **no se mandan al navegador** hasta
    que hay un intento en curso. `iniciarExamen` crea el intento con
    `vence_at = min(ahora + límite, fecha_cierre)` y es idempotente si ya hay uno abierto.
  - Reloj con la hora del servidor (`ahoraServidor`, para no depender del reloj del
    teléfono). El avance se guarda solo (`guardarAvanceExamen`, 1.5 s después del último
    cambio) en `borrador`; recargar no reinicia el reloj ni pierde respuestas. Al llegar a
    cero se envía solo, sin exigir todas las respuestas.
  - Todo intento con límite se entrega por `finalizarIntento` (secret key): primero lo
    "reclama" con un update condicional de `finalizado_at` para que dos pantallas no creen
    dos entregas, y no crea nada si el estudiante ya no está inscrito. Tras `GRACIA_MS`
    (2 min) después de vencer, ya no se aceptan respuestas nuevas: se usa el borrador.
  - Intento abandonado (se le cerró la página): no hay cron. `finalizarIntentosVencidos`
    se corre al abrir las pantallas que muestran calificaciones de ese examen (curso y
    reporte del estudiante, pestañas Tareas y Exámenes, respuestas escritas y libro de
    calificaciones), así que la entrega existe antes de que alguien vea una nota.
  - `presentarExamen` rechaza un examen con límite que llegue sin `intento_id`.
  - RLS: `intentos_examen` solo tiene policy de lectura (el estudiante los suyos, el
    docente los de sus actividades); toda escritura va con la secret key tras verificar
    con RLS. Se copia `limite_minutos` al duplicar o copiar la actividad.
- **Quién no ha entregado una tarea.** `/docente/actividades/[id]/faltantes`: conteo
  ("n de m estudiantes sin entregar") y lista de nombres de los inscritos sin entrega,
  en orden alfabético. Se entra desde el enlace "n sin entregar · ver quiénes" (o
  "Todos han entregado") de cada tarjeta de la pestaña Tareas; en un cuestionario dice
  "presentar". No aparece si el curso no tiene inscritos. El criterio vive en
  `lib/faltantes-tarea.ts` (`calcularFaltantes`), compartido por la tarjeta y la vista
  para que el número no difiera: una entrega de tarea a medias (sin archivos ni
  calificación) cuenta como no entregada y se marca "Entrega incompleta", igual que
  `tieneEntregaReal`; en un cuestionario basta con que exista la entrega (antes se
  corre `finalizarIntentosVencidos`). Quien se inscribió después del cierre sigue
  contando como faltante (el libro también dice "Sin entregar"), pero se marca "Se
  inscribió tras el cierre".
- **Filtro de entregas calificadas / pendientes.** (4-dic-2026) Solo vista, sin tocar
  datos. En `/docente/actividades/[id]` (tareas) y en `/docente/actividades/[id]/respuestas`
  (exámenes y cuestionarios: ahí es donde el docente califica sus entregas; las tarjetas de
  examen no enlazan a la primera ruta) hay un selector "Pendientes (n) / Calificadas (n) /
  Todas (n)", por default Pendientes (`ListaEntregasFiltrable`). Calificada = tiene fila en
  `evaluaciones`. Una tarea a medias (sin archivos, sin respuestas y sin calificación) no
  es pendiente ni calificada: solo sale en Todas, con la etiqueta "Sin archivos", mismo
  criterio que el modo revisión. Las tarjetas ocultas siguen montadas (`hidden`) para no
  perder lo escrito; al guardar, el `revalidatePath` de la acción la pasa sola a
  Calificadas. En las pestañas Tareas y Exámenes, "Con pendientes / Todas"
  (`ListaActividadesFiltrable`, default Todas) usa los mismos números que la tarjeta y el
  globito de la pestaña. Selector compartido: `app/docente/selector-filtro.tsx`. El filtro
  vive en estado del cliente: al recargar vuelve al default.
- **Inicio del docente con tarjetas por curso.** `/docente` (22-nov-2026, a partir de una
  maqueta aprobada por el docente): título "Tus cursos" con una línea de resumen ("Tienes n
  entregas por calificar en m cursos") y el botón "+ Nuevo curso". Una tarjeta por curso
  activo con nombre, grupo y periodo, tres datos grandes (inscritos, actividades, por
  calificar) y abajo la clave de acceso más un botón: "Calificar n" (terracota, lleva a la
  pestaña Tareas o Exámenes) si hay pendientes, o "Abrir curso". Antes había dos secciones
  que repetían los cursos ("Por calificar" y "Mis cursos"); se unieron. El conteo sigue
  saliendo de `contarPendientesCurso`. Terracota solo para lo pendiente. El saludo con el
  nombre se quitó porque el encabezado ya lo muestra.
- **Página del curso del docente (Resumen) y franja del curso.** (22-nov-2026, a partir de
  una maqueta). `EncabezadoCurso` es ahora una franja verde a todo lo ancho, igual en las
  7 pestañas: nombre, grupo, periodo, número de inscritos, clave con botón "Copiar",
  "Tomar asistencia de hoy" y el enlace al libro de calificaciones. El Resumen dejó de ser
  solo formularios y muestra, en orden: entregas por calificar por actividad (mismo
  criterio que `contarPendientesCurso`, estado `PENDIENTE`, para que sume lo mismo que la
  franja de pestañas), "El semestre hasta hoy" (`linea-semestre.tsx`: cada actividad en su
  fecha de cierre, círculo = tarea, rombo = examen, terracota = por calificar, punteado =
  oculta; en celular se desplaza sola hasta "Hoy"), próximos cierres con cuántos ya
  entregaron (`calcularFaltantes`), asistencia de las últimas 8 sesiones (sin
  justificados, como el % de asistencia) y la ponderación como barra. Duplicar y archivar
  quedan al final. Los datos salen de `obtenerResumenCursoDocente`
  (`lib/resumen-curso-docente.ts`), que no calcula ninguna nota.
- **Sistema de diseño visual.** Paleta propia en `app/globals.css` vía `@theme` de
  Tailwind v4: `crema` (fondo), `verde-bosque` (primario, botones y encabezados),
  `terracota` (acentos y acciones destructivas), más colores de estado (`abierta`,
  `cerrada`, `pendiente`, `calificado`). Tipografías vía `next/font/google`: Source Serif 4
  para títulos (`font-title`), Inter para el resto, Space Mono para claves de acceso. Sin
  variantes `dark:` — un solo tema, por decisión explícita. Clases compartidas
  (`.card`, `.btn-primary`, `.btn-accent`, `.input`, `.badge-*`, `.toast`, etc.) en el mismo
  `globals.css`, para no repetir utilidades sueltas en cada archivo.
- **Rebranding a "Virtual Grade".** El nombre visible cambió de "EduGrade LEIP" a "Virtual
  Grade" con eslogan "EVALÚA · SIGUE · LOGRA" — solo de cara al usuario (metadata.title,
  header, login, README, este archivo). No cambió el repo de GitHub, el proyecto de Vercel,
  el proyecto de Supabase, ni ninguna referencia técnica interna (`package.json` sigue
  siendo `edugrade-leip`, las migraciones viejas conservan su comentario original). Logo en
  `public/virtualgrade-{icono,wordmark,eslogan}.png` (fondo transparente) más
  `app/icon.png` (copia de `virtualgrade-icono.png`, convención de Next.js para favicon —
  reemplazó al `app/favicon.ico` genérico que traía el proyecto). `--color-verde-bosque` se
  actualizó de `#1f3b2e` a `#244a38` para calzar con el verde exacto del logo (pasa AA con
  margen de sobra en todos sus usos, 8.4–9.9:1); `--color-calificado` se actualizó junto con
  él porque por diseño replica ese mismo hex. El dorado del logo (`#b99c6b`) **no** se agregó
  como token — sobre `crema`/blanco da 2.3–2.6:1, muy por debajo de AA, y `terracota` ya
  cumple doble función de acento y color semántico de error/destructivo en 22 usos como
  texto; el dorado vive únicamente dentro de los PNG del wordmark y el eslogan, nunca en
  Tailwind. `terracota` no se tocó en absoluto.
- **Contraste de texto (AA de WCAG).** Auditado con `axe-core` vía Playwright contra las
  pantallas principales; texto normal cumple 4.5:1. En su momento `crema`, `verde-bosque` y
  `terracota` no se tocaron — pasaban en todos sus usos reales (`terracota` sobre una tarjeta blanca da
  4.92; sobre `crema` directo, sin tarjeta de por medio, da 4.28 y no cumpliría, pero esa
  combinación no se usa hoy en ninguna pantalla — si se llega a necesitar texto terracota
  directo sobre el fondo `crema` del `<main>`, hay que revisar el tono en ese momento).
  `abierta` (`#c08a2e`→`#7d5a1e`) y `cerrada` (`#8c8371`→`#635c50`) sí se oscurecieron —
  a su tono original no llegaban a AA ni siquiera sobre blanco puro, no había forma de
  arreglarlos solo con el fondo del badge. `text-ink/50` y `text-ink/60` (incluyendo
  `.link-muted`) subieron a `text-ink/70` en todo el proyecto. `badge-pendiente` bajó su
  tinte de fondo de `/12` a `/5` (el texto terracota ya pasaba solo, era el fondo el que le
  restaba contraste). El "(parcial)" del libro de calificaciones lleva su propio fondo
  blanco en vez de heredar el tinte `verde-bosque/8` de la celda, por la misma razón.

## Esquema de base de datos (estado actual)
Foto combinada de todo lo aplicado hasta ahora, no una sola migración — ver
`supabase/migrations/` para el historial exacto de cada cambio.

```sql
create table perfiles (
  id uuid primary key references auth.users(id) on delete cascade,
  rol text not null check (rol in ('DOCENTE','ESTUDIANTE')),
  nombre_completo text not null,
  created_at timestamptz default now()
);

create table cursos (
  id uuid primary key default gen_random_uuid(),
  docente_id uuid not null references auth.users(id),
  nombre text not null,
  grupo text not null,
  periodo text not null,
  clave_acceso text not null unique,
  -- deben sumar 100 (CHECK); ver "Calificación final combinada" arriba
  porcentaje_tareas integer not null default 40,
  porcentaje_examenes integer not null default 50,
  porcentaje_asistencia integer not null default 10,
  archivado_at timestamptz, -- null = activo (migración 20261101120000)
  inscripciones_cerradas boolean not null default false, -- migración 20261127120000
  created_at timestamptz default now()
);

create table inscripciones (
  id uuid primary key default gen_random_uuid(),
  curso_id uuid not null references cursos(id) on delete cascade,
  estudiante_id uuid not null references auth.users(id),
  created_at timestamptz default now(),
  unique (curso_id, estudiante_id)
);

create table actividades (
  id uuid primary key default gen_random_uuid(),
  curso_id uuid not null references cursos(id) on delete cascade,
  titulo text not null,
  tipo text not null check (tipo in ('TAREA','EXAMEN')),
  instrucciones text,
  fecha_apertura timestamptz,
  fecha_cierre timestamptz not null,
  ponderacion numeric not null default 10, -- sin usar, ver nota arriba
  bloqueado_manual boolean not null default false,
  created_at timestamptz default now()
);

create table materiales_actividad (
  id uuid primary key default gen_random_uuid(),
  actividad_id uuid not null references actividades(id) on delete cascade,
  nombre_archivo text not null,
  storage_path text not null,
  tamano_bytes bigint,
  created_at timestamptz default now()
);

create table preguntas_examen (
  id uuid primary key default gen_random_uuid(),
  actividad_id uuid not null references actividades(id) on delete cascade,
  enunciado text not null,
  opciones jsonb not null,
  correcta text not null,
  puntos numeric not null default 5,
  orden int not null default 0
);

create table entregas (
  id uuid primary key default gen_random_uuid(),
  actividad_id uuid not null references actividades(id) on delete cascade,
  estudiante_id uuid not null references auth.users(id),
  comentario_estudiante text,
  estado text not null default 'PENDIENTE' check (estado in ('PENDIENTE','CALIFICADO')),
  created_at timestamptz default now(),
  unique (actividad_id, estudiante_id)
);

create table archivos_entrega (
  id uuid primary key default gen_random_uuid(),
  entrega_id uuid not null references entregas(id) on delete cascade,
  nombre_archivo text not null,
  storage_path text not null,
  tamano_bytes bigint,
  created_at timestamptz default now()
);

create table respuestas_examen (
  id uuid primary key default gen_random_uuid(),
  entrega_id uuid not null references entregas(id) on delete cascade,
  -- on delete cascade agregado después (migración 20260816190000): sin esto,
  -- editar las preguntas de un examen ya presentado fallaba por violar la FK
  pregunta_id uuid not null references preguntas_examen(id) on delete cascade,
  respuesta_seleccionada text,
  unique (entrega_id, pregunta_id)
);

create table evaluaciones (
  id uuid primary key default gen_random_uuid(),
  entrega_id uuid not null unique references entregas(id) on delete cascade,
  calificacion_final numeric not null check (calificacion_final >= 0 and calificacion_final <= 10),
  comentarios text,
  origen text not null check (origen in ('MANUAL','AUTO_EXAMEN')),
  created_at timestamptz default now()
);

-- Agregadas en 20260820120000_add_asistencia.sql
create table sesiones_asistencia (
  id uuid primary key default gen_random_uuid(),
  curso_id uuid not null references cursos(id) on delete cascade,
  fecha date not null,
  creado_por uuid not null references auth.users(id),
  created_at timestamptz default now(),
  unique (curso_id, fecha)
);

create table asistencias (
  id uuid primary key default gen_random_uuid(),
  sesion_id uuid not null references sesiones_asistencia(id) on delete cascade,
  estudiante_id uuid not null references auth.users(id),
  -- 'justificado' agregado en 20260822120000; se excluye del % de asistencia
  estado text not null default 'presente' check (estado in ('presente', 'ausente', 'justificado')),
  created_at timestamptz default now(),
  updated_at timestamptz default now(), -- trigger la mantiene al día
  unique (sesion_id, estudiante_id)
);

-- Agregada en 20261031120000_add_anuncios.sql
create table anuncios (
  id uuid primary key default gen_random_uuid(),
  curso_id uuid not null references cursos(id) on delete cascade,
  autor_id uuid not null references auth.users(id),
  contenido text not null check (char_length(btrim(contenido)) between 1 and 4000),
  fijado boolean not null default false,
  created_at timestamptz not null default now(),
  editado_at timestamptz -- solo al editar el texto, no al fijar
);

-- Agregada en 20261101150000_add_limite_tiempo_examen.sql (más
-- actividades.limite_minutos smallint, null = sin límite, 1 a 600)
-- Agregadas en 20261111120000_add_recursos_curso.sql (más el bucket privado
-- recursos-curso: 25 MB, PDF/DOCX/PPTX/JPG/PNG)
create table unidades_recursos (
  id uuid primary key default gen_random_uuid(),
  curso_id uuid not null references cursos(id) on delete cascade,
  titulo text not null,  -- 1 a 200 caracteres
  orden integer not null default 0,
  visible boolean not null default true,
  created_at timestamptz not null default now(),
  unique (id, curso_id)
);

create table recursos_curso (
  id uuid primary key default gen_random_uuid(),
  curso_id uuid not null references cursos(id) on delete cascade,
  unidad_id uuid not null,  -- FK (unidad_id, curso_id) -> unidades_recursos, cascade
  titulo text not null,     -- 1 a 200 caracteres
  descripcion text,         -- hasta 1000
  tipo text not null check (tipo in ('ARCHIVO', 'ENLACE')),
  url text,                 -- ENLACE, solo http(s)
  nombre_archivo text,      -- ARCHIVO
  storage_path text unique, -- ARCHIVO
  tamano_bytes bigint,
  orden integer not null default 0,
  visible boolean not null default true,
  created_at timestamptz not null default now()
);

create table intentos_examen (
  id uuid primary key default gen_random_uuid(),
  actividad_id uuid not null references actividades(id) on delete cascade,
  estudiante_id uuid not null references auth.users(id),
  intento smallint not null,
  iniciado_at timestamptz not null default now(),
  vence_at timestamptz not null,
  borrador jsonb not null default '{}'::jsonb, -- avance guardado {pregunta_id: respuesta}
  finalizado_at timestamptz,                    -- null = en curso
  entrega_id uuid references entregas(id) on delete set null,
  unique (actividad_id, estudiante_id, intento)
);
```

## Permisos esperados (para las políticas RLS)
- Un docente solo ve y modifica sus propios cursos, las actividades de esos cursos, el
  material que adjunta, y las entregas/evaluaciones de sus estudiantes.
- Un estudiante solo ve los cursos en los que está inscrito, las actividades de esos
  cursos, el material adjunto de esas actividades, y **únicamente sus propias** entregas,
  archivos y evaluaciones — nunca las de otro estudiante.
- La inscripción a un curso se hace por clave de acceso (no se expone la lista completa de
  claves de acceso a estudiantes fuera del curso).
- `sesiones_asistencia` y `asistencias`: solo el docente dueño del curso tiene policy de
  lectura/escritura/borrado (incluye `delete`, agregado en la migración `20260828120000` —
  antes de esa migración ninguna de las dos tablas tenía policy de `delete`, para nadie). El
  estudiante no tiene policy de lectura sobre estas tablas — su propia asistencia se calcula
  server-side con la secret key (ver "Lecturas protegidas" arriba), a propósito en vez de
  agregar una policy nueva.
- `unidades_recursos` y `recursos_curso`: escribe solo el docente dueño; lee el docente
  dueño o un inscrito, y este último solo lo visible (ver "Recursos del curso"). El
  bucket `recursos-curso` aplica la misma regla a los archivos.
- `preguntas_examen` sigue sin ninguna policy (inaccesible salvo secret key); la vista
  `preguntas_examen_estudiante` (sin la columna `correcta`) es lo único que un estudiante
  puede leer directamente para responder un examen.

## Variables de entorno
```
NEXT_PUBLIC_SUPABASE_URL=
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=   # reemplaza a la antigua "anon key"; segura para el cliente
SUPABASE_SECRET_KEY=                    # reemplaza a la antigua "service_role key"; solo servidor, nunca en el cliente
```
Nota: Supabase renovó su sistema de llaves (publishable/secret en vez de anon/service_role).
Ambos sistemas coexisten, pero este proyecto usa el nuevo desde el inicio.

## Convenciones
- Español en textos de interfaz y nombres de tablas/columnas; inglés en nombres de
  variables/funciones de TypeScript si así se prefiere en el resto del código.
- Despliegue en Vercel; revisar `vercel.json` si se agregan rutas de API con configuración
  especial (tamaño de payload para subida de archivos, etc.).

<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
