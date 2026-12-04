"use client";

import { Fragment, useState, type ReactNode } from "react";
import SelectorFiltro from "../../selector-filtro";

type Filtro = "con-pendientes" | "todas";

export type ActividadFiltrable = {
  id: string;
  // Mismo número que ya muestra su tarjeta ("n pendientes" en una tarea,
  // "n pendientes" de respuestas escritas en un examen o cuestionario).
  conPendientes: boolean;
  // La tarjeta completa (TarjetaTarea o TarjetaExamen), que ya es un <li>.
  tarjeta: ReactNode;
};

// Filtro "Con pendientes / Todas" de las pestañas Tareas y Exámenes. Solo
// cambia la vista. Por default "Todas", para que la pestaña se vea igual que
// antes hasta que el docente elija lo contrario.
export default function ListaActividadesFiltrable({
  actividades,
  sustantivo,
}: {
  actividades: ActividadFiltrable[];
  // "tareas" o "exámenes", para el mensaje cuando no queda ninguna.
  sustantivo: string;
}) {
  const [filtro, setFiltro] = useState<Filtro>("todas");
  const conPendientes = actividades.filter((a) => a.conPendientes).length;
  const visibles =
    filtro === "todas" ? actividades : actividades.filter((a) => a.conPendientes);

  return (
    <div className="mt-4">
      <SelectorFiltro
        etiquetaGrupo={`Filtrar ${sustantivo}`}
        valor={filtro}
        onCambiar={setFiltro}
        opciones={[
          { valor: "con-pendientes", etiqueta: "Con pendientes", total: conPendientes },
          { valor: "todas", etiqueta: "Todas", total: actividades.length },
        ]}
      />

      {visibles.length === 0 ? (
        <div className="mt-4 rounded-xl border border-dashed border-verde-bosque/25 p-4 text-sm text-ink/80">
          <p>
            No hay {sustantivo} con entregas por calificar.{" "}
            <button
              type="button"
              onClick={() => setFiltro("todas")}
              className="font-medium text-verde-bosque underline"
            >
              Ver todas
            </button>
          </p>
        </div>
      ) : (
        <ul className="mt-4 flex flex-col gap-3">
          {visibles.map((a) => (
            <Fragment key={a.id}>{a.tarjeta}</Fragment>
          ))}
        </ul>
      )}
    </div>
  );
}

