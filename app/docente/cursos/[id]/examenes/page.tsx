import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { compararPorCierre } from "@/lib/actividades";
import { contarPendientesCurso } from "@/lib/pendientes-docente";
import { finalizarIntentosVencidos } from "@/lib/intentos-examen";
import { leerTodasLasFilas } from "@/lib/leer-todas-las-filas";
import EncabezadoCurso from "../encabezado-curso";
import FranjaPestanas from "../franja-pestanas";
import FormularioCrearExamen from "../formulario-crear-examen";
import TarjetaExamen from "../tarjeta-examen";
import ListaActividadesFiltrable from "../lista-actividades-filtrable";

export default async function ExamenesCurso({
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

  const [{ data: examenes }, pendientes] = await Promise.all([
    supabase
      .from("actividades")
      .select(
        "id, titulo, instrucciones, fecha_apertura, fecha_cierre, bloqueado_manual, visible_estudiantes, intentos_permitidos, orden_aleatorio, limite_minutos"
      )
      .eq("curso_id", id)
      .eq("tipo", "EXAMEN")
      .order("created_at", { ascending: false }),
    contarPendientesCurso(supabase, id),
  ]);

  examenes?.sort(compararPorCierre);

  const examenIds = (examenes ?? []).map((e) => e.id);

  // Antes de leer entregas: los intentos con tiempo que vencieron sin que
  // el estudiante los enviara se entregan aquí con su último avance (ver
  // lib/intentos-examen.ts).
  await finalizarIntentosVencidos(createAdminClient(), { actividadIds: examenIds });

  // evaluaciones.entrega_id es UNIQUE, así que Postgrest lo embebe como
  // objeto (o null), no como arreglo.
  type EntregaExamen = {
    actividad_id: string;
    estudiante_id: string;
    evaluaciones: { calificacion_final: number } | null;
  };

  // Con "2 intentos" puede haber más de una entrega por estudiante en el
  // mismo examen — ordenar ascendente y quedarse con la última por
  // (actividad, estudiante) al construir el Map (las claves repetidas se
  // sobreescriben, la última entrada gana) deja solo el intento más
  // reciente, mismo criterio que la calificación final usa en todas partes
  // (ver lib/calificacion-final.ts). Sin esto, "presentados" y el promedio
  // contarían cada intento como si fuera un estudiante distinto.
  // Por páginas: crece con estudiantes × exámenes × intentos (ver
  // lib/leer-todas-las-filas.ts). `id` desempata created_at para que el
  // orden sea único entre páginas.
  const entregasExamen =
    examenIds.length > 0
      ? await leerTodasLasFilas<EntregaExamen>((desde, hasta) =>
          supabase
            .from("entregas")
            .select("actividad_id, estudiante_id, evaluaciones(calificacion_final)")
            .in("actividad_id", examenIds)
            .order("created_at", { ascending: true })
            .order("id", { ascending: true })
            .range(desde, hasta)
        )
      : [];

  const entregaMasRecientePorEstudiante = new Map<string, EntregaExamen>(
    (entregasExamen ?? []).map((e) => [`${e.actividad_id}:${e.estudiante_id}`, e])
  );

  const statsPorExamen = new Map<
    string,
    { presentados: number; sumaCalif: number; conCalif: number }
  >();
  for (const entrega of entregaMasRecientePorEstudiante.values()) {
    const actual = statsPorExamen.get(entrega.actividad_id) ?? {
      presentados: 0,
      sumaCalif: 0,
      conCalif: 0,
    };
    actual.presentados += 1;
    if (entrega.evaluaciones) {
      actual.sumaCalif += entrega.evaluaciones.calificacion_final;
      actual.conCalif += 1;
    }
    statsPorExamen.set(entrega.actividad_id, actual);
  }

  // Precarga las preguntas (con `correcta`) para el formulario de edición.
  // Solo llega a este punto quien ya se confirmó como docente dueño del
  // curso más arriba, así que es seguro usar la secret key aquí.
  type PreguntaConCorrecta = {
    actividad_id: string;
    tipo: "OPCION_MULTIPLE" | "ABIERTA";
    enunciado: string;
    opciones: string[];
    correcta: string;
    puntos: number;
  };

  const preguntasPorExamen = new Map<string, PreguntaConCorrecta[]>();
  if (examenIds.length > 0) {
    const admin = createAdminClient();
    const { data: preguntas } = await admin
      .from("preguntas_examen")
      .select("actividad_id, tipo, enunciado, opciones, correcta, puntos")
      .in("actividad_id", examenIds)
      .order("orden", { ascending: true });

    for (const pregunta of (preguntas ?? []) as PreguntaConCorrecta[]) {
      const actual = preguntasPorExamen.get(pregunta.actividad_id) ?? [];
      actual.push(pregunta);
      preguntasPorExamen.set(pregunta.actividad_id, actual);
    }
  }

  return (
    <main className="flex flex-1 flex-col items-center gap-8 px-4 py-16">
      <EncabezadoCurso curso={curso} />
      <FranjaPestanas
        cursoId={curso.id}
        activa="examenes"
        pendientes={pendientes}
      />

      <div className="flex w-full max-w-sm flex-col items-center gap-6">
        <FormularioCrearExamen cursoId={curso.id} />

        <section className="w-full">
          <h2 className="font-title text-xl text-verde-bosque">Exámenes</h2>

          {!examenes || examenes.length === 0 ? (
            <p className="mt-4 text-sm text-ink/70">
              Todavía no has creado ningún examen.
            </p>
          ) : (
            <ListaActividadesFiltrable
              sustantivo="exámenes"
              actividades={examenes.map((examen) => {
                const stats = statsPorExamen.get(examen.id) ?? {
                  presentados: 0,
                  sumaCalif: 0,
                  conCalif: 0,
                };
                return {
                  id: examen.id,
                  // Presentados sin calificación: lo mismo que la tarjeta
                  // muestra como "n pendientes" junto a "Calificar
                  // respuestas escritas".
                  conPendientes: stats.presentados - stats.conCalif > 0,
                  tarjeta: (
                    <TarjetaExamen
                      key={examen.id}
                      examen={examen}
                      cursoId={curso.id}
                      stats={stats}
                      preguntas={preguntasPorExamen.get(examen.id) ?? []}
                      otrosCursos={otrosCursos ?? []}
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
