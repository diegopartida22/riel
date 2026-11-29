import { useEffect, useRef, useState } from "react";

import type { Between, Project } from "../data";
import { tint } from "../design/palette";
import { Plus } from "./icons";
import { ProjectMenu } from "./ProjectMenu";

export interface ProjectStripProps {
  projects: Project[];
  /** Pendientes por proyecto. */
  counts: Map<string | null, number>;
  /** El proyecto cuya lista se está mirando, si es la de alguno. */
  activeId: string | null;
  onSelect: (id: string) => void;
  onNew: () => void;
  onEdit: (project: Project) => void;
  onReorder: (id: string, between: Between) => void;
}

/**
 * Los proyectos, en una tira bajo la barra de arriba (spec 3.4): una ficha por proyecto con su
 * logo —o su punto de color—, su nombre y lo pendiente.
 *
 * Es la otra mitad de lo que hacía la pantalla de listas, y vuelve a estar siempre a la vista
 * como lo estaba el riel de la 0.9, pero tumbada: aquel era una columna de 44px que cobraba su
 * ancho a todos los títulos y reconocía los proyectos solo por un color. A lo ancho cuesta 34px
 * de alto, que es menos de una fila, y cada proyecto se lee por su nombre.
 *
 * Con más proyectos de los que caben, la tira se desplaza; la ficha elegida se trae sola a la
 * vista. Un clic entra, el doble clic edita y el clic derecho abre el menú, como un renglón de
 * una barra lateral del sistema.
 */
export function ProjectStrip({
  projects,
  counts,
  activeId,
  onSelect,
  onNew,
  onEdit,
  onReorder,
}: ProjectStripProps) {
  const [menu, setMenu] = useState<{ project: Project; anchor: DOMRect } | null>(null);
  const strip = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!activeId) return;
    strip.current
      ?.querySelector<HTMLElement>(".strip__chip.is-on")
      ?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [activeId]);

  /** Un puesto antes o después, dicho como los dos vecinos entre los que cae. */
  const shift = (project: Project, delta: -1 | 1) => {
    const index = projects.findIndex((each) => each.id === project.id);
    const at = index + delta;
    const [after, before] =
      delta < 0 ? [projects[at - 1], projects[at]] : [projects[at], projects[at + 1]];
    onReorder(project.id, { after: after?.id ?? null, before: before?.id ?? null });
    setMenu(null);
  };

  /** ←→ entre las fichas: la tira es una sola parada del tabulador, como un segmentado. */
  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
    const chips = Array.from(strip.current?.querySelectorAll<HTMLElement>(".strip__chip") ?? []);
    const next = chips[chips.indexOf(document.activeElement as HTMLElement) + (event.key === "ArrowRight" ? 1 : -1)];
    if (!next) return;
    event.preventDefault();
    next.focus();
  };

  return (
    <div ref={strip} className="strip" role="group" aria-label="Proyectos" onKeyDown={onKeyDown}>
      {projects.map((project, index) => {
        const pending = counts.get(project.id) ?? 0;
        const on = project.id === activeId;
        return (
          <button
            key={project.id}
            type="button"
            className={`strip__chip tinted${on ? " is-on" : ""}`}
            style={tint(project.color)}
            aria-pressed={on}
            tabIndex={on || (!activeId && index === 0) ? 0 : -1}
            title={
              pending === 0
                ? `${project.name} — sin pendientes`
                : `${project.name} — ${pending} pendiente${pending === 1 ? "" : "s"}`
            }
            onClick={() => onSelect(project.id)}
            onDoubleClick={() => onEdit(project)}
            onContextMenu={(event) => {
              event.preventDefault();
              setMenu({ project, anchor: new DOMRect(event.clientX, event.clientY, 0, 0) });
            }}
          >
            {project.logo ? (
              <img className="strip__logo" src={project.logo} alt="" draggable={false} />
            ) : (
              <span className="strip__dot" aria-hidden />
            )}
            <span className="strip__name">{project.name}</span>
            {/* Un proyecto sin pendientes no enseña un cero: lo que se lee de una fila de
                números es cuál pesa, y un cero repetido es ruido con forma de dato. */}
            {pending > 0 && (
              <span className="strip__count" aria-hidden>
                {pending > 999 ? "999+" : pending}
              </span>
            )}
          </button>
        );
      })}

      <button
        type="button"
        className={`strip__chip strip__chip--new${projects.length ? "" : " is-alone"}`}
        aria-label="Nuevo proyecto"
        title="Nuevo proyecto"
        tabIndex={projects.length ? -1 : 0}
        onClick={onNew}
      >
        <Plus size={12} aria-hidden />
        {!projects.length && <span className="strip__name">Nuevo proyecto</span>}
      </button>

      {menu && (
        <ProjectMenu
          project={menu.project}
          anchor={menu.anchor}
          canRaise={projects[0]?.id !== menu.project.id}
          canLower={projects[projects.length - 1]?.id !== menu.project.id}
          onEdit={() => {
            onEdit(menu.project);
            setMenu(null);
          }}
          onRaise={() => shift(menu.project, -1)}
          onLower={() => shift(menu.project, 1)}
          onClose={() => setMenu(null)}
        />
      )}
    </div>
  );
}
