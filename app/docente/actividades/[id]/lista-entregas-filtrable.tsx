"use client";

import { useState, type ReactNode } from "react";
import SelectorFiltro from "../../selector-filtro";

export type EstadoEntregaFiltro = "pendiente" | "calificada" | "incompleta";
type Filtro = "pendientes" | "calificadas" | "todas";

export type EntregaFiltrable = {
  id: string;
  // "incompleta": tarea entregada a medias (sin archivos ni calificación,
  // ver tieneEntregaReal). No hay nada que calificar, así que no cuenta como
  // pendiente; solo aparece en "Todas", igual que el modo revisión no la
  // cuenta como "sin calificar".
  estado: EstadoEntregaFiltro;
  contenido: ReactNode;
};

// Lista de entregas con filtro Pendientes / Calificadas / Todas. Solo cambia
// la vista. Las tarjetas ocultas se quedan montadas (atributo `hidden`) para
// no perder lo que el docente haya escrito en una calificación sin guardar
// al cambiar de filtro. Al guardar una calificación, la Server Action
// revalida la página y la entrega llega con estado "calificada": sale de
// "Pendientes" y entra a "Calificadas" sola, sin recargar.
export default function ListaEntregasFiltrable({
  entregas,
  className = "mt-4 flex flex-col gap-3",
}: {
  entregas: EntregaFiltrable[];
  className?: string;
}) {
  const [filtro, setFiltro] = useState<Filtro>("pendientes");

  const pendientes = entregas.filter((e) => e.estado === "pendiente").length;
  const calificadas = entregas.filter((e) => e.estado === "calificada").length;
  const incompletas = entregas.filter((e) => e.estado === "incompleta").length;

  const visible = (estado: EstadoEntregaFiltro) =>
    filtro === "todas" ||
    (filtro === "pendientes" && estado === "pendiente") ||
    (filtro === "calificadas" && estado === "calificada");

  const visibles = filtro === "pendientes" ? pendientes : filtro === "calificadas" ? calificadas : entregas.length;

  return (
    <div className="mt-4">
      <SelectorFiltro
        etiquetaGrupo="Filtrar entregas"
        valor={filtro}
        onCambiar={setFiltro}
        opciones={[
          { valor: "pendientes", etiqueta: "Pendientes", total: pendientes },
          { valor: "calificadas", etiqueta: "Calificadas", total: calificadas },
          { valor: "todas", etiqueta: "Todas", total: entregas.length },
        ]}
      />

      {filtro !== "todas" && incompletas > 0 && (
        <p className="mt-2 text-xs text-ink/70">
          {incompletas === 1
            ? "1 entrega incompleta (sin archivos) solo aparece en Todas."
            : `${incompletas} entregas incompletas (sin archivos) solo aparecen en Todas.`}
        </p>
      )}

      {visibles === 0 && (
        <div className="mt-4 rounded-xl border border-dashed border-verde-bosque/25 p-4 text-sm text-ink/80">
          {filtro === "pendientes" ? (
            <p>
              No hay entregas pendientes. Mira las{" "}
              <button
                type="button"
                onClick={() => setFiltro("calificadas")}
                className="font-medium text-verde-bosque underline"
              >
                calificadas
              </button>{" "}
              o{" "}
              <button
                type="button"
                onClick={() => setFiltro("todas")}
                className="font-medium text-verde-bosque underline"
              >
                todas
              </button>
              .
            </p>
          ) : (
            <p>Todavía no hay entregas calificadas.</p>
          )}
        </div>
      )}

      <ul className={className}>
        {entregas.map((entrega) => (
          <li
            key={entrega.id}
            hidden={!visible(entrega.estado)}
            className="card p-4"
          >
            {entrega.contenido}
          </li>
        ))}
      </ul>
    </div>
  );
}
