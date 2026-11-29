import type { Project } from "../data";
import { tint } from "../design/palette";
import { initialOf } from "./listas";

/**
 * La marca de un proyecto: su logo si lo tiene, y si no un disco de su color.
 *
 * El disco lleva la inicial solo donde cabe. Por debajo de 18px una letra es una mancha, y lo
 * que identifica ahí es el color, que es lo que ya hacía el punto de la fila.
 */
export function ProjectMark({
  project,
  size,
}: {
  project: Pick<Project, "name" | "color" | "logo">;
  size: number;
}) {
  if (project.logo) {
    return (
      <img
        className="project-mark project-mark--logo"
        src={project.logo}
        alt=""
        width={size}
        height={size}
        draggable={false}
      />
    );
  }

  return (
    <span
      className="project-mark project-mark--disc tinted"
      style={{ ...tint(project.color), width: size, height: size, fontSize: Math.round(size * 0.5) }}
      aria-hidden
    >
      {size >= 18 ? initialOf(project.name) : null}
    </span>
  );
}
