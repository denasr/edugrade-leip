"use client";

// Selector segmentado ("Pendientes (3) | Calificadas (5) | Todas (8)") para
// filtrar listas del docente. Solo cambia qué se muestra: nunca toca datos.
// Botones con aria-pressed y min-h-11 (44 px) para que se toquen bien en
// celular. Debajo de 360 px el contador baja a una segunda línea, para que
// tres opciones con contador quepan sin encimarse en 320 px.
export type OpcionFiltro<T extends string> = {
  valor: T;
  etiqueta: string;
  total?: number;
};

export default function SelectorFiltro<T extends string>({
  opciones,
  valor,
  onCambiar,
  etiquetaGrupo,
}: {
  opciones: OpcionFiltro<T>[];
  valor: T;
  onCambiar: (valor: T) => void;
  etiquetaGrupo: string;
}) {
  return (
    <div
      role="group"
      aria-label={etiquetaGrupo}
      className="grid w-full gap-1 rounded-full border border-verde-bosque/20 bg-superficie p-1"
      style={{ gridTemplateColumns: `repeat(${opciones.length}, minmax(0, 1fr))` }}
    >
      {opciones.map((opcion) => {
        const activa = opcion.valor === valor;
        return (
          <button
            key={opcion.valor}
            type="button"
            aria-pressed={activa}
            onClick={() => onCambiar(opcion.valor)}
            className={`flex min-h-11 flex-col items-center justify-center whitespace-nowrap rounded-full px-2 py-1 text-[13px] font-medium leading-tight transition-colors min-[360px]:flex-row sm:text-sm ${
              activa
                ? "bg-verde-bosque text-crema"
                : "text-verde-bosque hover:bg-verde-bosque/10"
            }`}
          >
            {opcion.etiqueta}
            {opcion.total !== undefined && (
              <span className={`min-[360px]:ml-1 ${activa ? "text-crema" : "text-ink/70"}`}>
                ({opcion.total})
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
