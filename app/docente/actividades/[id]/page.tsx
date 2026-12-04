import { redirect } from "next/navigation";
import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { IconoArchivo } from "@/lib/icono-archivo";
import { estadoActividad } from "@/lib/actividades";
import FormularioCalificacion from "./formulario-calificacion";
import BotonEliminarEntrega from "./boton-eliminar-entrega";
import ListaEntregasFiltrable, {
  type EstadoEntregaFiltro,
} from "./lista-entregas-filtrable";

// select("cursos(...)") desde actividades es una relación many-to-one (FK en
// actividades), así que Postgrest devuelve un objeto; el tipado por defecto
// de supabase-js (sin generar tipos desde el esquema) lo infiere como
// arreglo, por eso el cast.
type ActividadConCurso = {
  id: string;
  titulo: string;
  curso_id: string;
  fecha_apertura: string | null;
  fecha_cierre: string;
  bloqueado_manual: boolean;
  cursos: { id: string; nombre: string; docente_id: string } | null;
};

export default async function DetalleActividadDocente({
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

  const { data: actividad } = (await supabase
    .from("actividades")
    .select(
      "id, titulo, curso_id, fecha_apertura, fecha_cierre, bloqueado_manual, cursos(id, nombre, docente_id)"
    )
    .eq("id", id)
    .single()) as { data: ActividadConCurso | null };

  if (!actividad || actividad.cursos?.docente_id !== user.id) {
    redirect("/docente");
  }

  // evaluaciones.entrega_id es UNIQUE, así que Postgrest lo embebe como
  // objeto (o null), a diferencia de archivos_entrega que sí es un arreglo.
  type EntregaConDetalle = {
    id: string;
    estudiante_id: string;
    comentario_estudiante: string | null;
    estado: string;
    created_at: string;
    archivos_entrega: { nombre_archivo: string; storage_path: string }[];
    respuestas_examen: { count: number }[];
    evaluaciones: { calificacion_final: number; comentarios: string | null } | null;
  };

  const { data: entregas } = (await supabase
    .from("entregas")
    .select(
      "id, estudiante_id, comentario_estudiante, estado, created_at, archivos_entrega(nombre_archivo, storage_path), respuestas_examen(count), evaluaciones(calificacion_final, comentarios)"
    )
    .eq("actividad_id", id)
    .order("created_at", { ascending: true })) as {
    data: EntregaConDetalle[] | null;
  };

  const actividadAbierta = estadoActividad(actividad) === "ABIERTA";

  // Para el filtro Pendientes / Calificadas / Todas. "incompleta": tarea a
  // medias (sin archivos, sin respuestas de cuestionario y sin calificación),
  // mismo criterio que el modo revisión de abajo — no hay nada que calificar.
  const estadoParaFiltro = (e: EntregaConDetalle): EstadoEntregaFiltro =>
    e.evaluaciones !== null
      ? "calificada"
      : e.archivos_entrega.length > 0 || (e.respuestas_examen[0]?.count ?? 0) > 0
        ? "pendiente"
        : "incompleta";

  // Modo revisión: arranca en la primera entrega sin calificar (con
  // archivos — una a medias no tiene nada que revisar), o en la primera si
  // ya están todas calificadas.
  const primeraPendiente = (entregas ?? []).find(
    (e) => e.evaluaciones === null && e.archivos_entrega.length > 0
  );
  const pendientesPorCalificar = (entregas ?? []).filter(
    (e) => e.evaluaciones === null && e.archivos_entrega.length > 0
  ).length;
  const inicioRevision = primeraPendiente ?? entregas?.[0] ?? null;

  const estudianteIds = [...new Set((entregas ?? []).map((e) => e.estudiante_id))];
  const { data: perfilesEstudiantes } =
    estudianteIds.length > 0
      ? await supabase
          .from("perfiles")
          .select("id, nombre_completo")
          .in("id", estudianteIds)
      : { data: [] };
  const nombrePorId = new Map(
    (perfilesEstudiantes ?? []).map((p) => [p.id, p.nombre_completo])
  );

  const entregasConEnlace = await Promise.all(
    (entregas ?? []).map(async (entrega) => {
      const archivosConEnlace = await Promise.all(
        entrega.archivos_entrega.map(async (archivo) => {
          let enlaceDescarga: string | null = null;
          // No debe tronar toda la página si Storage falla (red, timeout):
          // sin enlace de descarga es degradación aceptable, un 500 no.
          try {
            const { data, error } = await supabase.storage
              .from("archivos-entrega")
              .createSignedUrl(archivo.storage_path, 60 * 10);
            if (error) console.error("Error al firmar URL de entrega:", error);
            enlaceDescarga = data?.signedUrl ?? null;
          } catch (err) {
            console.error("Excepción al firmar URL de entrega:", err);
          }
          return { nombreArchivo: archivo.nombre_archivo, enlaceDescarga };
        })
      );

      return {
        ...entrega,
        archivosConEnlace,
        nombreEstudiante: nombrePorId.get(entrega.estudiante_id) ?? "—",
      };
    })
  );

  return (
    <main className="flex flex-1 flex-col items-center gap-10 px-4 py-16">
      <div className="w-full max-w-sm text-center">
        <Link href={`/docente/cursos/${actividad.curso_id}`} className="link-muted">
          ← {actividad.cursos?.nombre}
        </Link>
        <h1 className="mt-2 font-title text-2xl text-verde-bosque">
          {actividad.titulo}
        </h1>
      </div>

      <section className="w-full max-w-sm">
        <h2 className="font-title text-xl text-verde-bosque">Entregas</h2>

        {inicioRevision && (
          <Link
            href={`/docente/actividades/${id}/revisar/${inicioRevision.id}`}
            className="btn-primary mt-4 w-full"
          >
            {pendientesPorCalificar > 0
              ? `Calificar una por una (${pendientesPorCalificar} sin calificar)`
              : "Revisar una por una"}
          </Link>
        )}

        {entregasConEnlace.length === 0 ? (
          <p className="mt-4 text-sm text-ink/70">
            Todavía no hay entregas para esta tarea.
          </p>
        ) : (
          <ListaEntregasFiltrable
            entregas={entregasConEnlace.map((entrega) => {
              const evaluacion = entrega.evaluaciones;
              const estadoFiltro = estadoParaFiltro(entrega);
              return {
                id: entrega.id,
                estado: estadoFiltro,
                contenido: (
                <>
                  <div className="flex items-start justify-between gap-2">
                    <p className="font-medium text-ink">
                      {entrega.nombreEstudiante}
                    </p>
                    {estadoFiltro === "calificada" ? (
                      <span className="badge-calificado">Calificado</span>
                    ) : estadoFiltro === "pendiente" ? (
                      <span className="badge-pendiente">Pendiente</span>
                    ) : (
                      <span className="badge-cerrada">Sin archivos</span>
                    )}
                  </div>

                  <p className="mt-1 text-xs text-ink/70">
                    {new Date(entrega.created_at).toLocaleString("es-MX")}
                  </p>

                  {entrega.archivosConEnlace.length > 0 && (
                    <Link
                      href={`/docente/actividades/${id}/revisar/${entrega.id}`}
                      className="mt-1 inline-block text-sm font-medium text-verde-bosque hover:underline"
                    >
                      Ver archivo y calificar aquí →
                    </Link>
                  )}

                  {entrega.comentario_estudiante && (
                    <p className="mt-1 text-sm text-ink/70">
                      Comentario: {entrega.comentario_estudiante}
                    </p>
                  )}

                  {entrega.archivosConEnlace.length > 0 && (
                    <div className="mt-2 flex flex-col gap-1">
                      {entrega.archivosConEnlace.map((archivo, i) =>
                        archivo.enlaceDescarga ? (
                          <a
                            key={i}
                            href={archivo.enlaceDescarga}
                            className="flex items-center gap-1.5 text-sm font-medium text-verde-bosque hover:underline"
                          >
                            <IconoArchivo nombreArchivo={archivo.nombreArchivo} />
                            Descargar {archivo.nombreArchivo}
                          </a>
                        ) : null
                      )}
                    </div>
                  )}

                  <FormularioCalificacion
                    actividadId={id}
                    entregaId={entrega.id}
                    notaActual={evaluacion?.calificacion_final ?? null}
                    comentarioActual={evaluacion?.comentarios ?? null}
                  />

                  <BotonEliminarEntrega
                    actividadId={id}
                    entregaId={entrega.id}
                    nombreEstudiante={entrega.nombreEstudiante}
                    calificada={evaluacion !== null}
                    actividadAbierta={actividadAbierta}
                  />
                </>
                ),
              };
            })}
          />
        )}
      </section>
    </main>
  );
}
