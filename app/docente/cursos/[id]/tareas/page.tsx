import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { contarPendientesCurso } from "@/lib/pendientes-docente";
import { finalizarIntentosVencidos } from "@/lib/intentos-examen";
import { createAdminClient } from "@/lib/supabase/admin";
import { compararPorCierre } from "@/lib/actividades";
import { leerTodasLasFilas } from "@/lib/leer-todas-las-filas";
import { calcularFaltantes } from "@/lib/faltantes-tarea";
import EncabezadoCurso from "../encabezado-curso";
import FranjaPestanas from "../franja-pestanas";
import FormularioActividad from "../formulario-actividad";
import FormularioCrearExamen from "../formulario-crear-examen";
import TarjetaTarea from "../tarjeta-tarea";
import TarjetaExamen from "../tarjeta-examen";
import ListaActividadesFiltrable from "../lista-actividades-filtrable";

export default async function TareasCurso({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) redirect("/login");

  const { data: perfil } = await supabase
    .from("perfiles")
    .select("rol")
    .eq("id", user.id)
    .single();

  if (perfil?.rol !== "DOCENTE") redirect("/estudiante");

  const { data: curso } = await supabase
    .from("cursos")
    .select("id, nombre, grupo, periodo, clave_acceso")
    .eq("id", id)
    .eq("docente_id", user.id)
    .single();

  if (!curso) redirect("/docente");

  // Para el botón "Copiar a otro curso" de cada tarjeta — [] si el docente
  // solo tiene este curso, y las tarjetas ya ocultan el botón en ese caso.
  const { data: otrosCursos } = await supabase
    .from("cursos")
    .select("id, nombre, grupo, periodo")
    .eq("docente_id", user.id)
    .neq("id", id)
    .order("nombre", { ascending: true });

  const { data: actividades } = await supabase
    .from("actividades")
    .select(
      "id, titulo, instrucciones, fecha_apertura, fecha_cierre, bloqueado_manual, visible_estudiantes, orden_aleatorio, limite_minutos, materiales_actividad(nombre_archivo)"
    )
    .eq("curso_id", id)
    .eq("tipo", "TAREA")
    .order("created_at", { ascending: false });

  actividades?.sort(compararPorCierre);

  const actividadIds = (actividades ?? []).map((a) => a.id);

  // "Cuestionario": misma tarea (tipo="TAREA", cuenta para porcentaje_tareas)
  // pero con preguntas de opción múltiple autocalificadas en vez de un
  // archivo — se distingue únicamente por tener filas en preguntas_examen,
  // no hay una columna aparte para marcarlo. Esa tabla no tiene ninguna
  // policy de RLS (ver CLAUDE.md), así que esta consulta va con la secret
  // key — el curso ya se verificó como propio del docente arriba.
  const admin = createAdminClient();
  // Antes de leer entregas: los intentos con tiempo que vencieron sin que
  // el estudiante los enviara se entregan aquí con su último avance (ver
  // lib/intentos-examen.ts).
  await finalizarIntentosVencidos(admin, { actividadIds });

  const { data: preguntasTodas } =
    actividadIds.length > 0
      ? await admin
          .from("preguntas_examen")
          .select("actividad_id")
          .in("actividad_id", actividadIds)
      : { data: [] };
  const idsCuestionarios = new Set(
    (preguntasTodas ?? []).map((p) => p.actividad_id)
  );

  type EntregaConEvaluacion = {
    actividad_id: string;
    estudiante_id: string;
    estado: string;
    archivos_entrega: { count: number }[];
    evaluaciones: { calificacion_final: number } | null;
  };

  // Por páginas: crece con estudiantes × tareas (ver
  // lib/leer-todas-las-filas.ts).
  const entregas =
    actividadIds.length > 0
      ? await leerTodasLasFilas<EntregaConEvaluacion>((desde, hasta) =>
          supabase
            .from("entregas")
            .select(
              "actividad_id, estudiante_id, estado, archivos_entrega(count), evaluaciones(calificacion_final)"
            )
            .in("actividad_id", actividadIds)
            .order("id", { ascending: true })
            .range(desde, hasta)
        )
      : [];

  const conteosPorActividad = new Map<
    string,
    { total: number; pendientes: number }
  >();
  const statsPorCuestionario = new Map<
    string,
    { presentados: number; sumaCalif: number; conCalif: number }
  >();
  for (const entrega of entregas ?? []) {
    if (idsCuestionarios.has(entrega.actividad_id)) {
      const actual = statsPorCuestionario.get(entrega.actividad_id) ?? {
        presentados: 0,
        sumaCalif: 0,
        conCalif: 0,
      };
      actual.presentados += 1;
      if (entrega.evaluaciones) {
        actual.sumaCalif += entrega.evaluaciones.calificacion_final;
        actual.conCalif += 1;
      }
      statsPorCuestionario.set(entrega.actividad_id, actual);
    } else {
      const actual = conteosPorActividad.get(entrega.actividad_id) ?? {
        total: 0,
        pendientes: 0,
      };
      actual.total += 1;
      if (entrega.estado === "PENDIENTE") actual.pendientes += 1;
      conteosPorActividad.set(entrega.actividad_id, actual);
    }
  }

  // Pendientes de calificar a mano (archivo) + lo que un cuestionario
  // pudiera dejar sin autocalificar por un fallo raro (ver
  // presentarExamen) — ambos casos genuinamente necesitan atención.
  const pendientesTareas =
    Array.from(conteosPorActividad.values()).reduce(
      (suma, c) => suma + c.pendientes,
      0
    ) +
    Array.from(statsPorCuestionario.values()).reduce(
      (suma, s) => suma + (s.presentados - s.conCalif),
      0
    );

  // "Ver quién no ha entregado (n)" en cada tarjeta: mismo cálculo que la
  // vista /docente/actividades/[id]/faltantes (lib/faltantes-tarea.ts).
  // Un curso no pasa de unas decenas de inscritos, lejos de las 1000 filas.
  const { data: inscripciones } = await supabase
    .from("inscripciones")
    .select("estudiante_id")
    .eq("curso_id", id);
  const estudianteIds = (inscripciones ?? []).map((i) => i.estudiante_id);
  const entregasPorActividad = new Map<string, EntregaConEvaluacion[]>();
  for (const entrega of entregas) {
    const actual = entregasPorActividad.get(entrega.actividad_id) ?? [];
    actual.push(entrega);
    entregasPorActividad.set(entrega.actividad_id, actual);
  }
  const faltantesPorActividad = new Map<string, number>();
  for (const actividadId of actividadIds) {
    const faltantes = calcularFaltantes(
      estudianteIds,
      (entregasPorActividad.get(actividadId) ?? []).map((e) => ({
        estudiante_id: e.estudiante_id,
        numArchivos: e.archivos_entrega[0]?.count ?? 0,
        calificada: e.evaluaciones !== null,
      })),
      idsCuestionarios.has(actividadId)
    );
    faltantesPorActividad.set(actividadId, faltantes.length);
  }
  // null = no hay inscritos: las tarjetas no muestran el enlace.
  const faltantesDe = (actividadId: string) =>
    estudianteIds.length > 0 ? (faltantesPorActividad.get(actividadId) ?? 0) : null;

  // Precarga las preguntas (con `correcta`) de cada cuestionario para su
  // formulario de edición — mismo patrón que ya usa la pestaña Exámenes.
  type PreguntaConCorrecta = {
    actividad_id: string;
    tipo: "OPCION_MULTIPLE" | "ABIERTA";
    enunciado: string;
    opciones: string[];
    correcta: string;
    puntos: number;
  };

  const preguntasPorActividad = new Map<string, PreguntaConCorrecta[]>();
  if (idsCuestionarios.size > 0) {
    const { data: preguntas } = await admin
      .from("preguntas_examen")
      .select("actividad_id, tipo, enunciado, opciones, correcta, puntos")
      .in("actividad_id", Array.from(idsCuestionarios))
      .order("orden", { ascending: true });

    for (const pregunta of (preguntas ?? []) as PreguntaConCorrecta[]) {
      const actual = preguntasPorActividad.get(pregunta.actividad_id) ?? [];
      actual.push(pregunta);
      preguntasPorActividad.set(pregunta.actividad_id, actual);
    }
  }

  // Las de tareas ya se contaron arriba con más detalle; del helper
  // compartido solo hace falta el número de la pestaña Exámenes.
  const { examenes: pendientesExamenes } = await contarPendientesCurso(supabase, id);

  return (
    <main className="flex flex-1 flex-col items-center gap-8 px-4 py-16">
      <EncabezadoCurso curso={curso} />
      <FranjaPestanas
        cursoId={curso.id}
        activa="tareas"
        pendientes={{ tareas: pendientesTareas, examenes: pendientesExamenes }}
      />

      <div className="flex w-full max-w-sm flex-col items-center gap-6">
        <div className="flex w-full flex-col items-center gap-3">
          <FormularioActividad cursoId={curso.id} />
          <FormularioCrearExamen cursoId={curso.id} tipo="TAREA" />
        </div>

        <section className="w-full">
          <h2 className="font-title text-xl text-verde-bosque">Tareas</h2>

          {!actividades || actividades.length === 0 ? (
            <p className="mt-4 text-sm text-ink/70">
              Todavía no has creado ninguna tarea.
            </p>
          ) : (
            <ListaActividadesFiltrable
              sustantivo="tareas"
              actividades={actividades.map((actividad) => {
                const esCuestionario = idsCuestionarios.has(actividad.id);
                const stats = statsPorCuestionario.get(actividad.id) ?? {
                  presentados: 0,
                  sumaCalif: 0,
                  conCalif: 0,
                };
                const conteo = conteosPorActividad.get(actividad.id) ?? {
                  total: 0,
                  pendientes: 0,
                };
                return {
                  id: actividad.id,
                  // Mismos números que la tarjeta y que el globito de la
                  // pestaña (pendientesTareas, arriba).
                  conPendientes: esCuestionario
                    ? stats.presentados - stats.conCalif > 0
                    : conteo.pendientes > 0,
                  tarjeta: esCuestionario ? (
                    <TarjetaExamen
                      key={actividad.id}
                      examen={actividad}
                      cursoId={curso.id}
                      tipo="TAREA"
                      stats={stats}
                      preguntas={preguntasPorActividad.get(actividad.id) ?? []}
                      otrosCursos={otrosCursos ?? []}
                      faltantes={faltantesDe(actividad.id)}
                    />
                  ) : (
                    <TarjetaTarea
                      key={actividad.id}
                      actividad={actividad}
                      cursoId={curso.id}
                      conteo={conteo}
                      otrosCursos={otrosCursos ?? []}
                      faltantes={faltantesDe(actividad.id)}
                    />
                  ),
                };
              })}
            />
          )}
        </section>
      </div>
    </main>
  );
}
